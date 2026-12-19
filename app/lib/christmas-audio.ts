"use client";

const MUTE_STORAGE_KEY = "ss_christmas_muted";

const SONGS = [
  {
    beat: 0.27,
    bar: 4,
    pickup: 0,
    tune: "G4:1 E5:1 D5:1 C5:1 G4:3 G4:.5 G4:.5 G4:1 E5:1 D5:1 C5:1 A4:4 A4:1 F5:1 E5:1 D5:1 B4:4 G5:1 G5:1 F5:1 D5:1 E5:4 G4:1 E5:1 D5:1 C5:1 G4:4 G4:1 E5:1 D5:1 C5:1 A4:3 A4:1 A4:1 F5:1 E5:1 D5:1 G5:1 G5:1 G5:1 G5:1 A5:1 G5:1 F5:1 D5:1 C5:2 G5:2 E5:1 E5:1 E5:2 E5:1 E5:1 E5:2 E5:1 G5:1 C5:1.5 D5:.5 E5:4 F5:1 F5:1 F5:1.5 F5:.5 F5:1 E5:1 E5:1 E5:.5 E5:.5 E5:1 D5:1 D5:1 E5:1 D5:2 G5:2 E5:1 E5:1 E5:2 E5:1 E5:1 E5:2 E5:1 G5:1 C5:1.5 D5:.5 E5:4 F5:1 F5:1 F5:1.5 F5:.5 F5:1 E5:1 E5:1 E5:.5 E5:.5 G5:1 G5:1 F5:1 D5:1 C5:4",
    chords: "C C C F F G G C C C C F F G G C C C C C F C D G C C C C F C G C",
  },
  {
    beat: 0.34,
    bar: 3,
    pickup: 1,
    tune: "G4:1 C5:1 C5:.5 D5:.5 C5:.5 B4:.5 A4:1 A4:1 A4:1 D5:1 D5:.5 E5:.5 D5:.5 C5:.5 B4:1 G4:1 G4:1 E5:1 E5:.5 F5:.5 E5:.5 D5:.5 C5:1 A4:1 G4:.5 G4:.5 A4:1 D5:1 B4:1 C5:2 G4:1 C5:1 C5:1 C5:1 B4:2 B4:1 C5:1 B4:1 A4:1 G4:2 D5:1 E5:1 D5:1 C5:1 G5:1 G4:1 G4:.5 G4:.5 A4:1 D5:1 B4:1 C5:2 G4:1 C5:1 C5:.5 D5:.5 C5:.5 B4:.5 A4:1 A4:1 A4:1 D5:1 D5:.5 E5:.5 D5:.5 C5:.5 B4:1 G4:1 G4:1 E5:1 E5:.5 F5:.5 E5:.5 D5:.5 C5:1 A4:1 G4:.5 G4:.5 A4:1 D5:1 B4:1 C5:3",
    chords: "C F D G E A F C C G F C C C G C C F D G E A F C",
  },
  {
    // Instrumental arrangement of the traditional carol, played as a soft
    // bell-like lead over a simple major-key accompaniment.
    beat: 0.32,
    bar: 4,
    pickup: 0,
    tune: "G4:1 C5:1 C5:1 D5:1 C5:1 B4:1 A4:2 A4:1 A4:1 D5:1 D5:1 E5:1 D5:1 C5:1 B4:2 G4:1 G4:1 G4:1 E5:1 E5:1 F5:1 E5:1 D5:1 C5:2 A4:1 G4:1 G4:1 A4:1 D5:1 B4:1 C5:3",
    chords: "C C G G C F C G",
  },
] as const;

const CHORDS: Record<string, readonly number[]> = {
  C: [130.81, 261.63, 329.63, 392],
  F: [174.61, 261.63, 349.23, 440],
  D: [146.83, 293.66, 369.99, 440],
  G: [98, 293.66, 392, 493.88],
  E: [164.81, 329.63, 415.3, 493.88],
  A: [110, 277.18, 329.63, 440],
};

const SEMI: Record<string, number> = {
  C: -9,
  D: -7,
  E: -5,
  F: -4,
  G: -2,
  A: 0,
  B: 2,
};

