import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildHindiSummaryText,
  calculatePlatformBuffer,
  classifyActivityFromSpeed,
  classifyFogSeverity,
  evaluateTripRisk,
  getStationByCode,
  haversineKm,
  shouldTriggerEscalation,
} from "../src/coreLogic.mjs";

describe("Fog Mode Core Logic", () => {
  it("classifies fog visibility thresholds accurately", () => {
    assert.equal(classifyFogSeverity(120), "DENSE_FOG");
    assert.equal(classifyFogSeverity(199), "DENSE_FOG");
    assert.equal(classifyFogSeverity(200), "MODERATE_FOG");
    assert.equal(classifyFogSeverity(599), "MODERATE_FOG");
    assert.equal(classifyFogSeverity(600), "CLEAR");
  });

  it("auto-detects activity state from GPS speed", () => {
    assert.equal(classifyActivityFromSpeed(null), "UNKNOWN");
    assert.equal(classifyActivityFromSpeed(0.5), "STATIONARY");
    assert.equal(classifyActivityFromSpeed(4.5), "WALKING");
    assert.equal(classifyActivityFromSpeed(14), "SLOW_TRANSIT");
    assert.equal(classifyActivityFromSpeed(65), "IN_TRAIN");
  });

  it("calculates platform walking buffer for solo, family, and GPS_WALK_AUTO", () => {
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

  it("computes Haversine distance and dense-fog 55 km/h speed cap", () => {
    const cnb = getStationByCode("CNB");
    assert.ok(cnb);
    const dist = haversineKm(28.6429, 77.2191, cnb.lat, cnb.lon);
    assert.ok(dist > 370 && dist < 420);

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
        gpsSpeedKmh: 80, // Should be capped at 55 km/h in DENSE_FOG
        reportedDelayMin: 28,
        lastApiUpdateAgeMin: 40,
      },
    });

    assert.equal(res.effectiveSpeedKmh, 55);
    assert.equal(res.staleDataWarning, true);
    assert.equal(res.staleDriftMin, 16);
    assert.equal(res.status, "MISSED");
    assert.equal(res.rescueTrains.length, 3);
  });

  it("applies non-GPS fog fallback penalties and keeps SAFE when margin clears buffer + 15m", () => {
    const gwl = getStationByCode("GWL");
    assert.ok(gwl);

    const safeRes = evaluateTripRisk({
      trip: { scheduledGapMin: 60, travelerType: "solo", mode: "LIVE" },
      station: gwl,
      weather: { visibilityMeters: 1500, fogSeverity: "CLEAR", honestyBadge: "LIVE" },
      telemetry: { reportedDelayMin: 0, lastApiUpdateAgeMin: 5 },
    });
    assert.equal(safeRes.status, "SAFE");
    assert.equal(safeRes.rescueTrains.length, 0);

    const denseFallback = evaluateTripRisk({
      trip: { scheduledGapMin: 45, travelerType: "solo", mode: "LIVE" },
      station: gwl,
      weather: { visibilityMeters: 120, fogSeverity: "DENSE_FOG", honestyBadge: "LIVE" },
      telemetry: { reportedDelayMin: 0, lastApiUpdateAgeMin: 0 },
    });
    assert.equal(denseFallback.fogPenaltyMin, 25);
    assert.equal(denseFallback.remainingMarginMin, 20);
    assert.equal(denseFallback.status, "AT_RISK");
    assert.ok(denseFallback.rescueTrains.length > 0);
  });

  it("caps Hindi Polly voice summary at 280 chars", () => {
    const cnb = getStationByCode("CNB");
    const longText = buildHindiSummaryText({
      trip: {
        incomingTrain: "12302 Very Long Incoming Train Name Express Special Superfast",
        connectingTrain: "12418 Very Long Connecting Train Name Express Special Superfast",
      },
      station: cnb,
      status: "MISSED",
      remainingMarginMin: -12,
      rescueTrains: cnb.rescueTrains,
    });
    assert.ok(longText.length <= 280);
  });

  it("enforces Step Functions transition, debounce, and maxAlertCount caps", () => {
    assert.equal(shouldTriggerEscalation({ previousStatus: "SAFE", nextStatus: "SAFE" }).trigger, false);
    assert.equal(
      shouldTriggerEscalation({ previousStatus: "SAFE", nextStatus: "AT_RISK", alertCount: 0 }).trigger,
      true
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
    const now = Date.now();
    assert.equal(
      shouldTriggerEscalation({
        previousStatus: "SAFE",
        nextStatus: "AT_RISK",
        alertCount: 1,
        lastAlertAt: new Date(now - 2 * 60 * 1000).toISOString(),
        nowMs: now,
      }).reason,
      "DEBOUNCED"
    );
    // Escalation AT_RISK -> MISSED bypasses debounce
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
});
