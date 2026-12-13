/*
  Word-garden voices (wave 6): organic cues for the writing garden, so
  growth sounds grown, not typed. Pure rules live here — species
  registers, deterministic pitch/timbre from (species, seed), and the
  burst-merging rate limiter — the one-shot recipes live in recipes.ts
  (garden.sprout / .rustle / .bloom / .seeds) and the continuous breeze
  bed is startGardenWind there. The engine owns the scheduler instance
  and the wind handle; the garden hook (features/garden/garden-sound.ts)
  only calls the tiny GardenApi below. Everything pitched stays in
  D Dorian, quiet and warm, and silent while the sound setting is off.
*/
import { DORIAN_TABLE, snapToDorian, type SoundName } from "@/styles/sound-tokens";
import { createSeededRng } from "./music-theory";

/** The tiny garden-facing API: growth in, sound out. Species is the
 *  plant's border species or kind ("herb", "tree", "grass", "stone"…);
 *  seed is the plant's own jitter seed, so a given plant always sounds
 *  like itself and different plants differ. */
export interface GardenApi {
  sprout(species: string, seed: number): boolean;
  bloom(seed: number): boolean;
  seeds(): boolean;
  /** Swell the breeze bed by strength 0..1 (rate-limited). */
  gust(strength: number): boolean;
  /** Wake the breeze bed while writing, or let it fade out at rest. */
  activity(active: boolean): void;
}

/** Handle for the running breeze bed (recipes.ts startGardenWind). */
export interface GardenWindHandle {
  gust(strength: number, atTime?: number): void;
  /** Slow fade to silence, then release every node. */
  fadeOut(atTime?: number): void;
  /** Fast fade (toggle off, hidden tab), then release. */
  stop(atTime?: number): void;
  readonly stopped: boolean;
}

/* ------------------------------------------------------------------ */
/* Species registers: where each growth sits, and how woody or leafy.  */
/* midiMin..midiMax bound the D Dorian pluck; tickHz is the leaf edge. */
/* ------------------------------------------------------------------ */

interface SpeciesRegister {
  midiMin: number;
  midiMax: number;
  tickHz: number;
  tickQ: number;
  tickDecayMs: number;
  pluckDecayMs: number;
  pluckGainDb: number;
  bodyGainDb: number;
}

const FALLBACK_REGISTER: SpeciesRegister = {
  midiMin: 62, midiMax: 71, tickHz: 2000, tickQ: 1.6, tickDecayMs: 55,
  pluckDecayMs: 165, pluckGainDb: -13, bodyGainDb: -17,
};

const SPECIES_REGISTERS: Record<string, SpeciesRegister> = {
  /* woody and low: a trunk tick with body under it */
  tree: { midiMin: 50, midiMax: 57, tickHz: 900, tickQ: 1.2, tickDecayMs: 60, pluckDecayMs: 195, pluckGainDb: -11, bodyGainDb: -8 },
  bush: { midiMin: 52, midiMax: 60, tickHz: 1300, tickQ: 1.4, tickDecayMs: 60, pluckDecayMs: 175, pluckGainDb: -12, bodyGainDb: -12 },
  vine: { midiMin: 55, midiMax: 64, tickHz: 1500, tickQ: 1.5, tickDecayMs: 58, pluckDecayMs: 165, pluckGainDb: -13, bodyGainDb: -16 },
  creeper: { midiMin: 55, midiMax: 64, tickHz: 1500, tickQ: 1.5, tickDecayMs: 58, pluckDecayMs: 165, pluckGainDb: -13, bodyGainDb: -16 },
  /* leafy and bright, the everyday sprouts */
  reed: { midiMin: 62, midiMax: 69, tickHz: 2400, tickQ: 2.0, tickDecayMs: 52, pluckDecayMs: 145, pluckGainDb: -14, bodyGainDb: -20 },
  grass: { midiMin: 64, midiMax: 72, tickHz: 2100, tickQ: 1.8, tickDecayMs: 55, pluckDecayMs: 155, pluckGainDb: -13, bodyGainDb: -18 },
  sprout: { midiMin: 64, midiMax: 72, tickHz: 2100, tickQ: 1.8, tickDecayMs: 55, pluckDecayMs: 155, pluckGainDb: -13, bodyGainDb: -18 },
  herb: { midiMin: 67, midiMax: 74, tickHz: 2000, tickQ: 1.7, tickDecayMs: 58, pluckDecayMs: 185, pluckGainDb: -12, bodyGainDb: -17 },
  seedhead: { midiMin: 67, midiMax: 74, tickHz: 2600, tickQ: 2.2, tickDecayMs: 48, pluckDecayMs: 125, pluckGainDb: -15, bodyGainDb: -21 },
  bud: { midiMin: 69, midiMax: 76, tickHz: 2200, tickQ: 1.7, tickDecayMs: 56, pluckDecayMs: 225, pluckGainDb: -13, bodyGainDb: -17 },
  /* airy tops: high, longer, softer body */
  umbel: { midiMin: 71, midiMax: 79, tickHz: 2800, tickQ: 1.6, tickDecayMs: 62, pluckDecayMs: 265, pluckGainDb: -13, bodyGainDb: -18 },
  flower: { midiMin: 72, midiMax: 79, tickHz: 2600, tickQ: 1.6, tickDecayMs: 62, pluckDecayMs: 285, pluckGainDb: -12, bodyGainDb: -18 },
  /* stone and pebbles carry no pluck: a dry tick only, quieter */
  stone: { midiMin: 62, midiMax: 62, tickHz: 1500, tickQ: 1.4, tickDecayMs: 55, pluckDecayMs: 70, pluckGainDb: -30, bodyGainDb: -30 },
  pebbles: { midiMin: 62, midiMax: 62, tickHz: 1900, tickQ: 1.6, tickDecayMs: 42, pluckDecayMs: 50, pluckGainDb: -30, bodyGainDb: -30 },
};

