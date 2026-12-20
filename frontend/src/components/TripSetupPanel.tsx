import { useEffect, useState } from "react";
import type {
  CreateTripPayload,
  Station,
  TrackingMode,
  TravelerType,
  TripRecord,
} from "../types";
import { storageService } from "../services/storageService";
import { HonestyBadge } from "./HonestyBadge";

interface Props {
  stations: Station[];
  trips: TripRecord[];
  activeTrip: TripRecord | null;
  busy: boolean;
  onCreateTrip: (payload: CreateTripPayload) => Promise<void>;
  onSelectTrip: (tripId: string) => Promise<void>;
  onRefreshTrips: () => Promise<void>;
}

export function TripSetupPanel({
  stations,
  trips,
  activeTrip,
  busy,
  onCreateTrip,
  onSelectTrip,
  onRefreshTrips,
}: Props) {
  const prefs = storageService.getPreferences();
  const [incomingTrain, setIncomingTrain] = useState("12302 Howrah Rajdhani");
  const [connectingTrain, setConnectingTrain] = useState("12418 Prayagraj Exp");
  const [transferStationCode, setTransferStationCode] = useState("CNB");
  const [scheduledGapMin, setScheduledGapMin] = useState("55");
  const [travelerType, setTravelerType] = useState<TravelerType>(prefs.travelerType);
  const [mode, setMode] = useState<TrackingMode>(prefs.mode);
  const [primaryContact, setPrimaryContact] = useState(prefs.primaryContact);
  const [backupContact, setBackupContact] = useState(prefs.backupContact);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (stations.length > 0 && !stations.some((s) => s.code === transferStationCode)) {
      setTransferStationCode(stations[0].code);
    }
  }, [stations, transferStationCode]);

  useEffect(() => {
    storageService.savePreferences({
      ...storageService.getPreferences(),
      travelerType,
      mode,
      primaryContact,
      backupContact,
    });
  }, [travelerType, mode, primaryContact, backupContact]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const gap = Number(scheduledGapMin);
    if (!incomingTrain.trim() || !connectingTrain.trim()) {
      setFormError("Enter both Incoming Train (Train 1) and Connecting Train (Train 2).");
      return;
    }
    if (!Number.isFinite(gap) || gap <= 0 || gap > 720) {
      setFormError("Scheduled gap must be between 1 and 720 minutes.");
      return;
    }

    await onCreateTrip({
      incomingTrain: incomingTrain.trim(),
      connectingTrain: connectingTrain.trim(),
      transferStationCode,
      scheduledGapMin: gap,
      travelerType,
      primaryContact: primaryContact.trim(),
      backupContact: backupContact.trim(),
      mode,
    });
  }

  return (
    <section className="board-panel" aria-label="Trip Setup Panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">TRIP SETUP &amp; BOARD REGISTRY</h2>
          <p className="panel-subtitle">
            Register connecting journey and track real-time margin against junction fog
          </p>
        </div>
        <HonestyBadge badge="PRELOADED" />
      </div>

      <form className="setup-form" onSubmit={handleSubmit}>
        <div className="form-grid">
          <label className="field">
            <span className="field-label">INCOMING TRAIN (TRAIN 1)</span>
            <input
              type="text"
              value={incomingTrain}
              onChange={(e) => setIncomingTrain(e.target.value)}
              placeholder="e.g. 12302 Howrah Rajdhani"
              required
            />
          </label>

          <label className="field">
            <span className="field-label">CONNECTING TRAIN (TRAIN 2)</span>
            <input
              type="text"
              value={connectingTrain}
              onChange={(e) => setConnectingTrain(e.target.value)}
              placeholder="e.g. 12418 Prayagraj Exp"
              required
            />
          </label>

          <label className="field">
            <span className="field-label">TRANSFER JUNCTION</span>
            <select
              value={transferStationCode}
              onChange={(e) => setTransferStationCode(e.target.value)}
              disabled={stations.length === 0}
            >
              {stations.length === 0 ? (
                <option value="CNB">Loading stations...</option>
              ) : (
                stations.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.code} — {st.name} ({st.platformCount} PF, {st.maxWalkMeters}m)
                  </option>
                ))
              )}
            </select>
          </label>

          <label className="field">
            <span className="field-label">SCHEDULED GAP (MIN)</span>
            <input
              type="number"
              min={1}
              max={720}
              value={scheduledGapMin}
              onChange={(e) => setScheduledGapMin(e.target.value)}
              className="mono"
              required
            />
          </label>

          <div className="field">
            <span className="field-label">PASSENGER PROFILE</span>
            <div className="segmented" role="group" aria-label="Traveler Type">
              <button
                type="button"
                className={travelerType === "solo" ? "seg-btn active" : "seg-btn"}
                onClick={() => setTravelerType("solo")}
              >
                SOLO (1.15 m/s)
              </button>
              <button
                type="button"
                className={travelerType === "family" ? "seg-btn active" : "seg-btn"}
                onClick={() => setTravelerType("family")}
              >
                FAMILY (0.70 m/s)
              </button>
            </div>
          </div>

          <div className="field">
            <span className="field-label">TRACKING MODE</span>
            <div className="segmented" role="group" aria-label="Tracking Mode">
              <button
                type="button"
                className={mode === "LIVE" ? "seg-btn active" : "seg-btn"}
                onClick={() => setMode("LIVE")}
              >
                LIVE GPS + WEATHER
              </button>
              <button
                type="button"
                className={mode === "GPS_REPLAY" ? "seg-btn active" : "seg-btn"}
                onClick={() => setMode("GPS_REPLAY")}
              >
                GPS REPLAY (60s ACK)
              </button>
            </div>
          </div>

          <label className="field">
            <span className="field-label">PRIMARY EMAIL (STEP 1 SNS)</span>
            <input
              type="email"
              value={primaryContact}
              onChange={(e) => setPrimaryContact(e.target.value)}
              placeholder="passenger@example.com"
            />
          </label>

          <label className="field">
            <span className="field-label">BACKUP EMAIL (ESCALATION)</span>
            <input
              type="email"
              value={backupContact}
              onChange={(e) => setBackupContact(e.target.value)}
              placeholder="family@example.com"
            />
          </label>
        </div>

        {formError && <p className="inline-error">{formError}</p>}

        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={busy || stations.length === 0}>
            {busy ? "INITIALIZING..." : "REGISTER & EVALUATE TRIP"}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onRefreshTrips}
            disabled={busy}
          >
            REFRESH ACTIVE TRIPS ({trips.length})
          </button>
        </div>
      </form>

      {trips.length > 0 && (
        <div className="saved-trips-bar">
          <span className="field-label">ACTIVE TRIPS ON BOARD:</span>
          <div className="trip-pills">
            {trips.map((t) => {
              const isSelected = activeTrip?.tripId === t.tripId;
              const pillCls = `trip-pill status-${t.status.toLowerCase()} ${
                isSelected ? "selected" : ""
              }`;
              return (
                <button
                  key={t.tripId}
                  type="button"
                  className={pillCls}
                  onClick={() => onSelectTrip(t.tripId)}
                  disabled={busy}
                >
                  <span className="mono">{t.transferStationCode}</span>
                  <span>{t.incomingTrain.split(" ")[0]} → {t.connectingTrain.split(" ")[0]}</span>
                  <span className="mono pill-status">{t.status}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
