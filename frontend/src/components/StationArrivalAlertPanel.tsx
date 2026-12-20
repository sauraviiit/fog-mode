import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { audioService, spellDigitsIndividually } from "../services/audioService";
import { haversineMeters, type LocationFix } from "../services/locationService";
import { lokoService } from "../services/lokoService";
import {
  storageService,
  type AlertTrainConfig,
  type UserPreferences,
} from "../services/storageService";
import type { LokoGeoPoint, LokoLiveStatus, PickedTrainLeg, Station, TripRecord } from "../types";
import { HonestyBadge } from "./HonestyBadge";
import {
  StationAlertSetupModal,
  type AlertTrainSeed,
} from "./StationAlertSetupModal";
import { formatTime12h } from "./TrainPickerModal";

interface Props {
  activeTrip: TripRecord | null;
  trips?: TripRecord[];
  stations: Station[];
  draftTrain1: PickedTrainLeg | null;
  draftTrain2?: PickedTrainLeg | null;
  lokoStatus1: LokoLiveStatus | null;
  lokoStatus2: LokoLiveStatus | null;
  lastFix: LocationFix | null;
  prefs: UserPreferences;
  onUpdatePrefs: (next: UserPreferences) => void;
  onAlertConfigsChanged?: () => void;
}

interface AlarmTrainItem {
  trainNumber: string;
  trainName: string;
  label: string;
  transferCode: string;
  statusHint: LokoLiveStatus | null;
}

interface MergedStop {
  code: string;
  name: string;
  lat: number | null;
  lon: number | null;
  km: number;
  arrTime: string;
  depTime: string;
  arrEpochSec?: number;
  platform?: string;
}

const FULL_STATION_NAMES: Record<string, string> = {
  NDLS: "New Delhi",
  DLI: "Old Delhi Junction",
  ANVT: "Anand Vihar Terminal",
  GZB: "Ghaziabad Junction",
  ALJN: "Aligarh Junction",
  TDL: "Tundla Junction",
  ETW: "Etawah Junction",
  CNB: "Kanpur Central",
  LKO: "Lucknow Charbagh",
  PRYJ: "Prayagraj Junction",
  DDU: "Pandit Deen Dayal Upadhyaya Junction",
  PNBE: "Patna Junction",
  RJPB: "Rajendra Nagar Terminal",
  DNR: "Danapur",
  ARA: "Ara Junction",
  BXR: "Buxar",
  GWL: "Gwalior Junction",
  AGC: "Agra Cantonment",
  SV: "Siwan Junction",
  CPR: "Chhapra Junction",
  GKP: "Gorakhpur Junction",
  GD: "Gonda Junction",
  BSB: "Varanasi Junction",
  ASN: "Asansol Junction",
  HWH: "Howrah Junction",
  DHN: "Dhanbad Junction",
  GAYA: "Gaya Junction",
  BJU: "Barauni Junction",
  JMP: "Jamalpur Junction",
  BGP: "Bhagalpur",
  KIUL: "Kiul Junction",
  MKA: "Mokama",
  HTE: "Hatia",
  PRNC: "Purnia Court",
  SHC: "Saharsa Junction",
  DBG: "Darbhanga Junction",
  MFP: "Muzaffarpur Junction",
  SPJ: "Samastipur Junction",
  SEE: "Sonpur Junction",
  HJP: "Hajipur Junction",
  KPS: "Kopa Samhota",
  AHLR: "Ahladpur",
  MJA: "Meja Road",
};

function expandFullStationName(code: string, rawName?: string): string {
  const cleanCode = code.trim().toUpperCase();
  const mapped = FULL_STATION_NAMES[cleanCode];
  const candidate = (rawName && rawName.trim()) || mapped || cleanCode;
  if (candidate.toUpperCase() === cleanCode && mapped) return mapped;
  return candidate
    .replace(/\bJn\.?\b/gi, "Junction")
    .replace(/\bTrml\.?\b/gi, "Terminal")
    .replace(/\bCtrl\.?\b/gi, "Central")
    .replace(/\bCantt\.?\b/gi, "Cantonment");
}

function expandTrainName(rawName?: string): string {
  const clean = (rawName || "").trim().replace(/^\d{4,5}\s+/, "");
  if (!clean) return "Express";
  return clean
    .replace(/\s*[-/]\s*/g, " ")
    .replace(/\bSF\b/gi, "Superfast")
    .replace(/\bExp\.?\b/gi, "Express")
    .replace(/\bSpl\.?\b/gi, "Special")
    .replace(/\bPass\.?\b/gi, "Passenger")
    .replace(/\bJn\.?\b/gi, "Junction")
    .replace(/\bTrml\.?\b/gi, "Terminal")
    .replace(/\bCtrl\.?\b/gi, "Central")
    .replace(/\bCantt\.?\b/gi, "Cantonment")
    .replace(/\s+/g, " ")
    .trim();
}

interface StationAlertLog {
  id: string;
  time: string;
  trainNumber: string;
  stationCode: string;
  stationName: string;
  source: "LIVE_GPS" | "LIVE_NET" | "SIMULATED";
  stopIndex: number;
  alertFired: boolean;
  spokenText: string;
}

const GPS_GEOFENCE_METERS = 1500;

