import { QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import {
  evaluateTripRisk,
  getStationByCode,
  getStationWeather,
} from "./coreLogic.mjs";
import {
  CACHE_TABLE,
  TRIPS_TABLE,
  ddbDocClient,
  persistAndMaybeEscalate,
} from "./awsClients.mjs";

const POLL_QUERY_LIMIT = 25;

/**
 * EventBridge scheduled monitor (rate(15 minutes)).
 * Queries ONLY ActiveTripsIndex sparse GSI (never Scan) with Limit: 25.
 */
export async function handler() {
  const nowMs = Date.now();
  const res = await ddbDocClient.send(
    new QueryCommand({
      TableName: TRIPS_TABLE,
      IndexName: "ActiveTripsIndex",
      KeyConditionExpression: "activeFlag = :active",
      ExpressionAttributeValues: {
        ":active": "ACTIVE",
      },
      Limit: POLL_QUERY_LIMIT,
    })
  );

  const trips = res.Items ?? [];
  const summary = {
    polledCount: trips.length,
    evaluated: 0,
    skipped: 0,
    escalationsTriggered: 0,
  };

  for (const trip of trips) {
    if (
      trip.tripCompleted ||
      trip.status === "COMPLETED" ||
      trip.status === "ARCHIVED"
    ) {
      summary.skipped += 1;
      continue;
    }

    if (trip.journeyWindowEndAt && new Date(trip.journeyWindowEndAt).getTime() < nowMs) {
      await ddbDocClient.send(
        new UpdateCommand({
          TableName: TRIPS_TABLE,
          Key: { tripId: trip.tripId },
          UpdateExpression: "SET #st = :archived, updatedAt = :now REMOVE activeFlag",
          ExpressionAttributeNames: { "#st": "status" },
          ExpressionAttributeValues: {
            ":archived": "ARCHIVED",
            ":now": new Date(nowMs).toISOString(),
          },
        })
      );
      summary.skipped += 1;
      continue;
    }

    const station = getStationByCode(trip.transferStationCode);
    if (!station) {
      summary.skipped += 1;
      continue;
    }

    const weather = await getStationWeather({
      station,
      mode: "LIVE",
      ddbDocClient,
      cacheTableName: CACHE_TABLE,
    });

    const telemetryAgeMin = trip.lastTelemetry?.updatedAt
      ? Math.max(
          0,
          Math.round((nowMs - new Date(trip.lastTelemetry.updatedAt).getTime()) / 60000)
        )
      : 0;

    const evaluation = evaluateTripRisk({
      trip,
      station,
      weather,
      telemetry: {
        mode: trip.mode === "GPS_REPLAY" ? "GPS_REPLAY" : "LIVE",
        currentLat: trip.lastTelemetry?.currentLat,
        currentLon: trip.lastTelemetry?.currentLon,
        gpsSpeedKmh: trip.lastTelemetry?.gpsSpeedKmh,
        reportedDelayMin: trip.reportedDelayMin ?? 0,
        lastApiUpdateAgeMin: Math.max(trip.lastApiUpdateAgeMin ?? 0, telemetryAgeMin),
      },
    });

    const { escalation } = await persistAndMaybeEscalate({ trip, evaluation });
    summary.evaluated += 1;
    if (escalation.triggered) {
      summary.escalationsTriggered += 1;
    }
  }

  console.log("Scheduled poll summary:", JSON.stringify(summary));
  return summary;
}
