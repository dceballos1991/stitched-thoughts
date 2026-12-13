import { describe, expect, it } from "vitest";
import {
  borderForSentence,
  growBorderPlant,
  speciesForWord,
  wordFeatures,
  type BorderSpecies,
} from "./p8-border";

describe("p8 border word features", () => {
  it("strips punctuation and counts vowels, clusters, ascenders", () => {
    const f = wordFeatures("Quietly,");
    expect(f.clean).toBe("quietly");
    expect(f.punct).toBe(",");
    expect(f.endingLy).toBe(true);
    const s = wordFeatures("salt");
    expect(s.vowelRatio).toBeCloseTo(0.25, 5);
  });

  it("chooses species from word shape, deterministically", () => {
    expect(speciesForWord("beginning")).toBe("vine");
    expect(speciesForWord("quietly")).toBe("grass");
    expect(speciesForWord("harbour?")).toBe("flower");
    expect(speciesForWord("a")).toBe(speciesForWord("a"));
    const short = speciesForWord("ok");
    expect(["creeper", "grass"]).toContain(short);
  });

  it("spans several species across ordinary words", () => {
    const words = [
      "rain", "thunderstorm", "quietly", "glove", "ferry", "remember", "light",
      "harbour", "everything", "moss", "why", "grandmother", "tide", "kettle",
      "lanterns", "salt", "beginning", "morning", "window", "letter", "garden",
      "pencil", "gulls", "annotated",
    ];
    const seen = new Set<BorderSpecies>(words.map((w) => speciesForWord(w)));
    expect(seen.size).toBeGreaterThanOrEqual(5);
  });
});

describe("p8 border growth", () => {
  it("grows the same word identically every time", () => {
    const a = growBorderPlant("harbour");
    const b = growBorderPlant("harbour");
    expect(a).toEqual(b);
    expect(a.parts.length).toBeGreaterThan(5);
  });

  it("grows different words differently", () => {
    const a = growBorderPlant("harbour");
    const b = growBorderPlant("lanterns");
    expect(JSON.stringify(a.parts)).not.toBe(JSON.stringify(b.parts));
  });

  it("keeps species on repetition and varies detail by occurrence", () => {
    const first = growBorderPlant("light", { occurrence: 0 });
    const second = growBorderPlant("light", { occurrence: 1 });
    expect(second.species).toBe(first.species);
    expect(JSON.stringify(second.parts)).not.toBe(JSON.stringify(first.parts));
  });

  it("orders parts stem-first, fruit and flowers last", () => {
    for (const word of ["grandmother", "harbour?", "beginning", "moss"]) {
      const plant = growBorderPlant(word);
      const orders = plant.parts.map((p) => p.order);
      expect(orders).toEqual([...orders].sort((x, y) => x - y));
      const stems = plant.parts.filter((p) => p.type === "stem");
      expect(stems.length).toBeGreaterThan(0);
      expect(Math.min(...orders)).toBeLessThanOrEqual(0.1);
    }
  });

  it("keeps every coordinate finite and heights in a sane band", () => {
    for (const word of ["a", "x", "?", "thunderstorm", "i", "everything"]) {
      const plant = growBorderPlant(word);
      expect(plant.height).toBeGreaterThan(0.15);
      expect(plant.height).toBeLessThanOrEqual(1.5);
      expect(plant.width).toBeGreaterThan(0.2);
      expect(plant.width).toBeLessThanOrEqual(2.2);
      for (const part of plant.parts) {
        for (const v of Object.values(part)) {
          if (typeof v === "number") expect(Number.isFinite(v)).toBe(true);
        }
      }
    }
  });

  it("caps segment counts so 300 plants stay cheap", () => {
    for (const word of ["thunderstorm", "everything", "grandmother", "lanterns"]) {
      expect(growBorderPlant(word).parts.length).toBeLessThanOrEqual(90);
    }
  });
});

