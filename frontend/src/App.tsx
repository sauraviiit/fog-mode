import { useCallback, useEffect, useRef, useState } from "react";
import { BottomNav } from "./components/BottomNav";
import { PredictBookingPanel } from "./components/PredictBookingPanel";
import { ProfilePanel } from "./components/ProfilePanel";
import {
  StationAlertSetupModal,
  type AlertTrainSeed,
} from "./components/StationAlertSetupModal";
import { StationArrivalAlertPanel } from "./components/StationArrivalAlertPanel";
import { TopAppBar } from "./components/TopAppBar";
import {
  dateTimeToEpochMin,
  formatShortDate,
} from "./components/TrainPickerModal";
import { TrainSearchCard } from "./components/TrainSearchCard";
import { TripBoardTable } from "./components/TripBoardTable";
import {
  createTrip,
  deleteTrip,
  evaluateTrip,
  fetchStations,
  getLiveTrainTelemetry,
  getTrip,
  isApiConfigured,
  listTrips,
} from "./services/apiClient";
import { audioService } from "./services/audioService";
import { locationService, type LocationFix } from "./services/locationService";
import { getTodayIsoDate, lokoService } from "./services/lokoService";
import {
  storageService,
  type AlertTrainConfig,
  type RecentActivityItem,
  type UserPreferences,
} from "./services/storageService";
import type {
  AppTab,
  CreateTripPayload,
  EscalationInfo,
  LokoLiveStatus,
  PeerTrainTelemetry,
  PickedTrainLeg,
  Station,
  TripRecord,
} from "./types";
import {
  fetchLiveOpenMeteoFog,
  resolveHubTarget,
  weatherSnapshotToUiInfo,
  type LiveFogUiInfo,
} from "./utils/fogWeather";

function computeGapMinutes(leg1: PickedTrainLeg, leg2: PickedTrainLeg): number {
  if (leg1.arriveEpochSec && leg2.departEpochSec) {
    const diff = Math.round((leg2.departEpochSec - leg1.arriveEpochSec) / 60);
    if (diff >= 10 && diff <= 720) return diff;
  }
  const arr1EpochMin = dateTimeToEpochMin(leg1.arriveDate || leg1.travelDate, leg1.arriveTime);
  const dep2EpochMin = dateTimeToEpochMin(leg2.travelDate, leg2.departTime);
  if (arr1EpochMin !== null && dep2EpochMin !== null) {
    const diff = dep2EpochMin - arr1EpochMin;
    if (diff >= 1) return Math.min(720, Math.max(10, diff));
  }
  const match1 = leg1.arriveTime.match(/^(\d{2}):(\d{2})$/);
  const match2 = leg2.departTime.match(/^(\d{2}):(\d{2})$/);
  if (match1 && match2) {
    const m1 = Number(match1[1]) * 60 + Number(match1[2]);
    let m2 = Number(match2[1]) * 60 + Number(match2[2]);
    if (m2 < m1) m2 += 1440;
    const diff = m2 - m1;
    if (diff >= 1) return Math.min(720, Math.max(10, diff));
  }
  return 45;
}

function isTrain2StrictlyAfterTrain1(
  leg1: PickedTrainLeg,
  leg2: PickedTrainLeg,
  fallbackDate: string
): boolean {
  if (leg1.arriveTime === "--:--" || leg2.departTime === "--:--") return true;
  const arr1 = dateTimeToEpochMin(
    leg1.arriveDate || leg1.travelDate || fallbackDate,
    leg1.arriveTime
  );
  const dep2 = dateTimeToEpochMin(leg2.travelDate || fallbackDate, leg2.departTime);
  if (arr1 !== null && dep2 !== null) {
    return dep2 > arr1;
  }
  return true;
}

function areLegsConnected(leg1: PickedTrainLeg, leg2: PickedTrainLeg): boolean {
  const end1 = (leg1.toCode || "").trim().toUpperCase();
  const start2 = (leg2.fromCode || "").trim().toUpperCase();
  if (!end1 || !start2) return true;
  return end1 === start2;
}

