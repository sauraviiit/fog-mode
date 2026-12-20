import type {
  CreateTripPayload,
  EscalationInfo,
  EvaluateTripPayload,
  HonestyBadge,
  PeerTrainTelemetry,
  Station,
  TripEvaluation,
  TripRecord,
} from "../types";
import { storageService } from "./storageService";

const rawApiUrl = (import.meta.env.VITE_API_URL ?? "").trim().replace(/\/+$/, "");

/**
 * Returns the configured VITE_API_URL without falling back to localhost or /api.
 */
export function getConfiguredApiUrl(): string {
  return rawApiUrl;
}

export function isApiConfigured(): boolean {
  return rawApiUrl.length > 0 && !rawApiUrl.includes("YOUR_API_ID");
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  if (!rawApiUrl) {
    throw new Error(
      "VITE_API_URL is not configured. Set VITE_API_URL in .env.local or Amplify environment variables."
    );
  }

  const res = await fetch(`${rawApiUrl}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`Invalid JSON response (${res.status}) from ${path}`);
    }
  }

  if (!res.ok) {
    const errObj = data as { error?: string; message?: string };
    throw new Error(errObj.error || errObj.message || `API request failed (${res.status})`);
  }

  return data as T;
}

export async function fetchStations(): Promise<{ honestyBadge: "PRELOADED"; stations: Station[] }> {
  return requestJson("/stations", { method: "GET" });
}

export async function createTrip(payload: CreateTripPayload): Promise<{
  trip: TripRecord;
  evaluation: TripEvaluation;
  escalation: EscalationInfo;
}> {
  return requestJson("/trips", {
    method: "POST",
    body: JSON.stringify({
      ...payload,
      clientId: storageService.getClientId(),
    }),
  });
}

export async function listTrips(): Promise<{ trips: TripRecord[]; count: number }> {
  const clientId = storageService.getClientId();
  return requestJson(`/trips?clientId=${encodeURIComponent(clientId)}`, { method: "GET" });
}

export async function getTrip(tripId: string): Promise<{ trip: TripRecord }> {
  return requestJson(`/trips/${encodeURIComponent(tripId)}`, { method: "GET" });
}

export async function deleteTrip(tripId: string): Promise<{ deleted: boolean; tripId: string }> {
  const clientId = storageService.getClientId();
  return requestJson(
    `/trips/${encodeURIComponent(tripId)}?clientId=${encodeURIComponent(clientId)}`,
    { method: "DELETE" }
  );
}

export async function evaluateTrip(
  tripId: string,
  payload: EvaluateTripPayload
): Promise<{
  trip: TripRecord;
  evaluation: TripEvaluation;
  escalation: EscalationInfo;
}> {
  return requestJson(`/trips/${encodeURIComponent(tripId)}/evaluate`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function ackTrip(
  tripId: string,
  completeTrip = false
): Promise<{ trip: TripRecord }> {
  return requestJson(`/trips/${encodeURIComponent(tripId)}/ack`, {
    method: "POST",
    body: JSON.stringify({ completeTrip }),
  });
}

export async function getLiveTrainTelemetry(trainNumber: string): Promise<{
  found: boolean;
  honestyBadge: HonestyBadge;
  telemetry: PeerTrainTelemetry | null;
}> {
  return requestJson(`/trains/${encodeURIComponent(trainNumber)}/live`, {
    method: "GET",
  });
}

export async function subscribeAlertEmail(
  email: string,
  role: "primary" | "backup"
): Promise<{ subscribed: boolean; role: string; email: string; message: string }> {
  return requestJson("/alerts/subscribe", {
    method: "POST",
    body: JSON.stringify({ email, role }),
  });
}