function formatReverseCountdown(diffSec: number): string {
  const safe = Math.max(0, Math.floor(diffSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(
    2,
    "0"
  )}`;
}

function resolveTargetEpochSec(
  nowMs: number,
  epochSec?: number,
  hhmm?: string
): number | null {
  if (epochSec && Number.isFinite(epochSec) && epochSec > 0) {
    return epochSec;
  }
  if (hhmm && /^\d{2}:\d{2}$/.test(hhmm)) {
    const [h, m] = hhmm.split(":").map(Number);
    const dt = new Date(nowMs);
    dt.setHours(h, m, 0, 0);
    let targetSec = Math.floor(dt.getTime() / 1000);
    const nowSec = Math.floor(nowMs / 1000);
    if (targetSec < nowSec - 6 * 3600) {
      targetSec += 86400;
    }
    return targetSec;
  }
  return null;
}

export function StationArrivalAlertPanel({
  activeTrip,
  trips = [],
  stations,
  draftTrain1,
  draftTrain2 = null,
  lokoStatus1,
  lokoStatus2,
  lastFix,
  prefs,
  onUpdatePrefs,
  onAlertConfigsChanged,
}: Props) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupSeeds, setSetupSeeds] = useState<AlertTrainSeed[] | null>(null);
  const [newStationInput, setNewStationInput] = useState("");
  const [netBusy, setNetBusy] = useState(false);
  const [lastNetCheckAt, setLastNetCheckAt] = useState<string | null>(null);
  const [simCursor, setSimCursor] = useState(0);
  const [logs, setLogs] = useState<StationAlertLog[]>([]);

  const [extraStatusMap, setExtraStatusMap] = useState<Record<string, LokoLiveStatus>>({});
  const [geoMap, setGeoMap] = useState<Record<string, LokoGeoPoint[]>>({});

  const seenStationsRef = useRef<Set<string>>(new Set());
  const stopCounterRef = useRef<number>(0);
  const baselineCurStnRef = useRef<Record<string, string>>({});

  // 1-second reverse countdown clock
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Build list of trains for alarm cards (excluding explicitly deleted alert cards)
  const alarmTrains: AlarmTrainItem[] = useMemo(() => {
    const dismissed = new Set(prefs.dismissedAlertTrains ?? []);
    const list: AlarmTrainItem[] = [];
    const seen = new Set<string>();

    const pushLabel = (
      rawLabel: string | undefined,
      transferCode: string,
      statusHint: LokoLiveStatus | null
    ) => {
      if (!rawLabel || rawLabel === "Direct Journey") return;
      const parts = rawLabel.trim().split(/\s+/);
      const num = parts[0] || "";
      if (!num || seen.has(num) || dismissed.has(num)) return;
      seen.add(num);
      const name = parts.slice(1).join(" ") || statusHint?.trainName || "Express";
      list.push({
        trainNumber: num,
        trainName: name,
        label: rawLabel,
        transferCode,
        statusHint,
      });
    };

    for (const cfg of Object.values(prefs.alertTrainConfigs ?? {})) {
      if (!cfg?.trainNumber || seen.has(cfg.trainNumber) || dismissed.has(cfg.trainNumber)) {
        continue;
      }
      seen.add(cfg.trainNumber);
      list.push({
        trainNumber: cfg.trainNumber,
        trainName: cfg.trainName || "Express",
        label: `${cfg.trainNumber} ${cfg.trainName || ""}`.trim(),
        transferCode: cfg.toCode || cfg.fromCode || "CNB",
        statusHint: null,
      });
    }

    if (activeTrip) {
      pushLabel(activeTrip.incomingTrain, activeTrip.transferStationCode, lokoStatus1);
      pushLabel(activeTrip.connectingTrain, activeTrip.transferStationCode, lokoStatus2);
    }
    if (draftTrain1) {
      pushLabel(draftTrain1.label, draftTrain1.transferStationCode, lokoStatus1);
    }
    if (draftTrain2) {
      pushLabel(draftTrain2.label, draftTrain2.transferStationCode, lokoStatus2);
    }
    for (const t of trips) {
      pushLabel(t.incomingTrain, t.transferStationCode, null);
      pushLabel(t.connectingTrain, t.transferStationCode, null);
    }

    return list;
  }, [
    prefs.alertTrainConfigs,
    prefs.dismissedAlertTrains,
    activeTrip,
    draftTrain1,
    draftTrain2,
    trips,
    lokoStatus1,
    lokoStatus2,
  ]);

  const primaryTrainNum = alarmTrains[0]?.trainNumber || "";

  // Fetch live status & geo stops for any train card missing lokoStatus1/2
  useEffect(() => {
    let cancelled = false;
    for (const tr of alarmTrains) {
      if (!/^\d{4,5}$/.test(tr.trainNumber)) continue;

      if (!tr.statusHint && !extraStatusMap[tr.trainNumber]) {
        lokoService
          .getLiveTrainStatus(tr.trainNumber)
          .then((st) => {
            if (!cancelled) {
              setExtraStatusMap((prev) => ({ ...prev, [tr.trainNumber]: st }));
            }
          })
          .catch(() => {});
      }

      if (!geoMap[tr.trainNumber]) {
        lokoService
          .getTrainRouteGeo(tr.trainNumber)
          .then((geo) => {
            if (!cancelled) {
              setGeoMap((prev) => ({
                ...prev,
                [tr.trainNumber]: geo.points.filter((p) => p.isStop),
              }));
            }
          })
          .catch(() => {});
      }
    }
    return () => {
      cancelled = true;
    };
  }, [alarmTrains, extraStatusMap, geoMap]);

  const getStatusForTrain = useCallback(
    (tr: AlarmTrainItem): LokoLiveStatus | null => {
      return tr.statusHint ?? extraStatusMap[tr.trainNumber] ?? null;
    },
    [extraStatusMap]
  );

  const isTrainAlarmOn = useCallback(
    (trainNumber: string): boolean => {
      if (!prefs.stationAlertEnabled) return false;
      const map = prefs.enabledAlertTrains ?? {};
      if (Object.keys(map).length === 0) return true;
      return Boolean(map[trainNumber]);
    },
    [prefs.stationAlertEnabled, prefs.enabledAlertTrains]
  );

  function toggleTrainAlarm(trainNumber: string) {
    const currentMap = { ...(prefs.enabledAlertTrains ?? {}) };
    const nextVal = !isTrainAlarmOn(trainNumber);
    currentMap[trainNumber] = nextVal;

    // Ensure other trains keep explicit state when first toggling one off
    if (Object.keys(prefs.enabledAlertTrains ?? {}).length === 0 && !nextVal) {
      for (const tr of alarmTrains) {
        if (tr.trainNumber !== trainNumber) currentMap[tr.trainNumber] = true;
      }
    }

    const anyEnabled = Object.values(currentMap).some(Boolean);
    onUpdatePrefs({
      ...prefs,
      stationAlertEnabled: anyEnabled,
      enabledAlertTrains: currentMap,
    });
  }

  function toggleStationCodeChip(code: string) {
    const clean = code.trim().toUpperCase();
    if (!clean) return;
    const exists = prefs.stationAlertTargetCodes.includes(clean);
    const updated = exists
      ? prefs.stationAlertTargetCodes.filter((c) => c !== clean)
      : [...prefs.stationAlertTargetCodes, clean];
    onUpdatePrefs({
      ...prefs,
      stationAlertTargetCodes: updated,
      stationAlertTargetCode: updated[0] || "",
    });
  }

  function toggleTrainStationCode(trainNumber: string, code: string) {
    const clean = code.trim().toUpperCase();
    if (!clean) return;
    const cfg = prefs.alertTrainConfigs?.[trainNumber];
    if (cfg) {
      const exists = cfg.selectedStationCodes.includes(clean);
      const nextCodes = exists
        ? cfg.selectedStationCodes.filter((c) => c !== clean)
        : [...cfg.selectedStationCodes, clean];
      onUpdatePrefs({
        ...prefs,
        alertTrainConfigs: {
          ...prefs.alertTrainConfigs,
          [trainNumber]: {
            ...cfg,
            everyStation: false,
            selectedStationCodes: nextCodes,
          },
        },
      });
      return;
    }
    toggleStationCodeChip(clean);
  }

  function handleDeleteAlertTrain(trainNumber: string) {
    const nextConfigs = { ...(prefs.alertTrainConfigs ?? {}) };
    delete nextConfigs[trainNumber];
    const nextEnabled = { ...(prefs.enabledAlertTrains ?? {}) };
    delete nextEnabled[trainNumber];
    const nextDismissed = Array.from(
      new Set([...(prefs.dismissedAlertTrains ?? []), trainNumber])
    );
    const anyLeft = Object.values(nextEnabled).some(Boolean);
    storageService.removeRecentByTrain(trainNumber);
    onUpdatePrefs({
      ...prefs,
      stationAlertEnabled: anyLeft && prefs.stationAlertEnabled,
      alertTrainConfigs: nextConfigs,
      enabledAlertTrains: nextEnabled,
      dismissedAlertTrains: nextDismissed,
    });
    onAlertConfigsChanged?.();
  }

  function handleConfirmAlertConfigs(configs: AlertTrainConfig[]) {
    const nextMap = { ...(prefs.alertTrainConfigs ?? {}) };
    const nextEnabled = { ...(prefs.enabledAlertTrains ?? {}) };
    const addedSet = new Set(configs.map((c) => c.trainNumber));
    const nextDismissed = (prefs.dismissedAlertTrains ?? []).filter((n) => !addedSet.has(n));
    for (const c of configs) {
      nextMap[c.trainNumber] = c;
      nextEnabled[c.trainNumber] = true;
      storageService.pushRecentActivity({
        id: `alert-${c.trainNumber}`,
        kind: "ALERT",
        title: `ALERT • ${c.trainNumber}`,
        subtitle: c.everyStation
          ? `${c.fromCode || "SRC"} → ${c.toCode || "DEST"} (Every stop)`
          : `${c.selectedStationCodes.join(", ") || c.toCode}`,
        meta: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        savedAt: new Date().toISOString(),
        trainNumber: c.trainNumber,
      });
    }
    onUpdatePrefs({
      ...prefs,
      stationAlertEnabled: true,
      enabledAlertTrains: nextEnabled,
      alertTrainConfigs: nextMap,
      dismissedAlertTrains: nextDismissed,
    });
    onAlertConfigsChanged?.();
  }

  const getMergedStopsForTrain = useCallback(
    (trainNumber: string, st: LokoLiveStatus | null): MergedStop[] => {
      const geoStops = geoMap[trainNumber] ?? [];
      const geoCoordMap = new Map<
        string,
        { lat: number; lon: number; name?: string; arrTime?: string; depTime?: string; platform?: string }
      >();
      for (const pt of geoStops) {
        if (!pt.code) continue;
        geoCoordMap.set(pt.code.toUpperCase(), {
          lat: pt.lat,
          lon: pt.lon,
          name: pt.name,
          arrTime: pt.arrTime,
          depTime: pt.depTime,
          platform: pt.platform,
        });
      }

      // Always prefer official timetable daysSchedule order (sno ascending) when available
      if (st?.daysSchedule && st.daysSchedule.length > 0) {
        return st.daysSchedule.map((s) => {
          const code = s.station_code.toUpperCase();
          const g = geoCoordMap.get(code);
          return {
            code,
            name: expandFullStationName(code, s.station_name || g?.name),
            lat: g && Number.isFinite(g.lat) ? g.lat : null,
            lon: g && Number.isFinite(g.lon) ? g.lon : null,
            km: s.distance,
            arrTime: s.actual_arrival_time || s.sch_arrival_time || g?.arrTime || "--:--",
            depTime: s.actual_departure_time || s.sch_departure_time || g?.depTime || "--:--",
            arrEpochSec: s.actual_arrival_tm ?? s.sch_arrival_tm,
            platform: s.platform || g?.platform,
          };
        });
      }

      return geoStops.map((pt) => {
        const code = pt.code.toUpperCase();
        return {
          code,
          name: expandFullStationName(code, pt.name),
          lat: Number.isFinite(pt.lat) ? pt.lat : null,
          lon: Number.isFinite(pt.lon) ? pt.lon : null,
          km: pt.km || 0,
          arrTime: pt.arrTime || "--:--",
          depTime: pt.depTime || "--:--",
          platform: pt.platform,
        };
      });
    },
    [geoMap]
  );

  const buildHindiScript = useCallback(
    (opts: {
      trainNumber: string;
      trainName?: string;
      sourceStationCode?: string;
      sourceStationName?: string;
      departureTime?: string;
      currentStationCode?: string;
      currentStationName?: string;
      nextStationCode: string;
      nextStationName?: string;
      nextArrivalTime?: string;
      followingStationName?: string;
      platform?: string;
      delayMin?: number;
      departedCurrent?: boolean;
      isNotStarted?: boolean;
      isCompleted?: boolean;
      gpsNearStationName?: string;
      arrivedMode?: boolean;
    }): string => {
      const spokenTrain = spellDigitsIndividually(opts.trainNumber);
      const spokenTrainName = expandTrainName(opts.trainName);
      const fullOrigin = opts.sourceStationCode
        ? expandFullStationName(opts.sourceStationCode, opts.sourceStationName)
        : opts.sourceStationName
          ? expandFullStationName("", opts.sourceStationName)
          : "";
      const fullCurrent = opts.currentStationCode
        ? expandFullStationName(opts.currentStationCode, opts.currentStationName)
        : opts.currentStationName
          ? expandFullStationName("", opts.currentStationName)
          : "";
      const fullNext = expandFullStationName(opts.nextStationCode, opts.nextStationName);
      const fullFollowing = opts.followingStationName
        ? expandFullStationName("", opts.followingStationName)
        : "";
      const pfClean = opts.platform ? opts.platform.trim() : "";
      const spokenPlatform = pfClean ? spellDigitsIndividually(pfClean) : "";
      const depDisplay =
        opts.departureTime && opts.departureTime !== "--:--"
          ? formatTime12h(opts.departureTime)
          : "";
      const nextEtaDisplay =
        opts.nextArrivalTime && opts.nextArrivalTime !== "--:--"
          ? formatTime12h(opts.nextArrivalTime)
          : "";

      const delay = Math.round(opts.delayMin ?? 0);
      const delayPhrase =
        delay >= 5
          ? `${delay} minute late chal rahi hai`
          : "right time par chal rahi hai";

      let situationText = "";
      if (opts.arrivedMode) {
        const fromOriginClause = fullOrigin ? `${fullOrigin} se chal kar, ` : "";
        const pfPart = spokenPlatform
          ? ` ke platform number ${spokenPlatform} par`
          : " station par";
        situationText = `${fromOriginClause}abhi ${fullNext}${pfPart} pahunch rahi hai, aur ${delayPhrase}.`;
      } else if (opts.isNotStarted) {
        const waitStation = fullCurrent || fullOrigin || fullNext;
        const depClause = depDisplay
          ? `aur yeh ${depDisplay} baje chalegi.`
          : "aur yeh apne nirdharit samay par chalegi.";
        situationText = `abhi ${waitStation} station par hai, ${depClause}`;
      } else if (opts.isCompleted) {
        const fromOriginClause = fullOrigin ? `${fullOrigin} se chal kar ` : "";
        situationText = `${fromOriginClause}apne antim station ${fullCurrent || fullNext} par pahunch chuki hai.`;
      } else {
        const fromOriginClause =
          fullOrigin &&
          fullCurrent &&
          fullOrigin.toLowerCase() !== fullCurrent.toLowerCase()
            ? `yeh train ${fullOrigin} se khuli hai, aur `
            : fullOrigin && !fullCurrent
              ? `yeh train ${fullOrigin} se khuli hai, aur `
              : "";

        if (opts.gpsNearStationName) {
          situationText = `${fromOriginClause}GPS live tracking ke anusaar abhi ${opts.gpsNearStationName} station ke paas hai, aur ${delayPhrase}.`;
        } else if (fullCurrent) {
          if (fullOrigin && fullOrigin.toLowerCase() === fullCurrent.toLowerCase()) {
            situationText = opts.departedCurrent
              ? `abhi ${fullCurrent} station se khuli hai, aur ${delayPhrase}.`
              : `abhi ${fullCurrent} station par khadi hai, aur ${delayPhrase}.`;
          } else {
            situationText = opts.departedCurrent
              ? `${fromOriginClause}abhi ${fullCurrent} station se nikal kar aage badh chuki hai, aur ${delayPhrase}.`
              : `${fromOriginClause}abhi ${fullCurrent} station par khadi hai, aur ${delayPhrase}.`;
          }
        } else {
          situationText = `${fromOriginClause}abhi ${delayPhrase}.`;
        }
      }

      const custom = prefs.customStationAlertText.trim();
      if (custom) {
        if (
          custom.includes("{station}") ||
          custom.includes("{next}") ||
          custom.includes("{platform}") ||
          custom.includes("{train}") ||
          custom.includes("{name}") ||
          custom.includes("{current}") ||
          custom.includes("{status}")
        ) {
          return spellDigitsIndividually(
            custom
              .replace(/\{train\}/gi, spokenTrain)
              .replace(/\{name\}/gi, spokenTrainName)
              .replace(/\{current\}/gi, fullCurrent || fullOrigin || fullNext)
              .replace(/\{station\}/gi, fullNext)
              .replace(/\{next\}/gi, fullFollowing || fullNext || "Agla station")
              .replace(/\{platform\}/gi, spokenPlatform || "designated")
              .replace(/\{status\}/gi, situationText)
          );
        }
        const customNextLine =
          !opts.arrivedMode && fullNext
            ? ` Agla station, ${fullNext} hai.${
                spokenPlatform ? ` Yeh train, platform number ${spokenPlatform} par aa rahi hai.` : ""
              }`
            : "";
        return spellDigitsIndividually(
          `Yaatri kripya dhyan dein. Train number, ${spokenTrain}, ${spokenTrainName}, ${situationText}${customNextLine} ${custom}`
        );
      }

      if (opts.arrivedMode) {
        const nextAfterArrived =
          fullFollowing && fullFollowing.toLowerCase() !== fullNext.toLowerCase()
            ? ` Agla station, ${fullFollowing} hai.`
            : "";
        return spellDigitsIndividually(
          `Yaatri kripya dhyan dein. Train number, ${spokenTrain}, ${spokenTrainName}, ${situationText}${nextAfterArrived}`
        );
      }

      if (opts.isCompleted) {
        return spellDigitsIndividually(
          `Yaatri kripya dhyan dein. Train number, ${spokenTrain}, ${spokenTrainName}, ${situationText}`
        );
      }

      const nextLine =
        fullNext && fullNext.toLowerCase() !== (fullCurrent || "").toLowerCase()
          ? ` Agla station, ${fullNext} hai${
              nextEtaDisplay ? `, aur pahunchne ka samay lagbhag ${nextEtaDisplay} hai` : ""
            }.${
              spokenPlatform
                ? opts.isNotStarted
                  ? ` Yeh train, platform number ${spokenPlatform} se chalegi.`
                  : ` Yeh train, platform number ${spokenPlatform} par aa rahi hai.`
                : ""
            }`
          : spokenPlatform
            ? ` Yeh train, platform number ${spokenPlatform} par aa rahi hai.`
            : "";

      return spellDigitsIndividually(
        `Yaatri kripya dhyan dein. Train number, ${spokenTrain}, ${spokenTrainName}, ${situationText}${nextLine}`
      );
    },
    [prefs.customStationAlertText]
  );

  const handleDetectedStation = useCallback(
    (
      trainNumber: string,
      stationCode: string,
      stationName: string,
      stops: MergedStop[],
      source: "LIVE_GPS" | "LIVE_NET" | "SIMULATED"
    ) => {
      const code = stationCode.trim().toUpperCase();
      const dedupeKey = `${trainNumber}:${code}`;
      if (!code || seenStationsRef.current.has(dedupeKey)) return;

      seenStationsRef.current.add(dedupeKey);
      stopCounterRef.current += 1;
      const stopIdx = stopCounterRef.current;

      const idxInRoute = stops.findIndex((s) => s.code === code);
      const curStop = idxInRoute >= 0 ? stops[idxInRoute] : undefined;
      const nextStop =
        idxInRoute >= 0 && idxInRoute + 1 < stops.length ? stops[idxInRoute + 1] : null;
      const matchedTrain = alarmTrains.find((a) => a.trainNumber === trainNumber);
      const st = matchedTrain ? getStatusForTrain(matchedTrain) : null;

      const interval = Math.max(1, prefs.stationAlertInterval || 1);
      const trainCfg = prefs.alertTrainConfigs?.[trainNumber];
      let shouldFire = false;
      if (trainCfg) {
        shouldFire = trainCfg.everyStation
          ? stopIdx % interval === 0
          : trainCfg.selectedStationCodes.includes(code);
      } else {
        const targets = prefs.stationAlertTargetCodes;
        const matchesTarget = targets.length > 0 && targets.includes(code);
        const matchesInterval = targets.length === 0 && stopIdx % interval === 0;
        shouldFire = matchesTarget || matchesInterval;
      }

      const originCode = st?.sourceStation || stops[0]?.code || "";
      const originStop = originCode ? stops.find((s) => s.code === originCode) : stops[0];

      const spokenText = buildHindiScript({
        trainNumber,
        trainName: st?.trainName || matchedTrain?.trainName,
        sourceStationCode: originCode || undefined,
        sourceStationName: originStop?.name,
        nextStationCode: code,
        nextStationName: curStop?.name || stationName,
        followingStationName: nextStop?.name,
        platform: curStop?.platform,
        delayMin: st?.delayMin ?? 0,
        arrivedMode: true,
      });

      if (shouldFire) {
        audioService.speakHindi(spokenText);
      }

      setLogs((prev) => [
        {
          id: `${dedupeKey}-${Date.now()}`,
          time: new Date().toLocaleTimeString(),
          trainNumber,
          stationCode: code,
          stationName,
          source,
          stopIndex: stopIdx,
          alertFired: shouldFire,
          spokenText,
        },
        ...prev.slice(0, 9),
      ]);
    },
    [
      alarmTrains,
      getStatusForTrain,
      prefs.stationAlertInterval,
      prefs.stationAlertTargetCodes,
      prefs.alertTrainConfigs,
      buildHindiScript,
    ]
  );

  // GPS Geofence check across enabled trains
  useEffect(() => {
    if (!prefs.stationAlertEnabled || !prefs.gpsAlertSourceEnabled || !lastFix) return;
    for (const tr of alarmTrains) {
      if (!isTrainAlarmOn(tr.trainNumber)) continue;
      const st = getStatusForTrain(tr);
      const stops = getMergedStopsForTrain(tr.trainNumber, st);
      let best: { stop: MergedStop; dist: number } | null = null;
      for (const stop of stops) {
        if (stop.lat === null || stop.lon === null) continue;
        const d = haversineMeters(lastFix.lat, lastFix.lon, stop.lat, stop.lon);
        if (!best || d < best.dist) best = { stop, dist: d };
      }
      if (best && best.dist <= GPS_GEOFENCE_METERS) {
        handleDetectedStation(
          tr.trainNumber,
          best.stop.code,
          best.stop.name,
          stops,
          "LIVE_GPS"
        );
      }
    }
  }, [
    prefs.stationAlertEnabled,
    prefs.gpsAlertSourceEnabled,
    lastFix,
    alarmTrains,
    isTrainAlarmOn,
    getStatusForTrain,
    getMergedStopsForTrain,
    handleDetectedStation,
  ]);

  // Network (Loko Live API) check across enabled trains
  const checkNetNow = useCallback(async () => {
    if (!prefs.netAlertSourceEnabled) return;
    const valid = alarmTrains.filter((tr) => /^\d{4,5}$/.test(tr.trainNumber));
    if (valid.length === 0) return;

    setNetBusy(true);
    try {
      await Promise.all(
        valid.map(async (tr) => {
          const live = await lokoService.getLiveTrainStatus(tr.trainNumber, undefined, {
            forceRefresh: true,
          });
          setExtraStatusMap((prev) => ({ ...prev, [tr.trainNumber]: live }));

          if (prefs.stationAlertEnabled && isTrainAlarmOn(tr.trainNumber) && live.curStn) {
            const prevCur = baselineCurStnRef.current[tr.trainNumber];
            if (!prevCur) {
              baselineCurStnRef.current[tr.trainNumber] = live.curStn;
            } else if (live.curStn !== prevCur) {
              baselineCurStnRef.current[tr.trainNumber] = live.curStn;
              const stops = getMergedStopsForTrain(tr.trainNumber, live);
              const match = stops.find((s) => s.code === live.curStn);
              handleDetectedStation(
                tr.trainNumber,
                live.curStn,
                match?.name || live.curStn,
                stops,
                "LIVE_NET"
              );
            }
          }
        })
      );
      setLastNetCheckAt(new Date().toLocaleTimeString());
    } catch {
      // Keep running with GPS fallback if network fails
    } finally {
      setNetBusy(false);
    }
  }, [
    prefs.netAlertSourceEnabled,
    prefs.stationAlertEnabled,
    alarmTrains,
    isTrainAlarmOn,
    getMergedStopsForTrain,
    handleDetectedStation,
  ]);

  useEffect(() => {
    if (!prefs.stationAlertEnabled || !prefs.netAlertSourceEnabled || alarmTrains.length === 0) {
      return;
    }
    const id = window.setInterval(() => {
      void checkNetNow();
    }, 45_000);
    return () => window.clearInterval(id);
  }, [prefs.stationAlertEnabled, prefs.netAlertSourceEnabled, alarmTrains.length, checkNetNow]);

  function handlePlayVoiceForTrain(tr: AlarmTrainItem) {
    const st = getStatusForTrain(tr);
    const stops = getMergedStopsForTrain(tr.trainNumber, st);
    const cfg = prefs.alertTrainConfigs?.[tr.trainNumber];

    const isNotStarted = Boolean(
      st && st.runningStatus === "not_started" && !st.hasDeparted
    );
    const isCompleted =
      st?.runningStatus === "end" ||
      st?.runningStatus === "completed" ||
      st?.runningStatus === "arrived";

    // Live GPS check against route stops if passenger GPS is active
    let gpsNearStationName: string | undefined;
    if (prefs.gpsAlertSourceEnabled && lastFix) {
      let bestGps: { stop: MergedStop; dist: number } | null = null;
      for (const stop of stops) {
        if (stop.lat === null || stop.lon === null) continue;
        const d = haversineMeters(lastFix.lat, lastFix.lon, stop.lat, stop.lon);
        if (!bestGps || d < bestGps.dist) bestGps = { stop, dist: d };
      }
      if (bestGps && bestGps.dist <= 3000) {
        gpsNearStationName = bestGps.stop.name;
      }
    }

    const originCode = st?.sourceStation || stops[0]?.code || "";
    const originObj = originCode ? stops.find((s) => s.code === originCode) : stops[0];

    const curCode = isNotStarted
      ? originCode
      : st?.curStn || st?.lastPassedHaltCode || originCode;
    const curObj = curCode ? stops.find((s) => s.code === curCode) : undefined;
    const lastDepCode = st?.lastPassedHaltCode || originCode;
    const departedCurrent = Boolean(
      !isNotStarted &&
        (st?.departedCurStn || (lastDepCode && curCode && lastDepCode !== curCode))
    );

    const curIdx = curCode ? stops.findIndex((s) => s.code === curCode) : -1;
    const rawNextCode =
      st?.nextStn && (!curCode || st.nextStn !== curCode || !departedCurrent)
        ? st.nextStn
        : curIdx >= 0 && curIdx + 1 < stops.length
          ? stops[curIdx + 1]?.code
          : undefined;
    const resolvedNextCode =
      isNotStarted && (!rawNextCode || rawNextCode === curCode)
        ? stops[1]?.code || cfg?.selectedStationCodes?.[0] || tr.transferCode || "PNBE"
        : rawNextCode && rawNextCode !== curCode
          ? rawNextCode
          : (curIdx >= 0 && curIdx + 1 < stops.length ? stops[curIdx + 1]?.code : undefined) ||
            cfg?.selectedStationCodes?.[0] ||
            prefs.stationAlertTargetCodes[0] ||
            stops[1]?.code ||
            stops[0]?.code ||
            tr.transferCode ||
            "PNBE";

    const nextIdx = stops.findIndex((s) => s.code === resolvedNextCode);
    const nextObj = nextIdx >= 0 ? stops[nextIdx] : undefined;
    const followingStopObj =
      nextIdx >= 0 && nextIdx + 1 < stops.length ? stops[nextIdx + 1] : undefined;
    const platformNum = isNotStarted
      ? curObj?.platform ||
        st?.daysSchedule?.find((s) => s.station_code === curCode)?.platform
      : nextObj?.platform ||
        st?.daysSchedule?.find((s) => s.station_code === resolvedNextCode)?.platform;

    const depTime =
      curObj?.depTime && curObj.depTime !== "--:--"
        ? curObj.depTime
        : st?.daysSchedule?.[0]?.actual_departure_time ||
          st?.daysSchedule?.[0]?.sch_departure_time ||
          "--:--";

    const nextEtaTime =
      st?.nextArrivalTime && st.nextArrivalTime !== "--:--"
        ? st.nextArrivalTime
        : nextObj?.arrTime || "--:--";

    const script = buildHindiScript({
      trainNumber: tr.trainNumber,
      trainName: st?.trainName || tr.trainName,
      sourceStationCode: originCode || undefined,
      sourceStationName: originObj?.name,
      departureTime: depTime,
      currentStationCode: curCode || undefined,
      currentStationName: curObj?.name,
      nextStationCode: resolvedNextCode,
      nextStationName: nextObj?.name || resolvedNextCode,
      nextArrivalTime: nextEtaTime,
      followingStationName: followingStopObj?.name,
      platform: platformNum,
      delayMin: st?.delayMin ?? 0,
      departedCurrent,
      isNotStarted,
      isCompleted,
      gpsNearStationName,
      arrivedMode: false,
    });
    audioService.speakHindi(script);
  }

  function handleSimulateNextStop() {
    const tr = alarmTrains[0];
    const trainNum = tr?.trainNumber || "12302";
    const st = tr ? getStatusForTrain(tr) : null;
    const stops = getMergedStopsForTrain(trainNum, st);
    if (stops.length === 0) {
      handleDetectedStation(trainNum, "PNBE", "Patna Junction", [], "SIMULATED");
      return;
    }
    const curIdx = st?.curStn ? stops.findIndex((s) => s.code === st.curStn) : -1;
    const pick = stops[(Math.max(0, curIdx + 1) + simCursor) % stops.length];
    setSimCursor((c) => c + 1);
    handleDetectedStation(trainNum, pick.code, pick.name, stops, "SIMULATED");
  }

  const primaryStops = useMemo(() => {
    const first = alarmTrains[0];
    if (!first) return [];
    return getMergedStopsForTrain(first.trainNumber, getStatusForTrain(first));
  }, [alarmTrains, getMergedStopsForTrain, getStatusForTrain]);

  return (
    <section className="set-alert-board" aria-label="Set Station Arrival Alerts">
      {/* Top Header Bar: SET ALERT + GPS Pin Icon + Mobile Tower Icon + Settings Gear Icon */}
      <div className="set-alert-topbar">
        <h2 className="set-alert-heading">SET ALERT</h2>

        <div className="set-alert-top-icons">
          {/* Add (+) Train Station Alert Icon */}
          <button
            type="button"
            className="top-sensor-icon-btn add-alert-btn"
            aria-label="Add Train Station Alert"
            title="Add train & choose alert stations"
            onClick={() => {
              setSetupSeeds(null);
              setSetupOpen(true);
            }}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                d="M12 5v14M5 12h14"
              />
            </svg>
          </button>

          {/* GPS Location Pin Toggle Icon */}
          <button
            type="button"
            className={`top-sensor-icon-btn ${
              prefs.gpsAlertSourceEnabled ? "gps-active" : "muted"
            }`}
            aria-pressed={prefs.gpsAlertSourceEnabled}
            aria-label="Toggle GPS station detection"
            title={
              prefs.gpsAlertSourceEnabled
                ? "GPS Station Detection: ON"
                : "GPS Station Detection: OFF"
            }
            onClick={() =>
              onUpdatePrefs({
                ...prefs,
                gpsAlertSourceEnabled: !prefs.gpsAlertSourceEnabled,
              })
            }
          >
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path
                fill="currentColor"
                d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z"
              />
            </svg>
          </button>

          {/* Mobile / Network Cell Tower Toggle Icon */}
          <button
            type="button"
            className={`top-sensor-icon-btn ${
              prefs.netAlertSourceEnabled ? "net-active" : "muted"
            }`}
            aria-pressed={prefs.netAlertSourceEnabled}
            aria-label="Toggle Mobile Network live detection"
            title={
              prefs.netAlertSourceEnabled
                ? "Mobile Net Live Detection: ON"
                : "Mobile Net Live Detection: OFF"
            }
            onClick={() =>
              onUpdatePrefs({
                ...prefs,
                netAlertSourceEnabled: !prefs.netAlertSourceEnabled,
              })
            }
          >
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 12v9m-3.5 0L12 12l3.5 9M8.5 16.5h7M6.3 6.3a8 8 0 0 0 0 11.4m11.4-11.4a8 8 0 0 1 0 11.4M8.8 8.8a4.5 4.5 0 0 0 0 6.4m6.4-6.4a4.5 4.5 0 0 1 0 6.4"
              />
              <circle cx="12" cy="11" r="1.4" fill="currentColor" />
            </svg>
          </button>

          {/* Top-Right Settings Gear Icon */}
          <button
            type="button"
            className="top-sensor-icon-btn gear-btn"
            aria-label="Open Alert Settings"
            title="Set Alert Settings (Stations, Interval, Custom Voice)"
            onClick={() => setSettingsOpen(true)}
          >
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zm7.4-2.5c.04-.33.06-.66.06-1s-.02-.67-.06-1l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.61-.22l-2.39.96a7.3 7.3 0 0 0-1.73-1l-.36-2.54A.5.5 0 0 0 13.92 2h-3.84a.5.5 0 0 0-.49.42l-.36 2.54c-.61.25-1.19.58-1.73 1l-2.39-.96a.5.5 0 0 0-.61.22L2.58 8.54a.5.5 0 0 0 .12.64L4.73 10.76c-.04.33-.06.66-.06 1s.02.67.06 1L2.7 14.34a.5.5 0 0 0-.12.64l1.92 3.32c.13.22.39.31.61.22l2.39-.96c.54.42 1.12.75 1.73 1l.36 2.54c.04.24.25.42.49.42h3.84c.24 0 .45-.18.49-.42l.36-2.54c.61-.25 1.19-.58 1.73-1l2.39.96c.22.09.48 0 .61-.22l1.92-3.32a.5.5 0 0 0-.12-.64L19.4 13z"
              />
            </svg>
          </button>
        </div>
      </div>

      {/* Train Alarm Cards */}
      {alarmTrains.length === 0 ? (
        <div className="alarm-empty-card">
          <strong>No active train selected</strong>
          <p>Add Train 1 / Train 2 in MY TRAIN to activate station arrival voice alerts.</p>
        </div>
      ) : (
        <div className="alarm-cards-stack">
          {alarmTrains.map((tr) => {
            const st = getStatusForTrain(tr);
            const stops = getMergedStopsForTrain(tr.trainNumber, st);
            const isOn = isTrainAlarmOn(tr.trainNumber);

            const isNotStarted = Boolean(
              st && st.runningStatus === "not_started" && !st.hasDeparted
            );
            const curCode =
              (isNotStarted ? st?.sourceStation || stops[0]?.code : st?.curStn) ||
              st?.lastPassedHaltCode ||
              st?.sourceStation ||
              stops[0]?.code ||
              tr.transferCode ||
              "--";

            const isCompleted =
              st?.runningStatus === "end" ||
              st?.runningStatus === "completed" ||
              st?.runningStatus === "arrived";

            const curStopIdx = stops.findIndex(
              (s) => s.code === (curCode !== "--" ? curCode : st?.lastPassedHaltCode)
            );
            const nextStopObj = (() => {
              if (isNotStarted) {
                return stops[1] ?? stops[0] ?? null;
              }
              if (st?.nextStn && st.nextStn !== curCode) {
                const byCode = stops.find((s) => s.code === st.nextStn);
                if (byCode) return byCode;
              }
              if (curStopIdx >= 0 && curStopIdx + 1 < stops.length) {
                return stops[curStopIdx + 1];
              }
              return stops[1] ?? null;
            })();

            const nextCode = isCompleted
              ? "END"
              : (nextStopObj?.code && nextStopObj.code !== curCode
                  ? nextStopObj.code
                  : st?.nextStn && st.nextStn !== curCode
                    ? st.nextStn
                    : tr.transferCode) || "--";

            const nextEtaTime =
              st?.nextArrivalTime && st.nextArrivalTime !== "--:--" && st?.nextStn === nextCode
                ? st.nextArrivalTime
                : nextStopObj?.arrTime || "--:--";

            const targetEpochSec = resolveTargetEpochSec(
              nowMs,
              nextStopObj?.arrEpochSec,
              nextEtaTime
            );
            const nowSec = Math.floor(nowMs / 1000);
            const remainingSec = targetEpochSec !== null ? targetEpochSec - nowSec : null;
            const isArrivingSoon =
              !isCompleted &&
              !isNotStarted &&
              ((remainingSec !== null && remainingSec >= 0 && remainingSec <= 2700) ||
                Boolean(st?.hasDeparted));

            const cfg = prefs.alertTrainConfigs?.[tr.trainNumber];
            const rawTargetCodes = cfg
              ? cfg.everyStation
                ? stops.length > 0
                  ? stops.map((s) => s.code)
                  : cfg.routeStopCodes ?? []
                : cfg.selectedStationCodes
              : prefs.stationAlertTargetCodes;

            // Sort user-selected station codes in strict timetable route order (stops preferred)
            const orderMap = new Map<string, number>();
            const orderedBase =
              stops.length > 0 ? stops.map((s) => s.code) : cfg?.routeStopCodes ?? [];
            orderedBase.forEach((c, idx) => {
              const up = c.toUpperCase();
              if (!orderMap.has(up)) orderMap.set(up, idx);
            });
            const orderedSelectedCodes = [...new Set(rawTargetCodes.map((c) => c.toUpperCase()))].sort(
              (a, b) => (orderMap.get(a) ?? 9999) - (orderMap.get(b) ?? 9999)
            );
            const activeSliceStart = (() => {
              if (orderedSelectedCodes.length <= 7 || curStopIdx < 0) return 0;
              const upcomingIdx = orderedSelectedCodes.findIndex(
                (c) => (orderMap.get(c) ?? 9999) >= curStopIdx
              );
              if (upcomingIdx < 0) return Math.max(0, orderedSelectedCodes.length - 7);
              return Math.min(upcomingIdx, Math.max(0, orderedSelectedCodes.length - 7));
            })();
            const visibleSelectedCodes = orderedSelectedCodes.slice(
              activeSliceStart,
              activeSliceStart + 7
            );
            const circleSlots: Array<string | null> = Array.from(
              { length: 7 },
              (_, idx) => visibleSelectedCodes[idx] ?? null
            );

            const curStopObj = stops.find((s) => s.code === curCode);
            const originDep =
              curStopObj?.depTime && curStopObj.depTime !== "--:--"
                ? curStopObj.depTime
                : st?.daysSchedule?.[0]?.actual_departure_time ||
                  st?.daysSchedule?.[0]?.sch_departure_time ||
                  "--:--";
            const lastDepCode = st?.lastPassedHaltCode || st?.sourceStation || "";
            const departedLine = isNotStarted
              ? `At ${curCode}${originDep !== "--:--" ? ` • Dep ${formatTime12h(originDep)}` : ""}`
              : isCompleted
                ? `Arrived ${st?.destinationStation || curCode}`
                : lastDepCode && lastDepCode !== curCode
                  ? `Departed ${lastDepCode}`
                  : st?.departedCurStn
                    ? `Departed ${curCode}`
                    : `At ${curCode}`;
            const curSubStation = isNotStarted
              ? expandFullStationName(st?.sourceStation || curCode, curStopObj?.name)
              : curStopObj?.name || (curCode !== "--" ? expandFullStationName(curCode) : "");

            return (
              <article key={tr.trainNumber} className="alarm-train-card">
                {/* Top row: Train No + Name | Edit Stations + Play Voice icon + Green Toggle + Delete */}
                <div className="alarm-card-top">
                  <div className="alarm-train-heading">
                    <span className="mono">{tr.trainNumber}</span>{" "}
                    <span>{tr.trainName.toUpperCase()}</span>
                    {!isCompleted && (st?.runningStatus === "running" || st?.hasDeparted) && (
                      <span className="running-now-badge">● RUNNING</span>
                    )}
                  </div>

                  <div className="alarm-card-controls">
                    <button
                      type="button"
                      className="alarm-edit-stn-btn"
                      title="Edit stations for this train"
                      onClick={() => {
                        setSetupSeeds([
                          {
                            trainNumber: tr.trainNumber,
                            trainName: tr.trainName,
                            fromCode: cfg?.fromCode || st?.sourceStation || "",
                            toCode: cfg?.toCode || st?.destinationStation || tr.transferCode,
                          },
                        ]);
                        setSetupOpen(true);
                      }}
                    >
                      Stations
                    </button>

                    <button
                      type="button"
                      className="alarm-play-btn"
                      aria-label={`Test voice alert for ${tr.trainNumber}`}
                      title="Test Hindi Voice Alert"
                      onClick={() => handlePlayVoiceForTrain(tr)}
                    >
                      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                        <path fill="currentColor" d="M8 5v14l11-7z" />
                      </svg>
                    </button>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={isOn}
                      aria-label={`Toggle station alert for ${tr.trainNumber}`}
                      className={`alarm-switch ${isOn ? "on" : ""}`}
                      onClick={() => toggleTrainAlarm(tr.trainNumber)}
                    >
                      <span className="alarm-switch-knob" />
                    </button>

                    <button
                      type="button"
                      className="alarm-delete-btn"
                      aria-label={`Delete alert for ${tr.trainNumber}`}
                      title="Delete Alert"
                      onClick={() => handleDeleteAlertTrain(tr.trainNumber)}
                    >
                      <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                        <path
                          fill="currentColor"
                          d="M6 7h12v13a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V7zm3-4h6l1 1h4v2H4V4h4l1-1z"
                        />
                      </svg>
                    </button>
                  </div>
                </div>

                {/* Middle row: CURRENT STATION (Not arrive yet / Departed from + small sub-station) | NEXT STATION (Time + Arriving soon + Countdown) */}
                <div className="alarm-card-mid">
                  <div className="alarm-stn-col left">
                    <span className="alarm-col-caption">CURRENT STATION</span>
                    {isNotStarted ? (
                      <strong className="alarm-not-arrived-txt">Not arrive yet</strong>
                    ) : (
                      <strong className="alarm-stn-code mono">{curCode}</strong>
                    )}
                    <span className="alarm-departed-from">{departedLine}</span>
                    {curSubStation && <span className="alarm-sub-stn">{curSubStation}</span>}
                  </div>

                  <div className="alarm-arrow-mid" aria-hidden="true">
                    →
                  </div>

                  <div className="alarm-stn-col right">
                    <span className="alarm-col-caption">NEXT STATION</span>
                    <strong className="alarm-stn-code mono">{nextCode}</strong>
                    <span className="alarm-next-sub">
                      {isCompleted
                        ? "Journey Completed"
                        : `${nextStopObj?.name || nextCode}${
                            nextEtaTime !== "--:--" ? ` • ${formatTime12h(nextEtaTime)}` : ""
                          }`}
                    </span>
                    {isCompleted ? (
                      <span className="alarm-arriving-tag done">Arrived</span>
                    ) : (
                      <>
                        <span
                          className={`alarm-arriving-tag ${
                            isArrivingSoon ? "soon" : "scheduled"
                          }`}
                        >
                          {isArrivingSoon ? "Arriving soon" : "Upcoming"}
                        </span>
                        {remainingSec !== null && remainingSec >= 0 && (
                          <span className="alarm-countdown mono">
                            {formatReverseCountdown(remainingSec)}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* Bottom row: 7 circular station slots (ordered active alerts in green, remaining empty slots blank gray) */}
                <div className="alarm-station-circles" aria-label="Station Alert Codes">
                  {circleSlots.map((code, idx) =>
                    code ? (
                      <button
                        key={`${tr.trainNumber}-${code}`}
                        type="button"
                        className="station-circle-pill active mono"
                        title={`${code} alert ON (tap to remove)`}
                        onClick={() => toggleTrainStationCode(tr.trainNumber, code)}
                      >
                        {code}
                      </button>
                    ) : (
                      <button
                        key={`${tr.trainNumber}-blank-${idx}`}
                        type="button"
                        className="station-circle-pill blank"
                        title="Tap to add station alert"
                        aria-label="Empty station alert slot"
                        onClick={() => {
                          setSetupSeeds([
                            {
                              trainNumber: tr.trainNumber,
                              trainName: tr.trainName,
                              fromCode: cfg?.fromCode || st?.sourceStation || "",
                              toCode: cfg?.toCode || st?.destinationStation || tr.transferCode,
                            },
                          ]);
                          setSetupOpen(true);
                        }}
                      />
                    )
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Top-Right Settings Gear Modal */}
      {settingsOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Set Alert Settings"
        >
          <div className="modal-sheet">
            <div className="modal-header">
              <div>
                <h2 className="modal-title mono">ALERT SETTINGS</h2>
                <p className="modal-subtitle">
                  Set Station Codes (e.g. PNBE), Every-N Stops &amp; Custom Hindi Voice
                </p>
              </div>
              <button
                type="button"
                className="modal-close-btn"
                aria-label="Close alert settings"
                onClick={() => setSettingsOpen(false)}
              >
                ×
              </button>
            </div>

            <div className="modal-body-scroll" style={{ padding: 14, gap: 12 }}>
              {/* 1. User-set Station Codes for the circular pills */}
              <div className="settings-modal-block">
                <span className="field-label" style={{ color: "#0f172a" }}>
                  ALERT STATION CODES (SHOWN IN GREEN CIRCLES)
                </span>
                <form
                  className="station-code-add-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = newStationInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
                    if (!clean) return;
                    if (!prefs.stationAlertTargetCodes.includes(clean)) {
                      const updated = [...prefs.stationAlertTargetCodes, clean];
                      onUpdatePrefs({
                        ...prefs,
                        stationAlertTargetCodes: updated,
                        stationAlertTargetCode: updated[0] || "",
                      });
                    }
                    setNewStationInput("");
                  }}
                >
                  <input
                    type="text"
                    maxLength={6}
                    placeholder="Enter Station Code (e.g. PNBE)"
                    value={newStationInput}
                    onChange={(e) => setNewStationInput(e.target.value.toUpperCase())}
                  />
                  <button type="submit" className="btn btn-primary">
                    + ADD
                  </button>
                </form>

                {prefs.stationAlertTargetCodes.length > 0 && (
                  <div className="settings-chips-wrap">
                    {prefs.stationAlertTargetCodes.map((code) => (
                      <button
                        key={`sel-${code}`}
                        type="button"
                        className="station-circle-pill active mono"
                        onClick={() => toggleStationCodeChip(code)}
                        title="Tap to remove"
                      >
                        {code} ×
                      </button>
                    ))}
                  </div>
                )}

                {primaryStops.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <span className="wimt-mini-label">Quick pick from route:</span>
                    <div className="settings-chips-wrap" style={{ marginTop: 4 }}>
                      {primaryStops.slice(0, 12).map((s) => {
                        const active = prefs.stationAlertTargetCodes.includes(s.code);
                        return (
                          <button
                            key={`qp-${s.code}`}
                            type="button"
                            className={`station-circle-pill mono ${active ? "active" : ""}`}
                            onClick={() => toggleStationCodeChip(s.code)}
                          >
                            {s.code}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* 2. Every N Station Stops */}
              <div className="settings-modal-block">
                <span className="field-label" style={{ color: "#0f172a" }}>
                  ALERT EVERY (N) STATION STOPS (WHEN NO SPECIFIC CODE SET)
                </span>
                <div className="interval-controls" style={{ marginTop: 6 }}>
                  {[1, 2, 3, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={prefs.stationAlertInterval === n ? "tf-pill active" : "tf-pill"}
                      onClick={() => onUpdatePrefs({ ...prefs, stationAlertInterval: n })}
                    >
                      {n === 1 ? "Every 1" : `Every ${n}`}
                    </button>
                  ))}
                  <label className="custom-stop-input mono" style={{ color: "#334155" }}>
                    <span>Custom:</span>
                    <input
                      type="number"
                      min={1}
                      max={15}
                      value={prefs.stationAlertInterval}
                      onChange={(e) => {
                        const val = Math.max(1, Math.min(15, Number(e.target.value) || 1));
                        onUpdatePrefs({ ...prefs, stationAlertInterval: val });
                      }}
                    />
                  </label>
                </div>
              </div>

              {/* 3. Custom Hindi / Hinglish Voice Message */}
              <div className="settings-modal-block">
                <span className="field-label" style={{ color: "#0f172a" }}>
                  CUSTOM HINDI / HINGLISH VOICE MESSAGE
                </span>
                <textarea
                  rows={2}
                  className="custom-alert-textarea light"
                  value={prefs.customStationAlertText}
                  onChange={(e) =>
                    onUpdatePrefs({ ...prefs, customStationAlertText: e.target.value })
                  }
                  placeholder="e.g. {station} aa gaya hai! Saman check kar lein, agla stop {next}."
                />
                <span className="card-footnote" style={{ color: "#475569" }}>
                  Use <code className="mono">{"{station}"}</code> &amp;{" "}
                  <code className="mono">{"{next}"}</code> or leave blank for default Hindi alert.
                </span>
              </div>

              {/* 4. GPS + Net Diagnostics & Test Actions */}
              <div className="settings-modal-block">
                <div className="voice-controls">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={netBusy || !primaryTrainNum}
                    onClick={() => void checkNetNow()}
                  >
                    {netBusy ? "CHECKING..." : "CHECK GPS + NET NOW"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handleSimulateNextStop}
                  >
                    SIMULATE NEXT STOP
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => audioService.stopSpeech()}
                  >
                    MUTE VOICE
                  </button>
                </div>
                <p className="card-footnote mono" style={{ color: "#475569", marginTop: 6 }}>
                  GPS: {prefs.gpsAlertSourceEnabled ? "ON" : "OFF"} (
                  {lastFix ? `${lastFix.lat.toFixed(3)}, ${lastFix.lon.toFixed(3)}` : "waiting"})
                  {" • "}NET: {prefs.netAlertSourceEnabled ? "ON" : "OFF"}
                  {lastNetCheckAt ? ` (${lastNetCheckAt})` : ""}
                </p>

                {logs.length > 0 && (
                  <div className="station-log-list" style={{ marginTop: 8 }}>
                    {logs.map((entry) => (
                      <div key={entry.id} className="station-log-item">
                        <div className="log-top-row">
                          <strong className="mono">
                            {entry.trainNumber} • #{entry.stopIndex} {entry.stationCode}
                          </strong>
                          <HonestyBadge
                            badge={entry.source === "SIMULATED" ? "SIMULATED" : "LIVE"}
                          />
                        </div>
                        <div className="log-msg">{entry.spokenText}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <StationAlertSetupModal
        isOpen={setupOpen}
        stations={stations}
        initialTrains={setupSeeds}
        existingConfigs={prefs.alertTrainConfigs ?? {}}
        onClose={() => setSetupOpen(false)}
        onConfirm={handleConfirmAlertConfigs}
      />
    </section>
  );
}
