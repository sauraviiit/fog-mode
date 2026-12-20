import type { ActivityState } from "../types";

export interface LocationFix {
  lat: number;
  lon: number;
  speedKmh: number | null;
  activity: ActivityState;
  accuracyMeters: number | null;
  timestamp: number;
}

let previousFix: { lat: number; lon: number; timestamp: number } | null = null;

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function classifyActivity(speedKmh: number | null): ActivityState {
  if (speedKmh === null || !Number.isFinite(speedKmh)) return "UNKNOWN";
  if (speedKmh < 2) return "STATIONARY";
  if (speedKmh < 9) return "WALKING";
  if (speedKmh < 18) return "SLOW_TRANSIT";
  return "IN_TRAIN";
}

/**
 * Platform abstraction over Browser Geolocation with consecutive-fix speed fallback
 * and automatic WALKING vs IN_TRAIN motion classification.
 */
export const locationService = {
  isSupported(): boolean {
    return typeof navigator !== "undefined" && "geolocation" in navigator;
  },

  async getCurrentPosition(): Promise<LocationFix> {
    if (!this.isSupported()) {
      throw new Error("Geolocation is not supported in this browser/WebView.");
    }

    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve(toLocationFix(pos)),
        (err) => reject(new Error(formatGeoError(err))),
        {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 15000,
        }
      );
    });
  },

  watchPosition(
    onFix: (fix: LocationFix) => void,
    onError?: (error: Error) => void
  ): number | null {
    if (!this.isSupported()) {
      onError?.(new Error("Geolocation is not supported in this browser/WebView."));
      return null;
    }

    return navigator.geolocation.watchPosition(
      (pos) => onFix(toLocationFix(pos)),
      (err) => onError?.(new Error(formatGeoError(err))),
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 10000,
      }
    );
  },

  stopWatch(watchId: number | null): void {
    if (watchId !== null && this.isSupported()) {
      navigator.geolocation.clearWatch(watchId);
    }
  },
};

function toLocationFix(pos: GeolocationPosition): LocationFix {
  const accuracy =
    typeof pos.coords.accuracy === "number" ? Math.round(pos.coords.accuracy) : null;
  const speedMps = pos.coords.speed;
  let speedKmh: number | null =
    typeof speedMps === "number" && Number.isFinite(speedMps) && speedMps >= 0
      ? Math.round(speedMps * 3.6 * 10) / 10
      : null;

  // Fallback: derive speed from previous GPS fix when browser coords.speed is null
  if (speedKmh === null && previousFix && (accuracy === null || accuracy <= 150)) {
    const dtSec = (pos.timestamp - previousFix.timestamp) / 1000;
    if (dtSec >= 2 && dtSec <= 300) {
      const distM = haversineMeters(
        previousFix.lat,
        previousFix.lon,
        pos.coords.latitude,
        pos.coords.longitude
      );
      speedKmh = Math.round(((distM / dtSec) * 3.6) * 10) / 10;
    }
  }

  previousFix = {
    lat: pos.coords.latitude,
    lon: pos.coords.longitude,
    timestamp: pos.timestamp,
  };

  return {
    lat: pos.coords.latitude,
    lon: pos.coords.longitude,
    speedKmh,
    activity: classifyActivity(speedKmh),
    accuracyMeters: accuracy,
    timestamp: pos.timestamp,
  };
}

function formatGeoError(err: GeolocationPositionError): string {
  if (err.code === err.PERMISSION_DENIED) {
    return "Location permission denied. Allow GPS access or switch to GPS Replay.";
  }
  if (err.code === err.POSITION_UNAVAILABLE) {
    return "GPS position unavailable.";
  }
  if (err.code === err.TIMEOUT) {
    return "GPS fix timed out.";
  }
  return err.message || "Unknown GPS error.";
}
