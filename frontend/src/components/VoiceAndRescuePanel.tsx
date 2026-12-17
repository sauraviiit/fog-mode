import { useEffect, useState } from "react";
import type { TripRecord } from "../types";
import { audioService, type AudioPlaybackState } from "../services/audioService";
import { HonestyBadge } from "./HonestyBadge";

interface Props {
  trip: TripRecord;
  busy: boolean;
  onRefreshTrip: () => Promise<void>;
}

export function VoiceAndRescuePanel({ trip, busy, onRefreshTrip }: Props) {
  const [audioState, setAudioState] = useState<AudioPlaybackState>(audioService.getState());

  useEffect(() => {
    return audioService.subscribe(setAudioState);
  }, []);

  const rescueTrains = trip.rescueTrains ?? [];
  const audioUrl = trip.pollyAudioUrl;

  return (
    <section className="split-panels">
      {/* Left: Polly Hindi Voice Alert Player */}
      <article className="board-panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">HINDI VOICE ALERT (AMAZON POLLY)</h2>
            <p className="panel-subtitle">
              Synthesized in ap-southeast-2 ({trip.pollyVoiceId || "Kajal neural"}) when status hits AT RISK or MISSED
            </p>
          </div>
          <HonestyBadge badge="LIVE" />
        </div>

        <div className="voice-box">
          <p className="voice-script">
            {trip.summaryTextHi || "No alert script generated yet."}
          </p>

          <div className="voice-controls">
            {audioUrl ? (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    audioState.isPlaying ? audioService.pause() : audioService.playUrl(audioUrl)
                  }
                >
                  {audioState.isPlaying ? "PAUSE HINDI AUDIO" : "PLAY POLLY MP3 ALERT"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => audioService.stop()}
                  disabled={!audioState.isPlaying && !audioState.url}
                >
                  STOP
                </button>
              </>
            ) : (
              <span className="muted-note mono">
                {trip.status === "SAFE"
                  ? "Status SAFE — Polly synthesis skipped to save cost."
                  : "Polly MP3 generating via Step Functions — click Refresh in ~3s."}
              </span>
            )}

            <button
              type="button"
              className="btn btn-secondary"
              onClick={onRefreshTrip}
              disabled={busy}
            >
              REFRESH AUDIO LINK
            </button>
          </div>

          {audioState.error && <p className="inline-error">{audioState.error}</p>}
          {trip.pollyGeneratedAt && (
            <p className="card-footnote mono">
              Generated: {new Date(trip.pollyGeneratedAt).toLocaleString()} (S3 1h presigned URL)
            </p>
          )}
        </div>
      </article>

      {/* Right: Rescue Connecting Trains */}
      <article className="board-panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">RESCUE CONNECTING TRAINS ({trip.transferStationCode})</h2>
            <p className="panel-subtitle">
              Next backup departures attached automatically when connection is AT RISK or MISSED
            </p>
          </div>
          <HonestyBadge badge="PRELOADED" />
        </div>

        {rescueTrains.length === 0 ? (
          <div className="empty-board mono">
            STATUS SAFE — NO RESCUE TRAINS NEEDED YET.
          </div>
        ) : (
          <div className="table-wrap">
            <table className="board-table">
              <thead>
                <tr>
                  <th>TRAIN NO</th>
                  <th>NAME</th>
                  <th>DEP</th>
                  <th>DEST</th>
                  <th>NOTES</th>
                </tr>
              </thead>
              <tbody>
                {rescueTrains.map((rt) => (
                  <tr key={rt.trainNumber}>
                    <td className="mono text-amber">{rt.trainNumber}</td>
                    <td>
                      <div>{rt.trainName}</div>
                      <div className="table-sub">{rt.frequency}</div>
                    </td>
                    <td className="mono">{rt.departure}</td>
                    <td className="mono">{rt.destination}</td>
                    <td className="table-notes">{rt.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>
    </section>
  );
}
