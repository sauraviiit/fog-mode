import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATIONS_PATH = join(__dirname, "..", "data", "stations.json");

export const STATIONS = JSON.parse(readFileSync(STATIONS_PATH, "utf-8"));
const STATIONS_BY_CODE = new Map(STATIONS.map((s) => [s.code.toUpperCase(), s]));

export const WEATHER_CACHE_TTL_SECONDS = 420; // 7 minutes
export const DEFAULT_MAX_ALERT_COUNT = 3;
export const ALERT_DEBOUNCE_MS = 10 * 60 * 1000; // 10 minutes between same-severity alerts

/**
 * Look up a preloaded North India junction by station code.
 */
export function getStationByCode(stationCode) {
  if (!stationCode || typeof stationCode !== "string") return null;
  return STATIONS_BY_CODE.get(stationCode.trim().toUpperCase()) ?? null;
}

/**
 * Compute great-circle distance in kilometers using the Haversine formula.
 */
export function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const NORMAL_CRUISE_SPEED_KMH = 95;
export const MIN_FOG_SPEED_RATIO = 0.42; // ~40 km/h floor at <= 50m extreme fog
export const MAX_STATIC_FOG_PENALTY_MIN = 32;

/**
 * Smooth continuous visibility-to-speed curve across [50m, 600m].
 * Returns effective speed ratio in [0.42, 1.0], dynamic speed cap (km/h),
 * and smooth static fallback penalty (minutes) when GPS coordinates are absent.
 */
export function computeFogSpeedCurve(visibilityMeters) {
  if (typeof visibilityMeters !== "number" || !Number.isFinite(visibilityMeters)) {
    return {
      visibilityMeters: null,
      speedRatio: 1,
      fogSpeedCapKmh: NORMAL_CRUISE_SPEED_KMH,
      staticFallbackPenaltyMin: 0,
    };
  }

  const vis = Math.max(0, visibilityMeters);
  if (vis >= 600) {
    return {
      visibilityMeters: vis,
      speedRatio: 1,
      fogSpeedCapKmh: NORMAL_CRUISE_SPEED_KMH,
      staticFallbackPenaltyMin: 0,
    };
  }

  const clamped = Math.max(50, Math.min(600, vis));
  const u = (clamped - 50) / (600 - 50); // 0 at 50m -> 1 at 600m
  const smooth = 3 * u * u - 2 * u * u * u; // smoothstep in [0, 1]
  const speedRatio = Number((MIN_FOG_SPEED_RATIO + (1 - MIN_FOG_SPEED_RATIO) * smooth).toFixed(4));
  const fogSpeedCapKmh = Math.round(NORMAL_CRUISE_SPEED_KMH * speedRatio);
  const staticFallbackPenaltyMin = Math.max(
    1,
    Math.round(MAX_STATIC_FOG_PENALTY_MIN * (1 - smooth))
  );

  return {
    visibilityMeters: vis,
    speedRatio,
    fogSpeedCapKmh,
    staticFallbackPenaltyMin,
  };
}

/**
 * Compute asymmetric confidence interval [pessimisticMin, optimisticMin] around
 * expected remaining margin using stale-API age, fog severity, GPS availability,
 * and historical corridor delay variance.
 */
export function computeConfidenceBand({
  remainingMarginMin,
  lastApiUpdateAgeMin = 0,
  fogSeverity = "CLEAR",
  hasGps = false,
  historicalVarianceMin = 6,
}) {
  const safeVariance = Math.max(0, Number(historicalVarianceMin) || 0);
  const baseVarianceHalf = Math.max(3, Math.round(safeVariance * 0.5));
  const fogSpread = fogSeverity === "DENSE_FOG" ? 6 : fogSeverity === "MODERATE_FOG" ? 3 : 1;
  const staleUncertaintyMin = Math.round(Math.max(0, lastApiUpdateAgeMin) * 0.25);
  const noGpsUncertaintyMin = hasGps ? 0 : 4;

  const downsideSpread = baseVarianceHalf + fogSpread + staleUncertaintyMin + noGpsUncertaintyMin;
  const upsideSpread =
    Math.max(3, Math.round(safeVariance * 0.4)) +
    (fogSeverity === "CLEAR" ? 2 : 1) +
    (lastApiUpdateAgeMin >= 30 ? 3 : 1);

  const expectedMin = Math.round(remainingMarginMin);
  const pessimisticMin = Math.round(expectedMin - downsideSpread);
  const optimisticMin = Math.round(expectedMin + upsideSpread);

  const fmt = (n) => (n >= 0 ? `+${n}` : `${n}`);
  return {
    pessimisticMin,
    expectedMin,
    optimisticMin,
    staleUncertaintyMin,
    varianceMin: safeVariance,
    label: `${fmt(pessimisticMin)} to ${fmt(optimisticMin)} min`,
  };
}

