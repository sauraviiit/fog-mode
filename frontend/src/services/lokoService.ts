import type {
  LokoDelayHistory,
  LokoGeoPoint,
  LokoLiveStatus,
  LokoRouteTrain,
  LokoScheduleStop,
  LokoStationOption,
  LokoTrainMatch,
  LokoTrainRouteGeo,
} from "../types";

const LOKO_BASE = "https://lokox.devh.in";

const stationCache = new Map<string, LokoStationOption[]>();
const trainSearchCache = new Map<string, LokoTrainMatch[]>();
const routeCache = new Map<string, LokoRouteTrain[]>();
const liveStatusCache = new Map<string, { fetchedAt: number; data: LokoLiveStatus }>();
const delayHistoryCache = new Map<string, LokoDelayHistory>();
const geoRouteCache = new Map<string, LokoTrainRouteGeo>();
const LIVE_CACHE_TTL_MS = 60_000; // 1 minute client cache to respect Loko 4 req/s policy

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function shiftIsoDate(dateIso: string, deltaDays: number): string {
  const m = dateIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateIso;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

interface RawLokoLiveResponse {
  train_name?: string;
  source_station?: string;
  destination_station?: string;
  curStn?: string;
  delay?: number;
  departed?: boolean;
  departedCurStn?: boolean;
  distance?: number | null;
  running_status?: string;
  start_date?: string;
  lastUpdated?: string;
  lat?: number;
  lng?: number;
  lastUpdateIsoDate?: string;
  pitstop_next_to_curstn?: { sno?: number; station_code?: string };
  days_schedule?: LokoScheduleStop[];
}

function parseLokoLiveResponse(num: string, raw: RawLokoLiveResponse): LokoLiveStatus {
  const schedule = Array.isArray(raw?.days_schedule) ? raw.days_schedule : [];
  const halts = schedule.filter((s) => s.stops);
  const curCode = raw?.curStn || halts[0]?.station_code || "";
  const departedCurStn = Boolean(raw?.departedCurStn);
  const curHaltIdx = halts.findIndex((s) => s.station_code === curCode);
  const runningStatus = raw?.running_status || "";

  // Locate next halt even when curStn is a non-stop passing station (e.g. "MJA")
  let nextIdx = halts.findIndex(
    (s) => s.station_code === raw?.pitstop_next_to_curstn?.station_code
  );
  if (nextIdx < 0 && curHaltIdx >= 0) {
    nextIdx = departedCurStn ? Math.min(halts.length - 1, curHaltIdx + 1) : curHaltIdx;
  }
  if (nextIdx < 0 && typeof raw?.distance === "number") {
    const byDist = halts.findIndex((s) => Number(s.distance) > raw.distance!);
    if (byDist >= 0) nextIdx = byDist;
  }
  if (nextIdx < 0) {
    const firstPending = halts.findIndex((s) => s.departed === false);
    if (firstPending >= 0) nextIdx = firstPending;
  }

  const isFinished =
    runningStatus === "end" || runningStatus === "completed" || runningStatus === "arrived";

  let lastPassedHaltIdx = 0;
  if (isFinished) {
    lastPassedHaltIdx = Math.max(0, halts.length - 1);
  } else if (curHaltIdx >= 0) {
    lastPassedHaltIdx = curHaltIdx;
  } else if (nextIdx > 0) {
    lastPassedHaltIdx = nextIdx - 1;
  } else {
    for (let i = halts.length - 1; i >= 0; i -= 1) {
      if (halts[i].departed) {
        lastPassedHaltIdx = i;
        break;
      }
    }
  }

  const lastPassedStop = halts[lastPassedHaltIdx];
  const nextStop =
    (nextIdx >= 0 ? halts[nextIdx] : null) ??
    halts[Math.min(halts.length - 1, lastPassedHaltIdx + 1)] ??
    halts[halts.length - 1];

  const hasDeparted =
    Boolean(raw?.departed) ||
    runningStatus === "running" ||
    isFinished ||
    (runningStatus !== "not_started" && lastPassedHaltIdx > 0);

  const rawDelay = typeof raw?.delay === "number" ? raw.delay : null;
  const delayMin = Math.max(
    0,
    Number(
      rawDelay ??
        lastPassedStop?.delay_in_departure ??
        lastPassedStop?.delay_in_arrival ??
        nextStop?.delay_in_arrival ??
        0
    ) || 0
  );

  return {
    trainNumber: num,
    trainName: raw?.train_name || num,
    sourceStation: raw?.source_station || halts[0]?.station_code || "",
    destinationStation: raw?.destination_station || halts[halts.length - 1]?.station_code || "",
    curStn: curCode,
    lastPassedHaltCode: lastPassedStop?.station_code || "",
    nextStn: nextStop?.station_code || raw?.pitstop_next_to_curstn?.station_code || "",
    nextArrivalTime: nextStop?.actual_arrival_time || nextStop?.sch_arrival_time || "--:--",
    lat: typeof raw?.lat === "number" && Number.isFinite(raw.lat) ? raw.lat : null,
    lng: typeof raw?.lng === "number" && Number.isFinite(raw.lng) ? raw.lng : null,
    delayMin,
    hasDeparted,
    departedCurStn,
    runningStatus,
    distanceCoveredKm:
      typeof raw?.distance === "number" && Number.isFinite(raw.distance)
        ? Math.round(raw.distance)
        : null,
    lastUpdatedText: raw?.lastUpdated || undefined,
    startDate: raw?.start_date || undefined,
    lastUpdateIsoDate: raw?.lastUpdateIsoDate || new Date().toISOString(),
    daysSchedule: halts,
  };
}

async function fetchLokoJson<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(`${LOKO_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      throw new Error(`Loko API HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

export const lokoService = {
  async searchStations(query: string): Promise<LokoStationOption[]> {
    const q = query.trim();
    if (q.length < 2) return [];
    const key = q.toLowerCase();
    const cached = stationCache.get(key);
    if (cached) return cached;

    const raw = await fetchLokoJson<
      LokoStationOption[] | { value?: LokoStationOption[] }
    >(`/api/v1/search/station?q=${encodeURIComponent(q)}`);

    const list = Array.isArray(raw) ? raw : raw?.value ?? [];
    const normalized = list
      .filter((item) => item && typeof item.code === "string" && typeof item.name === "string")
      .slice(0, 12);
    stationCache.set(key, normalized);
    return normalized;
  },

  async searchTrains(query: string): Promise<LokoTrainMatch[]> {
    const q = query.trim();
    if (q.length < 2) return [];
    const key = q.toLowerCase();
    const cached = trainSearchCache.get(key);
    if (cached) return cached;

    const raw = await fetchLokoJson<
      Array<Record<string, string>> | { value?: Array<Record<string, string>> }
    >(`/api/v1/search/train?q=${encodeURIComponent(q)}`);

    const arr = Array.isArray(raw) ? raw : raw?.value ?? [];
    const parsed: LokoTrainMatch[] = [];
    for (const obj of arr) {
      if (!obj || typeof obj !== "object") continue;
      for (const [trainNumber, trainName] of Object.entries(obj)) {
        if (trainNumber && trainName) {
          parsed.push({ trainNumber, trainName });
        }
      }
    }
    const sliced = parsed.slice(0, 12);
    trainSearchCache.set(key, sliced);
    return sliced;
  },

  async searchRoute(
    fromCode: string,
    toCode: string,
    dateIso = getTodayIsoDate()
  ): Promise<LokoRouteTrain[]> {
    const from = fromCode.trim().toUpperCase();
    const to = toCode.trim().toUpperCase();
    if (!from || !to || from === to) return [];

    const cacheKey = `${from}-${to}-${dateIso}`;
    const cached = routeCache.get(cacheKey);
    if (cached) return cached;

    const raw = await fetchLokoJson<{ trains?: LokoRouteTrain[] }>("/api/v1/search/route", {
      method: "POST",
      body: JSON.stringify({ from, to, date: dateIso }),
    });

    const trains = Array.isArray(raw?.trains) ? raw.trains : [];
    routeCache.set(cacheKey, trains);
    return trains;
  },

  async getLiveTrainStatus(
    trainNumber: string,
    dateIso?: string,
    options?: { forceRefresh?: boolean; exactDate?: boolean }
  ): Promise<LokoLiveStatus> {
    const num = trainNumber.trim();
    const baseDate = dateIso || getTodayIsoDate();
    const exactDate = Boolean(options?.exactDate);
    const forceRefresh = Boolean(options?.forceRefresh);
    const cacheKey = exactDate ? `${num}-${baseDate}` : `${num}-AUTO-${baseDate}`;

    if (!forceRefresh) {
      const cached = liveStatusCache.get(cacheKey);
      if (cached && Date.now() - cached.fetchedAt < LIVE_CACHE_TTL_MS) {
        return cached.data;
      }
    }

    const fetchForDate = async (d: string) => {
      const raw = await fetchLokoJson<RawLokoLiveResponse>("/api/v1/train/live/status", {
        method: "POST",
        body: JSON.stringify({ train_number: num, date: d }),
      });
      return { raw, parsed: parseLokoLiveResponse(num, raw) };
    };

    let chosen = await fetchForDate(baseDate);

    // Check yesterday / -2 days if today isn't running yet (overnight trains or non-daily trains)
    if (!exactDate && chosen.parsed.runningStatus !== "running") {
      for (const delta of [-1, -2]) {
        try {
          const prev = await fetchForDate(shiftIsoDate(baseDate, delta));
          if (prev.parsed.runningStatus === "running" && prev.parsed.daysSchedule.length > 0) {
            chosen = prev;
            break;
          }
          const recentlyUpdatedMs =
            prev.parsed.lastUpdateIsoDate
              ? Date.now() - new Date(prev.parsed.lastUpdateIsoDate).getTime()
              : Infinity;
          const prevRecentlyEnded =
            (prev.parsed.runningStatus === "end" ||
              prev.parsed.runningStatus === "completed") &&
            recentlyUpdatedMs >= 0 &&
            recentlyUpdatedMs <= 6 * 3600 * 1000;

          if (
            (chosen.parsed.daysSchedule.length === 0 && prev.parsed.daysSchedule.length > 0) ||
            (!chosen.parsed.hasDeparted && prevRecentlyEnded)
          ) {
            chosen = prev;
            break;
          }
        } catch {
          // Try next fallback day or keep primary
        }
      }
    }

    liveStatusCache.set(cacheKey, { fetchedAt: Date.now(), data: chosen.parsed });
    return chosen.parsed;
  },

  async getTrainDelayHistory(trainNumber: string): Promise<LokoDelayHistory> {
    const num = trainNumber.trim();
    const cached = delayHistoryCache.get(num);
    if (cached) return cached;

    const raw = await fetchLokoJson<{
      data?: {
        train_info?: {
          train_number?: string;
          train_name?: string;
          origin?: string;
          destination?: string;
        };
        station_summary?: LokoDelayHistory["stationSummary"];
        history_by_date?: LokoDelayHistory["historyByDate"];
      };
    }>(`/api/v1/train/${encodeURIComponent(num)}/delays`);

    const info = raw?.data?.train_info;
    const parsed: LokoDelayHistory = {
      trainNumber: info?.train_number || num,
      trainName: info?.train_name || num,
      origin: info?.origin || "",
      destination: info?.destination || "",
      stationSummary: Array.isArray(raw?.data?.station_summary)
        ? raw.data.station_summary
        : [],
      historyByDate: Array.isArray(raw?.data?.history_by_date)
        ? raw.data.history_by_date
        : [],
    };
    delayHistoryCache.set(num, parsed);
    return parsed;
  },

  async getTrainRouteGeo(trainNumber: string): Promise<LokoTrainRouteGeo> {
    const num = trainNumber.trim();
    const cached = geoRouteCache.get(num);
    if (cached) return cached;

    const raw = await fetchLokoJson<{
      features?: Array<{
        geometry?: {
          type?: string;
          coordinates?: unknown;
        };
        properties?: {
          km?: number;
          code?: string;
          name?: string;
          is_stop?: boolean;
          arr_time?: string;
          dep_time?: string;
          platform?: string;
        };
      }>;
    }>(`/api/v1/train/${encodeURIComponent(num)}/route`);

    const features = Array.isArray(raw?.features) ? raw.features : [];
    const lineCoords: Array<[number, number]> = [];
    const points: LokoGeoPoint[] = [];

    for (const f of features) {
      const gType = f?.geometry?.type;
      const coords = f?.geometry?.coordinates;
      if (gType === "LineString" && Array.isArray(coords)) {
        for (const pair of coords) {
          if (Array.isArray(pair) && pair.length >= 2) {
            lineCoords.push([Number(pair[0]), Number(pair[1])]);
          }
        }
      } else if (gType === "MultiLineString" && Array.isArray(coords)) {
        for (const seg of coords) {
          if (Array.isArray(seg)) {
            for (const pair of seg) {
              if (Array.isArray(pair) && pair.length >= 2) {
                lineCoords.push([Number(pair[0]), Number(pair[1])]);
              }
            }
          }
        }
      } else if (gType === "Point" && Array.isArray(coords) && coords.length >= 2) {
        const p = f.properties;
        points.push({
          code: p?.code || "",
          name: p?.name || p?.code || "",
          lon: Number(coords[0]),
          lat: Number(coords[1]),
          km: Number(p?.km ?? 0),
          isStop: Boolean(p?.is_stop),
          arrTime: p?.arr_time,
          depTime: p?.dep_time,
          platform: p?.platform,
        });
      }
    }

    // If Loko GeoJSON only provided Point features without LineString, build track polyline from points
    if (lineCoords.length === 0 && points.length > 0) {
      for (const pt of points) {
        lineCoords.push([pt.lon, pt.lat]);
      }
    }

    const result: LokoTrainRouteGeo = {
      trainNumber: num,
      lineCoords,
      points,
    };
    geoRouteCache.set(num, result);
    return result;
  },
};