type BeatListener = (beatCount: number) => void;
type StateListener = (state: { muted: boolean; started: boolean }) => void;

class ChristmasAudioEngine {
  private audio: AudioContext | null = null;
  private master: GainNode | null = null;
  private hiss: AudioBuffer | null = null;
  private queue: number[] = [];
  private songNo = 0;
  private nextAt = 0;
  private beats = 0;
  private tickTimer: number | null = null;
  private started = false;
  private active = false;
  private muted = false;
  private wakeAttached = false;
  private visibilityAttached = false;
  private beatListeners = new Set<BeatListener>();
  private stateListeners = new Set<StateListener>();

  constructor() {
    if (typeof window !== "undefined") {
      try {
        this.muted = window.localStorage.getItem(MUTE_STORAGE_KEY) === "1";
      } catch {
        this.muted = false;
      }
    }
  }

  getState(): { muted: boolean; started: boolean } {
    return { muted: this.muted, started: this.started };
  }

  subscribeState(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.getState());
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  subscribeBeat(listener: BeatListener): () => void {
    this.beatListeners.add(listener);
    return () => {
      this.beatListeners.delete(listener);
    };
  }

  private emitState() {
    const snapshot = this.getState();
    this.stateListeners.forEach((fn) => fn(snapshot));
  }

  private tone(freq: number, at: number, dur: number, vol: number, type: OscillatorType = "sine") {
    if (!this.audio || !this.master) return;
    const o = this.audio.createOscillator();
    const g = this.audio.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(at);
    o.stop(at + dur + 0.05);
  }

  private jingle(at: number, vol: number) {
    if (!this.audio || !this.master || !this.hiss) return;
    const src = this.audio.createBufferSource();
    const f = this.audio.createBiquadFilter();
    const g = this.audio.createGain();
    src.buffer = this.hiss;
    f.type = "highpass";
    f.frequency.value = 6500;
    g.gain.setValueAtTime(vol, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.11);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(at);
    src.stop(at + 0.12);
  }

  private schedule() {
    const song = SONGS[this.songNo++ % SONGS.length];
    const beat = song.beat;
    const per = song.bar || 4;
    const lead = (song.pickup || 0) * beat;
    const at = this.nextAt;
    let total = 0;

    song.tune.split(" ").forEach((n) => {
      const part = n.split(":");
      const len = Number.parseFloat(part[1]) * beat;
      const noteName = part[0][0];
      const octave = Number.parseInt(part[0][1], 10);
      const freq = 440 * Math.pow(2, (SEMI[noteName] + 12 * (octave - 4)) / 12);
      const ring = Math.min(len * 1.6, 1.1);
      this.tone(freq, at + total, ring, 0.16, "triangle");
      this.tone(freq * 2, at + total, ring * 0.7, 0.045);
      this.tone(freq * 3.01, at + total, ring * 0.35, 0.015);
      this.queue.push(at + total);
      total += len;
    });

    song.chords.split(" ").forEach((name, bar) => {
      const c = CHORDS[name];
      if (!c) return;
      const start = at + lead + bar * per * beat;
      for (let k = 0; k < per; k++) {
        const when = start + k * beat;
        if (k % 2 === 0 && !(per === 3 && k === 2)) {
          this.tone(c[0], when, beat * 1.4, 0.12);
        } else {
          this.tone(c[1], when, beat * 0.8, 0.028);
          this.tone(c[2], when, beat * 0.8, 0.028);
          this.tone(c[3], when, beat * 0.8, 0.028);
        }
        this.jingle(when, k % 2 ? 0.05 : 0.025);
      }
    });

    this.nextAt = at + total;
  }

  private tick = () => {
    if (!this.active || !this.audio || this.audio.state !== "running") return;
    if (this.audio.currentTime > this.nextAt - 1) {
      this.nextAt = Math.max(this.nextAt, this.audio.currentTime + 0.1);
      this.schedule();
    }
    let hit = false;
    while (this.queue.length && this.queue[0] <= this.audio.currentTime) {
      this.queue.shift();
      hit = true;
    }
    if (hit && !this.muted) {
      this.beats += 1;
      this.beatListeners.forEach((fn) => fn(this.beats));
    }
  };

