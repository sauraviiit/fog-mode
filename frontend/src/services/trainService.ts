import { PRELOADED_TRAINS } from "../data/trainCatalog";
import type {
  ConnectingTrainOption,
  DirectTrainOption,
  LiveTrainTrackingView,
  TrainSchedule,
  TrainStop,
} from "../types";

/**
 * Convert HH:mm + dayOffset into minutes from journey day-0 midnight.
 */
function toMinutes(hhmm: string, dayOffset = 0): number {
  const [h, m] = hhmm.split(":").map(Number);
  return dayOffset * 1440 + (h || 0) * 60 + (m || 0);
}

/**
 * Add delta minutes to an HH:mm clock string.
 */
export function addMinutesToClock(hhmm: string, addMin: number): string {
  const base = toMinutes(hhmm, 0);
  const total = ((base + Math.round(addMin)) % 1440 + 1440) % 1440;
  const hh = String(Math.floor(total / 60)).padStart(2, "0");
  const mm = String(total % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * Format duration minutes nicely (e.g., "4h 45m").
 */
export function formatDuration(mins: number): string {
  const safe = Math.max(0, Math.round(mins));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${m}m`;
}

/**
 * Search direct trains and 2-leg connecting journeys between From -> To.
 * Abstracted here so a live IRCTC / NTES API proxy can plug in later without changing UI.
 */
export const trainService = {
  searchDirectTrains(fromCode: string, toCode: string): DirectTrainOption[] {
    if (!fromCode || !toCode || fromCode === toCode) return [];

    const results: DirectTrainOption[] = [];
    for (const train of PRELOADED_TRAINS) {
      const fromIdx = train.stops.findIndex((s) => s.stationCode === fromCode);
      const toIdx = train.stops.findIndex((s) => s.stationCode === toCode);
      if (fromIdx !== -1 && toIdx !== -1 && toIdx > fromIdx) {
        const fromStop = train.stops[fromIdx];
        const toStop = train.stops[toIdx];
        const durationMin = toMinutes(toStop.arrive, toStop.dayOffset) - toMinutes(fromStop.depart, fromStop.dayOffset);
        results.push({
          kind: "DIRECT",
          id: `DIRECT-${train.trainNumber}-${fromCode}-${toCode}`,
          fromStation: fromStop,
          toStation: toStop,
          train,
          durationMin: Math.max(15, durationMin),
        });
      }
    }

    return results.sort((a, b) => a.durationMin - b.durationMin);
  },

  searchConnectingTrains(
    fromCode: string,
    toCode: string,
    allowedTransferCodes: string[]
  ): ConnectingTrainOption[] {
    if (!fromCode || !toCode || fromCode === toCode) return [];

    const transferSet = new Set(allowedTransferCodes);
    const results: ConnectingTrainOption[] = [];
    const seenPairs = new Set<string>();

    for (const t1 of PRELOADED_TRAINS) {
      const fromIdx = t1.stops.findIndex((s) => s.stationCode === fromCode);
      if (fromIdx === -1) continue;

      for (let i = fromIdx + 1; i < t1.stops.length; i++) {
        const midStop1 = t1.stops[i];
        if (midStop1.stationCode === toCode) continue;
        if (!transferSet.has(midStop1.stationCode)) continue;

        for (const t2 of PRELOADED_TRAINS) {
          if (t1.trainNumber === t2.trainNumber) continue;
          const midIdx2 = t2.stops.findIndex((s) => s.stationCode === midStop1.stationCode);
          const toIdx2 = t2.stops.findIndex((s) => s.stationCode === toCode);
          if (midIdx2 === -1 || toIdx2 === -1 || toIdx2 <= midIdx2) continue;

          const midStop2 = t2.stops[midIdx2];
          const toStop2 = t2.stops[toIdx2];

          const arriveMidMin = toMinutes(midStop1.arrive, midStop1.dayOffset);
          let departMidMin = toMinutes(midStop2.depart, midStop2.dayOffset);
          // Handle next-day connecting departures cleanly
          if (departMidMin < arriveMidMin) {
            departMidMin += 1440;
          }
          const gapMin = departMidMin - arriveMidMin;
          if (gapMin < 15 || gapMin > 360) continue;

          const key = `${t1.trainNumber}-${midStop1.stationCode}-${t2.trainNumber}`;
          if (seenPairs.has(key)) continue;
          seenPairs.add(key);

          const startMin = toMinutes(t1.stops[fromIdx].depart, t1.stops[fromIdx].dayOffset);
          let endMin = toMinutes(toStop2.arrive, toStop2.dayOffset);
          while (endMin < startMin + gapMin) {
            endMin += 1440;
          }

          results.push({
            kind: "CONNECTING",
            id: `CONN-${key}`,
            fromCode,
            toCode,
            transferCode: midStop1.stationCode,
            transferName: midStop1.stationName,
            firstLeg: {
              train: t1,
              fromStop: t1.stops[fromIdx],
              transferStop: midStop1,
            },
            secondLeg: {
              train: t2,
              transferStop: midStop2,
              toStop: toStop2,
            },
            scheduledGapMin: gapMin,
            totalDurationMin: endMin - startMin,
          });
        }
      }
    }

    return results.sort((a, b) => a.totalDurationMin - b.totalDurationMin).slice(0, 8);
  },

  findScheduleByLabel(trainLabel: string): TrainSchedule | undefined {
    const num = trainLabel.trim().split(/\s+/)[0];
    return PRELOADED_TRAINS.find((t) => t.trainNumber === num);
  },

  getStopsForLabel(trainLabel: string, fallbackDestCode: string): {
    originStop: TrainStop | null;
    destStop: TrainStop | null;
    schedule: TrainSchedule | undefined;
  } {
    const schedule = this.findScheduleByLabel(trainLabel);
    if (!schedule) {
      return { originStop: null, destStop: null, schedule: undefined };
    }
    const originStop = schedule.stops[0] ?? null;
    const destStop =
      schedule.stops.find((s) => s.stationCode === fallbackDestCode) ??
      schedule.stops[schedule.stops.length - 1] ??
      null;
    return { originStop, destStop, schedule };
  },

  computeTrackingView({
    trainLabel,
    destinationCode,
    liveDelayMin,
    remainingDistanceKm,
    effectiveSpeedKmh,
    mode,
  }: {
    trainLabel: string;
    destinationCode: string;
    liveDelayMin?: number;
    remainingDistanceKm?: number | null;
    effectiveSpeedKmh?: number | null;
    mode: "LIVE" | "GPS_REPLAY";
  }): LiveTrainTrackingView {
    const { originStop, destStop, schedule } = this.getStopsForLabel(trainLabel, destinationCode);
    const sim = schedule?.simulatedProgress;
    const delayMin =
      liveDelayMin !== undefined && liveDelayMin > 0
        ? Math.round(liveDelayMin)
        : sim?.delayMin ?? 0;

    const scheduledDestArr = destStop?.arrive ?? "--:--";
    const etaDest = scheduledDestArr !== "--:--" ? addMinutesToClock(scheduledDestArr, delayMin) : "--:--";

    let timeToDestMin = 0;
    if (remainingDistanceKm !== null && remainingDistanceKm !== undefined && effectiveSpeedKmh) {
      timeToDestMin = Math.round((remainingDistanceKm / effectiveSpeedKmh) * 60);
    } else if (originStop && destStop) {
      const baseDur =
        toMinutes(destStop.arrive, destStop.dayOffset) -
        toMinutes(originStop.depart, originStop.dayOffset);
      timeToDestMin = Math.max(25, Math.round(baseDur * 0.45) + delayMin);
    }

    const hasDeparted = sim?.hasDeparted ?? delayMin > 0;

    return {
      hasDeparted,
      currentStationLabel: sim
        ? `${sim.currentStationName} (${sim.currentStationCode})`
        : originStop
          ? `${originStop.stationName} (${originStop.stationCode})`
          : "En-route",
      nextStationLabel: sim
        ? `${sim.nextStationName} (${sim.nextStationCode})`
        : destStop
          ? `${destStop.stationName} (${destStop.stationCode})`
          : destinationCode,
      nextArrivalTime:
        sim?.nextArrivalTime
          ? addMinutesToClock(sim.nextArrivalTime, Math.max(0, delayMin - (sim.delayMin ?? 0)))
          : etaDest,
      destinationArrivalTime: etaDest,
      timeToDestinationText: timeToDestMin > 0 ? formatDuration(timeToDestMin) : "--",
      delayMin,
      badge: mode === "GPS_REPLAY" ? "SIMULATED" : sim ? "SIMULATED" : "PRELOADED",
    };
  },
};
