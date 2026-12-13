import { describe, expect, it } from "vitest";
import {
  gustDirection,
  gustStrengthAt,
  GUST_CYCLE_MS,
  GUST_SWEEP_MS,
} from "../draw";
import {
  planVines,
  vineGeometry,
  vineGutter,
  vineLinesGrown,
  type VinePlant,
} from "./vines";
import type { WeaveLayout, WeaveLine } from "./weave";

const WORD_BANK = [
  "morning", "light", "through", "the", "window", "slowly", "gathering",
  "rain", "against", "glass", "quietly", "carrying", "sentence", "week",
  "fields", "holding", "yesterday", "writing", "something", "honest",
  "plainly", "first", "settle", "later", "thunderstorm", "drifting",
  "uphill", "beside", "river", "stones", "mossy", "shade", "waiting",
];

function makeLayout(totalWords: number, phone: boolean): WeaveLayout {
  const lh = 29.6;
  const textLeft = phone ? 32 : 260;
  const textRight = phone ? 358 : 892;
  const sheetRight = phone ? 390 : 1152;
  const wordsPerLine = phone ? 9 : 14;
  const lines: WeaveLine[] = [];
  let index = 0;
  let lineIndex = 0;
  while (index < totalWords) {
    const words = [];
    for (let k = 0; k < wordsPerLine && index < totalWords; k += 1) {
      const word = WORD_BANK[index % WORD_BANK.length] as string;
      words.push({ word, index, x0: textLeft + k * 30, x1: textLeft + k * 30 + 24 });
      index += 1;
    }
    lines.push({
      index: lineIndex,
      top: 40 + lineIndex * lh,
      words,
      blank: false,
      paragraphLast: false,
    });
    lineIndex += 1;
  }
  lines.forEach((line, i) => {
    const next = lines[i + 1];
    line.paragraphLast = next === undefined;
  });
  return {
    lines,
    textLeft,
    textRight,
    lh,
    unit: 1,
    sheetLeft: 0,
    sheetRight,
  };
}

describe("long vines (garden-v2)", () => {
  it("plans deterministic vines spaced through a long session, both margins", () => {
    const layout = makeLayout(1500, true);
    const vines = planVines(layout);
    expect(vines.length).toBeGreaterThanOrEqual(4);
    expect(new Set(vines.map((v) => v.side)).size).toBe(2);
    for (let i = 1; i < vines.length; i += 1) {
      const prev = vines[i - 1] as VinePlant;
      const curr = vines[i] as VinePlant;
      expect(curr.index - prev.index).toBeGreaterThanOrEqual(85);
    }
    for (const vine of vines) {
      expect(vine.anchorLine).toBeGreaterThanOrEqual(5);
      expect(vine.maxLines).toBeGreaterThanOrEqual(7);
      expect(vine.maxLines).toBeLessThanOrEqual(25);
    }
    // deterministic: same layout, same vines
    expect(planVines(layout).map((v) => v.id)).toEqual(vines.map((v) => v.id));
  });

  it("extends gradually as writing continues, up to its full climb", () => {
    const layout = makeLayout(1500, false);
    const vines = planVines(layout);
    const vine = vines[0] as VinePlant;
    expect(vineLinesGrown(vine, vine.index + 1)).toBeCloseTo(1.2, 5);
    const mid = vineLinesGrown(vine, vine.index + 1 + 26 * 5);
    expect(mid).toBeGreaterThan(6);
    expect(vineLinesGrown(vine, 100000)).toBe(vine.maxLines);
    let prev = 0;
    for (let words = vine.index; words < 1500; words += 37) {
      const grown = vineLinesGrown(vine, words);
      expect(grown).toBeGreaterThanOrEqual(prev);
      prev = grown;
    }
  });

  it("keeps every painted point inside its gutter, with leaves and blooms along the runner", () => {
    const layout = makeLayout(1500, true);
    const vines = planVines(layout);
    let sawBloom = false;
    let sawBranch = false;
    let sawCurl = false;
    for (const vine of vines) {
      const grown = vineLinesGrown(vine, 1500);
      if (grown < 4) continue;
      const geom = vineGeometry(vine, layout, grown);
      const { lo, hi } = vineGutter(layout, vine.side);
      const absXs: number[] = [];
      for (const p of geom.points) absXs.push(vine.rootX + p[0]);
      for (const l of geom.leaves) absXs.push(vine.rootX + l.tx);
      for (const b of geom.blooms) absXs.push(vine.rootX + b.x);
      for (const branch of geom.branches) {
        for (const p of branch) absXs.push(vine.rootX + p[0]);
      }
      for (const x of absXs) {
        expect(x).toBeGreaterThanOrEqual(lo - 0.01);
        expect(x).toBeLessThanOrEqual(hi + 0.01);
      }
      // the tip reaches about grownLines above the root
      expect(-geom.bounds.topDy).toBeGreaterThanOrEqual(grown * layout.lh - 12);
      expect(geom.leaves.length).toBeGreaterThanOrEqual(2);
      if (geom.blooms.length > 0) sawBloom = true;
      if (geom.branches.length > 0) sawBranch = true;
      if (geom.curls.length > 0) sawCurl = true;
      // longer climb, more leaves
      const short = vineGeometry(vine, layout, Math.min(3, grown));
      const long = vineGeometry(vine, layout, grown);
      expect(long.leaves.length).toBeGreaterThan(short.leaves.length);
    }
    expect(sawBloom).toBe(true);
    expect(sawBranch).toBe(true);
    expect(sawCurl).toBe(true);
  });

  it("roots every vine on its own gutter sprig, never a margin plant", () => {
    // garden-tall stable roots: a vine's foot is pure from its own
    // seed, so planting a margin plant nearby can never re-root it.
    const layout = makeLayout(600, false);
    const vines = planVines(layout);
    expect(vines.length).toBeGreaterThan(0);
    for (const vine of vines) {
      expect(vine.fromMarginPlant).toBe(false);
      const { lo, hi } = vineGutter(layout, vine.side);
      expect(vine.rootX).toBeGreaterThanOrEqual(lo);
      expect(vine.rootX).toBeLessThanOrEqual(hi);
    }
    // and the plan is identical on a re-measure of the same layout
    expect(planVines(layout)).toEqual(vines);
  });
});

describe("wind gusts (garden-v2)", () => {
  it("sweeps a front across the sheet in sequence, then rests", () => {
    const w = 390;
    const h = 800;
    // first cycle is horizontal, mid-sweep: front near the middle
    const t0 = Math.floor(1_000_000 / GUST_CYCLE_MS) * GUST_CYCLE_MS;
    const mid = t0 + GUST_SWEEP_MS / 2;
    const atFront = gustStrengthAt(w / 2 + 15, 100, w, h, mid);
    const atEdge = gustStrengthAt(5, 100, w, h, mid);
    expect(atFront).toBeGreaterThan(0.8);
    expect(atFront).toBeGreaterThan(atEdge + 0.4);
    // between sweeps the gust field is calm
    expect(gustStrengthAt(w / 2, 100, w, h, t0 + GUST_SWEEP_MS + 500)).toBe(0);
    // export / still frames never gust
    expect(gustStrengthAt(w / 2, 100, w, h, Number.MAX_SAFE_INTEGER)).toBe(0);
    // early sweep: the front has not reached the right edge yet
    const early = t0 + GUST_SWEEP_MS * 0.15;
    expect(gustStrengthAt(w - 2, 100, w, h, early)).toBeLessThan(0.2);
    expect(gustDirection(mid)).toBe(1);
  });
});
