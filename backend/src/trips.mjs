import { randomUUID } from "node:crypto";
import { DeleteCommand, GetCommand, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { SubscribeCommand } from "@aws-sdk/client-sns";
import {
  STATIONS,
  evaluateTripRisk,
  getStationByCode,
  getStationWeather,
} from "./coreLogic.mjs";
import {
  ALERTS_TOPIC_ARN,
  AUDIO_BUCKET,
  CACHE_TABLE,
  TRIPS_TABLE,
  ddbDocClient,
  getPeerTrainTelemetry,
  jsonResponse,
  parseJsonBody,
  persistAndMaybeEscalate,
  s3Client,
  snsClient,
  withCors,
} from "./awsClients.mjs";

const THIRTY_DAYS_SEC = 30 * 24 * 60 * 60;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const POLLY_RESIGN_AGE_MS = 45 * 60 * 1000;
const PRESIGNED_URL_TTL_SECONDS = 3600;

/**
 * Router for /stations, /trips, /trips/{tripId}, and /trips/{tripId}/ack.
 */
export async function handler(event) {
  const response = await routeRequest(event);
  return withCors(event, response);
}

async function routeRequest(event) {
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

    if (method === "GET" && event?.pathParameters?.trainNumber && routeKey.includes("/trains/")) {
      const peer = await getPeerTrainTelemetry(event.pathParameters.trainNumber);
      return jsonResponse(200, {
        found: Boolean(peer),
        honestyBadge: peer ? "LIVE" : "PRELOADED",
        telemetry: peer,
      });
    }

    if (method === "POST" && routeKey.includes("/alerts/subscribe")) {
      return await subscribeAlertEmail(event);
    }

    if (method === "POST" && (routeKey === "POST /trips" || routeKey.endsWith("/trips"))) {
      return await createTrip(event);
    }

    if (method === "GET" && (routeKey === "GET /trips" || routeKey.endsWith("/trips"))) {
      return await listTrips(event);
    }

    if (method === "GET" && tripId && !routeKey.endsWith("/ack")) {
      return await getTrip(tripId);
    }

    if (method === "DELETE" && tripId) {
      return await deleteTrip(tripId, event);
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
  const clientId = String(body.clientId ?? "anonymous").trim().slice(0, 80) || "anonymous";
  const primaryContact = String(body.primaryContact ?? "").trim();
  const backupContact = String(body.backupContact ?? "").trim();

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const nowSec = Math.floor(nowMs / 1000);
  const tripId = `trip-${nowMs.toString(36)}-${randomUUID().slice(0, 6)}`;

  const initialTrip = {
    tripId,
    clientId,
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

async function listTrips(event) {
  const clientId = String(event?.queryStringParameters?.clientId ?? "").trim();

  const res = await ddbDocClient.send(
    new QueryCommand({
      TableName: TRIPS_TABLE,
      IndexName: "ActiveTripsIndex",
      KeyConditionExpression: "activeFlag = :active",
      ...(clientId
        ? {
            FilterExpression: "clientId = :cid",
            ExpressionAttributeValues: {
              ":active": "ACTIVE",
              ":cid": clientId,
            },
          }
        : {
            ExpressionAttributeValues: {
              ":active": "ACTIVE",
            },
          }),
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

  const trip = res.Item;

  // Refresh expired S3 presigned Polly audio URL (1h TTL) if MP3 key still exists in S3
  if (trip.pollyS3Key && AUDIO_BUCKET) {
    const generatedMs = trip.pollyGeneratedAt ? new Date(trip.pollyGeneratedAt).getTime() : 0;
    const isStaleUrl =
      !trip.pollyAudioUrl || !generatedMs || Date.now() - generatedMs > POLLY_RESIGN_AGE_MS;
    if (isStaleUrl) {
      try {
        const freshUrl = await getSignedUrl(
          s3Client,
          new GetObjectCommand({
            Bucket: AUDIO_BUCKET,
            Key: trip.pollyS3Key,
          }),
          { expiresIn: PRESIGNED_URL_TTL_SECONDS }
        );
        const nowIso = new Date().toISOString();
        await ddbDocClient.send(
          new UpdateCommand({
            TableName: TRIPS_TABLE,
            Key: { tripId },
            UpdateExpression: "SET pollyAudioUrl = :url, pollyGeneratedAt = :ts, updatedAt = :ts",
            ExpressionAttributeValues: {
              ":url": freshUrl,
              ":ts": nowIso,
            },
          })
        );
        trip.pollyAudioUrl = freshUrl;
        trip.pollyGeneratedAt = nowIso;
      } catch (err) {
        console.warn("Failed to re-sign Polly S3 URL:", err?.message);
      }
    }
  }

  return jsonResponse(200, { trip });
}

async function deleteTrip(tripId, event) {
  const clientId = String(event?.queryStringParameters?.clientId ?? "").trim();
  const existing = await ddbDocClient.send(
    new GetCommand({
      TableName: TRIPS_TABLE,
      Key: { tripId },
    })
  );

  if (!existing.Item) {
    return jsonResponse(404, { error: "Trip not found", tripId });
  }

  if (clientId && existing.Item.clientId && existing.Item.clientId !== clientId) {
    return jsonResponse(403, { error: "Cannot delete a trip owned by another clientId." });
  }

  await ddbDocClient.send(
    new DeleteCommand({
      TableName: TRIPS_TABLE,
      Key: { tripId },
    })
  );

  return jsonResponse(200, { deleted: true, tripId });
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

async function subscribeAlertEmail(event) {
  if (!ALERTS_TOPIC_ARN) {
    return jsonResponse(500, { error: "ALERTS_TOPIC_ARN is not configured" });
  }
  const body = parseJsonBody(event);
  const email = String(body.email ?? "").trim();
  const role = body.role === "backup" ? "backup" : "primary";

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return jsonResponse(400, { error: "Valid email address is required." });
  }

  const subRes = await snsClient.send(
    new SubscribeCommand({
      TopicArn: ALERTS_TOPIC_ARN,
      Protocol: "email",
      Endpoint: email,
      Attributes: {
        FilterPolicy: JSON.stringify({ recipientRole: [role] }),
      },
    })
  );

  return jsonResponse(200, {
    subscribed: true,
    role,
    email,
    subscriptionArn: subRes.SubscriptionArn ?? "pending confirmation",
    message: `AWS SNS confirmation link sent to ${email} (${role}). Click Confirm subscription in your inbox.`,
  });
}
