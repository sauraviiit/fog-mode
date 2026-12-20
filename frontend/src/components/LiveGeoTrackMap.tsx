import { useEffect, useMemo, useState } from "react";
import { lokoService } from "../services/lokoService";
import type { LokoLiveStatus, LokoTrainRouteGeo } from "../types";
import { HonestyBadge } from "./HonestyBadge";

interface Props {
  trainNumber: string;
  transferStationCode: string;
  lokoStatus: LokoLiveStatus | null;
  passengerFix?: { lat: number; lon: number; speedKmh: number | null } | null;
  heightPx?: number;
}

export function LiveGeoTrackMap({
  trainNumber,
  transferStationCode,
  lokoStatus,
  passengerFix = null,
  heightPx = 220,
}: Props) {
  const [geo, setGeo] = useState<LokoTrainRouteGeo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!/^\d{4,5}$/.test(trainNumber)) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    lokoService
      .getTrainRouteGeo(trainNumber)
      .then((res) => {
        if (!cancelled) setGeo(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "GeoJSON route unavailable");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [trainNumber]);

  const projection = useMemo(() => {
    if (!geo || geo.lineCoords.length === 0) return null;

    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;

    for (const [lon, lat] of geo.lineCoords) {
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }

    const width = 400;
    const height = 240;
    const pad = 26;
    const spanLon = Math.max(0.05, maxLon - minLon);
    const spanLat = Math.max(0.05, maxLat - minLat);

    const project = (lon: number, lat: number): [number, number] => {
      const x = pad + ((lon - minLon) / spanLon) * (width - pad * 2);
      const y = height - pad - ((lat - minLat) / spanLat) * (height - pad * 2);
      return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
    };

    const polylinePoints = geo.lineCoords
      .map(([lon, lat]) => project(lon, lat).join(","))
      .join(" ");

    const stops = geo.points.filter((p) => p.isStop);
    const curPt =
      lokoStatus?.lat !== null &&
      lokoStatus?.lng !== null &&
      lokoStatus?.lat !== undefined &&
      lokoStatus?.lng !== undefined
        ? project(lokoStatus.lng, lokoStatus.lat)
        : (() => {
            const byCur = lokoStatus?.curStn
              ? geo.points.find((p) => p.code === lokoStatus.curStn)
              : undefined;
            const byHalt =
              !byCur && lokoStatus?.lastPassedHaltCode
                ? geo.points.find((p) => p.code === lokoStatus.lastPassedHaltCode)
                : undefined;
            const found = byCur ?? byHalt;
            return found ? project(found.lon, found.lat) : null;
          })();

    const passengerPt =
      passengerFix &&
      passengerFix.lon >= minLon - 1 &&
      passengerFix.lon <= maxLon + 1 &&
      passengerFix.lat >= minLat - 1 &&
      passengerFix.lat <= maxLat + 1
        ? project(passengerFix.lon, passengerFix.lat)
        : null;

    return { width, height, polylinePoints, stops, project, curPt, passengerPt };
  }, [geo, lokoStatus, passengerFix]);

  if (loading) {
    return (
      <div className="geo-map-placeholder mono" style={{ height: heightPx }}>
        Loading GeoJSON rail track for {trainNumber}...
      </div>
    );
  }

  if (error || !projection) {
    return (
      <div className="geo-map-placeholder mono" style={{ height: heightPx }}>
        {error || `No GeoJSON track geometry available for ${trainNumber}.`}
      </div>
    );
  }

  // Pick a clean subset of stop labels so they don't overlap
  const labelInterval = Math.max(1, Math.ceil(projection.stops.length / 7));

  return (
    <div className="geo-map-wrap">
      <svg
        viewBox={`0 0 ${projection.width} ${projection.height}`}
        className="geo-map-svg"
        style={{ height: heightPx }}
        role="img"
        aria-label={`Live GeoJSON railway track for train ${trainNumber}`}
      >
        {/* Subtle radar grid */}
        <line x1="0" y1="60" x2="400" y2="60" stroke="#1e293b" strokeWidth="1" />
        <line x1="0" y1="120" x2="400" y2="120" stroke="#1e293b" strokeWidth="1" />
        <line x1="0" y1="180" x2="400" y2="180" stroke="#1e293b" strokeWidth="1" />
        <line x1="100" y1="0" x2="100" y2="240" stroke="#1e293b" strokeWidth="1" />
        <line x1="200" y1="0" x2="200" y2="240" stroke="#1e293b" strokeWidth="1" />
        <line x1="300" y1="0" x2="300" y2="240" stroke="#1e293b" strokeWidth="1" />

        {/* Glow underlay */}
        <polyline
          fill="none"
          stroke="rgba(56, 189, 248, 0.25)"
          strokeWidth="6"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={projection.polylinePoints}
        />

        {/* Real GeoJSON rail track polyline */}
        <polyline
          fill="none"
          stroke="#38bdf8"
          strokeWidth="2.4"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={projection.polylinePoints}
        />

        {/* Station halt markers */}
        {projection.stops.map((st, idx) => {
          const [cx, cy] = projection.project(st.lon, st.lat);
          const isTransfer = st.code === transferStationCode;
          const isEdge = idx === 0 || idx === projection.stops.length - 1;
          const showLabel = isTransfer || isEdge || idx % labelInterval === 0;

          return (
            <g key={`${st.code}-${st.km}`}>
              <circle
                cx={cx}
                cy={cy}
                r={isTransfer ? 5.5 : 3.2}
                fill={isTransfer ? "#f59e0b" : "#f8fafc"}
                stroke="#0f172a"
                strokeWidth="1.2"
              />
              {showLabel && (
                <text
                  x={cx}
                  y={cy - 8}
                  textAnchor="middle"
                  fill={isTransfer ? "#fcd34d" : "#cbd5e1"}
                  fontSize="8.5"
                  fontFamily="ui-monospace, monospace"
                  fontWeight={isTransfer ? "700" : "500"}
                >
                  {st.code}
                </text>
              )}
            </g>
          );
        })}

        {/* Live train position radar marker */}
        {projection.curPt && (
          <g>
            <circle
              cx={projection.curPt[0]}
              cy={projection.curPt[1]}
              r="11"
              fill="rgba(34, 197, 94, 0.25)"
              stroke="#22c55e"
              strokeWidth="1.5"
            />
            <circle
              cx={projection.curPt[0]}
              cy={projection.curPt[1]}
              r="4.5"
              fill="#22c55e"
              stroke="#052e16"
              strokeWidth="1.2"
            />
            <text
              x={projection.curPt[0]}
              y={projection.curPt[1] + 18}
              textAnchor="middle"
              fill="#86efac"
              fontSize="8.5"
              fontFamily="ui-monospace, monospace"
              fontWeight="700"
            >
              🚆 {lokoStatus?.curStn || "LIVE"}
            </text>
          </g>
        )}

        {/* Passenger Device GPS marker (when within corridor) */}
        {projection.passengerPt && (
          <g>
            <circle
              cx={projection.passengerPt[0]}
              cy={projection.passengerPt[1]}
              r="4"
              fill="#38bdf8"
              stroke="#0f172a"
              strokeWidth="1.2"
            />
            <text
              x={projection.passengerPt[0]}
              y={projection.passengerPt[1] - 8}
              textAnchor="middle"
              fill="#7dd3fc"
              fontSize="7.5"
              fontFamily="ui-monospace, monospace"
              fontWeight="700"
            >
              YOU
            </text>
          </g>
        )}
      </svg>

      <div className="geo-map-footer mono">
        <span>
          {geo?.points.length ?? 0} nodes
          {lokoStatus?.distanceCoveredKm !== null && lokoStatus?.distanceCoveredKm !== undefined
            ? ` • ${lokoStatus.distanceCoveredKm} km`
            : ""}
          {lokoStatus?.delayMin ? ` • +${lokoStatus.delayMin}m` : ""}
          {` • Transfer: ${transferStationCode}`}
        </span>
        <HonestyBadge badge="LIVE" />
      </div>
    </div>
  );
}
