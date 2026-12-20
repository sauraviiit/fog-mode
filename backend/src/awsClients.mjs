import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { SNSClient } from "@aws-sdk/client-sns";
import { PollyClient } from "@aws-sdk/client-polly";
import { S3Client } from "@aws-sdk/client-s3";
import {
  DEFAULT_MAX_ALERT_COUNT,
  extractTrainNumber,
  shouldTriggerEscalation,
} from "./coreLogic.mjs";

const ddbClient = new DynamoDBClient({});
export const ddbDocClient = DynamoDBDocumentClient.from(ddbClient, {
  marshallOptions: { removeUndefinedValues: true },
});
export const sfnClient = new SFNClient({});
export const snsClient = new SNSClient({});
export const pollyClient = new PollyClient({});
export const s3Client = new S3Client({});

export const TRIPS_TABLE = process.env.TRIPS_TABLE;
export const CACHE_TABLE = process.env.CACHE_TABLE;
export const AUDIO_BUCKET = process.env.AUDIO_BUCKET;
export const ALERTS_TOPIC_ARN = process.env.ALERTS_TOPIC_ARN;
export const ESCALATION_STATE_MACHINE_ARN = process.env.ESCALATION_STATE_MACHINE_ARN;
export const MAX_ALERT_COUNT = Number(process.env.MAX_ALERT_COUNT || DEFAULT_MAX_ALERT_COUNT);

const PEER_TELEMETRY_TTL_SECONDS = 1800; // 30 minutes

/**
 * Publish live onboard passenger GPS speed/coordinates for a train to FogModeCache
 * so other waiting Fog Mode users on the same train get live speed & ETA.
 */
export async function publishPeerTrainTelemetry({
  trainLabel,
  lat,
  lon,
  speedKmh,
  reportedDelayMin = 0,
  activityState,
  mode,
}) {
  if (mode !== "LIVE" || !CACHE_TABLE) return false;
  const trainNumber = extractTrainNumber(trainLabel);
  if (!trainNumber) return false;
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon))) return false;
  const speed = Number(speedKmh);
  if (activityState !== "IN_TRAIN" && (!Number.isFinite(speed) || speed < 15)) {
    return false;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const observedAt = new Date().toISOString();

  await ddbDocClient.send(
    new PutCommand({
      TableName: CACHE_TABLE,
      Item: {
        cacheKey: `TRAIN_LIVE#${trainNumber}`,
        trainNumber,
        lat: Number(lat),
        lon: Number(lon),
        speedKmh: Number.isFinite(speed) ? Math.round(speed * 10) / 10 : null,
        reportedDelayMin: Math.max(0, Number(reportedDelayMin) || 0),
        activityState,
        observedAt,
        expiresAt: nowSec + PEER_TELEMETRY_TTL_SECONDS,
      },
    })
  );
  return true;
}

/**
 * Retrieve fresh (<30 min) crowd-sourced live telemetry for a train if another passenger is sharing it.
 */
export async function getPeerTrainTelemetry(trainLabel) {
  if (!CACHE_TABLE) return null;
  const trainNumber = extractTrainNumber(trainLabel) ?? (String(trainLabel).match(/^\d{4,5}$/)?.[0] ?? null);
  if (!trainNumber) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  try {
    const res = await ddbDocClient.send(
      new GetCommand({
        TableName: CACHE_TABLE,
        Key: { cacheKey: `TRAIN_LIVE#${trainNumber}` },
      })
    );
    const item = res?.Item;
    if (!item || Number(item.expiresAt) <= nowSec) return null;
    const ageMin = Math.max(
      0,
      Math.round((Date.now() - new Date(item.observedAt).getTime()) / 60000)
    );
    return {
      trainNumber,
      lat: item.lat,
      lon: item.lon,
      speedKmh: item.speedKmh,
      reportedDelayMin: item.reportedDelayMin ?? 0,
      observedAt: item.observedAt,
      ageMin,
    };
  } catch (err) {
    console.warn("Peer telemetry lookup failed:", err?.message);
    return null;
  }
}

function resolveAllowedOrigin(requestOrigin) {
  const raw = process.env.ALLOWED_ORIGINS || "*";
  const allowed = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (allowed.length === 0 || allowed.includes("*")) {
    return { allowOrigin: "*", varyOrigin: false };
  }

  if (requestOrigin && allowed.includes(requestOrigin)) {
    return { allowOrigin: requestOrigin, varyOrigin: true };
  }

  return { allowOrigin: allowed[0], varyOrigin: true };
}

/**
 * Attach CORS headers (respecting ALLOWED_ORIGINS) to any Lambda HTTP response.
 */
export function withCors(event, response) {
  const requestOrigin = event?.headers?.origin ?? event?.headers?.Origin ?? "";
  const { allowOrigin, varyOrigin } = resolveAllowedOrigin(requestOrigin);

  const corsHeaders = {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    ...(varyOrigin ? { Vary: "Origin" } : {}),
  };

  return {
    ...response,
    headers: {
      ...(response.headers ?? {}),
      ...corsHeaders,
    },
  };
}

/**
 * Standard JSON HTTP response for API Gateway HTTP API (v2).
 */
export function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  };
}

/**
 * Safely parse API Gateway HTTP API JSON body (handles base64 encoding).
 */
