import { randomUUID } from "node:crypto";
import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import {
  STATIONS,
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

const THIRTY_DAYS_SEC = 30 * 24 * 60 * 60;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

/**
 * Router for /stations, /trips, /trips/{tripId}, and /trips/{tripId}/ack.
 */
export async function handler(event) {
  try {
    const method = event?.requestContext?.http?.method ?? event?.httpMethod ?? "GET";
    const routeKey = event?.routeKey ?? `${method} ${event?.rawPath ?? ""}`;
    const tripId = event?.pathParameters?.tripId;

    if (method === "GET" && routeKey.includes("/stations")) {
      return jsonResponse(200, {
        honestyBadge: "PRELOADED",
        stations: STATIONS,
      });
    }

    if (method === "POST" && (routeKey === "POST /trips" || routeKey.endsWith("/trips"))) {
      return await createTrip(event);
    }

    if (method === "GET" && (routeKey === "GET /trips" || routeKey.endsWith("/trips"))) {
      return await listTrips();
    }

    if (method === "GET" && tripId && !routeKey.endsWith("/ack")) {
      return await getTrip(tripId);
    }

    if (method === "POST" && tripId && routeKey.endsWith("/ack")) {
      return await ackTrip(tripId, event);
    }

    return jsonResponse(404, { error: "Route not found", routeKey });
  } catch (err) {
    if (err instanceof SyntaxError) {
      return jsonResponse(400, { error: "Invalid JSON request body" });
    }
    console.error("Trips handler error:", err);
    return jsonResponse(500, { error: "Internal server error", message: err?.message });
  }
}

async function createTrip(event) {
  const body = parseJsonBody(event);
  const station = getStationByCode(body.transferStationCode);
  if (!station) {
    return jsonResponse(400, {
      error: "Invalid or missing transferStationCode. Must match /stations list.",
    });
  }

  const incomingTrain = String(body.incomingTrain ?? "").trim();
  const connectingTrain = String(body.connectingTrain ?? "").trim();
  const scheduledGapMin = Number(body.scheduledGapMin);

  if (!incomingTrain || !connectingTrain) {
    return jsonResponse(400, {
      error: "Both incomingTrain and connectingTrain are required.",
    });
  }
  if (!Number.isFinite(scheduledGapMin) || scheduledGapMin <= 0 || scheduledGapMin > 720) {
    return jsonResponse(400, {
      error: "scheduledGapMin must be a positive number between 1 and 720.",
    });
  }

  const travelerType = body.travelerType === "family" ? "family" : "solo";
  const mode = body.mode === "GPS_REPLAY" ? "GPS_REPLAY" : "LIVE";
  const primaryContact = String(body.primaryContact ?? "").trim();
  const backupContact = String(body.backupContact ?? "").trim();

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const nowSec = Math.floor(nowMs / 1000);
  const tripId = `trip-${nowMs.toString(36)}-${randomUUID().slice(0, 6)}`;

  const initialTrip = {
    tripId,
    incomingTrain,
    connectingTrain,
    transferStationCode: station.code,
    transferStationName: station.name,
    scheduledGapMin,
    travelerType,
    primaryContact,
    backupContact,
    mode,
    status: "SAFE",
    acknowledged: false,
    ackAt: null,
    tripCompleted: false,
    activeFlag: "ACTIVE",
    alertCount: 0,
    lastAlertAt: null,
    pollyAudioUrl: null,
    reportedDelayMin: Number(body.reportedDelayMin ?? 0) || 0,
    lastApiUpdateAgeMin: Number(body.lastApiUpdateAgeMin ?? 0) || 0,
    createdAt: nowIso,
    updatedAt: nowIso,
    journeyWindowEndAt: new Date(nowMs + TWENTY_FOUR_HOURS_MS).toISOString(),
    expiresAt: nowSec + THIRTY_DAYS_SEC,
  };

  await ddbDocClient.send(
    new PutCommand({
      TableName: TRIPS_TABLE,
      Item: initialTrip,
    })
  );

  const weather = await getStationWeather({
    station,
    mode,
    overrideVisibilityMeters: body.overrideVisibilityMeters,
    ddbDocClient,
    cacheTableName: CACHE_TABLE,
  });

  const evaluation = evaluateTripRisk({
    trip: initialTrip,
    station,
    weather,
    telemetry: {
      mode,
      currentLat: body.currentLat,
      currentLon: body.currentLon,
      gpsSpeedKmh: body.gpsSpeedKmh,
      reportedDelayMin: initialTrip.reportedDelayMin,
      lastApiUpdateAgeMin: initialTrip.lastApiUpdateAgeMin,
    },
  });

  const { trip: updatedTrip, escalation } = await persistAndMaybeEscalate({
    trip: initialTrip,
    evaluation,
  });

  return jsonResponse(201, {
    trip: updatedTrip,
    evaluation,
    escalation,
  });
}

async function listTrips() {
  const res = await ddbDocClient.send(
    new QueryCommand({
      TableName: TRIPS_TABLE,
      IndexName: "ActiveTripsIndex",
      KeyConditionExpression: "activeFlag = :active",
      ExpressionAttributeValues: {
        ":active": "ACTIVE",
      },
      ScanIndexForward: false,
      Limit: 25,
    })
  );

  return jsonResponse(200, {
    trips: res.Items ?? [],
    count: (res.Items ?? []).length,
  });
}

async function getTrip(tripId) {
  const res = await ddbDocClient.send(
    new GetCommand({
      TableName: TRIPS_TABLE,
      Key: { tripId },
    })
  );

  if (!res.Item) {
    return jsonResponse(404, { error: "Trip not found", tripId });
  }

  return jsonResponse(200, { trip: res.Item });
}

async function ackTrip(tripId, event) {
  const body = parseJsonBody(event);
  const existing = await ddbDocClient.send(
    new GetCommand({
      TableName: TRIPS_TABLE,
      Key: { tripId },
    })
  );

  if (!existing.Item) {
    return jsonResponse(404, { error: "Trip not found", tripId });
  }

  const nowIso = new Date().toISOString();
  const completeTrip = Boolean(body.completeTrip);

  const updateExpression = completeTrip
    ? "SET acknowledged = :ack, ackAt = :ackAt, tripCompleted = :completed, #st = :completedStatus, updatedAt = :updatedAt REMOVE activeFlag"
    : "SET acknowledged = :ack, ackAt = :ackAt, updatedAt = :updatedAt";

  const exprNames = completeTrip ? { "#st": "status" } : undefined;
  const exprValues = completeTrip
    ? {
        ":ack": true,
        ":ackAt": nowIso,
        ":completed": true,
        ":completedStatus": "COMPLETED",
        ":updatedAt": nowIso,
      }
    : {
        ":ack": true,
        ":ackAt": nowIso,
        ":updatedAt": nowIso,
      };

  const res = await ddbDocClient.send(
    new UpdateCommand({
      TableName: TRIPS_TABLE,
      Key: { tripId },
      UpdateExpression: updateExpression,
      ...(exprNames ? { ExpressionAttributeNames: exprNames } : {}),
      ExpressionAttributeValues: exprValues,
      ReturnValues: "ALL_NEW",
    })
  );

  return jsonResponse(200, { trip: res.Attributes });
}
