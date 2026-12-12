// Pure musical rules for "Dorian Room" (docs/sound/composer-proposal.md).
// No Web Audio and no DOM here: seeded rng, the D Dorian field, the Markov
// walk over chord colours, Poisson onsets, and the 10+ minute evolution.
// The engine in music.ts consumes these helpers; tests pin them down.

export type Rng = () => number;

// --- Tuning: one key only, D Dorian (D E F G A B C) -----------------------
export const D_ROOT_MIDI = 50; // D3
export const DORIAN_PITCH_CLASSES: readonly number[] = [2, 4, 5, 7, 9, 11, 0];
export const F_PITCH_CLASS = 5;

export function pitchClassOfMidi(midi: number): number {
  return ((Math.round(midi) % 12) + 12) % 12;
}

export function isDorianMidi(midi: number, excludeF = false): boolean {
  const pc = pitchClassOfMidi(midi);
  if (excludeF && pc === F_PITCH_CLASS) return false;
  return DORIAN_PITCH_CLASSES.includes(pc);
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function dbToLin(db: number): number {
  return Math.pow(10, db / 20);
}

export function linToDb(lin: number): number {
  return 20 * Math.log10(Math.max(lin, 1e-9));
}

// --- Chord colours: a field, not a progression ---------------------------
export type ChordId = "DmAdd9" | "G6" | "Am7" | "Csus2";

export interface ChordColour {
  id: ChordId;
  label: string;
  rootPitchClass: number;
  pitchClasses: readonly number[];
}

export const CHORD_ORDER: readonly ChordId[] = ["DmAdd9", "G6", "Am7", "Csus2"];

export const CHORDS: Record<ChordId, ChordColour> = {
  DmAdd9: { id: "DmAdd9", label: "Dm add9", rootPitchClass: 2, pitchClasses: [2, 5, 9, 4] },
  G6: { id: "G6", label: "G6", rootPitchClass: 7, pitchClasses: [7, 11, 2, 4] },
  Am7: { id: "Am7", label: "Am7", rootPitchClass: 9, pitchClasses: [9, 0, 4, 7] },
  Csus2: { id: "Csus2", label: "Csus2", rootPitchClass: 0, pitchClasses: [0, 2, 7] },
};

export function candidateMidis(
  chordId: ChordId,
  minMidi: number,
  maxMidi: number,
  excludeF = false,
): number[] {
  const pcs = CHORDS[chordId].pitchClasses;
  const out: number[] = [];
  for (let midi = Math.ceil(minMidi); midi <= Math.floor(maxMidi); midi++) {
    const pc = pitchClassOfMidi(midi);
    if (!pcs.includes(pc)) continue;
    if (excludeF && pc === F_PITCH_CLASS) continue;
    out.push(midi);
  }
  return out;
}

export function chooseMidi(
  chordId: ChordId,
  rng: Rng,
  minMidi: number,
  maxMidi: number,
  excludeF = false,
): number | null {
  const candidates = candidateMidis(chordId, minMidi, maxMidi, excludeF);
  if (candidates.length === 0) return null;
  const idx = Math.min(candidates.length - 1, Math.floor(rng() * candidates.length));
  return candidates[idx];
}

// --- Seeded rng (mulberry32): sessions stay reproducible when seeded -----
export function createSeededRng(seed: number): Rng {
  let state = seed >>> 0;
  if (state === 0) state = 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- Markov walk over colours --------------------------------------------
// No colour repeats within any three consecutive choices: the next colour
// is never either of the previous two. The centre (preferred colour) drifts
// every 90-150 s; drifting changes the weights, never the exclusion rule.
export interface MarkovState {
  history: ChordId[];
  centre: ChordId;
  nextDriftAtSec: number;
}

export const CENTRE_DRIFT_MIN_SEC = 90;
export const CENTRE_DRIFT_MAX_SEC = 150;

export function createMarkovState(rng: Rng, atSec = 0): MarkovState {
  const centre = CHORD_ORDER[Math.floor(rng() * CHORD_ORDER.length)];
  return {
    history: [],
    centre,
    nextDriftAtSec: atSec + CENTRE_DRIFT_MIN_SEC + rng() * (CENTRE_DRIFT_MAX_SEC - CENTRE_DRIFT_MIN_SEC),
  };
}

function cyclicDistance(a: number, b: number): number {
  const d = Math.abs(a - b);
  return Math.min(d, CHORD_ORDER.length - d);
}

export function nextChord(state: MarkovState, rng: Rng, atSec: number): ChordId {
  if (atSec >= state.nextDriftAtSec) {
    const idx = CHORD_ORDER.indexOf(state.centre);
    const dir = rng() < 0.5 ? -1 : 1;
    state.centre = CHORD_ORDER[(idx + dir + CHORD_ORDER.length) % CHORD_ORDER.length];
    state.nextDriftAtSec =
      atSec + CENTRE_DRIFT_MIN_SEC + rng() * (CENTRE_DRIFT_MAX_SEC - CENTRE_DRIFT_MIN_SEC);
  }
  const recent = state.history.slice(-2);
  const eligible = CHORD_ORDER.filter((id) => !recent.includes(id));
  const centreIdx = CHORD_ORDER.indexOf(state.centre);
  let total = 0;
  const weights = eligible.map((id) => {
    const d = cyclicDistance(CHORD_ORDER.indexOf(id), centreIdx);
    const w = d === 0 ? 3 : d === 1 ? 2.2 : 1.2;
    total += w;
    return w;
  });
  let pick = rng() * total;
  let chosen = eligible[eligible.length - 1];
  for (let i = 0; i < eligible.length; i++) {
    pick -= weights[i];
    if (pick <= 0) {
      chosen = eligible[i];
      break;
    }
  }
  state.history.push(chosen);
  if (state.history.length > 12) state.history = state.history.slice(-12);
  return chosen;
}

// --- Evolution over 10+ minutes (proposal: pedal+sparse, high enters,
// widen, density + filter up, then thin). Nothing here is periodic at a
// learnable period: slow LFOs at 0.05 / 0.083 / 0.13 Hz modulate the rules.
export interface EvolutionPhase {
  allowHigh: boolean;
  highProbability: number;
  middleMinMidi: number;
  middleMaxMidi: number;
  densityFactor: number;
}

export const HIGH_MIN_MIDI = 74; // D5
export const HIGH_MAX_MIDI = 81; // A5

export function evolutionAt(tSec: number): EvolutionPhase {
  if (tSec < 180) {
    // 0-3 min: pedal + sparse middle voice only.
    return { allowHigh: false, highProbability: 0, middleMinMidi: 50, middleMaxMidi: 69, densityFactor: 1 };
  }
  if (tSec < 420) {
    // 3-7 min: high voice enters, walk widens an octave.
    return { allowHigh: true, highProbability: 0.28, middleMinMidi: 50, middleMaxMidi: 74, densityFactor: 1.15 };
  }
  if (tSec < 720) {
    // 7-12 min: density +30%.
    return { allowHigh: true, highProbability: 0.32, middleMinMidi: 50, middleMaxMidi: 74, densityFactor: 1.3 };
  }
  // Then it thins.
  return { allowHigh: true, highProbability: 0.15, middleMinMidi: 50, middleMaxMidi: 69, densityFactor: 0.75 };
}

export function middleFilterAt(tSec: number): number {
  // 1700 Hz base, sweeping to 2100 Hz across 7-12 min, plus a slow LFO.
  let base = 1700;
  if (tSec >= 420 && tSec < 720) base = 1700 + 400 * ((tSec - 420) / 300);
  if (tSec >= 720) base = 2100;
  const lfo = 120 * Math.sin(2 * Math.PI * 0.083 * tSec);
  return Math.min(2400, Math.max(1200, base + lfo));
}

export const BASE_RATE_PER_MIN = 2.0;
export const MIN_RATE_PER_MIN = 1.2;
export const MAX_RATE_PER_MIN = 3.0;

export function rateAt(tSec: number): number {
  const lfo =
    1 +
    0.12 * Math.sin(2 * Math.PI * 0.05 * tSec) +
    0.06 * Math.sin(2 * Math.PI * 0.13 * tSec + 1.3);
  const rate = BASE_RATE_PER_MIN * evolutionAt(tSec).densityFactor * lfo;
  return Math.min(MAX_RATE_PER_MIN, Math.max(MIN_RATE_PER_MIN, rate));
}

// --- Poisson onsets --------------------------------------------------------
export const MIN_ONSET_GAP_SEC = 4;
export const FIRST_ONSET_MIN_SEC = 4;
export const FIRST_ONSET_SPAN_SEC = 6;

export function firstOnsetDelay(rng: Rng): number {
  return FIRST_ONSET_MIN_SEC + rng() * FIRST_ONSET_SPAN_SEC;
}

export function sampleGapSec(rng: Rng, atSec: number, sheetActive = false): number {
  let ratePerMin = rateAt(atSec);
  if (sheetActive) ratePerMin /= 2;
  const ratePerSec = ratePerMin / 60;
  const u = Math.min(Math.max(rng(), 0), 1 - 1e-9);
  const gap = -Math.log(1 - u) / ratePerSec;
  return Math.max(MIN_ONSET_GAP_SEC, gap);
}

// --- Pedal crossfade: D toward A over minutes and back ---------------------
export const PEDAL_CYCLE_SEC = 480; // D -> A over 4 min, back over 4 min
export const KNOT_F_EXCLUSION_SEC = 45;
export const KNOT_PEDAL_RAMP_SEC = 6;

function smoothstep(x: number): number {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
}

// Returns the A share of the pedal (0 = all D, 1 = all A) at a session time.
export function pedalMixAt(tSec: number, knotTimesSec: readonly number[] = []): number {
  const natural = 0.5 - 0.5 * Math.cos((2 * Math.PI * tSec) / PEDAL_CYCLE_SEC);
  for (let i = knotTimesSec.length - 1; i >= 0; i--) {
    const rel = tSec - knotTimesSec[i];
    if (rel < 0 || rel >= KNOT_F_EXCLUSION_SEC + KNOT_PEDAL_RAMP_SEC) continue;
    if (rel < KNOT_PEDAL_RAMP_SEC) {
      const u = smoothstep(rel / KNOT_PEDAL_RAMP_SEC);
      return natural + (1 - natural) * u;
    }
    if (rel < KNOT_F_EXCLUSION_SEC) return 1;
    const u = smoothstep((rel - KNOT_F_EXCLUSION_SEC) / KNOT_PEDAL_RAMP_SEC);
    return 1 + (natural - 1) * u;
  }
  return natural;
}

export function pedalAmpLfoAt(tSec: number): number {
  // +/-1.5 dB at 0.07 Hz on the pedal (proposal).
  return dbToLin(1.5 * Math.sin(2 * Math.PI * 0.07 * tSec));
}

export function fExcludedAt(tSec: number, knotTimesSec: readonly number[]): boolean {
  return knotTimesSec.some((k) => tSec >= k && tSec < k + KNOT_F_EXCLUSION_SEC);
}

// --- A full note plan, for tests and for offline renders -------------------
export type VoiceKind = "middle" | "high";

export interface PlannedNote {
  timeSec: number;
  midi: number;
  freq: number;
  chord: ChordId;
  voice: VoiceKind;
}

export function planNotes(
  durationSec: number,
  seed: number,
  opts: { knotTimesSec?: readonly number[] } = {},
): PlannedNote[] {
  const knots = opts.knotTimesSec ?? [];
  const rng = createSeededRng(seed);
  const markov = createMarkovState(rng, 0);
  const notes: PlannedNote[] = [];
  let t = firstOnsetDelay(rng);
  let guard = 0;
  while (t < durationSec && guard < 100000) {
    guard++;
    const chord = nextChord(markov, rng, t);
    const phase = evolutionAt(t);
    const excludeF = fExcludedAt(t, knots);
    let voice: VoiceKind = "middle";
    if (phase.allowHigh && rng() < phase.highProbability) voice = "high";
    const [minMidi, maxMidi] =
      voice === "high" ? [HIGH_MIN_MIDI, HIGH_MAX_MIDI] : [phase.middleMinMidi, phase.middleMaxMidi];
    let midi = chooseMidi(chord, rng, minMidi, maxMidi, excludeF);
    if (midi === null && voice === "high") {
      voice = "middle";
      midi = chooseMidi(chord, rng, phase.middleMinMidi, phase.middleMaxMidi, excludeF);
    }
    if (midi !== null) {
      notes.push({ timeSec: t, midi, freq: midiToFreq(midi), chord, voice });
    }
    t += sampleGapSec(rng, t);
  }
  return notes;
}