const DRY_SPECIES = new Set(["stone", "pebbles"]);

/** Resolve any species/kind string to its register; unknown names rest
 *  in the middle range rather than failing. */
export function speciesRegister(species: string): SpeciesRegister {
  return SPECIES_REGISTERS[species.trim().toLowerCase()] ?? FALLBACK_REGISTER;
}

function hashSpeciesSeed(species: string, seed: number): number {
  let hash = 2166136261;
  const name = species.trim().toLowerCase();
  for (let i = 0; i < name.length; i += 1) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= seed >>> 0;
  hash = Math.imul(hash ^ (hash >>> 15), 2654435761);
  return (hash ^ (hash >>> 13)) >>> 0;
}

/** Deterministic sprout voice for one plant: same species + seed always
 *  lands on the same Dorian pitch, tick and decay; the recipe adds only
 *  the shared ±1.8 dB gain jitter every event carries. */
export interface SproutParams {
  species: string;
  /** pluck pitch (Dorian midi/hz), null for stone and pebbles */
  midi: number | null;
  hz: number | null;
  /** sub-octave woody body pitch, null when dry */
  bodyHz: number | null;
  tickHz: number;
  tickQ: number;
  tickDecayMs: number;
  decayMs: number;
  pluckGainDb: number;
  bodyGainDb: number;
  pan: number;
}

export function sproutParams(species: string, seed: number): SproutParams {
  const name = species.trim().toLowerCase();
  const register = speciesRegister(name);
  const rng = createSeededRng(hashSpeciesSeed(name, seed));
  const draw = (): number => rng();
  draw(); // first draw discarded: decorrelates neighbouring seeds
  const jitter = (value: number, percent: number): number =>
    value * (1 + ((draw() * 2 - 1) * percent) / 100);
  const dry = DRY_SPECIES.has(name);
  const candidates = DORIAN_TABLE.filter(
    (note) => note.midi >= register.midiMin && note.midi <= register.midiMax,
  );
  const pick = candidates[Math.min(candidates.length - 1, Math.floor(draw() * candidates.length))];
  const hz = dry ? null : (pick?.hz ?? null);
  return {
    species: name,
    midi: dry ? null : (pick?.midi ?? null),
    hz,
    bodyHz: hz === null ? null : snapToDorian(hz / 2),
    tickHz: Math.round(jitter(register.tickHz, 18)),
    tickQ: register.tickQ,
    tickDecayMs: Math.round(jitter(register.tickDecayMs, 20)),
    decayMs: Math.round(jitter(register.pluckDecayMs, 20)),
    pluckGainDb: register.pluckGainDb + (draw() * 2 - 1) * 2,
    bodyGainDb: register.bodyGainDb + (draw() * 2 - 1) * 2,
    pan: (draw() * 2 - 1) * 0.18,
  };
}

