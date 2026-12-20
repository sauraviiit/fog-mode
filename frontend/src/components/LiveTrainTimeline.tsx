import { useEffect, useState } from "react";
import { lokoService } from "../services/lokoService";
import { trainService } from "../services/trainService";
import type { LokoGeoPoint, LokoLiveStatus, LokoScheduleStop, Station } from "../types";
import { HonestyBadge } from "./HonestyBadge";
import { LiveGeoTrackMap } from "./LiveGeoTrackMap";

interface Props {
  trainLabel: string;
  transferStationCode: string;
  reportedDelayMin?: number;
  lokoStatus: LokoLiveStatus | null;
  passengerFix?: { lat: number; lon: number; speedKmh: number | null } | null;
  stations: Station[];
  onRefreshStatus?: () => Promise<void>;
}

const KNOWN_STATION_NAMES: Record<string, string> = {
  NDLS: "New Delhi",
  DLI: "Old Delhi Jn",
  ANVT: "Anand Vihar Terminal",
  GZB: "Ghaziabad Jn",
  ALJN: "Aligarh Jn",
  TDL: "Tundla Jn",
  ETW: "Etawah Jn",
  CNB: "Kanpur Central",
  LKO: "Lucknow Charbagh",
  PRYJ: "Prayagraj Junction",
  MJA: "Meja Road",
  MZP: "Mirzapur",
  DDU: "Pt. Deen Dayal Upadhyaya Jn",
  BXR: "Buxar",
  ARA: "Ara Jn",
  PNBE: "Patna Junction",
  GWL: "Gwalior Junction",
  AGC: "Agra Cantt",
  ASN: "Asansol Jn",
  HWH: "Howrah Jn",
  DHN: "Dhanbad Jn",
  GAYA: "Gaya Jn",
  BJU: "Barauni Jn",
  JMP: "Jamalpur Junction",
  CSB: "Shivaji Bridge",
};

