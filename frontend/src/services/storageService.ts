import type { PickedTrainLeg, TrackingMode, TravelerType } from "../types";

const SAVED_TRIPS_KEY = "fogmode.savedTripIds";
const ACTIVE_TRIP_KEY = "fogmode.activeTripId";
const PREFS_KEY = "fogmode.preferences";
const CLIENT_ID_KEY = "fogmode.clientId";
const TRAVEL_DATE_KEY = "fogmode.travelDate";
const TRIP_LEGS_KEY = "fogmode.tripLegsMap";
const RECENT_ACTIVITY_KEY = "fogmode.recentActivity";

export interface RecentActivityItem {
  id: string;
  kind: "TRIP" | "ALERT";
  title: string;
  subtitle: string;
  meta: string;
  savedAt: string;
  tripId?: string;
  trainNumber?: string;
}

export interface SavedTripLegs {
  leg1: PickedTrainLeg;
  leg2?: PickedTrainLeg | null;
  profileName?: string;
}

export interface AlertTrainConfig {
  trainNumber: string;
  trainName: string;
  fromCode: string;
  toCode: string;
  everyStation: boolean;
  selectedStationCodes: string[];
  routeStopCodes?: string[];
}

export interface UserPreferences {
  profileMode: "login" | "guest" | null;
  displayName: string;
  travelerType: TravelerType;
  mode: TrackingMode;
  primaryContact: string;
  backupContact: string;
  voiceAlertsEnabled: boolean;
  autoPlayVoiceAlert: boolean;
  tripVoiceAlertEnabled: boolean;
  shareTrainTelemetry: boolean;
  stationAlertEnabled: boolean;
  gpsAlertSourceEnabled: boolean;
  netAlertSourceEnabled: boolean;
  stationAlertInterval: number; // Alert every N station stops (1 = every stop)
  customStationAlertText: string;
  stationAlertTargetCode: string; // Legacy single station code
  stationAlertTargetCodes: string[]; // User-selected station codes (e.g. PNBE, CNB)
  enabledAlertTrains: Record<string, boolean>; // Per-train alarm toggle map
  alertTrainConfigs: Record<string, AlertTrainConfig>; // Per-train confirmed station lists
  dismissedAlertTrains: string[]; // Alert cards explicitly deleted by user
}

const DEFAULT_PREFS: UserPreferences = {
  profileMode: null,
  displayName: "",
  travelerType: "solo",
  mode: "GPS_REPLAY",
  primaryContact: "",
  backupContact: "",
  voiceAlertsEnabled: true,
  autoPlayVoiceAlert: true,
  tripVoiceAlertEnabled: false,
  shareTrainTelemetry: true,
  stationAlertEnabled: false,
  gpsAlertSourceEnabled: true,
  netAlertSourceEnabled: true,
  stationAlertInterval: 1,
  customStationAlertText: "",
  stationAlertTargetCode: "",
  stationAlertTargetCodes: [],
  enabledAlertTrains: {},
  alertTrainConfigs: {},
  dismissedAlertTrains: [],
};

/**
 * Platform abstraction over localStorage.
 * Swap with @capacitor/preferences later without modifying UI components.
 */