/** Deterministic bloom voice for one opening flower: a high Dorian
 *  fundamental with its fifth (snapped, since D Dorian's fifth above B
 *  would leave the key) and a slow breathy attack. */
export interface BloomParams {
  midi: number;
  hz: number;
  fifthHz: number;
  attackMs: number;
  decayMs: number;
  pan: number;
}

export function bloomParams(seed: number): BloomParams {
  const rng = createSeededRng(((seed >>> 0) ^ 0x51051a7e) >>> 0);
  const candidates = DORIAN_TABLE.filter((note) => note.midi >= 69 && note.midi <= 79);
  const pick = candidates[Math.min(candidates.length - 1, Math.floor(rng() * candidates.length))]
    ?? DORIAN_TABLE[10];
  return {
    midi: pick.midi,
    hz: pick.hz,
    fifthHz: snapToDorian(pick.hz * 1.5),
    attackMs: Math.round(240 + rng() * 160),
    decayMs: Math.round(1250 + rng() * 450),
    pan: (rng() * 2 - 1) * 0.12,
  };
}

/* ------------------------------------------------------------------ */
/* The garden rate limiter (pure, clock-injected like SoundScheduler). */
/* Sprouts tick at most once a second; a burst inside that window       */
/* merges into one soft rustle, then rests. Bloom and the seed puff    */
/* are rare by construction (the pause that earns them), gust swells   */
/* at most one per gust window.                                         */
/* ------------------------------------------------------------------ */

export const SPROUT_TICK_MIN_MS = 1000;
export const SPROUT_RUSTLE_AFTER_MS = 3000;
export const SPROUT_SUPPRESSED_FOR_RUSTLE = 2;
export const BLOOM_MIN_MS = 4000;
export const SEEDS_MIN_MS = 6000;
export const GUST_MIN_MS = 7000;

export type SproutCue = Extract<SoundName, "garden.sprout" | "garden.rustle">;

export class GardenScheduler {
  private lastSproutAt: number | null = null;
  private lastRustleAt: number | null = null;
  private suppressed = 0;
  private lastBloomAt: number | null = null;
  private lastSeedsAt: number | null = null;
  private lastGustAt: number | null = null;

  constructor(private readonly now: () => number = () => performance.now()) {}

  reset(): void {
    this.lastSproutAt = null;
    this.lastRustleAt = null;
    this.suppressed = 0;
    this.lastBloomAt = null;
    this.lastSeedsAt = null;
    this.lastGustAt = null;
  }

  /** "garden.sprout" for a lone plant, "garden.rustle" when a fast
   *  burst merges, null while the garden rests. Never a machine gun:
   *  at most one tick per second and one rustle per three. */
  trySprout(at: number = this.now()): SproutCue | null {
    if (this.lastSproutAt !== null && at - this.lastSproutAt < SPROUT_TICK_MIN_MS) {
      this.suppressed += 1;
      const rustleReady =
        this.lastRustleAt === null || at - this.lastRustleAt >= SPROUT_RUSTLE_AFTER_MS;
      if (this.suppressed >= SPROUT_SUPPRESSED_FOR_RUSTLE && rustleReady) {
        this.lastRustleAt = at;
        this.lastSproutAt = at;
        this.suppressed = 0;
        return "garden.rustle";
      }
      return null;
    }
    this.lastSproutAt = at;
    this.suppressed = 0;
    return "garden.sprout";
  }

  tryBloom(at: number = this.now()): boolean {
    if (this.lastBloomAt !== null && at - this.lastBloomAt < BLOOM_MIN_MS) {
      return false;
    }
    this.lastBloomAt = at;
    return true;
  }

  trySeeds(at: number = this.now()): boolean {
    if (this.lastSeedsAt !== null && at - this.lastSeedsAt < SEEDS_MIN_MS) {
      return false;
    }
    this.lastSeedsAt = at;
    return true;
  }

  /** The gust strength to sound (0..1), or 0 while a swell still rests. */
  tryGust(strength: number, at: number = this.now()): number {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(strength) ? strength : 0));
    if (clamped <= 0) {
      return 0;
    }
    if (this.lastGustAt !== null && at - this.lastGustAt < GUST_MIN_MS) {
      return 0;
    }
    this.lastGustAt = at;
    return clamped;
  }
}

