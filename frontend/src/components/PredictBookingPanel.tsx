import { useEffect, useMemo, useState } from "react";
import { lokoService } from "../services/lokoService";
import { addMinutesToClock } from "../services/trainService";
import type { LokoDelayHistory, PickedTrainLeg, Station } from "../types";
import { TrainPickerModal, formatTime12h, hhmmToMin } from "./TrainPickerModal";

interface Props {
  stations: Station[];
  seedPair?: { leg1: PickedTrainLeg; leg2: PickedTrainLeg | null; signal: number } | null;
  onUsePairInBoard: (leg1: PickedTrainLeg, leg2: PickedTrainLeg) => void;
}

export function PredictBookingPanel({ stations, seedPair = null, onUsePairInBoard }: Props) {
  const [predTrain1, setPredTrain1] = useState<PickedTrainLeg | null>(() => seedPair?.leg1 ?? null);
  const [predTrain2, setPredTrain2] = useState<PickedTrainLeg | null>(() => seedPair?.leg2 ?? null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSlot, setPickerSlot] = useState<"train1" | "train2">("train1");

  useEffect(() => {
    if (!seedPair) return;
    setPredTrain1(seedPair.leg1);
    setPredTrain2(seedPair.leg2);
  }, [seedPair]);

  const [t1History, setT1History] = useState<LokoDelayHistory | null>(null);
  const [t2History, setT2History] = useState<LokoDelayHistory | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // Determine transfer junction (where Train 1 arrives & Train 2 departs)
  const transferCode = predTrain1?.toCode || predTrain2?.fromCode || "CNB";
  const transferStationObj = stations.find((s) => s.code === transferCode);
  const walkBufferMin = transferStationObj
    ? Math.ceil(transferStationObj.maxWalkMeters / 1.15 / 60 + 7)
    : 15;

  const t1ArriveMin =
    predTrain1 && /^\d{2}:\d{2}$/.test(predTrain1.arriveTime)
      ? hhmmToMin(predTrain1.arriveTime)
      : null;

  // Validate Train 2 departs strictly AFTER Train 1 arrives
  const timeCheck = useMemo(() => {
    if (!predTrain1 || !predTrain2) {
      return { valid: false, scheduledGapMin: 0, message: "" };
    }
    if (predTrain1.trainNumber === predTrain2.trainNumber) {
      return {
        valid: false,
        scheduledGapMin: 0,
        message: "Train 1 and Train 2 cannot be the same train.",
      };
    }
    const arr1 = hhmmToMin(predTrain1.arriveTime);
    const dep2 = hhmmToMin(predTrain2.departTime);
    const gap = dep2 > arr1 ? dep2 - arr1 : dep2 + 1440 - arr1;
    if (dep2 <= arr1 && gap > 480) {
      return {
        valid: false,
        scheduledGapMin: dep2 - arr1,
        message: `Train 1 arrives at ${predTrain1.arriveTime}, so Train 2 must depart after ${predTrain1.arriveTime}.`,
      };
    }
    return {
      valid: true,
      scheduledGapMin: gap,
      message: `Scheduled transfer gap at ${transferCode}: ${gap} min (Buffer needed: ${walkBufferMin} min)`,
    };
  }, [predTrain1, predTrain2, transferCode, walkBufferMin]);

  // Auto-resolve missing --:-- times if train was picked via Train Name/Number search
  useEffect(() => {
    if (!predTrain1 || predTrain1.arriveTime !== "--:--") return;
    let cancelled = false;
    lokoService
      .getLiveTrainStatus(predTrain1.trainNumber)
      .then((live) => {
        if (cancelled || live.daysSchedule.length === 0) return;
        const first = live.daysSchedule[0];
        const target =
          live.daysSchedule.find((s) => s.station_code === predTrain1.transferStationCode) ??
          live.daysSchedule[live.daysSchedule.length - 1];
        setPredTrain1((prev) =>
          prev && prev.trainNumber === predTrain1.trainNumber
            ? {
                ...prev,
                fromCode: first.station_code,
                toCode: target.station_code,
                transferStationCode: target.station_code,
                departTime: first.sch_departure_time || first.actual_departure_time || "00:00",
                arriveTime: target.sch_arrival_time || target.actual_arrival_time || "00:00",
              }
            : prev
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [predTrain1]);

  useEffect(() => {
    if (!predTrain2 || predTrain2.departTime !== "--:--") return;
    let cancelled = false;
    lokoService
      .getLiveTrainStatus(predTrain2.trainNumber)
      .then((live) => {
        if (cancelled || live.daysSchedule.length === 0) return;
        const start =
          live.daysSchedule.find((s) => s.station_code === transferCode) ?? live.daysSchedule[0];
        const last = live.daysSchedule[live.daysSchedule.length - 1];
        setPredTrain2((prev) =>
          prev && prev.trainNumber === predTrain2.trainNumber
            ? {
                ...prev,
                fromCode: start.station_code,
                toCode: last.station_code,
                departTime: start.sch_departure_time || start.actual_departure_time || "00:00",
                arriveTime: last.sch_arrival_time || last.actual_arrival_time || "00:00",
              }
            : prev
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [predTrain2, transferCode]);

  // Fetch 1-year + previous dates delay history ONLY for the 2 requested trains
  useEffect(() => {
    if (!predTrain1 || !predTrain2 || !timeCheck.valid) {
      setT1History(null);
      setT2History(null);
      return;
    }

    let cancelled = false;
    setHistoryBusy(true);
    setHistoryError(null);

    Promise.all([
      lokoService.getTrainDelayHistory(predTrain1.trainNumber),
      lokoService.getTrainDelayHistory(predTrain2.trainNumber).catch(() => null),
    ])
      .then(([h1, h2]) => {
        if (cancelled) return;
        setT1History(h1);
        setT2History(h2);
      })
      .catch((err) => {
        if (!cancelled) {
          setHistoryError(
            err instanceof Error ? err.message : "Failed to load 1-year delay history"
          );
        }
      })
      .finally(() => {
        if (!cancelled) setHistoryBusy(false);
      });

    return () => {
      cancelled = true;
    };
  }, [predTrain1, predTrain2, timeCheck.valid]);

  const t1StationStats = useMemo(() => {
    if (!t1History) return null;
    return (
      t1History.stationSummary.find((s) => s.station_code === transferCode) ??
      t1History.stationSummary.find((s) => s.station_code === predTrain1?.fromCode) ??
      t1History.stationSummary[0] ??
      null
    );
  }, [t1History, transferCode, predTrain1?.fromCode]);

  // Exact per-date comparison: T1 Actual Arr vs T2 Actual Dep -> Diff & Catch Margin
  const previousDateRows = useMemo(() => {
    if (!t1History || !predTrain1 || !predTrain2 || !timeCheck.valid) return [];

    const t2ByDate = new Map<string, number>();
    if (t2History) {
      for (const d of t2History.historyByDate) {
        const val =
          d.delays?.[transferCode] ??
          d.delays?.[predTrain2.fromCode] ??
          Object.values(d.delays ?? {})[0];
        if (typeof val === "number") t2ByDate.set(d.date, val);
      }
    }

    const rows: Array<{
      date: string;
      t1ActualArr: string;
      t1DelayMin: number;
      t2ActualDep: string;
      t2DelayMin: number;
      diffMin: number;
      catchMarginMin: number;
      missed: boolean;
    }> = [];

    for (const day of t1History.historyByDate.slice(0, 14)) {
      const t1Delay =
        day.delays?.[transferCode] ??
        day.delays?.[predTrain1.fromCode] ??
        Object.values(day.delays ?? {})[0];
      if (typeof t1Delay !== "number") continue;

      const t2Delay = t2ByDate.get(day.date) ?? 0;
      const t1ActualArr = addMinutesToClock(predTrain1.arriveTime, t1Delay);
      const t2ActualDep = addMinutesToClock(predTrain2.departTime, t2Delay);

      // Exact difference between when T1 arrived and when T2 departed
      const diffMin = timeCheck.scheduledGapMin + t2Delay - t1Delay;
      const catchMarginMin = diffMin - walkBufferMin;

      rows.push({
        date: day.date,
        t1ActualArr,
        t1DelayMin: t1Delay,
        t2ActualDep,
        t2DelayMin: t2Delay,
        diffMin,
        catchMarginMin,
        missed: catchMarginMin < 0,
      });
    }

    return rows;
  }, [t1History, t2History, predTrain1, predTrain2, timeCheck, transferCode, walkBufferMin]);

  const missedCount = previousDateRows.filter((r) => r.missed).length;
  const successRate =
    previousDateRows.length > 0
      ? Math.round(((previousDateRows.length - missedCount) / previousDateRows.length) * 100)
      : null;

  function openPicker(slot: "train1" | "train2") {
    setPickerSlot(slot);
    setPickerOpen(true);
  }

  return (
    <section className="board-panel predict-panel" aria-label="Predict Booking 1-Year Fog Analyzer">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Predictions</h2>
        </div>
      </div>

      {/* TRAIN 1 PICKER BOX */}
      <div className="mockup-table-card">
        <div className="mockup-table-grid mockup-table-head mono">
          <div className="th-with-edit">
            <span>TRAIN 1</span>
            {predTrain1 && (
              <button
                type="button"
                className="slot-edit-btn"
                onClick={() => openPicker("train1")}
              >
                ✎ Edit
              </button>
            )}
          </div>
          <span>ARRIVE</span>
          <span>DEP (SRC)</span>
          <span>ROUTE</span>
        </div>

        {!predTrain1 ? (
          <div className="mockup-table-empty">
            <button
              type="button"
              className="slot-pick-btn"
              onClick={() => openPicker("train1")}
            >
              + Select Train 1 (First Leg)
            </button>
          </div>
        ) : (
          <div className="mockup-table-grid mockup-table-row">
            <div className="cell-train">
              <strong className="mono">{predTrain1.trainNumber}</strong>
              <span className="cell-train-name">{predTrain1.trainName}</span>
            </div>
            <span className="mono cell-time">{formatTime12h(predTrain1.arriveTime)}</span>
            <span className="mono cell-time">{formatTime12h(predTrain1.departTime)}</span>
            <span className="mono cell-delay" style={{ color: "#1e3a8a" }}>
              {predTrain1.fromCode}→{predTrain1.toCode}
            </span>
          </div>
        )}
      </div>

      {/* TRAIN 2 PICKER BOX (strictly filtered to depart AFTER Train 1 arrives) */}
      <div className="mockup-table-card">
        <div className="mockup-table-grid mockup-table-head mono">
          <div className="th-with-edit">
            <span>TRAIN 2</span>
            {predTrain2 && (
              <button
                type="button"
                className="slot-edit-btn"
                onClick={() => openPicker("train2")}
              >
                ✎ Edit
              </button>
            )}
          </div>
          <span>READY (DEP)</span>
          <span>DEST ARR</span>
          <span>ROUTE</span>
        </div>

        {!predTrain2 ? (
          <div className="mockup-table-empty">
            <button
              type="button"
              className="slot-pick-btn"
              disabled={!predTrain1}
              onClick={() => openPicker("train2")}
            >
              {predTrain1
                ? `+ Select Train 2 (After ${formatTime12h(predTrain1.arriveTime)} from ${
                    predTrain1.toCode
                  })`
                : "Select Train 1 first"}
            </button>
          </div>
        ) : (
          <div className="mockup-table-grid mockup-table-row">
            <div className="cell-train">
              <strong className="mono">{predTrain2.trainNumber}</strong>
              <span className="cell-train-name">{predTrain2.trainName}</span>
            </div>
            <span className="mono cell-time">{formatTime12h(predTrain2.departTime)}</span>
            <span className="mono cell-time">{formatTime12h(predTrain2.arriveTime)}</span>
            <span className="mono cell-delay" style={{ color: "#1e3a8a" }}>
              {predTrain2.fromCode}→{predTrain2.toCode}
            </span>
          </div>
        )}
      </div>

      {predTrain1 && predTrain2 && !timeCheck.valid && (
        <div className="path-verdict-card missed">
          <strong>{timeCheck.message}</strong>
        </div>
      )}

      {historyBusy && (
        <p className="muted-note mono">
          Loading 1-year &amp; previous-date history for {predTrain1?.trainNumber} +{" "}
          {predTrain2?.trainNumber}...
        </p>
      )}
      {historyError && <div className="alert-strip alert-error">{historyError}</div>}

      {t1StationStats && timeCheck.valid && (
        <div className="predict-stats-grid">
          <div className="p-stat-card">
            <span className="card-label">1-YR AVG T1 DELAY ({transferCode})</span>
            <strong
              className={`mono ${
                Math.round(t1StationStats.avg_delay_min) > 0
                  ? "text-amber glow-stat-bad"
                  : "text-green glow-stat-good"
              }`}
            >
              +{Math.round(t1StationStats.avg_delay_min)} min
            </strong>
            <span className="table-sub">
              On-time: {t1StationStats.right_time_runs} • Late:{" "}
              {t1StationStats.slight_delay_runs + t1StationStats.significant_delay_runs}
            </span>
          </div>

          <div className="p-stat-card">
            <span className="card-label">RECENT CATCH RATE</span>
            <strong
              className={`mono ${
                successRate !== null && successRate < 70
                  ? "text-red glow-stat-bad"
                  : "text-green glow-stat-good"
              }`}
            >
              {successRate !== null ? `${successRate}%` : "—"}
            </strong>
            <span className="table-sub">
              {previousDateRows.length > 0
                ? `${previousDateRows.length - missedCount}/${previousDateRows.length} past days caught T2`
                : "No daily history rows"}
            </span>
          </div>
        </div>
      )}

      {previousDateRows.length > 0 && timeCheck.valid && (
        <div className="table-wrap">
          <table className="board-table">
            <thead>
              <tr>
                <th>DATE</th>
                <th>T1 ARR ({transferCode})</th>
                <th>T2 READY ({transferCode})</th>
                <th>DIFF</th>
                <th>MARGIN TO CATCH</th>
              </tr>
            </thead>
            <tbody>
              {previousDateRows.map((row) => (
                <tr key={row.date}>
                  <td className="mono pred-date-cell">{row.date}</td>
                  <td className="mono">
                    <div className="pred-time-good">{formatTime12h(row.t1ActualArr)}</div>
                    <span className={row.t1DelayMin > 0 ? "pred-delay-bad" : "pred-delay-ok"}>
                      {row.t1DelayMin > 0 ? `+${row.t1DelayMin}m late` : "On time"}
                    </span>
                  </td>
                  <td className="mono">
                    <div className="pred-time-good">{formatTime12h(row.t2ActualDep)}</div>
                    <span className={row.t2DelayMin > 0 ? "pred-delay-bad" : "pred-delay-ok"}>
                      {row.t2DelayMin > 0 ? `+${row.t2DelayMin}m late` : "On time"}
                    </span>
                  </td>
                  <td className="mono pred-diff-cell">
                    {row.diffMin >= 0 ? `+${row.diffMin}m` : `${row.diffMin}m`}
                  </td>
                  <td className="mono">
                    <span className={row.missed ? "pred-margin-bad" : "pred-margin-good"}>
                      {row.missed
                        ? `MISSED (${row.catchMarginMin}m)`
                        : `+${row.catchMarginMin}m left`}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {predTrain1 && predTrain2 && timeCheck.valid && (
        <button
          type="button"
          className="wimt-find-btn"
          onClick={() => onUsePairInBoard(predTrain1, predTrain2)}
        >
          Load This Pair Into MY TRAIN Board →
        </button>
      )}

      <TrainPickerModal
        isOpen={pickerOpen}
        stations={stations}
        busy={false}
        targetSlot={pickerSlot}
        allowSlotSwitch={false}
        allowConnectingMode={false}
        initialFromCode={pickerSlot === "train2" ? predTrain1?.toCode || "" : ""}
        minDepartureAfterMin={pickerSlot === "train2" ? t1ArriveMin : null}
        minDepartureLabel={pickerSlot === "train2" ? predTrain1?.arriveTime : undefined}
        enableTimeOfDayFilter={false}
        onClose={() => setPickerOpen(false)}
        onPickLeg={(slot, leg) => {
          if (slot === "train1") {
            setPredTrain1(leg);
            // Reset Train 2 if Train 1 arrival moved later than existing Train 2 departure
            if (predTrain2 && hhmmToMin(predTrain2.departTime) <= hhmmToMin(leg.arriveTime)) {
              setPredTrain2(null);
            }
          } else {
            setPredTrain2(leg);
          }
        }}
      />
    </section>
  );
}
