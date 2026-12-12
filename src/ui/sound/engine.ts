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
  type BrushVoiceParams,
  type SoundName,
  type SoundPlayOptions,
  type SoundSetting,
  type VoiceName,
} from "@/styles/sound-tokens";
import type { MusicHandle } from "./music";
import { playRecipe, startBrushVoice, type BrushVoiceHandle } from "./recipes";

export type { BrushVoiceHandle };

function dbToLin(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * The desk rules, without any audio: master gates (setting on, gesture
 * seen, tab visible), same-name coalescing, per-name rate limits with
 * shared lockouts, the 5 s notification coalesce (one tug per window),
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

  /** The master gates shared by one-shots and continuous voices. */
  isOpen(): boolean {
    return this.enabled && this.gestureSeen && !this.hidden;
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
        /* One tug per window, whatever arrived (sound#8): a higher-priority
           arrival inside the 5 s coalesce stays silent instead of tugging twice. */
        if (this.notifyLast !== null && at - this.notifyLast.at < NOTIFY_COALESCE_MS) {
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
  private activeBrushVoice: BrushVoiceHandle | null = null;
  private musicLoading = false;
  private musicTimer: ReturnType<typeof setTimeout> | null = null;
  private musicStopUntil = 0;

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
      this.stopBrushVoice();
      this.music?.stop(300);
      this.music = null;
      /* A restart inside the 300 ms fade waits it out, so two pedals never overlap (sound#13). */
      this.musicStopUntil = performance.now() + 300;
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
    /* Sound off: record the gesture but build no context or room (sound#14). */
    if (this.setting === "off") {
      return false;
    }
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

  /**
   * Start a continuous voice, or null where silence is required (setting
   * off, hidden tab, no gesture yet, disposed) or a brush voice already
   * sounds: at most one hand.brush voice at a time. The returned handle
   * stops itself cleanly and frees the slot however it ends.
   */
  startVoice(name: VoiceName): BrushVoiceHandle | null {
    if (this.disposed || this.activeBrushVoice !== null) {
      return null;
    }
    if (!this.scheduler.isOpen()) {
      return null;
    }
    if (!this.ctx || !this.graph) {
      if (!this.unlock()) {
        return null;
      }
    }
    if (!this.ctx || !this.graph || this.ctx.state === "closed") {
      return null;
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    const inner = startBrushVoice(this.ctx, this.graph.uiBus);
    const handle: BrushVoiceHandle = {
      update: (params: BrushVoiceParams, atTime?: number) => inner.update(params, atTime),
      stop: (atTime?: number) => {
        if (this.activeBrushVoice === handle) {
          this.activeBrushVoice = null;
        }
        inner.stop(atTime);
      },
    };
    this.activeBrushVoice = handle;
    this.devLog(`voice:${name}`);
    return handle;
  }

  private stopBrushVoice(): void {
    const voice = this.activeBrushVoice;
    if (voice !== null) {
      voice.stop();
    }
    this.activeBrushVoice = null;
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

  /* The music engine loads on first need (perf#11), never in the main
     chunk; a restart waits out the outgoing fade so pedals cannot overlap. */
  private startMusicIfNeeded(): void {
    if (this.music !== null || this.musicLoading || !this.ctx || !this.graph || this.setting !== "music") {
      return;
    }
    this.musicLoading = true;
    const load = () => {
      this.musicTimer = null;
      void import("./music")
        .then((mod) => {
          this.musicLoading = false;
          if (this.disposed || this.music !== null || !this.ctx || !this.graph || this.setting !== "music") {
            return;
          }
          this.music = mod.startMusic(this.ctx, this.graph.musicBus, this.graph.roomIn);
          if (typeof document !== "undefined" && document.hidden) {
            this.music.setHidden(true);
          }
        })
        .catch(() => {
          this.musicLoading = false;
        });
    };
    const waitMs = this.musicStopUntil - performance.now();
    if (waitMs > 0) {
      this.musicTimer = setTimeout(load, waitMs);
    } else {
      load();
    }
  }

  private onVisibility(): void {
    const hidden = typeof document !== "undefined" ? document.hidden : false;
    this.scheduler.setHidden(hidden);
    if (hidden) {
      this.stopBrushVoice();
    }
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
    if (this.musicTimer !== null) {
      clearTimeout(this.musicTimer);
      this.musicTimer = null;
    }
    this.musicLoading = false;
    if (typeof document !== "undefined") {
      document.removeEventListener("pointerdown", this.gestureHandler, { capture: true });
      document.removeEventListener("keydown", this.gestureHandler, { capture: true });
      document.removeEventListener("visibilitychange", this.visibilityHandler);
    }
    this.stopBrushVoice();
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

/** One point on a scripted brush curve: drawing state at time t (seconds). */
export interface BrushKeyframe {
  t: number;
  speed: number;
  pressure?: number;
  load?: number;
}

/**
 * Render the brush voice offline through the same graph (buses, limiter,
 * room) from a scripted speed curve. Used by scripts/sound-check.mjs to
 * save and measure docs/shots/sounds/hand.brush.wav.
 */
export async function renderBrushOffline(
  keyframes: readonly BrushKeyframe[],
  durationS: number,
): Promise<AudioBuffer> {
  const OfflineAudioContextCtor = globalThis.OfflineAudioContext;
  if (typeof OfflineAudioContextCtor === "undefined") {
    throw new Error("renderBrushOffline needs OfflineAudioContext, which this environment lacks.");
  }
  const sampleRate = 44100;
  const ctx = new OfflineAudioContextCtor(2, Math.ceil(durationS * sampleRate), sampleRate);
  const graph = buildGraph(ctx);
  const voice = startBrushVoice(ctx, graph.uiBus, 0);
  voice.update({ speed: 0, pressure: 0.65, load: 1 }, 0);
  for (const frame of keyframes) {
    voice.update({ speed: frame.speed, pressure: frame.pressure, load: frame.load }, frame.t);
  }
  voice.stop(Math.max(0, durationS - 0.05));
  return ctx.startRendering();
}
