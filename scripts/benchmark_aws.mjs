const API_URL = "https://tyfrj3d6s6.execute-api.ap-southeast-2.amazonaws.com";

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

function summarize(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return {
    n: s.length,
    minMs: Math.round(s[0] ?? 0),
    medianMs: Math.round(percentile(s, 50)),
    p95Ms: Math.round(percentile(s, 95)),
    maxMs: Math.round(s[s.length - 1] ?? 0),
  };
}

async function req(path, opts = {}) {
  const t0 = performance.now();
  const res = await fetch(`${API_URL}${path}`, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  const text = await res.text();
  const ms = performance.now() - t0;
  if (!res.ok) {
    throw new Error(`${path} -> HTTP ${res.status}: ${text}`);
  }
  return { ms, json: text ? JSON.parse(text) : {} };
}

const createdIds = [];
const evaluateSafeMs = [];
const evaluateTriggerMs = [];
const pollyReadyMs = [];
const s3DownloadMs = [];
const getTripsMs = [];

try {
  // 1. Create a SAFE trip & benchmark 12 POST /evaluate + GET /trips calls
  const { ms: createMs, json: created } = await req("/trips", {
    method: "POST",
    body: JSON.stringify({
      incomingTrain: "12302 Howrah Rajdhani",
      connectingTrain: "12418 Prayagraj Exp",
      transferStationCode: "CNB",
      scheduledGapMin: 90,
      travelerType: "solo",
      primaryContact: "benchmark-primary@example.invalid",
      backupContact: "benchmark-backup@example.invalid",
      mode: "GPS_REPLAY",
    }),
  });
  const baseTripId = created.trip.tripId;
  createdIds.push(baseTripId);

  for (let i = 0; i < 12; i += 1) {
    const { ms } = await req(`/trips/${baseTripId}/evaluate`, {
      method: "POST",
      body: JSON.stringify({
        mode: "GPS_REPLAY",
        currentLat: 27.213,
        currentLon: 78.234,
        gpsSpeedKmh: 85,
        reportedDelayMin: 5,
        overrideVisibilityMeters: 1200,
        lastApiUpdateAgeMin: 4,
      }),
    });
    evaluateSafeMs.push(ms);

    const { ms: gMs } = await req(`/trips/${baseTripId}`);
    getTripsMs.push(gMs);
  }

  // 2. Benchmark 5 full Step Functions + Polly MP3 + S3 + SNS escalation runs
  for (let k = 0; k < 5; k += 1) {
    const { json: escTrip } = await req("/trips", {
      method: "POST",
      body: JSON.stringify({
        incomingTrain: "12506 North East Exp",
        connectingTrain: "12488 Seemanchal Exp",
        transferStationCode: "CNB",
        scheduledGapMin: 50,
        travelerType: "solo",
        primaryContact: "benchmark-primary@example.invalid",
        backupContact: "benchmark-backup@example.invalid",
        mode: "GPS_REPLAY",
      }),
    });
    const tid = escTrip.trip.tripId;
    createdIds.push(tid);

    const tStart = performance.now();
    const { ms: evalMs, json: evalRes } = await req(`/trips/${tid}/evaluate`, {
      method: "POST",
      body: JSON.stringify({
        mode: "GPS_REPLAY",
        currentLat: 26.785,
        currentLon: 79.022,
        gpsSpeedKmh: 38,
        reportedDelayMin: 28,
        overrideVisibilityMeters: 95,
        lastApiUpdateAgeMin: 40,
      }),
    });
    evaluateTriggerMs.push(evalMs);

    if (!evalRes?.escalation?.triggered) {
      throw new Error(`Expected escalation trigger on run ${k}: ${JSON.stringify(evalRes.escalation)}`);
    }

    // Poll until GenerateVoiceAlert finishes Polly + S3 + DDB update (so SendPrimarySNS starts immediately after)
    let audioUrl = null;
    for (let poll = 0; poll < 40; poll += 1) {
      await new Promise((r) => setTimeout(r, 250));
      const { json: got } = await req(`/trips/${tid}`);
      if (got?.trip?.pollyAudioUrl) {
        audioUrl = got.trip.pollyAudioUrl;
        pollyReadyMs.push(performance.now() - tStart);
        break;
      }
    }

    if (audioUrl) {
      const tS3 = performance.now();
      const audioRes = await fetch(audioUrl);
      if (audioRes.ok) {
        await audioRes.arrayBuffer();
        s3DownloadMs.push(performance.now() - tS3);
      }
    }
  }

  console.log(
    JSON.stringify(
      {
        region: "ap-southeast-2",
        measuredAt: new Date().toISOString(),
        initialCreateTripMs: Math.round(createMs),
        evaluateDynamoWeather: summarize(evaluateSafeMs),
        getTrip: summarize(getTripsMs),
        evaluatePlusStartSfn: summarize(evaluateTriggerMs),
        endToEndPollyS3Ready: summarize(pollyReadyMs),
        s3PresignedMp3Fetch: summarize(s3DownloadMs),
      },
      null,
      2
    )
  );
} finally {
  // Acknowledge & delete benchmark trips so DynamoDB stays clean
  for (const tid of createdIds) {
    try {
      await req(`/trips/${tid}/ack`, {
        method: "POST",
        body: JSON.stringify({ completeTrip: true }),
      });
      await req(`/trips/${tid}`, { method: "DELETE" });
    } catch {
      // Ignore cleanup errors
    }
  }
}
