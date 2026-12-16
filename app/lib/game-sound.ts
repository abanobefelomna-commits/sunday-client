/**
 * Tiny offline WebAudio synth shared by all Christmas games.
 * No audio files, no network requests; mute preference lives in localStorage.
 */

export const GAME_MUTE_STORAGE_KEY = "ss_games_muted_v1";

export type GameSoundKind = "click" | "flip" | "match" | "wrong" | "win";

interface ToneStep {
  freq: number;
  start: number;
  duration: number;
  type?: OscillatorType;
  gain?: number;
}

const SOUND_PATTERNS: Record<GameSoundKind, ToneStep[]> = {
  click: [{ freq: 520, start: 0, duration: 0.07, type: "triangle", gain: 0.05 }],
  flip: [{ freq: 430, start: 0, duration: 0.09, type: "sine", gain: 0.06 }],
  match: [
    { freq: 660, start: 0, duration: 0.12, type: "triangle", gain: 0.07 },
    { freq: 880, start: 0.1, duration: 0.16, type: "triangle", gain: 0.07 },
  ],
  wrong: [
    { freq: 220, start: 0, duration: 0.16, type: "sawtooth", gain: 0.04 },
    { freq: 180, start: 0.14, duration: 0.2, type: "sawtooth", gain: 0.04 },
  ],
  win: [
    { freq: 523, start: 0, duration: 0.14, type: "triangle", gain: 0.07 },
    { freq: 659, start: 0.13, duration: 0.14, type: "triangle", gain: 0.07 },
    { freq: 784, start: 0.26, duration: 0.16, type: "triangle", gain: 0.07 },
    { freq: 1047, start: 0.4, duration: 0.24, type: "triangle", gain: 0.07 },
  ],
};

let audioContext: AudioContext | null = null;
let mutedCache: boolean | null = null;

function readMutedFromStorage(): boolean {
  if (typeof window === "undefined") return true;
  if (mutedCache !== null) return mutedCache;
  try {
    mutedCache = window.localStorage.getItem(GAME_MUTE_STORAGE_KEY) === "1";
  } catch {
    mutedCache = false;
  }
  return mutedCache;
}

export function isGameMuted(): boolean {
  return readMutedFromStorage();
}

export function setGameMuted(muted: boolean): void {
  mutedCache = muted;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(GAME_MUTE_STORAGE_KEY, muted ? "1" : "0");
  } catch {
    // Storage is best-effort; the in-memory preference still applies.
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (audioContext) return audioContext;
  const AudioCtor =
    window.AudioContext ??
    (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) return null;
  try {
    audioContext = new AudioCtor();
  } catch {
    audioContext = null;
  }
  return audioContext;
}

/** Plays a short synthesized cue; silently no-ops when muted or unsupported. */
export function playGameSound(kind: GameSoundKind): void {
  if (readMutedFromStorage()) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === "suspended") void ctx.resume();
    const now = ctx.currentTime;
    for (const step of SOUND_PATTERNS[kind]) {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = step.type ?? "sine";
      oscillator.frequency.value = step.freq;
      const start = now + step.start;
      const end = start + step.duration;
      const peak = step.gain ?? 0.05;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(peak, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.start(start);
      oscillator.stop(end + 0.02);
    }
  } catch {
    // Audio is an enhancement only; ignore runtime audio failures.
  }
}
