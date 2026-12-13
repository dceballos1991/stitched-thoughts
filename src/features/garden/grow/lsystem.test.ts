import { describe, expect, it } from "vitest";
import { growWord, normalizeSeedWord, productionForWord } from "./lsystem";

const SPECIMEN_WORDS = [
  "rain", "ok", "thunderstorm", "a", "quietly", "glove", "ferry", "remember",
  "light", "x", "harbour", "everything", "moss", "why", "grandmother", "tide",
  "so", "unfinished", "kettle", "i", "lanterns", "salt", "beginning", "?",
];

describe("lsystem word plants", () => {
  it("is deterministic: same word, same geometry", () => {
    const a = growWord("lanterns");
    const b = growWord("lanterns");
    expect(a).toEqual(b);
    expect(growWord("Lanterns ")).toEqual(a);
    expect(normalizeSeedWord("  Rain ")).toBe("rain");
  });

  it("different words grow visibly different plants", () => {
    const rain = growWord("rain");
    const light = growWord("light");
    const moss = growWord("moss");
    const sig = (p: ReturnType<typeof growWord>) =>
      p.segments.map((s) => `${s.x2.toFixed(3)},${s.y2.toFixed(3)}`).join(";");
    expect(sig(rain)).not.toBe(sig(light));
    expect(sig(rain)).not.toBe(sig(moss));
    expect(rain.production).not.toBe(light.production);
  });

  it("writes a production per letter class: hard long steps, soft curves, vowel branches", () => {
    // hard consonants take the long G step
    expect(productionForWord("kettle")).toContain("G");
    // vowels open bracketed branch shoots
    expect(productionForWord("harbour")).toContain("[");
    expect(productionForWord("harbour")).toContain("]");
    // a doubled letter thickens into a node joint
    expect(productionForWord("moss")).toContain("*");
    expect(productionForWord("beginning")).toContain("*");
    // soft runs curve with paired steps
    expect(productionForWord("lanterns")).toContain("F");
  });

  it("makes charming little things of short words", () => {
    const a = growWord("a");
    expect(a.segments.length).toBeGreaterThan(0);
    expect(a.leaves.length).toBeGreaterThanOrEqual(2);
    expect(a.form).toBe("sprout");

    const i = growWord("i");
    expect(i.form).toBe("single-leaf");
    expect(i.leaves.length).toBeGreaterThanOrEqual(1);
    expect(i.height).toBeLessThan(0.8);

    const ok = growWord("ok");
    expect(ok.pebble).not.toBeNull();
    expect(ok.segments.length).toBeGreaterThan(0);
    expect(ok.leaves.length).toBeGreaterThanOrEqual(1);

    const x = growWord("x");
    expect(x.segments.length).toBeGreaterThanOrEqual(2);
    expect(x.terminal).not.toBeNull();
  });

  it("decides the terminal from the last letter and closing punctuation", () => {
    // vowel-final words open flowers or leaves, never seed heads by family
    for (const w of ["rain", "glove", "ferry"]) {
      const t = growWord(w).terminal;
      expect(t).not.toBeNull();
    }
    expect(growWord("light?").terminal?.nodding).toBe(true);
    expect(growWord("word.").terminal?.kind).toBe("bud");
    expect(growWord("word?").terminal?.kind).toBe("bud");
    expect(growWord("word…").terminal?.kind).toBe("flower");
    expect(growWord("a").terminal?.kind).toBe("leaf");
  });

  it("caps segment counts on very long words", () => {
    const long = growWord("unconstitutionallylongwordindeed");
    expect(long.segments.length).toBeLessThanOrEqual(120);
    expect(long.height).toBeGreaterThan(0.5);
    expect(Number.isFinite(long.width)).toBe(true);
  });

  it("every specimen word grows a bounded, finite plant", () => {
    for (const w of SPECIMEN_WORDS) {
      const p = growWord(w);
      expect(p.segments.length, w).toBeGreaterThan(0);
      expect(p.segments.length, w).toBeLessThanOrEqual(120);
      expect(p.height, w).toBeGreaterThan(0.2);
      expect(p.height, w).toBeLessThanOrEqual(1.2);
      for (const s of p.segments) {
        expect(Number.isFinite(s.x2 + s.y2 + s.cx), w).toBe(true);
      }
      const births = p.segments.map((s) => s.birth);
      expect(Math.min(...births), w).toBeLessThanOrEqual(0.1);
      expect(Math.max(...births), w).toBeLessThanOrEqual(0.65);
      if (p.terminal) expect(p.terminal.birth).toBeGreaterThan(0.7);
    }
  });

  it("a variant seed makes siblings, not strangers", () => {
    const one = growWord("lanterns");
    const two = growWord("lanterns", { variantSeed: 7 });
    expect(two.production).toBe(one.production);
    expect(two.segments.length).toBe(one.segments.length);
    const moved = two.segments.some(
      (s, i) => Math.abs(s.x2 - (one.segments[i]?.x2 ?? 0)) > 0.002,
    );
    expect(moved).toBe(true);
  });
});
