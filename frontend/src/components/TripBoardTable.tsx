import { useEffect, useRef, useState } from "react";
import { audioService } from "../services/audioService";
import type { SavedTripLegs } from "../services/storageService";
import { addMinutesToClock, trainService } from "../services/trainService";
import type {
  LokoLiveStatus,
  PeerTrainTelemetry,
  PickedTrainLeg,
  Station,
  TripRecord,
} from "../types";
import {
  buildTripDecisionTrace,
  downloadDecisionTraceJson,
} from "../utils/auditTrace";
import type { LiveFogUiInfo } from "../utils/fogWeather";
import { LiveTrainTimeline } from "./LiveTrainTimeline";
import type { AlertTrainSeed } from "./StationAlertSetupModal";
import { dateTimeToEpochMin, formatShortDate, formatTime12h } from "./TrainPickerModal";

interface Props {
  trips: TripRecord[];
  activeTrip: TripRecord | null;
  savedLegs?: SavedTripLegs | null;
  draftTrain1: PickedTrainLeg | null;
  draftTrain2: PickedTrainLeg | null;
  directOnlySkipped?: boolean;
  tripCreatedMessage: string | null;
  peerTelemetry: PeerTrainTelemetry | null;
  lokoStatus1: LokoLiveStatus | null;
  lokoStatus2: LokoLiveStatus | null;
  passengerFix?: { lat: number; lon: number; speedKmh: number | null } | null;
  stations: Station[];
  busy: boolean;
  onSelectTrip: (tripId: string) => Promise<void>;
  onDeleteTrip: (tripId: string) => Promise<void>;
  onOpenSelectSlot: (slot: "train1" | "train2") => void;
  onSaveDraftTrip: () => Promise<void>;
  onClearDraft?: () => void;
  voiceAlertEnabled?: boolean;
  fog?: LiveFogUiInfo | null;
  onToggleVoiceAlert?: () => void;
  onSendToPredict?: (leg1: PickedTrainLeg, leg2: PickedTrainLeg | null) => void;
  onOpenTripAlertSetup?: (seeds: AlertTrainSeed[]) => void;
  onRefreshLive?: () => Promise<void>;
}

const KNOWN_STATION_NAMES: Record<string, string> = {
  NDLS: "New Delhi",
  DLI: "Old Delhi Jn",
  ANVT: "Anand Vihar",
  GZB: "Ghaziabad Jn",
  CNB: "Kanpur Central",
  PRYJ: "Prayagraj Jn",
  DDU: "Pt. DD Upadhyaya",
  PNBE: "Patna Jn",
  RJPB: "Rajendra Nagar",
  GWL: "Gwalior Jn",
  LKO: "Lucknow",
  HWH: "Howrah Jn",
  BJU: "Barauni Jn",
};

function formatLivePosSummary(status: LokoLiveStatus | null): string | null {
  if (!status) return null;
  if (status.runningStatus === "not_started" && !status.hasDeparted) {
    return `Starts ${status.sourceStation}`;
  }
  if (
    status.runningStatus === "end" ||
    status.runningStatus === "completed" ||
    status.runningStatus === "arrived"
  ) {
    return `Arrived ${status.destinationStation}`;
  }
  if (status.departedCurStn && status.curStn && status.nextStn) {
    return `Near ${status.curStn} → ${status.nextStn}`;
  }
  if (status.curStn) {
    return status.nextStn && status.nextStn !== status.curStn
      ? `At ${status.curStn} → ${status.nextStn}`
      : `At ${status.curStn}`;
  }
  return null;
}

function formatCountdownFromEpochOrClock(
  nowMs: number,
  epochSec?: number,
  hhmm?: string,
  dateIso?: string,
  kind: "arrive" | "depart" = "arrive"
): { text: string; arrived: boolean } | null {
  let targetMs: number | null = null;

  if (epochSec && Number.isFinite(epochSec) && epochSec > 0) {
    targetMs = epochSec * 1000;
  } else if (hhmm && /^\d{2}:\d{2}$/.test(hhmm)) {
    const [h, m] = hhmm.split(":").map(Number);
    const dm = dateIso?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const d = dm
      ? new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), h, m, 0, 0)
      : new Date(nowMs);
    if (!dm) d.setHours(h, m, 0, 0);
    targetMs = d.getTime();
  }

  if (targetMs === null) return null;

  const diffSec = Math.round((targetMs - nowMs) / 1000);
  const absSec = Math.abs(diffSec);
  const hrs = Math.floor(absSec / 3600);
  const mins = Math.floor((absSec % 3600) / 60);
  const secs = absSec % 60;

  if (diffSec >= 0) {
    const prefix = kind === "depart" ? "Dep in" : "in";
    if (hrs > 0) return { text: `${prefix} ${hrs}h ${mins}m`, arrived: false };
    if (mins > 0) {
      return {
        text: `${prefix} ${mins}m ${String(secs).padStart(2, "0")}s`,
        arrived: false,
      };
    }
    return { text: `${prefix} ${secs}s`, arrived: false };
  } else {
    const pastWord = kind === "depart" ? "Departed" : "Arrived";
    if (hrs > 0) return { text: `${pastWord} ${hrs}h ${mins}m ago`, arrived: true };
    if (mins > 0) return { text: `${pastWord} ${mins}m ago`, arrived: true };
    return { text: `${pastWord} just now`, arrived: true };
  }
}

