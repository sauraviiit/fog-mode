# Fog Mode

**Never miss a winter connecting train to dense fog—or miss your station stop while sleeping.**

**Fog Mode** evaluates real-time connection risk between an incoming train and an onward connecting train across North India's winter fog corridors, forecasts 1-year historical train delay margins, announces live Metro/Railway-style station arrival alerts in Hindi with digit-by-digit clarity, and escalates unacknowledged connection failures from a passenger's primary email to a backup family contact using **AWS Step Functions**, **Amazon Polly**, and **Amazon SNS**.

> Built as a serverless web-first & Capacitor-ready mobile utility in **AWS (`ap-southeast-2`, Sydney)**. Pure deterministic physics and timetable math make every verdict—no LLM guesswork or fabricated alerts.

| | |
|---|---|
| **Demo video** | https://youtu.be/DLe6bhj8Ue4 |
| **Live web app** | https://main.d16v5o0tmdbr5o.amplifyapp.com *(AWS Amplify Hosting, `ap-southeast-2`)* |
| **Android APK** | [`fog-mode-android-v1.0.0.apk` (GitHub Releases)](https://github.com/sauraviiit/fog-mode/releases/latest) |
| **Live API (`ap-southeast-2`)** | `https://tyfrj3d6s6.execute-api.ap-southeast-2.amazonaws.com` ([`/stations`](https://tyfrj3d6s6.execute-api.ap-southeast-2.amazonaws.com/stations)) |
| **Mobile app stack** | Capacitor 6 Android (`frontend/android/`) wrapping React + Vite via `frontend/src/services/` |
| **AWS Region** | `ap-southeast-2` (Sydney) — serverless & cost-guarded (`BillingMode: PAY_PER_REQUEST`, zero idle compute) |

---

## Why Fog Mode Exists

On North Indian winter trunks (Delhi–Kanpur–Prayagraj–Patna–Howrah), visibility drops below **200 m** overnight while passengers sleep through multi-hour delays, silent railway API stalls, and tight junction platform transfers. Standard live-status apps tell you *where* one train is—they do not answer the two decisions a passenger actually faces at 3:00 AM:

1. **Will my incoming train still make my connecting train across the foot-over-bridge—and if not, who wakes my family up if I miss the alert?**
2. **Even if my train crawls through dense fog with zero cellular signal, will my phone wake me up in Hindi *before* my station platform arrives?**

### What Makes It Different

- **Code decides, never an AI chatbot.** Smooth continuous visibility-to-speed curves (`50 m` to `600 m`), Haversine remaining-distance projections, stale-telemetry drift penalties (`>= 30 min`), confidence margin ranges (`pessimistic` to `optimistic`), and passenger walking buffers (`solo` vs `family` vs `GPS_WALK_AUTO`) are pure deterministic rules in [`backend/src/coreLogic.mjs`](backend/src/coreLogic.mjs), verified by **22 boundary unit tests** (`node --test`).
- **Two-tier human safety escalation.** An `AT_RISK` or `MISSED` transition triggers an AWS Step Functions `STANDARD` state machine that synthesizes a concise Hindi MP3 via Amazon Polly (`Kajal` neural), emails the primary passenger via SNS `FilterPolicy`, waits (`60s` replay / `600s` live) for acknowledgement, and automatically escalates to a backup family contact if unacknowledged.
- **Metro/Railway PA-grade Hindi voice alerts (GPS + Net).** Combines browser/WebView GPS geofencing (`1,500 m` radius) with 45-second live train telemetry polling to announce train numbers digit-by-digit (`"one three four zero two"`), full train name, departure origin, live delay situation, next station, and platform number.
- **Crowd-sourced onboard train speed.** When a passenger's GPS detects `>= 18 km/h` (`IN_TRAIN`), live speed/coordinates can publish to `TRAIN_LIVE#{trainNumber}` in DynamoDB (`FogModeCache`, 30-min TTL) so waiting passengers on the platform get fresher estimates.
- **Explicit honesty badges everywhere.** Every signal displays whether it is **`LIVE`**, **`PRELOADED`**, or **`SIMULATED`**.

---

## Screens & Core Workflows

<table>
  <tr>
    <td align="center" valign="top"><img src="frontend/Screenshots/my-train-1.png" width="180" alt="MY TRAIN board with PNBE to NDLS search, saved TRIP 1 (15565 Vaishali Express and 12033 Shatabdi Express) and SAFE pill"><br><sub><b>1. MY TRAIN</b><br>Saved 2-train profile & SAFE verdict</sub></td>
    <td align="center" valign="top"><img src="frontend/Screenshots/connecting-train-suggestion.png" width="180" alt="SHOW SUGGESTED TRAINS modal ranking PNBE to NDLS 2-train combinations via CNB and DDU"><br><sub><b>2. Smart Connections</b><br>2-train combinations ranked </sub></td>
    <td align="center" valign="top"><img src="frontend/Screenshots/live-train-track.png" width="180" alt="Live train timeline for 15565 Vaishali Express at Gorakhpur Jn Platform 3 with +35m delay"><br><sub><b>3. Live Track Timeline</b><br>Platform, stop timing & delay progress</sub></td>
    <td align="center" valign="top"><img src="frontend/Screenshots/prediction.png" width="180" alt="Predictions tab showing +68 min 1-year average delay at CNB and 71% recent catch rate"><br><sub><b>4. 1-Year Predictions</b><br>Catch rate & historical margin checks</sub></td>
  </tr>
  <tr>
    <td align="center" valign="top"><img src="frontend/Screenshots/alert.png" width="180" alt="SET ALERT tab showing CURRENT STATION to NEXT STATION countdowns, Hindi voice play and 7 station circles"><br><sub><b>5. SET ALERT (GPS + Net)</b><br>Live countdown & Metro/Rail Hindi PA</sub></td>
    <td align="center" valign="top"><img src="frontend/Screenshots/set-alert-popup.png" width="180" alt="SELECT ALERT STATIONS modal listing 30 stops with distance km and circular tick toggles"><br><sub><b>6. Station Picker</b><br>Route-ordered stop ticks or every stop</sub></td>
    <td align="center" valign="top"><img src="frontend/Screenshots/profile-email-alert.png" width="180" alt="FAMILY ALERT profile card with Guest Profile, primary and backup email AWS SNS SUB buttons"><br><sub><b>7. FAMILY ALERT</b><br>Primary & backup SNS email setup</sub></td>
    <td></td>
  </tr>
</table>

| Screen | What It Does | Key Signals & Controls |
|---|---|---|
| **MY TRAIN** | Search `From → To` stations with live **Loko** schedules + preloaded catalog fallback; auto-suggests valid 2-train connections where Train 1 arrival < Train 2 departure at the shared junction | `TRIP 1` dual-train board, live arrival/departure countdowns, `Expand` interactive map + stop timeline, speaker delay warning toggle, `SAFE` / `HIGH DELAY` verdict, top-2 `RECENT` cards |
| **PREDICT** | Loads 1-year historical delay data on demand only for your chosen `Train 1 → Train 2` pair (`NDLS → CNB`, `CNB → PNBE`, etc.) | Historical Train 1 delay vs Train 2 departure gap, **Recent Catch Rate**, **1-Yr Avg T1 Delay**, day-by-day margin breakdown |
| **ALERT** | Dual-source (**GPS 1.5 km geofence + 45s Mobile Net feed**) station arrival alarm per train | Start→End stop picker (`Stations` green pill) or *Every Station* toggle, live `CURRENT → NEXT` countdown, 7 ordered station circles, 3-tone Metro chime + Hindi PA voice playback |
| **PROFILE (`FAMILY ALERT`)** | Zero-friction `Login` or `Guest` onboarding for primary + backup email subscriptions | Self-service `POST /alerts/subscribe` SNS email subscription buttons (`primary` / `backup` `FilterPolicy`), GPS Walk vs Train detection settings |

---

## Architecture

```mermaid
flowchart TB
  web["Web app<br/>AWS Amplify Hosting<br/>React + Vite + TypeScript"]
  cap["Capacitor abstraction<br/>frontend/src/services/<br/>GPS, Audio, Storage"]
  pa["Device PA & GPS<br/>Geolocation 1.5 km geofence<br/>Hindi speechSynthesis"]

  loko["Loko Rail API<br/>Live status, routes,<br/>1-year delay history"]
  meteo["Open-Meteo API<br/>Live visibility m<br/>& temperature C"]

  apigw["Amazon API Gateway HTTP API<br/>5 req/s rate, 10 burst + CORS"]

  subgraph aws["AWS SAM Stack — ap-southeast-2 Sydney"]
    trips["TripsFunction<br/>/stations, /trips, /ack,<br/>/trains/live, /alerts/subscribe"]
    eval["EvaluateFunction<br/>POST /trips/id/evaluate<br/>Physics + Drift + Walk Buffer"]
    poll["ScheduledPollFunction<br/>ActiveTripsIndex Limit 25"]

    subgraph sfn["Step Functions STANDARD — EscalationStateMachine"]
      voice["GenerateVoiceAlert<br/>Polly Kajal hi-IN <= 280 chars"]
      sns1["SendPrimarySNS<br/>recipientRole: primary"]
      wait["WaitForAck 60s or 600s<br/>CheckAckStatus GetItem"]
      sns2["SendBackupEscalation<br/>recipientRole: backup"]
      voice --> sns1 --> wait --> sns2
    end
  end

  eb["Amazon EventBridge<br/>rate 15 minutes<br/>PollingEnabled kill-switch"]
  ddbTrips[("Amazon DynamoDB<br/>FogModeTrips 30d TTL<br/>Sparse ActiveTripsIndex")]
  ddbCache[("Amazon DynamoDB<br/>FogModeCache<br/>7m weather, 30m peer GPS")]
  polly["Amazon Polly<br/>neural Kajal hi-IN"]
  s3[("Amazon S3 Audio Bucket<br/>SSE-S3 AES256, 7d lifecycle")]
  sns["Amazon SNS<br/>FogModeAlertsTopic<br/>Email FilterPolicy"]
  cw["Amazon CloudWatch<br/>7-day LogGroups"]

  web & cap -->|"HTTPS JSON"| apigw
  web -->|"schedules & delays"| loko
  web --- pa

  apigw --> trips & eval
  eb -->|"every 15m"| poll

  trips & eval & poll -->|"visibility check"| meteo
  trips & eval & poll <-->|"trips & state"| ddbTrips
  trips & eval & poll <-->|"weather & peer speed"| ddbCache

  eval & poll -->|"debounced AT_RISK or MISSED"| voice
  voice -->|"synthesize MP3"| polly
  voice -->|"putObject alerts/"| s3
  trips -.->|"1h presigned GET MP3"| web

  sns1 & sns2 -->|"filtered attributes"| sns
  wait -.->|"read acknowledged"| ddbTrips
  trips & eval & poll & voice -.->|"logs 7d TTL"| cw
```

### AWS Services and the Job Each One Does

| AWS Service | Job in Fog Mode | Implementation |
|---|---|---|
| **AWS SAM / CloudFormation** | Entire infrastructure as code in one template | [`backend/template.yaml`](backend/template.yaml) |
| **Amazon API Gateway (HTTP API)** | Public HTTPS endpoints with CORS and route throttling (`5` req/s rate, `10` burst) | `FogModeHttpApi` in `backend/template.yaml` |
| **AWS Lambda (`nodejs24.x`)** | `TripsFunction`, `EvaluateFunction`, `ScheduledPollFunction`, `GenerateVoiceFunction` (`256 MB` RAM, `12s` timeout) | [`backend/src/`](backend/src/) |
| **Amazon DynamoDB** | `PAY_PER_REQUEST` tables: `FogModeTrips` (30-day TTL + sparse `ActiveTripsIndex` GSI) and `FogModeCache` (7-min weather / 30-min peer GPS TTL) | `FogModeTripsTable`, `FogModeCacheTable` |
| **AWS Step Functions (`STANDARD`)** | Alert orchestration: Polly voice -> Primary SNS -> `WaitForAck` (`60s`/`600s`) -> `CheckAckStatus` -> Backup SNS escalation | `EscalationStateMachine` |
| **Amazon Polly (`hi-IN`, neural `Kajal`)** | Synthesizes crisp Hindi MP3 alerts (strictly `<= 280` characters per alert; `Aditi` standard option) | [`backend/src/generateVoice.mjs`](backend/src/generateVoice.mjs) |
| **Amazon S3 (`AES256` SSE-S3)** | Private audio storage with 7-day lifecycle expiry & 1-hour presigned `GetObject` URLs | `FogModeAudioBucket` |
| **Amazon SNS (Email-only)** | Filtered alerts via `MessageAttributes.recipientRole` (`"primary"` vs `"backup"`) — zero SMS/DLT cost | `FogModeAlertsTopic` |
| **Amazon EventBridge** | Polls active trips every `15 minutes` (with `PollingEnabled` kill-switch parameter) | `ScheduledPollFunction` schedule |
| **Amazon CloudWatch Logs** | Explicit 7-day retention `LogGroup` bound to every Lambda via `LoggingConfig` | `TripsLogGroup`, `EvaluateLogGroup`, `ScheduledPollLogGroup`, `GenerateVoiceLogGroup` |
| **AWS Amplify Hosting** | Builds & hosts `frontend/dist/` over HTTPS | `frontend/` (`VITE_API_URL`) |

### Live AWS Step Functions Proof (`fog-mode-dev-escalation`)

![AWS Step Functions EscalationStateMachine succeeded execution graph showing GenerateVoiceAlert, SendPrimarySNS, WaitForAck, CheckAckStatus, IsAcknowledged and SendBackupEscalation](frontend/Screenshots/aws-stepfunctions.png)

---

## Measured Backtest & AWS Benchmarks

Full methodology and raw breakdowns live in [`docs/benchmarks.md`](docs/benchmarks.md) (reproducible via [`scripts/run_backtest.mjs`](scripts/run_backtest.mjs) and [`scripts/benchmark_aws.mjs`](scripts/benchmark_aws.mjs)).

### 1. Historical Backtest (Loko 1-Year Delay Archive, `979` Matched Days)

Evaluates upstream `Train 1` + `Train 2` delays before the transfer junction (`480 m` Dec–Feb moderate-fog baseline vs `1200 m` clear) against actual realized margins:

| Corridor & Pair | Transfer & Gap | Matched Days | Precision | Recall | False Alarms (`FP`) |
|---|---|---|---|---|---|
| **PNBE → NDLS** (`13237 → 12397`) | `DDU` (`110m`) | `158` | **66.7%** | **100.0%** | `2` |
| **PNBE → NDLS** (`15565 → 12033`) | `CNB` (`380m`) | `272` | **100.0%** | **100.0%** | `0` |
| **NDLS → CNB** (`12506 → 12488`) | `CNB` (`50m`) | `340` | **35.3%** | **25.0%** | `11` |
| **NDLS → CNB** (`12876 → 12488`) | `CNB` (`60m`) | `157` | **100.0%** | **33.3%** | `0` |
| **GWL → PRYJ** (`15046 → 12506`) | `CNB` (`125m`) | `52` | **100.0%** | **50.0%** | `0` |

### 2. Live AWS End-to-End Latency (`ap-southeast-2` Sydney)

| Pipeline Stage | Sample | Median (`p50`) | `p95` |
|---|---|---|---|
| **`POST /trips/{id}/evaluate`** (API Gateway → Lambda → Weather/Cache → DynamoDB) | `n = 12` | **`245 ms`** | `1,542 ms` |
| **`GET /trips/{id}`** (API Gateway → Lambda → DynamoDB) | `n = 12` | **`249 ms`** | `345 ms` |
| **`POST /evaluate` + Step Functions `StartExecution`** | `n = 5` | **`385 ms`** | `585 ms` |
| **End-to-End Alert Ready** (`POST /evaluate` → Step Functions → Polly `Kajal` MP3 → S3 Presigned URL in DynamoDB → `SendPrimarySNS`) | `n = 5` | **`1,558 ms`** | `2,863 ms` |
| **Playable S3 MP3 Audio Fetch** (`GET` Presigned S3 URL) | `n = 5` | **`711 ms`** | `2,603 ms` |

---

## Risk Modelling, Alert Policy & Audit Trace

Detailed equations, smooth `[50 m, 600 m]` visibility curves, asymmetric `marginRange` formulas, and all 22 boundary test cases live in [`docs/modelling.md`](docs/modelling.md):

- **Smooth Visibility Curve (`50 m → 600 m`):** Continuous cubic smoothstep curve (`speedRatio` from `0.42` at `<=50m` to `1.0` at `>=600m`), avoiding brittle hard cliffs (`95 km/h` cruise -> `~50 km/h` at `200m` -> `40 km/h` floor at `<=50m`).
- **Confidence Margin Range (`marginRange`):** Displays optimistic vs pessimistic bounds (e.g., `+5 to +18 min`) based on stale API age, fog spread, GPS presence, and corridor variance.
- **False-Alarm Trade-off (`Alert Policy & Debounce`):** Suppresses `AT_RISK` escalations on `SENSOR_CONFLICT_SUPPRESSED` (`LIVE` dense fog `<200m` while onboard GPS cruises at `>=80 km/h`) and within `10 minutes` (`DEBOUNCED`), while never suppressing imminent `MISSED` connections.
- **Exportable Judge Audit JSON:** Tap **`↓ Trace JSON`** on the Trip board (or see [`evidence/sample-audit.json`](evidence/sample-audit.json)) for a full step-by-step calculation trace.

---

## Honesty & Known Limits

Every card in Fog Mode explicitly states what is real versus preloaded or simulated:

1. **`LIVE`**:
   - **Weather**: Real-time Open-Meteo API visibility and temperature cached in DynamoDB (`LIVE_OPEN_METEO`).
   - **GPS & Speed**: Browser/WebView Geolocation (`locationService.ts`) with consecutive-fix speed auto-classification (`WALKING` vs `IN_TRAIN`).
   - **Train Running & Delay Feeds**: Fetched from **Loko** (`https://lokox.devh.in`) with a 60-second client cache when live train numbers match; **onboard passenger telemetry** (`TRAIN_LIVE#`) is shared in DynamoDB only when opted in and moving at `>= 15 km/h`.
   - **Cloud Escalation**: Real DynamoDB writes, Step Functions executions, Amazon Polly MP3 synthesis to private S3, and Amazon SNS email delivery.
2. **`PRELOADED`**:
   - **7 Major North India Junctions** (`CNB`, `NDLS`, `PNBE`, `GWL`, `PRYJ`, `DDU`, `LKO`) in [`backend/data/stations.json`](backend/data/stations.json) with coordinates, platform counts, approximate `maxWalkMeters`, and representative rescue connecting trains.
   - **Catalog Fallback** (`frontend/src/data/trainCatalog.ts`) used only if live Loko route lookup is unreachable.
   - **Limit**: Preloaded rescue train tables do **not** check live IRCTC ticket/berth availability.
3. **`SIMULATED`**:
   - **Delhi (`NDLS`) → Kanpur (`CNB`) 11-Waypoint GPS Replay** (`frontend/src/data/delhiKanpurTrail.ts`): lets anyone verify dense fog slowdown (`< 200 m`), 40-minute stale telemetry drift, and real AWS Step Functions escalation without waiting for winter fog (`weatherSource: "SIMULATED_OVERRIDE"`).
4. **Known Operational Limits**:
   - Browser background tabs and locked phones may throttle Web Geolocation and `speechSynthesis`; wrapping `frontend/src/services/` with Capacitor background-geolocation and native TTS is the documented post-hackathon mobile step.
   - SNS uses email subscriptions only (no SMS/DLT sender); contacts must confirm their AWS SNS subscription email once before alerts deliver.

---

## Cost Safety, Docs & Repo Layout

See [`docs/benchmarks.md`](docs/benchmarks.md#3-aws-cost-safety--cleanup-guardrails) for full cost-safety guardrails (`PAY_PER_REQUEST`, `Limit: 25`, `MaxAlertCount: 3`, 7-day log/S3 TTL, `PollingEnabled` kill-switch) and cleanup commands.

```text
backend/
  data/stations.json         # 7 North India junctions + walk geometry + rescue trains
  src/                       # coreLogic.mjs, awsClients.mjs, trips.mjs, evaluate.mjs, scheduledPoll.mjs, generateVoice.mjs
  tests/coreLogic.test.mjs   # 22/22 unit & boundary tests (node --test)
  template.yaml              # Complete AWS SAM Infrastructure-as-Code stack
frontend/
  src/services/              # Capacitor-ready layer (locationService, audioService, storageService, lokoService)
  src/components/            # MY TRAIN, PREDICT, ALERT (Metro/Rail PA), PROFILE (Family Alert)
  src/utils/auditTrace.ts    # Decision Trace JSON exporter
  android/                   # Capacitor 6 Android Studio native project (APK built with Gradle 8.2.1)
  Screenshots/               # App screenshots & AWS Step Functions execution proof
docs/
  modelling.md               # Smooth visibility curve, confidence intervals & Alert Policy table
  benchmarks.md              # 1-year Loko backtests, live AWS p50/p95 latencies & cost guardrails
evidence/
  sample-audit.json          # Sample step-by-step Decision Trace JSON for judge inspection
scripts/
  run_backtest.mjs           # Reproducible Loko 1-year corridor backtest
  benchmark_aws.mjs          # Live AWS API + Step Functions + Polly + S3 latency profiler
```

---

## Run, Test & Deploy (Windows PowerShell, No Docker)

Prerequisites: **Node.js >= 20**, **AWS CLI v2**, **AWS SAM CLI** (configured for `ap-southeast-2`).

### 1. Run Verification Tests & Build

```powershell
# Backend deterministic risk engine tests (22 boundary & resilience tests)
npm --prefix backend test

# Frontend TypeScript strict check + Vite production bundle
npm --prefix frontend run build

# Validate & lint AWS SAM template
sam validate -t backend/template.yaml --region ap-southeast-2 --lint
```

### 2. Deploy Backend (`ap-southeast-2`)

```powershell
cd backend
sam build -t template.yaml
sam deploy --guided
```

Recommended parameters:
- **Stack Name:** `fog-mode-dev`
- **AWS Region:** `ap-southeast-2`
- **AllowedOrigins:** `*` *(tighten to your Amplify URL + `http://localhost:5173` with no spaces once live)*
- **PollingEnabled:** `true`
- **PollyVoiceId:** `Kajal`
- **MaxAlertCount:** `3`

Subscribe test contacts (or use the in-app **PROFILE → Alert Email → SUB** buttons) and click **Confirm subscription** in both emails:

```powershell
$TopicArn = "PASTE_ALERTS_TOPIC_ARN_HERE"
'{"FilterPolicy":"{\"recipientRole\":[\"primary\"]}"}' | Set-Content -Encoding ascii primary-attr.json
aws sns subscribe --topic-arn $TopicArn --protocol email --notification-endpoint "primary@example.com" --attributes file://primary-attr.json

'{"FilterPolicy":"{\"recipientRole\":[\"backup\"]}"}' | Set-Content -Encoding ascii backup-attr.json
aws sns subscribe --topic-arn $TopicArn --protocol email --notification-endpoint "backup@example.com" --attributes file://backup-attr.json
Remove-Item primary-attr.json, backup-attr.json
```

### 3. Run Frontend Locally / Host on AWS Amplify

```powershell
cd frontend
npm ci
'VITE_API_URL=https://tyfrj3d6s6.execute-api.ap-southeast-2.amazonaws.com' | Set-Content .env.local
npm run dev
```

For **AWS Amplify Hosting**: connect repo -> set app root `frontend`, build output `dist`, and environment variable `VITE_API_URL` = your `ApiUrl`.

### 4. Build Android APK & Wrap iOS (Capacitor)

The Capacitor Android project (`frontend/android/`) is already generated with runtime location permissions and app icons:

```powershell
cd frontend
npm run build
npx cap sync android
cd android
.\gradlew.bat assembleDebug
# Output: frontend\android\app\build\outputs\apk\debug\app-debug.apk
```

For iOS (on macOS): `cd frontend && npx cap add ios && npm run build && npx cap sync ios`.

### 5. Post-Hackathon Cleanup

```powershell
# Pause 15-minute polling without deleting stack
cd backend
sam deploy --parameter-overrides PollingEnabled=false --no-confirm-changeset

# Full deletion when finished
aws s3 rm "s3://PASTE_AUDIO_BUCKET_NAME_HERE" --recursive
sam delete --stack-name fog-mode-dev --region ap-southeast-2
```

---

## Data Attribution & AI Tools Used

- **Weather visibility & temperature:** [Open-Meteo](https://open-meteo.com/) (CC BY 4.0)
- **Live train schedules & 1-year delay lookups:** [Loko Rail API](https://lokox.devh.in)
- **Development tooling:** Built with AI-assisted coding (`Antigravity` coding assistant), reviewed and tested locally against AWS SAM & Node test runner. Zero runtime LLMs are used in the deployed application.
