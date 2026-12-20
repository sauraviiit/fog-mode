import type { FogSeverity, Station, WeatherSnapshot } from "../types";

export interface LiveFogUiInfo {
  stationCode: string;
  stationName: string;
  lat: number;
  lon: number;
  visibilityMeters: number | null;
  temperatureC: number | null;
  fogSeverity: FogSeverity;
  speedCapKmh: number;
  weatherSource: string;
  fetchedAt: string | null;
  loading: boolean;
}

const KNOWN_HUB_COORDS: Record<string, { name: string; lat: number; lon: number }> = {
  CNB: { name: "Kanpur Central", lat: 26.4539, lon: 80.351 },
  NDLS: { name: "New Delhi", lat: 28.6429, lon: 77.2191 },
  PNBE: { name: "Patna Junction", lat: 25.6036, lon: 85.1376 },
  GWL: { name: "Gwalior Junction", lat: 26.2156, lon: 78.1822 },
  PRYJ: { name: "Prayagraj Junction", lat: 25.4454, lon: 81.8257 },
  DDU: { name: "Pt. DD Upadhyaya Jn", lat: 25.2725, lon: 83.1169 },
  LKO: { name: "Lucknow Charbagh", lat: 26.8318, lon: 80.9191 },
};

const fogCache = new Map<string, { ts: number; vis: number; temp: number | null; fetchedAt: string }>();
const FOG_CACHE_MS = 5 * 60 * 1000;

export function computeSmoothCapKmh(visibilityMeters: number | null): number {
  if (visibilityMeters === null || !Number.isFinite(visibilityMeters) || visibilityMeters >= 600) {
    return 95;
  }
  const clamped = Math.max(50, Math.min(600, visibilityMeters));
  const u = (clamped - 50) / 550;
  const smooth = 3 * u * u - 2 * u * u * u;
  const ratio = 0.42 + 0.58 * smooth;
  return Math.round(95 * ratio);
}

export function classifyVis(vis: number | null): FogSeverity {
  if (vis === null || !Number.isFinite(vis)) return "CLEAR";
  if (vis < 200) return "DENSE_FOG";
  if (vis < 600) return "MODERATE_FOG";
  return "CLEAR";
}

export function resolveHubTarget(
  code: string | undefined,
  stations: Station[]
): { code: string; name: string; lat: number; lon: number } {
  const clean = (code || "CNB").trim().toUpperCase();
  const fromStations = stations.find((s) => s.code.toUpperCase() === clean);
  if (fromStations) {
    return {
      code: fromStations.code,
      name: fromStations.name,
      lat: fromStations.lat,
      lon: fromStations.lon,
    };
  }
  const fallback = KNOWN_HUB_COORDS[clean] ?? KNOWN_HUB_COORDS.CNB;
  return {
    code: KNOWN_HUB_COORDS[clean] ? clean : "CNB",
    name: fallback.name,
    lat: fallback.lat,
    lon: fallback.lon,
  };
}

export function weatherSnapshotToUiInfo(
  weather: WeatherSnapshot,
  code: string,
  name: string,
  lat: number,
  lon: number
): LiveFogUiInfo {
  const vis = weather.visibilityMeters;
  return {
    stationCode: code,
    stationName: name,
    lat,
    lon,
    visibilityMeters: vis,
    temperatureC: weather.temperatureC,
    fogSeverity: weather.fogSeverity || classifyVis(vis),
    speedCapKmh: computeSmoothCapKmh(vis),
    weatherSource: weather.weatherSource || "LIVE_OPEN_METEO",
    fetchedAt: weather.fetchedAt ?? null,
    loading: false,
  };
}

export async function fetchLiveOpenMeteoFog(
  code: string,
  name: string,
  lat: number,
  lon: number,
  forceRefresh = false
): Promise<LiveFogUiInfo> {
  const key = `${code}:${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = fogCache.get(key);
  if (!forceRefresh && cached && Date.now() - cached.ts < FOG_CACHE_MS) {
    return {
      stationCode: code,
      stationName: name,
      lat,
      lon,
      visibilityMeters: cached.vis,
      temperatureC: cached.temp,
      fogSeverity: classifyVis(cached.vis),
      speedCapKmh: computeSmoothCapKmh(cached.vis),
      weatherSource: "LIVE_OPEN_METEO",
      fetchedAt: cached.fetchedAt,
      loading: false,
    };
  }

  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=visibility,temperature_2m,weather_code&hourly=visibility&forecast_hours=1`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
  const data = (await res.json()) as {
    current?: { visibility?: number | null; temperature_2m?: number | null };
    hourly?: { visibility?: Array<number | null> };
  };

  const rawVis = data?.current?.visibility ?? data?.hourly?.visibility?.[0];
  const vis =
    rawVis !== null && rawVis !== undefined && Number.isFinite(Number(rawVis))
      ? Math.round(Number(rawVis))
      : 1000;
  const rawTemp = data?.current?.temperature_2m;
  const temp =
    rawTemp !== null && rawTemp !== undefined && Number.isFinite(Number(rawTemp))
      ? Math.round(Number(rawTemp) * 10) / 10
      : null;
  const fetchedAt = new Date().toISOString();

  fogCache.set(key, { ts: Date.now(), vis, temp, fetchedAt });

  return {
    stationCode: code,
    stationName: name,
    lat,
    lon,
    visibilityMeters: vis,
    temperatureC: temp,
    fogSeverity: classifyVis(vis),
    speedCapKmh: computeSmoothCapKmh(vis),
    weatherSource: "LIVE_OPEN_METEO",
    fetchedAt,
    loading: false,
  };
}
