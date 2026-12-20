import type { EscalationInfo, TripRecord } from "../types";
import {
  buildTripDecisionTrace,
  downloadDecisionTraceJson,
} from "../utils/auditTrace";

interface Props {
  trip: TripRecord;
  escalation: EscalationInfo | null;
  busy: boolean;
  onAcknowledge: (completeTrip: boolean) => Promise<void>;
  onEvaluateLive: () => Promise<void>;
}

export function DecisionBanner({
  trip,
  escalation,
  busy,
  onAcknowledge,
  onEvaluateLive,
}: Props) {
  const status = trip.status || "SAFE";
  const margin = trip.remainingMarginMin ?? trip.scheduledGapMin;
  const marginRange = trip.marginRange ?? trip.lastEvaluation?.marginRange;
  const buffer = trip.platformBufferMin ?? 15;
  const reason = trip.reason || "Awaiting telemetry evaluation.";

  const signalClass =
    status === "MISSED"
      ? "signal-missed"
      : status === "AT_RISK"
        ? "signal-at-risk"
        : status === "COMPLETED" || status === "ARCHIVED"
          ? "signal-muted"
          : "signal-safe";

  const statusDisplay = status === "AT_RISK" ? "AT RISK" : status;

  return (
    <section className={`decision-banner ${signalClass}`} aria-live="polite">
      <div className="signal-row">
        <div className="signal-left">
          <div className="signal-lamp-group">
            <span className={`signal-lamp ${signalClass}`} aria-hidden="true" />
            <span className="signal-kicker mono">
              {trip.transferStationCode} // {trip.transferStationName} // MODE: {trip.mode}
            </span>
          </div>
          <div className="signal-headline-row">
            <h1 className="signal-status mono">{statusDisplay}</h1>
            <div className="margin-readout">
              <span className="margin-value mono">
                {margin >= 0 ? `+${margin}` : margin} MIN
              </span>
              <span className="margin-caption mono">
                {marginRange ? `RANGE ${marginRange.label.toUpperCase()} • ` : ""}
                BUFFER {buffer}M
              </span>
            </div>
          </div>
          <p className="signal-reason">{reason}</p>
        </div>

        <div className="signal-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onEvaluateLive}
            disabled={busy || trip.tripCompleted}
          >
            {trip.mode === "LIVE" ? "POLL LIVE GPS + WEATHER" : "RE-EVALUATE CURRENT WEATHER"}
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() =>
              downloadDecisionTraceJson(buildTripDecisionTrace({ activeTrip: trip }))
            }
          >
            DOWNLOAD DECISION TRACE (JSON)
          </button>

          {!trip.acknowledged && !trip.tripCompleted ? (
            <>
              <button
                type="button"
                className="btn btn-ack"
                onClick={() => onAcknowledge(false)}
                disabled={busy}
              >
                ACKNOWLEDGE ALERT
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onAcknowledge(true)}
                disabled={busy}
              >
                ACK &amp; COMPLETE TRIP
              </button>
            </>
          ) : (
            <div className="ack-chip mono">
              ACKNOWLEDGED {trip.ackAt ? `@ ${new Date(trip.ackAt).toLocaleTimeString()}` : ""}
              {trip.tripCompleted ? " • COMPLETED" : ""}
            </div>
          )}
        </div>
      </div>

      <div className="signal-meta-strip mono">
        <span>
          TRIP: {trip.incomingTrain} → {trip.connectingTrain}
        </span>
        <span>ALERTS SENT: {trip.alertCount ?? 0} / 3</span>
        <span>ID: {trip.tripId}</span>
        {escalation?.triggered && (
          <span className="escalation-pill">
            SFN TRIGGERED ({escalation.waitSeconds}s ACK TIMER)
          </span>
        )}
        {!escalation?.triggered && escalation?.reason && escalation.reason !== "STATUS_SAFE" && (
          <span>SFN: {escalation.reason}</span>
        )}
      </div>
    </section>
  );
}
