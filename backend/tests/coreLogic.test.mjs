import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ALERT_DEBOUNCE_MS,
  buildHindiSummaryText,
  calculatePlatformBuffer,
  classifyActivityFromSpeed,
  classifyFogSeverity,
  computeConfidenceBand,
  computeFogSpeedCurve,
  evaluateTripRisk,
  extractTrainNumber,
  getStationByCode,
  getStationWeather,
  haversineKm,
  shouldTriggerEscalation,
} from "../src/coreLogic.mjs";

describe("Fog Mode Core Logic & Boundary Suite", () => {
  it("1. classifies fog visibility thresholds at exact boundaries (199m/200m/599m/600m)", () => {
    assert.equal(classifyFogSeverity(0), "DENSE_FOG");
    assert.equal(classifyFogSeverity(199), "DENSE_FOG");
    assert.equal(classifyFogSeverity(200), "MODERATE_FOG");
    assert.equal(classifyFogSeverity(599), "MODERATE_FOG");
    assert.equal(classifyFogSeverity(600), "CLEAR");
  });

  it("2. treats non-finite visibility inputs (null/NaN/Infinity) safely as CLEAR", () => {
    assert.equal(classifyFogSeverity(null), "CLEAR");
    assert.equal(classifyFogSeverity(undefined), "CLEAR");
    assert.equal(classifyFogSeverity(Number.NaN), "CLEAR");
    assert.equal(classifyFogSeverity(Number.POSITIVE_INFINITY), "CLEAR");
  });

  it("3. computes smooth visibility curve bounds at <=50m and >=600m", () => {
    const floor = computeFogSpeedCurve(30);
    const exact50 = computeFogSpeedCurve(50);
    assert.equal(floor.speedRatio, exact50.speedRatio);
    assert.equal(exact50.speedRatio, 0.42);
    assert.equal(exact50.fogSpeedCapKmh, 40);
    assert.equal(exact50.staticFallbackPenaltyMin, 32);

    const exact600 = computeFogSpeedCurve(600);
    const highVis = computeFogSpeedCurve(2400);
    assert.equal(exact600.speedRatio, 1);
    assert.equal(exact600.fogSpeedCapKmh, 95);
    assert.equal(exact600.staticFallbackPenaltyMin, 0);
    assert.equal(highVis.fogSpeedCapKmh, 95);
  });

  it("4. maintains monotonic smooth speed drop & penalty rise across 50m..600m", () => {
    const points = [50, 100, 199, 200, 350, 500, 599, 600].map((v) =>
      computeFogSpeedCurve(v)
    );
    for (let i = 1; i < points.length; i += 1) {
      assert.ok(
        points[i].speedRatio >= points[i - 1].speedRatio,
        `Expected monotonic speedRatio rise at idx ${i}`
      );
      assert.ok(
        points[i].fogSpeedCapKmh >= points[i - 1].fogSpeedCapKmh,
        `Expected monotonic cap rise at idx ${i}`
      );
      assert.ok(
        points[i].staticFallbackPenaltyMin <= points[i - 1].staticFallbackPenaltyMin,
        `Expected monotonic static penalty drop at idx ${i}`
      );
    }
    assert.ok(points[5].staticFallbackPenaltyMin > 0);
    assert.ok(points[6].staticFallbackPenaltyMin >= 1);
    assert.equal(points[7].staticFallbackPenaltyMin, 0);
  });

  it("5. auto-detects passenger activity boundaries from GPS speed", () => {
    assert.equal(classifyActivityFromSpeed(null), "UNKNOWN");
    assert.equal(classifyActivityFromSpeed(undefined), "UNKNOWN");
    assert.equal(classifyActivityFromSpeed(1.9), "STATIONARY");
    assert.equal(classifyActivityFromSpeed(2.0), "WALKING");
    assert.equal(classifyActivityFromSpeed(8.9), "WALKING");
    assert.equal(classifyActivityFromSpeed(9.0), "SLOW_TRANSIT");
    assert.equal(classifyActivityFromSpeed(17.9), "SLOW_TRANSIT");
    assert.equal(classifyActivityFromSpeed(18.0), "IN_TRAIN");
  });

  it("6. calculates platform buffer for solo, family, and valid GPS_WALK_AUTO speeds", () => {
    const solo = calculatePlatformBuffer({ maxWalkMeters: 520, travelerType: "solo" });
    assert.equal(solo.platformBufferMin, Math.ceil(520 / 1.15 / 60 + 7));
    assert.equal(solo.walkSpeedSource, "PROFILE_DEFAULT");

    const family = calculatePlatformBuffer({ maxWalkMeters: 520, travelerType: "family" });
    assert.equal(family.platformBufferMin, Math.ceil(520 / 0.7 / 60 + 10));
    assert.ok(family.platformBufferMin > solo.platformBufferMin);

    const autoWalk = calculatePlatformBuffer({
      maxWalkMeters: 520,
      travelerType: "solo",
      detectedWalkSpeedMps: 0.9,
    });
    assert.equal(autoWalk.walkSpeedSource, "GPS_WALK_AUTO");
    assert.equal(autoWalk.platformBufferMin, Math.ceil(520 / 0.9 / 60 + 7));
  });

  it("7. ignores out-of-range detectedWalkSpeedMps and falls back to profile default", () => {
    const tooSlow = calculatePlatformBuffer({
      maxWalkMeters: 520,
      travelerType: "family",
      detectedWalkSpeedMps: 0.2,
    });
    assert.equal(tooSlow.walkSpeedSource, "PROFILE_DEFAULT");
    assert.equal(tooSlow.walkSpeedMps, 0.7);

    const tooFast = calculatePlatformBuffer({
      maxWalkMeters: 520,
      travelerType: "solo",
      detectedWalkSpeedMps: 2.4,
    });
    assert.equal(tooFast.walkSpeedSource, "PROFILE_DEFAULT");
    assert.equal(tooFast.walkSpeedMps, 1.15);
  });

  it("8. enforces stale telemetry threshold at exact 29m vs 30m boundary in fog", () => {
    const cnb = getStationByCode("CNB");
    const weather = { visibilityMeters: 150, fogSeverity: "DENSE_FOG", honestyBadge: "LIVE" };

    const fresh29 = evaluateTripRisk({
      trip: { scheduledGapMin: 60, travelerType: "solo", mode: "LIVE" },
      station: cnb,
      weather,
      telemetry: { reportedDelayMin: 0, lastApiUpdateAgeMin: 29 },
    });
    assert.equal(fresh29.staleDataWarning, false);
    assert.equal(fresh29.staleDriftMin, 0);

    const stale30 = evaluateTripRisk({
      trip: { scheduledGapMin: 60, travelerType: "solo", mode: "LIVE" },
      station: cnb,
      weather,
      telemetry: { reportedDelayMin: 0, lastApiUpdateAgeMin: 30 },
    });
    assert.equal(stale30.staleDataWarning, true);
    assert.equal(stale30.staleDriftMin, 12);
  });

  it("9. sets staleDataWarning in CLEAR weather without adding fog drift", () => {
    const cnb = getStationByCode("CNB");
    const clearStale = evaluateTripRisk({
      trip: { scheduledGapMin: 60, travelerType: "solo", mode: "LIVE" },
      station: cnb,
      weather: { visibilityMeters: 1500, fogSeverity: "CLEAR", honestyBadge: "LIVE" },
      telemetry: { reportedDelayMin: 0, lastApiUpdateAgeMin: 45 },
    });
    assert.equal(clearStale.staleDataWarning, true);
    assert.equal(clearStale.staleDriftMin, 0);
  });

  it("10. applies smooth GPS speed curve in dense fog and returns marginRange invariants", () => {
    const cnb = getStationByCode("CNB");
    const curve95 = computeFogSpeedCurve(95);

    const res = evaluateTripRisk({
      trip: {
        incomingTrain: "12302",
        connectingTrain: "12418",
        scheduledGapMin: 55,
        travelerType: "solo",
        mode: "GPS_REPLAY",
      },
      station: cnb,
      weather: {
        visibilityMeters: 95,
        fogSeverity: "DENSE_FOG",
        weatherSource: "SIMULATED_OVERRIDE",
        honestyBadge: "SIMULATED",
      },
      telemetry: {
        mode: "GPS_REPLAY",
        currentLat: 26.7847,
        currentLon: 79.0215,
        gpsSpeedKmh: 80,
        reportedDelayMin: 28,
        lastApiUpdateAgeMin: 40,
      },
    });

    assert.equal(res.effectiveSpeedKmh, curve95.fogSpeedCapKmh);
    assert.ok(res.effectiveSpeedKmh < 55);
    assert.equal(res.staleDataWarning, true);
    assert.equal(res.staleDriftMin, 16);
    assert.equal(res.status, "MISSED");
    assert.equal(res.rescueTrains.length, 3);
    assert.ok(res.marginRange.pessimisticMin < res.marginRange.expectedMin);
    assert.ok(res.marginRange.expectedMin < res.marginRange.optimisticMin);
    assert.match(res.marginRange.label, /to .* min$/);
  });

  it("11. widens confidence interval when telemetry becomes stale or GPS is absent", () => {
    const freshWithGps = computeConfidenceBand({
      remainingMarginMin: 20,
      lastApiUpdateAgeMin: 0,
      fogSeverity: "CLEAR",
      hasGps: true,
      historicalVarianceMin: 6,
    });
    const staleWithoutGps = computeConfidenceBand({
      remainingMarginMin: 20,
      lastApiUpdateAgeMin: 40,
      fogSeverity: "DENSE_FOG",
      hasGps: false,
      historicalVarianceMin: 12,
    });
    const widthFresh = freshWithGps.optimisticMin - freshWithGps.pessimisticMin;
    const widthStale = staleWithoutGps.optimisticMin - staleWithoutGps.pessimisticMin;
    assert.ok(widthStale > widthFresh);
    assert.ok(staleWithoutGps.pessimisticMin < freshWithGps.pessimisticMin);
  });

  it("12. resolves station lookup case-insensitively and returns null for invalid codes", () => {
    assert.equal(getStationByCode(" cnb ")?.code, "CNB");
    assert.equal(getStationByCode("ndls")?.code, "NDLS");
    assert.equal(getStationByCode(""), null);
    assert.equal(getStationByCode(null), null);
    assert.equal(getStationByCode("INVALID"), null);
  });

  it("13. extracts numeric train numbers cleanly and skips non-numeric labels", () => {
    assert.equal(extractTrainNumber("12302 Howrah Rajdhani"), "12302");
    assert.equal(extractTrainNumber("  22435 Vande Bharat "), "22435");
    assert.equal(extractTrainNumber("Direct Journey"), null);
    assert.equal(extractTrainNumber(null), null);
  });

  it("14. computes Haversine distances accurately", () => {
    const cnb = getStationByCode("CNB");
    const ndls = getStationByCode("NDLS");
    assert.equal(haversineKm(cnb.lat, cnb.lon, cnb.lat, cnb.lon), 0);
    const dist = haversineKm(ndls.lat, ndls.lon, cnb.lat, cnb.lon);
    assert.ok(dist > 370 && dist < 420);
  });

  it("15. attaches rescue trains only on AT_RISK/MISSED and uses smooth non-GPS fallback", () => {
    const gwl = getStationByCode("GWL");
    const safeRes = evaluateTripRisk({
      trip: { scheduledGapMin: 60, travelerType: "solo", mode: "LIVE" },
      station: gwl,
      weather: { visibilityMeters: 1500, fogSeverity: "CLEAR", honestyBadge: "LIVE" },
      telemetry: { reportedDelayMin: 0, lastApiUpdateAgeMin: 5 },
    });
    assert.equal(safeRes.status, "SAFE");
    assert.equal(safeRes.rescueTrains.length, 0);

    const vis120Curve = computeFogSpeedCurve(120);
    const denseFallback = evaluateTripRisk({
      trip: { scheduledGapMin: 48, travelerType: "solo", mode: "LIVE" },
      station: gwl,
      weather: { visibilityMeters: 120, fogSeverity: "DENSE_FOG", honestyBadge: "LIVE" },
      telemetry: { reportedDelayMin: 0, lastApiUpdateAgeMin: 0 },
    });
    assert.equal(denseFallback.fogPenaltyMin, vis120Curve.staticFallbackPenaltyMin);
    assert.equal(denseFallback.status, "AT_RISK");
    assert.ok(denseFallback.rescueTrains.length > 0 && denseFallback.rescueTrains.length <= 3);
  });

  it("16. suppresses AT_RISK escalation on sensor conflict (LIVE dense fog vs >=80 km/h GPS)", () => {
    const cnb = getStationByCode("CNB");
    const res = evaluateTripRisk({
      trip: { scheduledGapMin: 30, travelerType: "solo", mode: "LIVE" },
      station: cnb,
      weather: { visibilityMeters: 150, fogSeverity: "DENSE_FOG", honestyBadge: "LIVE" },
      telemetry: {
        mode: "LIVE",
        currentLat: 26.62,
        currentLon: 79.49,
        gpsSpeedKmh: 88,
        reportedDelayMin: 0,
        lastApiUpdateAgeMin: 2,
      },
    });
    assert.equal(res.sensorConflict, true);
    if (res.status === "AT_RISK") {
      const esc = shouldTriggerEscalation({
        previousStatus: "SAFE",
        nextStatus: res.status,
        sensorConflict: res.sensorConflict,
      });
      assert.equal(esc.trigger, false);
      assert.equal(esc.reason, "SENSOR_CONFLICT_SUPPRESSED");
    }
  });

  it("17. never suppresses imminent MISSED escalation even when sensorConflict is true", () => {
    const esc = shouldTriggerEscalation({
      previousStatus: "SAFE",
      nextStatus: "MISSED",
      sensorConflict: true,
    });
    assert.equal(esc.trigger, true);
    assert.equal(esc.reason, "NEW_ALERT_TRANSITION");
  });

  it("18. enforces Step Functions state transitions, acked/completed guards, and maxAlertCount", () => {
    assert.equal(shouldTriggerEscalation({ previousStatus: "SAFE", nextStatus: "SAFE" }).trigger, false);
    assert.equal(
      shouldTriggerEscalation({ previousStatus: "AT_RISK", nextStatus: "AT_RISK" }).reason,
      "NO_ESCALATING_TRANSITION"
    );
    assert.equal(
      shouldTriggerEscalation({ previousStatus: "SAFE", nextStatus: "MISSED", acknowledged: true }).reason,
      "ALREADY_ACKNOWLEDGED"
    );
    assert.equal(
      shouldTriggerEscalation({ previousStatus: "SAFE", nextStatus: "MISSED", tripCompleted: true }).reason,
      "TRIP_COMPLETED"
    );
    assert.equal(
      shouldTriggerEscalation({
        previousStatus: "SAFE",
        nextStatus: "AT_RISK",
        alertCount: 3,
        maxAlertCount: 3,
      }).reason,
      "MAX_ALERT_COUNT_REACHED"
    );
  });

  it("19. enforces exact 10-minute debounce window while allowing AT_RISK -> MISSED escalation", () => {
    const now = Date.now();
    assert.equal(
      shouldTriggerEscalation({
        previousStatus: "SAFE",
        nextStatus: "AT_RISK",
        alertCount: 1,
        lastAlertAt: new Date(now - (ALERT_DEBOUNCE_MS - 1000)).toISOString(),
        nowMs: now,
      }).reason,
      "DEBOUNCED"
    );
    assert.equal(
      shouldTriggerEscalation({
        previousStatus: "SAFE",
        nextStatus: "AT_RISK",
        alertCount: 1,
        lastAlertAt: new Date(now - (ALERT_DEBOUNCE_MS + 1000)).toISOString(),
        nowMs: now,
      }).trigger,
      true
    );
    assert.equal(
      shouldTriggerEscalation({
        previousStatus: "AT_RISK",
        nextStatus: "MISSED",
        alertCount: 1,
        lastAlertAt: new Date(now - 2 * 60 * 1000).toISOString(),
        nowMs: now,
      }).trigger,
      true
    );
  });

  it("20. caps Hindi Polly voice summary at <=280 chars across SAFE/AT_RISK/MISSED", () => {
    const cnb = getStationByCode("CNB");
    for (const status of ["SAFE", "AT_RISK", "MISSED"]) {
      const text = buildHindiSummaryText({
        trip: {
          incomingTrain: "12302 Very Long Incoming Train Name Express Special Superfast",
          connectingTrain: "12418 Very Long Connecting Train Name Express Special Superfast",
        },
        station: cnb,
        status,
        remainingMarginMin: -12,
        rescueTrains: cnb.rescueTrains,
      });
      assert.ok(text.length <= 280, `Exceeded 280 chars for ${status}: ${text.length}`);
    }
  });

  it("21. respects overrideVisibilityMeters only in GPS_REPLAY mode, never LIVE mode", async () => {
    const cnb = getStationByCode("CNB");
    const mockFetch = async () => ({
      ok: true,
      json: async () => ({ current: { visibility: 1800, temperature_2m: 18, weather_code: 1 } }),
    });

    const replayWeather = await getStationWeather({
      station: cnb,
      mode: "GPS_REPLAY",
      overrideVisibilityMeters: 85,
      fetchFn: mockFetch,
    });
    assert.equal(replayWeather.weatherSource, "SIMULATED_OVERRIDE");
    assert.equal(replayWeather.fogSeverity, "DENSE_FOG");

    const liveWeather = await getStationWeather({
      station: cnb,
      mode: "LIVE",
      overrideVisibilityMeters: 85,
      fetchFn: mockFetch,
    });
    assert.equal(liveWeather.weatherSource, "LIVE_OPEN_METEO");
    assert.equal(liveWeather.visibilityMeters, 1800);
    assert.equal(liveWeather.fogSeverity, "CLEAR");
  });

  it("22. falls back gracefully on Open-Meteo timeout, HTTP 500, and null JSON fields", async () => {
    const cnb = getStationByCode("CNB");

    const timeoutRes = await getStationWeather({
      station: cnb,
      mode: "LIVE",
      fetchFn: async () => {
        const err = new Error("The operation was aborted");
        err.name = "AbortError";
        throw err;
      },
    });
    assert.equal(timeoutRes.weatherSource, "FALLBACK_UNAVAILABLE");
    assert.equal(timeoutRes.visibilityMeters, 1000);
    assert.equal(timeoutRes.fogSeverity, "CLEAR");

    const http500Res = await getStationWeather({
      station: cnb,
      mode: "LIVE",
      fetchFn: async () => ({ ok: false, status: 500 }),
    });
    assert.equal(http500Res.weatherSource, "FALLBACK_UNAVAILABLE");

    const nullFieldRes = await getStationWeather({
      station: cnb,
      mode: "LIVE",
      fetchFn: async () => ({
        ok: true,
        json: async () => ({
          current: { visibility: null, temperature_2m: null, weather_code: null },
          hourly: { visibility: [null] },
        }),
      }),
    });
    assert.equal(nullFieldRes.weatherSource, "LIVE_OPEN_METEO");
    assert.equal(nullFieldRes.visibilityMeters, 1200);
    assert.equal(nullFieldRes.temperatureC, null);
  });
});
