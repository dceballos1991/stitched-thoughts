import { describe, expect, it } from "vitest";
import {
  planWeave,
  weaveGrowth,
  type WeaveLayout,
  type WeaveLine,
  type WeavePlant,
  type WeaveWord,
} from "./weave";

const LH = 29.6;
const LEFT = 100;
const RIGHT = 580;

/**
 * A synthetic measured layout: `paragraphs` paragraphs of `linesPer`
 * lines, 8 words a line, blank line between paragraphs. Word widths
 * leave a normal single-space gap; `options` can widen one gap per
 * line (double space) and shorten paragraph-last lines.
 */
function syntheticLayout(
  paragraphs: number,
  linesPer: number,
  options: { doubleSpace?: boolean; shortLast?: boolean } = {},
): WeaveLayout {
  const lines: WeaveLine[] = [];
  let index = 0;
  let lineNo = 0;
  const pushLine = (words: WeaveWord[], blank: boolean, paragraphLast: boolean) => {
    lines.push({ index: lineNo, top: lineNo * LH, words, blank, paragraphLast });
    lineNo += 1;
  };
  for (let p = 0; p < paragraphs; p += 1) {
    for (let l = 0; l < linesPer; l += 1) {
      const paragraphLast = l === linesPer - 1;
      const wordCount = paragraphLast && options.shortLast ? 3 : 8;
      const words: WeaveWord[] = [];
      let x = LEFT;
      for (let w = 0; w < wordCount; w += 1) {
        const word = `word${index}`;
        const width = 44;
        words.push({ word, index, x0: x, x1: x + width });
        index += 1;
        x += width + (options.doubleSpace && w === 3 ? 13 : 6);
      }
      pushLine(words, false, paragraphLast);
    }
    if (p < paragraphs - 1) pushLine([], true, false);
  }
  return { lines, textLeft: LEFT, textRight: RIGHT, lh: LH, unit: 1 };
}

function byLayer<L extends WeavePlant["layer"]>(
  plants: WeavePlant[],
  layer: L,
): Array<Extract<WeavePlant, { layer: L }>> {
  return plants.filter((p): p is Extract<WeavePlant, { layer: L }> => p.layer === layer);
}

describe("weave planner densities", () => {
  it("stays deterministic", () => {
    const layout = syntheticLayout(10, 7, { shortLast: true, doubleSpace: true });
    expect(planWeave(layout)).toEqual(planWeave(layout));
  });

  it("plants behind forms at most about one per 120 words, well spaced", () => {
    const layout = syntheticLayout(12, 7, { shortLast: true });
    const words = layout.lines.reduce((n, l) => n + l.words.length, 0);
    const behind = byLayer(planWeave(layout), "behind");
    expect(behind.length).toBeGreaterThanOrEqual(2);
    expect(behind.length).toBeLessThanOrEqual(Math.floor(words / 118) + 1);
    for (let i = 1; i < behind.length; i += 1) {
      const prev = behind[i - 1] as Extract<WeavePlant, { layer: "behind" }>;
      const cur = behind[i] as Extract<WeavePlant, { layer: "behind" }>;
      expect(cur.index - prev.index).toBeGreaterThanOrEqual(118);
      // never two within sight of each other: the earlier plant's tip
      // stays below the later plant's base line
      expect(cur.baseY - cur.height).toBeGreaterThan(prev.baseY - prev.height + LH * 5);
    }
    for (const plant of behind) {
      if (plant.layer !== "behind") continue;
      expect(plant.height).toBeLessThanOrEqual(LH * 5.2);
      expect(plant.x).toBeGreaterThanOrEqual(LEFT);
      expect(plant.x).toBeLessThanOrEqual(RIGHT);
    }
  });

  it("plans no tendrils on the live sheet while they are parked", () => {
    expect(byLayer(planWeave(syntheticLayout(12, 7)), "tendril")).toHaveLength(0);
  });

  it("plants tendrils about one per 70 words in the leading band", () => {
    const layout = syntheticLayout(12, 7);
    const tendrils = byLayer(planWeave(layout, { tendrils: true }), "tendril");
    expect(tendrils.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < tendrils.length; i += 1) {
      const prev = tendrils[i - 1] as Extract<WeavePlant, { layer: "tendril" }>;
      const cur = tendrils[i] as Extract<WeavePlant, { layer: "tendril" }>;
      expect(cur.index - prev.index).toBeGreaterThanOrEqual(62);
    }
    for (const plant of tendrils) {
      if (plant.layer !== "tendril") continue;
      const line = layout.lines[plant.anchorLine] as WeaveLine;
      // centre of the safe band: below the descenders above, above
      // the ascenders below
      expect(plant.y).toBeGreaterThanOrEqual(line.top - LH * 0.08);
      expect(plant.y).toBeLessThanOrEqual(line.top + LH * 0.14);
      expect(plant.length).toBeLessThanOrEqual((RIGHT - LEFT) * 0.34);
    }
  });
});