export function App() {
  const [activeTab, setActiveTab] = useState<AppTab>("my_train");
  const [stations, setStations] = useState<Station[]>([]);
  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [activeTrip, setActiveTrip] = useState<TripRecord | null>(null);

  // Dual-slot draft state: user picks Train 1 then Train 2 -> taps ✓ to create Trip Profile
  const [draftTrain1, setDraftTrain1] = useState<PickedTrainLeg | null>(null);
  const [draftTrain2, setDraftTrain2] = useState<PickedTrainLeg | null>(null);
  const [directOnlySkipped, setDirectOnlySkipped] = useState(false);
  const [targetSlot, setTargetSlot] = useState<"train1" | "train2">("train1");
  const [predictSeed, setPredictSeed] = useState<{
    leg1: PickedTrainLeg;
    leg2: PickedTrainLeg | null;
    signal: number;
  } | null>(null);
  const [tripAlertSeeds, setTripAlertSeeds] = useState<AlertTrainSeed[] | null>(null);
  const [travelDate, setTravelDate] = useState<string>(() =>
    storageService.getTravelDate(getTodayIsoDate())
  );
  const [modalOpenSignal, setModalOpenSignal] = useState(0);

  const [peerTelemetry, setPeerTelemetry] = useState<PeerTrainTelemetry | null>(null);
  const [lokoStatus1, setLokoStatus1] = useState<LokoLiveStatus | null>(null);
  const [lokoStatus2, setLokoStatus2] = useState<LokoLiveStatus | null>(null);
  const [lastEscalation, setLastEscalation] = useState<EscalationInfo | null>(null);
  const [lastFix, setLastFix] = useState<LocationFix | null>(null);
  const [recentItems, setRecentItems] = useState<RecentActivityItem[]>(() =>
    storageService.getRecentActivity()
  );
  const [prefs, setPrefs] = useState<UserPreferences>(() => storageService.getPreferences());
  const [busy, setBusy] = useState(false);
  const [tripCreatedMessage, setTripCreatedMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [fetchedFog, setFetchedFog] = useState<LiveFogUiInfo | null>(null);

  const searchTopRef = useRef<HTMLDivElement | null>(null);
  const lastAutoPlayedUrlRef = useRef<string | null>(null);
  const lastWatchEvalMsRef = useRef<number>(0);
  const apiConfigured = isApiConfigured();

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

  const fogHubTarget = resolveHubTarget(
    (!draftTrain1 && !draftTrain2 ? activeTrip?.transferStationCode : undefined) ||
      draftTrain1?.transferStationCode ||
      draftTrain1?.toCode ||
      draftTrain2?.fromCode ||
      activeTrip?.transferStationCode ||
      "CNB",
    stations
  );

  const refreshLiveFog = useCallback(
    async (forceRefresh = false) => {
      try {
        const info = await fetchLiveOpenMeteoFog(
          fogHubTarget.code,
          fogHubTarget.name,
          fogHubTarget.lat,
          fogHubTarget.lon,
          forceRefresh
        );
        setFetchedFog(info);
      } catch {
        // Ignore transient weather fetch errors
      }
    },
    [fogHubTarget.code, fogHubTarget.name, fogHubTarget.lat, fogHubTarget.lon]
  );

  useEffect(() => {
    void refreshLiveFog(false);
  }, [refreshLiveFog]);

  const displayFog: LiveFogUiInfo | null =
    !draftTrain1 && !draftTrain2 && activeTrip?.weather
      ? weatherSnapshotToUiInfo(
          activeTrip.weather,
          activeTrip.transferStationCode || fogHubTarget.code,
          activeTrip.transferStationName || fogHubTarget.name,
          fogHubTarget.lat,
          fogHubTarget.lon
        )
      : fetchedFog;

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
            if (!cancelled) setActiveTrip(tripRes.trip);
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

  const isSavedTrip = Boolean(activeTrip) && !draftTrain1 && !draftTrain2;
  const activeTrain1Num =
    (isSavedTrip && activeTrip?.incomingTrain
      ? activeTrip.incomingTrain.trim().split(/\s+/)[0]
      : "") || draftTrain1?.trainNumber || "";
  const activeTrain2Num =
    isSavedTrip && activeTrip && activeTrip.connectingTrain !== "Direct Journey"
      ? activeTrip.connectingTrain.trim().split(/\s+/)[0]
      : "";

  // Fetch peer telemetry + Loko live status for Train 1 & Train 2 + 45s auto-refresh
  const refreshLiveStatuses = useCallback(
    async (forceRefresh = false) => {
      const jobs: Array<Promise<void>> = [];
      if (/^\d{4,5}$/.test(activeTrain1Num)) {
        jobs.push(
          lokoService
            .getLiveTrainStatus(activeTrain1Num, undefined, { forceRefresh })
            .then((st) => setLokoStatus1(st))
            .catch(() => {})
        );
      }
      if (/^\d{4,5}$/.test(activeTrain2Num)) {
        jobs.push(
          lokoService
            .getLiveTrainStatus(activeTrain2Num, undefined, { forceRefresh })
            .then((st) => setLokoStatus2(st))
            .catch(() => {})
        );
      }
      await Promise.all(jobs);
    },
    [activeTrain1Num, activeTrain2Num]
  );

  useEffect(() => {
    if (!/^\d{4,5}$/.test(activeTrain1Num)) {
      setPeerTelemetry(null);
      setLokoStatus1(null);
      return;
    }
    let cancelled = false;

    if (apiConfigured) {
      getLiveTrainTelemetry(activeTrain1Num)
        .then((res) => {
          if (!cancelled) setPeerTelemetry(res.found ? res.telemetry : null);
        })
        .catch(() => {
          if (!cancelled) setPeerTelemetry(null);
        });
    }

    lokoService
      .getLiveTrainStatus(activeTrain1Num)
      .then((st) => {
        if (!cancelled) setLokoStatus1(st);
      })
      .catch(() => {
        if (!cancelled) setLokoStatus1(null);
      });

    return () => {
      cancelled = true;
    };
  }, [apiConfigured, activeTrain1Num, activeTrip?.tripId, activeTrip?.lastEvaluatedAt]);

  // Fetch Loko live status for Train 2
  useEffect(() => {
    if (!/^\d{4,5}$/.test(activeTrain2Num)) {
      setLokoStatus2(null);
      return;
    }
    let cancelled = false;
    lokoService
      .getLiveTrainStatus(activeTrain2Num)
      .then((st) => {
        if (!cancelled) setLokoStatus2(st);
      })
      .catch(() => {
        if (!cancelled) setLokoStatus2(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTrain2Num, activeTrip?.tripId]);

  useEffect(() => {
    if (activeTab !== "my_train") return;
    if (!/^\d{4,5}$/.test(activeTrain1Num) && !/^\d{4,5}$/.test(activeTrain2Num)) return;
    const id = window.setInterval(() => {
      void refreshLiveStatuses(true);
    }, 45_000);
    return () => window.clearInterval(id);
  }, [activeTab, activeTrain1Num, activeTrain2Num, refreshLiveStatuses]);

  // Continuous background GPS watch when LIVE trip mode OR Station Arrival Alerts is enabled
  useEffect(() => {
    const shouldEvalBackend = Boolean(
      apiConfigured &&
        isSavedTrip &&
        activeTrip &&
        activeTrip.mode === "LIVE" &&
        !activeTrip.tripCompleted
    );
    if (!shouldEvalBackend && !(prefs.stationAlertEnabled && prefs.gpsAlertSourceEnabled)) {
      return;
    }

    const watchId = locationService.watchPosition((fix) => {
      setLastFix(fix);
      if (!shouldEvalBackend || !activeTrip) return;

      const tripId = activeTrip.tripId;
      const now = Date.now();
      if (now - lastWatchEvalMsRef.current < 60_000) return;
      lastWatchEvalMsRef.current = now;

      evaluateTrip(tripId, {
        mode: "LIVE",
        currentLat: fix.lat,
        currentLon: fix.lon,
        gpsSpeedKmh: fix.speedKmh ?? undefined,
        reportedDelayMin: lokoStatus1?.delayMin ?? activeTrip.reportedDelayMin ?? 0,
        lastApiUpdateAgeMin: 0,
        shareTrainTelemetry: prefs.shareTrainTelemetry,
      })
        .then((res) => {
          setActiveTrip(res.trip);
          setLastEscalation(res.escalation);
          setTrips((prev) => prev.map((t) => (t.tripId === res.trip.tripId ? res.trip : t)));
        })
        .catch(() => {
          // Silent background poll retry on next interval
        });
    });

    return () => {
      locationService.stopWatch(watchId);
    };
  }, [
    apiConfigured,
    isSavedTrip,
    activeTrip,
    lokoStatus1?.delayMin,
    prefs.shareTrainTelemetry,
    prefs.stationAlertEnabled,
    prefs.gpsAlertSourceEnabled,
  ]);

  useEffect(() => {
    if (!lastEscalation?.triggered || !activeTrip?.tripId) return;
    const tripId = activeTrip.tripId;
    const timer = window.setTimeout(() => {
      void refreshActiveTrip(tripId);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [lastEscalation, activeTrip?.tripId, refreshActiveTrip]);

  useEffect(() => {
    const url = activeTrip?.pollyAudioUrl;
    if (
      url &&
      prefs.voiceAlertsEnabled &&
      prefs.autoPlayVoiceAlert &&
      url !== lastAutoPlayedUrlRef.current
    ) {
      lastAutoPlayedUrlRef.current = url;
      void audioService.playUrl(url);
    }
  }, [activeTrip?.pollyAudioUrl, prefs.voiceAlertsEnabled, prefs.autoPlayVoiceAlert]);

  function handleUpdatePrefs(next: UserPreferences) {
    setPrefs(next);
    storageService.savePreferences(next);
  }

  function handleChangeTravelDate(dateIso: string) {
    setTravelDate(dateIso);
    storageService.setTravelDate(dateIso);
  }

  async function handleCreateTrip(
    payload: CreateTripPayload,
    legsToPersist?: { leg1: PickedTrainLeg; leg2?: PickedTrainLeg | null }
  ) {
    setBusy(true);
    setErrorMsg(null);
    setStatusNote(null);
    setTripCreatedMessage(null);
    try {
      // Non-blocking: reuse already-sampled GPS fix so + Add never stalls for 10s
      const finalPayload = { ...payload };
      if (payload.mode === "LIVE" && lastFix && finalPayload.currentLat === undefined) {
        finalPayload.currentLat = lastFix.lat;
        finalPayload.currentLon = lastFix.lon;
        if (lastFix.speedKmh !== null) finalPayload.gpsSpeedKmh = lastFix.speedKmh;
      }

      const res = await createTrip(finalPayload);
      storageService.addSavedTripId(res.trip.tripId);
      storageService.setActiveTripId(res.trip.tripId);
      if (legsToPersist) {
        storageService.saveTripLegs(res.trip.tripId, {
          leg1: legsToPersist.leg1,
          leg2: legsToPersist.leg2 ?? null,
          profileName: `TRIP ${trips.length + 1}`,
        });
      }
      const leg1Code = legsToPersist?.leg1
        ? `${legsToPersist.leg1.trainNumber}`
        : res.trip.incomingTrain.split(/\s+/)[0];
      const leg2Code = legsToPersist?.leg2
        ? `${legsToPersist.leg2.trainNumber}`
        : res.trip.connectingTrain !== "Direct Journey"
          ? res.trip.connectingTrain.split(/\s+/)[0]
          : "";
      const routeTitle = leg2Code ? `${leg1Code} → ${leg2Code}` : res.trip.incomingTrain;
      const updatedRecent = storageService.pushRecentActivity({
        id: `trip:${res.trip.tripId}`,
        kind: "TRIP",
        title: routeTitle,
        subtitle: `${legsToPersist?.leg1?.fromCode || res.trip.transferStationCode} → ${
          legsToPersist?.leg2?.toCode || legsToPersist?.leg1?.toCode || res.trip.transferStationCode
        }`,
        meta: `${res.trip.status.replace("_", " ")} • ${res.trip.scheduledGapMin}m gap`,
        savedAt: new Date().toISOString(),
        tripId: res.trip.tripId,
      });
      setRecentItems(updatedRecent);
      setDraftTrain1(null);
      setDraftTrain2(null);
      setDirectOnlySkipped(false);
      setActiveTrip(res.trip);
      setLastEscalation(res.escalation);
      setTripCreatedMessage("✓ Profile updated");
      await refreshTripsList();
      setTargetSlot("train1");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save trip");
    } finally {
      setBusy(false);
    }
  }

  function handlePickTrainLeg(slot: "train1" | "train2", leg: PickedTrainLeg) {
    setErrorMsg(null);
    setStatusNote(null);
    setTripCreatedMessage(null);

    if (slot === "train2" && draftTrain1) {
      if (!areLegsConnected(draftTrain1, leg)) {
        setErrorMsg(
          `Train 2 Start Station (${leg.fromCode}) must match Train 1 End Station (${draftTrain1.toCode}).`
        );
        return;
      }
      if (!isTrain2StrictlyAfterTrain1(draftTrain1, leg, travelDate)) {
        const t1Date = formatShortDate(
          draftTrain1.arriveDate || draftTrain1.travelDate || travelDate
        );
        const t2Date = formatShortDate(leg.travelDate || travelDate);
        setErrorMsg(
          `Train 2 time (${t2Date} ${leg.departTime}) must be greater than Train 1 arrival (${t1Date} ${draftTrain1.arriveTime}).`
        );
        return;
      }
    }

    setActiveTrip(null);

    if (slot === "train1") {
      setDraftTrain1(leg);
      setDirectOnlySkipped(false);
      if (
        draftTrain2 &&
        (!areLegsConnected(leg, draftTrain2) ||
          !isTrain2StrictlyAfterTrain1(leg, draftTrain2, travelDate))
      ) {
        setDraftTrain2(null);
      }
      // Automatically open Train 2 selection prompt inside the modal
      setTargetSlot("train2");
    } else {
      setDirectOnlySkipped(false);
      setDraftTrain2(leg);
      if (!draftTrain1) {
        setTargetSlot("train1");
      }
    }
  }

  function handlePickConnectingPair(
    leg1: PickedTrainLeg,
    leg2: PickedTrainLeg,
    autoSave = false
  ) {
    setErrorMsg(null);
    setTripCreatedMessage(null);
    setActiveTrip(null);
    setDirectOnlySkipped(false);
    setTargetSlot("train1");

    setDraftTrain1(leg1);
    setDraftTrain2(leg2);

    if (autoSave) {
      void handleCreateTrip(
        {
          incomingTrain: leg1.label,
          connectingTrain: leg2.label,
          transferStationCode:
            leg1.transferStationCode || leg2.transferStationCode || "CNB",
          scheduledGapMin: computeGapMinutes(leg1, leg2),
          travelerType: prefs.travelerType,
          primaryContact: prefs.primaryContact,
          backupContact: prefs.backupContact,
          mode: prefs.mode,
          reportedDelayMin: leg1.delayMin,
          currentLat: leg1.lat,
          currentLon: leg1.lon,
        },
        { leg1, leg2 }
      );
      return;
    }
  }

  function handleSendToPredict(leg1: PickedTrainLeg, leg2: PickedTrainLeg | null) {
    setPredictSeed({ leg1, leg2, signal: Date.now() });
    setActiveTab("predict");
  }

  function handleConfirmTripAlertSetup(configs: AlertTrainConfig[]) {
    const nextMap = { ...(prefs.alertTrainConfigs ?? {}) };
    const nextEnabled = { ...(prefs.enabledAlertTrains ?? {}) };
    const addedSet = new Set(configs.map((c) => c.trainNumber));
    const nextDismissed = (prefs.dismissedAlertTrains ?? []).filter((n) => !addedSet.has(n));
    let updatedRecent = storageService.getRecentActivity();
    for (const c of configs) {
      nextMap[c.trainNumber] = c;
      nextEnabled[c.trainNumber] = true;
      updatedRecent = storageService.pushRecentActivity({
        id: `alert:${c.trainNumber}`,
        kind: "ALERT",
        title: `${c.trainNumber} ${c.trainName}`,
        subtitle: `${c.fromCode || "---"} → ${c.toCode || "---"}`,
        meta: `${c.selectedStationCodes.length} stop alert${c.selectedStationCodes.length === 1 ? "" : "s"}`,
        savedAt: new Date().toISOString(),
        trainNumber: c.trainNumber,
      });
    }
    setRecentItems(updatedRecent);
    handleUpdatePrefs({
      ...prefs,
      stationAlertEnabled: true,
      enabledAlertTrains: nextEnabled,
      alertTrainConfigs: nextMap,
      dismissedAlertTrains: nextDismissed,
    });
    setTripAlertSeeds(null);
    setActiveTab("alert");
  }

  function handleSkipTrain2() {
    setDirectOnlySkipped(true);
    setDraftTrain2(null);
    setTargetSlot("train1");
  }

  async function handleSaveDraftTrip() {
    if (!draftTrain1) return;
    if (!draftTrain2 && !directOnlySkipped) return;

    if (draftTrain2) {
      if (!areLegsConnected(draftTrain1, draftTrain2)) {
        setErrorMsg(
          `Profile cannot be created: Train 1 End (${draftTrain1.toCode}) must equal Train 2 Start (${draftTrain2.fromCode}).`
        );
        return;
      }
      if (!isTrain2StrictlyAfterTrain1(draftTrain1, draftTrain2, travelDate)) {
        setErrorMsg("Train 2 departure time must be strictly after Train 1 arrival time.");
        return;
      }
    }

    await handleCreateTrip(
      {
        incomingTrain: draftTrain1.label,
        connectingTrain: draftTrain2 ? draftTrain2.label : "Direct Journey",
        transferStationCode:
          draftTrain1.transferStationCode || draftTrain2?.transferStationCode || "CNB",
        scheduledGapMin: draftTrain2 ? computeGapMinutes(draftTrain1, draftTrain2) : 60,
        travelerType: prefs.travelerType,
        primaryContact: prefs.primaryContact,
        backupContact: prefs.backupContact,
        mode: prefs.mode,
        reportedDelayMin: draftTrain1.delayMin,
        currentLat: draftTrain1.lat,
        currentLon: draftTrain1.lon,
      },
      { leg1: draftTrain1, leg2: draftTrain2 }
    );
  }

  async function handleSelectTrip(tripId: string) {
    setBusy(true);
    setErrorMsg(null);
    setStatusNote(null);
    setTripCreatedMessage(null);
    try {
      setDraftTrain1(null);
      setDraftTrain2(null);
      await refreshActiveTrip(tripId);
      storageService.setActiveTripId(tripId);
      setLastEscalation(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load trip");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteTrip(tripId: string) {
    setBusy(true);
    setErrorMsg(null);
    try {
      await deleteTrip(tripId);
      storageService.removeSavedTripId(tripId);
      storageService.removeTripLegs(tripId);
      setRecentItems(storageService.removeRecentByTripId(tripId));
      const remaining = trips.filter((t) => t.tripId !== tripId);
      setTrips(remaining);
      if (activeTrip?.tripId === tripId) {
        const nextTrip = remaining[0] ?? null;
        setActiveTrip(nextTrip);
        storageService.setActiveTripId(nextTrip?.tripId ?? null);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to delete trip");
    } finally {
      setBusy(false);
    }
  }

  function handleClearDraftTrip() {
    setDraftTrain1(null);
    setDraftTrain2(null);
    setDirectOnlySkipped(false);
    setTargetSlot("train1");
    setErrorMsg(null);
    setStatusNote(null);
  }

  function handleOpenSelectSlot(slot: "train1" | "train2") {
    // If editing Train 1 or Train 2 on an already-saved trip, convert it into draft slots first
    if (activeTrip && !draftTrain1 && !draftTrain2) {
      const saved = storageService.getTripLegs(activeTrip.tripId);
      const existing1: PickedTrainLeg = saved?.leg1 ?? {
        trainNumber: activeTrip.incomingTrain.split(" ")[0],
        trainName: activeTrip.incomingTrain.split(" ").slice(1).join(" "),
        label: activeTrip.incomingTrain,
        fromCode: "",
        toCode: activeTrip.transferStationCode,
        transferStationCode: activeTrip.transferStationCode,
        arriveTime: "--:--",
        departTime: "--:--",
        delayMin: activeTrip.reportedDelayMin ?? 0,
      };
      setDraftTrain1(existing1);
      if (saved?.leg2) {
        setDraftTrain2(saved.leg2);
      } else if (activeTrip.connectingTrain !== "Direct Journey") {
        setDraftTrain2({
          trainNumber: activeTrip.connectingTrain.split(" ")[0],
          trainName: activeTrip.connectingTrain.split(" ").slice(1).join(" "),
          label: activeTrip.connectingTrain,
          fromCode: activeTrip.transferStationCode,
          toCode: "",
          transferStationCode: activeTrip.transferStationCode,
          arriveTime: "--:--",
          departTime: "--:--",
          delayMin: 0,
        });
      }
      setActiveTrip(null);
    }
    setTargetSlot(slot);
    setModalOpenSignal((n) => n + 1);
  }

  const topRecentItems: RecentActivityItem[] = (() => {
    if (recentItems.length > 0) return recentItems.slice(0, 2);
    const fallback: RecentActivityItem[] = [];
    for (const t of trips.slice(0, 2)) {
      const legs = storageService.getTripLegs(t.tripId);
      const t1 = legs?.leg1?.trainNumber || t.incomingTrain.split(/\s+/)[0];
      const t2 =
        legs?.leg2?.trainNumber ||
        (t.connectingTrain !== "Direct Journey" ? t.connectingTrain.split(/\s+/)[0] : "");
      fallback.push({
        id: `trip:${t.tripId}`,
        kind: "TRIP",
        title: t2 ? `${t1} → ${t2}` : t.incomingTrain,
        subtitle: `${legs?.leg1?.fromCode || t.transferStationCode} → ${
          legs?.leg2?.toCode || legs?.leg1?.toCode || t.transferStationCode
        }`,
        meta: `${t.status.replace("_", " ")} • ${t.scheduledGapMin}m gap`,
        savedAt: t.createdAt,
        tripId: t.tripId,
      });
    }
    if (fallback.length < 2) {
      for (const cfg of Object.values(prefs.alertTrainConfigs ?? {})) {
        if (fallback.length >= 2) break;
        fallback.push({
          id: `alert:${cfg.trainNumber}`,
          kind: "ALERT",
          title: `${cfg.trainNumber} ${cfg.trainName}`,
          subtitle: `${cfg.fromCode || "---"} → ${cfg.toCode || "---"}`,
          meta: `${cfg.selectedStationCodes.length} stop alerts`,
          savedAt: new Date().toISOString(),
          trainNumber: cfg.trainNumber,
        });
      }
    }
    return fallback.slice(0, 2);
  })();

  return (
    <div className="mobile-viewport-bg">
      <div className="mobile-app-frame">
        <TopAppBar fog={displayFog} onRefreshFog={() => void refreshLiveFog(true)} />

        <main className="mobile-main-scroll">
          {!apiConfigured && (
            <section className="config-alert" role="alert">
              <h2 className="mono">BACKEND API URL NOT CONFIGURED</h2>
              <p>
                Set <code className="mono">VITE_API_URL</code> in{" "}
                <code className="mono">frontend/.env</code> or Amplify environment variables, then
                rebuild.
              </p>
            </section>
          )}

          {errorMsg && (
            <div className="alert-strip alert-error" role="alert">
              <span className="mono">ERROR:</span> {errorMsg}
            </div>
          )}

          {statusNote && activeTab !== "my_train" && (
            <div className="alert-strip alert-info" role="status">
              <span className="mono">INFO:</span> {statusNote}
            </div>
          )}

          {activeTab === "my_train" && (
            <div ref={searchTopRef} className="tab-stack">
              <TrainSearchCard
                stations={stations}
                busy={busy}
                travelerType={prefs.travelerType}
                mode={prefs.mode}
                primaryContact={prefs.primaryContact}
                backupContact={prefs.backupContact}
                targetSlot={targetSlot}
                travelDate={travelDate}
                onChangeTravelDate={handleChangeTravelDate}
                modalOpenSignal={modalOpenSignal}
                suggestedFromForTrain2={
                  draftTrain1?.toCode ||
                  draftTrain1?.transferStationCode ||
                  activeTrip?.transferStationCode
                }
                train1Constraint={
                  draftTrain1
                    ? {
                        arriveDate:
                          draftTrain1.arriveDate || draftTrain1.travelDate || travelDate,
                        arriveTime: draftTrain1.arriveTime,
                        requiredFromCode:
                          draftTrain1.toCode || draftTrain1.transferStationCode || undefined,
                        label: draftTrain1.label,
                      }
                    : null
                }
                onBeginTopSearch={() => setTargetSlot("train1")}
                onSkipTrain2={handleSkipTrain2}
                onPickTrainLeg={handlePickTrainLeg}
                onPickConnectingPair={(leg1, leg2) => handlePickConnectingPair(leg1, leg2, true)}
                onAddTrip={handleCreateTrip}
              />

              <TripBoardTable
                trips={trips}
                activeTrip={activeTrip}
                savedLegs={activeTrip ? storageService.getTripLegs(activeTrip.tripId) : null}
                draftTrain1={draftTrain1}
                draftTrain2={draftTrain2}
                directOnlySkipped={directOnlySkipped}
                tripCreatedMessage={tripCreatedMessage}
                peerTelemetry={peerTelemetry}
                lokoStatus1={lokoStatus1}
                lokoStatus2={lokoStatus2}
                passengerFix={lastFix}
                stations={stations}
                busy={busy}
                onSelectTrip={handleSelectTrip}
                onDeleteTrip={handleDeleteTrip}
                onOpenSelectSlot={handleOpenSelectSlot}
                onSaveDraftTrip={handleSaveDraftTrip}
                onClearDraft={handleClearDraftTrip}
                voiceAlertEnabled={Boolean(prefs.tripVoiceAlertEnabled)}
                fog={displayFog}
                onToggleVoiceAlert={() =>
                  handleUpdatePrefs({
                    ...prefs,
                    tripVoiceAlertEnabled: !prefs.tripVoiceAlertEnabled,
                  })
                }
                onSendToPredict={handleSendToPredict}
                onOpenTripAlertSetup={(seeds) => setTripAlertSeeds(seeds)}
                onRefreshLive={() => refreshLiveStatuses(true)}
              />

              <section className="recent-section" aria-label="Recent saved trips and alerts">
                <h3 className="recent-heading">RECENT</h3>
                <div className="recent-cards-grid">
                  {topRecentItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="recent-card"
                      onClick={() => {
                        if (item.kind === "TRIP" && item.tripId) {
                          void handleSelectTrip(item.tripId);
                        } else if (item.kind === "ALERT") {
                          setActiveTab("alert");
                        }
                      }}
                    >
                      <span
                        className={`recent-card-kind mono ${
                          item.kind === "ALERT" ? "kind-alert" : "kind-trip"
                        }`}
                      >
                        {item.kind}
                      </span>
                      <span className="recent-card-title">{item.title}</span>
                      <span className="recent-card-sub mono">{item.subtitle}</span>
                      <span className="recent-card-meta mono">{item.meta}</span>
                    </button>
                  ))}
                  {Array.from({ length: Math.max(0, 2 - topRecentItems.length) }).map((_, idx) => (
                    <div key={`empty-${idx}`} className="recent-card recent-card-empty">
                      <span className="recent-card-kind mono">RECENT #{topRecentItems.length + idx + 1}</span>
                      <span className="recent-card-title">No saved item yet</span>
                      <span className="recent-card-meta mono">Save a Trip or Alert</span>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {activeTab === "predict" && (
            <div className="tab-stack">
              <PredictBookingPanel
                stations={stations}
                seedPair={predictSeed}
                onUsePairInBoard={(leg1, leg2) => {
                  handlePickConnectingPair(leg1, leg2, false);
                  setActiveTab("my_train");
                }}
              />
            </div>
          )}

          {activeTab === "alert" && (
            <div className="tab-stack">
              <StationArrivalAlertPanel
                activeTrip={activeTrip}
                trips={trips}
                stations={stations}
                draftTrain1={draftTrain1}
                draftTrain2={draftTrain2}
                lokoStatus1={lokoStatus1}
                lokoStatus2={lokoStatus2}
                lastFix={lastFix}
                prefs={prefs}
                onUpdatePrefs={handleUpdatePrefs}
                onAlertConfigsChanged={() => setRecentItems(storageService.getRecentActivity())}
              />
            </div>
          )}

          {activeTab === "profile" && (
            <div className="tab-stack">
              <ProfilePanel
                prefs={prefs}
                apiConfigured={apiConfigured}
                onUpdatePrefs={handleUpdatePrefs}
              />
            </div>
          )}
        </main>

        <BottomNav
          activeTab={activeTab}
          onChangeTab={setActiveTab}
          alertStatus={activeTrip?.status}
        />

        <StationAlertSetupModal
          isOpen={Boolean(tripAlertSeeds)}
          stations={stations}
          initialTrains={tripAlertSeeds}
          existingConfigs={prefs.alertTrainConfigs ?? {}}
          onClose={() => setTripAlertSeeds(null)}
          onConfirm={handleConfirmTripAlertSetup}
        />
      </div>
    </div>
  );
}

export default App;
