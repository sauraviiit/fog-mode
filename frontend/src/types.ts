export type HonestyBadge = "LIVE" | "PRELOADED" | "SIMULATED";

export type FogSeverity = "DENSE_FOG" | "MODERATE_FOG" | "CLEAR";

export type TripStatus = "SAFE" | "AT_RISK" | "MISSED" | "COMPLETED" | "ARCHIVED";

export type TravelerType = "solo" | "family";

export type TrackingMode = "LIVE" | "GPS_REPLAY";

export type AppTab = "my_train" | "predict" | "alert" | "profile";

export type ActivityState = "STATIONARY" | "WALKING" | "SLOW_TRANSIT" | "IN_TRAIN" | "UNKNOWN";

export interface RescueTrain {
  trainNumber: string;
  trainName: string;
  departure: string;
  destination: string;
  frequency: string;
  notes: string;
}

export interface Station {
  code: string;
  name: string;
  state: string;
  lat: number;
  lon: number;
  platformCount: number;
  maxWalkMeters: number;
  rescueTrains: RescueTrain[];
}

export interface WeatherSnapshot {
  visibilityMeters: number;
  temperatureC: number | null;
  weatherCode: number | null;
  fogSeverity: "CLEAR" | "MODERATE_FOG" | "DENSE_FOG";
  weatherSource: string;
  honestyBadge: HonestyBadge;
  cached: boolean;
  weatherError?: string;
  fetchedAt: string;
}

export interface MarginRange {
  pessimisticMin: number;
  expectedMin: number;
  optimisticMin: number;
  staleUncertaintyMin?: number;
  varianceMin?: number;
  label: string;
}

export interface BufferBreakdown {
  travelerType: TravelerType;
  maxWalkMeters: number;
  walkSpeedMps: number;
  walkSpeedSource?: string;
  exitAndBridgeMin: number;
  platformBufferMin: number;
}

export interface TripEvaluation {
  status: TripStatus;
  reason: string;
  summaryTextHi: string;
  mode: TrackingMode;
  scheduledGapMin: number;
  reportedDelayMin: number;
  fogPenaltyMin: number;
  staleDataWarning: boolean;
  staleDriftMin: number;
  lastApiUpdateAgeMin: number;
  totalLossMin: number;
  remainingMarginMin: number;
  marginRange?: MarginRange;
  fogSpeedRatio?: number;
  fogSpeedCapKmh?: number;
  sensorConflict?: boolean;
  platformBufferMin: number;
  bufferBreakdown: BufferBreakdown;
  remainingDistanceKm: number | null;
  effectiveSpeedKmh: number | null;
  rawGpsSpeedKmh: number | null;
  detectedActivity?: ActivityState;
  physicsSource: string;
  physicsBadge: HonestyBadge;
  weather: WeatherSnapshot;
  rescueTrains: RescueTrain[];
  evaluatedAt: string;
}

