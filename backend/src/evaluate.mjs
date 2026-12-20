import { GetCommand } from "@aws-sdk/lib-dynamodb";
import {
  classifyActivityFromSpeed,
  evaluateTripRisk,
  getStationByCode,
  getStationWeather,
} from "./coreLogic.mjs";
import {
  CACHE_TABLE,
  TRIPS_TABLE,
  ddbDocClient,
  getPeerTrainTelemetry,
  jsonResponse,
  parseJsonBody,
  persistAndMaybeEscalate,
  publishPeerTrainTelemetry,
  withCors,
} from "./awsClients.mjs";

/**
 * POST /trips/{tripId}/evaluate
 * Evaluates live or simulated GPS/weather telemetry and triggers Step Functions if needed.
 */
export async function handler(event) {
  const response = await evaluateRequest(event);
  return withCors(event, response);
}

async function evaluateRequest(event) {
  try {
    const tripId = event?.pathParameters?.tripId;
    if (!tripId) {
      return jsonResponse(400, { error: "Missing tripId path parameter" });
    }

    const body = parseJsonBody(event);
    const existing = await ddbDocClient.send(
      new GetCommand({
        TableName: TRIPS_TABLE,
        Key: { tripId },
      })
    );

    const trip = existing.Item;
    if (!trip) {
      return jsonResponse(404, { error: "Trip not found", tripId });
    }

    const station = getStationByCode(trip.transferStationCode);
    if (!station) {
      return jsonResponse(400, {
        error: `Unknown station code on trip: ${trip.transferStationCode}`,
      });
    }

    const mode = body.mode === "GPS_REPLAY" ? "GPS_REPLAY" : body.mode === "LIVE" ? "LIVE" : trip.mode || "LIVE";

    const weather = await getStationWeather({
      station,
      mode,
      overrideVisibilityMeters: body.overrideVisibilityMeters,
      ddbDocClient,
      cacheTableName: CACHE_TABLE,
    });

    const hasOwnGps =
      body.currentLat !== undefined &&
      body.currentLat !== null &&
      body.currentLon !== undefined &&
      body.currentLon !== null;

    let telemetryLat = body.currentLat;
    let telemetryLon = body.currentLon;
    let telemetrySpeed = body.gpsSpeedKmh;
    let telemetryDelay = body.reportedDelayMin;
    let telemetryAge = body.lastApiUpdateAgeMin;
    let physicsSourceOverride = null;

    if (hasOwnGps && mode === "LIVE" && body.shareTrainTelemetry !== false) {
      const activityState = classifyActivityFromSpeed(body.gpsSpeedKmh);
      await publishPeerTrainTelemetry({
        trainLabel: trip.incomingTrain,
        lat: body.currentLat,
        lon: body.currentLon,
        speedKmh: body.gpsSpeedKmh,
        reportedDelayMin: body.reportedDelayMin ?? trip.reportedDelayMin ?? 0,
        activityState,
        mode,
      });
    } else if (!hasOwnGps && mode === "LIVE") {
      // Waiting passenger: use fresh peer telemetry from another Fog Mode passenger onboard this train if available
      const peer = await getPeerTrainTelemetry(trip.incomingTrain);
      if (peer) {
        telemetryLat = peer.lat;
        telemetryLon = peer.lon;
        telemetrySpeed = peer.speedKmh;
        telemetryDelay = body.reportedDelayMin ?? peer.reportedDelayMin;
        telemetryAge = peer.ageMin;
        physicsSourceOverride = "PEER_GPS_CROWDSOURCED";
      }
    }

    const evaluation = evaluateTripRisk({
      trip,
      station,
      weather,
      telemetry: {
        mode,
        currentLat: telemetryLat,
        currentLon: telemetryLon,
        gpsSpeedKmh: telemetrySpeed,
        reportedDelayMin: telemetryDelay,
        lastApiUpdateAgeMin: telemetryAge,
        physicsSourceOverride,
      },
    });

    const extraUpdates = {};
    if (body.currentLat !== undefined && body.currentLon !== undefined) {
      extraUpdates.lastTelemetry = {
        currentLat: body.currentLat,
        currentLon: body.currentLon,
        gpsSpeedKmh: body.gpsSpeedKmh ?? null,
        updatedAt: evaluation.evaluatedAt,
      };
    }

    const { trip: updatedTrip, escalation } = await persistAndMaybeEscalate({
      trip,
      evaluation,
      extraUpdates,
    });

    return jsonResponse(200, {
      trip: updatedTrip,
      evaluation,
      escalation,
    });
  } catch (err) {
    if (err instanceof SyntaxError) {
      return jsonResponse(400, { error: "Invalid JSON request body" });
    }
    console.error("Evaluate handler error:", err);
    return jsonResponse(500, { error: "Internal server error", message: err?.message });
  }
}
