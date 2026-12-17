export interface AudioPlaybackState {
  url: string | null;
  isPlaying: boolean;
  error: string | null;
}

type AudioListener = (state: AudioPlaybackState) => void;

let activeAudio: HTMLAudioElement | null = null;
let state: AudioPlaybackState = {
  url: null,
  isPlaying: false,
  error: null,
};
const listeners = new Set<AudioListener>();

function emit(): void {
  const snapshot = { ...state };
  listeners.forEach((fn) => fn(snapshot));
}

/**
 * Platform abstraction over browser HTMLAudioElement for Polly MP3 alerts.
 * Can later wrap Capacitor native audio / local notifications cleanly.
 */
export const audioService = {
  getState(): AudioPlaybackState {
    return { ...state };
  },

  subscribe(listener: AudioListener): () => void {
    listeners.add(listener);
    listener({ ...state });
    return () => {
      listeners.delete(listener);
    };
  },

  async playUrl(url: string): Promise<void> {
    if (!url || !url.startsWith("http")) {
      state = { url: null, isPlaying: false, error: "Audio URL is not ready yet." };
      emit();
      return;
    }

    if (activeAudio && state.url === url) {
      try {
        await activeAudio.play();
        state = { url, isPlaying: true, error: null };
        emit();
        return;
      } catch (err) {
        state = {
          url,
          isPlaying: false,
          error: err instanceof Error ? err.message : "Playback blocked by browser",
        };
        emit();
        return;
      }
    }

    this.stop();

    const audio = new Audio(url);
    activeAudio = audio;
    state = { url, isPlaying: false, error: null };

    audio.addEventListener("ended", () => {
      state = { ...state, isPlaying: false };
      emit();
    });
    audio.addEventListener("pause", () => {
      state = { ...state, isPlaying: false };
      emit();
    });
    audio.addEventListener("error", () => {
      state = {
        ...state,
        isPlaying: false,
        error: "Unable to play Polly MP3 (link may have expired or blocked).",
      };
      emit();
    });

    try {
      await audio.play();
      state = { url, isPlaying: true, error: null };
      emit();
    } catch (err) {
      state = {
        url,
        isPlaying: false,
        error: err instanceof Error ? err.message : "Tap Play again to start audio.",
      };
      emit();
    }
  },

  pause(): void {
    if (activeAudio) {
      activeAudio.pause();
      state = { ...state, isPlaying: false };
      emit();
    }
  },

  stop(): void {
    if (activeAudio) {
      activeAudio.pause();
      activeAudio.currentTime = 0;
      activeAudio = null;
    }
    state = { url: null, isPlaying: false, error: null };
    emit();
  },
};