export interface TripRecord {
  tripId: string;
  incomingTrain: string;
  connectingTrain: string;
  transferStationCode: string;
  transferStationName: string;
  scheduledGapMin: number;
  travelerType: TravelerType;
  primaryContact: string;
  backupContact: string;
  mode: TrackingMode;
  status: TripStatus;
  acknowledged: boolean;
  ackAt: string | null;
  tripCompleted?: boolean;
  alertCount: number;
  lastAlertAt: string | null;
  lastExecutionArn?: string | null;
  pollyAudioUrl: string | null;
  pollyVoiceId?: string;
  pollyGeneratedAt?: string;
  reason?: string;
  summaryTextHi?: string;
  reportedDelayMin?: number;
  fogPenaltyMin?: number;
  staleDriftMin?: number;
  staleDataWarning?: boolean;
  lastApiUpdateAgeMin?: number;
  remainingMarginMin?: number;
  marginRange?: MarginRange;
  fogSpeedRatio?: number;
  fogSpeedCapKmh?: number;
  sensorConflict?: boolean;
  platformBufferMin?: number;
  remainingDistanceKm?: number | null;
  effectiveSpeedKmh?: number | null;
  physicsSource?: string;
  physicsBadge?: HonestyBadge;
  weather?: WeatherSnapshot;
  rescueTrains?: RescueTrain[];
  lastEvaluation?: TripEvaluation;
  lastEvaluatedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface EscalationInfo {
  triggered: boolean;
  reason: string;
  executionName?: string;
  executionArn: string | null;
  waitSeconds?: number;
}

export interface CreateTripPayload {
  incomingTrain: string;
  connectingTrain: string;
  transferStationCode: string;
  scheduledGapMin: number;
  travelerType: TravelerType;
  primaryContact: string;
  backupContact: string;
  mode: TrackingMode;
  reportedDelayMin?: number;
  currentLat?: number;
  currentLon?: number;
  gpsSpeedKmh?: number;
}

export interface EvaluateTripPayload {
  mode: TrackingMode;
  currentLat?: number;
  currentLon?: number;
  gpsSpeedKmh?: number;
  reportedDelayMin?: number;
  lastApiUpdateAgeMin?: number;
  overrideVisibilityMeters?: number;
  shareTrainTelemetry?: boolean;
}

export interface PeerTrainTelemetry {
  trainNumber: string;
  lat: number;
  lon: number;
  speedKmh: number | null;
  reportedDelayMin: number;
  observedAt: string;
  ageMin: number;
}

export interface LokoStationOption {
  code: string;
  name: string;
}

export interface LokoTrainMatch {
  trainNumber: string;
  trainName: string;
}

export interface LokoRouteStop {
  stn_code: string;
  stn_name: string;
  arr_time?: number;
  dep_time?: number;
  day_num?: number;
  km?: number;
  platform?: string;
}

export interface LokoRouteTrain {
  number: string;
  name: string;
  dep_time: string;
  arr_time: string;
  duration: string;
  distance_km: number;
  runs_today: boolean;
  from_code?: string;
  to_code?: string;
  from_stop?: LokoRouteStop;
  to_stop?: LokoRouteStop;
}

export interface LokoScheduleStop {
  station_code: string;
  station_name?: string;
  sno: number;
  stops: boolean;
  departed?: boolean;
  distance: number;
  platform?: string;
  sch_arrival_time: string;
  actual_arrival_time: string;
  sch_departure_time: string;
  actual_departure_time: string;
  sch_arrival_date?: string;
  actual_arrival_date?: string;
  delay_in_arrival: number;
  delay_in_departure: number;
  sch_arrival_tm?: number;
  sch_departure_tm?: number;
  actual_arrival_tm?: number;
  actual_departure_tm?: number;
}

export interface LokoLiveStatus {
  trainNumber: string;
  trainName: string;
  sourceStation: string;
  destinationStation: string;
  curStn: string;
  lastPassedHaltCode?: string;
  nextStn: string;
  nextArrivalTime: string;
  lat: number | null;
  lng: number | null;
  delayMin: number;
  hasDeparted: boolean;
  departedCurStn?: boolean;
  runningStatus?: string;
  distanceCoveredKm?: number | null;
  lastUpdatedText?: string;
  startDate?: string;
  lastUpdateIsoDate: string;
  daysSchedule: LokoScheduleStop[];
}

export interface PickedTrainLeg {
  trainNumber: string;
  trainName: string;
  label: string;
  fromCode: string;
  toCode: string;
  transferStationCode: string;
  arriveTime: string;
  departTime: string;
  travelDate?: string; // YYYY-MM-DD departure date
  arriveDate?: string; // YYYY-MM-DD arrival date
  arriveEpochSec?: number;
  departEpochSec?: number;
  delayMin: number;
  isPastSchedule?: boolean;
  lat?: number;
  lon?: number;
}

export interface LokoStationDelaySummary {
  station_code: string;
  station_name: string;
  right_time_runs: number;
  slight_delay_runs: number;
  significant_delay_runs: number;
  cancelled_or_unknown_runs: number;
  avg_delay_min: number;
}

export interface LokoHistoryDay {
  date: string;
  delays: Record<string, number>;
}

export interface LokoDelayHistory {
  trainNumber: string;
  trainName: string;
  origin: string;
  destination: string;
  stationSummary: LokoStationDelaySummary[];
  historyByDate: LokoHistoryDay[];
}

export interface LokoGeoPoint {
  code: string;
  name: string;
  lat: number;
  lon: number;
  km: number;
  isStop: boolean;
  arrTime?: string;
  depTime?: string;
  platform?: string;
}

export interface LokoTrainRouteGeo {
  trainNumber: string;
  lineCoords: Array<[number, number]>; // [lon, lat]
  points: LokoGeoPoint[];
}

export interface GpsWaypoint {
  step: number;
  label: string;
  corridorSegment: string;
  lat: number;
  lon: number;
  gpsSpeedKmh: number;
  reportedDelayMin: number;
  overrideVisibilityMeters: number;
  defaultApiAgeMin: number;
  note: string;
}

export interface TrainStop {
  stationCode: string;
  stationName: string;
  arrive: string; // HH:mm
  depart: string; // HH:mm
  dayOffset: number;
  distanceKm: number;
}

export interface TrainSchedule {
  trainNumber: string;
  trainName: string;
  runsOn: string;
  stops: TrainStop[];
  /** Simulated running snapshot for demo/web testing until live NTES/IRCTC API is connected */
  simulatedProgress?: {
    hasDeparted: boolean;
    currentStationCode: string;
    currentStationName: string;
    nextStationCode: string;
    nextStationName: string;
    nextArrivalTime: string;
    delayMin: number;
  };
}

export interface DirectTrainOption {
  kind: "DIRECT";
  id: string;
  fromStation: TrainStop;
  toStation: TrainStop;
  train: TrainSchedule;
  durationMin: number;
}

export interface ConnectingTrainOption {
  kind: "CONNECTING";
  id: string;
  fromCode: string;
  toCode: string;
  transferCode: string;
  transferName: string;
  firstLeg: {
    train: TrainSchedule;
    fromStop: TrainStop;
    transferStop: TrainStop;
  };
  secondLeg: {
    train: TrainSchedule;
    transferStop: TrainStop;
    toStop: TrainStop;
  };
  scheduledGapMin: number;
  totalDurationMin: number;
}

export interface LiveTrainTrackingView {
  hasDeparted: boolean;
  currentStationLabel: string;
  nextStationLabel: string;
  nextArrivalTime: string;
  destinationArrivalTime: string;
  timeToDestinationText: string;
  delayMin: number;
  badge: HonestyBadge;
}
