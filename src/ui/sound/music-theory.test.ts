import { describe, expect, it } from "vitest";
import {
  CHORD_ORDER,
  candidateMidis,
  createMarkovState,
  createSeededRng,
  evolutionAt,
  fExcludedAt,
  isDorianMidi,
  midiToFreq,
  middleFilterAt,
  nextChord,
  pedalMixAt,
  pitchClassOfMidi,
  planNotes,
  rateAt,
  sampleGapSec,
} from "./music-theory";

describe("D Dorian field", () => {
  it("contains exactly D E F G A B C", () => {
    const pcs = new Set(
      Array.from({ length: 36 }, (_, i) => 50 + i)
        .filter((m) => isDorianMidi(m))
        .map((m) => pitchClassOfMidi(m)),
    );
    expect([...pcs].sort((a, b) => a - b)).toEqual([0, 2, 4, 5, 7, 9, 11]);
    expect(isDorianMidi(50)).toBe(true); // D3
    expect(isDorianMidi(53)).toBe(true); // F3
    expect(isDorianMidi(51)).toBe(false); // D#3
    expect(isDorianMidi(53, true)).toBe(false); // F excluded after a knot
    expect(midiToFreq(69)).toBeCloseTo(440, 6);
    expect(midiToFreq(71)).toBeCloseTo(493.88, 2); // B4
  });

  it("every chord colour stays inside D Dorian", () => {
    for (const id of CHORD_ORDER) {
      const notes = candidateMidis(id, 38, 86);
      expect(notes.length).toBeGreaterThan(0);
      for (const midi of notes) expect(isDorianMidi(midi)).toBe(true);
    }
  });
});

describe("Markov walk", () => {
  it("never repeats a colour within three consecutive choices", () => {
    for (const seed of [1, 7, 42, 20261211, 987654321]) {
      const rng = createSeededRng(seed);
      const state = createMarkovState(rng, 0);
      const seq: string[] = [];
      for (let i = 0; i < 600; i++) seq.push(nextChord(state, rng, i * 17));
      for (let i = 2; i < seq.length; i++) {
        const window = new Set(seq.slice(i - 2, i + 1));
        expect(window.size).toBe(3);
      }
      // All four colours appear over a long walk.
      expect(new Set(seq).size).toBe(4);
    }
  });

  it("is deterministic for a given seed", () => {
    const run = () => {
      const rng = createSeededRng(99);
      const state = createMarkovState(rng, 0);
      return Array.from({ length: 20 }, (_, i) => nextChord(state, rng, i * 31));
    };
    expect(run()).toEqual(run());
  });
});

describe("Poisson onsets", () => {
  it("never schedules onsets closer than 4 s and averages 1.2-3 per minute", () => {
    for (const seed of [3, 1234, 20261211]) {
      const notes = planNotes(3600, seed);
      expect(notes.length).toBeGreaterThan(0);
      for (let i = 1; i < notes.length; i++) {
        expect(notes[i].timeSec - notes[i - 1].timeSec).toBeGreaterThanOrEqual(4);
      }
      const perMin = (notes.length / 3600) * 60;
      expect(perMin).toBeGreaterThan(0.8);
      expect(perMin).toBeLessThan(3.2);
      const rate = rateAt(400);
      expect(rate).toBeGreaterThanOrEqual(1.2);
      expect(rate).toBeLessThanOrEqual(3);
    }
  });

  it("sampleGapSec honours the 4 s floor and sheet halving", () => {
    const rng = createSeededRng(5);
    for (let i = 0; i < 200; i++) expect(sampleGapSec(rng, 100)).toBeGreaterThanOrEqual(4);
    const plain = createSeededRng(5);
    const sheeted = createSeededRng(5);
    let plainTotal = 0;
    let sheetTotal = 0;
    for (let i = 0; i < 200; i++) {
      plainTotal += sampleGapSec(plain, 500);
      sheetTotal += sampleGapSec(sheeted, 500, true);
    }
    expect(sheetTotal).toBeGreaterThan(plainTotal * 1.4);
  });
});

describe("planned notes", () => {
  it("every scheduled pitch is a D Dorian chord tone", () => {
    const notes = planNotes(1800, 20261211);
    expect(notes.length).toBeGreaterThan(20);
    for (const note of notes) {
      expect(isDorianMidi(note.midi)).toBe(true);
      expect(candidateMidis(note.chord, note.midi, note.midi)).toContain(note.midi);
      expect(note.freq).toBeCloseTo(midiToFreq(note.midi), 6);
    }
  });

  it("high voice stays out for the first 3 minutes, then appears in D5-A5", () => {
    const notes = planNotes(900, 77);
    for (const note of notes) {
      if (note.timeSec < 180) expect(note.voice).toBe("middle");
      if (note.voice === "high") {
        expect(note.midi).toBeGreaterThanOrEqual(74);
        expect(note.midi).toBeLessThanOrEqual(81);
      }
    }
    expect(notes.some((n) => n.voice === "high")).toBe(true);
  });

  it("F leaves the field for 45 s after a knot event time", () => {
    const notes = planNotes(600, 31415, { knotTimesSec: [200] });
    const inWindow = notes.filter((n) => n.timeSec >= 200 && n.timeSec < 245);
    for (const note of inWindow) {
      expect(pitchClassOfMidi(note.midi)).not.toBe(5);
      expect(isDorianMidi(note.midi, true)).toBe(true);
    }
    expect(fExcludedAt(244, [200])).toBe(true);
    expect(fExcludedAt(245, [200])).toBe(false);
  });
});

describe("evolution and pedal", () => {
  it("density and register evolve over 12 minutes, then thin", () => {
    expect(evolutionAt(10).allowHigh).toBe(false);
    expect(evolutionAt(200).allowHigh).toBe(true);
    expect(evolutionAt(200).middleMaxMidi).toBe(74);
    expect(evolutionAt(500).densityFactor).toBeCloseTo(1.3, 6);
    expect(evolutionAt(800).densityFactor).toBeLessThan(evolutionAt(500).densityFactor);
    expect(middleFilterAt(600)).toBeGreaterThan(middleFilterAt(430));
  });

  it("pedal starts on D, reaches A over minutes, and returns", () => {
    expect(pedalMixAt(0)).toBeCloseTo(0, 6);
    expect(pedalMixAt(240)).toBeCloseTo(1, 6); // A share after 4 min
    expect(pedalMixAt(480)).toBeCloseTo(0, 6);
  });

  it("a knot crossfades the pedal to A for 45 s, then back over 6 s", () => {
    expect(pedalMixAt(203, [200])).toBeGreaterThan(pedalMixAt(200, [200]));
    expect(pedalMixAt(210, [200])).toBeCloseTo(1, 6);
    expect(pedalMixAt(244, [200])).toBeCloseTo(1, 6);
    expect(pedalMixAt(251, [200])).toBeCloseTo(pedalMixAt(251), 6);
  });
});
