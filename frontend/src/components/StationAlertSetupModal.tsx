import { useEffect, useMemo, useState } from "react";
import { getTodayIsoDate, lokoService } from "../services/lokoService";
import type { AlertTrainConfig } from "../services/storageService";
import { formatDuration, trainService } from "../services/trainService";
import type { LokoRouteTrain, LokoStationOption, Station } from "../types";
import { addDaysIso, formatShortDate, formatTime12h, hhmmToMin } from "./TrainPickerModal";

export interface AlertTrainSeed {
  trainNumber: string;
  trainName: string;
  fromCode: string;
  toCode: string;
}

interface StopChoice {
  code: string;
  name: string;
  arrTime: string;
  km: number;
}

interface Props {
  isOpen: boolean;
  stations: Station[];
  initialTrains?: AlertTrainSeed[] | null;
  existingConfigs: Record<string, AlertTrainConfig>;
  onClose: () => void;
  onConfirm: (configs: AlertTrainConfig[]) => void;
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

function sliceStopsBetween(stops: StopChoice[], fromCode: string, toCode: string): StopChoice[] {
  if (stops.length === 0) return stops;
  const f = fromCode.trim().toUpperCase();
  const t = toCode.trim().toUpperCase();
  const fIdx = f ? stops.findIndex((s) => s.code.toUpperCase() === f) : -1;
  const tIdx = t ? stops.findIndex((s) => s.code.toUpperCase() === t) : -1;
  if (fIdx >= 0 && tIdx > fIdx) {
    return stops.slice(fIdx, tIdx + 1);
  }
  if (fIdx >= 0 && tIdx < 0) {
    return stops.slice(fIdx);
  }
  if (tIdx >= 0 && fIdx < 0) {
    return stops.slice(0, tIdx + 1);
  }
  return stops;
}

export function StationAlertSetupModal({
  isOpen,
  stations,
  initialTrains = null,
  existingConfigs,
  onClose,
  onConfirm,
}: Props) {
  const [step, setStep] = useState<"pick_train" | "pick_stations">("pick_train");

  // Step 1: Start & End Station + Upcoming Trains
  const [fromCode, setFromCode] = useState("");
  const [fromText, setFromText] = useState("");
  const [fromOpen, setFromOpen] = useState(false);
  const [fromSuggestions, setFromSuggestions] = useState<LokoStationOption[]>([]);

  const [toCode, setToCode] = useState("");
  const [toText, setToText] = useState("");
  const [toOpen, setToOpen] = useState(false);
  const [toSuggestions, setToSuggestions] = useState<LokoStationOption[]>([]);

  const [searchDate, setSearchDate] = useState(() => getTodayIsoDate());
  const [routeBusy, setRouteBusy] = useState(false);
  const [trainsList, setTrainsList] = useState<LokoRouteTrain[]>([]);
  const [yesterdayTrains, setYesterdayTrains] = useState<LokoRouteTrain[]>([]);
  const [showAllTrains, setShowAllTrains] = useState(false);

  // Step 2: Station list (start -> end) + circular ticks + bottom "Show alert at every station"
  const [trainSeeds, setTrainSeeds] = useState<AlertTrainSeed[]>([]);
  const [activeSeedIdx, setActiveSeedIdx] = useState(0);
  const [stopsByTrain, setStopsByTrain] = useState<Record<string, StopChoice[]>>({});
  const [stopsBusy, setStopsBusy] = useState(false);
  const [draftConfigs, setDraftConfigs] = useState<Record<string, AlertTrainConfig>>({});
  const [stepError, setStepError] = useState<string | null>(null);

  const awsHubs = useMemo(() => {
    if (stations.length > 0) return stations.map((s) => ({ code: s.code, name: s.name }));
    return DEFAULT_HUBS;
  }, [stations]);

  // Reset when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setStepError(null);
    setFromOpen(false);
    setToOpen(false);

    if (initialTrains && initialTrains.length > 0) {
      setTrainSeeds(initialTrains);
      setActiveSeedIdx(0);
      const initMap: Record<string, AlertTrainConfig> = {};
      for (const tr of initialTrains) {
        const prev = existingConfigs[tr.trainNumber];
        initMap[tr.trainNumber] = prev
          ? {
              ...prev,
              fromCode: tr.fromCode || prev.fromCode,
              toCode: tr.toCode || prev.toCode,
            }
          : {
              trainNumber: tr.trainNumber,
              trainName: tr.trainName,
              fromCode: tr.fromCode,
              toCode: tr.toCode,
              everyStation: false,
              selectedStationCodes: tr.toCode ? [tr.toCode] : [],
              routeStopCodes: [],
            };
      }
      setDraftConfigs(initMap);
      setStep("pick_stations");
    } else {
      setTrainSeeds([]);
      setDraftConfigs({});
      setFromCode("");
      setFromText("");
      setToCode("");
      setToText("");
      setSearchDate(getTodayIsoDate());
      setTrainsList([]);
      setStep("pick_train");
    }
  }, [isOpen, initialTrains, existingConfigs]);

  // Station autocomplete for Step 1
  useEffect(() => {
    if (!isOpen || step !== "pick_train" || !fromOpen) return;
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
    }, 280);
    return () => window.clearTimeout(timer);
  }, [isOpen, step, fromOpen, fromText, awsHubs]);

  useEffect(() => {
    if (!isOpen || step !== "pick_train" || !toOpen) return;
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
    }, 280);
    return () => window.clearTimeout(timer);
  }, [isOpen, step, toOpen, toText, awsHubs]);

  // Fetch upcoming + currently running trains (including yesterday's overnight trains if Today)
  useEffect(() => {
    if (!isOpen || step !== "pick_train") return;
    if (!fromCode || !toCode || fromCode === toCode) {
      setTrainsList([]);
      setYesterdayTrains([]);
      return;
    }

    let cancelled = false;
    setRouteBusy(true);
    const todayIso = getTodayIsoDate();
    const yestPromise =
      searchDate === todayIso
        ? lokoService.searchRoute(fromCode, toCode, addDaysIso(todayIso, -1)).catch(() => [])
        : Promise.resolve([] as LokoRouteTrain[]);

    Promise.all([lokoService.searchRoute(fromCode, toCode, searchDate), yestPromise])
      .then(([res, yestRes]) => {
        if (!cancelled) {
          setTrainsList(res);
          setYesterdayTrains(yestRes);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setYesterdayTrains([]);
          setTrainsList(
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
        }
      })
      .finally(() => {
        if (!cancelled) setRouteBusy(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, step, fromCode, toCode, searchDate]);

  // Fetch stopping stations between Start and End in Step 2
  const activeSeed = trainSeeds[activeSeedIdx] ?? null;
  const activeStopsKey = activeSeed
    ? `${activeSeed.trainNumber}::${activeSeed.fromCode || ""}::${activeSeed.toCode || ""}`
    : "";

  useEffect(() => {
    if (!isOpen || step !== "pick_stations" || !activeSeed || !activeStopsKey) return;
    const num = activeSeed.trainNumber;
    if (!num) return;

    const cached = stopsByTrain[activeStopsKey];
    if (cached) {
      setDraftConfigs((prev) => {
        const existing = prev[num];
        if (!existing) return prev;
        return {
          ...prev,
          [num]: {
            ...existing,
            routeStopCodes: cached.map((s) => s.code),
          },
        };
      });
      return;
    }

    let cancelled = false;
    setStopsBusy(true);

    async function loadStops() {
      let rawStops: StopChoice[] = [];
      if (/^\d{4,5}$/.test(num)) {
        try {
          const live = await lokoService.getLiveTrainStatus(num);
          rawStops = live.daysSchedule.map((s) => ({
            code: s.station_code.toUpperCase(),
            name: s.station_name || s.station_code,
            arrTime: s.actual_arrival_time || s.sch_arrival_time || "--:--",
            km: Number(s.distance || 0),
          }));
        } catch {
          // Try geo fallback
        }

        if (rawStops.length === 0) {
          try {
            const geo = await lokoService.getTrainRouteGeo(num);
            rawStops = geo.points
              .filter((p) => p.isStop && p.code)
              .map((p) => ({
                code: p.code.toUpperCase(),
                name: p.name || p.code,
                arrTime: p.arrTime || p.depTime || "--:--",
                km: Number(p.km || 0),
              }));
          } catch {
            // Try preloaded fallback
          }
        }
      }

      if (rawStops.length === 0) {
        const pre = trainService.findScheduleByLabel(`${num} ${activeSeed.trainName}`);
        if (pre) {
          rawStops = pre.stops.map((s) => ({
            code: s.stationCode.toUpperCase(),
            name: s.stationName,
            arrTime: s.arrive,
            km: s.distanceKm,
          }));
        }
      }

      const sliced = sliceStopsBetween(rawStops, activeSeed.fromCode, activeSeed.toCode);
      if (!cancelled) {
        setStopsByTrain((prev) => ({ ...prev, [activeStopsKey]: sliced }));
        setDraftConfigs((prev) => {
          const existing = prev[num];
          if (!existing) return prev;
          return {
            ...prev,
            [num]: {
              ...existing,
              routeStopCodes: sliced.map((s) => s.code),
            },
          };
        });
      }
    }

    void loadStops().finally(() => {
      if (!cancelled) setStopsBusy(false);
    });

    return () => {
      cancelled = true;
    };
  }, [isOpen, step, activeSeed, activeStopsKey, stopsByTrain]);

  const { visibleTrains, runningOrUpcomingCount, totalTrainsCount } = useMemo(() => {
    const todayIso = getTodayIsoDate();
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();

    type ClassifiedTrain = {
      key: string;
      tr: LokoRouteTrain;
      depMin: number;
      runState: "RUNNING" | "UPCOMING" | "ARRIVED";
      dayTag?: string;
    };

    const items: ClassifiedTrain[] = [];

    // 1. Yesterday's overnight trains still running right now
    if (searchDate === todayIso) {
      for (const tr of yesterdayTrains) {
        const depMin = hhmmToMin(tr.dep_time);
        const arrMin = hhmmToMin(tr.arr_time);
        const isOvernight = arrMin < depMin;
        if (isOvernight && nowMin <= arrMin + 60) {
          items.push({
            key: `yest-${tr.number}-${tr.dep_time}`,
            tr,
            depMin: depMin - 1440,
            runState: "RUNNING",
            dayTag: "Started Yesterday",
          });
        }
      }
    }

    // 2. Selected date trains: RUNNING (already departed, not arrived yet) + UPCOMING + ARRIVED
    for (const tr of trainsList) {
      const depMin = hhmmToMin(tr.dep_time);
      const arrMin = hhmmToMin(tr.arr_time);
      let runState: "RUNNING" | "UPCOMING" | "ARRIVED" = "UPCOMING";

      if (searchDate < todayIso) {
        runState = "ARRIVED";
      } else if (searchDate === todayIso) {
        if (nowMin >= depMin) {
          const stillEnRoute = arrMin < depMin || nowMin <= arrMin;
          runState = stillEnRoute ? "RUNNING" : "ARRIVED";
        } else {
          runState = "UPCOMING";
        }
      }

      items.push({
        key: `cur-${tr.number}-${tr.dep_time}`,
        tr,
        depMin,
        runState,
      });
    }

    const orderRank = { RUNNING: 0, UPCOMING: 1, ARRIVED: 2 };
    items.sort((a, b) => {
      if (orderRank[a.runState] !== orderRank[b.runState]) {
        return orderRank[a.runState] - orderRank[b.runState];
      }
      return a.depMin - b.depMin;
    });

    const active = items.filter((x) => x.runState !== "ARRIVED");
    const listToShow = showAllTrains || active.length === 0 ? items : active;

    return {
      visibleTrains: listToShow,
      runningOrUpcomingCount: active.length,
      totalTrainsCount: items.length,
    };
  }, [trainsList, yesterdayTrains, searchDate, showAllTrains]);

  function handleSelectTrainInStep1(tr: LokoRouteTrain) {
    const seed: AlertTrainSeed = {
      trainNumber: tr.number,
      trainName: tr.name,
      fromCode,
      toCode,
    };
    const prev = existingConfigs[tr.number];
    setTrainSeeds([seed]);
    setActiveSeedIdx(0);
    setDraftConfigs({
      [tr.number]: prev
        ? { ...prev, fromCode, toCode }
        : {
            trainNumber: tr.number,
            trainName: tr.name,
            fromCode,
            toCode,
            everyStation: false,
            selectedStationCodes: [],
            routeStopCodes: [],
          },
    });
    setStepError(null);
    setStep("pick_stations");
  }

  function toggleStationTick(trainNum: string, code: string) {
    setStepError(null);
    setDraftConfigs((prev) => {
      const cur = prev[trainNum];
      if (!cur) return prev;
      const exists = cur.selectedStationCodes.includes(code);
      const nextCodes = exists
        ? cur.selectedStationCodes.filter((c) => c !== code)
        : [...cur.selectedStationCodes, code];
      return {
        ...prev,
        [trainNum]: {
          ...cur,
          everyStation: false,
          selectedStationCodes: nextCodes,
        },
      };
    });
  }

  function toggleEveryStation(trainNum: string) {
    setStepError(null);
    const seedForTrain = trainSeeds.find((s) => s.trainNumber === trainNum);
    const key = seedForTrain
      ? `${seedForTrain.trainNumber}::${seedForTrain.fromCode || ""}::${seedForTrain.toCode || ""}`
      : trainNum;
    const allCodes = (stopsByTrain[key] ?? []).map((s) => s.code);
    setDraftConfigs((prev) => {
      const cur = prev[trainNum];
      if (!cur) return prev;
      const nextEvery = !cur.everyStation;
      return {
        ...prev,
        [trainNum]: {
          ...cur,
          everyStation: nextEvery,
          selectedStationCodes: nextEvery ? allCodes : cur.selectedStationCodes,
        },
      };
    });
  }

  function handleConfirmAll() {
    const list = trainSeeds
      .map((s): AlertTrainConfig | null => {
        const cfg = draftConfigs[s.trainNumber];
        if (!cfg) return null;
        const key = `${s.trainNumber}::${s.fromCode || ""}::${s.toCode || ""}`;
        const orderedRoute =
          (stopsByTrain[key] ?? []).map((st) => st.code).length > 0
            ? (stopsByTrain[key] ?? []).map((st) => st.code)
            : cfg.routeStopCodes ?? [];
        const orderIndex = new Map(orderedRoute.map((c, idx) => [c, idx]));
        const sortedSelected = [...cfg.selectedStationCodes].sort(
          (a, b) => (orderIndex.get(a) ?? 9999) - (orderIndex.get(b) ?? 9999)
        );
        return {
          ...cfg,
          routeStopCodes: orderedRoute,
          selectedStationCodes: sortedSelected,
        };
      })
      .filter((c): c is AlertTrainConfig => Boolean(c));

    const hasAnySelection = list.some(
      (c) => c.everyStation || c.selectedStationCodes.length > 0
    );
    if (!hasAnySelection) {
      setStepError(
        "Tick at least 1 station stop (or turn ON Show alert at every station below)."
      );
      return;
    }

    const activeConfigs = list.filter(
      (c) => c.everyStation || c.selectedStationCodes.length > 0
    );
    onConfirm(activeConfigs);
    onClose();
  }

  if (!isOpen) return null;

  const todayIso = getTodayIsoDate();
  const tomorrowIso = addDaysIso(todayIso, 1);
  const activeConfig = activeSeed ? draftConfigs[activeSeed.trainNumber] : null;
  const activeStops = activeStopsKey ? stopsByTrain[activeStopsKey] ?? [] : [];

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Set Station Alert"
    >
      <div className="modal-sheet">
        <div className="modal-header">
          <div>
            <h2 className="modal-title">
              {step === "pick_train" ? "ADD STATION ALERT" : "SELECT ALERT STATIONS"}
            </h2>
            <p className="modal-subtitle">
              {step === "pick_train"
                ? "Fill Start & End station to pick an upcoming train"
                : activeSeed
                  ? `${activeSeed.trainNumber} ${activeSeed.trainName} (${
                      activeSeed.fromCode || "SRC"
                    } → ${activeSeed.toCode || "DEST"})`
                  : "Tick stations where Hindi voice alert should play"}
            </p>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            aria-label="Close setup modal"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        {/* STEP 1: START & END STATION + UPCOMING TRAINS */}
        {step === "pick_train" && (
          <>
            <div className="modal-date-bar">
              <span className="wimt-mini-label" style={{ fontWeight: 700 }}>
                DATE
              </span>
              <input
                type="date"
                aria-label="Alert Train Date"
                className="modal-date-input"
                value={searchDate}
                min={todayIso}
                onChange={(e) => {
                  if (e.target.value) setSearchDate(e.target.value);
                }}
              />
              <button
                type="button"
                className={searchDate === todayIso ? "tf-pill active" : "tf-pill"}
                onClick={() => setSearchDate(todayIso)}
              >
                Today
              </button>
              <button
                type="button"
                className={searchDate === tomorrowIso ? "tf-pill active" : "tf-pill"}
                onClick={() => setSearchDate(tomorrowIso)}
              >
                Tomorrow
              </button>
            </div>

            <div className="modal-station-pickers">
              <div className="modal-stn-field">
                <span className="wimt-mini-label">Start Station</span>
                <input
                  type="text"
                  value={fromText}
                  onFocus={() => setFromOpen(true)}
                  onChange={(e) => {
                    setFromText(e.target.value);
                    setFromOpen(true);
                    const val = e.target.value.trim();
                    const dash = val.match(/^([A-Za-z]{2,5})\s*-\s*.+$/);
                    if (dash) setFromCode(dash[1].toUpperCase());
                    else {
                      const exact = awsHubs.find(
                        (h) => h.code.toUpperCase() === val.toUpperCase()
                      );
                      setFromCode(exact ? exact.code : "");
                    }
                  }}
                  placeholder="From (e.g. NDLS)"
                />
                {fromOpen && fromSuggestions.length > 0 && (
                  <div className="station-dropdown">
                    {fromSuggestions.map((st) => (
                      <button
                        key={`af-${st.code}`}
                        type="button"
                        className="station-option"
                        onClick={() => {
                          setFromCode(st.code);
                          setFromText(`${st.code} - ${st.name}`);
                          setFromOpen(false);
                        }}
                      >
                        <strong>{st.code}</strong>
                        <span>{st.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="modal-stn-field">
                <span className="wimt-mini-label">End Station</span>
                <input
                  type="text"
                  value={toText}
                  onFocus={() => setToOpen(true)}
                  onChange={(e) => {
                    setToText(e.target.value);
                    setToOpen(true);
                    const val = e.target.value.trim();
                    const dash = val.match(/^([A-Za-z]{2,5})\s*-\s*.+$/);
                    if (dash) setToCode(dash[1].toUpperCase());
                    else {
                      const exact = awsHubs.find(
                        (h) => h.code.toUpperCase() === val.toUpperCase()
                      );
                      setToCode(exact ? exact.code : "");
                    }
                  }}
                  placeholder="To (e.g. PNBE)"
                />
                {toOpen && toSuggestions.length > 0 && (
                  <div className="station-dropdown">
                    {toSuggestions
                      .filter((st) => st.code !== fromCode)
                      .map((st) => (
                        <button
                          key={`at-${st.code}`}
                          type="button"
                          className="station-option"
                          onClick={() => {
                            setToCode(st.code);
                            setToText(`${st.code} - ${st.name}`);
                            setToOpen(false);
                          }}
                        >
                          <strong>{st.code}</strong>
                          <span>{st.name}</span>
                        </button>
                      ))}
                  </div>
                )}
              </div>
            </div>

            {fromCode && toCode && fromCode !== toCode && totalTrainsCount > 0 && (
              <div className="modal-toggle-row">
                <div className="time-filter-pills">
                  <button
                    type="button"
                    className={!showAllTrains ? "tf-pill active" : "tf-pill"}
                    onClick={() => setShowAllTrains(false)}
                  >
                    RUNNING &amp; UPCOMING ({runningOrUpcomingCount})
                  </button>
                  <button
                    type="button"
                    className={showAllTrains ? "tf-pill active" : "tf-pill"}
                    onClick={() => setShowAllTrains(true)}
                  >
                    ALL ({totalTrainsCount})
                  </button>
                </div>
              </div>
            )}

            <div className="modal-body-scroll">
              {!fromCode || !toCode || fromCode === toCode ? (
                <div className="modal-empty-prompt">
                  Enter Start &amp; End station above to view running &amp; upcoming trains for{" "}
                  {formatShortDate(searchDate)}.
                </div>
              ) : routeBusy ? (
                <div className="modal-empty-prompt">
                  Loading running &amp; upcoming trains ({fromCode} → {toCode})...
                </div>
              ) : visibleTrains.length === 0 ? (
                <div className="modal-empty-prompt">
                  No trains found for {fromCode} → {toCode} on {formatShortDate(searchDate)}.
                </div>
              ) : (
                visibleTrains.slice(0, 25).map(({ key, tr, runState, dayTag }) => (
                  <div key={key} className="result-card">
                    <div className="result-main">
                      <div className="result-train-title">
                        <span className="train-num-badge">{tr.number}</span>
                        <strong>{tr.name}</strong>
                        <span
                          className={
                            runState === "RUNNING"
                              ? "running-now-badge"
                              : runState === "UPCOMING"
                                ? "upcoming-badge"
                                : "past-badge"
                          }
                        >
                          {runState === "RUNNING" ? "● RUNNING NOW" : runState}
                        </span>
                        {dayTag && <span className="transfer-chip">{dayTag}</span>}
                      </div>
                      <div className="result-timing">
                        <span>
                          {formatTime12h(tr.dep_time)} ({fromCode}) →{" "}
                          {formatTime12h(tr.arr_time)} ({toCode})
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="send-btn-t1"
                      onClick={() => handleSelectTrainInStep1(tr)}
                    >
                      Select →
                    </button>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {/* STEP 2: CIRCULAR STATION TICKS (START -> END) + BOTTOM "SHOW ALERT AT EVERY STATION" */}
        {step === "pick_stations" && activeSeed && activeConfig && (
          <>
            {trainSeeds.length > 1 && (
              <div className="modal-slot-tabs" style={{ paddingBottom: 8 }}>
                {trainSeeds.map((s, idx) => (
                  <button
                    key={s.trainNumber}
                    type="button"
                    className={activeSeedIdx === idx ? "slot-tab active" : "slot-tab"}
                    onClick={() => setActiveSeedIdx(idx)}
                  >
                    {idx + 1}. {s.trainNumber} ({s.fromCode || "SRC"}→{s.toCode || "DEST"})
                  </button>
                ))}
              </div>
            )}

            <div className="modal-body-scroll" style={{ padding: 14, gap: 10 }}>
              <div className="station-picker-subhead">
                <span>
                  Stops ({activeStops.length}) • Ticked:{" "}
                  {activeConfig.everyStation
                    ? "ALL STATIONS"
                    : activeConfig.selectedStationCodes.length}
                </span>
                <div style={{ display: "flex", gap: 6 }}>
                  {!initialTrains && (
                    <button
                      type="button"
                      className="tf-pill"
                      onClick={() => setStep("pick_train")}
                    >
                      ← Change Train
                    </button>
                  )}
                  <button
                    type="button"
                    className="tf-pill"
                    onClick={() =>
                      setDraftConfigs((prev) => ({
                        ...prev,
                        [activeSeed.trainNumber]: {
                          ...activeConfig,
                          everyStation: false,
                          selectedStationCodes: [],
                        },
                      }))
                    }
                  >
                    Clear
                  </button>
                </div>
              </div>

              {stopsBusy ? (
                <div className="modal-empty-prompt">
                  Loading all station stops for {activeSeed.trainNumber}...
                </div>
              ) : activeStops.length === 0 ? (
                <div className="modal-empty-prompt">
                  No intermediate stops found. Use <strong>Show alert at every station</strong>{" "}
                  below or add station code manually in settings.
                </div>
              ) : (
                <div className="station-tick-grid">
                  {activeStops.map((st) => {
                    const checked =
                      activeConfig.everyStation ||
                      activeConfig.selectedStationCodes.includes(st.code);
                    return (
                      <button
                        key={st.code}
                        type="button"
                        className={`station-tick-item ${checked ? "checked" : ""}`}
                        onClick={() => toggleStationTick(activeSeed.trainNumber, st.code)}
                      >
                        <span className={`station-circle-badge ${checked ? "active" : ""}`}>
                          {st.code}
                        </span>
                        <div className="station-tick-info">
                          <strong>{st.name}</strong>
                          <span>
                            {formatTime12h(st.arrTime)}
                            {st.km > 0 ? ` • ${Math.round(st.km)} km` : ""}
                          </span>
                        </div>
                        <span className={`station-check-mark ${checked ? "on" : ""}`}>
                          {checked ? "✓" : ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {stepError && <p className="inline-error">{stepError}</p>}
            </div>

            {/* Bottom Footer: Show alert at every station (AT THE VERY BOTTOM) + Confirm */}
            <div className="station-setup-footer">
              <label className="every-station-bottom-row">
                <span>Show alert at every station</span>
                <input
                  type="checkbox"
                  checked={activeConfig.everyStation}
                  onChange={() => toggleEveryStation(activeSeed.trainNumber)}
                />
              </label>

              <button
                type="button"
                className="wimt-find-btn"
                onClick={handleConfirmAll}
              >
                ✓ Confirm &amp; Set Alert
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
