/*
  Sound tokens: the only place raw sound values live (docs/SOUND.md).
  Bus gains in dB, the D Dorian tuning table, the thread-to-pitch map,
  and the per-event mix/rate-limit table. Recipes and the engine read
  everything from here; nothing else in src/ hard-codes a level.
*/

export const SOUND_STORAGE_KEY = "st-sound";

export type SoundSetting = "off" | "sounds" | "music";

export const SOUND_SETTINGS: readonly SoundSetting[] = ["off", "sounds", "music"];

export function isSoundSetting(value: unknown): value is SoundSetting {
  return value === "off" || value === "sounds" || value === "music";
}

/** How the setting cycles in the header control: off -> sounds -> sounds + music. */
export function nextSoundSetting(setting: SoundSetting): SoundSetting {
  return setting === "off" ? "sounds" : setting === "sounds" ? "music" : "off";
}

/* Bus gains (dB). Recipes already peak ~-18..-48 dBFS on their own, so the UI bus is unity:
   seal ≈ -12 dBFS, typing ≈ -26, hover ≈ -37. Music rests ~10 dB under the UI peaks. */
/* Per-play randomization bounds: no take repeats (docs/SOUND.md principle 3). */
export const RANDOMIZATION = {
  /* overall gain jitter, +/- dB, drawn fresh on every play */
  gainJitterDb: 1.8,
  /* nothing pans harder than this, ever: mono-safe, no hard pans */
  maxPan: 0.3,
} as const;

export const BUS_DB = {
  master: 0,
  ui: 0,
  music: -10,
} as const;

/* The limiter ceiling: DynamicsCompressor used as a brick-wall limiter. */
export const LIMITER = {
  thresholdDb: -1,
  kneeDb: 0,
  ratio: 20,
  attackS: 0.002,
  releaseS: 0.24,
} as const;

/* One shared synthetic room: a generated impulse, not a sample. */
export const ROOM = {
  impulseDurationS: 2.4,
  /* exponential decay rate across the impulse, and how dark the tail gets */
  decayRate: 3.2,
  tailDarken: 0.72,
  /* return gain after the convolver, dB */
  returnDb: -3,
} as const;

/* Repeats of the same event within this window coalesce into one play. */
export const GLOBAL_COALESCE_MS = 80;
/* A foreground event (priority >= 70) owns the desk for this long. */
export const FOREGROUND_OWN_MS = 350;
/* Notifications coalesce for 5 s: one tug per window, whatever arrived (sound#8). */
export const NOTIFY_COALESCE_MS = 5000;

/*
  Tuning: D Dorian (D E F G A B C) over every pitched part, so any order
  of notes sounds consonant. Root D3, steps in semitones.
*/
export const DORIAN_ROOT_MIDI = 50;
export const DORIAN_STEPS = [0, 2, 3, 5, 7, 9, 10] as const;
const DORIAN_NAMES = ["D", "E", "F", "G", "A", "B", "C"] as const;

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export interface DorianNote {
  name: string;
  midi: number;
  hz: number;
}

/** Every D Dorian note from D2 to D6, low to high. */
export const DORIAN_TABLE: readonly DorianNote[] = (() => {
  const notes: DorianNote[] = [];
  for (let octaveMidi = DORIAN_ROOT_MIDI - 12; octaveMidi <= DORIAN_ROOT_MIDI + 24; octaveMidi += 12) {
    const octave = Math.round(octaveMidi / 12) - 1;
    DORIAN_STEPS.forEach((step, i) => {
      const midi = octaveMidi + step;
      notes.push({ name: `${DORIAN_NAMES[i]}${octave}`, midi, hz: midiToHz(midi) });
    });
  }
  return notes;
})();

/** Snap any pitched frequency to the nearest D Dorian note. */
export function snapToDorian(hz: number): number {
  let best = DORIAN_TABLE[0].hz;
  let bestDist = Infinity;
  for (const note of DORIAN_TABLE) {
    const dist = Math.abs(note.hz - hz);
    if (dist < bestDist) {
      bestDist = dist;
      best = note.hz;
    }
  }
  return best;
}

