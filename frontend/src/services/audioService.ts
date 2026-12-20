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

const DIGIT_WORDS: Record<string, string> = {
  "0": "zero",
  "1": "one",
  "2": "two",
  "3": "three",
  "4": "four",
  "5": "five",
  "6": "six",
  "7": "seven",
  "8": "eight",
  "9": "nine",
};

/**
 * Convert every numeric sequence in announcement text so each digit is spoken individually
 * (e.g. "13402" -> "one three four zero two", "2A" -> "two A"), like Indian Railways / Metro PA.
 */
export function spellDigitsIndividually(text: string): string {
  // Preserve clock times (e.g. "11:55 PM", "06:10") using letters-only placeholders
  const timeTokens: string[] = [];
  const alphaId = (idx: number) => {
    let n = idx;
    let code = "";
    do {
      code = String.fromCharCode(65 + (n % 26)) + code;
      n = Math.floor(n / 26) - 1;
    } while (n >= 0);
    return `@@CLOCKTOKEN${code}@@`;
  };
  const masked = text.replace(/\b\d{1,2}:\d{2}(?:\s*(?:AM|PM))?\b/gi, (match) => {
    const token = alphaId(timeTokens.length);
    timeTokens.push(match);
    return token;
  });
  const spelled = masked
    .replace(/(\d+)(?=[A-Za-z])/g, "$1 ")
    .replace(/\d+/g, (digits) =>
      digits
        .split("")
        .map((d) => DIGIT_WORDS[d] ?? d)
        .join(" ")
    );
  return spelled.replace(/@@CLOCKTOKEN([A-Z]+)@@/g, (_, letters: string) => {
    let idx = 0;
    for (let i = 0; i < letters.length; i += 1) {
      idx = idx * 26 + (letters.charCodeAt(i) - 65) + (i < letters.length - 1 ? 1 : 0);
    }
    return timeTokens[idx] ?? "";
  });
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

  playChime(): void {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const notes = [659.25, 830.61, 987.77]; // E5 -> G#5 -> B5 Metro/Railway PA chime
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.14);
        gain.gain.setValueAtTime(0.001, now + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.14 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.26);
      });
      window.setTimeout(() => {
        void ctx.close().catch(() => {});
      }, 1000);
    } catch {
      // Ignore Web Audio autoplay restrictions before gesture
    }
  },

  speakHindi(text: string): { ok: boolean; method: "SPEECH_HI" | "CHIME_ONLY"; error?: string } {
    const clean = spellDigitsIndividually(text.trim());
    if (!clean) {
      return { ok: false, method: "CHIME_ONLY", error: "Alert text is empty." };
    }

    this.playChime();

    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return {
        ok: false,
        method: "CHIME_ONLY",
        error: "Browser speechSynthesis unavailable (chime played).",
      };
    }

    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = "hi-IN";
      utter.rate = 0.9;
      utter.pitch = 1.0;

      const voices = window.speechSynthesis.getVoices();
      const hiVoice =
        voices.find((v) => v.lang.toLowerCase() === "hi-in") ??
        voices.find((v) => v.lang.toLowerCase().startsWith("hi"));
      if (hiVoice) {
        utter.voice = hiVoice;
      }

      window.speechSynthesis.speak(utter);
      return { ok: true, method: "SPEECH_HI" };
    } catch (err) {
      return {
        ok: false,
        method: "CHIME_ONLY",
        error: err instanceof Error ? err.message : "Voice playback blocked.",
      };
    }
  },

  stopSpeech(): void {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  },
};
