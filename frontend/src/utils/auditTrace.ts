import type { PickedTrainLeg, TripRecord } from "../types";

export interface DecisionTracePayload {
  schemaVersion: string;
  auditType: string;
  generatedAt: string;
  trip: {
    tripId?: string;
    incomingTrain: string;
    connectingTrain: string;
    transferStationCode: string;
    scheduledGapMin: number;
    mode: string;
  };
  telemetry: {
    visibilityMeters: number | null;
    fogSeverity: string;
    weatherSource: string;
    lastApiUpdateAgeMin: number;
    staleDataWarning: boolean;
    staleDriftMin: number;
    remainingDistanceKm: number | null;
    effectiveSpeedKmh: number | null;
    reportedDelayMin: number;
    fogPenaltyMin: number;
    platformBufferMin: number;
  };
  verdict: {
    status: string;
    remainingMarginMin: number;
    marginRangeLabel: string;
    sensorConflict: boolean;
    reason: string;
  };
}

export function buildTripDecisionTrace(params: {
  activeTrip: TripRecord | null;
  leg1?: PickedTrainLeg | null;
  leg2?: PickedTrainLeg | null;
  fallbackStatus?: string;
  fallbackMarginMin?: number;
  fallbackRangeLabel?: string;
  fallbackDelayMin?: number;
  fallbackGapMin?: number;
}): DecisionTracePayload {
  const { activeTrip, leg1, leg2 } = params;
  const ev = activeTrip?.lastEvaluation;
  const margin =
    activeTrip?.remainingMarginMin ??
    ev?.remainingMarginMin ??
    params.fallbackMarginMin ??
    0;
  const rangeLabel =
    activeTrip?.marginRange?.label ??
    ev?.marginRange?.label ??
    params.fallbackRangeLabel ??
    `${margin >= 0 ? `+${margin}` : margin} min`;

  return {
    schemaVersion: "1.0",
    auditType: "FOG_MODE_DECISION_TRACE",
    generatedAt: ev?.evaluatedAt ?? activeTrip?.lastEvaluatedAt ?? new Date().toISOString(),
    trip: {
      tripId: activeTrip?.tripId,
      incomingTrain: activeTrip?.incomingTrain || leg1?.label || "Train 1",
      connectingTrain: activeTrip?.connectingTrain || leg2?.label || "Train 2",
      transferStationCode:
        activeTrip?.transferStationCode || leg1?.toCode || leg2?.fromCode || "CNB",
      scheduledGapMin: activeTrip?.scheduledGapMin ?? params.fallbackGapMin ?? 0,
      mode: activeTrip?.mode ?? "LIVE",
    },
    telemetry: {
      visibilityMeters: activeTrip?.weather?.visibilityMeters ?? ev?.weather?.visibilityMeters ?? null,
      fogSeverity: activeTrip?.weather?.fogSeverity ?? ev?.weather?.fogSeverity ?? "UNKNOWN",
      weatherSource:
        activeTrip?.weather?.weatherSource ?? ev?.weather?.weatherSource ?? "PRELOADED_SCHEDULE",
      lastApiUpdateAgeMin: activeTrip?.lastApiUpdateAgeMin ?? ev?.lastApiUpdateAgeMin ?? 0,
      staleDataWarning: Boolean(activeTrip?.staleDataWarning ?? ev?.staleDataWarning),
      staleDriftMin: activeTrip?.staleDriftMin ?? ev?.staleDriftMin ?? 0,
      remainingDistanceKm: activeTrip?.remainingDistanceKm ?? ev?.remainingDistanceKm ?? null,
      effectiveSpeedKmh: activeTrip?.effectiveSpeedKmh ?? ev?.effectiveSpeedKmh ?? null,
      reportedDelayMin:
        activeTrip?.reportedDelayMin ?? ev?.reportedDelayMin ?? params.fallbackDelayMin ?? 0,
      fogPenaltyMin: activeTrip?.fogPenaltyMin ?? ev?.fogPenaltyMin ?? 0,
      platformBufferMin: activeTrip?.platformBufferMin ?? ev?.platformBufferMin ?? 15,
    },
    verdict: {
      status: activeTrip?.status ?? params.fallbackStatus ?? "SAFE",
      remainingMarginMin: margin,
      marginRangeLabel: rangeLabel,
      sensorConflict: Boolean(activeTrip?.sensorConflict ?? ev?.sensorConflict),
      reason:
        activeTrip?.reason ??
        ev?.reason ??
        `Remaining margin ${margin}m vs ${activeTrip?.platformBufferMin ?? 15}m platform walk buffer.`,
    },
  };
}

export function downloadDecisionTraceJson(payload: DecisionTracePayload): void {
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const slug = (payload.trip.tripId || payload.trip.transferStationCode || "trip")
    .replace(/[^A-Za-z0-9-_]/g, "")
    .slice(0, 32);
  a.href = url;
  a.download = `fog-mode-audit-${slug}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
