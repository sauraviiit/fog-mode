import { GetCommand } from "@aws-sdk/lib-dynamodb";
import {
  evaluateTripRisk,
  getStationByCode,
  getStationWeather,
} from "./coreLogic.mjs";
import {
  CACHE_TABLE,
  TRIPS_TABLE,
  ddbDocClient,
  jsonResponse,
  parseJsonBody,
  persistAndMaybeEscalate,
} from "./awsClients.mjs";

/**
 * POST /trips/{tripId}/evaluate
 * Evaluates live or simulated GPS/weather telemetry and triggers Step Functions if needed.
 */
export async function handler(event) {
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

    const evaluation = evaluateTripRisk({
      trip,
      station,
      weather,
      telemetry: {
        mode,
        currentLat: body.currentLat,
        currentLon: body.currentLon,
        gpsSpeedKmh: body.gpsSpeedKmh,
        reportedDelayMin: body.reportedDelayMin,
        lastApiUpdateAgeMin: body.lastApiUpdateAgeMin,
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
