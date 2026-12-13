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
import { playRecipe, startBrushVoice, startGardenAmbience, startGardenWind, type BrushVoiceHandle } from "./recipes";
import {
  GARDEN_TYPE_TOKENS,
  GardenScheduler,
  GardenTypingScheduler,
  type GardenAmbienceHandle,
  type GardenTypeKind,
} from "./garden";
import { createSeededRng } from "./music-theory";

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
  private readonly gardenScheduler = new GardenScheduler();
  private readonly gardenTypingScheduler = new GardenTypingScheduler();
  private gardenWind: GardenAmbienceHandle | null = null;
  private gardenMode = false;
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
      this.stopGardenWind(300);
      this.gardenScheduler.reset();
      this.gardenTypingScheduler.reset();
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
    /* In the garden the ambience replaces the page music (garden-sound3). */
    if (this.setting === "music" && !this.gardenMode) {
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

  /*
    Word garden (wave 6): organic growth cues behind the garden
    scheduler (./garden). The master gates are the same as every other
    play — setting on, gesture seen, tab visible — via play() and
    scheduler.isOpen(); the scheduler merges fast sprouts into one
    rustle and rare-limits bloom, seeds and gust swells. The breeze
    bed starts lazily with the first garden sound and stops with the
    setting, a hidden tab, or dispose.
  */
  gardenSprout(species: string, seed: number): boolean {
    if (this.disposed) {
      return false;
    }
    const cue = this.gardenScheduler.trySprout();
    if (cue === null) {
      return false;
    }
    const sounded = this.play(cue, { garden: { species, seed } });
    if (sounded) {
      this.ensureGardenWind()?.sprout(seed);
    }
    return sounded;
  }

  /** A grow beat from the garden scheduler: the ambience answers with
   *  one quiet kalimba note, rate-limited here and again in the voice. */
  gardenGrow(species: string, seed: number): boolean {
    void species;
    if (this.disposed || !this.scheduler.isOpen() || !this.gardenScheduler.tryGrow()) {
      return false;
    }
    const ambience = this.ensureGardenWind();
    if (ambience === null) {
      return false;
    }
    ambience.grow(seed);
    this.devLog("garden.grow");
    return true;
  }

  gardenBloom(seed: number): boolean {
    if (this.disposed || !this.gardenScheduler.tryBloom()) {
      return false;
    }
    const sounded = this.play("garden.bloom", { garden: { seed } });
    if (sounded) {
      this.ensureGardenWind()?.bloom(seed);
    }
    return sounded;
  }

  gardenSeeds(): boolean {
    if (this.disposed || !this.gardenScheduler.trySeeds()) {
      return false;
    }
    const sounded = this.play("garden.seeds");
    if (sounded) {
      this.ensureGardenWind();
    }
    return sounded;
  }

  gardenGust(strength: number): boolean {
    if (this.disposed) {
      return false;
    }
    const swell = this.gardenScheduler.tryGust(strength);
    if (swell <= 0) {
      return false;
    }
    const wind = this.ensureGardenWind();
    if (wind === null) {
      return false;
    }
    wind.gust(swell);
    this.devLog(`garden.gust:${swell.toFixed(2)}`);
    return true;
  }

  /** One organic garden typing tap (replaces the page nib on /garden).
   *  The typing scheduler coalesces bursts; play() applies the master
   *  gates and the token backstop. Taps do not wake the ambience on
   *  their own: the garden hook's activity path owns the bed. */
  gardenType(kind: GardenTypeKind): boolean {
    if (this.disposed || !this.scheduler.isOpen() || !this.gardenTypingScheduler.tryTap(kind)) {
      return false;
    }
    return this.play(GARDEN_TYPE_TOKENS[kind]);
  }

  /** Duck the garden ambience while typing runs fast. */
  gardenDuckTyping(active: boolean): void {
    this.devLog(`garden.duckTyping:${active}`);
    this.gardenWind?.duckTyping(active);
  }

  /**
   * The garden page is showing (garden-sound3): rest the page music so
   * the garden ambience is the music here, and wake the ambience when
   * the gates allow. Idempotent; leaveGarden() reverses it. While the
   * garden is up, unlock/start paths never start the page music.
   */
  enterGarden(): void {
    if (this.disposed || this.gardenMode) {
      return;
    }
    this.gardenMode = true;
    this.devLog("garden.enter");
    if (this.music !== null) {
      this.music.stop(600);
      this.music = null;
      this.musicStopUntil = performance.now() + 600;
    }
    this.ensureGardenWind();
  }

  leaveGarden(): void {
    if (this.disposed || !this.gardenMode) {
      return;
    }
    this.gardenMode = false;
    this.devLog("garden.leave");
    this.gardenDuckTyping(false);
    this.stopGardenWind(1200);
    if (this.setting === "music") {
      this.startMusicIfNeeded();
    }
  }

  /** Wake the breeze bed while the writer writes; let it fade out at rest. */
  gardenActivity(active: boolean): void {
    if (this.disposed) {
      return;
    }
    if (active) {
      this.ensureGardenWind();
    } else {
      this.stopGardenWind(1600);
    }
  }

  private ensureGardenWind(): GardenAmbienceHandle | null {
    if (this.disposed) {
      return null;
    }
    if (this.gardenWind !== null && !this.gardenWind.stopped) {
      /* A live bed under a closed gate (off, hidden) stops at once: the
         visibility and setting paths stop it too, this is the backstop. */
      if (!this.scheduler.isOpen()) {
        this.stopGardenWind(300);
        return null;
      }
      return this.gardenWind;
    }
    this.gardenWind = null;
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
    this.gardenWind = startGardenAmbience(this.ctx, this.graph.uiBus, this.graph.roomIn);
    this.devLog("garden.wind");
    return this.gardenWind;
  }

  private stopGardenWind(fadeMs: number): void {
    const wind = this.gardenWind;
    if (wind === null) {
      return;
    }
    this.gardenWind = null;
    if (fadeMs > 300) {
      wind.fadeOut();
    } else {
      wind.stop();
    }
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
    if (this.music !== null || this.musicLoading || this.gardenMode || !this.ctx || !this.graph || this.setting !== "music") {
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
          if (this.gardenMode) {
            return;
          }
          this.music = mod.startMusic(this.ctx, this.graph.musicBus, this.graph.roomIn);
          this.devLog("music.start");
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
      this.stopGardenWind(300);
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
    this.stopGardenWind(0);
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

/**
 * Render the breeze bed offline through the same graph (buses,
 * limiter, room): rest level with one gust swell, fading out at the
 * end. Used by the garden WAV audition script; defaults mirror the
 * renders in ~/projects/stitched-workers/wave6/garden-sound/.
 */
export async function renderGardenWindOffline(
  durationS: number,
  gustAtS?: number,
  gustStrength?: number,
): Promise<AudioBuffer> {
  const OfflineAudioContextCtor = globalThis.OfflineAudioContext;
  if (typeof OfflineAudioContextCtor === "undefined") {
    throw new Error("renderGardenWindOffline needs OfflineAudioContext, which this environment lacks.");
  }
  const sampleRate = 44100;
  const ctx = new OfflineAudioContextCtor(2, Math.ceil(durationS * sampleRate), sampleRate);
  const graph = buildGraph(ctx);
  const wind = startGardenWind(ctx, graph.uiBus, graph.roomIn, 0);
  wind.gust(gustStrength ?? 0.7, gustAtS ?? durationS * 0.45);
  wind.fadeOut(Math.max(0, durationS - 1.6));
  return ctx.startRendering();
}

/**
 * Realistic garden typing, offline through the same graph: words of
 * letters with human-ish gaps, spaces between them, the odd punct,
 * newline and erase, plus one fast burst. Seeded, so the shape is the
 * same every render; see NOTES.md beside the WAVs.
 */
export async function renderGardenTypingOffline(durationS: number): Promise<AudioBuffer> {
  const OfflineAudioContextCtor = globalThis.OfflineAudioContext;
  if (typeof OfflineAudioContextCtor === "undefined") {
    throw new Error("renderGardenTypingOffline needs OfflineAudioContext, which this environment lacks.");
  }
  const sampleRate = 44100;
  const ctx = new OfflineAudioContextCtor(2, Math.ceil(durationS * sampleRate), sampleRate);
  const graph = buildGraph(ctx);
  const rng = createSeededRng(0x7e575401);
  const cue = (name: SoundName, at: number): void => {
    playRecipe(ctx, graph.uiBus, graph.roomIn, name, {}, at);
  };
  let t = 0.3;
  while (t < durationS - 0.6) {
    const wordLen = 3 + Math.floor(rng() * 6);
    for (let i = 0; i < wordLen && t < durationS - 0.6; i += 1) {
      cue("garden.type.letter", t);
      /* Bursts tighten to ~70 ms; ordinary letters wander 130-420 ms. */
      t += rng() < 0.22 ? 0.07 + rng() * 0.05 : 0.13 + rng() * 0.29;
    }
    if (t >= durationS - 0.6) {
      break;
    }
    const roll = rng();
    if (roll < 0.72) {
      cue("garden.type.space", t);
      t += 0.16 + rng() * 0.2;
    } else if (roll < 0.82) {
      cue("garden.type.punct", t);
      t += 0.2 + rng() * 0.25;
      if (rng() < 0.35 && t < durationS - 0.6) {
        cue("garden.type.space", t);
        t += 0.15 + rng() * 0.15;
      }
    } else if (roll < 0.9) {
      cue("garden.type.newline", t);
      t += 0.45 + rng() * 0.4;
    } else {
      cue("garden.type.erase", t);
      cue("garden.type.erase", t + 0.18);
      t += 0.5 + rng() * 0.3;
    }
  }
  return ctx.startRendering();
}

/**
 * The garden ambience alone, offline through the same graph: wind bed,
 * water, drone, sparse kalimba, droplets and distant birds on seeded
 * gaps, two gust swells, growth answers, fading out at the end. This
 * is the bed that replaces the page music on /garden (garden-sound3).
 */
export async function renderGardenAmbienceOffline(durationS: number): Promise<AudioBuffer> {
  const OfflineAudioContextCtor = globalThis.OfflineAudioContext;
  if (typeof OfflineAudioContextCtor === "undefined") {
    throw new Error("renderGardenAmbienceOffline needs OfflineAudioContext, which this environment lacks.");
  }
  const sampleRate = 44100;
  const ctx = new OfflineAudioContextCtor(2, Math.ceil(durationS * sampleRate), sampleRate);
  const graph = buildGraph(ctx);
  const ambience = startGardenAmbience(ctx, graph.uiBus, graph.roomIn, 0, 0xaa11e7);
  ambience.scheduleUntil(durationS);
  ambience.sprout(7411, Math.min(8, durationS * 0.15));
  ambience.gust(0.6, durationS * 0.3);
  ambience.sprout(90210, durationS * 0.42);
  ambience.bloom(555, durationS * 0.55);
  ambience.gust(0.8, durationS * 0.68);
  ambience.finishAt(durationS);
  return ctx.startRendering();
}

/**
 * A 30 s garden session, offline through the same graph: the ambience
 * under organic typing, sprouts as words land, one merged rustle for a
 * fast burst, a bloom in the pause, the seed puff with its gust, grow
 * answers, late sprouts, then everything fading out. Scripted and
 * seeded, so the audition file is the same shape every render.
 */
export async function renderGardenSessionOffline(): Promise<AudioBuffer> {
  const OfflineAudioContextCtor = globalThis.OfflineAudioContext;
  if (typeof OfflineAudioContextCtor === "undefined") {
    throw new Error("renderGardenSessionOffline needs OfflineAudioContext, which this environment lacks.");
  }
  const sampleRate = 44100;
  const durationS = 30;
  const ctx = new OfflineAudioContextCtor(2, Math.ceil(durationS * sampleRate), sampleRate);
  const graph = buildGraph(ctx);
  const ambience = startGardenAmbience(ctx, graph.uiBus, graph.roomIn, 0, 0x5e5510);
  ambience.scheduleUntil(durationS);
  const rng = createSeededRng(0x6a17de11);
  const typingUntil = (from: number, until: number, gap: () => number): void => {
    let t = from;
    while (t < until) {
      playRecipe(ctx, graph.uiBus, graph.roomIn, rng() < 0.16 ? "garden.type.space" : "garden.type.letter", {}, t);
      t += gap();
    }
  };
  typingUntil(0.8, 7.0, () => 0.24 + rng() * 0.3);
  const cue = (name: SoundName, at: number, opts: SoundPlayOptions = {}): void => {
    playRecipe(ctx, graph.uiBus, graph.roomIn, name, opts, at);
  };
  cue("garden.sprout", 1.6, { garden: { species: "herb", seed: 7411 } });
  ambience.sprout(7411, 1.6);
  cue("garden.sprout", 3.2, { garden: { species: "grass", seed: 90210 } });
  ambience.sprout(90210, 3.2);
  cue("garden.sprout", 4.8, { garden: { species: "reed", seed: 1234 } });
  ambience.sprout(1234, 4.8);
  /* The fast burst: typing taps tighten, growth merges to one rustle. */
  typingUntil(7.2, 9.2, () => 0.07 + rng() * 0.06);
  cue("garden.rustle", 8.1, { garden: { species: "grass", seed: 90210 } });
  cue("garden.bloom", 11.5, { garden: { seed: 555 } });
  ambience.bloom(555, 11.5);
  cue("garden.seeds", 15.0);
  ambience.gust(0.45, 15.0);
  ambience.gust(0.8, 19.0);
  typingUntil(17.0, 22.0, () => 0.3 + rng() * 0.35);
  ambience.grow(4242, 20.2);
  ambience.grow(777, 21.8);
  cue("garden.sprout", 24.0, { garden: { species: "tree", seed: 777 } });
  ambience.sprout(777, 24.0);
  cue("garden.sprout", 26.2, { garden: { species: "flower", seed: 31337 } });
  ambience.sprout(31337, 26.2);
  ambience.finishAt(durationS);
  return ctx.startRendering();
}

/*
  Dev-only render hooks for the garden WAV audition script (the kit
  page keeps its own __stRenderSound; these live here so no other
  surface changes). Production builds never register them.
*/
interface GardenRenderHooks {
  cue(name: SoundName, opts?: SoundPlayOptions): Promise<AudioBuffer>;
  wind(durationS?: number): Promise<AudioBuffer>;
  typing(durationS?: number): Promise<AudioBuffer>;
  ambience(durationS?: number): Promise<AudioBuffer>;
  session(): Promise<AudioBuffer>;
}

if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
  (window as unknown as { __stGardenRender?: GardenRenderHooks }).__stGardenRender = {
    cue: (name, opts) => renderSoundOffline(name, opts),
    wind: (durationS) => renderGardenWindOffline(durationS ?? 10),
    typing: (durationS) => renderGardenTypingOffline(durationS ?? 10),
    ambience: (durationS) => renderGardenAmbienceOffline(durationS ?? 60),
    session: () => renderGardenSessionOffline(),
  };
}