/* Thread colour 1..6 to pitch: D4 F4 A4 C5 E5 G5 (a stacked add9/11 in D Dorian). */
export type ThreadIndex = 1 | 2 | 3 | 4 | 5 | 6;

export const THREAD_PITCHES: Record<ThreadIndex, DorianNote> = {
  1: { name: "D4", midi: 62, hz: midiToHz(62) },
  2: { name: "F4", midi: 65, hz: midiToHz(65) },
  3: { name: "A4", midi: 69, hz: midiToHz(69) },
  4: { name: "C5", midi: 72, hz: midiToHz(72) },
  5: { name: "E5", midi: 76, hz: midiToHz(76) },
  6: { name: "G5", midi: 79, hz: midiToHz(79) },
};

/* The pitched body under a knot: soft D2 and its fifth A2. */
export const KNOT_BODY_HZ = {
  root: midiToHz(38),
  fifth: midiToHz(45),
} as const;

/** One high pluck for the auto-knot, and the soft bottom note under it. */
export const AUTOKNOT_PLUCK_HZ = midiToHz(76);

/*
  The event map (docs/SOUND.md). Names are the API: play("<name>").
  gainDb is re the UI bus, sendDb is the send into the shared room
  (null = dry; typing sits near 2%, about -34 dB, and only the seal
  and the knots really get the room). priority resolves one foreground
  event at a time: seal > knot > publish > notification > hover.
  minIntervalMs is the per-name rate limit after coalescing.
*/
export type SoundName =
  | "hand.dip"
  | "hand.pool"
  | "hand.lift"
  | "type.letter"
  | "type.space"
  | "type.punct"
  | "type.newline"
  | "type.erase"
  | "type.limit"
  | "stitch.publish"
  | "strand.draw"
  | "thread.open"
  | "thread.knot"
  | "thread.autoknot"
  | "day.seal"
  | "knot.hover"
  | "nav.tab"
  | "sheet.open"
  | "sheet.close"
  | "menu.open"
  | "menu.close"
  | "popover.open"
  | "popover.close"
  | "toggle.on"
  | "toggle.off"
  | "keep.on"
  | "keep.off"
  | "follow.on"
  | "follow.off"
  | "invite.send"
  | "share"
  | "notify.stitched"
  | "notify.invited"
  | "notify.knotted"
  | "seed.reveal"
  | "garden.sprout"
  | "garden.rustle"
  | "garden.bloom"
  | "garden.seeds"
  | "garden.type.letter"
  | "garden.type.space"
  | "garden.type.punct"
  | "garden.type.newline"
  | "garden.type.erase"
  | "spool.empty"
  | "error"
  | "signin"
  | "sound.on"
  | "sound.off";

export interface SoundToken {
  /** gain re the UI bus, dB */
  gainDb: number;
  /** send into the shared room, dB; null is dry */
  sendDb: number | null;
  /** foreground priority; higher owns the desk */
  priority: number;
  /** minimum ms between plays (shared where a group is set) */
  minIntervalMs: number;
  /** events sharing one rate-limit lockout */
  group?: string;
  /** offline render length, seconds (recipe tail plus room) */
  durationS: number;
}

