import { evaluateTripRisk, getStationByCode } from "../backend/src/coreLogic.mjs";

const LOKO_BASE = "https://lokox.devh.in";

const PAIRS = [
  {
    corridor: "PNBE -> NDLS (via DDU)",
    t1: "13237",
    t1Name: "Patna - Kota Exp",
    t2: "12397",
    t2Name: "Mahabodhi Exp",
    transferCode: "DDU",
    scheduledGapMin: 110,
    t1Upstream: ["BSB", "DURE", "ARA", "PNBE"],
    t2Upstream: ["AUBR", "DOS", "SSM", "GAYA"],
  },
  {
    corridor: "PNBE -> NDLS (via CNB)",
    t1: "15565",
    t1Name: "Vaishali Exp",
    t2: "12033",
    t2Name: "CNB - NDLS Shatabdi",
    transferCode: "CNB",
    scheduledGapMin: 380,
    t1Upstream: ["ASH", "LKO", "GKP", "ON"],
    t2Upstream: ["CNB"],
  },
  {
    corridor: "NDLS -> CNB (to Seemanchal)",
    t1: "12506",
    t1Name: "North East Exp",
    t2: "12488",
    t2Name: "Seemanchal Exp",
    transferCode: "CNB",
    scheduledGapMin: 50,
    t1Upstream: ["ETW", "TDL", "ALJN", "GZB"],
    t2Upstream: ["ETW", "TDL", "ALJN", "GZB"],
  },
  {
    corridor: "NDLS -> CNB (Neelachal -> Seemanchal)",
    t1: "12876",
    t1Name: "Neelachal Exp",
    t2: "12488",
    t2Name: "Seemanchal Exp",
    transferCode: "CNB",
    scheduledGapMin: 60,
    t1Upstream: ["TDL", "ALJN", "GZB", "NDLS"],
    t2Upstream: ["TDL", "ALJN", "GZB", "NDLS"],
  },
  {
    corridor: "GWL -> PRYJ (via CNB)",
    t1: "15046",
    t1Name: "Okha - Gorakhpur Exp",
    t2: "12506",
    t2Name: "North East Exp",
    transferCode: "CNB",
    scheduledGapMin: 125,
    t1Upstream: ["ORAI", "VGLJ", "JHS", "GWL"],
    t2Upstream: ["TDL", "ALJN", "GZB", "NDLS"],
  },
];

async function fetchDelays(num) {
  const res = await fetch(`${LOKO_BASE}/api/v1/train/${num}/delays`);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${num}`);
  const json = await res.json();
  return json?.data?.history_by_date ?? [];
}

function validDelay(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= -120 && v < 1500;
}

function pickUpstreamDelay(row, prefs) {
  for (const code of prefs) {
    const val = row?.delays?.[code];
    if (validDelay(val)) return Math.max(0, val);
  }
  return null;
}

function isPeakWinterFogMonth(dateStr) {
  const m = Number(String(dateStr).slice(5, 7));
  return m === 12 || m === 1 || m === 2;
}

const results = [];

for (const pair of PAIRS) {
  const station = getStationByCode(pair.transferCode);
  const [h1, h2] = await Promise.all([fetchDelays(pair.t1), fetchDelays(pair.t2)]);

  const t2ByDate = new Map();
  for (const row of h2) {
    if (row?.date) t2ByDate.set(row.date, row);
  }

  let matchedDays = 0;
  let winterDays = 0;
  let actualRiskDays = 0;
  let actualMissedDays = 0;
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;

  for (const row1 of h1) {
    const row2 = t2ByDate.get(row1?.date);
    if (!row2) continue;

    const d1Transfer = row1?.delays?.[pair.transferCode];
    const d2Transfer = row2?.delays?.[pair.transferCode];
    if (!validDelay(d1Transfer) || !validDelay(d2Transfer)) continue;

    const d1Up = pickUpstreamDelay(row1, pair.t1Upstream);
    const d2Up = pickUpstreamDelay(row2, pair.t2Upstream) ?? 0;
    if (d1Up === null) continue;

    matchedDays += 1;
    const winter = isPeakWinterFogMonth(row1.date);
    if (winter) winterDays += 1;

    // Evaluate upstream before transfer junction, factoring live T2 upstream delay into available gap
    const vis = winter ? 480 : 1200; // Dec-Feb moderate fog baseline vs clear
    const evalRes = evaluateTripRisk({
      trip: {
        incomingTrain: `${pair.t1} ${pair.t1Name}`,
        connectingTrain: `${pair.t2} ${pair.t2Name}`,
        scheduledGapMin: pair.scheduledGapMin + d2Up,
        travelerType: "solo",
        mode: "LIVE",
      },
      station,
      weather: {
        visibilityMeters: vis,
        fogSeverity: vis < 200 ? "DENSE_FOG" : vis < 600 ? "MODERATE_FOG" : "CLEAR",
        weatherSource: "BACKTEST_SEASONAL_BASELINE",
        honestyBadge: "PRELOADED",
      },
      telemetry: {
        reportedDelayMin: d1Up,
        lastApiUpdateAgeMin: 5,
      },
    });

    const predRisk = evalRes.status === "AT_RISK" || evalRes.status === "MISSED";
    const actualMargin = pair.scheduledGapMin + d2Transfer - d1Transfer;
    const actualMissed = actualMargin < evalRes.platformBufferMin;
    const actualRisk = actualMargin < evalRes.platformBufferMin + 15;

    if (actualMissed) actualMissedDays += 1;
    if (actualRisk) actualRiskDays += 1;

    if (predRisk && actualRisk) tp += 1;
    else if (predRisk && !actualRisk) fp += 1;
    else if (!predRisk && actualRisk) fn += 1;
    else tn += 1;
  }

  const precision = tp + fp > 0 ? `${((tp / (tp + fp)) * 100).toFixed(1)}%` : "N/A";
  const recall = tp + fn > 0 ? `${((tp / (tp + fn)) * 100).toFixed(1)}%` : "N/A";
  results.push({
    corridor: pair.corridor,
    pair: `${pair.t1} -> ${pair.t2}`,
    gapMin: pair.scheduledGapMin,
    matchedDays,
    winterDays,
    actualRiskDays,
    actualMissedDays,
    tp,
    fp,
    fn,
    tn,
    precision,
    recall,
  });
}

console.log(JSON.stringify(results, null, 2));
