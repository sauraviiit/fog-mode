import { useEffect, useMemo, useRef, useState } from "react";
import {
  findBestConnectingTrains,
  type SuggestedConnection,
} from "../services/connectionFinder";
import { getTodayIsoDate, lokoService } from "../services/lokoService";
import { formatDuration, trainService } from "../services/trainService";
import type {
  LokoRouteTrain,
  LokoStationOption,
  PickedTrainLeg,
  Station,
} from "../types";

export interface Train1TimeConstraint {
  arriveDate: string; // YYYY-MM-DD
  arriveTime: string; // HH:mm
  requiredFromCode?: string; // Train 1 End Station must equal Train 2 Start Station
  label?: string;
}

interface Props {
  isOpen: boolean;
  stations: Station[];
  busy: boolean;
  targetSlot: "train1" | "train2";
  allowSlotSwitch?: boolean;
  allowConnectingMode?: boolean;
  autoAdvanceToTrain2?: boolean;
  initialFromCode?: string;
  initialToCode?: string;
  initialDate?: string;
  initialShowConnecting?: boolean;
  train1Constraint?: Train1TimeConstraint | null;
  minDepartureAfterMin?: number | null;
  minDepartureLabel?: string;
  enableTimeOfDayFilter?: boolean;
  onClose: () => void;
  onDateChange?: (dateIso: string) => void;
  onSkipTrain2?: () => void;
  onPickLeg: (slot: "train1" | "train2", leg: PickedTrainLeg) => void;
  onPickConnectingPair?: (leg1: PickedTrainLeg, leg2: PickedTrainLeg) => void;
  onAddCustomTrip?: (payload: {
    train1: string;
    train2: string;
    transferCode: string;
    gapMin: number;
  }) => void;
}

const DEFAULT_HUBS: LokoStationOption[] = [
  { code: "NDLS", name: "New Delhi" },
  { code: "CNB", name: "Kanpur Central" },
  { code: "PRYJ", name: "Prayagraj Junction" },
  { code: "DDU", name: "Pt. Deen Dayal Upadhyaya Jn" },
  { code: "PNBE", name: "Patna Junction" },
  { code: "GWL", name: "Gwalior Junction" },
  { code: "LKO", name: "Lucknow Charbagh" },
];

export function hhmmToMin(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function addDaysIso(dateIso: string, days: number): string {
  const match = dateIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return dateIso;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function dateTimeToEpochMin(
  dateIso: string | undefined,
  hhmm: string | undefined
): number | null {
  if (!dateIso || !hhmm) return null;
  const dm = dateIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const tm = hhmm.match(/^(\d{2}):(\d{2})$/);
  if (!dm || !tm) return null;
  const ms = Date.UTC(
    Number(dm[1]),
    Number(dm[2]) - 1,
    Number(dm[3]),
    Number(tm[1]),
    Number(tm[2])
  );
  return Math.floor(ms / 60_000);
}

export function formatShortDate(dateIso?: string): string {
  if (!dateIso) return "";
  const dm = dateIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!dm) return dateIso;
  const dt = new Date(Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3])));
  return dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "UTC" });
}