export const SOUND_TOKENS: Record<SoundName, SoundToken> = {
  "hand.dip": { gainDb: -19, sendDb: null, priority: 45, minIntervalMs: 250, durationS: 0.35 },
  "hand.pool": { gainDb: -24, sendDb: -34, priority: 30, minIntervalMs: 900, durationS: 1.1 },
  "hand.lift": { gainDb: -18, sendDb: null, priority: 40, minIntervalMs: 200, durationS: 0.4 },
  "type.letter": { gainDb: -16, sendDb: -34, priority: 20, minIntervalMs: 110, durationS: 0.4 },
  "type.space": { gainDb: -13, sendDb: -34, priority: 20, minIntervalMs: 120, durationS: 0.45 },
  "type.punct": { gainDb: -18, sendDb: -34, priority: 20, minIntervalMs: 90, durationS: 0.35 },
  "type.newline": { gainDb: -15, sendDb: -34, priority: 20, minIntervalMs: 300, durationS: 0.55 },
  "type.erase": { gainDb: -17, sendDb: -34, priority: 20, minIntervalMs: 250, durationS: 0.5 },
  "type.limit": { gainDb: -12, sendDb: -30, priority: 35, minIntervalMs: 800, durationS: 0.55 },
  "stitch.publish": { gainDb: -11, sendDb: -20, priority: 80, minIntervalMs: 600, durationS: 1 },
  /* The strand map growing itself on a branched thread page: one
     low rising pad across the whole growth (its sweep spans the
     `durationMs` play option), once per visit, with a long release
     tail into the room. Callers gate it on the setting and reduced
     motion. The 4.5 s rate limit spans the pad plus its tail, so two
     pads never sound at once. */
  "strand.draw": { gainDb: -16, sendDb: -22, priority: 30, minIntervalMs: 4500, durationS: 6.5 },
  "thread.open": { gainDb: -14, sendDb: null, priority: 55, minIntervalMs: 400, durationS: 0.95 },
  "thread.knot": { gainDb: -10, sendDb: -16, priority: 90, minIntervalMs: 600, group: "knot", durationS: 1.1 },
  "thread.autoknot": { gainDb: -10, sendDb: -16, priority: 90, minIntervalMs: 600, group: "knot", durationS: 1.4 },
  "day.seal": { gainDb: -6, sendDb: -12, priority: 100, minIntervalMs: 10000, durationS: 2.2 },
  "knot.hover": { gainDb: -22, sendDb: -30, priority: 10, minIntervalMs: 800, durationS: 0.7 },
  "nav.tab": { gainDb: -15, sendDb: null, priority: 40, minIntervalMs: 250, durationS: 0.55 },
  "sheet.open": { gainDb: -13, sendDb: null, priority: 50, minIntervalMs: 300, group: "sheet", durationS: 0.85 },
  "sheet.close": { gainDb: -12, sendDb: null, priority: 50, minIntervalMs: 300, group: "sheet", durationS: 0.75 },
  /* Wave 2 (W2): lighter than the sheet — a menu flicks open, a popover
     lifts; toggles click like the desk switch, quieter. */
  "menu.open": { gainDb: -15, sendDb: null, priority: 48, minIntervalMs: 250, group: "menu", durationS: 0.5 },
  "menu.close": { gainDb: -14, sendDb: null, priority: 48, minIntervalMs: 250, group: "menu", durationS: 0.45 },
  "popover.open": { gainDb: -16, sendDb: null, priority: 46, minIntervalMs: 250, group: "popover", durationS: 0.55 },
  "popover.close": { gainDb: -15, sendDb: null, priority: 46, minIntervalMs: 250, group: "popover", durationS: 0.5 },
  "toggle.on": { gainDb: -17, sendDb: null, priority: 42, minIntervalMs: 180, group: "toggle", durationS: 0.3 },
  "toggle.off": { gainDb: -18, sendDb: null, priority: 42, minIntervalMs: 180, group: "toggle", durationS: 0.3 },
  "keep.on": { gainDb: -14, sendDb: null, priority: 45, minIntervalMs: 500, group: "keep", durationS: 0.45 },
  "keep.off": { gainDb: -15, sendDb: null, priority: 45, minIntervalMs: 500, group: "keep", durationS: 0.45 },
  "follow.on": { gainDb: -13, sendDb: null, priority: 45, minIntervalMs: 400, group: "follow", durationS: 0.65 },
  "follow.off": { gainDb: -15, sendDb: null, priority: 45, minIntervalMs: 400, group: "follow", durationS: 0.65 },
  "invite.send": { gainDb: -12, sendDb: null, priority: 48, minIntervalMs: 1000, durationS: 0.85 },
  share: { gainDb: -13, sendDb: null, priority: 48, minIntervalMs: 1000, durationS: 0.95 },
  "notify.stitched": { gainDb: -14, sendDb: -24, priority: 73, minIntervalMs: NOTIFY_COALESCE_MS, group: "notify", durationS: 0.65 },
  "notify.invited": { gainDb: -13, sendDb: -24, priority: 70, minIntervalMs: NOTIFY_COALESCE_MS, group: "notify", durationS: 0.55 },
  "notify.knotted": { gainDb: -13, sendDb: -24, priority: 72, minIntervalMs: NOTIFY_COALESCE_MS, group: "notify", durationS: 0.9 },
  "seed.reveal": { gainDb: -12, sendDb: null, priority: 60, minIntervalMs: 5000, durationS: 0.75 },
  /* Word garden (wave 6): organic cues under the typing sound. The
     garden scheduler (src/ui/sound/garden.ts) is the primary limiter —
     sprouts merge into one rustle during a burst — and these token
     intervals are the aligned backstop. Bloom is rare (a flower opening
     in the pause after punctuation) and alone gets the room. */
  "garden.sprout": { gainDb: -17, sendDb: null, priority: 25, minIntervalMs: 900, durationS: 0.5 },
  "garden.rustle": { gainDb: -14, sendDb: -30, priority: 25, minIntervalMs: 2400, durationS: 0.9 },
  "garden.bloom": { gainDb: -13, sendDb: -20, priority: 62, minIntervalMs: 3800, durationS: 2.2 },
  "garden.seeds": { gainDb: -18, sendDb: -28, priority: 35, minIntervalMs: 5500, durationS: 1.0 },
  /* Garden typing (garden-sound3): organic taps that replace the page
     nib on /garden only. Quieter than type.* on purpose (letter peaks
     land under the page typing level). The engine's garden typing
     scheduler is the primary burst guard (per-kind spacing plus a
     rolling letter/punct cap); these intervals are the backstop. */
  "garden.type.letter": { gainDb: -21, sendDb: -30, priority: 20, minIntervalMs: 110, durationS: 0.4 },
  "garden.type.space": { gainDb: -19, sendDb: -30, priority: 20, minIntervalMs: 140, durationS: 0.5 },
  "garden.type.punct": { gainDb: -22, sendDb: -30, priority: 20, minIntervalMs: 100, durationS: 0.35 },
  "garden.type.newline": { gainDb: -22, sendDb: -28, priority: 20, minIntervalMs: 300, durationS: 0.6 },
  "garden.type.erase": { gainDb: -20, sendDb: -30, priority: 20, minIntervalMs: 170, durationS: 0.5 },
  "spool.empty": { gainDb: -12, sendDb: null, priority: 35, minIntervalMs: 3000, durationS: 0.85 },
  error: { gainDb: -12, sendDb: null, priority: 35, minIntervalMs: 800, durationS: 0.55 },
  signin: { gainDb: -11, sendDb: -24, priority: 55, minIntervalMs: 2000, durationS: 0.85 },
  "sound.on": { gainDb: -10, sendDb: null, priority: 65, minIntervalMs: 150, group: "sound-toggle", durationS: 0.4 },
  "sound.off": { gainDb: -16, sendDb: null, priority: 65, minIntervalMs: 150, group: "sound-toggle", durationS: 0.4 },
};