function format12h(hhmm?: string): string {
  if (!hhmm || hhmm === "--:--") return "---";
  const parts = hhmm.split(":");
  if (parts.length < 2) return hhmm;
  const h24 = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h24) || !Number.isFinite(m)) return hhmm;
  const suffix = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, "0")}:${String(m).padStart(2, "0")} ${suffix}`;
}

function formatDayBanner(dateStr?: string, dayNum = 1): string {
  if (!dateStr) return `Day ${dayNum}`;
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) {
    return `Day ${dayNum} - ${dateStr}`;
  }
  const month = parsed.toLocaleString("en-US", { month: "short" });
  const day = parsed.getDate();
  const weekday = parsed.toLocaleString("en-US", { weekday: "short" });
  return `Day ${dayNum} - ${month} ${day}, ${weekday}`;
}

function formatRelativeAge(iso?: string): string {
  if (!iso) return "just now";
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return iso;
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  return `${hrs}h ${diffMin % 60}m ago`;
}

export function LiveTrainTimeline({
  trainLabel,
  transferStationCode,
  reportedDelayMin = 0,
  lokoStatus,
  passengerFix = null,
  stations,
  onRefreshStatus,
}: Props) {
  const [isExpandedModal, setIsExpandedModal] = useState(false);
  const [viewMode, setViewMode] = useState<"timeline" | "map">("timeline");
  const [showIntermediate, setShowIntermediate] = useState(false);
  const [geoPoints, setGeoPoints] = useState<LokoGeoPoint[]>([]);
  const [refreshBusy, setRefreshBusy] = useState(false);
  const trainNumber = trainLabel.trim().split(/\s+/)[0];

  const stationNameMap = new Map<string, string>(Object.entries(KNOWN_STATION_NAMES));
  for (const s of stations) {
    stationNameMap.set(s.code, s.name);
  }
  for (const gp of geoPoints) {
    if (gp.code && gp.name) stationNameMap.set(gp.code, gp.name);
  }

  // Load intermediate stations when user toggles "Non-stops" or while tracking a non-stop curStn
  useEffect(() => {
    if (!/^\d{4,5}$/.test(trainNumber)) return;
    if (!showIntermediate && !lokoStatus?.curStn) return;
    let cancelled = false;
    lokoService
      .getTrainRouteGeo(trainNumber)
      .then((res) => {
        if (!cancelled) setGeoPoints(res.points);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [trainNumber, showIntermediate, lokoStatus?.curStn]);

  // Auto-refresh live train status every 35s while expanded modal is open
  useEffect(() => {
    if (!isExpandedModal || !onRefreshStatus) return;
    const id = window.setInterval(() => {
      void onRefreshStatus();
    }, 35_000);
    return () => window.clearInterval(id);
  }, [isExpandedModal, onRefreshStatus]);

  async function handleManualRefresh() {
    if (!onRefreshStatus) return;
    setRefreshBusy(true);
    try {
      await onRefreshStatus();
    } finally {
      setRefreshBusy(false);
    }
  }

  let stops: LokoScheduleStop[] = lokoStatus?.daysSchedule ?? [];
  const isLive = Boolean(lokoStatus && lokoStatus.daysSchedule.length > 0);
  const rawCurCode = lokoStatus?.curStn || "";
  let anchorHaltCode = lokoStatus?.lastPassedHaltCode || rawCurCode;

  if (stops.length === 0) {
    const pre = trainService.findScheduleByLabel(trainLabel);
    if (pre) {
      stops = pre.stops.map((st, idx) => ({
        station_code: st.stationCode,
        station_name: st.stationName,
        sno: idx,
        stops: true,
        distance: st.distanceKm,
        platform: String((idx % 4) + 1),
        sch_arrival_time: st.arrive,
        actual_arrival_time: st.arrive,
        sch_departure_time: st.depart,
        actual_departure_time: st.depart,
        sch_arrival_date: `Day ${st.dayOffset + 1}`,
        delay_in_arrival: reportedDelayMin || pre.simulatedProgress?.delayMin || 0,
        delay_in_departure: reportedDelayMin || pre.simulatedProgress?.delayMin || 0,
      }));
      anchorHaltCode = pre.simulatedProgress?.currentStationCode || pre.stops[0]?.stationCode || "";
    }
  }

  if (stops.length === 0) {
    return (
      <div className="tl-empty-inline">
        Live route stops unavailable for {trainLabel}. Try refreshing or checking Loko API.
      </div>
    );
  }

  const isStarted = lokoStatus
    ? lokoStatus.hasDeparted || lokoStatus.runningStatus === "running"
    : true;
  const isCompleted =
    lokoStatus?.runningStatus === "end" ||
    lokoStatus?.runningStatus === "completed" ||
    lokoStatus?.runningStatus === "arrived";

  // Locate anchor halt accurately (falls back to lastPassedHaltCode when curStn is a passing station)
  let curIdx = stops.findIndex((s) => s.station_code === rawCurCode);
  if (curIdx < 0 && anchorHaltCode) {
    curIdx = stops.findIndex((s) => s.station_code === anchorHaltCode);
  }
  if (curIdx < 0) {
    curIdx = isCompleted ? stops.length - 1 : 0;
  }

  const currentHalt = stops[curIdx];
  const nextHaltIdx =
    lokoStatus?.nextStn
      ? stops.findIndex((s) => s.station_code === lokoStatus.nextStn)
      : curIdx + 1 < stops.length
        ? curIdx + 1
        : -1;
  const nextHalt = nextHaltIdx >= 0 ? stops[nextHaltIdx] : null;
  const isPassingNonStop = Boolean(rawCurCode && rawCurCode !== currentHalt.station_code);
  const isInTransit = Boolean(
    isStarted &&
      !isCompleted &&
      nextHalt &&
      nextHalt.station_code !== currentHalt.station_code &&
      (lokoStatus?.departedCurStn || isPassingNonStop)
  );

  const curDelayMin = lokoStatus?.delayMin ?? reportedDelayMin ?? 0;
  const curName =
    stationNameMap.get(rawCurCode) ||
    currentHalt.station_name ||
    stationNameMap.get(currentHalt.station_code) ||
    rawCurCode ||
    currentHalt.station_code;
  const haltName =
    currentHalt.station_name || stationNameMap.get(currentHalt.station_code) || currentHalt.station_code;
  const nextName = nextHalt
    ? nextHalt.station_name || stationNameMap.get(nextHalt.station_code) || nextHalt.station_code
    : "";

  const distCovered =
    lokoStatus?.distanceCoveredKm !== null && lokoStatus?.distanceCoveredKm !== undefined
      ? lokoStatus.distanceCoveredKm
      : Math.round(Number(currentHalt.distance) || 0);
  const aheadOfHaltKm = Math.max(0, Math.round(distCovered - (Number(currentHalt.distance) || 0)));
  const toNextHaltKm = nextHalt
    ? Math.max(0, Math.round((Number(nextHalt.distance) || 0) - distCovered))
    : 0;

  let liveHeadline = "";
  if (!isStarted && lokoStatus?.runningStatus === "not_started") {
    liveHeadline = `Not started yet • Departs ${stops[0].station_code} at ${format12h(
      stops[0].sch_departure_time
    )}${lokoStatus.startDate ? ` (${lokoStatus.startDate})` : ""}`;
  } else if (isCompleted) {
    liveHeadline = `Arrived at Destination ${stops[stops.length - 1].station_code}`;
  } else if (isInTransit && nextHalt) {
    liveHeadline = isPassingNonStop
      ? `Crossed ${currentHalt.station_code} • Passing ${curName} (${rawCurCode}) • ${toNextHaltKm} km to ${nextHalt.station_code}`
      : `Departed ${haltName} (${currentHalt.station_code})${
          aheadOfHaltKm > 0 ? ` • ${aheadOfHaltKm} km ahead` : ""
        } • ${toNextHaltKm} km to ${nextHalt.station_code}`;
  } else {
    liveHeadline = `At ${haltName} (${currentHalt.station_code})${
      currentHalt.platform ? ` • PF ${currentHalt.platform}` : ""
    }`;
  }

  const uniqueDates = Array.from(
    new Set(stops.map((s) => s.sch_arrival_date).filter(Boolean))
  ) as string[];
  const activeStopDate = stops[curIdx]?.sch_arrival_date || uniqueDates[0];
  const activeDayNumber = activeStopDate
    ? Math.max(1, uniqueDates.indexOf(activeStopDate) + 1)
    : 1;
  const headerDateLabel = formatDayBanner(activeStopDate, activeDayNumber);

  // Compact preview centers around active position (1 previous stop -> next 2-3 stops)
  const compactStart = isCompleted
    ? Math.max(0, stops.length - 4)
    : Math.max(0, curIdx - 1);
  const compactStops = stops.slice(compactStart, compactStart + 4);

  function buildMapsUrl(stop: LokoScheduleStop): string {
    const stObj = stations.find((s) => s.code === stop.station_code);
    if (stObj) {
      return `https://www.google.com/maps/dir/?api=1&destination=${stObj.lat},${stObj.lon}`;
    }
    const label = stationNameMap.get(stop.station_code) || `${stop.station_code} Railway Station`;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      label + " Railway Station"
    )}`;
  }

  function renderLiveWimtBanner() {
    return (
      <div className="wimt-live-banner">
        <div className="wimt-live-top">
          <span className="wimt-live-pos">
            <span className="live-pulse-dot" aria-hidden="true" />
            <strong>{liveHeadline}</strong>
          </span>
          <span
            className={`mono wimt-delay-chip ${
              curDelayMin >= 20 ? "late" : curDelayMin > 0 ? "slight" : "ontime"
            }`}
          >
            {curDelayMin > 0 ? `+${curDelayMin}m late` : "On Time"}
          </span>
        </div>

        <div className="wimt-live-sub mono">
          <span>
            {distCovered} km covered
            {nextHalt
              ? ` • Next: ${nextHalt.station_code} (${format12h(
                  nextHalt.actual_arrival_time || nextHalt.sch_arrival_time
                )})`
              : ""}
          </span>
          <span>
            Updated {lokoStatus?.lastUpdatedText || formatRelativeAge(lokoStatus?.lastUpdateIsoDate)}
          </span>
        </div>
      </div>
    );
  }

  function renderTimelineBody(list: LokoScheduleStop[], scrollMaxHeight: string) {
    return (
      <>
        {renderLiveWimtBanner()}

        <div className="timeline-black-header">
          <span>Arrival</span>
          <span className="tl-day-label">{headerDateLabel}</span>
          <span>Departure</span>
        </div>

        <div className="timeline-scroll-area" style={{ maxHeight: scrollMaxHeight }}>
          {list.map((stop, idx) => {
            const stopGlobalIdx = stops.indexOf(stop);
            const isAtHaltNow = !isInTransit && stopGlobalIdx === curIdx;
            const isTransferTarget = stop.station_code === transferStationCode;
            const isPassed = isCompleted || stopGlobalIdx < curIdx || (isInTransit && stopGlobalIdx === curIdx);

            const schArr = format12h(stop.sch_arrival_time);
            const actArr = format12h(stop.actual_arrival_time || stop.sch_arrival_time);
            const schDep =
              stopGlobalIdx === stops.length - 1 ? "---" : format12h(stop.sch_departure_time);
            const actDep =
              stopGlobalIdx === stops.length - 1
                ? "---"
                : format12h(stop.actual_departure_time || stop.sch_departure_time);

            const arrDelayed =
              stop.delay_in_arrival > 0 || (actArr !== schArr && actArr !== "---");
            const depDelayed =
              stop.delay_in_departure > 0 || (actDep !== schDep && actDep !== "---");

            const displayName =
              stop.station_name ||
              stationNameMap.get(stop.station_code) ||
              stop.station_code;
            const kmNum = Math.round(Number(stop.distance) || 0);
            const kmText = `${kmNum} km`;
            const isLastVisible = idx === list.length - 1;

            const nextStopInList = !isLastVisible ? list[idx + 1] : null;
            const showInTransitAfterThis =
              isInTransit &&
              stopGlobalIdx === curIdx &&
              nextHalt &&
              nextStopInList;

            const intermediateNodes =
              showIntermediate && nextStopInList && geoPoints.length > 0
                ? geoPoints.filter(
                    (gp) =>
                      !gp.isStop &&
                      gp.km > Number(stop.distance || 0) &&
                      gp.km < Number(nextStopInList.distance || 0)
                  )
                : [];

            return (
              <div key={`${stop.station_code}-${stop.sno}`}>
                <div
                  className={`tl-stop-row ${isAtHaltNow ? "tl-row-current" : ""} ${
                    isTransferTarget ? "tl-row-target" : ""
                  }`}
                >
                  <div className="tl-time-col">
                    <span className="tl-sch-time">{schArr}</span>
                    <span className={arrDelayed ? "tl-act-time delayed" : "tl-act-time ontime"}>
                      {actArr}
                    </span>
                  </div>

                  <div className="tl-track-col" aria-hidden="true">
                    <div
                      className={`tl-track-line ${isPassed ? "passed" : ""} ${
                        isLastVisible && !showInTransitAfterThis ? "last" : ""
                      }`}
                    />
                    {isAtHaltNow ? (
                      <span className="tl-train-marker" title="Train Currently Here">
                        🚆
                      </span>
                    ) : (
                      <span className={`tl-dot ${isPassed ? "passed" : ""}`} />
                    )}
                  </div>

                  <div className="tl-station-col">
                    <div className="tl-station-name-row">
                      <span className="tl-station-name">{displayName}</span>
                      <span className="tl-station-code mono">({stop.station_code})</span>
                      {isTransferTarget && (
                        <span className="tl-target-badge mono">TRANSFER</span>
                      )}
                    </div>

                    <div className="tl-station-sub">
                      <span>{kmText}</span>
                      {stop.platform && (
                        <span className="tl-platform-pill">Platform {stop.platform} ✎</span>
                      )}
                    </div>

                    {(isAtHaltNow || isTransferTarget) && (
                      <div className="tl-directions-wrap">
                        <a
                          className="tl-directions-btn"
                          href={buildMapsUrl(stop)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <span aria-hidden="true">📍</span>
                          <span>Get directions</span>
                        </a>
                      </div>
                    )}
                  </div>

                  <div className="tl-time-col tl-time-right">
                    <span className="tl-sch-time">{schDep}</span>
                    <span
                      className={
                        actDep === "---"
                          ? "tl-act-time neutral"
                          : depDelayed
                            ? "tl-act-time delayed"
                            : "tl-act-time ontime"
                      }
                    >
                      {actDep}
                    </span>
                  </div>
                </div>

                {/* Live In-Transit Train Indicator right on the blue rail line */}
                {showInTransitAfterThis && (
                  <div className="tl-transit-row">
                    <div className="tl-time-col" />
                    <div className="tl-track-col" aria-hidden="true">
                      <div className="tl-track-line passed" />
                      <span className="tl-train-marker transit-pulse" title="Live Train Position">
                        🚆
                      </span>
                    </div>
                    <div className="tl-transit-card">
                      <div className="tl-transit-title">
                        <strong>
                          {isPassingNonStop
                            ? `Passing ${curName} (${rawCurCode})`
                            : `En route to ${nextName} (${nextHalt.station_code})`}
                        </strong>
                        <span className="mono">{distCovered} km</span>
                      </div>
                      <div className="tl-transit-sub mono">
                        {toNextHaltKm > 0 ? `${toNextHaltKm} km left to ${nextHalt.station_code}` : "Approaching next halt"}{" "}
                        • ETA {format12h(nextHalt.actual_arrival_time || nextHalt.sch_arrival_time)}
                      </div>
                    </div>
                    <div className="tl-time-col tl-time-right" />
                  </div>
                )}

                {/* Optional intermediate non-stopping stations (like Where is My Train) */}
                {intermediateNodes.map((gp) => {
                  const isPassingThis = gp.code === rawCurCode;
                  return (
                    <div
                      key={`int-${gp.code}-${gp.km}`}
                      className={`tl-intermediate-row ${isPassingThis ? "current" : ""}`}
                    >
                      <div className="tl-time-col" />
                      <div className="tl-track-col" aria-hidden="true">
                        <div className={`tl-track-line ${gp.km <= distCovered ? "passed" : ""}`} />
                        <span className="tl-dot-sm" />
                      </div>
                      <div className="tl-intermediate-label">
                        <span>{gp.name}</span>
                        <span className="mono">
                          ({gp.code}) • {Math.round(gp.km)} km
                        </span>
                      </div>
                      <div className="tl-time-col tl-time-right" />
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </>
    );
  }

  return (
    <>
      <div className="timeline-card timeline-inline-inset" aria-label="Inline Live Train Timeline">
        <div className="timeline-meta-bar">
          <div className="tl-meta-left">
            <span className="mono tl-train-title">{lokoStatus?.trainName || trainLabel}</span>
            <HonestyBadge badge={isLive ? "LIVE" : "PRELOADED"} />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
            {onRefreshStatus && (
              <button
                type="button"
                className="tl-mode-btn mono"
                disabled={refreshBusy}
                onClick={() => void handleManualRefresh()}
                title="Refresh Live Location"
              >
                {refreshBusy ? "..." : "↻ LIVE"}
              </button>
            )}
            <button
              type="button"
              className={`tl-mode-btn mono ${viewMode === "timeline" ? "active" : ""}`}
              onClick={() => setViewMode("timeline")}
            >
              LIST
            </button>
            <button
              type="button"
              className={`tl-mode-btn mono ${viewMode === "map" ? "active" : ""}`}
              onClick={() => setViewMode("map")}
            >
              MAP
            </button>
            <button
              type="button"
              className="tl-expand-btn mono"
              onClick={() => setIsExpandedModal(true)}
            >
              ⤢ EXPAND
            </button>
          </div>
        </div>

        {viewMode === "map" ? (
          <LiveGeoTrackMap
            trainNumber={trainNumber}
            transferStationCode={transferStationCode}
            lokoStatus={lokoStatus}
            passengerFix={passengerFix}
            heightPx={220}
          />
        ) : (
          renderTimelineBody(compactStops, "260px")
        )}
      </div>

      {isExpandedModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Expanded Live Train Timeline"
        >
          <div className="modal-sheet modal-timeline-sheet">
            <div className="modal-header">
              <div>
                <h2 className="modal-title mono">{lokoStatus?.trainName || trainLabel}</h2>
                <p className="modal-subtitle">
                  {stops.length} halts • Live at {curName} ({rawCurCode || currentHalt.station_code})
                </p>
              </div>
              <button
                type="button"
                className="modal-close-btn"
                aria-label="Close expanded timeline"
                onClick={() => setIsExpandedModal(false)}
              >
                ×
              </button>
            </div>

            <div className="modal-slot-tabs" style={{ paddingBottom: 8, alignItems: "center" }}>
              <button
                type="button"
                className={viewMode === "timeline" ? "slot-tab active" : "slot-tab"}
                onClick={() => setViewMode("timeline")}
              >
                LIVE TIMELINE
              </button>
              <button
                type="button"
                className={viewMode === "map" ? "slot-tab active" : "slot-tab"}
                onClick={() => setViewMode("map")}
              >
                GEOJSON TRACK MAP
              </button>
              {viewMode === "timeline" && (
                <button
                  type="button"
                  className={showIntermediate ? "tf-pill active" : "tf-pill"}
                  onClick={() => setShowIntermediate((v) => !v)}
                >
                  {showIntermediate ? "Hide non-stops" : "+ Non-stops"}
                </button>
              )}
              {onRefreshStatus && (
                <button
                  type="button"
                  className="tf-pill"
                  disabled={refreshBusy}
                  onClick={() => void handleManualRefresh()}
                >
                  {refreshBusy ? "Updating..." : "↻ Refresh"}
                </button>
              )}
            </div>

            {viewMode === "map" ? (
              <LiveGeoTrackMap
                trainNumber={trainNumber}
                transferStationCode={transferStationCode}
                lokoStatus={lokoStatus}
                passengerFix={passengerFix}
                heightPx={340}
              />
            ) : (
              renderTimelineBody(stops, "66dvh")
            )}
          </div>
        </div>
      )}
    </>
  );
}
