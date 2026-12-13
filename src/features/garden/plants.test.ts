import { describe, expect, it } from "vitest";
import { growthOf, openingOf, plantBase, type GardenGeom } from "./draw";
import {
  GARDEN_MAX_PLANTS,
  firstLineAt,
  mulberry32,
  plantForNewline,
  plantForPunct,
  plantForWord,
  plantsForPaste,
  sanitizePlants,
  seedFromString,
  starterPlants,
  type Plant,
} from "./plants";

function makePlant(overrides: Partial<Plant>): Plant {
  return {
    id: "p1",
    kind: "grass",
    side: "left",
    line: 2,
    frac: 0.5,
    fracX: 0.3,
    tier: 1,
    seed: 42,
    accent: false,
    bornAt: 1000,
    openedAt: null,
    ...overrides,
  };
}

describe("word garden planting rules", () => {
  it("is deterministic for a seed", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it("plants seed heads from long words and rests on short ones", () => {
    const spec = plantForWord(9, mulberry32(7));
    expect(spec?.kind).toBe("seedhead");
    expect(plantForWord(1, mulberry32(7))).toBeNull();
    expect(plantForWord(2, mulberry32(7))).toBeNull();
    const mid = plantForWord(6, mulberry32(7));
    expect(mid?.kind).toBe("grass");
  });

  it("blooms buds from full stops", () => {
    expect(plantForPunct(".", mulberry32(3))?.kind).toBe("bud");
    expect(plantForPunct("?", mulberry32(3))?.kind).toBe("bud");
    expect(plantForPunct("x", mulberry32(3))).toBeNull();
  });

  it("plants a stem on a line break and something taller on a paragraph", () => {
    const line = plantForNewline(false, mulberry32(11));
    expect(line.kind).toBe("grass");
    const para = plantForNewline(true, mulberry32(11));
    expect(["seedhead", "grass", "stone"]).toContain(para.kind);
  });

  it("grows a paste into a cluster", () => {
    expect(plantsForPaste(30, mulberry32(5)).length).toBe(2);
    expect(plantsForPaste(400, mulberry32(5)).length).toBeGreaterThanOrEqual(4);
  });

  it("starts a fresh sheet with quiet starters", () => {
    const starters = starterPlants(1000);
    expect(starters.length).toBe(3);
    expect(starters.every((plant) => plant.id.startsWith("starter-"))).toBe(true);
    // two starters rest in the ground band so a fresh phone sheet is alive at once
    expect(starters.filter((plant) => plant.side === "ground")).toHaveLength(2);
    expect(sanitizePlants(starters.map((plant) => ({ ...plant, bornAt: 0 })))).toHaveLength(3);
  });

  it("drops malformed stored plants and keeps the garden bounded", () => {
    const clean = sanitizePlants([
      null,
      { id: "ok", kind: "grass", side: "left", line: 2, frac: 0.5, fracX: 0.3, tier: 1, seed: 9, accent: false, openedAt: null },
      { id: "bad-kind", kind: "tree", side: "left" },
      { kind: "bud", side: "right" },
    ]);
    expect(clean).toHaveLength(1);
    expect(clean[0]?.id).toBe("ok");
    const huge = sanitizePlants(
      Array.from({ length: 300 }, (_, i) => ({
        id: `p${i}`,
        kind: "grass",
        side: "left",
        line: i,
        frac: 0,
        fracX: 0.2,
        tier: 1,
        seed: i,
        accent: false,
        openedAt: null,
      })),
    );
    expect(huge.length).toBeLessThanOrEqual(GARDEN_MAX_PLANTS);
  });

  it("rewards ordinary early words: three- and four-letter words often sprout", () => {
    const sprouts = (length: number) =>
      Array.from({ length: 100 }, (_, seed) => plantForWord(length, mulberry32(seed))).filter(
        (spec) => spec?.kind === "sprout",
      ).length;
    expect(sprouts(3)).toBeGreaterThan(30);
    expect(sprouts(4)).toBeGreaterThan(45);
    expect(plantForWord(2, mulberry32(7))).toBeNull();
  });

  it("walks the first lines and wraps around", () => {
    expect(firstLineAt(0)).toContain("the light came back");
    expect(firstLineAt(4)).toBe(firstLineAt(0));
    expect(firstLineAt(-1)).toBe(firstLineAt(3));
  });
});

describe("word garden growth", () => {
  it("grows deterministically from the planting instant", () => {
    const plant = makePlant({ bornAt: 1000 });
    expect(growthOf(plant, 1000)).toBe(0);
    expect(growthOf(plant, 1000 + 1150)).toBe(1);
    const mid = growthOf(plant, 1000 + 575);
    expect(mid).toBeGreaterThan(0.5);
    expect(mid).toBeLessThan(1);
    // restored plants (bornAt 0) are already grown, at any instant
    expect(growthOf(makePlant({ bornAt: 0 }), 5)).toBe(1);
    expect(growthOf(makePlant({ bornAt: 0 }), 999999)).toBe(1);
  });

  it("opens buds only after their instant, or at once when forced", () => {
    const bud = makePlant({ kind: "bud", openedAt: 5000 });
    expect(openingOf(bud, 5000, false)).toBe(0);
    expect(openingOf(bud, 5000 + 1700, false)).toBe(1);
    expect(openingOf(bud, 5000, true)).toBe(1);
    expect(openingOf(makePlant({ kind: "bud", openedAt: null }), 999999, false)).toBe(0);
    expect(openingOf(makePlant({ kind: "bud", openedAt: 0 }), 5, false)).toBe(1);
  });

  it("keeps margin plants out of the text and layers foot plants in rows", () => {
    const geom: GardenGeom = { w: 1000, h: 600, textLeft: 300, textRight: 700, textTop: 40, lh: 30, unit: 1 };
    for (const fracX of [0, 0.5, 1]) {
      expect(plantBase(makePlant({ side: "left", fracX }), geom).x).toBeLessThanOrEqual(300 - 7);
      expect(plantBase(makePlant({ side: "right", fracX }), geom).x).toBeGreaterThanOrEqual(700 + 7);
    }
    // a phone gutter (24px) still holds small plants alongside their line
    const narrowGeom: GardenGeom = { ...geom, textLeft: 24, textRight: 342, w: 366 };
    const alongside = plantBase(makePlant({ side: "left", line: 2, frac: 0.5, fracX: 0.3 }), narrowGeom);
    expect(alongside.x).toBeLessThan(24);
    expect(alongside.y).toBe(40 + (2 + 0.5) * 30 + 30 * 0.58);
    const rightAlongside = plantBase(makePlant({ side: "right", line: 2, frac: 0.5, fracX: 0.3 }), narrowGeom);
    expect(rightAlongside.x).toBeGreaterThan(342);
    expect(rightAlongside.y).toBe(alongside.y);
    // only a sliver gutter sends a margin plant to the foot
    const sliverGeom: GardenGeom = { ...geom, textLeft: 10, textRight: 390, w: 400 };
    const fellBack = plantBase(makePlant({ side: "left", line: 0, frac: 0 }), sliverGeom);
    expect(fellBack.y).toBeGreaterThan(500);
    const row0 = plantBase(makePlant({ side: "bottom", seed: seedFromString("a") * 3 }), geom);
    const seeds = [0, 1, 2].map((row) =>
      plantBase(makePlant({ side: "bottom", seed: row, fracX: 0.5 }), geom),
    );
    expect(new Set(seeds.map((base) => base.y)).size).toBe(3);
    expect(row0.y).toBeLessThanOrEqual(600 - 30);
  });

  it("settles ground plants in two rows inside the phone band", () => {
    const bandGeom: GardenGeom = {
      w: 366,
      h: 80,
      textLeft: 366,
      textRight: 366,
      textTop: 0,
      lh: 29.6,
      unit: 1,
      ground: true,
    };
    const bases = [0, 1, 2, 3].map((seed) =>
      plantBase(makePlant({ side: "ground", seed, fracX: 0.5 }), bandGeom),
    );
    for (const base of bases) {
      expect(base.y).toBeLessThanOrEqual(80 - 6);
      expect(base.y).toBeGreaterThanOrEqual(80 - 6 - 22);
    }
    expect(new Set(bases.map((base) => base.y)).size).toBe(2);
    // off the band (wide sheet, postcard) ground plants keep to the foot
    const wideGeom: GardenGeom = { ...bandGeom, h: 600, ground: false };
    expect(plantBase(makePlant({ side: "ground", seed: 0, fracX: 0.5 }), wideGeom).y).toBe(600 - 30);
  });
});