/**
 * Classify Open-Meteo or simulated visibility (meters) into fog severity.
 */
export function classifyFogSeverity(visibilityMeters) {
  if (typeof visibilityMeters !== "number" || !Number.isFinite(visibilityMeters)) {
    return "CLEAR";
  }
  if (visibilityMeters < 200) return "DENSE_FOG";
  if (visibilityMeters < 600) return "MODERATE_FOG";
  return "CLEAR";
}

/**
 * Fetch live weather from Open-Meteo with DynamoDB TTL caching and graceful fallback.
 * Replay mode can explicitly supply overrideVisibilityMeters, marked SIMULATED_OVERRIDE.
 */
export async function getStationWeather({
  station,
  mode = "LIVE",
  overrideVisibilityMeters = null,
  ddbDocClient = null,
  cacheTableName = null,
  fetchFn = globalThis.fetch,
}) {
  const normalizedMode = mode === "GPS_REPLAY" ? "GPS_REPLAY" : "LIVE";
  const hasOverride =
    normalizedMode === "GPS_REPLAY" &&
    overrideVisibilityMeters !== null &&
    overrideVisibilityMeters !== undefined &&
    Number.isFinite(Number(overrideVisibilityMeters));

  if (hasOverride) {
    const visibilityMeters = Math.max(0, Math.round(Number(overrideVisibilityMeters)));
    return {
      visibilityMeters,
      temperatureC: 7.5,
      weatherCode: visibilityMeters < 600 ? 45 : 3,
      fogSeverity: classifyFogSeverity(visibilityMeters),
      weatherSource: "SIMULATED_OVERRIDE",
      honestyBadge: "SIMULATED",
      cached: false,
      fetchedAt: new Date().toISOString(),
    };
  }

  const cacheKey = `WEATHER#${station.code}`;
  const nowSec = Math.floor(Date.now() / 1000);

  if (ddbDocClient && cacheTableName) {
    try {
      const cachedRes = await ddbDocClient.send(
        new GetCommand({
          TableName: cacheTableName,
          Key: { cacheKey },
        })
      );
      const item = cachedRes?.Item;
      if (item && Number(item.expiresAt) > nowSec) {
        return {
          visibilityMeters: item.visibilityMeters,
          temperatureC: item.temperatureC ?? null,
          weatherCode: item.weatherCode ?? null,
          fogSeverity: classifyFogSeverity(item.visibilityMeters),
          weatherSource: "LIVE_OPEN_METEO_CACHE",
          honestyBadge: "LIVE",
          cached: true,
          fetchedAt: item.fetchedAt,
        };
      }
    } catch (err) {
      console.warn("FogModeCache read failed, falling back to live fetch:", err?.message);
    }
  }

  const url = `https://api.open-meteo.com/v1/forecast?latitude=${station.lat}&longitude=${station.lon}&current=visibility,temperature_2m,weather_code&hourly=visibility&forecast_hours=1`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 4500);

  try {
    const response = await fetchFn(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`Open-Meteo HTTP ${response.status}`);
    }
    const data = await response.json();
    const current = data?.current ?? {};
    const hourlyVisibility = data?.hourly?.visibility?.[0];
    const rawVisibility = current.visibility ?? hourlyVisibility;
    const visibilityMeters =
      rawVisibility !== null &&
      rawVisibility !== undefined &&
      rawVisibility !== "" &&
      Number.isFinite(Number(rawVisibility))
        ? Math.round(Number(rawVisibility))
        : 1200;
    const temperatureC =
      current.temperature_2m !== null &&
      current.temperature_2m !== undefined &&
      current.temperature_2m !== "" &&
      Number.isFinite(Number(current.temperature_2m))
        ? Number(current.temperature_2m)
        : null;
    const weatherCode =
      current.weather_code !== null &&
      current.weather_code !== undefined &&
      current.weather_code !== "" &&
      Number.isFinite(Number(current.weather_code))
        ? Number(current.weather_code)
        : null;
    const fetchedAt = new Date().toISOString();

    if (ddbDocClient && cacheTableName) {
      try {
        await ddbDocClient.send(
          new PutCommand({
            TableName: cacheTableName,
            Item: {
              cacheKey,
              stationCode: station.code,
              visibilityMeters,
              temperatureC,
              weatherCode,
              fetchedAt,
              expiresAt: nowSec + WEATHER_CACHE_TTL_SECONDS,
            },
          })
        );
      } catch (cacheErr) {
        console.warn("FogModeCache write failed:", cacheErr?.message);
      }
    }

    return {
      visibilityMeters,
      temperatureC,
      weatherCode,
      fogSeverity: classifyFogSeverity(visibilityMeters),
      weatherSource: "LIVE_OPEN_METEO",
      honestyBadge: "LIVE",
      cached: false,
      fetchedAt,
    };
  } catch (err) {
    console.warn("Open-Meteo fetch failed, using graceful fallback:", err?.message);
    return {
      visibilityMeters: 1000,
      temperatureC: null,
      weatherCode: null,
      fogSeverity: "CLEAR",
      weatherSource: "FALLBACK_UNAVAILABLE",
      honestyBadge: "LIVE",
      cached: false,
      weatherError: err?.message ?? "Weather fetch error",
      fetchedAt: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Extract leading numeric train number (e.g. "12302" from "12302 Howrah Rajdhani").
 */
export function extractTrainNumber(trainLabel) {
  if (!trainLabel || typeof trainLabel !== "string") return null;
  const match = trainLabel.trim().match(/^(\d{4,5})\b/);
  return match ? match[1] : null;
}

/**
 * Auto-detect user motion state from GPS speed (km/h).
 */
export function classifyActivityFromSpeed(speedKmh) {
  if (speedKmh === null || speedKmh === undefined || !Number.isFinite(Number(speedKmh))) {
    return "UNKNOWN";
  }
  const s = Number(speedKmh);
  if (s < 2) return "STATIONARY";
  if (s < 9) return "WALKING";
  if (s < 18) return "SLOW_TRANSIT";
  return "IN_TRAIN";
}

/**
 * Compute platform transfer walking + foot-over-bridge buffer in minutes.
 * Automatically uses measured GPS walking speed if user is currently walking.
 */
export function calculatePlatformBuffer({
  maxWalkMeters,
  travelerType = "solo",
  detectedWalkSpeedMps = null,
}) {
  const normalizedType = travelerType === "family" ? "family" : "solo";
  const hasDetectedWalk =
    typeof detectedWalkSpeedMps === "number" &&
    Number.isFinite(detectedWalkSpeedMps) &&
    detectedWalkSpeedMps >= 0.45 &&
    detectedWalkSpeedMps <= 1.6;
  const walkSpeedMps = hasDetectedWalk
    ? Math.round(detectedWalkSpeedMps * 100) / 100
    : normalizedType === "family"
      ? 0.7
      : 1.15;
  const exitAndBridgeMin = normalizedType === "family" ? 10 : 7;
  const walkMinutes = maxWalkMeters / walkSpeedMps / 60;
  const platformBufferMin = Math.ceil(walkMinutes + exitAndBridgeMin);

  return {
    travelerType: normalizedType,
    maxWalkMeters,
    walkSpeedMps,
    walkSpeedSource: hasDetectedWalk ? "GPS_WALK_AUTO" : "PROFILE_DEFAULT",
    exitAndBridgeMin,
    platformBufferMin,
  };
}

/**
 * Pure connection-risk evaluation combining weather, Haversine GPS physics,
 * patchy-data drift, and station platform walking buffer.
 */
export function evaluateTripRisk({ trip, station, weather, telemetry = {} }) {
  const mode = telemetry.mode === "GPS_REPLAY" ? "GPS_REPLAY" : trip.mode === "GPS_REPLAY" ? "GPS_REPLAY" : "LIVE";
  const scheduledGapMin = Number(trip.scheduledGapMin ?? 0);
  const reportedDelayMin = Math.max(0, Number(telemetry.reportedDelayMin ?? trip.reportedDelayMin ?? 0) || 0);
  const lastApiUpdateAgeMin = Math.max(
    0,
    Number(telemetry.lastApiUpdateAgeMin ?? trip.lastApiUpdateAgeMin ?? 0) || 0
  );

  const hasGps =
    telemetry.currentLat !== null &&
    telemetry.currentLat !== undefined &&
    telemetry.currentLon !== null &&
    telemetry.currentLon !== undefined &&
    Number.isFinite(Number(telemetry.currentLat)) &&
    Number.isFinite(Number(telemetry.currentLon));

  const fogSeverity = weather.fogSeverity;
  const rawGpsSpeed =
    telemetry.gpsSpeedKmh !== null &&
    telemetry.gpsSpeedKmh !== undefined &&
    Number.isFinite(Number(telemetry.gpsSpeedKmh))
      ? Math.max(0, Number(telemetry.gpsSpeedKmh))
      : null;

  const detectedActivity = classifyActivityFromSpeed(rawGpsSpeed);
  const detectedWalkSpeedMps =
    detectedActivity === "WALKING" && rawGpsSpeed !== null ? rawGpsSpeed / 3.6 : null;

  let remainingDistanceKm = null;
  let effectiveSpeedKmh = null;
  let fogPenaltyMin = 0;
  let physicsSource = "STATIC_FOG_FALLBACK";
  const fogCurve = computeFogSpeedCurve(weather.visibilityMeters);

  if (hasGps) {
    remainingDistanceKm = Math.round(
      haversineKm(Number(telemetry.currentLat), Number(telemetry.currentLon), station.lat, station.lon) * 10
    ) / 10;
    const normalSpeedKmh = NORMAL_CRUISE_SPEED_KMH;
    if (fogSeverity !== "CLEAR") {
      effectiveSpeedKmh =
        rawGpsSpeed && rawGpsSpeed > 0
          ? Math.min(rawGpsSpeed, fogCurve.fogSpeedCapKmh)
          : fogCurve.fogSpeedCapKmh;
    } else {
      effectiveSpeedKmh =
        rawGpsSpeed && rawGpsSpeed > 0 ? Math.min(rawGpsSpeed, normalSpeedKmh) : normalSpeedKmh;
    }

    const normalTimeMin = (remainingDistanceKm / normalSpeedKmh) * 60;
    const projectedTimeMin = (remainingDistanceKm / effectiveSpeedKmh) * 60;
    fogPenaltyMin = Math.max(0, Math.round(projectedTimeMin - normalTimeMin));
    physicsSource =
      telemetry.physicsSourceOverride ||
      (mode === "GPS_REPLAY" ? "SIMULATED_GPS_HAVERSINE" : "LIVE_GPS_HAVERSINE");
  } else {
    fogPenaltyMin = fogCurve.staticFallbackPenaltyMin;
  }

  const staleDataWarning = lastApiUpdateAgeMin >= 30;
  const staleDriftMin =
    staleDataWarning && fogSeverity !== "CLEAR" ? Math.round(lastApiUpdateAgeMin * 0.4) : 0;

  const buffer = calculatePlatformBuffer({
    maxWalkMeters: station.maxWalkMeters,
    travelerType: trip.travelerType,
    detectedWalkSpeedMps,
  });

  const totalLossMin = reportedDelayMin + fogPenaltyMin + staleDriftMin;
  const remainingMarginMin = Math.round(scheduledGapMin - totalLossMin);

  const marginRange = computeConfidenceBand({
    remainingMarginMin,
    lastApiUpdateAgeMin,
    fogSeverity,
    hasGps,
    historicalVarianceMin: telemetry.historicalVarianceMin ?? 6,
  });

  let status = "SAFE";
  if (remainingMarginMin < buffer.platformBufferMin) {
    status = "MISSED";
  } else if (remainingMarginMin < buffer.platformBufferMin + 15) {
    status = "AT_RISK";
  }

  // Detect live sensor conflict: coarse fog feed says DENSE_FOG while onboard GPS proves >=80 km/h cruising
  const sensorConflict = Boolean(
    hasGps &&
      mode === "LIVE" &&
      fogSeverity === "DENSE_FOG" &&
      rawGpsSpeed !== null &&
      rawGpsSpeed >= 80
  );

  const rescueTrains = status === "SAFE" ? [] : (station.rescueTrains ?? []).slice(0, 3);
  const reason = buildDecisionReason({
    status,
    fogSeverity,
    remainingMarginMin,
    platformBufferMin: buffer.platformBufferMin,
    reportedDelayMin,
    fogPenaltyMin,
    staleDriftMin,
  });

  const summaryTextHi = buildHindiSummaryText({
    trip,
    station,
    status,
    remainingMarginMin,
    rescueTrains,
  });

  return {
    status,
    reason,
    summaryTextHi,
    mode,
    scheduledGapMin,
    reportedDelayMin,
    fogPenaltyMin,
    fogSpeedRatio: fogCurve.speedRatio,
    fogSpeedCapKmh: fogCurve.fogSpeedCapKmh,
    staleDataWarning,
    staleDriftMin,
    lastApiUpdateAgeMin,
    totalLossMin,
    remainingMarginMin,
    marginRange,
    sensorConflict,
    platformBufferMin: buffer.platformBufferMin,
    bufferBreakdown: buffer,
    remainingDistanceKm,
    effectiveSpeedKmh,
    rawGpsSpeedKmh: rawGpsSpeed,
    detectedActivity,
    physicsSource,
    physicsBadge: hasGps
      ? telemetry.physicsSourceOverride === "PEER_GPS_CROWDSOURCED"
        ? "LIVE"
        : mode === "GPS_REPLAY"
          ? "SIMULATED"
          : "LIVE"
      : "PRELOADED",
    weather,
    rescueTrains,
    evaluatedAt: new Date().toISOString(),
  };
}

function buildDecisionReason({
  status,
  fogSeverity,
  remainingMarginMin,
  platformBufferMin,
  reportedDelayMin,
  fogPenaltyMin,
  staleDriftMin,
}) {
  const factors = [];
  if (reportedDelayMin > 0) factors.push(`${reportedDelayMin}m delay`);
  if (fogPenaltyMin > 0) factors.push(`${fogPenaltyMin}m ${fogSeverity.toLowerCase().replace("_", " ")}`);
  if (staleDriftMin > 0) factors.push(`${staleDriftMin}m stale-API drift`);
  const factorNote = factors.length > 0 ? ` (${factors.join(" + ")})` : "";

  if (status === "MISSED") {
    return `Margin ${remainingMarginMin}m is below ${platformBufferMin}m platform transfer buffer${factorNote}.`;
  }
  if (status === "AT_RISK") {
    return `Margin ${remainingMarginMin}m is within 15m of ${platformBufferMin}m transfer buffer${factorNote}.`;
  }
  return `Margin ${remainingMarginMin}m clears ${platformBufferMin}m transfer buffer${factorNote}.`;
}

/**
 * Generate concise Hindi voice alert text (strictly capped at 280 chars for Polly cost safety).
 */
export function buildHindiSummaryText({ trip, station, status, remainingMarginMin, rescueTrains }) {
  const train1 = trip.incomingTrain || "Train 1";
  const train2 = trip.connectingTrain || "Train 2";
  const nextTrain = rescueTrains?.[0];
  const rescueSnippet = nextTrain
    ? ` Vikalp train ${nextTrain.trainNumber} ${nextTrain.departure} baje hai.`
    : "";

  let raw;
  if (status === "MISSED") {
    raw = `Fog Mode Alert: ${station.name} par ${train1} se ${train2} connection miss ho sakta hai. Margin sirf ${remainingMarginMin} minute hai.${rescueSnippet}`;
  } else if (status === "AT_RISK") {
    raw = `Fog Mode Savdhan: ${station.name} par ${train1} se ${train2} connection risk mein hai. Margin ${remainingMarginMin} minute hai.${rescueSnippet}`;
  } else {
    raw = `Fog Mode Update: ${station.name} par aapka ${train2} connection abhi safe hai. Margin ${remainingMarginMin} minute hai.`;
  }

  return raw.length > 280 ? `${raw.slice(0, 277)}...` : raw;
}

/**
 * Guardrail check before starting a Step Functions escalation execution.
 * Enforces transition rules, per-trip maxAlertCount cap, and debounce window.
 */
export function shouldTriggerEscalation({
  previousStatus,
  nextStatus,
  alertCount = 0,
  lastAlertAt = null,
  maxAlertCount = DEFAULT_MAX_ALERT_COUNT,
  sensorConflict = false,
  tripCompleted = false,
  acknowledged = false,
  nowMs = Date.now(),
}) {
  if (tripCompleted || acknowledged) {
    return { trigger: false, reason: tripCompleted ? "TRIP_COMPLETED" : "ALREADY_ACKNOWLEDGED" };
  }
  if (nextStatus !== "AT_RISK" && nextStatus !== "MISSED") {
    return { trigger: false, reason: "STATUS_SAFE" };
  }
  if (alertCount >= maxAlertCount) {
    return { trigger: false, reason: "MAX_ALERT_COUNT_REACHED" };
  }
  if (sensorConflict && nextStatus === "AT_RISK") {
    return { trigger: false, reason: "SENSOR_CONFLICT_SUPPRESSED" };
  }

  const isTransitionIntoAlert =
    (!previousStatus || previousStatus === "SAFE") &&
    (nextStatus === "AT_RISK" || nextStatus === "MISSED");
  const isEscalation = previousStatus === "AT_RISK" && nextStatus === "MISSED";

  if (!isTransitionIntoAlert && !isEscalation) {
    return { trigger: false, reason: "NO_ESCALATING_TRANSITION" };
  }

  if (!isEscalation && lastAlertAt) {
    const elapsed = nowMs - new Date(lastAlertAt).getTime();
    if (Number.isFinite(elapsed) && elapsed < ALERT_DEBOUNCE_MS) {
      return { trigger: false, reason: "DEBOUNCED" };
    }
  }

  return { trigger: true, reason: isEscalation ? "ESCALATED_TO_MISSED" : "NEW_ALERT_TRANSITION" };
}
