# Fog Mode — Deterministic Risk Modelling & Alert Policy

All connection-risk decisions and escalation gates are pure JavaScript functions in [`backend/src/coreLogic.mjs`](../backend/src/coreLogic.mjs) with zero AWS SDK imports and zero runtime LLM inference. Every verdict is reproducible and auditable via exported Decision Trace JSON (`evidence/sample-audit.json` or the in-app **↓ Trace JSON** button).

---

## 1. Weather Visibility Classification

`getStationWeather()` fetches `current=visibility,temperature_2m,weather_code&hourly=visibility&forecast_hours=1` from Open-Meteo (cached 7 minutes in DynamoDB `WEATHER#{stationCode}`).

- Missing/`null`/`NaN` visibility fields are explicitly guarded (`Number(null) === 0` is prevented) and fall back safely to `1200 m` (`LIVE_OPEN_METEO`) or `1000 m` (`FALLBACK_UNAVAILABLE` on HTTP error or `4.5s` timeout).
- `classifyFogSeverity(visibilityMeters)`:
  - `< 200 m` -> **`DENSE_FOG`**
  - `< 600 m` -> **`MODERATE_FOG`**
  - `>= 600 m` -> **`CLEAR`**

---

## 2. Smooth Continuous Visibility-to-Speed Curve (`50 m` → `600 m`)

Instead of abrupt binary speed drops or fixed `+25m / +10m` penalties, `computeFogSpeedCurve(visibilityMeters)` models speed degradation monotonically across `[50 m, 600 m]`:

$$u = \operatorname{clamp}\left(\frac{\text{vis} - 50}{600 - 50},\, 0,\, 1\right)$$

$$\text{smooth}(u) = 3u^2 - 2u^3$$

$$\text{speedRatio} = 0.42 + 0.58 \cdot \text{smooth}(u)$$

- `fogSpeedCapKmh = round(95 * speedRatio)` (tapers smoothly from `95 km/h` at `>= 600 m`, through `~50 km/h` at `200 m`, down to `40 km/h` floor at `<= 50 m`).
- **With GPS (`hasGps`):**
  - `remainingDistanceKm = haversineKm(currentLat, currentLon, station.lat, station.lon)`
  - `effectiveSpeedKmh = min(rawGpsSpeed || fogSpeedCapKmh, fogSpeedCapKmh)` (in non-clear fog)
  - `fogPenaltyMin = max(0, round((d / effectiveSpeedKmh - d / 95) * 60))`
- **Without GPS (`STATIC_FOG_FALLBACK`):**
  - `staticFallbackPenaltyMin = max(1, round(32 * (1 - smooth(u))))` when `vis < 600 m`, and `0` when `vis >= 600 m`.

---

## 3. Stale-Data Drift & Asymmetric Confidence Interval (`marginRange`)

### Patchy Data Drift
- When `lastApiUpdateAgeMin >= 30`, sets `staleDataWarning = true`.
- In foggy weather (`fogSeverity !== "CLEAR"`), adds `staleDriftMin = round(lastApiUpdateAgeMin * 0.4)` to account for unreported train crawl between stale updates.

### Margin Confidence Interval (`computeConfidenceBand`)
Rather than showing only a single point estimate (`remainingMarginMin`), Fog Mode computes an asymmetric `[pessimisticMin, optimisticMin]` interval (`pessimisticMin <= expectedMin <= optimisticMin`):

- **Downside Spread (`pessimistic`):**
  `baseVarianceHalf + fogSpread + round(0.25 * lastApiUpdateAgeMin) + noGpsUncertainty`
  where `fogSpread` is `6m` (`DENSE_FOG`), `3m` (`MODERATE_FOG`), or `1m` (`CLEAR`), and `noGpsUncertainty` is `4m` if GPS is absent.
- **Upside Spread (`optimistic`):**
  `round(0.4 * historicalVarianceMin) + (CLEAR ? 2 : 1) + (age >= 30 ? 3 : 1)`.

---

## 4. Platform Transfer Walk Buffer

`calculatePlatformBuffer()` uses real junction dimensions in [`backend/data/stations.json`](../backend/data/stations.json):

