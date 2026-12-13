import { describe, expect, it } from "vitest";
import {
  TENDRIL_BAND_BOT,
  TENDRIL_BAND_TOP,
  WEAVE_TENDRILS_ENABLED,
  planWeave,
  tendrilGeometry,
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
  options: { doubleSpace?: boolean; shortLast?: boolean; bases?: boolean } = {},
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
  // a margin plant beside every line on both sides, unless the test
  // wants a bare margin (sprig-footed tendrils)
  const marginBases =
    options.bases === false
      ? []
      : lines.flatMap((line) => [
          { x: LEFT - 10, y: line.top + LH * 0.9, side: "left" as const },
          { x: RIGHT + 10, y: line.top + LH * 0.9, side: "right" as const },
        ]);
  return {
    lines,
    textLeft: LEFT,
    textRight: RIGHT,
    lh: LH,
    unit: 1,
    sheetLeft: 0,
    sheetRight: 640,
    marginBases,
  };
}

/**
 * Glyph boxes: every word's x-range over its line's glyph height
 * (baseline 0.72 lh; accents reach up to ~0.18 lh, descenders down
 * to ~0.88 lh at this leading).
 */
function glyphRects(layout: WeaveLayout): Array<{ x0: number; x1: number; y0: number; y1: number }> {
  const rects: Array<{ x0: number; x1: number; y0: number; y1: number }> = [];
  for (const line of layout.lines) {
    for (const w of line.words) {
      rects.push({ x0: w.x0 - 1, x1: w.x1 + 1, y0: line.top + LH * 0.18, y1: line.top + LH * 0.88 });
    }
  }
  return rects;
}

