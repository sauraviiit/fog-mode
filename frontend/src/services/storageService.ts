import type { TrackingMode, TravelerType } from "../types";

const SAVED_TRIPS_KEY = "fogmode.savedTripIds";
const ACTIVE_TRIP_KEY = "fogmode.activeTripId";
const PREFS_KEY = "fogmode.preferences";

export interface UserPreferences {
  travelerType: TravelerType;
  mode: TrackingMode;
  primaryContact: string;
  backupContact: string;
}

const DEFAULT_PREFS: UserPreferences = {
  travelerType: "solo",
  mode: "GPS_REPLAY",
  primaryContact: "",
  backupContact: "",
};

/**
 * Platform abstraction over localStorage.
 * Swap with @capacitor/preferences later without modifying UI components.
 */
export const storageService = {
  getSavedTripIds(): string[] {
    try {
      const raw = localStorage.getItem(SAVED_TRIPS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
    } catch {
      return [];
    }
  },

  addSavedTripId(tripId: string): string[] {
    const existing = this.getSavedTripIds().filter((id) => id !== tripId);
    const updated = [tripId, ...existing].slice(0, 12);
    try {
      localStorage.setItem(SAVED_TRIPS_KEY, JSON.stringify(updated));
    } catch {
      // Ignore quota errors in restricted WebViews
    }
    return updated;
  },

  removeSavedTripId(tripId: string): string[] {
    const updated = this.getSavedTripIds().filter((id) => id !== tripId);
    try {
      localStorage.setItem(SAVED_TRIPS_KEY, JSON.stringify(updated));
    } catch {
      // Ignore
    }
    return updated;
  },

  getActiveTripId(): string | null {
    try {
      return localStorage.getItem(ACTIVE_TRIP_KEY);
    } catch {
      return null;
    }
  },

  setActiveTripId(tripId: string | null): void {
    try {
      if (!tripId) {
        localStorage.removeItem(ACTIVE_TRIP_KEY);
      } else {
        localStorage.setItem(ACTIVE_TRIP_KEY, tripId);
      }
    } catch {
      // Ignore
    }
  },

  getPreferences(): UserPreferences {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (!raw) return { ...DEFAULT_PREFS };
      const parsed = JSON.parse(raw) as Partial<UserPreferences>;
      return {
        travelerType: parsed.travelerType === "family" ? "family" : "solo",
        mode: parsed.mode === "LIVE" ? "LIVE" : "GPS_REPLAY",
        primaryContact: typeof parsed.primaryContact === "string" ? parsed.primaryContact : "",
        backupContact: typeof parsed.backupContact === "string" ? parsed.backupContact : "",
      };
    } catch {
      return { ...DEFAULT_PREFS };
    }
  },

  savePreferences(prefs: UserPreferences): void {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore
    }
  },
};
