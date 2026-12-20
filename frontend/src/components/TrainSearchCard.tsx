import { useEffect, useMemo, useState } from "react";
import { getTodayIsoDate, lokoService } from "../services/lokoService";
import type {
  CreateTripPayload,
  LokoStationOption,
  PickedTrainLeg,
  Station,
  TrackingMode,
  TravelerType,
} from "../types";
import { TrainPickerModal, addDaysIso, type Train1TimeConstraint } from "./TrainPickerModal";

interface Props {
  stations: Station[];
  busy: boolean;
  travelerType: TravelerType;
  mode: TrackingMode;
  primaryContact: string;
  backupContact: string;
  targetSlot: "train1" | "train2";
  travelDate: string;
  onChangeTravelDate: (dateIso: string) => void;
  modalOpenSignal?: number;
  suggestedFromForTrain2?: string;
  train1Constraint?: Train1TimeConstraint | null;
  onBeginTopSearch?: () => void;
  onSkipTrain2?: () => void;
  onPickTrainLeg: (slot: "train1" | "train2", leg: PickedTrainLeg) => void;
  onPickConnectingPair: (leg1: PickedTrainLeg, leg2: PickedTrainLeg) => void;
  onAddTrip: (payload: CreateTripPayload) => Promise<void>;
}

const DEFAULT_HUBS: LokoStationOption[] = [
  { code: "NDLS", name: "New Delhi" },
  { code: "CNB", name: "Kanpur Central" },
  { code: "PRYJ", name: "Prayagraj Junction" },
  { code: "DDU", name: "Pt. Deen Dayal Upadhyaya Jn" },
  { code: "PNBE", name: "Patna Junction" },
  { code: "GWL", name: "Gwalior Junction" },
  { code: "LKO", name: "Lucknow Charbagh" },
];

