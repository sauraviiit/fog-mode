import { useState } from "react";
import logoImg from "../assets/logo.png";
import type { LiveFogUiInfo } from "../utils/fogWeather";

interface Props {
  fog: LiveFogUiInfo | null;
  onRefreshFog?: () => void;
}

export function TopAppBar({ fog, onRefreshFog }: Props) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const vis = fog?.visibilityMeters;
  const sev = fog?.fogSeverity ?? "CLEAR";
  const isDense = sev === "DENSE_FOG";
  const isMod = sev === "MODERATE_FOG";

  const pillCls = isDense
    ? "header-fog-pill dense"
    : isMod
      ? "header-fog-pill moderate"
      : "header-fog-pill clear";

  const pillIcon = isDense || isMod ? "🌫" : "⛅";
  const sevShort = isDense ? "DENSE FOG" : isMod ? "MOD FOG" : "CLEAR";
  const pillLabel =
    fog && vis !== null
      ? `${pillIcon} ${vis}m · ${sevShort}`
      : "⛅ Live Fog…";

  return (
    <>
      <header className="mobile-top-bar">
        <div className="app-brand-wrap">
          <img src={logoImg} alt="Fog Mode App Logo" className="app-logo-img" />
          <span className="app-brand-title">FOG MODE</span>
        </div>

        <button
          type="button"
          className={`${pillCls} mono`}
          onClick={() => setDrawerOpen(true)}
          title="Tap for live Open-Meteo visibility & temperature details"
          aria-label={`Live fog weather: ${pillLabel}`}
        >
          {pillLabel}
        </button>
      </header>

      {drawerOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Live Fog Telemetry"
          onClick={() => setDrawerOpen(false)}
        >
          <div className="fog-drawer-card" onClick={(e) => e.stopPropagation()}>
            <div className="fog-drawer-head">
              <div>
                <h3 className="fog-drawer-title mono">
                  {pillIcon} {fog?.stationCode || "CNB"} · {fog?.stationName || "Kanpur Central"}
                </h3>
                <span className="fog-drawer-src mono">
                  {fog?.weatherSource === "SIMULATED_OVERRIDE"
                    ? "SIMULATED OVERRIDE"
                    : "LIVE OPEN-METEO"}
                </span>
              </div>
              <button
                type="button"
                className="fog-drawer-close"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close fog details"
              >
                ×
              </button>
            </div>

            <div className="fog-drawer-grid">
              <div className="fog-drawer-stat">
                <span>VISIBILITY</span>
                <strong className="mono">
                  {vis !== null && vis !== undefined ? `${vis} m` : "--"}
                </strong>
              </div>
              <div className="fog-drawer-stat">
                <span>TEMPERATURE</span>
                <strong className="mono">
                  {fog?.temperatureC !== null && fog?.temperatureC !== undefined
                    ? `${Math.round(fog.temperatureC)}°C`
                    : "--"}
                </strong>
              </div>
              <div className="fog-drawer-stat">
                <span>FOG STATE</span>
                <strong className="mono">{sevShort}</strong>
              </div>
              <div className="fog-drawer-stat">
                <span>SPEED CAP</span>
                <strong className="mono">Max ~{fog?.speedCapKmh ?? 95} km/h</strong>
              </div>
            </div>

            <div className="fog-drawer-foot">
              <span className="mono">
                {fog?.fetchedAt
                  ? `Updated ${new Date(fog.fetchedAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}`
                  : "North India Winter Corridor"}
              </span>
              {onRefreshFog && (
                <button
                  type="button"
                  className="fog-drawer-refresh mono"
                  onClick={onRefreshFog}
                >
                  ↻ Refresh
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
