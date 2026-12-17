import { useEffect, useState } from "react";
import { DELHI_KANPUR_TRAIL } from "../data/delhiKanpurTrail";
import type { EvaluateTripPayload, GpsWaypoint, TripRecord } from "../types";
import { HonestyBadge } from "./HonestyBadge";

interface Props {
  trip: TripRecord;
  busy: boolean;
  onEvaluateWaypoint: (payload: EvaluateTripPayload) => Promise<void>;
}

export function GpsReplayDrawer({ trip, busy, onEvaluateWaypoint }: Props) {
  const [isOpen, setIsOpen] = useState(trip.mode === "GPS_REPLAY");
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [autoPlay, setAutoPlay] = useState(false);
  const [forceStale40Min, setForceStale40Min] = useState(false);

  useEffect(() => {
    if (trip.mode === "GPS_REPLAY") {
      setIsOpen(true);
    }
  }, [trip.mode]);

  async function runWaypoint(index: number) {
    const wp = DELHI_KANPUR_TRAIL[index];
    if (!wp) return;
    setCurrentIndex(index);
    await onEvaluateWaypoint({
      mode: "GPS_REPLAY",
      currentLat: wp.lat,
      currentLon: wp.lon,
      gpsSpeedKmh: wp.gpsSpeedKmh,
      reportedDelayMin: wp.reportedDelayMin,
      overrideVisibilityMeters: wp.overrideVisibilityMeters,
      lastApiUpdateAgeMin: forceStale40Min ? 40 : wp.defaultApiAgeMin,
    });
  }

  useEffect(() => {
    if (!autoPlay || busy) return;
    if (currentIndex >= DELHI_KANPUR_TRAIL.length - 1) {
      setAutoPlay(false);
      return;
    }
    const timer = window.setTimeout(() => {
      void runWaypoint(currentIndex + 1);
    }, 2200);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlay, busy, currentIndex, forceStale40Min]);

  const activeWaypoint: GpsWaypoint = DELHI_KANPUR_TRAIL[currentIndex] ?? DELHI_KANPUR_TRAIL[0];

  return (
    <section className="board-panel replay-drawer" aria-label="Delhi to Kanpur GPS Replay Drawer">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">
            DELHI (NDLS) → KANPUR (CNB) GPS REPLAY TRAIL ({DELHI_KANPUR_TRAIL.length} WAYPOINTS)
          </h2>
          <p className="panel-subtitle">
            Transparent replay coordinates &amp; fog overrides hitting your real AWS API + Step Functions
          </p>
        </div>
        <div className="drawer-header-right">
          <HonestyBadge badge="SIMULATED" />
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setIsOpen((v) => !v)}
          >
            {isOpen ? "HIDE TRAIL" : "OPEN TRAIL"}
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="replay-body">
          <div className="replay-controls">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void runWaypoint(currentIndex)}
            >
              RUN STEP {activeWaypoint.step}: {activeWaypoint.label.split(" ")[0]}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || currentIndex >= DELHI_KANPUR_TRAIL.length - 1}
              onClick={() => void runWaypoint(currentIndex + 1)}
            >
              NEXT WAYPOINT →
            </button>
            <button
              type="button"
              className={autoPlay ? "btn btn-ack" : "btn btn-secondary"}
              onClick={() => setAutoPlay((p) => !p)}
              disabled={busy && !autoPlay}
            >
              {autoPlay ? "PAUSE AUTO-PLAY" : "AUTO-PLAY TRAIL"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => {
                setAutoPlay(false);
                void runWaypoint(8);
              }}
            >
              JUMP TO STEP 9 (DENSE FOG + 40m STALE)
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => {
                setAutoPlay(false);
                setCurrentIndex(0);
              }}
            >
              RESET
            </button>

            <label className="checkbox-inline mono">
              <input
                type="checkbox"
                checked={forceStale40Min}
                onChange={(e) => setForceStale40Min(e.target.checked)}
              />
              FORCE 40m STALE API GAP
            </label>
          </div>

          <div className="table-wrap">
            <table className="board-table replay-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>WAYPOINT</th>
                  <th>COORDS</th>
                  <th>SPEED</th>
                  <th>VISIBILITY</th>
                  <th>DELAY</th>
                  <th>API AGE</th>
                  <th>ACTION</th>
                </tr>
              </thead>
              <tbody>
                {DELHI_KANPUR_TRAIL.map((wp, idx) => {
                  const isCurrent = idx === currentIndex;
                  const apiAge = forceStale40Min ? 40 : wp.defaultApiAgeMin;
                  return (
                    <tr key={wp.step} className={isCurrent ? "row-active" : ""}>
                      <td className="mono">{wp.step}</td>
                      <td>
                        <div>{wp.label}</div>
                        <div className="table-sub">{wp.note}</div>
                      </td>
                      <td className="mono">
                        {wp.lat.toFixed(3)}, {wp.lon.toFixed(3)}
                      </td>
                      <td className="mono">{wp.gpsSpeedKmh} km/h</td>
                      <td className={`mono ${wp.overrideVisibilityMeters < 200 ? "text-red" : wp.overrideVisibilityMeters < 600 ? "text-amber" : ""}`}>
                        {wp.overrideVisibilityMeters} m
                      </td>
                      <td className="mono">+{wp.reportedDelayMin}m</td>
                      <td className={`mono ${apiAge >= 30 ? "text-amber" : ""}`}>{apiAge}m</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-mini"
                          disabled={busy}
                          onClick={() => {
                            setAutoPlay(false);
                            void runWaypoint(idx);
                          }}
                        >
                          SEND
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