export function formatTime12h(hhmm?: string): string {
  if (!hhmm || hhmm === "--:--" || hhmm === "---") return hhmm || "--:--";
  const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return hhmm;
  const h24 = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h24) || !Number.isFinite(min)) return hhmm;
  const suffix = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, "0")}:${String(min).padStart(2, "0")} ${suffix}`;
}

function getCurrentMinutesOfDay(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

function formatMinDelta(totalMin: number): string {
  const abs = Math.max(0, Math.round(totalMin));
  const hrs = Math.floor(abs / 60);
  const mins = abs % 60;
  if (hrs > 0 && mins > 0) return `${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h`;
  return `${mins}m`;
}

export function TrainPickerModal({
  isOpen,
  stations,
  busy,
  targetSlot,
  allowSlotSwitch = true,
  allowConnectingMode = true,
  autoAdvanceToTrain2 = false,
  initialFromCode = "",
  initialToCode = "",
  initialDate,
  initialShowConnecting = false,
  train1Constraint = null,
  minDepartureAfterMin = null,
  minDepartureLabel,
  enableTimeOfDayFilter = true,
  onClose,
  onDateChange,
  onSkipTrain2,
  onPickLeg,
  onPickConnectingPair,
  onAddCustomTrip,
}: Props) {
  const [fromCode, setFromCode] = useState(initialFromCode);
  const [fromText, setFromText] = useState(initialFromCode);
  const [fromSuggestions, setFromSuggestions] = useState<LokoStationOption[]>([]);
  const [modalFromOpen, setModalFromOpen] = useState(false);

  const [toCode, setToCode] = useState(initialToCode);
  const [toText, setToText] = useState(initialToCode);
  const [toSuggestions, setToSuggestions] = useState<LokoStationOption[]>([]);
  const [modalToOpen, setModalToOpen] = useState(false);
  const [showRouteEditor, setShowRouteEditor] = useState(false);

  const [modalDate, setModalDate] = useState(() => initialDate || getTodayIsoDate());
  const [showConnecting, setShowConnecting] = useState(initialShowConnecting);
  const [upcomingOnly, setUpcomingOnly] = useState(enableTimeOfDayFilter);
  const [allowNextDay, setAllowNextDay] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const [routeBusy, setRouteBusy] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [lokoDirectRoutes, setLokoDirectRoutes] = useState<LokoRouteTrain[]>([]);
  const [suggestedConnections, setSuggestedConnections] = useState<SuggestedConnection[]>([]);

  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customTrain1, setCustomTrain1] = useState("12302 Howrah Rajdhani");
  const [customTrain2, setCustomTrain2] = useState("12418 Prayagraj Exp");
  const [customTransferCode, setCustomTransferCode] = useState("CNB");
  const [customGapMin, setCustomGapMin] = useState("55");

  const prevOpenSlotRef = useRef<{ isOpen: boolean; slot: "train1" | "train2" }>({
    isOpen: false,
    slot: targetSlot,
  });

  useEffect(() => {
    if (!isOpen) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [isOpen]);

  const awsHubs = useMemo(() => {
    if (stations.length > 0) return stations.map((s) => ({ code: s.code, name: s.name }));
    return DEFAULT_HUBS;
  }, [stations]);

  const awsHubCodes = useMemo(() => awsHubs.map((h) => h.code), [awsHubs]);

  // Sync route, date, and tab when modal opens OR auto-advances from Train 1 -> Train 2
  useEffect(() => {
    if (!isOpen) {
      prevOpenSlotRef.current = { isOpen: false, slot: targetSlot };
      return;
    }

    const justOpened = !prevOpenSlotRef.current.isOpen;
    const transitionedToTrain2 =
      prevOpenSlotRef.current.isOpen &&
      prevOpenSlotRef.current.slot === "train1" &&
      targetSlot === "train2";
    prevOpenSlotRef.current = { isOpen: true, slot: targetSlot };

    if (!justOpened && !transitionedToTrain2) return;

    const lockedFrom =
      targetSlot === "train2" && train1Constraint?.requiredFromCode
        ? train1Constraint.requiredFromCode
        : initialFromCode;
    const fFound = awsHubs.find((h) => h.code === lockedFrom);

    // When advancing from Train 1 -> Train 2, clear old To Station so user picks next destination
    const nextTo =
      transitionedToTrain2 || (lockedFrom && initialToCode === lockedFrom) ? "" : initialToCode;
    const tFound = awsHubs.find((h) => h.code === nextTo);

    setFromCode(lockedFrom);
    setFromText(lockedFrom ? (fFound ? `${fFound.code} - ${fFound.name}` : lockedFrom) : "");
    setToCode(nextTo);
    setToText(nextTo ? (tFound ? `${tFound.code} - ${tFound.name}` : nextTo) : "");
    setShowRouteEditor(!(lockedFrom && nextTo && lockedFrom !== nextTo));
    setModalFromOpen(false);
    setModalToOpen(Boolean(transitionedToTrain2 || (targetSlot === "train2" && !nextTo)));
    setShowConnecting(targetSlot === "train2" ? false : initialShowConnecting);

    let nextDate = initialDate || getTodayIsoDate();
    if (
      targetSlot === "train2" &&
      train1Constraint?.arriveDate &&
      train1Constraint.arriveDate > nextDate
    ) {
      nextDate = train1Constraint.arriveDate;
      onDateChange?.(nextDate);
    }
    setModalDate(nextDate);
  }, [
    isOpen,
    targetSlot,
    initialFromCode,
    initialToCode,
    initialDate,
    initialShowConnecting,
    train1Constraint?.arriveDate,
    train1Constraint?.requiredFromCode,
    awsHubs,
    onDateChange,
  ]);

  function updateModalDate(nextDate: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) return;
    setModalDate(nextDate);
    onDateChange?.(nextDate);
  }

  useEffect(() => {
    if (!isOpen || !modalFromOpen) return;
    const q = fromText.trim();
    if (q.length < 2) {
      setFromSuggestions(awsHubs);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await lokoService.searchStations(q.split(" - ")[0]);
        setFromSuggestions(res.length > 0 ? res : awsHubs);
      } catch {
        setFromSuggestions(awsHubs);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [isOpen, fromText, modalFromOpen, awsHubs]);

  useEffect(() => {
    if (!isOpen || !modalToOpen) return;
    const q = toText.trim();
    if (q.length < 2) {
      setToSuggestions(awsHubs);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await lokoService.searchStations(q.split(" - ")[0]);
        setToSuggestions(res.length > 0 ? res : awsHubs);
      } catch {
        setToSuggestions(awsHubs);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [isOpen, toText, modalToOpen, awsHubs]);

  useEffect(() => {
    if (!isOpen) return;
    if (!fromCode || !toCode || fromCode === toCode) {
      setLokoDirectRoutes([]);
      setSuggestedConnections([]);
      return;
    }

    let cancelled = false;
    async function loadRoutes() {
      setRouteBusy(true);
      setRouteError(null);
      try {
        if (!showConnecting) {
          const direct = await lokoService.searchRoute(fromCode, toCode, modalDate);
          if (!cancelled) {
            setLokoDirectRoutes(direct);
            setSuggestedConnections([]);
          }
        } else {
          const combos = await findBestConnectingTrains(fromCode, toCode, modalDate, awsHubs);
          if (!cancelled) {
            setSuggestedConnections(combos);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setRouteError(
            `${err instanceof Error ? err.message : "Loko API unavailable"} — preloaded fallback.`
          );
          if (!showConnecting) {
            setLokoDirectRoutes(
              trainService.searchDirectTrains(fromCode, toCode).map((d) => ({
                number: d.train.trainNumber,
                name: d.train.trainName,
                dep_time: d.fromStation.depart,
                arr_time: d.toStation.arrive,
                duration: formatDuration(d.durationMin),
                distance_km: d.toStation.distanceKm - d.fromStation.distanceKm,
                runs_today: true,
              }))
            );
          } else {
            const fallback = await findBestConnectingTrains(
              fromCode,
              toCode,
              modalDate,
              awsHubs
            ).catch(() => []);
            setSuggestedConnections(fallback);
          }
        }
      } finally {
        if (!cancelled) setRouteBusy(false);
      }
    }

    void loadRoutes();
    return () => {
      cancelled = true;
    };
  }, [isOpen, fromCode, toCode, modalDate, showConnecting, awsHubs]);

  const effectiveConstraintLabel =
    train1Constraint?.arriveTime
      ? `${formatShortDate(train1Constraint.arriveDate)} ${formatTime12h(
          train1Constraint.arriveTime
        )}`
      : minDepartureLabel
        ? formatTime12h(minDepartureLabel)
        : undefined;

  const { displayedDirectRoutes, pastCount, upcomingCount, filteredOutEarlierCount } = useMemo(() => {
    const todayIso = getTodayIsoDate();
    const nowMin = getCurrentMinutesOfDay();
    const t1ArrEpochMin =
      train1Constraint && /^\d{2}:\d{2}$/.test(train1Constraint.arriveTime)
        ? dateTimeToEpochMin(train1Constraint.arriveDate, train1Constraint.arriveTime)
        : null;

    let earlierHidden = 0;

    const evaluated = lokoDirectRoutes.map((tr) => {
      const depMin = hhmmToMin(tr.dep_time);
      const t2DepEpochMin = dateTimeToEpochMin(modalDate, tr.dep_time);

      let isBeforeOrAtT1 = false;
      let isNextDay = false;

      if (t1ArrEpochMin !== null && t2DepEpochMin !== null) {
        isBeforeOrAtT1 = t2DepEpochMin <= t1ArrEpochMin;
        isNextDay = modalDate > (train1Constraint?.arriveDate || modalDate);
      } else if (minDepartureAfterMin !== null && minDepartureAfterMin !== undefined) {
        if (depMin <= minDepartureAfterMin) {
          if (allowNextDay && depMin + 1440 - minDepartureAfterMin <= 480) {
            isNextDay = true;
          } else {
            isBeforeOrAtT1 = true;
          }
        }
      }

      const hasDeparted =
        modalDate < todayIso
          ? true
          : modalDate > todayIso
            ? false
            : nowMin > depMin;

      const depStatusText =
        modalDate < todayIso
          ? "DEPARTED"
          : modalDate > todayIso
            ? "COMING"
            : hasDeparted
              ? `DEPARTED • ${formatMinDelta(nowMin - depMin)} ago`
              : `COMING • in ${formatMinDelta(depMin - nowMin)}`;

      return { tr, depMin, isPast: hasDeparted, depStatusText, isNextDay, isBeforeOrAtT1 };
    });

    const afterSlotFilter = evaluated.filter((item) => {
      if (targetSlot === "train2" && item.isBeforeOrAtT1) {
        earlierHidden += 1;
        return false;
      }
      return true;
    });

    afterSlotFilter.sort((a, b) => {
      if (a.isPast !== b.isPast) return a.isPast ? 1 : -1;
      return a.depMin - b.depMin;
    });

    const pastCnt = afterSlotFilter.filter((x) => x.isPast).length;
    const upCnt = afterSlotFilter.length - pastCnt;
    const finalRows =
      enableTimeOfDayFilter && upcomingOnly && upCnt > 0
        ? afterSlotFilter.filter((x) => !x.isPast)
        : afterSlotFilter;

    return {
      displayedDirectRoutes: finalRows,
      pastCount: pastCnt,
      upcomingCount: upCnt,
      filteredOutEarlierCount: earlierHidden,
    };
  }, [
    lokoDirectRoutes,
    modalDate,
    nowTick,
    train1Constraint,
    minDepartureAfterMin,
    allowNextDay,
    targetSlot,
    enableTimeOfDayFilter,
    upcomingOnly,
  ]);

  function pickStation(side: "from" | "to", st: LokoStationOption) {
    if (side === "from") {
      setFromCode(st.code);
      setFromText(`${st.code} - ${st.name}`);
      setModalFromOpen(false);
    } else {
      setToCode(st.code);
      setToText(`${st.code} - ${st.name}`);
      setModalToOpen(false);
    }
  }

  function resolveAwsJunction(preferredCode: string): string {
    if (awsHubCodes.includes(preferredCode)) return preferredCode;
    return awsHubCodes[0] || "CNB";
  }

  function computeArriveDate(tr: LokoRouteTrain, depDateIso: string): string {
    const depMin = hhmmToMin(tr.dep_time);
    const arrMin = hhmmToMin(tr.arr_time);
    const daySpan =
      tr.from_stop?.day_num && tr.to_stop?.day_num
        ? Math.max(0, tr.to_stop.day_num - tr.from_stop.day_num)
        : arrMin < depMin
          ? 1
          : 0;
    return addDaysIso(depDateIso, daySpan);
  }

  function sendDirectTrainToSlot(slot: "train1" | "train2", tr: LokoRouteTrain, isPast: boolean) {
    const awsStationCode = resolveAwsJunction(slot === "train1" ? toCode : fromCode);
    const arrDateIso = computeArriveDate(tr, modalDate);
    const leg: PickedTrainLeg = {
      trainNumber: tr.number,
      trainName: tr.name,
      label: `${tr.number} ${tr.name}`,
      fromCode,
      toCode,
      transferStationCode: awsStationCode,
      arriveTime: tr.arr_time,
      departTime: tr.dep_time,
      travelDate: modalDate,
      arriveDate: arrDateIso,
      delayMin: 0,
      isPastSchedule: isPast,
    };

    // If picking Train 1 with autoAdvance enabled, keep modal open to prompt for Train 2
    if (!(autoAdvanceToTrain2 && slot === "train1")) {
      onClose();
    }
    onPickLeg(slot, leg);
  }

  if (!isOpen) return null;

  const hasValidRoute = Boolean(fromCode && toCode && fromCode !== toCode);
  const todayIso = getTodayIsoDate();
  const requiredFrom = train1Constraint?.requiredFromCode?.trim().toUpperCase() || "";
  const isFromLockedToT1End = Boolean(targetSlot === "train2" && requiredFrom);
  const matchesStationContinuity = !requiredFrom || fromCode === requiredFrom;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Find and Add Trains"
    >
      <div className="modal-sheet">
        <div className="modal-header">
          <div>
            <h2 className="modal-title mono">
              {targetSlot === "train2"
                ? `SELECT NEXT TRAIN (${requiredFrom || fromCode} → ${toCode || "?"})`
                : hasValidRoute
                  ? `${fromCode} → ${toCode} • ${formatShortDate(modalDate)}`
                  : "FIND TRAINS"}
            </h2>
            <p className="modal-subtitle">
              {targetSlot === "train2"
                ? `You need to select next train after ${effectiveConstraintLabel || "Train 1"}`
                : showConnecting
                  ? "Suggested 2-train combinations ranked by fastest time & fog buffer"
                  : allowSlotSwitch
                    ? "Pick direct train for Train 1 (or switch to Suggested Trains)"
                    : `Pick ${targetSlot === "train1" ? "Train 1" : "Train 2"}`}
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {hasValidRoute && (
              <button
                type="button"
                className="modal-edit-route-btn mono"
                onClick={() => setShowRouteEditor((v) => !v)}
              >
                {showRouteEditor ? "Done" : "Change Route"}
              </button>
            )}
            <button
              type="button"
              className="modal-close-btn"
              aria-label="Close train popup"
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </div>

        {/* Train 2 Prompt Banner with Auto-Locked Start & Skip Option */}
        {targetSlot === "train2" && isFromLockedToT1End && (
          <div className="next-train-prompt-banner">
            <div className="ntp-text">
              <strong>You need to select next train (Train 2)</strong>
              <span className="mono">
                Start auto-locked to {requiredFrom} • Trains after{" "}
                {formatTime12h(train1Constraint?.arriveTime)}
              </span>
            </div>
            {onSkipTrain2 && (
              <button
                type="button"
                className="ntp-skip-btn mono"
                onClick={() => {
                  onSkipTrain2();
                  onClose();
                }}
              >
                Skip (Direct Only)
              </button>
            )}
          </div>
        )}

        {/* Two Top Tabs: DIRECT TRAINS | SHOW SUGGESTED TRAINS */}
        {allowConnectingMode && targetSlot === "train1" && (
          <div className="modal-slot-tabs" role="tablist" aria-label="Search Result Mode">
            <button
              type="button"
              role="tab"
              aria-selected={!showConnecting}
              className={!showConnecting ? "slot-tab active" : "slot-tab"}
              onClick={() => setShowConnecting(false)}
            >
              DIRECT TRAINS
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={showConnecting}
              className={showConnecting ? "slot-tab active" : "slot-tab"}
              onClick={() => setShowConnecting(true)}
            >
              SHOW SUGGESTED TRAINS
            </button>
          </div>
        )}

        {/* Date Bar */}
        <div className="modal-date-bar">
          <span className="wimt-mini-label mono" style={{ fontWeight: 700 }}>
            DATE
          </span>
          <input
            type="date"
            aria-label="Popup Journey Date"
            className="modal-date-input mono"
            value={modalDate}
            min={todayIso}
            onChange={(e) => updateModalDate(e.target.value)}
          />
          <button
            type="button"
            className={modalDate === todayIso ? "tf-pill active" : "tf-pill"}
            onClick={() => updateModalDate(todayIso)}
          >
            TODAY
          </button>
          <button
            type="button"
            className="tf-pill"
            onClick={() => updateModalDate(addDaysIso(modalDate, 1))}
          >
            +1 DAY
          </button>
        </div>

        {/* Route station pickers when editing or selecting Train 2 To Station */}
        {showRouteEditor && (
          <div className="modal-station-pickers">
            <div className="modal-stn-field">
              <span className="wimt-mini-label">
                {isFromLockedToT1End ? `From (Locked: ${requiredFrom})` : "From Station"}
              </span>
              <input
                type="text"
                readOnly={isFromLockedToT1End}
                value={fromText}
                onFocus={() => {
                  if (!isFromLockedToT1End) setModalFromOpen(true);
                }}
                onChange={(e) => {
                  if (isFromLockedToT1End) return;
                  setFromText(e.target.value);
                  setModalFromOpen(true);
                  const val = e.target.value.trim();
                  const dashMatch = val.match(/^([A-Za-z]{2,5})\s*-\s*.+$/);
                  if (dashMatch) {
                    setFromCode(dashMatch[1].toUpperCase());
                  } else {
                    const exactHub = awsHubs.find(
                      (h) => h.code.toUpperCase() === val.toUpperCase()
                    );
                    setFromCode(exactHub ? exactHub.code : "");
                  }
                }}
                placeholder="Pick Source (e.g. NDLS)"
              />
              {modalFromOpen && !isFromLockedToT1End && fromSuggestions.length > 0 && (
                <div className="station-dropdown">
                  {fromSuggestions.map((st) => (
                    <button
                      key={`mfrom-${st.code}`}
                      type="button"
                      className="station-option"
                      onClick={() => pickStation("from", st)}
                    >
                      <strong className="mono">{st.code}</strong>
                      <span>{st.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="modal-stn-field">
              <span className="wimt-mini-label">
                {targetSlot === "train2" ? "To Station (Next Destination)" : "To Station"}
              </span>
              <input
                type="text"
                value={toText}
                onFocus={() => setModalToOpen(true)}
                onChange={(e) => {
                  setToText(e.target.value);
                  setModalToOpen(true);
                  const val = e.target.value.trim();
                  const dashMatch = val.match(/^([A-Za-z]{2,5})\s*-\s*.+$/);
                  if (dashMatch) {
                    setToCode(dashMatch[1].toUpperCase());
                  } else {
                    const exactHub = awsHubs.find(
                      (h) => h.code.toUpperCase() === val.toUpperCase()
                    );
                    setToCode(exactHub ? exactHub.code : "");
                  }
                }}
                placeholder="Pick Dest (e.g. PNBE, PRYJ)"
              />
              {modalToOpen && toSuggestions.length > 0 && (
                <div className="station-dropdown">
                  {toSuggestions
                    .filter((st) => st.code !== fromCode)
                    .map((st) => (
                      <button
                        key={`mto-${st.code}`}
                        type="button"
                        className="station-option"
                        onClick={() => pickStation("to", st)}
                      >
                        <strong className="mono">{st.code}</strong>
                        <span>{st.name}</span>
                      </button>
                    ))}
                </div>
              )}
            </div>
          </div>
        )}

        <div className="modal-toggle-row">
          {showConnecting ? (
            <span className="mono results-title">
              SUGGESTED CONNECTED ROUTES ({suggestedConnections.length})
            </span>
          ) : enableTimeOfDayFilter ? (
            <div className="time-filter-pills">
              <button
                type="button"
                className={upcomingOnly ? "tf-pill active" : "tf-pill"}
                onClick={() => setUpcomingOnly(true)}
              >
                UPCOMING ({upcomingCount})
              </button>
              <button
                type="button"
                className={!upcomingOnly ? "tf-pill active" : "tf-pill"}
                onClick={() => setUpcomingOnly(false)}
              >
                ALL ({upcomingCount + pastCount})
              </button>
            </div>
          ) : (
            <span className="mono results-title">
              {effectiveConstraintLabel ? `AFTER ${effectiveConstraintLabel} ONLY` : "ALL TRAINS"}
            </span>
          )}

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {!showConnecting &&
              minDepartureAfterMin !== null &&
              minDepartureAfterMin !== undefined &&
              !train1Constraint && (
                <label className="checkbox-inline mono" style={{ color: "#334155", fontSize: "0.66rem" }}>
                  <input
                    type="checkbox"
                    checked={allowNextDay}
                    onChange={(e) => setAllowNextDay(e.target.checked)}
                  />
                  +1 DAY
                </label>
              )}
            {onAddCustomTrip && (
              <button
                type="button"
                className="link-btn"
                onClick={() => setShowCustomForm((v) => !v)}
              >
                {showCustomForm ? "Hide" : "+ Custom"}
              </button>
            )}
          </div>
        </div>

        <div className="modal-body-scroll">
          {!hasValidRoute ? (
            <div className="modal-empty-prompt">
              {targetSlot === "train2"
                ? `Pick your destination station above to see onward trains from ${requiredFrom || fromCode}.`
                : "Select both a From and a different To station above to view trains."}
            </div>
          ) : (
            <>
              {routeBusy && (
                <div className="modal-empty-prompt mono">
                  {showConnecting
                    ? `Breaking ${fromCode} → ${toCode} across hubs for best combinations...`
                    : `Fetching trains for ${fromCode} → ${toCode} (${formatShortDate(modalDate)})...`}
                </div>
              )}

              {routeError && <p className="inline-error">{routeError}</p>}

              {!showConnecting && filteredOutEarlierCount > 0 && effectiveConstraintLabel && (
                <div className="past-note mono">
                  Hid {filteredOutEarlierCount} train(s) departing on/before Train 1 arrival (
                  {effectiveConstraintLabel}).
                </div>
              )}

              {/* DIRECT TRAINS LIST */}
              {!showConnecting &&
                !routeBusy &&
                displayedDirectRoutes
                  .slice(0, 25)
                  .map(({ tr, isPast, depStatusText, isNextDay, isBeforeOrAtT1 }) => (
                    <div key={`${tr.number}-${tr.dep_time}`} className="result-card">
                      <div className="result-main">
                        <div className="result-train-title">
                          <span className="mono train-num-badge">{tr.number}</span>
                          <strong>{tr.name}</strong>
                          <span className={`${isPast ? "past-badge" : "upcoming-badge"} mono`}>
                            {depStatusText}
                          </span>
                          {isNextDay && <span className="transfer-chip mono">+1 DAY</span>}
                        </div>
                        <div className="result-timing mono">
                          <span>
                            {formatTime12h(tr.dep_time)} ({fromCode}) →{" "}
                            {formatTime12h(tr.arr_time)} ({toCode})
                          </span>
                          <span className="muted-dur">• {tr.duration}</span>
                        </div>
                        <div className="result-sub mono">
                          {formatShortDate(modalDate)} • {tr.distance_km} km •{" "}
                          {tr.runs_today ? "Runs on Date" : "Check Schedule"}
                          {tr.from_stop?.platform ? ` • PF ${tr.from_stop.platform}` : ""}
                        </div>
                      </div>

                      <div className="send-slot-btns">
                        {autoAdvanceToTrain2 ? (
                          <button
                            type="button"
                            className={targetSlot === "train1" ? "send-btn-t1" : "send-btn-t2"}
                            disabled={
                              busy ||
                              (targetSlot === "train2" &&
                                (isBeforeOrAtT1 || !matchesStationContinuity))
                            }
                            onClick={() => sendDirectTrainToSlot(targetSlot, tr, isPast)}
                          >
                            {targetSlot === "train1" ? "Select Train 1 →" : "Select Train 2 →"}
                          </button>
                        ) : allowSlotSwitch ? (
                          <>
                            <button
                              type="button"
                              className="send-btn-t1"
                              disabled={busy}
                              onClick={() => sendDirectTrainToSlot("train1", tr, isPast)}
                            >
                              → Train 1
                            </button>
                            <button
                              type="button"
                              className={`send-btn-t2 ${
                                isBeforeOrAtT1 || !matchesStationContinuity ? "disabled-slot" : ""
                              }`}
                              disabled={busy || isBeforeOrAtT1 || !matchesStationContinuity}
                              onClick={() => sendDirectTrainToSlot("train2", tr, isPast)}
                            >
                              {!matchesStationContinuity
                                ? `From ${requiredFrom}`
                                : isBeforeOrAtT1
                                  ? "After T1"
                                  : "→ Train 2"}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="add-trip-btn"
                            disabled={
                              busy ||
                              (targetSlot === "train2" &&
                                (isBeforeOrAtT1 || !matchesStationContinuity))
                            }
                            onClick={() => sendDirectTrainToSlot(targetSlot, tr, isPast)}
                          >
                            → {targetSlot === "train1" ? "Train 1" : "Train 2"}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}

              {!showConnecting && !routeBusy && displayedDirectRoutes.length === 0 && (
                <div className="modal-empty-prompt">
                  <p style={{ margin: "0 0 8px" }}>
                    No direct trains match {fromCode} → {toCode} on {formatShortDate(modalDate)}
                    {effectiveConstraintLabel ? ` after ${effectiveConstraintLabel}` : ""}.
                  </p>
                  <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
                    {allowConnectingMode && targetSlot === "train1" && (
                      <button
                        type="button"
                        className="tf-pill active"
                        onClick={() => setShowConnecting(true)}
                      >
                        Try Show Suggested Trains →
                      </button>
                    )}
                    {effectiveConstraintLabel && (
                      <button
                        type="button"
                        className="tf-pill active"
                        onClick={() => updateModalDate(addDaysIso(modalDate, 1))}
                      >
                        Check Next Day ({formatShortDate(addDaysIso(modalDate, 1))}) →
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* SHOW SUGGESTED TRAINS (BEST CONNECTED COMBINATIONS) */}
              {showConnecting &&
                !routeBusy &&
                suggestedConnections.map((opt) => (
                  <div key={opt.id} className="result-card suggested-combo-card">
                    <div className="result-main">
                      <div className="result-train-title">
                        <span className="mono train-num-badge">{opt.leg1.trainNumber}</span>
                        <span>→</span>
                        <span className="mono train-num-badge">{opt.leg2.trainNumber}</span>
                        <span className="transfer-chip mono">VIA {opt.transferCode}</span>
                        <span className={`combo-rank-badge tone-${opt.badgeTone} mono`}>
                          {opt.badgeText}
                        </span>
                      </div>

                      <div className="result-names">
                        {opt.leg1.trainName} → {opt.leg2.trainName}
                      </div>

                      <div className="result-timing mono">
                        <span>
                          T1: {formatTime12h(opt.leg1.departTime)} ({opt.fromCode}) →{" "}
                          {formatTime12h(opt.leg1.arriveTime)} ({opt.transferCode})
                        </span>
                      </div>
                      <div className="result-timing mono">
                        <span>
                          T2: {formatTime12h(opt.leg2.departTime)} ({opt.transferCode}) →{" "}
                          {formatTime12h(opt.leg2.arriveTime)} ({opt.toCode})
                        </span>
                        <span className="muted-dur">
                          • Total {formatDuration(opt.totalDurationMin)}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      className="add-trip-btn"
                      disabled={busy}
                      onClick={() => {
                        onClose();
                        onPickConnectingPair?.(
                          {
                            ...opt.leg1,
                            transferStationCode: resolveAwsJunction(opt.transferCode),
                          },
                          {
                            ...opt.leg2,
                            transferStationCode: resolveAwsJunction(opt.transferCode),
                          }
                        );
                      }}
                    >
                      + Add to Trip
                    </button>
                  </div>
                ))}

              {showConnecting && !routeBusy && suggestedConnections.length === 0 && (
                <div className="modal-empty-prompt">
                  No 2-train combinations found between {fromCode} and {toCode} on{" "}
                  {formatShortDate(modalDate)}.
                </div>
              )}
            </>
          )}

          {showCustomForm && onAddCustomTrip && (
            <form
              className="custom-trip-form"
              onSubmit={(e) => {
                e.preventDefault();
                const gap = Math.max(10, Math.min(720, Number(customGapMin) || 55));
                setShowCustomForm(false);
                onClose();
                onAddCustomTrip({
                  train1: customTrain1.trim() || "12302 Howrah Rajdhani",
                  train2: customTrain2.trim() || "12418 Prayagraj Exp",
                  transferCode: customTransferCode,
                  gapMin: gap,
                });
              }}
            >
              <div className="custom-grid">
                <label className="mini-field">
                  <span>Train 1</span>
                  <input
                    value={customTrain1}
                    onChange={(e) => setCustomTrain1(e.target.value)}
                    required
                  />
                </label>
                <label className="mini-field">
                  <span>Train 2</span>
                  <input
                    value={customTrain2}
                    onChange={(e) => setCustomTrain2(e.target.value)}
                    required
                  />
                </label>
                <label className="mini-field">
                  <span>Transfer Junction</span>
                  <select
                    value={customTransferCode}
                    onChange={(e) => setCustomTransferCode(e.target.value)}
                  >
                    {awsHubs.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="mini-field">
                  <span>Gap (min)</span>
                  <input
                    type="number"
                    min={10}
                    max={720}
                    value={customGapMin}
                    onChange={(e) => setCustomGapMin(e.target.value)}
                    required
                  />
                </label>
              </div>
              <button type="submit" className="wimt-find-btn" disabled={busy}>
                Save Custom Trip
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
