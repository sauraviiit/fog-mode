# FOG MODE — North India Rail Connection Risk & Escalation Board

**Fog Mode** is a serverless AWS + React/Vite railway utility application built for North India winter fog corridors (deployed in AWS `ap-southeast-2`, Sydney). It evaluates real-time connection risk between an incoming train and a connecting train at major North Indian junctions, synthesizes concise **Hindi (`hi-IN`) voice alerts** via Amazon Polly, and escalates unacknowledged alerts from a primary passenger email to a backup family/emergency contact via AWS Step Functions and Amazon SNS.

---

## Architecture Overview

- **Backend (`backend/`)**: AWS SAM (`nodejs24.x`), HTTP API Gateway (with throttling & CORS), 4 Lambda functions (`TripsFunction`, `EvaluateFunction`, `ScheduledPollFunction`, `GenerateVoiceFunction`), DynamoDB (`FogModeTrips` with sparse `ActiveTripsIndex` GSI + `FogModeCache`), private S3 (`FogModeAudioBucket`, `AES256` SSE-S3), Amazon Polly (`Kajal` neural / `Aditi` standard, `hi-IN`), Step Functions (`STANDARD` `EscalationStateMachine`), EventBridge (`rate(15 minutes)` with `PollingEnabled` kill-switch), and Amazon SNS (email-only with `recipientRole` filter policy).
- **Frontend (`frontend/`)**: React + Vite + TypeScript mobile-first Indian Railway departure-board UI using `VITE_API_URL`, safe-area CSS insets (`env(safe-area-inset-*)`), and platform abstractions in `frontend/src/services/` (`locationService.ts`, `audioService.ts`, `storageService.ts`).

---

## Setup & Deployment (Windows PowerShell, No Docker)

### 1. Backend: Validate, Build & Deploy (`ap-southeast-2`)

```powershell
cd backend
sam validate -t template.yaml --region ap-southeast-2
sam validate -t template.yaml --region ap-southeast-2 --lint
sam build -t template.yaml
sam deploy --guided
```

Recommended `sam deploy --guided` values:
- **Stack Name**: `fog-mode-dev`
- **AWS Region**: `ap-southeast-2`
- **AllowedOrigins**: `*` *(once Amplify is deployed, update to comma-separated origins **with no spaces**, e.g. `http://localhost:5173,https://main.xxx.amplifyapp.com`)*
- **PollingEnabled**: `true`
- **PollyVoiceId**: `Kajal` *(supported in `ap-southeast-2` for `hi-IN` with `neural` engine; `Aditi` uses `standard`)*
- **MaxAlertCount**: `3`

Save the `ApiUrl` and `AlertsTopicArn` outputs printed at the end of `sam deploy`.

### 2. Subscribe Primary & Backup Emails to `FogModeAlertsTopic`

Step Functions publishes step-1 alerts with `recipientRole = "primary"` and unacknowledged escalations with `recipientRole = "backup"`. Use SNS `FilterPolicy` so the backup contact is only emailed if the primary user does not acknowledge within `waitSeconds` (`60s` in `GPS_REPLAY`, `600s` in `LIVE`).

Run in Windows PowerShell:

```powershell
$TopicArn = "PASTE_ALERTS_TOPIC_ARN_HERE"

# Primary contact (step-1 alert)
aws sns subscribe --topic-arn $TopicArn --protocol email --notification-endpoint "primary@example.com" --attributes '{\"FilterPolicy\":\"{\\\"recipientRole\\\":[\\\"primary\\\"]}\"}'

# Backup contact (unacknowledged escalation only)
aws sns subscribe --topic-arn $TopicArn --protocol email --notification-endpoint "backup@example.com" --attributes '{\"FilterPolicy\":\"{\\\"recipientRole\\\":[\\\"backup\\\"]}\"}'
```

> Confirm both **AWS Notification - Subscription Confirmation** emails in your inboxes before testing Step Functions alerts.

### 3. Frontend: Local Dev & AWS Amplify Build

```powershell
cd frontend
npm install
'VITE_API_URL=https://YOUR_API_ID.execute-api.ap-southeast-2.amazonaws.com' | Set-Content .env.local
npm run dev
```

For production build / AWS Amplify Hosting:
- **App root**: `frontend`
- **Build command**: `npm ci && npm run build`
- **Output directory**: `dist`
- **Environment variable**: `VITE_API_URL` = your `ApiUrl` from `sam deploy`