export function TrainSearchCard({
  stations,
  busy,
  travelerType,
  mode,
  primaryContact,
  backupContact,
  targetSlot,
  travelDate,
  onChangeTravelDate,
  modalOpenSignal = 0,
  suggestedFromForTrain2,
  train1Constraint = null,
  onBeginTopSearch,
  onSkipTrain2,
  onPickTrainLeg,
  onPickConnectingPair,
  onAddTrip,
}: Props) {
  const [fromCode, setFromCode] = useState("");
  const [fromText, setFromText] = useState("");
  const [fromSuggestions, setFromSuggestions] = useState<LokoStationOption[]>([]);
  const [fromOpen, setFromOpen] = useState(false);

  const [toCode, setToCode] = useState("");
  const [toText, setToText] = useState("");
  const [toSuggestions, setToSuggestions] = useState<LokoStationOption[]>([]);
  const [toOpen, setToOpen] = useState(false);

  const [validationMsg, setValidationMsg] = useState<string | null>(null);
  const [isPopupOpen, setIsPopupOpen] = useState(false);

  const awsHubs = useMemo(() => {
    if (stations.length > 0) return stations.map((s) => ({ code: s.code, name: s.name }));
    return DEFAULT_HUBS;
  }, [stations]);

  useEffect(() => {
    if (modalOpenSignal > 0) {
      if (targetSlot === "train2" && suggestedFromForTrain2) {
        const st = awsHubs.find((h) => h.code === suggestedFromForTrain2);
        setFromCode(suggestedFromForTrain2);
        setFromText(st ? `${st.code} - ${st.name}` : suggestedFromForTrain2);
        if (toCode === suggestedFromForTrain2) {
          setToCode("");
          setToText("");
        }
      }
      setValidationMsg(null);
      setIsPopupOpen(true);
    }
  }, [modalOpenSignal, targetSlot, suggestedFromForTrain2, awsHubs, toCode]);

  useEffect(() => {
    if (!fromOpen) return;
    const q = fromText.trim();
    if (q.length < 2) {
      setFromSuggestions(awsHubs);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await lokoService.searchStations(q.split(" - ")[0]);
        setFromSuggestions(res.length > 0 ? res : awsHubs);
      } catch {
        setFromSuggestions(awsHubs);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [fromText, fromOpen, awsHubs]);

  useEffect(() => {
    if (!toOpen) return;
    const q = toText.trim();
    if (q.length < 2) {
      setToSuggestions(awsHubs);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await lokoService.searchStations(q.split(" - ")[0]);
        setToSuggestions(res.length > 0 ? res : awsHubs);
      } catch {
        setToSuggestions(awsHubs);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [toText, toOpen, awsHubs]);

  function resolveStationInput(rawText: string, pool: LokoStationOption[]): LokoStationOption | null {
    const val = rawText.trim();
    if (!val) return null;
    const dashMatch = val.match(/^([A-Za-z]{2,5})\s*-\s*(.+)$/);
    if (dashMatch) {
      return { code: dashMatch[1].toUpperCase(), name: dashMatch[2].trim() };
    }
    const upper = val.toUpperCase();
    const byCode = pool.find((h) => h.code.toUpperCase() === upper);
    if (byCode) return byCode;
    const lower = val.toLowerCase();
    const byName = pool.find(
      (h) => h.name.toLowerCase() === lower || h.name.toLowerCase().startsWith(lower)
    );
    return byName ?? null;
  }

  function handleStationChange(side: "from" | "to", value: string) {
    setValidationMsg(null);
    const pool = side === "from" ? [...fromSuggestions, ...awsHubs] : [...toSuggestions, ...awsHubs];
    const resolved = resolveStationInput(value, pool);

    if (side === "from") {
      setFromText(value);
      setFromOpen(true);
      setFromCode(resolved ? resolved.code : "");
    } else {
      setToText(value);
      setToOpen(true);
      setToCode(resolved ? resolved.code : "");
    }
  }

  function pickStation(side: "from" | "to", st: LokoStationOption) {
    setValidationMsg(null);
    if (side === "from") {
      setFromCode(st.code);
      setFromText(`${st.code} - ${st.name}`);
      setFromOpen(false);
    } else {
      setToCode(st.code);
      setToText(`${st.code} - ${st.name}`);
      setToOpen(false);
    }
  }

  function handleSwap() {
    setValidationMsg(null);
    setFromOpen(false);
    setToOpen(false);
    setFromCode(toCode);
    setFromText(toText);
    setFromSuggestions(toSuggestions);
    setToCode(fromCode);
    setToText(fromText);
    setToSuggestions(fromSuggestions);
  }

  async function handleFindSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFromOpen(false);
    setToOpen(false);

    let resolvedFrom = fromCode;
    let resolvedTo = toCode;

    // Auto-resolve typed station name/code if user didn't tap dropdown option
    if (!resolvedFrom && fromText.trim().length >= 2) {
      const localMatch = resolveStationInput(fromText, [...fromSuggestions, ...awsHubs]);
      if (localMatch) {
        resolvedFrom = localMatch.code;
        setFromCode(localMatch.code);
        setFromText(`${localMatch.code} - ${localMatch.name}`);
      } else {
        try {
          const remote = await lokoService.searchStations(fromText.trim());
          if (remote[0]) {
            resolvedFrom = remote[0].code;
            setFromCode(remote[0].code);
            setFromText(`${remote[0].code} - ${remote[0].name}`);
          }
        } catch {
          // Ignore network fallback; validation prompt handles empty resolvedFrom
        }
      }
    }

    if (!resolvedTo && toText.trim().length >= 2) {
      const localMatch = resolveStationInput(toText, [...toSuggestions, ...awsHubs]);
      if (localMatch) {
        resolvedTo = localMatch.code;
        setToCode(localMatch.code);
        setToText(`${localMatch.code} - ${localMatch.name}`);
      } else {
        try {
          const remote = await lokoService.searchStations(toText.trim());
          if (remote[0]) {
            resolvedTo = remote[0].code;
            setToCode(remote[0].code);
            setToText(`${remote[0].code} - ${remote[0].name}`);
          }
        } catch {
          // Ignore
        }
      }
    }

    if (!resolvedFrom || !resolvedTo) {
      setValidationMsg("Fill both From Station and To Station first.");
      if (!resolvedFrom) setFromOpen(true);
      else setToOpen(true);
      return;
    }

    if (resolvedFrom === resolvedTo) {
      setValidationMsg("From Station and To Station cannot be the same.");
      setToOpen(true);
      return;
    }

    setValidationMsg(null);
    onBeginTopSearch?.();
    setIsPopupOpen(true);
  }

  const todayIso = getTodayIsoDate();
  const tomorrowIso = addDaysIso(todayIso, 1);

  return (
    <section className="search-section" aria-label="Train Search">
      <form className="wimt-search-card" onSubmit={(e) => void handleFindSubmit(e)}>
        <div className="wimt-inputs-wrap">
          <div className="wimt-row">
            <span className="wimt-dot" aria-hidden="true" />
            <div className="wimt-field">
              <span className="wimt-mini-label">From Station</span>
              <input
                type="text"
                aria-label="From Station"
                value={fromText}
                onFocus={() => setFromOpen(true)}
                onChange={(e) => handleStationChange("from", e.target.value)}
                placeholder="Select From Station (e.g. NDLS, Delhi)"
              />
            </div>
            {fromText && (
              <button
                type="button"
                className="wimt-clear-btn"
                aria-label="Clear From Station"
                onClick={() => {
                  setFromText("");
                  setFromCode("");
                  setFromOpen(true);
                }}
              >
                ×
              </button>
            )}
          </div>

          {fromOpen && fromSuggestions.length > 0 && (
            <div className="station-dropdown">
              {fromSuggestions.map((st) => (
                <button
                  key={`from-${st.code}`}
                  type="button"
                  className="station-option"
                  onClick={() => pickStation("from", st)}
                >
                  <strong className="mono">{st.code}</strong>
                  <span>{st.name}</span>
                </button>
              ))}
            </div>
          )}

          <div className="wimt-divider-wrap">
            <div className="wimt-divider" />
            <button
              type="button"
              className="wimt-swap-btn"
              aria-label="Swap From and To Stations"
              onClick={handleSwap}
              title="Swap From & To stations"
            >
              ⇅
            </button>
          </div>

          <div className="wimt-row">
            <span className="wimt-dot wimt-dot-dest" aria-hidden="true" />
            <div className="wimt-field">
              <span className="wimt-mini-label">To Station</span>
              <input
                type="text"
                aria-label="To Station"
                value={toText}
                onFocus={() => setToOpen(true)}
                onChange={(e) => handleStationChange("to", e.target.value)}
                placeholder="Select To Station (e.g. CNB, Patna)"
              />
            </div>
            {toText && (
              <button
                type="button"
                className="wimt-clear-btn"
                aria-label="Clear To Station"
                onClick={() => {
                  setToText("");
                  setToCode("");
                  setToOpen(true);
                }}
              >
                ×
              </button>
            )}
          </div>

          {toOpen && toSuggestions.length > 0 && (
            <div className="station-dropdown">
              {toSuggestions.map((st) => (
                <button
                  key={`to-${st.code}`}
                  type="button"
                  className="station-option"
                  onClick={() => pickStation("to", st)}
                >
                  <strong className="mono">{st.code}</strong>
                  <span>{st.name}</span>
                </button>
              ))}
            </div>
          )}

          <div className="wimt-divider" />

          {/* Journey Date row (remembered across searches & popup) */}
          <div className="wimt-date-row">
            <div className="wimt-field" style={{ flex: 1 }}>
              <span className="wimt-mini-label">Journey Date</span>
              <input
                type="date"
                aria-label="Journey Date"
                className="mono"
                value={travelDate}
                min={todayIso}
                onChange={(e) => {
                  if (e.target.value) onChangeTravelDate(e.target.value);
                }}
              />
            </div>
            <div className="date-quick-pills">
              <button
                type="button"
                className={travelDate === todayIso ? "tf-pill active" : "tf-pill"}
                onClick={() => onChangeTravelDate(todayIso)}
              >
                Today
              </button>
              <button
                type="button"
                className={travelDate === tomorrowIso ? "tf-pill active" : "tf-pill"}
                onClick={() => onChangeTravelDate(tomorrowIso)}
              >
                Tomorrow
              </button>
            </div>
          </div>
        </div>

        {validationMsg && (
          <p className="inline-error" role="alert">
            {validationMsg}
          </p>
        )}

        <button type="submit" className="wimt-find-btn">
          Find trains
        </button>
      </form>

      <TrainPickerModal
        isOpen={isPopupOpen}
        stations={stations}
        busy={busy}
        targetSlot={targetSlot}
        allowSlotSwitch={true}
        allowConnectingMode={true}
        autoAdvanceToTrain2={true}
        initialFromCode={fromCode}
        initialToCode={toCode}
        initialDate={travelDate}
        initialShowConnecting={false}
        train1Constraint={train1Constraint}
        enableTimeOfDayFilter={true}
        onClose={() => setIsPopupOpen(false)}
        onDateChange={onChangeTravelDate}
        onSkipTrain2={onSkipTrain2}
        onPickLeg={onPickTrainLeg}
        onPickConnectingPair={onPickConnectingPair}
        onAddCustomTrip={({ train1, train2, transferCode, gapMin }) => {
          void onAddTrip({
            incomingTrain: train1,
            connectingTrain: train2,
            transferStationCode: transferCode,
            scheduledGapMin: gapMin,
            travelerType,
            primaryContact,
            backupContact,
            mode,
          });
        }}
      />
    </section>
  );
}
