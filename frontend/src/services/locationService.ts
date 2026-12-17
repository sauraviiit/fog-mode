export interface LocationFix {
  lat: number;
  lon: number;
  speedKmh: number | null;
  accuracyMeters: number | null;
  timestamp: number;
}

/**
 * Platform abstraction over Browser Geolocation.
 * Swap implementation with @capacitor/geolocation or native background GPS later
 * without changing UI components.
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
  const speedMps = pos.coords.speed;
  const speedKmh =
    typeof speedMps === "number" && Number.isFinite(speedMps) && speedMps >= 0
      ? Math.round(speedMps * 3.6 * 10) / 10
      : null;

  return {
    lat: pos.coords.latitude,
    lon: pos.coords.longitude,
    speedKmh,
    accuracyMeters:
      typeof pos.coords.accuracy === "number" ? Math.round(pos.coords.accuracy) : null,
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
