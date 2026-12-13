import { describe, expect, it } from "vitest";
import {
  cappedInkAlpha,
  glyphRowWeight,
  heightFadeFor,
  ROW_CAP_LIGHT,
  type GardenGeom,
} from "./draw";

describe("tall plant ink fade (garden-tall)", () => {
  it("keeps full ink at the soil and thins toward the tip", () => {
    expect(heightFadeFor(0, 0.95)).toBe(1);
    expect(heightFadeFor(0.1, 0.95)).toBe(1);
    const mid = heightFadeFor(0.5, 0.95);
    const tip = heightFadeFor(1, 0.95);
    expect(mid).toBeLessThan(1);
    expect(mid).toBeGreaterThan(tip);
    // at full strength the tip keeps about a third of its ink, never
    // reaching text weight anywhere on the plant
    expect(tip).toBeGreaterThan(0.3);
    expect(tip).toBeLessThan(0.4);
  });

  it("is monotonic and clamps outside the plant", () => {
    let prev = Number.POSITIVE_INFINITY;
    for (let i = 0; i <= 20; i += 1) {
      const value = heightFadeFor(i / 20, 0.8);
      expect(value).toBeLessThanOrEqual(prev);
      prev = value;
    }
    expect(heightFadeFor(-1, 0.8)).toBe(1);
    expect(heightFadeFor(2, 0.8)).toBe(heightFadeFor(1, 0.8));
  });

  it("is a no-op without strength (exports and specimens)", () => {
    expect(heightFadeFor(0.9, 0)).toBe(1);
    expect(heightFadeFor(0.9, -1)).toBe(1);
  });
});

describe("glyph-row ink cap (garden-gl legibility)", () => {
  const geom: GardenGeom = {
    w: 390,
    h: 900,
    textLeft: 48,
    textRight: 342,
    textTop: 100,
    textBottom: 100 + 29.6 * 10,
    lh: 29.6,
    unit: 1,
    rowCap: ROW_CAP_LIGHT,
  };

  it("is deep inside glyph rows and zero in the leading, margins and foot", () => {
    // mid-glyph row (phase ~0.5), inside the column
    expect(glyphRowWeight(195, 100 + 29.6 * 3 + 15, geom)).toBeGreaterThan(0.95);
    // leading gap between lines (phase ~0.97)
    expect(glyphRowWeight(195, 100 + 29.6 * 3 + 28.7, geom)).toBeLessThan(0.05);
    // left and right margins keep full strength
    expect(glyphRowWeight(20, 100 + 29.6 * 3 + 15, geom)).toBe(0);
    expect(glyphRowWeight(370, 100 + 29.6 * 3 + 15, geom)).toBe(0);
    // below the text block (foot band) keeps full strength
    expect(glyphRowWeight(195, 100 + 29.6 * 10 + 40, geom)).toBe(0);
    // above the first line keeps full strength
    expect(glyphRowWeight(195, 40, geom)).toBe(0);
  });

  it("caps alpha at the row cap, leaves pale ink and uncapped geoms alone", () => {
    const y = 100 + 29.6 * 2 + 15;
    expect(cappedInkAlpha(0.9, 195, y, geom)).toBeCloseTo(ROW_CAP_LIGHT, 5);
    expect(cappedInkAlpha(0.1, 195, y, geom)).toBe(0.1);
    // in the leading gap the same stem keeps its ink
    expect(cappedInkAlpha(0.9, 195, 100 + 29.6 * 2 + 28.8, geom)).toBeGreaterThan(0.8);
    // no cap configured: pad ink untouched anywhere
    const uncapped: GardenGeom = { ...geom, rowCap: undefined };
    expect(cappedInkAlpha(0.9, 195, y, uncapped)).toBe(0.9);
    expect(glyphRowWeight(195, y, uncapped)).toBe(0);
  });
});
