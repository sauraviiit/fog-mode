import { useCallback, useEffect, useState } from "react";
import { DecisionBanner } from "./components/DecisionBanner";
import { GpsReplayDrawer } from "./components/GpsReplayDrawer";
import { TelemetryStrip } from "./components/TelemetryStrip";
import { TripSetupPanel } from "./components/TripSetupPanel";
import { VoiceAndRescuePanel } from "./components/VoiceAndRescuePanel";
import {
  ackTrip,
  createTrip,
  evaluateTrip,
  fetchStations,
  getConfiguredApiUrl,
  getTrip,
  isApiConfigured,
  listTrips,
} from "./services/apiClient";
import { locationService } from "./services/locationService";
import { storageService } from "./services/storageService";
import type {
  CreateTripPayload,
  EscalationInfo,
  EvaluateTripPayload,
  Station,
  TripRecord,
} from "./types";

export function App() {
  const [stations, setStations] = useState<Station[]>([]);
  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [activeTrip, setActiveTrip] = useState<TripRecord | null>(null);
  const [lastEscalation, setLastEscalation] = useState<EscalationInfo | null>(null);
  const [gpsAccuracyMeters, setGpsAccuracyMeters] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const apiConfigured = isApiConfigured();
  const apiUrl = getConfiguredApiUrl();

  const refreshActiveTrip = useCallback(async (tripId: string) => {
    const res = await getTrip(tripId);
    setActiveTrip(res.trip);
    setTrips((prev) => {
      const exists = prev.some((t) => t.tripId === res.trip.tripId);
      if (!exists) return [res.trip, ...prev];
      return prev.map((t) => (t.tripId === res.trip.tripId ? res.trip : t));
    });
  }, []);

  const refreshTripsList = useCallback(async () => {
    const res = await listTrips();
    setTrips(res.trips);
    return res.trips;
  }, []);

  useEffect(() => {
    if (!apiConfigured) return;

    let cancelled = false;
    async function boot() {
      setBusy(true);
      setErrorMsg(null);
      try {
        const [stationsRes, tripsRes] = await Promise.all([fetchStations(), listTrips()]);
        if (cancelled) return;
        setStations(stationsRes.stations);
        setTrips(tripsRes.trips);

        const storedId = storageService.getActiveTripId();
        if (storedId) {
          try {
            const tripRes = await getTrip(storedId);
            if (!cancelled) {
              setActiveTrip(tripRes.trip);
            }
          } catch {
            if (!cancelled && tripsRes.trips[0]) {
              setActiveTrip(tripsRes.trips[0]);
              storageService.setActiveTripId(tripsRes.trips[0].tripId);
            }
          }
        } else if (tripsRes.trips[0]) {
          setActiveTrip(tripsRes.trips[0]);
          storageService.setActiveTripId(tripsRes.trips[0].tripId);
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "Failed to load Fog Mode board");
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    }

    void boot();
    return () => {
      cancelled = true;
    };
  }, [apiConfigured]);

  // If Step Functions was just triggered, poll once after 3.5s so Polly URL renders automatically
  useEffect(() => {
    if (!lastEscalation?.triggered || !activeTrip?.tripId) return;
    const tripId = activeTrip.tripId;
    const timer = window.setTimeout(() => {
      void refreshActiveTrip(tripId);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [lastEscalation, activeTrip?.tripId, refreshActiveTrip]);

  async function handleCreateTrip(payload: CreateTripPayload) {
    setBusy(true);
    setErrorMsg(null);
    setStatusNote(null);
    try {
      const finalPayload = { ...payload };
      if (payload.mode === "LIVE" && locationService.isSupported()) {
        try {
          const fix = await locationService.getCurrentPosition();
          finalPayload.currentLat = fix.lat;
          finalPayload.currentLon = fix.lon;
          if (fix.speedKmh !== null) finalPayload.gpsSpeedKmh = fix.speedKmh;
          setGpsAccuracyMeters(fix.accuracyMeters);
        } catch (geoErr) {
          setStatusNote(
            `${geoErr instanceof Error ? geoErr.message : "GPS unavailable"} Evaluated with live station weather.`
          );
        }
      }

      const res = await createTrip(finalPayload);
      storageService.addSavedTripId(res.trip.tripId);
      storageService.setActiveTripId(res.trip.tripId);
      setActiveTrip(res.trip);
      setLastEscalation(res.escalation);
      await refreshTripsList();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to create trip");
    } finally {
      setBusy(false);
    }
  }

  async function handleSelectTrip(tripId: string) {
    setBusy(true);
    setErrorMsg(null);
    setStatusNote(null);
    try {
      await refreshActiveTrip(tripId);
      storageService.setActiveTripId(tripId);
      setLastEscalation(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load trip");
    } finally {
      setBusy(false);
    }
  }

  async function handleEvaluateLive() {
    if (!activeTrip) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusNote(null);
    try {
      const payload: EvaluateTripPayload = {
        mode: activeTrip.mode,
        reportedDelayMin: activeTrip.reportedDelayMin ?? 0,
        lastApiUpdateAgeMin: 0,
      };

      if (activeTrip.mode === "LIVE") {
        try {
          const fix = await locationService.getCurrentPosition();
          payload.currentLat = fix.lat;
          payload.currentLon = fix.lon;
          if (fix.speedKmh !== null) payload.gpsSpeedKmh = fix.speedKmh;
          setGpsAccuracyMeters(fix.accuracyMeters);
        } catch (geoErr) {
          setStatusNote(
            `${geoErr instanceof Error ? geoErr.message : "GPS fix skipped"} Evaluated with live Open-Meteo weather.`
          );
        }
      }

      const res = await evaluateTrip(activeTrip.tripId, payload);
      setActiveTrip(res.trip);
      setLastEscalation(res.escalation);
      setTrips((prev) => prev.map((t) => (t.tripId === res.trip.tripId ? res.trip : t)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Evaluation failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleEvaluateWaypoint(payload: EvaluateTripPayload) {
    if (!activeTrip) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusNote(null);
    setGpsAccuracyMeters(null);
    try {
      const res = await evaluateTrip(activeTrip.tripId, payload);
      setActiveTrip(res.trip);
      setLastEscalation(res.escalation);
      setTrips((prev) => prev.map((t) => (t.tripId === res.trip.tripId ? res.trip : t)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Replay evaluation failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleAcknowledge(completeTrip: boolean) {
    if (!activeTrip) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await ackTrip(activeTrip.tripId, completeTrip);
      setActiveTrip(res.trip);
      await refreshTripsList();
      setStatusNote(
        completeTrip
          ? "Trip acknowledged and marked COMPLETED (removed from 15m EventBridge poll)."
          : "Alert acknowledged — backup escalation timer cancelled."
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Acknowledge failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand-block">
          <span className="brand-mark mono">FOG MODE</span>
          <span className="brand-sub">NORTH INDIA RAIL CONNECTION RISK BOARD</span>
        </div>
        <div className="api-status mono">
          <span className={apiConfigured ? "dot dot-green" : "dot dot-red"} />
          <span>{apiConfigured ? apiUrl : "VITE_API_URL NOT SET"}</span>
        </div>
      </header>

      <main className="board-container">
        {!apiConfigured && (
          <section className="config-alert" role="alert">
            <h2 className="mono">BACKEND API URL NOT CONFIGURED</h2>
            <p>
              Set <code className="mono">VITE_API_URL</code> to your deployed AWS HTTP API URL (from{" "}
              <code className="mono">sam deploy</code> output <code className="mono">ApiUrl</code>) in{" "}
              <code className="mono">frontend/.env.local</code> or AWS Amplify Environment Variables, then rebuild.
            </p>
          </section>
        )}

        {errorMsg && (
          <div className="alert-strip alert-error" role="alert">
            <span className="mono">ERROR:</span> {errorMsg}
          </div>
        )}

        {statusNote && (
          <div className="alert-strip alert-info" role="status">
            <span className="mono">INFO:</span> {statusNote}
          </div>
        )}

        <TripSetupPanel
          stations={stations}
          trips={trips}
          activeTrip={activeTrip}
          busy={busy}
          onCreateTrip={handleCreateTrip}
          onSelectTrip={handleSelectTrip}
          onRefreshTrips={async () => {
            setBusy(true);
            setErrorMsg(null);
            try {
              await refreshTripsList();
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : "Refresh failed");
            } finally {
              setBusy(false);
            }
          }}
        />

        {activeTrip && (
          <>
            <DecisionBanner
              trip={activeTrip}
              escalation={lastEscalation}
              busy={busy}
              onAcknowledge={handleAcknowledge}
              onEvaluateLive={handleEvaluateLive}
            />

            <TelemetryStrip trip={activeTrip} gpsAccuracyMeters={gpsAccuracyMeters} />

            <VoiceAndRescuePanel
              trip={activeTrip}
              busy={busy}
              onRefreshTrip={() => refreshActiveTrip(activeTrip.tripId)}
            />

            <GpsReplayDrawer
              trip={activeTrip}
              busy={busy}
              onEvaluateWaypoint={handleEvaluateWaypoint}
            />
          </>
        )}
      </main>
    </div>
  );
}

export default App;