export function parseJsonBody(event) {
  if (!event?.body) return {};
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf-8")
    : event.body;
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

/**
 * Build deterministic Step Functions execution name (max 80 chars, [A-Za-z0-9-_]).
 */
export function buildExecutionName(tripId, status, now = new Date()) {
  const hourBucket = now.toISOString().slice(0, 13).replace(/[-:T]/g, "");
  const safeTrip = String(tripId).replace(/[^A-Za-z0-9-_]/g, "").slice(0, 45);
  const safeStatus = String(status).replace(/[^A-Za-z0-9-_]/g, "");
  return `${safeTrip}-${safeStatus}-${hourBucket}`.slice(0, 80);
}

/**
 * Persist latest evaluation metrics on FogModeTrips and trigger Step Functions
 * only on qualifying transitions/escalations under debounce & maxAlertCount caps.
 */
export async function persistAndMaybeEscalate({ trip, evaluation, extraUpdates = {} }) {
  const nowIso = new Date().toISOString();
  const previousStatus = trip.status;
  const alertCount = Number(trip.alertCount ?? 0);

  const escalationCheck = shouldTriggerEscalation({
    previousStatus,
    nextStatus: evaluation.status,
    alertCount,
    lastAlertAt: trip.lastAlertAt ?? null,
    maxAlertCount: MAX_ALERT_COUNT,
    sensorConflict: Boolean(evaluation.sensorConflict),
    tripCompleted: Boolean(trip.tripCompleted),
    acknowledged: Boolean(trip.acknowledged),
  });

  let escalationResult = {
    triggered: false,
    reason: escalationCheck.reason,
    executionArn: null,
  };

  let nextAlertCount = alertCount;
  let nextLastAlertAt = trip.lastAlertAt ?? null;
  let nextExecutionArn = trip.lastExecutionArn ?? null;

  if (escalationCheck.trigger && ESCALATION_STATE_MACHINE_ARN) {
    const executionName = buildExecutionName(trip.tripId, evaluation.status);
    const waitSeconds = evaluation.mode === "GPS_REPLAY" ? 60 : 600;
    const sfnInput = {
      tripId: trip.tripId,
      status: evaluation.status,
      summaryTextHi: evaluation.summaryTextHi,
      rescueTrains: evaluation.rescueTrains,
      waitSeconds,
      primaryContact: trip.primaryContact || "Not configured",
      backupContact: trip.backupContact || "Not configured",
    };

    try {
      const startRes = await sfnClient.send(
        new StartExecutionCommand({
          stateMachineArn: ESCALATION_STATE_MACHINE_ARN,
          name: executionName,
          input: JSON.stringify(sfnInput),
        })
      );
      nextAlertCount = alertCount + 1;
      nextLastAlertAt = nowIso;
      nextExecutionArn = startRes.executionArn;
      escalationResult = {
        triggered: true,
        reason: escalationCheck.reason,
        executionName,
        executionArn: startRes.executionArn,
        waitSeconds,
      };
    } catch (err) {
      if (err?.name === "ExecutionAlreadyExists") {
        escalationResult = {
          triggered: false,
          reason: "EXECUTION_ALREADY_EXISTS_THIS_HOUR",
          executionName,
          executionArn: null,
        };
      } else {
        console.error("Failed to start EscalationStateMachine:", err);
        escalationResult = {
          triggered: false,
          reason: `SFN_ERROR: ${err?.message ?? "Unknown"}`,
          executionArn: null,
        };
      }
    }
  }

  const updateFields = {
    status: evaluation.status,
    mode: evaluation.mode,
    reason: evaluation.reason,
    summaryTextHi: evaluation.summaryTextHi,
    reportedDelayMin: evaluation.reportedDelayMin,
    fogPenaltyMin: evaluation.fogPenaltyMin,
    staleDriftMin: evaluation.staleDriftMin,
    staleDataWarning: evaluation.staleDataWarning,
    lastApiUpdateAgeMin: evaluation.lastApiUpdateAgeMin,
    remainingMarginMin: evaluation.remainingMarginMin,
    marginRange: evaluation.marginRange,
    fogSpeedRatio: evaluation.fogSpeedRatio,
    fogSpeedCapKmh: evaluation.fogSpeedCapKmh,
    sensorConflict: evaluation.sensorConflict,
    platformBufferMin: evaluation.platformBufferMin,
    remainingDistanceKm: evaluation.remainingDistanceKm,
    effectiveSpeedKmh: evaluation.effectiveSpeedKmh,
    physicsSource: evaluation.physicsSource,
    physicsBadge: evaluation.physicsBadge,
    weather: evaluation.weather,
    rescueTrains: evaluation.rescueTrains,
    lastEvaluation: evaluation,
    lastEvaluatedAt: evaluation.evaluatedAt,
    alertCount: nextAlertCount,
    lastAlertAt: nextLastAlertAt,
    lastExecutionArn: nextExecutionArn,
    updatedAt: nowIso,
    ...extraUpdates,
  };

  const setParts = [];
  const exprNames = {};
  const exprValues = {};
  let idx = 0;
  for (const [key, val] of Object.entries(updateFields)) {
    if (val === undefined) continue;
    const nameKey = `#f${idx}`;
    const valKey = `:v${idx}`;
    exprNames[nameKey] = key;
    exprValues[valKey] = val;
    setParts.push(`${nameKey} = ${valKey}`);
    idx += 1;
  }

  const updateRes = await ddbDocClient.send(
    new UpdateCommand({
      TableName: TRIPS_TABLE,
      Key: { tripId: trip.tripId },
      UpdateExpression: `SET ${setParts.join(", ")}`,
      ExpressionAttributeNames: exprNames,
      ExpressionAttributeValues: exprValues,
      ReturnValues: "ALL_NEW",
    })
  );

  return {
    trip: updateRes.Attributes,
    escalation: escalationResult,
  };
}
