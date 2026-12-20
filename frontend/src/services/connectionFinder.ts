import { getTodayIsoDate, lokoService } from "./lokoService";
import { trainService } from "./trainService";
import type { LokoRouteTrain, PickedTrainLeg } from "../types";

export interface SuggestedConnection {
  id: string;
  fromCode: string;
  toCode: string;
  transferCode: string;
  transferName: string;
  leg1: PickedTrainLeg;
  leg2: PickedTrainLeg;
  scheduledGapMin: number;
  totalDurationMin: number;
  scorePenalty: number;
  hasDeparted: boolean;
  badgeText: string;
  badgeTone: "best" | "safe" | "tight" | "wait";
}

function hhmmToMin(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function addDaysIso(dateIso: string, days: number): string {
  const m = dateIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateIso;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function dateTimeToEpochMin(dateIso: string, hhmm: string): number {
  const dm = dateIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const tm = hhmm.match(/^(\d{2}):(\d{2})$/);
  if (!dm || !tm) return 0;
  return Math.floor(
    Date.UTC(
      Number(dm[1]),
      Number(dm[2]) - 1,
      Number(dm[3]),
      Number(tm[1]),
      Number(tm[2])
    ) / 60_000
  );
}

function parseDurationMin(durationStr: string | undefined, depMin: number, arrMin: number): number {
  if (durationStr) {
    const hMatch = durationStr.match(/(\d+)\s*h/i);
    const mMatch = durationStr.match(/(\d+)\s*m/i);
    if (hMatch || mMatch) {
      const total = Number(hMatch?.[1] || 0) * 60 + Number(mMatch?.[1] || 0);
      if (total > 0) return total;
    }
  }
  let diff = arrMin - depMin;
  if (diff <= 0) diff += 1440;
  return diff;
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

/**
 * Multi-criteria time-dependent connection finder (RAPTOR-style 2-leg hub expansion).
 * Scores candidate combinations by total travel time, winter-fog transfer safety buffer,
 * and whether the first leg is still upcoming on the selected date.
 */
export async function findBestConnectingTrains(
  fromCode: string,
  toCode: string,
  travelDate: string,
  hubs: Array<{ code: string; name: string }>
): Promise<SuggestedConnection[]> {
  const from = fromCode.trim().toUpperCase();
  const to = toCode.trim().toUpperCase();
  if (!from || !to || from === to) return [];

  const candidateHubs = hubs
    .filter((h) => h.code !== from && h.code !== to)
    .slice(0, 5);

  const todayIso = getTodayIsoDate();
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const nextDateIso = addDaysIso(travelDate, 1);

  const results: SuggestedConnection[] = [];
  const seenIds = new Set<string>();

  for (const hub of candidateHubs) {
    try {
      const [leg1List, leg2SameDay] = await Promise.all([
        lokoService.searchRoute(from, hub.code, travelDate),
        lokoService.searchRoute(hub.code, to, travelDate),
      ]);

      // Fetch next-day leg2 only if any leg1 arrives late evening (>= 17:00)
      const needsNextDay = leg1List.slice(0, 8).some((t1) => {
        const arrM = hhmmToMin(t1.arr_time);
        return arrM >= 17 * 60 || computeArriveDate(t1, travelDate) > travelDate;
      });
      const leg2NextDay = needsNextDay
        ? await lokoService.searchRoute(hub.code, to, nextDateIso).catch(() => [])
        : [];

      const leg2Candidates: Array<{ tr: LokoRouteTrain; depDate: string }> = [
        ...leg2SameDay.slice(0, 10).map((tr) => ({ tr, depDate: travelDate })),
        ...leg2NextDay.slice(0, 8).map((tr) => ({ tr, depDate: nextDateIso })),
      ];

      for (const t1 of leg1List.slice(0, 8)) {
        const dep1Min = hhmmToMin(t1.dep_time);
        const arr1Min = hhmmToMin(t1.arr_time);
        const dur1 = parseDurationMin(t1.duration, dep1Min, arr1Min);
        const t1DepEpoch = dateTimeToEpochMin(travelDate, t1.dep_time);
        const t1ArrDate = computeArriveDate(t1, travelDate);
        const t1ArrEpoch = t1DepEpoch + dur1;

        for (const { tr: t2, depDate: t2DepDate } of leg2Candidates) {
          if (t1.number === t2.number) continue;

          const dep2Min = hhmmToMin(t2.dep_time);
          const arr2Min = hhmmToMin(t2.arr_time);
          const dur2 = parseDurationMin(t2.duration, dep2Min, arr2Min);
          const t2DepEpoch = dateTimeToEpochMin(t2DepDate, t2.dep_time);
          const t2ArrDate = computeArriveDate(t2, t2DepDate);
          const t2ArrEpoch = t2DepEpoch + dur2;

          const gapMin = t2DepEpoch - t1ArrEpoch;
          // Require realistic 25 min to 7h layover for winter rail connections
          if (gapMin < 25 || gapMin > 420) continue;

          const id = `${t1.number}-${hub.code}-${t2.number}-${t2DepDate}`;
          if (seenIds.has(id)) continue;
          seenIds.add(id);

          const totalDurationMin = Math.max(dur1 + dur2 + gapMin, t2ArrEpoch - t1DepEpoch);
          const hasDeparted =
            travelDate < todayIso
              ? true
              : travelDate > todayIso
                ? false
                : nowMin > dep1Min;

          // Scoring: total travel time + winter fog transfer buffer risk + departed penalty
          let fogPenalty = 0;
          let badgeTone: SuggestedConnection["badgeTone"] = "safe";
          let badgeText = `SAFE GAP (${gapMin}m)`;

          if (gapMin < 45) {
            fogPenalty = 150;
            badgeTone = "tight";
            badgeText = `TIGHT GAP (${gapMin}m)`;
          } else if (gapMin > 180) {
            fogPenalty = Math.round((gapMin - 180) * 0.65);
            badgeTone = "wait";
            badgeText = `LONG WAIT (${gapMin}m)`;
          }

          const departedPenalty = hasDeparted ? 600 : 0;
          const scorePenalty = totalDurationMin + fogPenalty + departedPenalty;

          results.push({
            id,
            fromCode: from,
            toCode: to,
            transferCode: hub.code,
            transferName: hub.name,
            leg1: {
              trainNumber: t1.number,
              trainName: t1.name,
              label: `${t1.number} ${t1.name}`,
              fromCode: from,
              toCode: hub.code,
              transferStationCode: hub.code,
              arriveTime: t1.arr_time,
              departTime: t1.dep_time,
              travelDate,
              arriveDate: t1ArrDate,
              delayMin: 0,
              isPastSchedule: hasDeparted,
            },
            leg2: {
              trainNumber: t2.number,
              trainName: t2.name,
              label: `${t2.number} ${t2.name}`,
              fromCode: hub.code,
              toCode: to,
              transferStationCode: hub.code,
              arriveTime: t2.arr_time,
              departTime: t2.dep_time,
              travelDate: t2DepDate,
              arriveDate: t2ArrDate,
              delayMin: 0,
            },
            scheduledGapMin: gapMin,
            totalDurationMin,
            scorePenalty,
            hasDeparted,
            badgeText,
            badgeTone,
          });
        }
      }
    } catch {
      // Skip hub if Loko route query fails
    }
  }

  // Preloaded corridor fallback if Loko returned 0 pairs
  if (results.length === 0) {
    const pre = trainService.searchConnectingTrains(
      from,
      to,
      hubs.map((h) => h.code)
    );
    for (const opt of pre) {
      const t1ArrDate = addDaysIso(travelDate, opt.firstLeg.transferStop.dayOffset || 0);
      const t2DepDate = addDaysIso(t1ArrDate, opt.secondLeg.transferStop.dayOffset || 0);
      const t2ArrDate = addDaysIso(t2DepDate, opt.secondLeg.toStop.dayOffset || 0);
      results.push({
        id: opt.id,
        fromCode: from,
        toCode: to,
        transferCode: opt.transferCode,
        transferName: opt.transferName,
        leg1: {
          trainNumber: opt.firstLeg.train.trainNumber,
          trainName: opt.firstLeg.train.trainName,
          label: `${opt.firstLeg.train.trainNumber} ${opt.firstLeg.train.trainName}`,
          fromCode: opt.fromCode,
          toCode: opt.transferCode,
          transferStationCode: opt.transferCode,
          arriveTime: opt.firstLeg.transferStop.arrive,
          departTime: opt.firstLeg.fromStop.depart,
          travelDate,
          arriveDate: t1ArrDate,
          delayMin: 0,
        },
        leg2: {
          trainNumber: opt.secondLeg.train.trainNumber,
          trainName: opt.secondLeg.train.trainName,
          label: `${opt.secondLeg.train.trainNumber} ${opt.secondLeg.train.trainName}`,
          fromCode: opt.transferCode,
          toCode: opt.toCode,
          transferStationCode: opt.transferCode,
          arriveTime: opt.secondLeg.toStop.arrive,
          departTime: opt.secondLeg.transferStop.depart,
          travelDate: t2DepDate,
          arriveDate: t2ArrDate,
          delayMin: 0,
        },
        scheduledGapMin: opt.scheduledGapMin,
        totalDurationMin: opt.totalDurationMin,
        scorePenalty: opt.totalDurationMin,
        hasDeparted: false,
        badgeText: `SAFE GAP (${opt.scheduledGapMin}m)`,
        badgeTone: opt.scheduledGapMin < 45 ? "tight" : "safe",
      });
    }
  }

  results.sort((a, b) => a.scorePenalty - b.scorePenalty);

  if (results[0] && !results[0].hasDeparted) {
    results[0] = {
      ...results[0],
      badgeTone: "best",
      badgeText: `★ BEST MATCH (${results[0].scheduledGapMin}m gap)`,
    };
  }

  return results.slice(0, 10);
}