---

## Honesty & Limitations

Every metric card on the Fog Mode board displays an explicit honesty badge (`LIVE`, `PRELOADED`, or `SIMULATED`):

1. **`LIVE`**:
   - **Weather**: Live Open-Meteo API (`current=visibility,temperature_2m,weather_code&hourly=visibility&forecast_hours=1`) cached for 7 minutes in `FogModeCache`.
   - **Device GPS**: Real browser/WebView Geolocation (`navigator.geolocation` via `locationService.ts`) when running in `LIVE` mode.
   - **AWS Pipeline**: Real DynamoDB persistence, Step Functions (`STANDARD`) execution, Amazon Polly `hi-IN` synthesis to private S3 presigned URLs, and Amazon SNS email delivery.
2. **`PRELOADED`**:
   - **Junction & Rescue Data**: `backend/data/stations.json` holds 7 preloaded North India junctions (`CNB`, `NDLS`, `PNBE`, `GWL`, `PRYJ`, `DDU`, `LKO`) with coordinates, platform counts, approximate `maxWalkMeters`, and representative rescue connecting trains.
   - **Limitation**: Preloaded rescue train tables do **not** query live IRCTC/NTES seat availability or real-time Indian Railways train running status APIs (`reportedDelayMin` is user-supplied, polled, or simulated).
3. **`SIMULATED`**:
   - **Delhi → Kanpur GPS Replay (`GPS_REPLAY`)**: `frontend/src/data/delhiKanpurTrail.ts` provides an 11-waypoint trail from `NDLS` to `CNB` with simulated speed drops, replay-only `overrideVisibilityMeters` (`weatherSource: "SIMULATED_OVERRIDE"`), and simulated 40+ minute stale API telemetry gaps to demonstrate fog physics and real AWS Step Functions escalation without sitting on a delayed winter train.

---

## Post-Hackathon Mobile App (Capacitor Wrap Steps)

The frontend is structured to wrap into native Android and iOS builds without rewriting UI components. All platform-specific calls live in `frontend/src/services/` (`locationService.ts`, `audioService.ts`, `storageService.ts`).

Run these commands after the hackathon when ready to build mobile binaries:

```powershell
cd frontend
npm install @capacitor/core @capacitor/cli
npx cap init "Fog Mode" "com.fogmode.app" --web-dir dist
npx cap add android
npx cap add ios
npm run build
npx cap sync
```

Then optionally install `@capacitor/geolocation` and `@capacitor/preferences` and swap the implementations inside `frontend/src/services/locationService.ts` and `frontend/src/services/storageService.ts`.

---

## Cost Safety & Cleanup

Built-in AWS cost guardrails keep idle/demo spend near `$0`:
- **Serverless-only stack**: Zero EC2, RDS, NAT Gateway, VPC endpoints, CloudFront, Bedrock, SMS, or custom KMS keys.
- **DynamoDB**: `PAY_PER_REQUEST`, sparse `ActiveTripsIndex` query (`Limit: 25`, zero `Scan`), 7-minute TTL on `FogModeCache`, and 30-day TTL on `FogModeTrips`.
- **Lambda & API Gateway**: `256 MB` RAM, `12–15s` timeouts, explicit 7-day CloudWatch `LogGroup` retention per Lambda, and `HttpApi` throttling (`5` req/s rate, `10` burst).
- **Step Functions, Polly & S3**: Transition debouncing + `maxAlertCount` cap (`3`), deterministic execution names (`${tripId}-${status}-${hourBucket}`), `280`-character Polly text cap, and S3 `7`-day expiration on `alerts/`.
- **SNS**: Email subscriptions only (no SMS/DLT charges).

### Post-Hackathon Cleanup Commands
1. **Set a `$5` AWS Budget Alert** in **AWS Billing & Cost Management → Budgets → Create budget** (Monthly cost budget `$5.00` with email alert).
2. **Disable 15-minute polling without deleting the app**:
   ```powershell
   cd backend
   sam deploy --parameter-overrides PollingEnabled=false --no-confirm-changeset
   ```
3. **Delete the entire AWS stack when finished**:
   ```powershell
   # Empty the audio bucket first if Polly generated MP3 files
   aws s3 rm "s3://PASTE_AUDIO_BUCKET_NAME_HERE" --recursive
   sam delete --stack-name fog-mode-dev --region ap-southeast-2
   ```