describe("weave sprouts stay inside measured empty space", () => {
  it("grows gap sprouts only in blank lines, short enough for the gap", () => {
    const layout = syntheticLayout(20, 5);
    const gaps = byLayer(planWeave(layout), "sprout").filter(
      (p): p is Extract<WeavePlant, { layer: "sprout" }> => p.kind === "gap",
    );
    expect(gaps.length).toBeGreaterThanOrEqual(3);
    for (const plant of gaps) {
      const line = layout.lines[plant.anchorLine] as WeaveLine;
      expect(line.blank).toBe(true);
      expect(plant.baseY).toBe(line.top + LH * 0.72);
      expect(plant.height).toBeLessThanOrEqual(LH * 0.7);
      expect(plant.x).toBeGreaterThanOrEqual(LEFT);
      expect(plant.x).toBeLessThanOrEqual(RIGHT);
    }
  });

  it("grows line-end sprouts only after the last word, leaning into empty space", () => {
    const layout = syntheticLayout(20, 5, { shortLast: true });
    const ends = byLayer(planWeave(layout), "sprout").filter(
      (p): p is Extract<WeavePlant, { layer: "sprout" }> => p.kind === "line-end",
    );
    expect(ends.length).toBeGreaterThanOrEqual(1);
    for (const plant of ends) {
      const line = layout.lines[plant.anchorLine] as WeaveLine;
      const last = line.words[line.words.length - 1] as WeaveWord;
      expect(line.paragraphLast).toBe(true);
      expect(plant.x).toBeGreaterThan(last.x1);
      expect(plant.maxLeft).toBeLessThanOrEqual(plant.x - last.x1);
      expect(plant.height).toBeLessThanOrEqual(LH * 0.56);
    }
  });

  it("grows double-space sprouts only inside a wide gap, smaller than the gap", () => {
    const layout = syntheticLayout(20, 5, { doubleSpace: true });
    const spaces = byLayer(planWeave(layout), "sprout").filter(
      (p): p is Extract<WeavePlant, { layer: "sprout" }> => p.kind === "double-space",
    );
    expect(spaces.length).toBeGreaterThanOrEqual(1);
    for (const plant of spaces) {
      expect(plant.height).toBeLessThanOrEqual(LH * 0.3);
      expect(plant.maxLeft + plant.maxRight).toBeLessThanOrEqual(13);
      expect(plant.maxLeft).toBeGreaterThanOrEqual(0);
      expect(plant.maxRight).toBeGreaterThanOrEqual(0);
    }
  });

  it("never plants a sprout on a full line or between letters", () => {
    const layout = syntheticLayout(12, 7, { shortLast: true, doubleSpace: true });
    for (const plant of byLayer(planWeave(layout), "sprout")) {
      if (plant.layer !== "sprout") continue;
      const line = layout.lines[plant.anchorLine] as WeaveLine;
      if (plant.kind === "line-end") {
        const last = line.words[line.words.length - 1] as WeaveWord;
        expect(plant.x).toBeGreaterThan(last.x1);
      } else if (plant.kind === "double-space") {
        const owner = line.words.find((w) => w.index === plant.index);
        expect(owner).toBeDefined();
        expect(plant.x).toBeLessThan((owner as WeaveWord).x0);
      }
    }
  });
});

describe("weave growth keeps the caret lines clear", () => {
  const layout = syntheticLayout(6, 7);
  const tendril: WeavePlant = {
    layer: "tendril",
    word: "word0",
    index: 0,
    anchorLine: 10,
    side: "left",
    x0: LEFT,
    y: 10 * LH,
    length: 80,
    bud: false,
    seed: 7,
  };

  it("is zero on the caret line and the two lines above it", () => {
    expect(weaveGrowth(tendril, layout, 10)).toBe(0);
    expect(weaveGrowth(tendril, layout, 11)).toBe(0);
    expect(weaveGrowth(tendril, layout, 12)).toBe(0);
    expect(weaveGrowth(tendril, layout, 12, true)).toBe(0);
  });

  it("ramps in gently, and instantly under reduced motion", () => {
    expect(weaveGrowth(tendril, layout, 13)).toBe(0.25);
    expect(weaveGrowth(tendril, layout, 16)).toBe(1);
    expect(weaveGrowth(tendril, layout, 13, true)).toBe(1);
    expect(weaveGrowth(tendril, layout, null)).toBe(1);
  });

  it("caps a below-caret behind plant at the clear zone's foot", () => {
    const behind: WeavePlant = {
      layer: "behind",
      word: "word0",
      index: 0,
      anchorLine: 20,
      x: 300,
      baseY: 21 * LH + LH * 1.27,
      height: LH * 4,
      lean: 0,
      form: "reeds",
      seed: 7,
    };
    // caret on line 18: the zone foot is line 18's bottom (19*Lh);
    // the plant may only reach up to it
    const capped = weaveGrowth(behind, layout, 18);
    expect(capped).toBeGreaterThan(0);
    expect(capped).toBeLessThan(1);
    expect(behind.layer === "behind" && behind.baseY - behind.height * capped).toBeGreaterThanOrEqual(
      19 * LH - LH,
    );
    // caret far above: fully grown, tip clear of the zone
    expect(weaveGrowth(behind, layout, 5)).toBe(1);
  });
});
