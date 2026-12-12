/*
  The sound engine: one lazy AudioContext, created and resumed on the
  first user gesture; master into a limiter; a UI bus and a music bus;
  one shared synthetic room all sends feed. Priority, coalescing and
  per-name rate limits live in SoundScheduler (pure, clock-injected, so
  the rules are testable without audio). Nothing plays before a
  gesture, in a hidden tab, or while the setting is off.
*/
import {
  BUS_DB,
  FOREGROUND_OWN_MS,
  GLOBAL_COALESCE_MS,
  LIMITER,
  NOTIFY_COALESCE_MS,
  ROOM,
  SOUND_TOKENS,
  type SoundName,
  type SoundPlayOptions,
  type SoundSetting,
} from "@/styles/sound-tokens";
import { startMusic, type MusicHandle } from "./music";
import { playRecipe } from "./recipes";

function dbToLin(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * The desk rules, without any audio: master gates (setting on, gesture
 * seen, tab visible), same-name coalescing, per-name rate limits with
 * shared lockouts, the 5 s notification coalesce resolved by priority,
 * and one foreground event at a time by priority.
 */
export class SoundScheduler {
  private enabled = true;
  private gestureSeen = false;
  private hidden = false;
  private readonly lastByKey = new Map<string, number>();
  private notifyLast: { at: number; priority: number } | null = null;
  private foreground: { priority: number; until: number } | null = null;

  constructor(private readonly now: () => number = () => performance.now()) {}

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  setHasGesture(seen: boolean): void {
    this.gestureSeen = seen;
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
  }

  get hasGesture(): boolean {
    return this.gestureSeen;
  }

  private keyFor(name: SoundName, opts: SoundPlayOptions): string {
    if (name === "knot.hover") {
      return `knot.hover:${opts.knotId ?? opts.thread ?? 1}`;
    }
    return SOUND_TOKENS[name].group ?? name;
  }

  /** Decide whether an event may sound now, and record it if it may. */
  tryPlay(name: SoundName, opts: SoundPlayOptions = {}, at: number = this.now()): boolean {
    if (!this.enabled || !this.gestureSeen || this.hidden) {
      return false;
    }
    const token = SOUND_TOKENS[name];
    if (name === "knot.hover" && opts.scrolling) {
      return false;
    }

    if (!opts.force) {
      if (token.group === "notify") {
        /* Within the coalesce window only a higher-priority notify replaces the last. */
        if (
          this.notifyLast !== null &&
          at - this.notifyLast.at < NOTIFY_COALESCE_MS &&
          token.priority <= this.notifyLast.priority
        ) {
          return false;
        }
      } else {
        const last = this.lastByKey.get(this.keyFor(name, opts));
        const minMs = Math.max(token.minIntervalMs, GLOBAL_COALESCE_MS);
        if (last !== undefined && at - last < minMs) {
          return false;
        }
      }
      /* One foreground event owns the desk; lower priorities wait it out. */
      if (this.foreground !== null && at < this.foreground.until && token.priority < this.foreground.priority) {
        return false;
      }
    }

    this.lastByKey.set(this.keyFor(name, opts), at);
    if (token.group === "notify") {
      this.notifyLast = { at, priority: token.priority };
    }
    if (token.priority >= 70) {
      this.foreground = { priority: token.priority, until: at + FOREGROUND_OWN_MS };
    }
    return true;
  }
}

interface SoundGraph {
  uiBus: GainNode;
  musicBus: GainNode;
  roomIn: GainNode;
}

/** Synthetic room impulse: stereo noise, exponential decay, darker tail. */
function createImpulse(ctx: BaseAudioContext): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * ROOM.impulseDurationS);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    let smoothed = 0;
    let peak = 0;
    for (let i = 0; i < length; i += 1) {
      const progress = i / length;
      /* one-pole lowpass whose coefficient falls, so the tail darkens */
      const coeff = 0.85 - progress * 0.55 * ROOM.tailDarken;
      smoothed += coeff * ((Math.random() * 2 - 1) - smoothed);
      const envelope = Math.exp(-ROOM.decayRate * progress);
      const sample = smoothed * envelope;
      data[i] = sample;
      peak = Math.max(peak, Math.abs(sample));
    }
    const scale = peak > 0 ? 0.85 / peak : 1;
    for (let i = 0; i < length; i += 1) {
      data[i] *= scale;
    }
  }
  return buffer;
}

/** master -> limiter -> destination; UI and music buses; one shared room. */
function buildGraph(ctx: BaseAudioContext): SoundGraph {
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = LIMITER.thresholdDb;
  limiter.knee.value = LIMITER.kneeDb;
  limiter.ratio.value = LIMITER.ratio;
  limiter.attack.value = LIMITER.attackS;
  limiter.release.value = LIMITER.releaseS;
  limiter.connect(ctx.destination);

  const master = ctx.createGain();
  master.gain.value = dbToLin(BUS_DB.master);
  master.connect(limiter);

  const uiBus = ctx.createGain();
  uiBus.gain.value = dbToLin(BUS_DB.ui);
  uiBus.connect(master);

  const musicBus = ctx.createGain();
  musicBus.gain.value = dbToLin(BUS_DB.music);
  musicBus.connect(master);

  const convolver = ctx.createConvolver();
  convolver.buffer = createImpulse(ctx);
  const roomReturn = ctx.createGain();
  roomReturn.gain.value = dbToLin(ROOM.returnDb);
  convolver.connect(roomReturn);
  roomReturn.connect(master);

  const roomIn = ctx.createGain();
  roomIn.connect(convolver);

  return { uiBus, musicBus, roomIn };
}