describe("final border additions: herb, umbel, seed head", () => {
  it("grows the L-system herb for ordinary words, deterministically", () => {
    expect(speciesForWord("light")).toBe("herb");
    const herb = growBorderPlant("light");
    expect(herb.species).toBe("herb");
    expect(herb.parts.some((p) => p.type === "stem")).toBe(true);
    expect(herb.parts.some((p) => p.type === "leaf")).toBe(true);
    expect(growBorderPlant("light")).toEqual(herb);
    const sibling = growBorderPlant("light", { occurrence: 1 });
    expect(sibling.species).toBe("herb");
    expect(JSON.stringify(sibling.parts)).not.toBe(JSON.stringify(herb.parts));
  });

  it("carries umbels on long nouns and rare flower nouns", () => {
    expect(speciesForWord("everything")).toBe("umbel");
    expect(speciesForWord("window")).toBe("umbel");
    for (const word of ["everything", "window"]) {
      const plant = growBorderPlant(word);
      expect(plant.species).toBe("umbel");
      expect(plant.parts.filter((p) => p.type === "dot").length).toBeGreaterThan(10);
      expect(plant.parts.length).toBeLessThanOrEqual(90);
      expect(plant.height).toBeGreaterThan(0.7);
    }
  });

  it("keeps the phyllotaxis seed head a rare special for the longest words", () => {
    expect(speciesForWord("thunderstorm")).toBe("seedhead");
    expect(speciesForWord("grandmother")).toBe("seedhead");
    const disc = growBorderPlant("thunderstorm");
    const dots = disc.parts.filter((p) => p.type === "dot");
    expect(dots.length).toBeGreaterThanOrEqual(40);
    expect(dots.length).toBeLessThanOrEqual(50);
    expect(disc.parts.length).toBeLessThanOrEqual(90);
    expect(growBorderPlant("thunderstorm")).toEqual(disc);
  });
});

describe("creeper leaves and tiny flowers", () => {
  it("grows round leaves along wavy runners with tiny five-petal flowers", () => {
    const creeper = growBorderPlant("ok", { forceSpecies: "creeper" });
    expect(creeper.species).toBe("creeper");
    const leaves = creeper.parts.filter((p) => p.type === "leaf");
    expect(leaves.length).toBeGreaterThanOrEqual(8);
    // round leaves: width is most of the leaf length, not a sliver
    for (const leaf of leaves) {
      if (leaf.type !== "leaf") continue;
      const len = Math.hypot(leaf.tip[0] - leaf.base[0], leaf.tip[1] - leaf.base[1]);
      expect(leaf.width).toBeGreaterThanOrEqual(len * 0.45);
    }
    expect(creeper.parts.some((p) => p.type === "petal")).toBe(true);
    expect(creeper.height).toBeGreaterThanOrEqual(0.3);
    // runners wave smoothly: no node jumps sideways against the run
    for (const part of creeper.parts) {
      if (part.type !== "stem" || part.points.length < 4) continue;
      for (let i = 2; i < part.points.length; i += 1) {
        const a = part.points[i - 1] as [number, number];
        const b = part.points[i] as [number, number];
        expect(Math.abs(b[1] - a[1])).toBeLessThan(0.09);
      }
    }
  });
});

describe("p8 sentence border", () => {
  it("keeps word order, layers tall back and low front, tightens same-species runs", () => {
    const slots = borderForSentence("the ferry light stayed on long after the gulls came in.");
    expect(slots.map((s) => s.token)).toEqual(
      "the ferry light stayed on long after the gulls came in.".split(" "),
    );
    for (const slot of slots) {
      if (slot.plant.layer === "back") expect(slot.depth).toBe(-1);
      if (slot.plant.layer === "front") expect(slot.depth).toBe(1);
    }
    const xs = slots.map((s) => s.x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    // the repeated "the" keeps its species
    const thes = slots.filter((s) => s.token === "the");
    expect(thes).toHaveLength(2);
    expect(thes[1]?.plant.species).toBe(thes[0]?.plant.species);
    expect(thes[1]?.occurrence).toBe(1);
  });

  it("lays a long sentence out without overlap of centres", () => {
    const slots = borderForSentence("grandmother annotated her tide tables in pencil.");
    expect(slots.length).toBe(7);
    for (let i = 1; i < slots.length; i += 1) {
      expect(slots[i]?.x).toBeGreaterThan(slots[i - 1]?.x ?? 0);
    }
  });
});
