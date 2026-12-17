import { describe, expect, it } from "vitest";
import {
  driftSeedPosition,
  growthOf,
  marginHeadLean,
  openingOf,
  plantBase,
  type DriftSeed,
  type GardenGeom,
} from "./draw";
import { wordFeatures } from "./grow/p8-border";
import {
  cleanWordKey,
  firstLineAt,
  growDurationMs,
  isStarterPlant,
  matureNearestPlant,
  maturationOf,
  mulberry32,
  NARROW_MARGIN_BLOCK,
  narrowClusterSide,
  narrowKind,
  narrowMarginOpen,
  partitionPlantsBySurvival,
  plantForNewline,
  plantForPunct,
  plantForWord,
  plantSurvives,
  plantsForParagraphGap,
  plantsForPaste,
  sanitizePlants,
  seedFromString,
  starterPlants,
  survivingPlantsForStorage,
  witherDroopOf,
  witherDurationMs,
  witherFadeOf,
  witherFinished,
  wordCountsInText,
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

  it("drops malformed stored plants without capping a long session", () => {
    const clean = sanitizePlants([
      null,
      { id: "ok", kind: "grass", side: "left", line: 2, frac: 0.5, fracX: 0.3, tier: 1, seed: 9, accent: false, openedAt: null },
      { id: "bad-kind", kind: "tree", side: "left" },
      { kind: "bud", side: "right" },
    ]);
    expect(clean).toHaveLength(1);
    expect(clean[0]?.id).toBe("ok");
    // species and occurrence round-trip; bogus species are dropped, not kept
    const rich = sanitizePlants([
      { id: "rich", kind: "grass", side: "left", line: 1, frac: 0.5, fracX: 0.4, tier: 1, seed: 5, accent: false, openedAt: null, word: "thunderstorm", species: "seedhead", occurrence: 3 },
      { id: "bogus", kind: "grass", side: "left", line: 1, frac: 0.5, fracX: 0.4, tier: 1, seed: 5, accent: false, openedAt: null, species: "treehouse", occurrence: -2 },
    ]);
    expect(rich[0]?.species).toBe("seedhead");
    expect(rich[0]?.occurrence).toBe(3);
    expect(rich[1]?.species).toBeUndefined();
    expect(rich[1]?.occurrence).toBeUndefined();
    // garden-v2: no 300-plant growth cap — a long session's plants
    // all survive storage (the bound is a corruption guard only).
    const huge = sanitizePlants(
      Array.from({ length: 1200 }, (_, i) => ({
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
    expect(huge).toHaveLength(1200);
  });

  it("grows over 8–20 seconds and matures over the following minute", () => {
    for (let seed = 0; seed < 200; seed += 1) {
      const duration = growDurationMs({ seed: seed * 7919 });
      expect(duration).toBeGreaterThanOrEqual(8000);
      expect(duration).toBeLessThanOrEqual(20000);
    }
    const plant = makePlant({ bornAt: 1000, seed: 42 });
    const duration = growDurationMs(plant);
    expect(maturationOf(plant, 1000)).toBe(0);
    expect(maturationOf(plant, 1000 + duration)).toBe(0);
    expect(maturationOf(plant, 1000 + duration + 30_000)).toBeGreaterThan(0.5);
    expect(maturationOf(plant, 1000 + duration + 60_000)).toBe(1);
    expect(maturationOf(makePlant({ bornAt: 0 }), 5)).toBe(1);
  });

  it("matures the nearest plant when a spot is full, opening finished buds", () => {
    const plants = [
      makePlant({ id: "near", side: "left", line: 5, tier: 1, bornAt: 0 }),
      makePlant({ id: "far", side: "left", line: 40, tier: 1, bornAt: 0 }),
    ];
    const result = matureNearestPlant(plants, 6, "left", 10_000);
    expect(result.changed).toBe(true);
    const near = result.plants.find((plant) => plant.id === "near");
    const far = result.plants.find((plant) => plant.id === "far");
    expect(near?.tier).toBeGreaterThan(1);
    expect(far?.tier).toBe(1);
    // input untouched
    expect(plants[0]?.tier).toBe(1);
    const bud = makePlant({ id: "bud", kind: "bud", side: "right", line: 3, bornAt: 0, openedAt: null });
    const bloomed = matureNearestPlant([bud], 3, "right", 5000);
    expect(bloomed.plants[0]?.openedAt).toBe(5000);
    expect(matureNearestPlant([], 0, "left", 0).changed).toBe(false);
  });

  it("rewards ordinary early words: three- and four-letter words often sprout", () => {
    // garden-tall rates: sparser than garden-v3 (tall plants, fewer roots)
    const sprouts = (length: number) =>
      Array.from({ length: 100 }, (_, seed) => plantForWord(length, mulberry32(seed))).filter(
        (spec) => spec?.kind === "sprout",
      ).length;
    expect(sprouts(3)).toBeGreaterThan(18);
    expect(sprouts(4)).toBeGreaterThan(28);
    expect(plantForWord(2, mulberry32(7))).toBeNull();
    const grassShare =
      Array.from({ length: 200 }, (_, seed) => plantForWord(6, mulberry32(seed))).filter(
        (spec) => spec?.kind === "grass",
      ).length / 200;
    expect(grassShare).toBeGreaterThan(0.45);
    expect(grassShare).toBeLessThan(0.78);
  });

  it("gives phone gutters the full vocabulary, grass a minority, red buds rare", () => {
    const counts = new Map<string, number>();
    let buds = 0;
    let accentBuds = 0;
    let planted = 0;
    for (let seed = 0; seed < 400; seed += 1) {
      const spec = plantForWord(6, mulberry32(seed));
      if (spec === null) continue;
      expect(spec.kind).toBe("grass");
      planted += 1;
      const out = narrowKind(spec, mulberry32(seed * 31 + 7));
      counts.set(out.kind, (counts.get(out.kind) ?? 0) + 1);
      if (out.kind === "bud") {
        buds += 1;
        if (out.accent) {
          accentBuds += 1;
        }
      }
      expect(out.tier).toBeGreaterThanOrEqual(0.6);
      expect(out.tier).toBeLessThanOrEqual(1.6);
    }
    // garden-tall: ordinary words root about three times in five
    expect(planted / 400).toBeGreaterThan(0.45);
    expect(planted / 400).toBeLessThan(0.78);
    const share = (kind: string) => (counts.get(kind) ?? 0) / planted;
    expect(share("grass")).toBeLessThan(0.25);
    expect(share("flower")).toBeGreaterThan(0.08);
    expect(share("bud")).toBeGreaterThan(0.1);
    expect(share("seedhead")).toBeGreaterThan(0.15);
    expect(share("sprout")).toBeGreaterThan(0.2);
    expect(buds).toBeGreaterThan(0);
    expect(accentBuds / buds).toBeLessThan(0.2);
    // kinds the remap does not touch pass through with their accent intact
    const kept = narrowKind({ kind: "seedhead", tier: 1.2, accent: true }, mulberry32(3));
    expect(kept.kind).toBe("seedhead");
    expect(kept.accent).toBe(true);
  });

  it("clusters phone margin lines with breathing gaps between", () => {
    let open = 0;
    for (let line = 0; line < 120; line += 1) {
      if (narrowMarginOpen(line)) {
        open += 1;
      }
    }
    // garden-tall rhythm: one cluster of two or three per ten lines
    expect(open).toBeGreaterThan(18);
    expect(open).toBeLessThan(45);
    // every block keeps most lines closed for the tall canopies
    for (let block = 0; block < 12; block += 1) {
      let inBlock = 0;
      for (let offset = 0; offset < NARROW_MARGIN_BLOCK; offset += 1) {
        if (narrowMarginOpen(block * NARROW_MARGIN_BLOCK + offset)) {
          inBlock += 1;
        }
      }
      expect(inBlock).toBeLessThanOrEqual(3);
      expect(inBlock).toBeGreaterThanOrEqual(1);
    }
    // clusters exist: some two lines in a row are both open
    expect(Array.from({ length: 48 }, (_, line) => line).some((line) => narrowMarginOpen(line) && narrowMarginOpen(line + 1))).toBe(true);
    expect(narrowMarginOpen(7)).toBe(narrowMarginOpen(7));
  });

  it("alternates phone cluster sides irregularly, deterministically", () => {
    const sides = new Set<string>();
    for (let line = 0; line < 120; line += 1) {
      const side = narrowClusterSide(line);
      expect(["left", "right"]).toContain(side);
      sides.add(side);
      // one side per block of lines
      expect(narrowClusterSide(line)).toBe(narrowClusterSide(line - (line % NARROW_MARGIN_BLOCK)));
    }
    expect(sides.size).toBe(2);
    expect(narrowClusterSide(7)).toBe(narrowClusterSide(7));
  });

  it("plants a low varied row for a phone paragraph gap", () => {
    const rows = Array.from({ length: 100 }, (_, seed) => plantsForParagraphGap(mulberry32(seed)));
    for (const row of rows) {
      expect(row).toHaveLength(3);
      for (const spec of row) {
        expect(spec.tier).toBeGreaterThanOrEqual(0.8);
        expect(spec.tier).toBeLessThanOrEqual(1.35);
        expect(spec.accent).toBe(false);
      }
    }
    expect(rows.some((row) => row.some((spec) => spec.kind === "stone" || spec.kind === "pebbles"))).toBe(true);
    expect(rows.some((row) => row.some((spec) => spec.kind === "seedhead"))).toBe(true);
  });

  it("walks the first lines and wraps around", () => {
    expect(firstLineAt(0)).toContain("the light came back");
    expect(firstLineAt(4)).toBe(firstLineAt(0));
    expect(firstLineAt(-1)).toBe(firstLineAt(3));
  });
});

describe("word garden growth", () => {
  it("grows deterministically from the planting instant over seconds, not a pop", () => {
    const plant = makePlant({ bornAt: 1000 });
    const duration = growDurationMs(plant);
    expect(duration).toBeGreaterThanOrEqual(8000);
    expect(growthOf(plant, 1000)).toBe(0);
    expect(growthOf(plant, 1000 + duration)).toBe(1);
    // still visibly growing well past the old 1150ms pop
    expect(growthOf(plant, 1000 + 1150)).toBeLessThan(0.9);
    const mid = growthOf(plant, 1000 + Math.floor(duration / 2));
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(0.7);
    // restored plants (bornAt 0) are already grown, at any instant
    expect(growthOf(makePlant({ bornAt: 0 }), 5)).toBe(1);
    expect(growthOf(makePlant({ bornAt: 0 }), 999999)).toBe(1);
  });

  it("drifts seeds from head to soil along the wind arc", () => {
    const seed: DriftSeed = {
      id: "d1",
      bornAt: 1000,
      duration: 2000,
      seed: 7,
      source: makePlant({ kind: "seedhead" }),
      landSide: "left",
      landLine: 3,
      landFracX: 0.4,
    };
    const from = { x: 20, y: 100 };
    const to = { x: 60, y: 300 };
    const start = driftSeedPosition(seed, from, to, 1000);
    expect(start.p).toBe(0);
    expect(start.y).toBeLessThanOrEqual(100);
    const mid = driftSeedPosition(seed, from, to, 2000);
    expect(mid.p).toBeCloseTo(0.5, 5);
    // mid-flight the seed rides above the straight line (lifted by the wind arc)
    expect(mid.y).toBeLessThan(200);
    const end = driftSeedPosition(seed, from, to, 3000);
    expect(end.p).toBe(1);
    expect(end.x).toBeCloseTo(60, 5);
    expect(end.y).toBeCloseTo(300, 5);
    const after = driftSeedPosition(seed, from, to, 9999);
    expect(after.p).toBe(1);
    expect(after.x).toBeCloseTo(60, 5);
  });

  it("opens buds only after their instant, or at once when forced", () => {
    const bud = makePlant({ kind: "bud", openedAt: 5000 });
    expect(openingOf(bud, 5000, false)).toBe(0);
    expect(openingOf(bud, 5000 + 2400, false)).toBe(1);
    expect(openingOf(bud, 5000 + 1700, false)).toBeLessThan(1);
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
    // the phone's 16px right gutter is such a sliver: right margin
    // plants fall back to the foot rows and spread there by fracX,
    // instead of stacking in the gutter (drawPlant foot treatment)
    const phoneGeom: GardenGeom = { w: 366, h: 600, textLeft: 32, textRight: 350, textTop: 40, lh: 30, unit: 1 };
    const rightA = plantBase(makePlant({ side: "right", line: 2, fracX: 0.1 }), phoneGeom);
    const rightB = plantBase(makePlant({ side: "right", line: 2, fracX: 0.8 }), phoneGeom);
    expect(rightA.y).toBeGreaterThan(500);
    expect(rightB.x).toBeGreaterThan(rightA.x + 100);
    const row0 = plantBase(makePlant({ side: "bottom", seed: seedFromString("a") * 3 }), geom);
    const seeds = [0, 1, 2].map((row) =>
      plantBase(makePlant({ side: "bottom", seed: row, fracX: 0.5 }), geom),
    );
    expect(new Set(seeds.map((base) => base.y)).size).toBe(3);
    expect(row0.y).toBeLessThanOrEqual(600 - 30);
  });

  it("settles ground plants on one soil line inside the phone band", () => {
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
      expect(base.y).toBeLessThanOrEqual(80 - 8);
      expect(base.y).toBeGreaterThanOrEqual(80 - 30);
    }
    // one soil line: every base sits at the same y, depth is in scale
    expect(new Set(bases.map((base) => base.y)).size).toBe(1);
    expect(bases[0]?.y).toBe(80 - 14);
    // off the band (wide sheet, postcard) ground plants keep to the foot
    // (garden-v2: the taller foot border sits 42px off the sheet foot)
    const wideGeom: GardenGeom = { ...bandGeom, h: 600, ground: false };
    expect(plantBase(makePlant({ side: "ground", seed: 0, fracX: 0.5 }), wideGeom).y).toBe(600 - 42);
  });

  it("spreads narrow gutter bases and settles heads inside the gutter, never over the text", () => {
    const geom: GardenGeom = { w: 1000, h: 600, textLeft: 300, textRight: 700, textTop: 40, lh: 30, unit: 1 };
    const narrowGeom: GardenGeom = { ...geom, textLeft: 24, textRight: 342, w: 366 };
    const nearEdge = plantBase(makePlant({ side: "left", fracX: 0 }), narrowGeom);
    const farEdge = plantBase(makePlant({ side: "left", fracX: 1 }), narrowGeom);
    expect(farEdge.x).toBeLessThan(nearEdge.x - 6);
    for (const base of [nearEdge, farEdge]) {
      expect(base.x).toBeGreaterThanOrEqual(6);
      expect(base.x).toBeLessThan(24);
    }
    const rightNear = plantBase(makePlant({ side: "right", fracX: 0 }), narrowGeom);
    const rightFar = plantBase(makePlant({ side: "right", fracX: 1 }), narrowGeom);
    expect(rightFar.x).toBeGreaterThan(rightNear.x + 6);
    expect(rightFar.x).toBeLessThanOrEqual(366 - 6);

    // a base at the sheet edge leans in so its head centres in the
    // gutter; a base near the text leans back the same way
    const h = 30;
    const inLean = marginHeadLean(makePlant({ side: "left", kind: "seedhead", seed: 5 }), narrowGeom, 6, h);
    expect(inLean).toBeGreaterThan(0);
    expect(6 + inLean).toBeCloseTo(12, 0);
    const backLean = marginHeadLean(makePlant({ side: "left", kind: "seedhead", seed: 5 }), narrowGeom, 17, h);
    expect(backLean).toBeLessThan(0);
    expect(17 + backLean).toBeCloseTo(12, 0);
    for (let seed = 0; seed < 100; seed += 1) {
      const plant = makePlant({ side: "left", kind: "seedhead", seed });
      for (const baseX of [6, 12, 17]) {
        const lean = marginHeadLean(plant, narrowGeom, baseX, h);
        const headX = baseX + lean;
        expect(headX - h * 0.4).toBeGreaterThanOrEqual(-0.001);
        expect(headX + h * 0.4).toBeLessThanOrEqual(24 + 0.001);
      }
      const rightLean = marginHeadLean(makePlant({ side: "right", kind: "flower", seed }), narrowGeom, 360, h);
      expect(rightLean).toBeLessThan(0);
      const rightHead = 360 + rightLean;
      expect(rightHead - h * 0.4).toBeGreaterThanOrEqual(342 - 0.001);
      expect(rightHead + h * 0.4).toBeLessThanOrEqual(366 + 0.001);
      // wide margins never centre, and stones never lean at all
      expect(marginHeadLean(plant, geom, 290, h)).toBe(0);
      expect(marginHeadLean(makePlant({ side: "left", kind: "stone", seed }), narrowGeom, 6, h)).toBe(0);
      expect(marginHeadLean(makePlant({ side: "ground", kind: "seedhead", seed }), narrowGeom, 6, h)).toBe(0);
    }
  });
});

describe("garden-wither survival", () => {
  const willow0 = () => makePlant({ id: "w0", word: "willow", occurrence: 0 });
  const willow1 = () => makePlant({ id: "w1", word: "willow", occurrence: 1 });

  it("keys words by the same clean normalisation planting uses", () => {
    for (const token of ["Willow", "willow.", "WILLOW!", "yesterday's", "well-known", "—", "123", "ask?"]) {
      expect(cleanWordKey(token)).toBe(wordFeatures(token).clean);
    }
    const counts = wordCountsInText("Willow willow. WILLOW! river\nwillow");
    expect(counts.get("willow")).toBe(4);
    expect(counts.get("river")).toBe(1);
    expect(wordCountsInText("").size).toBe(0);
    expect(wordCountsInText("— … 42").size).toBe(0);
  });

  it("keeps the first plant of a repeated pair and withers the second when one copy goes", () => {
    const pair = [willow0(), willow1()];
    const both = partitionPlantsBySurvival(pair, wordCountsInText("willow willow"));
    expect(both.kept.map((p) => p.id)).toEqual(["w0", "w1"]);
    expect(both.doomed).toEqual([]);
    const oneLeft = partitionPlantsBySurvival(pair, wordCountsInText("willow"));
    expect(oneLeft.kept.map((p) => p.id)).toEqual(["w0"]);
    expect(oneLeft.doomed.map((p) => p.id)).toEqual(["w1"]);
    // case and trailing punctuation do not change the count
    const punctLeft = partitionPlantsBySurvival(pair, wordCountsInText("Willow."));
    expect(punctLeft.kept.map((p) => p.id)).toEqual(["w0"]);
    expect(punctLeft.doomed.map((p) => p.id)).toEqual(["w1"]);
  });

  it("withers every plant of a word when all copies are deleted", () => {
    const plants = [willow0(), willow1(), makePlant({ id: "r0", word: "river", occurrence: 0 })];
    const { kept, doomed } = partitionPlantsBySurvival(plants, wordCountsInText("river"));
    expect(kept.map((p) => p.id)).toEqual(["r0"]);
    expect(doomed.map((p) => p.id)).toEqual(["w0", "w1"]);
    const cleared = partitionPlantsBySurvival(plants, wordCountsInText(""));
    expect(cleared.kept).toEqual([]);
    expect(cleared.doomed).toHaveLength(3);
  });

  it("never withers the three starters, worded or not", () => {
    const starters = starterPlants(1000);
    expect(starters.every(isStarterPlant)).toBe(true);
    // two starters carry words ("quietly", "rain") that need not
    // appear in the text; the stone carries none. All three stay.
    for (const text of ["", "some other words entirely"]) {
      const { kept, doomed } = partitionPlantsBySurvival(starters, wordCountsInText(text));
      expect(kept).toHaveLength(3);
      expect(doomed).toEqual([]);
    }
    // a wordless plant survives while the sheet holds words, and an
    // empty sheet (select all, delete) keeps only the starters
    expect(plantSurvives(makePlant({ id: "jungle-1" }), wordCountsInText("some words"))).toBe(true);
    expect(plantSurvives(makePlant({ id: "jungle-1" }), wordCountsInText(""))).toBe(false);
    expect(plantSurvives(makePlant({ id: "jungle-1" }), wordCountsInText("  \n\n "))).toBe(false);
    // a worded plant with no recorded occurrence reads as the first
    expect(plantSurvives(makePlant({ id: "p", word: "willow" }), wordCountsInText("willow"))).toBe(true);
    expect(plantSurvives(makePlant({ id: "p", word: "willow" }), wordCountsInText(""))).toBe(false);
  });

  it("leaves plants already withering out of the partition", () => {
    const dying = { ...willow1(), witherStartAt: 1000, witherDurationMs: 2000 };
    const { kept, doomed } = partitionPlantsBySurvival([willow0(), dying], wordCountsInText("willow"));
    expect(kept.map((p) => p.id)).toEqual(["w0"]);
    expect(doomed).toEqual([]);
  });

  it("restores an undo by planting anew at the freed occurrence", () => {
    // willow typed twice, second copy deleted: occ1 withers away.
    const afterDelete = [willow0()];
    // undo brings the second copy back; the garden plants anew, and
    // the new plant's occurrence is the living count of the word.
    const living = afterDelete.filter((p) => cleanWordKey(p.word ?? "") === "willow").length;
    const replanted = makePlant({ id: "w1-new", word: "willow", occurrence: living });
    const garden = [...afterDelete, replanted];
    const { kept, doomed } = partitionPlantsBySurvival(garden, wordCountsInText("willow willow"));
    expect(doomed).toEqual([]);
    expect(kept.map((p) => p.id).sort()).toEqual(["w0", "w1-new"]);
    // and deleting the copy again withers the replant, not the first
    const again = partitionPlantsBySurvival(garden, wordCountsInText("willow"));
    expect(again.doomed.map((p) => p.id)).toEqual(["w1-new"]);
  });

  it("stores only surviving plants, never a plant mid-wither", () => {
    const dying = { ...willow1(), witherStartAt: 1000, witherDurationMs: 2000 };
    const starters = starterPlants(0);
    const stored = survivingPlantsForStorage(
      [willow0(), dying, makePlant({ id: "gone", word: "river", occurrence: 0 }), ...starters],
      "willow river",
    );
    // river's plant is stored here because the text still holds
    // "river"; drop it from the text and it leaves storage too
    expect(stored.map((p) => p.id)).toContain("gone");
    expect(stored.some((p) => p.id === "w1")).toBe(false);
    const stored2 = survivingPlantsForStorage(
      [willow0(), makePlant({ id: "gone", word: "river", occurrence: 0 }), ...starters],
      "willow",
    );
    expect(stored2.map((p) => p.id)).toEqual(["w0", ...starters.map((p) => p.id)]);
  });

  it("runs the wither clock over 1.8–2.6 s, seeded, fade before droop", () => {
    for (let seed = 0; seed < 500; seed += 1) {
      const duration = witherDurationMs(seed * 7919);
      expect(duration).toBeGreaterThanOrEqual(1800);
      expect(duration).toBeLessThanOrEqual(2600);
    }
    const plant = {
      ...willow0(),
      seed: 42,
      witherStartAt: 1000,
      witherDurationMs: witherDurationMs(42),
      witherDroopStartAt: 1200,
    };
    expect(witherFadeOf(plant, 1000)).toBe(0);
    expect(witherFadeOf(plant, 1000 + plant.witherDurationMs)).toBe(1);
    expect(witherFinished(plant, 1000 + plant.witherDurationMs)).toBe(true);
    expect(witherFinished(plant, 1000 + plant.witherDurationMs - 1)).toBe(false);
    // droop waits for its own start; fade-only plants never droop
    expect(witherDroopOf(plant, 1100)).toBe(0);
    expect(witherDroopOf(plant, 1200 + plant.witherDurationMs)).toBeGreaterThan(0);
    expect(witherDroopOf({ ...plant, witherDroopStartAt: undefined }, 99999)).toBe(0);
    expect(witherFadeOf(willow0(), 99999)).toBe(0);
  });
});