export class SoundEngine {
  readonly scheduler = new SoundScheduler();
  private ctx: AudioContext | null = null;
  private graph: SoundGraph | null = null;
  private music: MusicHandle | null = null;
  private setting: SoundSetting = "sounds";
  private focusOnlyHover = false;
  private disposed = false;

  private readonly gestureHandler = (): void => {
    this.unlock();
  };
  private readonly visibilityHandler = (): void => {
    this.onVisibility();
  };

  constructor() {
    if (typeof document !== "undefined") {
      document.addEventListener("pointerdown", this.gestureHandler, { capture: true });
      document.addEventListener("keydown", this.gestureHandler, { capture: true });
      document.addEventListener("visibilitychange", this.visibilityHandler);
    }
  }

  get hasContext(): boolean {
    return this.ctx !== null;
  }

  get audioContext(): AudioContext | null {
    return this.ctx;
  }

  /** Sync the setting without creating audio; the context waits for a gesture. */
  configure(setting: SoundSetting): void {
    this.setting = setting;
    this.scheduler.setEnabled(setting !== "off");
  }

  setSetting(setting: SoundSetting): void {
    this.setting = setting;
    this.scheduler.setEnabled(setting !== "off");
    if (setting === "off") {
      this.music?.stop(300);
      this.music = null;
      return;
    }
    if (this.scheduler.hasGesture) {
      this.unlock();
    }
  }

  setFocusOnlyHover(focusOnly: boolean): void {
    this.focusOnlyHover = focusOnly;
  }

  /** Create and resume the context on a user gesture; start music if it is on. */
  unlock(): boolean {
    if (this.disposed) {
      return false;
    }
    this.scheduler.setHasGesture(true);
    if (!this.ctx) {
      const AudioContextCtor = globalThis.AudioContext;
      if (typeof AudioContextCtor === "undefined") {
        return false;
      }
      try {
        this.ctx = new AudioContextCtor();
      } catch {
        return false;
      }
      this.graph = buildGraph(this.ctx);
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    if (this.setting === "music") {
      this.startMusicIfNeeded();
    }
    return true;
  }

  /** Play one event. Returns whether it sounded. */
  play(name: SoundName, opts: SoundPlayOptions = {}): boolean {
    if (this.disposed) {
      return false;
    }
    /* Reduced motion: hover sounds come from keyboard focus only. */
    if (name === "knot.hover" && this.focusOnlyHover && !opts.force) {
      const keyboardFocus = opts.keyboardFocus === true || opts.via === "keyboard";
      if (!keyboardFocus) {
        return false;
      }
    }
    if (!this.scheduler.tryPlay(name, opts)) {
      return false;
    }
    if (!this.ctx || !this.graph) {
      if (!this.unlock()) {
        return false;
      }
    }
    if (!this.ctx || !this.graph) {
      return false;
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    playRecipe(this.ctx, this.graph.uiBus, this.graph.roomIn, name, opts);
    this.devLog(name);
    return true;
  }

  /** Dev-only record of what actually sounded, for the browser walk and audition checks. */
  private devLog(entry: string): void {
    if (process.env.NODE_ENV === "production" || typeof window === "undefined") {
      return;
    }
    const target = window as unknown as { __soundLog?: string[] };
    (target.__soundLog ??= []).push(entry);
  }

  musicDuck(reason: "typing" | "sheet", active: boolean): void {
    this.devLog(`musicDuck:${reason}:${active}`);
    this.music?.duck(reason, active);
  }

  musicEvent(name: "thread-knotted"): void {
    this.devLog(`musicEvent:${name}`);
    this.music?.event(name);
  }

  private startMusicIfNeeded(): void {
    if (this.music !== null || !this.ctx || !this.graph) {
      return;
    }
    this.music = startMusic(this.ctx, this.graph.musicBus, this.graph.roomIn);
    if (typeof document !== "undefined" && document.hidden) {
      this.music.setHidden(true);
    }
  }

  private onVisibility(): void {
    const hidden = typeof document !== "undefined" ? document.hidden : false;
    this.scheduler.setHidden(hidden);
    this.music?.setHidden(hidden);
    if (!this.ctx) {
      return;
    }
    if (hidden) {
      void this.ctx.suspend().catch(() => {});
    } else if (this.scheduler.hasGesture && this.setting !== "off") {
      void this.ctx.resume().catch(() => {});
    }
  }

  dispose(): void {
    this.disposed = true;
    if (typeof document !== "undefined") {
      document.removeEventListener("pointerdown", this.gestureHandler, { capture: true });
      document.removeEventListener("keydown", this.gestureHandler, { capture: true });
      document.removeEventListener("visibilitychange", this.visibilityHandler);
    }
    this.music?.stop(0);
    this.music = null;
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.graph = null;
  }
}

/**
 * Render one event through the same graph (buses, limiter, room) on an
 * OfflineAudioContext. Used by the kit audition checks (scripts/
 * sound-check.mjs). Throws where OfflineAudioContext is unavailable.
 */
export async function renderSoundOffline(
  name: SoundName,
  opts: SoundPlayOptions = {},
): Promise<AudioBuffer> {
  const OfflineAudioContextCtor = globalThis.OfflineAudioContext;
  if (typeof OfflineAudioContextCtor === "undefined") {
    throw new Error("renderSoundOffline needs OfflineAudioContext, which this environment lacks.");
  }
  const sampleRate = 44100;
  const ctx = new OfflineAudioContextCtor(2, Math.ceil(SOUND_TOKENS[name].durationS * sampleRate), sampleRate);
  const graph = buildGraph(ctx);
  playRecipe(ctx, graph.uiBus, graph.roomIn, name, opts, 0.05);
  return ctx.startRendering();
}