export const storageService = {
  getClientId(): string {
    try {
      const existing = localStorage.getItem(CLIENT_ID_KEY);
      if (existing && existing.trim()) return existing;
      const generated =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? `cli-${crypto.randomUUID()}`
          : `cli-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(CLIENT_ID_KEY, generated);
      return generated;
    } catch {
      return "cli-fallback";
    }
  },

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

  getTravelDate(todayIso: string): string {
    try {
      const saved = localStorage.getItem(TRAVEL_DATE_KEY);
      if (saved && /^\d{4}-\d{2}-\d{2}$/.test(saved) && saved >= todayIso) {
        return saved;
      }
      return todayIso;
    } catch {
      return todayIso;
    }
  },

  setTravelDate(dateIso: string): void {
    try {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) {
        localStorage.setItem(TRAVEL_DATE_KEY, dateIso);
      }
    } catch {
      // Ignore
    }
  },

  getTripLegsMap(): Record<string, SavedTripLegs> {
    try {
      const raw = localStorage.getItem(TRIP_LEGS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, SavedTripLegs>;
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  },

  getTripLegs(tripId: string): SavedTripLegs | null {
    return this.getTripLegsMap()[tripId] ?? null;
  },

  saveTripLegs(tripId: string, data: SavedTripLegs): void {
    try {
      const map = this.getTripLegsMap();
      map[tripId] = data;
      localStorage.setItem(TRIP_LEGS_KEY, JSON.stringify(map));
    } catch {
      // Ignore
    }
  },

  removeTripLegs(tripId: string): void {
    try {
      const map = this.getTripLegsMap();
      delete map[tripId];
      localStorage.setItem(TRIP_LEGS_KEY, JSON.stringify(map));
    } catch {
      // Ignore
    }
  },

  getRecentActivity(): RecentActivityItem[] {
    try {
      const raw = localStorage.getItem(RECENT_ACTIVITY_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  pushRecentActivity(item: RecentActivityItem): RecentActivityItem[] {
    const existing = this.getRecentActivity().filter((x) => x.id !== item.id);
    const updated = [item, ...existing].slice(0, 10);
    try {
      localStorage.setItem(RECENT_ACTIVITY_KEY, JSON.stringify(updated));
    } catch {
      // Ignore
    }
    return updated;
  },

  removeRecentByTripId(tripId: string): RecentActivityItem[] {
    const updated = this.getRecentActivity().filter((x) => x.tripId !== tripId);
    try {
      localStorage.setItem(RECENT_ACTIVITY_KEY, JSON.stringify(updated));
    } catch {
      // Ignore
    }
    return updated;
  },

  removeRecentByTrain(trainNumber: string): RecentActivityItem[] {
    const updated = this.getRecentActivity().filter(
      (x) => !(x.kind === "ALERT" && x.trainNumber === trainNumber)
    );
    try {
      localStorage.setItem(RECENT_ACTIVITY_KEY, JSON.stringify(updated));
    } catch {
      // Ignore
    }
    return updated;
  },

  getPreferences(): UserPreferences {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (!raw) return { ...DEFAULT_PREFS };
      const parsed = JSON.parse(raw) as Partial<UserPreferences>;
      return {
        profileMode:
          parsed.profileMode === "login" || parsed.profileMode === "guest"
            ? parsed.profileMode
            : null,
        displayName: typeof parsed.displayName === "string" ? parsed.displayName : "",
        travelerType: parsed.travelerType === "family" ? "family" : "solo",
        mode: parsed.mode === "LIVE" ? "LIVE" : "GPS_REPLAY",
        primaryContact: typeof parsed.primaryContact === "string" ? parsed.primaryContact : "",
        backupContact: typeof parsed.backupContact === "string" ? parsed.backupContact : "",
        voiceAlertsEnabled:
          typeof parsed.voiceAlertsEnabled === "boolean" ? parsed.voiceAlertsEnabled : true,
        autoPlayVoiceAlert:
          typeof parsed.autoPlayVoiceAlert === "boolean" ? parsed.autoPlayVoiceAlert : true,
        tripVoiceAlertEnabled:
          typeof parsed.tripVoiceAlertEnabled === "boolean"
            ? parsed.tripVoiceAlertEnabled
            : false,
        shareTrainTelemetry:
          typeof parsed.shareTrainTelemetry === "boolean" ? parsed.shareTrainTelemetry : true,
        stationAlertEnabled:
          typeof parsed.stationAlertEnabled === "boolean" ? parsed.stationAlertEnabled : false,
        gpsAlertSourceEnabled:
          typeof parsed.gpsAlertSourceEnabled === "boolean"
            ? parsed.gpsAlertSourceEnabled
            : true,
        netAlertSourceEnabled:
          typeof parsed.netAlertSourceEnabled === "boolean"
            ? parsed.netAlertSourceEnabled
            : true,
        stationAlertInterval:
          typeof parsed.stationAlertInterval === "number" &&
          parsed.stationAlertInterval >= 1 &&
          parsed.stationAlertInterval <= 15
            ? Math.round(parsed.stationAlertInterval)
            : 1,
        customStationAlertText:
          typeof parsed.customStationAlertText === "string" ? parsed.customStationAlertText : "",
        stationAlertTargetCode:
          typeof parsed.stationAlertTargetCode === "string"
            ? parsed.stationAlertTargetCode.toUpperCase()
            : "",
        stationAlertTargetCodes: Array.isArray(parsed.stationAlertTargetCodes)
          ? parsed.stationAlertTargetCodes
              .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
              .map((c) => c.trim().toUpperCase())
          : typeof parsed.stationAlertTargetCode === "string" &&
              parsed.stationAlertTargetCode.trim()
            ? [parsed.stationAlertTargetCode.trim().toUpperCase()]
            : [],
        enabledAlertTrains:
          parsed.enabledAlertTrains && typeof parsed.enabledAlertTrains === "object"
            ? parsed.enabledAlertTrains
            : {},
        alertTrainConfigs:
          parsed.alertTrainConfigs && typeof parsed.alertTrainConfigs === "object"
            ? parsed.alertTrainConfigs
            : {},
        dismissedAlertTrains: Array.isArray(parsed.dismissedAlertTrains)
          ? parsed.dismissedAlertTrains.filter((c): c is string => typeof c === "string")
          : [],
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