export function TripBoardTable({
  trips,
  activeTrip,
  savedLegs = null,
  draftTrain1,
  draftTrain2,
  directOnlySkipped = false,
  tripCreatedMessage,
  peerTelemetry,
  lokoStatus1,
  lokoStatus2,
  passengerFix = null,
  stations,
  busy,
  onSelectTrip,
  onDeleteTrip,
  onOpenSelectSlot,
  onSaveDraftTrip,
  onClearDraft,
  voiceAlertEnabled = false,
  fog = null,
  onToggleVoiceAlert,
  onSendToPredict,
  onOpenTripAlertSetup,
  onRefreshLive,
}: Props) {
  const [expandedSlot, setExpandedSlot] = useState<"train1" | "train2" | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastSpokenDelayKeyRef = useRef<string>("");

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const hasDraft = Boolean(draftTrain1 || draftTrain2);
  const isSavedTrip = Boolean(activeTrip) && !hasDraft;

  // Collapse route timeline automatically whenever user is in unsaved draft mode
  useEffect(() => {
    if (!isSavedTrip && expandedSlot !== null) {
      setExpandedSlot(null);
    }
  }, [isSavedTrip, expandedSlot]);

  const leg1 = hasDraft ? draftTrain1 : savedLegs?.leg1 ?? null;
  const leg2 = hasDraft ? draftTrain2 : savedLegs?.leg2 ?? null;

  const train1Label = hasDraft
    ? draftTrain1?.label ?? null
    : activeTrip?.incomingTrain ?? null;

  const train2Label = hasDraft
    ? draftTrain2?.label ?? null
    : activeTrip && activeTrip.connectingTrain !== "Direct Journey"
      ? activeTrip.connectingTrain
      : null;

  const transferCode =
    (hasDraft
      ? draftTrain1?.toCode ||
        draftTrain1?.transferStationCode ||
        draftTrain2?.fromCode ||
        draftTrain2?.transferStationCode
      : leg1?.toCode || activeTrip?.transferStationCode) || "CNB";

  const loko1Origin = isSavedTrip ? lokoStatus1?.daysSchedule?.[0] ?? null : null;
  const loko1Target = isSavedTrip
    ? lokoStatus1?.daysSchedule?.find((s) => s.station_code === transferCode) ??
      lokoStatus1?.daysSchedule?.[lokoStatus1.daysSchedule.length - 1] ??
      null
    : null;
  const pre1 = train1Label ? trainService.getStopsForLabel(train1Label, transferCode) : null;

  // Train 1 Start & End station codes
  const t1StartCode =
    leg1?.fromCode ||
    loko1Origin?.station_code ||
    lokoStatus1?.sourceStation ||
    pre1?.originStop?.stationCode ||
    "---";
  const t1EndCode =
    leg1?.toCode ||
    loko1Target?.station_code ||
    (isSavedTrip ? activeTrip?.transferStationCode : "") ||
    "---";

  const t1EndTime =
    loko1Target?.actual_arrival_time ||
    loko1Target?.sch_arrival_time ||
    leg1?.arriveTime ||
    pre1?.destStop?.arrive ||
    "--:--";
  const t1StartTime =
    loko1Origin?.actual_departure_time ||
    loko1Origin?.sch_departure_time ||
    leg1?.departTime ||
    pre1?.originStop?.depart ||
    "--:--";
  const t1Delay =
    peerTelemetry && peerTelemetry.reportedDelayMin > 0
      ? peerTelemetry.reportedDelayMin
      : lokoStatus1 && lokoStatus1.delayMin > 0
        ? lokoStatus1.delayMin
        : leg1?.delayMin ?? activeTrip?.reportedDelayMin ?? 0;

  const t1Countdown = train1Label
    ? formatCountdownFromEpochOrClock(
        nowMs,
        loko1Target?.actual_arrival_tm ?? leg1?.arriveEpochSec,
        t1EndTime,
        leg1?.arriveDate || leg1?.travelDate,
        "arrive"
      )
    : null;

  const t1DepStatus = train1Label
    ? formatCountdownFromEpochOrClock(
        nowMs,
        loko1Origin?.actual_departure_tm ?? leg1?.departEpochSec,
        t1StartTime,
        leg1?.travelDate,
        "depart"
      )
    : null;

  const loko2Origin = isSavedTrip
    ? lokoStatus2?.daysSchedule?.find((s) => s.station_code === transferCode) ??
      lokoStatus2?.daysSchedule?.[0] ??
      null
    : null;
  const loko2Target = isSavedTrip
    ? lokoStatus2?.daysSchedule?.[lokoStatus2.daysSchedule.length - 1] ?? null
    : null;
  const pre2 = train2Label ? trainService.getStopsForLabel(train2Label, transferCode) : null;

  // Train 2 Start & End station codes
  const t2StartCode =
    leg2?.fromCode ||
    loko2Origin?.station_code ||
    (isSavedTrip && train2Label ? transferCode : "") ||
    "---";
  const t2EndCode =
    leg2?.toCode ||
    loko2Target?.station_code ||
    lokoStatus2?.destinationStation ||
    pre2?.destStop?.stationCode ||
    "---";

  const t2EndTime =
    loko2Target?.actual_arrival_time ||
    loko2Target?.sch_arrival_time ||
    leg2?.arriveTime ||
    pre2?.destStop?.arrive ||
    "--:--";
  const t2StartTime =
    loko2Origin?.actual_departure_time ||
    loko2Origin?.sch_departure_time ||
    leg2?.departTime ||
    pre2?.schedule?.stops.find((s) => s.stationCode === transferCode)?.depart ||
    (t1EndTime !== "--:--" && activeTrip
      ? addMinutesToClock(t1EndTime, activeTrip.scheduledGapMin)
      : "--:--");
  const t2Delay = lokoStatus2?.delayMin ?? leg2?.delayMin ?? 0;

  const t2Countdown = train2Label
    ? formatCountdownFromEpochOrClock(
        nowMs,
        loko2Target?.actual_arrival_tm ?? leg2?.arriveEpochSec,
        t2EndTime,
        leg2?.arriveDate || leg2?.travelDate,
        "arrive"
      )
    : null;

  const t2DepStatus = train2Label
    ? formatCountdownFromEpochOrClock(
        nowMs,
        loko2Origin?.actual_departure_tm ?? leg2?.departEpochSec,
        t2StartTime,
        leg2?.travelDate,
        "depart"
      )
    : null;

  // Continuity & Time Order Guards (Train 1 End == Train 2 Start AND Train 2 Time > Train 1 Time)
  const hasStationMismatch = Boolean(
    draftTrain1 &&
      draftTrain2 &&
      draftTrain1.toCode &&
      draftTrain2.fromCode &&
      draftTrain1.toCode.toUpperCase() !== draftTrain2.fromCode.toUpperCase()
  );

  const t1ArrEpochMin = draftTrain1
    ? dateTimeToEpochMin(draftTrain1.arriveDate || draftTrain1.travelDate, draftTrain1.arriveTime)
    : null;
  const t2DepEpochMin = draftTrain2
    ? dateTimeToEpochMin(draftTrain2.travelDate, draftTrain2.departTime)
    : null;
  const hasInvalidTimeOrder = Boolean(
    draftTrain1 &&
      draftTrain2 &&
      t1ArrEpochMin !== null &&
      t2DepEpochMin !== null &&
      t2DepEpochMin <= t1ArrEpochMin
  );

  const canSaveProfile = Boolean(
    hasDraft &&
      draftTrain1 &&
      (draftTrain2 || directOnlySkipped) &&
      !hasStationMismatch &&
      !hasInvalidTimeOrder &&
      !busy
  );

  // Resolve full station location labels for bottom footer (TRAIN 1 START & TRAIN 2 END)
  function resolveStationLocation(code: string, schedName?: string): string {
    if (!code || code === "---") return "---";
    const awsMatch = stations.find((s) => s.code === code);
    const fullName = awsMatch?.name || schedName || KNOWN_STATION_NAMES[code];
    return fullName ? `${code} • ${fullName}` : code;
  }

  const bottomStartLabel = resolveStationLocation(
    t1StartCode,
    loko1Origin?.station_name || pre1?.originStop?.stationName
  );
  const bottomEndLabel = resolveStationLocation(
    t2EndCode !== "---" ? t2EndCode : t1EndCode,
    loko2Target?.station_name || pre2?.destStop?.stationName
  );

  const activeTripIdx = activeTrip
    ? Math.max(
        0,
        trips.findIndex((t) => t.tripId === activeTrip.tripId)
      )
    : trips.length;
  const profileTitle = isSavedTrip
    ? `TRIP ${activeTripIdx + 1}`
    : `TRIP ${trips.length + 1}`;

  const predictLeg1: PickedTrainLeg | null = train1Label
    ? leg1 ?? {
        trainNumber: train1Label.split(" ")[0],
        trainName: train1Label.split(" ").slice(1).join(" ") || "Express",
        label: train1Label,
        fromCode: t1StartCode !== "---" ? t1StartCode : "",
        toCode: t1EndCode !== "---" ? t1EndCode : transferCode,
        transferStationCode: transferCode,
        arriveTime: t1EndTime,
        departTime: t1StartTime,
        delayMin: t1Delay,
      }
    : null;

  const predictLeg2: PickedTrainLeg | null = train2Label
    ? leg2 ?? {
        trainNumber: train2Label.split(" ")[0],
        trainName: train2Label.split(" ").slice(1).join(" ") || "Connecting",
        label: train2Label,
        fromCode: t2StartCode !== "---" ? t2StartCode : transferCode,
        toCode: t2EndCode !== "---" ? t2EndCode : "",
        transferStationCode: transferCode,
        arriveTime: t2EndTime,
        departTime: t2StartTime,
        delayMin: t2Delay,
      }
    : null;

  // Simple SAFE / High-Delay check + confidence margin range when both Train 1 & Train 2 are present
  const train1Num = predictLeg1?.trainNumber || "";
  let pathStatus: {
    isSafe: boolean;
    hasHighDelay: boolean;
    rangeLabel: string;
    effectiveGap: number;
    rawGap: number;
  } | null = null;
  if (train1Label && train2Label) {
    const m1 = t1EndTime.match(/^(\d{2}):(\d{2})$/);
    const m2 = t2StartTime.match(/^(\d{2}):(\d{2})$/);
    let rawGap = activeTrip?.scheduledGapMin ?? 45;
    if (m1 && m2) {
      const a1 = Number(m1[1]) * 60 + Number(m1[2]);
      let d2 = Number(m2[1]) * 60 + Number(m2[2]);
      if (d2 < a1 - 720) d2 += 1440;
      rawGap = d2 - a1;
    }
    const effectiveGap = rawGap - t1Delay;
    const bufferMin = activeTrip?.platformBufferMin ?? 15;
    const isSafe = effectiveGap >= bufferMin && rawGap >= 0;
    const hasHighDelay = !isSafe || t1Delay >= 15;
    const liveRange = activeTrip?.marginRange ?? activeTrip?.lastEvaluation?.marginRange;
    let rangeLabel = liveRange?.label ?? "";
    if (!rangeLabel) {
      const pess = Math.round(effectiveGap - (t1Delay >= 15 ? 9 : 6));
      const opt = Math.round(effectiveGap + 5);
      const fmt = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
      rangeLabel = `${fmt(pess)} to ${fmt(opt)} min`;
    }
    pathStatus = { isSafe, hasHighDelay, rangeLabel, effectiveGap, rawGap };
  }

  // Speak delay warning ONLY when voice icon on Trip page is ON
  useEffect(() => {
    if (!voiceAlertEnabled) {
      lastSpokenDelayKeyRef.current = "";
      return;
    }
    if (!pathStatus?.hasHighDelay || !train1Num) return;

    const spokenKey = `${train1Num}:${t1Delay}:${pathStatus.isSafe ? "safe" : "miss"}`;
    if (lastSpokenDelayKeyRef.current === spokenKey) return;
    lastSpokenDelayKeyRef.current = spokenKey;
    audioService.speakHindi(
      `Train number ${train1Num} ki delay zyada hai, kripya aap ek baar prediction dekh lein.`
    );
  }, [voiceAlertEnabled, pathStatus?.hasHighDelay, pathStatus?.isSafe, train1Num, t1Delay]);

  return (
    <section className="board-table-section" aria-label="Trip Profile Card">
      {/* BLUE MOCKUP TRIP PROFILE CARD */}
      <div className="trip-profile-blue-card">
        {/* Top bar: TRIP 1 + Right Voice + Alert + Predict + Checkmark/Delete */}
        <div className="blue-card-top">
          <div className="blue-card-title-wrap">
            <span className="blue-card-title mono">{profileTitle}</span>
            {hasDraft && <span className="blue-draft-badge mono">UNSAVED</span>}
            {isSavedTrip && <span className="blue-saved-badge mono">SAVED</span>}
          </div>

          <div className="blue-card-actions">
            {onToggleVoiceAlert && (
              <button
                type="button"
                className={`profile-voice-top-btn ${voiceAlertEnabled ? "on" : "off"}`}
                aria-pressed={voiceAlertEnabled}
                aria-label={voiceAlertEnabled ? "Trip voice warning ON" : "Trip voice warning OFF"}
                title={
                  voiceAlertEnabled
                    ? "Voice delay warning ON (tap to mute)"
                    : "Voice delay warning OFF (tap to enable)"
                }
                onClick={() => {
                  if (voiceAlertEnabled) {
                    audioService.stopSpeech();
                  }
                  onToggleVoiceAlert();
                }}
              >
                {voiceAlertEnabled ? (
                  <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                    <path
                      fill="currentColor"
                      d="M3 10v4h4l5 5V5L7 10H3zm13.5 2a4.5 4.5 0 0 0-2.5-4.03v8.05A4.47 4.47 0 0 0 16.5 12zM14 3.23v2.06a7 7 0 0 1 0 13.42v2.06a9 9 0 0 0 0-17.54z"
                    />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                    <path
                      fill="currentColor"
                      d="M16.5 12a4.5 4.5 0 0 0-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 5 9.91 7.09 12 9.18V5z"
                    />
                  </svg>
                )}
              </button>
            )}
            {onOpenTripAlertSetup && predictLeg1 && (
              <button
                type="button"
                className="profile-alert-top-btn"
                title="Choose stations for Hindi voice alert & add to Set Alert"
                aria-label="Set station alerts for this trip"
                onClick={() => {
                  const seeds: AlertTrainSeed[] = [
                    {
                      trainNumber: predictLeg1.trainNumber,
                      trainName: predictLeg1.trainName,
                      fromCode: predictLeg1.fromCode,
                      toCode: predictLeg1.toCode,
                    },
                  ];
                  if (predictLeg2) {
                    seeds.push({
                      trainNumber: predictLeg2.trainNumber,
                      trainName: predictLeg2.trainName,
                      fromCode: predictLeg2.fromCode,
                      toCode: predictLeg2.toCode,
                    });
                  }
                  onOpenTripAlertSetup(seeds);
                }}
              >
                <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M12 22a2.2 2.2 0 0 0 2.15-1.75h-4.3A2.2 2.2 0 0 0 12 22zm6.3-5.25-.95-.95V11a5.35 5.35 0 0 0-4.1-5.2V5a1.25 1.25 0 0 0-2.5 0v.8A5.35 5.35 0 0 0 6.65 11v4.8l-.95.95A.95.95 0 0 0 6.35 18.4h11.3a.95.95 0 0 0 .65-1.65z"
                  />
                </svg>
              </button>
            )}

            {onSendToPredict && predictLeg1 && (
              <button
                type="button"
                className="profile-predict-top-btn mono"
                disabled={!predictLeg2}
                title={
                  predictLeg2
                    ? "Send this Trip to Predict 1-Year Delay tab"
                    : "Add Train 2 to run 2-train Predict"
                }
                onClick={() => onSendToPredict(predictLeg1, predictLeg2)}
              >
                Predict ↗
              </button>
            )}

            {hasDraft ? (
              <>
                <button
                  type="button"
                  className={`profile-tick-btn ${canSaveProfile ? "ready" : "locked"}`}
                  disabled={!canSaveProfile}
                  aria-label="Save Trip Profile"
                  title={
                    canSaveProfile
                      ? "Tap ✓ to save Trip Profile"
                      : "Pick connected Train 1 & Train 2 (T1 End = T2 Start, T2 > T1)"
                  }
                  onClick={() => void onSaveDraftTrip()}
                >
                  ✓
                </button>
                {onClearDraft && (
                  <button
                    type="button"
                    className="profile-delete-top-btn"
                    title="Remove Draft Trip"
                    aria-label="Remove Draft Trip"
                    onClick={onClearDraft}
                  >
                    ×
                  </button>
                )}
              </>
            ) : activeTrip ? (
              <button
                type="button"
                className="profile-delete-top-btn"
                disabled={busy}
                title="Delete Saved Trip Profile"
                aria-label="Delete Trip Profile"
                onClick={() => void onDeleteTrip(activeTrip.tripId)}
              >
                <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M6 7h12v13a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V7zm3-4h6l1 1h4v2H4V4h4l1-1z"
                  />
                </svg>
              </button>
            ) : null}
          </div>
        </div>

        {/* Sub-Header Grid: T1/T2 Station Codes | START TIME | END TIME | DELAY */}
        <div className="blue-card-grid blue-card-headers mono">
          <div className="blue-codes-header">
            <div className="blue-code-pair">
              <span title="Train 1 Start Station">{t1StartCode}</span>
              <span aria-hidden="true">→</span>
              <span title="Train 1 End Station">{t1EndCode}</span>
            </div>
            <div className="blue-code-pair t2">
              <span title="Train 2 Start Station">{t2StartCode}</span>
              <span aria-hidden="true">→</span>
              <span title="Train 2 End Station">{t2EndCode}</span>
            </div>
          </div>
          <span>START TIME</span>
          <span>END TIME</span>
          <span>DELAY</span>
        </div>

        {/* Row 1: 1. TRAIN NO + TRAIN NAME | START TIME | END TIME | DELAY */}
        {!train1Label ? (
          <div className="blue-row-empty">
            <button
              type="button"
              className="blue-pick-btn"
              onClick={() => onOpenSelectSlot("train1")}
            >
              1. + Select Train 1
            </button>
          </div>
        ) : (
          <div className="blue-row-block">
            <div
              role={isSavedTrip ? "button" : undefined}
              tabIndex={isSavedTrip ? 0 : undefined}
              className={`blue-card-grid blue-train-row ${isSavedTrip ? "clickable" : ""}`}
              onClick={() => {
                if (!isSavedTrip) return;
                setExpandedSlot((s) => (s === "train1" ? null : "train1"));
              }}
              onKeyDown={(e) => {
                if (!isSavedTrip) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setExpandedSlot((s) => (s === "train1" ? null : "train1"));
                }
              }}
            >
              <div className="blue-train-cell">
                <div className="blue-train-num-line">
                  <span className="blue-idx mono">1.</span>
                  <strong className="mono">{train1Label.split(" ")[0]}</strong>
                  <button
                    type="button"
                    className="blue-edit-mini"
                    title="Edit Train 1"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenSelectSlot("train1");
                    }}
                  >
                    ✎
                  </button>
                </div>
                <span className="blue-train-name">
                  {train1Label.split(" ").slice(1).join(" ") || "Express"}
                </span>
                <div className="blue-train-badges">
                  {leg1?.travelDate && (
                    <span className="blue-mini-chip mono">{formatShortDate(leg1.travelDate)}</span>
                  )}
                  {isSavedTrip && formatLivePosSummary(lokoStatus1) && (
                    <span className="blue-live-chip mono">
                      🚆 {formatLivePosSummary(lokoStatus1)}
                    </span>
                  )}
                  {isSavedTrip && (
                    <span className="blue-tap-hint mono">
                      {expandedSlot === "train1" ? "▲ Hide" : "▼ Progress"}
                    </span>
                  )}
                </div>
              </div>

              <div className="blue-time-cell">
                <strong className="mono">{formatTime12h(t1StartTime)}</strong>
                {t1DepStatus && <span className="blue-sub-time mono">{t1DepStatus.text}</span>}
              </div>

              <div className="blue-time-cell">
                <strong className="mono">{formatTime12h(t1EndTime)}</strong>
                {t1Countdown && <span className="blue-sub-time mono">{t1Countdown.text}</span>}
              </div>

              <div className="blue-delay-cell mono">
                <span
                  className={`blue-delay-pill ${
                    t1Delay >= 25 ? "red" : t1Delay > 0 ? "amber" : "green"
                  }`}
                >
                  {t1Delay > 0 ? `+${t1Delay}m` : "ON TIME"}
                </span>
              </div>
            </div>

            {isSavedTrip && expandedSlot === "train1" && (
              <LiveTrainTimeline
                trainLabel={train1Label}
                transferStationCode={transferCode}
                reportedDelayMin={t1Delay}
                lokoStatus={lokoStatus1}
                passengerFix={passengerFix}
                stations={stations}
                onRefreshStatus={onRefreshLive}
              />
            )}
          </div>
        )}

        {/* Row 2: 2. TRAIN NO + TRAIN NAME | START TIME | END TIME | DELAY */}
        {!train2Label ? (
          <div className="blue-row-empty">
            <button
              type="button"
              className="blue-pick-btn"
              onClick={() => onOpenSelectSlot("train2")}
            >
              2. + Select Train 2{t1EndCode !== "---" ? ` (From ${t1EndCode})` : ""}
            </button>
          </div>
        ) : (
          <div className="blue-row-block">
            <div
              role={isSavedTrip ? "button" : undefined}
              tabIndex={isSavedTrip ? 0 : undefined}
              className={`blue-card-grid blue-train-row ${isSavedTrip ? "clickable" : ""}`}
              onClick={() => {
                if (!isSavedTrip) return;
                setExpandedSlot((s) => (s === "train2" ? null : "train2"));
              }}
              onKeyDown={(e) => {
                if (!isSavedTrip) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setExpandedSlot((s) => (s === "train2" ? null : "train2"));
                }
              }}
            >
              <div className="blue-train-cell">
                <div className="blue-train-num-line">
                  <span className="blue-idx mono">2.</span>
                  <strong className="mono">{train2Label.split(" ")[0]}</strong>
                  <button
                    type="button"
                    className="blue-edit-mini"
                    title="Edit Train 2"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenSelectSlot("train2");
                    }}
                  >
                    ✎
                  </button>
                </div>
                <span className="blue-train-name">
                  {train2Label.split(" ").slice(1).join(" ") || "Connecting"}
                </span>
                <div className="blue-train-badges">
                  {leg2?.travelDate && (
                    <span className="blue-mini-chip mono">{formatShortDate(leg2.travelDate)}</span>
                  )}
                  {isSavedTrip && formatLivePosSummary(lokoStatus2) && (
                    <span className="blue-live-chip mono">
                      🚆 {formatLivePosSummary(lokoStatus2)}
                    </span>
                  )}
                  {isSavedTrip && (
                    <span className="blue-tap-hint mono">
                      {expandedSlot === "train2" ? "▲ Hide" : "▼ Progress"}
                    </span>
                  )}
                </div>
              </div>

              <div className="blue-time-cell">
                <strong className="mono">{formatTime12h(t2StartTime)}</strong>
                {t2DepStatus && <span className="blue-sub-time mono">{t2DepStatus.text}</span>}
              </div>

              <div className="blue-time-cell">
                <strong className="mono">{formatTime12h(t2EndTime)}</strong>
                {t2Countdown && <span className="blue-sub-time mono">{t2Countdown.text}</span>}
              </div>

              <div className="blue-delay-cell mono">
                <span
                  className={`blue-delay-pill ${
                    t2Delay >= 25 ? "red" : t2Delay > 0 ? "amber" : "green"
                  }`}
                >
                  {t2Delay > 0 ? `+${t2Delay}m` : "ON TIME"}
                </span>
              </div>
            </div>

            {isSavedTrip && expandedSlot === "train2" && (
              <LiveTrainTimeline
                trainLabel={train2Label}
                transferStationCode={transferCode}
                reportedDelayMin={t2Delay}
                lokoStatus={lokoStatus2}
                passengerFix={passengerFix}
                stations={stations}
                onRefreshStatus={onRefreshLive}
              />
            )}
          </div>
        )}

        {/* Validation hint when drafting */}
        {hasDraft &&
          (hasStationMismatch ||
            hasInvalidTimeOrder ||
            !draftTrain1 ||
            (!draftTrain2 && !directOnlySkipped)) && (
            <div className="blue-validation-note mono">
              {hasStationMismatch
                ? `Station mismatch: Train 1 ends at ${draftTrain1?.toCode}, Train 2 must start at ${draftTrain1?.toCode}.`
                : hasInvalidTimeOrder
                  ? "Train 2 departure must be later than Train 1 arrival."
                  : !draftTrain1
                    ? "Select Train 1 first, then Train 2, and tap ✓ at top right to save."
                    : `Now select Train 2 from ${t1EndCode} (or Skip), then tap ✓ at top right to save.`}
            </div>
          )}

        {hasDraft && draftTrain1 && !draftTrain2 && directOnlySkipped && (
          <div className="blue-validation-note mono">
            Direct train mode selected — tap ✓ at top right to save {profileTitle}.
          </div>
        )}

        {/* Compact 1-line Weather Strip / Empty Hint */}
        {hasDraft || isSavedTrip ? (
          <div className="blue-fog-strip mono">
            <span>
              {fog?.fogSeverity === "CLEAR" ? "⛅" : "🌫"}{" "}
              {fog?.stationCode || transferCode} Visibility:{" "}
              {fog?.visibilityMeters !== null && fog?.visibilityMeters !== undefined
                ? `${fog.visibilityMeters} m`
                : "--"}{" "}
              (
              {fog?.fogSeverity === "DENSE_FOG"
                ? "Dense Fog"
                : fog?.fogSeverity === "MODERATE_FOG"
                  ? "Mod Fog"
                  : "Clear"}
              ) ·{" "}
              {fog?.temperatureC !== null && fog?.temperatureC !== undefined
                ? `${Math.round(fog.temperatureC)}°C`
                : "--"}{" "}
              · Max ~{fog?.speedCapKmh ?? 95} km/h
            </span>
          </div>
        ) : (
          <div className="blue-fog-empty-hint mono">
            ⛅ Live Open-Meteo Fog Check · North India Corridors
          </div>
        )}

        {/* Bottom Location Row: TRAIN 1 START (left) — TRAIN 2 END (right) */}
        <div className="blue-card-footer">
          <div className="blue-foot-item">
            <span className="blue-foot-label mono">TRAIN 1 START</span>
            <strong className="blue-foot-loc">{bottomStartLabel}</strong>
          </div>
          <div className="blue-foot-item right">
            <span className="blue-foot-label mono">TRAIN 2 END</span>
            <strong className="blue-foot-loc">{bottomEndLabel}</strong>
          </div>
        </div>
      </div>

      {pathStatus && (
        <div className="trip-simple-status-row" role="status">
          {pathStatus.isSafe ? (
            <span className="trip-status-simple-btn safe mono">✓ SAFE</span>
          ) : (
            <button
              type="button"
              className="trip-status-simple-btn delay mono"
              onClick={() => {
                if (onSendToPredict && predictLeg1) {
                  onSendToPredict(predictLeg1, predictLeg2);
                }
              }}
            >
              ⚠ HIGH DELAY • CHECK PREDICT ↗
            </button>
          )}
          <span
            className="trip-margin-range-pill mono"
            title="Optimistic vs pessimistic transfer margin range (stale data & corridor variance)"
          >
            Margin: {pathStatus.rangeLabel}
          </span>
          <button
            type="button"
            className="trip-trace-export-btn mono"
            title="Download full step-by-step Decision Trace JSON for audit"
            onClick={() => {
              const payload = buildTripDecisionTrace({
                activeTrip: isSavedTrip ? activeTrip : null,
                leg1: predictLeg1,
                leg2: predictLeg2,
                fallbackStatus: pathStatus.isSafe ? "SAFE" : "MISSED",
                fallbackMarginMin: pathStatus.effectiveGap,
                fallbackRangeLabel: pathStatus.rangeLabel,
                fallbackDelayMin: t1Delay,
                fallbackGapMin: pathStatus.rawGap,
              });
              downloadDecisionTraceJson(payload);
            }}
          >
            ↓ Trace JSON
          </button>
        </div>
      )}

      {tripCreatedMessage && !hasDraft && (
        <div className="path-verdict-card safe" role="status">
          <strong>{tripCreatedMessage}</strong>
        </div>
      )}

      {/* Saved Trip Switcher (Remove Trip Controls) */}
      {trips.length > 0 && (
        <div className="trip-switcher-row">
          {trips.map((t, index) => {
            const isSelected = isSavedTrip && activeTrip?.tripId === t.tripId;
            const short1 = t.incomingTrain.split(" ")[0];
            const short2 =
              t.connectingTrain !== "Direct Journey" ? `→${t.connectingTrain.split(" ")[0]}` : "";
            return (
              <div
                key={t.tripId}
                className={`trip-pill-group ${isSelected ? "selected" : ""}`}
              >
                <button
                  type="button"
                  disabled={busy}
                  className={`trip-tab-btn ${isSelected ? "selected" : ""}`}
                  onClick={() => {
                    setExpandedSlot(null);
                    void onSelectTrip(t.tripId);
                  }}
                  title={`${t.incomingTrain} → ${t.connectingTrain}`}
                >
                  <span className={`status-dot-sm dot-${t.status.toLowerCase()}`} />
                  <span>
                    TRIP {index + 1}: {short1}
                    {short2}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className="trip-delete-x"
                  aria-label={`Remove Trip ${index + 1}`}
                  title="Remove Trip"
                  onClick={(e) => {
                    e.stopPropagation();
                    void onDeleteTrip(t.tripId);
                  }}
                >
                  ×
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