  private setupAudio() {
    if (this.audio || typeof window === "undefined") return;
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;

    this.audio = new AC();
    this.master = this.audio.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(this.audio.destination);

    this.hiss = this.audio.createBuffer(1, this.audio.sampleRate * 0.15, this.audio.sampleRate);
    const d = this.hiss.getChannelData(0);
    for (let i = 0; i < d.length; i++) {
      d[i] = Math.random() * 2 - 1;
    }
  }

  private startMusicLoop() {
    if (!this.audio || this.started) return;
    this.started = true;
    this.nextAt = this.audio.currentTime + 0.15;
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
    }
    this.tickTimer = window.setInterval(this.tick, 60);
    this.emitState();
  }

  private handleWake = () => {
    if (!this.active || !this.audio || document.hidden) return;
    void this.audio.resume().then(() => {
      if (!this.active || !this.audio || this.audio.state !== "running") return;
      this.startMusicLoop();
    });
  };

  private handleVisibility = () => {
    if (!this.audio || !this.started) return;
    if (document.hidden) {
      void this.audio.suspend();
    } else if (!this.muted && this.active) {
      void this.audio.resume();
    }
  };

  start() {
    if (typeof window === "undefined") return;
    this.active = true;
    this.setupAudio();
    if (!this.audio) return;

    if (!this.visibilityAttached) {
      document.addEventListener("visibilitychange", this.handleVisibility);
      this.visibilityAttached = true;
    }
    if (!this.wakeAttached) {
      for (const ev of ["pointerup", "touchend", "click", "keydown"] as const) {
        document.addEventListener(ev, this.handleWake, true);
      }
      this.wakeAttached = true;
    }

    if (this.audio.state === "running") {
      this.startMusicLoop();
    } else {
      void this.audio.resume().then(() => {
        if (this.active && this.audio?.state === "running") {
          this.startMusicLoop();
        }
      }).catch(() => {
        // Autoplay blocked until user gesture; wake listener will resume it.
      });
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    try {
      window.localStorage.setItem(MUTE_STORAGE_KEY, this.muted ? "1" : "0");
    } catch {
      // ignore storage errors
    }
    if (this.audio && this.master) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.8, this.audio.currentTime, 0.05);
      if (!this.muted && this.active) {
        void this.audio.resume().then(() => {
          if (this.active && this.audio?.state === "running") {
            this.startMusicLoop();
          }
        });
      }
    }
    this.emitState();
  }

  playSfx(kind: "pop" | "stamp" | "success" | "lock") {
    if (!this.active || this.muted || !this.audio || !this.master) return;
    if (this.audio.state !== "running") return;
    const now = this.audio.currentTime;
    if (kind === "pop") {
      this.tone(523.25, now, 0.09, 0.08, "triangle");
    } else if (kind === "stamp") {
      this.tone(392, now, 0.07, 0.09, "triangle");
      this.tone(587.33, now + 0.05, 0.12, 0.09, "triangle");
    } else if (kind === "success") {
      this.tone(523.25, now, 0.12, 0.09, "triangle");
      this.tone(659.25, now + 0.07, 0.12, 0.09, "triangle");
      this.tone(783.99, now + 0.14, 0.2, 0.1, "triangle");
    } else if (kind === "lock") {
      this.tone(220, now, 0.1, 0.08, "sawtooth");
      this.tone(174.61, now + 0.08, 0.14, 0.08, "sawtooth");
    }
  }

  stop() {
    this.active = false;
    this.started = false;
    this.queue = [];
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.visibilityAttached) {
      document.removeEventListener("visibilitychange", this.handleVisibility);
      this.visibilityAttached = false;
    }
    if (this.wakeAttached) {
      for (const ev of ["pointerup", "touchend", "click", "keydown"] as const) {
        document.removeEventListener(ev, this.handleWake, true);
      }
      this.wakeAttached = false;
    }
    if (this.audio) {
      void this.audio.close().catch(() => {});
      this.audio = null;
      this.master = null;
      this.hiss = null;
    }
    this.emitState();
  }
}

let singleton: ChristmasAudioEngine | null = null;

export function getChristmasAudio(): ChristmasAudioEngine {
  if (!singleton) {
    singleton = new ChristmasAudioEngine();
  }
  return singleton;
}
