import type { UserPreferences } from "../services/storageService";
import type { TrackingMode, TravelerType } from "../types";

interface Props {
  prefs: UserPreferences;
  apiUrl: string;
  apiConfigured: boolean;
  onUpdatePrefs: (next: UserPreferences) => void;
}

export function SettingsPanel({ prefs, apiUrl, apiConfigured, onUpdatePrefs }: Props) {
  function updateField<K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) {
    onUpdatePrefs({ ...prefs, [key]: value });
  }

  return (
    <section className="board-panel settings-panel" aria-label="App Settings">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">APP &amp; ALERT SETTINGS</h2>
          <p className="panel-subtitle">
            Saved locally via storageService (ready for Capacitor Preferences)
          </p>
        </div>
      </div>

      <div className="settings-stack">
        <div className="field">
          <span className="field-label">PASSENGER WALKING PROFILE</span>
          <div className="segmented">
            <button
              type="button"
              className={prefs.travelerType === "solo" ? "seg-btn active" : "seg-btn"}
              onClick={() => updateField("travelerType", "solo" as TravelerType)}
            >
              SOLO (1.15 m/s)
            </button>
            <button
              type="button"
              className={prefs.travelerType === "family" ? "seg-btn active" : "seg-btn"}
              onClick={() => updateField("travelerType", "family" as TravelerType)}
            >
              FAMILY (0.70 m/s)
            </button>
          </div>
        </div>

        <div className="field">
          <span className="field-label">TRACKING MODE</span>
          <div className="segmented">
            <button
              type="button"
              className={prefs.mode === "LIVE" ? "seg-btn active" : "seg-btn"}
              onClick={() => updateField("mode", "LIVE" as TrackingMode)}
            >
              LIVE GPS + WEATHER
            </button>
            <button
              type="button"
              className={prefs.mode === "GPS_REPLAY" ? "seg-btn active" : "seg-btn"}
              onClick={() => updateField("mode", "GPS_REPLAY" as TrackingMode)}
            >
              GPS REPLAY (60s ACK)
            </button>
          </div>
        </div>

        <label className="field">
          <span className="field-label">PRIMARY EMAIL (STEP 1 SNS)</span>
          <input
            type="email"
            value={prefs.primaryContact}
            onChange={(e) => updateField("primaryContact", e.target.value)}
            placeholder="passenger@example.com"
          />
        </label>

        <label className="field">
          <span className="field-label">BACKUP EMAIL (ESCALATION)</span>
          <input
            type="email"
            value={prefs.backupContact}
            onChange={(e) => updateField("backupContact", e.target.value)}
            placeholder="family@example.com"
          />
        </label>

        <div className="settings-info-box">
          <div className="mono info-row">
            <span>API ENDPOINT:</span>
            <span>{apiConfigured ? apiUrl : "VITE_API_URL NOT SET"}</span>
          </div>
          <div className="mono info-row">
            <span>LIVE TRAIN STATUS:</span>
            <span>PRELOADED + SIMULATED (plug IRCTC/RapidAPI into trainService.ts later)</span>
          </div>
          <div className="mono info-row">
            <span>CUSTOM ASSETS:</span>
            <span>Logo slot in TopAppBar.tsx • Nav icons in BottomNav.tsx</span>
          </div>
        </div>
      </div>
    </section>
  );
}