- `walkSpeedMps`: `1.15 m/s` (`solo`), `0.70 m/s` (`family`), or live **`GPS_WALK_AUTO`** speed when measured walking speed lies in `[0.45, 1.60] m/s`.
- `exitAndBridgeMin`: `7 min` (`solo`) or `10 min` (`family`).
- `platformBufferMin = ceil((maxWalkMeters / walkSpeedMps) / 60 + exitAndBridgeMin)`.

### Verdict Rules
$$\text{remainingMarginMin} = \text{scheduledGapMin} - (\text{reportedDelayMin} + \text{fogPenaltyMin} + \text{staleDriftMin})$$

- `< platformBufferMin` -> **`MISSED`**
- `< platformBufferMin + 15` -> **`AT_RISK`**
- Else -> **`SAFE`**

---

## 5. Alert Policy & Debounce Logic (False-Alarm vs Missed-Connection Trade-off)

Alert gating is enforced in `shouldTriggerEscalation()` ([`backend/src/coreLogic.mjs`](../backend/src/coreLogic.mjs)) and `persistAndMaybeEscalate()` ([`backend/src/awsClients.mjs`](../backend/src/awsClients.mjs)):

| Situation / Reason Code | Action | Engineering Rationale |
|---|---|---|
| `STATUS_SAFE` (`margin >= buffer + 15`) | **Suppress** | Safe transfer margin; prevents unnecessary Polly MP3 + SNS email cost. |
| `SENSOR_CONFLICT_SUPPRESSED` (`LIVE` dense fog `<200m` vs onboard GPS `>= 80 km/h` while `AT_RISK`) | **Suppress `AT_RISK` alert** | Prevents false alarms caused by coarse Open-Meteo grid fog when live GPS proves normal cruising speed. |
| Imminent `MISSED` (even if `sensorConflict: true`) | **Fire immediately** | Safety-first invariant: never suppress an imminent `MISSED` connection below walking buffer. |
| `NEW_ALERT_TRANSITION` (`SAFE -> AT_RISK` or `SAFE -> MISSED`) | **Fire** | Triggers Step Functions `EscalationStateMachine`, Amazon Polly MP3, and primary SNS email. |
| `ESCALATED_TO_MISSED` (`AT_RISK -> MISSED`) | **Fire (bypasses 10m debounce)** | Severity deteriorated critically — alerts immediately even within the 10-minute debounce window. |
| `DEBOUNCED` (within `10 minutes` of `lastAlertAt`) | **Suppress** | Eliminates duplicate emails/MP3s on noisy repeated GPS or EventBridge polls. |
| `NO_ESCALATING_TRANSITION` (`AT_RISK -> AT_RISK` / `MISSED -> MISSED`) | **Suppress** | Escalation already triggered for the current state; avoids duplicate workflows. |
| `MAX_ALERT_COUNT_REACHED` (`alertCount >= 3`) | **Suppress** | Hard per-trip safety ceiling protecting user inbox and AWS spend. |
| `ALREADY_ACKNOWLEDGED` / `TRIP_COMPLETED` | **Suppress** | User acknowledged the alert or finished the journey. |

---

## 6. Boundary Unit Test Coverage (`22 / 22` Passing)

Verified via `npm --prefix backend test` ([`backend/tests/coreLogic.test.mjs`](../backend/tests/coreLogic.test.mjs)):
- Exact visibility boundaries: `199m` vs `200m`, `599m` vs `600m`, `null` / `NaN` / `Infinity`.
- Smooth `[50m, 600m]` curve clamping & strict monotonicity.
- Stale telemetry boundary: `29m` vs `30m` in fog vs `CLEAR` weather.
- `GPS_WALK_AUTO` vs `solo`/`family` & out-of-range `[0.45, 1.6]` speed fallbacks.
- Confidence band invariants (`pessimistic <= expected <= optimistic`) under stale/no-GPS drift.
- `SENSOR_CONFLICT_SUPPRESSED` on `AT_RISK` vs non-suppression on `MISSED`.
- Exact `10-minute` (`ALERT_DEBOUNCE_MS`) boundary, `maxAlertCount`, `acknowledged`, and `completed` gates.
- Open-Meteo `AbortError` timeout, HTTP `500`, `null` JSON visibility fallback, and `GPS_REPLAY` override isolation.