/** Every event name in the map, in SOUND.md order. */
export const SOUND_EVENTS: readonly SoundName[] = [
  "hand.dip",
  "hand.pool",
  "hand.lift",
  "type.letter",
  "type.space",
  "type.punct",
  "type.newline",
  "type.erase",
  "type.limit",
  "stitch.publish",
  "strand.draw",
  "thread.open",
  "thread.knot",
  "thread.autoknot",
  "day.seal",
  "knot.hover",
  "nav.tab",
  "sheet.open",
  "sheet.close",
  "menu.open",
  "menu.close",
  "popover.open",
  "popover.close",
  "toggle.on",
  "toggle.off",
  "keep.on",
  "keep.off",
  "follow.on",
  "follow.off",
  "invite.send",
  "share",
  "notify.stitched",
  "notify.invited",
  "notify.knotted",
  "seed.reveal",
  "garden.sprout",
  "garden.rustle",
  "garden.bloom",
  "garden.seeds",
  "garden.type.letter",
  "garden.type.space",
  "garden.type.punct",
  "garden.type.newline",
  "garden.type.erase",
  "spool.empty",
  "error",
  "signin",
  "sound.on",
  "sound.off",
];

/** Options carried by play(). Everything is optional; defaults are the quiet path. */
export interface SoundPlayOptions {
  /** knot.hover only: which writer's thread colour is being brushed, 1..6 */
  thread?: ThreadIndex;
  /** knot.hover only: per-knot suppression key (defaults to the thread) */
  knotId?: string;
  /** knot.hover reached the knot by keyboard focus (passes the reduced-motion gate) */
  keyboardFocus?: boolean;
  /** how the knot was reached; "keyboard" counts as keyboard focus */
  via?: "hover" | "focus" | "keyboard";
  /** knot.hover while the page is scrolling never plays */
  scrolling?: boolean;
  /** strand.draw only: the growth's total ms, over which the pad
   *  rises (clamped in the recipe); defaults to a nominal 2.1 s */
  durationMs?: number;
  /** garden.* only: the plant's border species (or kind, e.g. "herb",
   *  "tree", "stone") and its jitter seed. Given both, pitch and timbre
   *  are deterministic for that plant; omitted, the recipe draws a
   *  fresh seed per play like every other event. */
  garden?: { species?: string; seed?: number };
  /**
   * Audition and toggle feedback only: skip rate limits, priority and the
   * reduced-motion hover gate. Never skips the setting, gesture or hidden
   * gates, so force cannot make sound play where silence is required.
   */
  force?: boolean;
}

