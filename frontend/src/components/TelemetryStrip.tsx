import type { HonestyBadge as HonestyBadgeType, TripRecord } from "../types";
import { HonestyBadge } from "./HonestyBadge";

interface Props {
  trip: TripRecord;
  gpsAccuracyMeters: number | null;
}

export function TelemetryStrip({ trip, gpsAccuracyMeters }: Props) {
  const weather = trip.weather;
  const evalData = trip.lastEvaluation;
  const buffer = evalData?.bufferBreakdown;

  const weatherBadge: HonestyBadgeType =
    weather?.honestyBadge ?? (weather?.weatherSource === "SIMULATED_OVERRIDE" ? "SIMULATED" : "LIVE");

  const physicsBadge: HonestyBadgeType =
    trip.physicsBadge ?? evalData?.physicsBadge ?? "PRELOADED";

  const staleBadge: HonestyBadgeType =
    trip.mode === "GPS_REPLAY" ? "SIMULATED" : "LIVE";

  const visibilityDisplay =
    weather?.visibilityMeters !== undefined ? `${weather.visibilityMeters} m` : "—";
  const tempDisplay =
    weather?.temperatureC !== null && weather?.temperatureC !== undefined
      ? `${weather.temperatureC} °C`
      : "N/A";

  const distanceDisplay =
    trip.remainingDistanceKm !== null && trip.remainingDistanceKm !== undefined
      ? `${trip.remainingDistanceKm} km`
      : "No GPS fix";
  const speedDisplay =
    trip.effectiveSpeedKmh !== null && trip.effectiveSpeedKmh !== undefined
      ? `${trip.effectiveSpeedKmh} km/h`
      : "Static fallback";

  return (
    <section className="telemetry-grid" aria-label="Telemetry Strip">
      {/* 1. Visibility & Temperature */}
      <article className="telemetry-card">
        <div className="card-top">
          <span className="card-label">VISIBILITY &amp; TEMP</span>
          <HonestyBadge badge={weatherBadge} />
        </div>
        <div className="card-value mono">{visibilityDisplay}</div>
        <div className="card-meta mono">
          <span>{weather?.fogSeverity ?? "CLEAR"}</span>
          <span>TEMP: {tempDisplay}</span>
        </div>
        <p className="card-footnote">
          Source: {weather?.weatherSource ?? "Pending"}
          {weather?.cached ? " (DynamoDB 7m cache)" : ""}
        </p>
      </article>

      {/* 2. Remaining Distance & Speed */}
      <article className="telemetry-card">
        <div className="card-top">
          <span className="card-label">DISTANCE &amp; SPEED</span>
          <HonestyBadge badge={physicsBadge} />
        </div>
        <div className="card-value mono">{distanceDisplay}</div>
        <div className="card-meta mono">
          <span>EFF SPEED: {speedDisplay}</span>
          <span>FOG PENALTY: +{trip.fogPenaltyMin ?? 0}m</span>
        </div>
        <p className="card-footnote">
          Physics: {trip.physicsSource ?? "STATIC_FOG_FALLBACK"}
          {gpsAccuracyMeters !== null ? ` (±${gpsAccuracyMeters}m GPS)` : ""}
        </p>
      </article>

      {/* 3. Platform Buffer Math */}
      <article className="telemetry-card">
        <div className="card-top">
          <span className="card-label">PLATFORM WALK BUFFER</span>
          <HonestyBadge badge="PRELOADED" />
        </div>
        <div className="card-value mono">{trip.platformBufferMin ?? 15} min</div>
        <div className="card-meta mono">
          <span>WALK: {buffer?.maxWalkMeters ?? "—"}m</span>
          <span>PACE: {buffer?.walkSpeedMps ?? "—"} m/s</span>
        </div>
        <p className="card-footnote">
          {buffer
            ? `ceil((${buffer.maxWalkMeters}m / ${buffer.walkSpeedMps}) / 60 + ${buffer.exitAndBridgeMin}m FOB)`
            : "Preloaded station platform & bridge geometry"}
        </p>
      </article>

      {/* 4. Last API Update Age & Stale Drift */}
      <article className="telemetry-card">
        <div className="card-top">
          <span className="card-label">API TELEMETRY AGE</span>
          <HonestyBadge badge={staleBadge} />
        </div>
        <div className={`card-value mono ${trip.staleDataWarning ? "text-amber" : ""}`}>
          {trip.lastApiUpdateAgeMin ?? 0} min
        </div>
        <div className="card-meta mono">
          <span>DELAY: +{trip.reportedDelayMin ?? 0}m</span>
          <span>DRIFT: +{trip.staleDriftMin ?? 0}m</span>
        </div>
        <p className="card-footnote">
          {trip.staleDataWarning
            ? "STALE DATA WARNING (>=30m): extra fog drift applied."
            : "Telemetry fresh (<30m threshold)."}
        </p>
      </article>
    </section>
  );
}