function insideGlyph(
  rects: Array<{ x0: number; x1: number; y0: number; y1: number }>,
  x: number,
  y: number,
): boolean {
  return rects.some((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1);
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

  it("plans tendrils on the live sheet (the redesign is enabled)", () => {
    expect(WEAVE_TENDRILS_ENABLED).toBe(true);
    expect(byLayer(planWeave(syntheticLayout(12, 7)), "tendril").length).toBeGreaterThanOrEqual(3);
    expect(byLayer(planWeave(syntheticLayout(12, 7), { tendrils: false }), "tendril")).toHaveLength(0);
  });

  it("plants tendrils about one per 70 words, footed in the margin, climbing into the leading", () => {
    const layout = syntheticLayout(12, 7);
    const rects = glyphRects(layout);
    const tendrils = byLayer(planWeave(layout), "tendril");
    expect(tendrils.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < tendrils.length; i += 1) {
      const prev = tendrils[i - 1] as Extract<WeavePlant, { layer: "tendril" }>;
      const cur = tendrils[i] as Extract<WeavePlant, { layer: "tendril" }>;
      expect(cur.index - prev.index).toBeGreaterThanOrEqual(62);
    }
    for (const plant of tendrils) {
      const line = layout.lines[plant.anchorLine] as WeaveLine;
      // footed on a real margin plant: in the gutter on its own side,
      // beside the anchor line or the one below, so the stem climbs up
      expect(plant.fromMarginPlant).toBe(true);
      if (plant.side === "left") {
        expect(plant.originX).toBeLessThan(LEFT - 3);
      } else {
        expect(plant.originX).toBeGreaterThan(RIGHT + 3);
      }
      expect(plant.originY).toBeGreaterThanOrEqual(line.top + LH * 0.4);
      expect(plant.inward).toBeLessThanOrEqual(56);
      expect(plant.inward).toBeLessThanOrEqual((RIGHT - LEFT) * 0.34);
      const geom = tendrilGeometry(plant, layout);
      expect(geom.pts[0]).toEqual([plant.originX, plant.originY]);
      // a real climb, not a baseline-parallel run: the stem rises at
      // least 0.35 lh from its foot
      const minY = Math.min(...geom.pts.map((p) => p[1]));
      expect(plant.originY - minY).toBeGreaterThanOrEqual(LH * 0.35);
      // leafy all the way, gutter leaves plus inward leaves
      expect(geom.leaves.length).toBeGreaterThanOrEqual(3);
      expect(geom.leaves.some((l) => l.zone === "gutter")).toBe(true);
      // nothing painted crosses a glyph box
      for (const [x, y] of geom.pts) {
        expect(insideGlyph(rects, x, y)).toBe(false);
      }
      for (const leaf of geom.leaves) {
        expect(insideGlyph(rects, leaf.x, leaf.y)).toBe(false);
        expect(insideGlyph(rects, leaf.tx, leaf.ty)).toBe(false);
      }
      if (plant.variant === "arch") {
        // inside the column the arch stays in the measured leading band
        for (const [x, y] of geom.pts) {
          if (x >= LEFT && x <= RIGHT) {
            expect(y).toBeGreaterThanOrEqual(line.top + TENDRIL_BAND_TOP * LH - 0.01);
            expect(y).toBeLessThanOrEqual(line.top + TENDRIL_BAND_BOT * LH + 0.01);
          }
        }
        expect(plant.tipY).toBeGreaterThanOrEqual(line.top + TENDRIL_BAND_TOP * LH);
        expect(plant.tipY).toBeLessThanOrEqual(line.top + TENDRIL_BAND_BOT * LH);
      }
      if (plant.variant === "arch") {
        // no baseline-parallel run inside the column longer than
        // ~12px: near-level segments (|dy| < 0.12|dx|) may not chain
        // for more than 14px (sample slack over the ~12px brief)
        let run = 0;
        let maxRun = 0;
        for (let i = 1; i < geom.pts.length; i += 1) {
          const [x, y] = geom.pts[i] as [number, number];
          const [qx, qy] = geom.pts[i - 1] as [number, number];
          if (x < LEFT || x > RIGHT || qx < LEFT || qx > RIGHT) {
            run = 0;
            continue;
          }
          const dx = Math.abs(x - qx);
          if (Math.abs(y - qy) < 0.12 * dx) {
            run += Math.hypot(x - qx, y - qy);
            maxRun = Math.max(maxRun, run);
          } else {
            run = 0;
          }
        }
        expect(maxRun).toBeLessThanOrEqual(14);
      }
      // the tip ends in an ornament, never a bare runner end
      if (plant.tipKind === "curl") expect(geom.curlPts).not.toBeNull();
      if (plant.tipKind === "bud") expect(geom.budCentre).not.toBeNull();
      if (plant.tipKind === "flower") expect(geom.flowerPetals).not.toBeNull();
    }
  });

  it("feet tendrils on a gutter sprig when the margin has no plant", () => {
    const layout = syntheticLayout(12, 7, { bases: false });
    const tendrils = byLayer(planWeave(layout), "tendril");
    expect(tendrils.length).toBeGreaterThanOrEqual(3);
    for (const plant of tendrils) {
      expect(plant.fromMarginPlant).toBe(false);
      if (plant.side === "left") {
        expect(plant.originX).toBeGreaterThanOrEqual(6);
        expect(plant.originX).toBeLessThanOrEqual(LEFT - 4);
      } else {
        expect(plant.originX).toBeGreaterThanOrEqual(RIGHT + 4);
      }
      const geom = tendrilGeometry(plant, layout);
      // the sprig fans from the foot itself
      const sprig = geom.leaves.filter((l) => l.at <= 0.05 && l.x === plant.originX);
      expect(sprig.length).toBe(3);
    }
  });

  it("line-end tendrils climb into the trailing gap without crossing the last word", () => {
    const layout = syntheticLayout(6, 7, { shortLast: true });
    const rects = glyphRects(layout);
    const line = layout.lines.find((l) => l.paragraphLast && l.words.length > 0) as WeaveLine;
    const last = line.words[line.words.length - 1] as WeaveWord;
    const plant: Extract<WeavePlant, { layer: "tendril" }> = {
      layer: "tendril",
      word: last.word,
      index: last.index,
      anchorLine: line.index,
      side: "right",
      variant: "line-end",
      originX: RIGHT + 10,
      originY: line.top + LH * 0.9,
      fromMarginPlant: true,
      tipX: last.x1 + 120,
      tipY: line.top + LH * 0.48,
      inward: RIGHT - (last.x1 + 120),
      gapLeftX: last.x1,
      tipKind: "flower",
      seed: 42,
    };
    const geom = tendrilGeometry(plant, layout);
    for (const [x, y] of geom.pts) {
      expect(x).toBeGreaterThanOrEqual(last.x1 + 1.5);
      expect(insideGlyph(rects, x, y)).toBe(false);
    }
    expect(geom.leaves.some((l) => l.zone === "gap")).toBe(true);
    for (const leaf of geom.leaves) {
      expect(insideGlyph(rects, leaf.tx, leaf.ty)).toBe(false);
    }
    for (const petal of geom.flowerPetals ?? []) {
      expect(petal.tx).toBeGreaterThanOrEqual(last.x1 + 1.5);
      expect(insideGlyph(rects, petal.tx, petal.ty)).toBe(false);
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
    variant: "arch",
    originX: LEFT - 10,
    originY: 10 * LH + LH * 0.9,
    fromMarginPlant: true,
    tipX: LEFT + 40,
    tipY: 10 * LH + LH * 0.05,
    inward: 40,
    gapLeftX: LEFT,
    tipKind: "bud",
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

  it("caps a below-caret tendril reveal at the clear zone's foot", () => {
    const below: WeavePlant = {
      layer: "tendril",
      word: "word0",
      index: 0,
      anchorLine: 8,
      side: "left",
      variant: "arch",
      originX: LEFT - 10,
      originY: 8 * LH + LH * 0.9,
      fromMarginPlant: true,
      tipX: LEFT + 40,
      tipY: 8 * LH + LH * 0.05,
      inward: 40,
      gapLeftX: LEFT,
      tipKind: "curl",
      seed: 7,
    };
    // caret on line 7: the zone foot is the top of line 8 (8*Lh);
    // the revealed stem may reach the foot but not cross into the zone
    const capped = weaveGrowth(below, layout, 7);
    expect(capped).toBeGreaterThan(0);
    expect(capped).toBeLessThan(1);
    expect(weaveGrowth(below, layout, 7, true)).toBe(capped);
    const geom = tendrilGeometry(below, layout);
    let acc = 0;
    let lastY = Number.POSITIVE_INFINITY;
    for (let i = 1; i < geom.pts.length; i += 1) {
      const [x, y] = geom.pts[i] as [number, number];
      const [qx, qy] = geom.pts[i - 1] as [number, number];
      acc += Math.hypot(x - qx, y - qy);
      if (acc > capped * geom.total) break;
      lastY = y;
    }
    expect(lastY).toBeGreaterThanOrEqual(8 * LH - 1);
    // caret far above: fully grown
    expect(weaveGrowth(below, layout, 2)).toBe(1);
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