/*
  Continuous voices (docs/SOUND.md, docs/HAND-MARK.md). A voice is not a
  one-shot: startVoice("hand.brush") returns a handle the caller drives
  with update() while drawing and ends with stop(). At most one brush
  voice sounds at a time, dry, centred (mono-safe), and never louder
  than the ceiling below.
*/
export type VoiceName = "hand.brush";

/** Live drawing state handed to a continuous voice on every move. */
export interface BrushVoiceParams {
  /** pointer speed in mark units per second (the stroke scale: ~330 is fast) */
  speed?: number;
  /** pen pressure 0..1 when the device reports it; omit for velocity-only input */
  pressure?: number;
  /** ink load on the nib, 0..1 (1 freshly dipped) */
  load?: number;
}

/* Wet brush on dry paper: all values of the hand.brush recipe. */
export const BRUSH_VOICE = {
  /* speed (mark units/s) read as fully fast, and speed read as clearly moving */
  speedRef: 330,
  activityRef: 28,
  /* voice gain re the UI bus as speed rises; after the filters, peaks land ≈ -26 dBFS */
  gainMinDb: -25,
  gainCeilingDb: -12,
  /* bandpass centre opens with speed: slow dark drag to fast thin hiss */
  bandMinHz: 700,
  bandMaxHz: 2600,
  bandQ: 0.9,
  /* gentle lowpass for wetness, opening with speed */
  wetLowMinHz: 2000,
  wetLowMaxHz: 5600,
  /* low drag body: filtered noise that follows pressure at slow speeds */
  dragMinHz: 200,
  dragMaxHz: 380,
  dragQ: 0.8,
  dragMaxDb: -24,
  /* bristle ticks: sparse highpassed clicks, more as the nib dries */
  tickMaxPerSec: 15,
  tickMinDb: -32,
  tickMaxDb: -24,
  tickHighpassMinHz: 3200,
  tickHighpassMaxHz: 5000,
  /* ~40 ms gain smoothing; filters a touch slower; ticks scheduled ahead */
  gainSmoothingS: 0.04,
  filterSmoothingS: 0.06,
  tickLookaheadS: 0.15,
  /* seconds of pre-rendered grainy pink-ish noise in the looped source */
  bufferDurationS: 2,
} as const;
