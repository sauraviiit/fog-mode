export type HonestyBadge = "LIVE" | "PRELOADED" | "SIMULATED";

export type TripStatus = "SAFE" | "AT_RISK" | "MISSED" | "COMPLETED" | "ARCHIVED";

export type TravelerType = "solo" | "family";

export type TrackingMode = "LIVE" | "GPS_REPLAY";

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

export interface BufferBreakdown {
  travelerType: TravelerType;
  maxWalkMeters: number;
  walkSpeedMps: number;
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
  platformBufferMin: number;
  bufferBreakdown: BufferBreakdown;
  remainingDistanceKm: number | null;
  effectiveSpeedKmh: number | null;
  rawGpsSpeedKmh: number | null;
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
  platformBufferMin?: number;
  remainingDistanceKm?: number | null;
  effectiveSpeedKmh?: number | null;
  physicsSource?: string;
  physicsBadge?: HonestyBadge;
  weather?: WeatherSnapshot;
  rescueTrains?: RescueTrain[];
  lastEvaluation?: TripEvaluation;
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