---

## PowerShell End-to-End Test Checklist

Set your deployed `ApiUrl` once in PowerShell:

```powershell
$ApiUrl = "https://YOUR_API_ID.execute-api.ap-southeast-2.amazonaws.com"
```

### 1. Check Preloaded Stations (`GET /stations`)
```powershell
(Invoke-RestMethod "$ApiUrl/stations").stations | Select-Object code, name, platformCount, maxWalkMeters
```
Expected: 7 stations (`CNB`, `NDLS`, `PNBE`, `GWL`, `PRYJ`, `DDU`, `LKO`).

### 2. Create a `GPS_REPLAY` Trip (`POST /trips`)
```powershell
$body = @{
  incomingTrain = "12302 Howrah Rajdhani"
  connectingTrain = "12418 Prayagraj Exp"
  transferStationCode = "CNB"
  scheduledGapMin = 55
  travelerType = "solo"
  primaryContact = "primary@example.com"
  backupContact = "backup@example.com"
  mode = "GPS_REPLAY"
} | ConvertTo-Json

$created = Invoke-RestMethod -Uri "$ApiUrl/trips" -Method Post -ContentType "application/json" -Body $body
$TripId = $created.trip.tripId
$created.trip | Select-Object tripId, status, remainingMarginMin, platformBufferMin
```
Expected: HTTP `201`, initial status evaluated (`SAFE` if live `CNB` visibility is clear).

### 3. Trigger Dense Fog + Stale API Gap (`POST /trips/{tripId}/evaluate`)
```powershell
$evalBody = @{
  mode = "GPS_REPLAY"
  currentLat = 26.7847
  currentLon = 79.0215
  gpsSpeedKmh = 38
  reportedDelayMin = 28
  overrideVisibilityMeters = 95
  lastApiUpdateAgeMin = 40
} | ConvertTo-Json

$evalRes = Invoke-RestMethod -Uri "$ApiUrl/trips/$TripId/evaluate" -Method Post -ContentType "application/json" -Body $evalBody
$evalRes.evaluation | Select-Object status, remainingMarginMin, fogPenaltyMin, staleDriftMin, weatherSource
$evalRes.escalation
```
Expected:
- `status` transitions to `MISSED`, `weatherSource` = `SIMULATED_OVERRIDE`, `staleDriftMin` = `16`.
- `escalation.triggered` = `True`, `waitSeconds` = `60`.
- Primary email receives the alert with `Polly Voice Alert MP3` link and `rescueTrains`.

### 4. Verify Polly Presigned Audio URL (`GET /trips/{tripId}`)
Wait ~4 seconds for `GenerateVoiceAlert` to finish, then fetch the trip:
```powershell
Start-Sleep -Seconds 4
$tripCheck = (Invoke-RestMethod "$ApiUrl/trips/$TripId").trip
$tripCheck | Select-Object status, alertCount, pollyVoiceId, pollyAudioUrl
```
Expected: `pollyAudioUrl` populated (`https://...s3.ap-southeast-2.amazonaws.com/...`). Open it in a browser or play it in the UI to verify HTTP `200` (not `403`).

### 5. Test Escalation vs Acknowledge (`POST /trips/{tripId}/ack`)
- **To test Backup Escalation**: Wait >60 seconds without calling `/ack` and confirm your backup email receives `URGENT BACKUP ESCALATION`.
- **To test Acknowledge & Complete** (stops escalation and clears `activeFlag`):
```powershell
$ackBody = @{ completeTrip = $true } | ConvertTo-Json
Invoke-RestMethod -Uri "$ApiUrl/trips/$TripId/ack" -Method Post -ContentType "application/json" -Body $ackBody | Select-Object -ExpandProperty trip | Select-Object tripId, status, acknowledged, tripCompleted
```
Expected: `acknowledged = True`, `tripCompleted = True`, `status = COMPLETED`, and the trip no longer appears in `GET /trips` (while `GET /trips/$TripId` still returns it).

### 6. Verify Active Trips Query (`GET /trips`) & Frontend Build
```powershell
Invoke-RestMethod "$ApiUrl/trips"
cd ..\frontend
npm run build
```
Expected: `GET /trips` returns only active trips (`Limit: 25`), and `npm run build` compiles `frontend/dist/` cleanly.
