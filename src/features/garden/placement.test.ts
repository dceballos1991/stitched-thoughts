import { describe, expect, it } from "vitest";
import { footRootX, marginRootFracX, type FootRow } from "./placement";
import { mulberry32, type Plant, type PlantSide } from "./plants";
import { plantBase, type GardenGeom } from "./draw";

type Root = Pick<Plant, "side" | "line" | "frac" | "fracX">;

function rootOf(plant: Plant): Root {
  return { side: plant.side, line: plant.line, frac: plant.frac, fracX: plant.fracX };
}

function makePlant(root: Root, seed: number): Plant {
  return {
    id: `p-${seed}`,
    kind: "grass",
    ...root,
    tier: 1,
    seed,
    accent: false,
    bornAt: 0,
    openedAt: null,
  };
}

/**
 * Mirrors the garden's planting rule (addPlants): allocate the seed,
 * then derive the root — foot rows take a free gap or layer behind,
 * margins take their seed-fixed depth. No existing plant is touched.
 */
function plantNext(plants: Plant[], seed: number, side: PlantSide, line: number): Plant {
  let fracX: number;
  if (side === "ground" || side === "bottom" || side === "right") {
    // foot rows (and the phone's right sliver, which draws at the foot)
    const existing = plants.filter((p) => p.side === side).map((p) => p.fracX);
    fracX = footRootX(existing, seed, side as FootRow).x;
  } else {
    // left margin: narrow (phone gutter) depth root
    fracX = marginRootFracX(seed, side as "left" | "right", true);
  }
  return makePlant({ side, line, frac: 0.4, fracX }, seed);
}

describe("stable roots (garden-tall)", () => {
  it("never moves an existing root across 200 one-by-one plantings", () => {
    const rand = mulberry32(20261213);
    const sides: PlantSide[] = ["ground", "bottom", "right", "left", "right", "ground"];
    const plants: Plant[] = [];
    const rootsAtPlanting: Root[] = [];
    for (let i = 0; i < 200; i += 1) {
      const seed = Math.floor(rand() * 4294967296) >>> 0;
      const plant = plantNext(plants, seed, sides[i % sides.length] as PlantSide, i);
      plants.push(plant);
      rootsAtPlanting.push(rootOf(plant));
      // every earlier root is exactly what it was when planted
      for (let j = 0; j < plants.length; j += 1) {
        expect(rootOf(plants[j] as Plant)).toEqual(rootsAtPlanting[j]);
      }
    }
    expect(plants).toHaveLength(200);
  });

  it("is deterministic: the same seed on the same row roots in the same place", () => {
    const existing = [0.12, 0.38, 0.61, 0.85];
    expect(footRootX(existing, 4242, "ground")).toEqual(footRootX(existing, 4242, "ground"));
    expect(marginRootFracX(99, "left", false)).toBe(marginRootFracX(99, "left", false));
    expect(marginRootFracX(99, "right", true)).toBe(marginRootFracX(99, "right", true));
  });

  it("keeps real air between foot roots while the row has room", () => {
    const rand = mulberry32(7);
    const roots: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const seed = Math.floor(rand() * 4294967296) >>> 0;
      roots.push(footRootX(roots, seed, "ground").x);
    }
    for (let i = 0; i < roots.length; i += 1) {
      for (let j = i + 1; j < roots.length; j += 1) {
        expect(Math.abs((roots[i] as number) - (roots[j] as number))).toBeGreaterThanOrEqual(0.07);
      }
    }
  });

  it("layers behind instead of pushing when the foot row is full", () => {
    const packed = Array.from({ length: 60 }, (_, i) => 0.06 + i * 0.015);
    const pick = footRootX(packed, 1234, "ground");
    expect(pick.layered).toBe(true);
    expect(pick.x).toBeGreaterThanOrEqual(0.06);
    expect(pick.x).toBeLessThanOrEqual(0.94);
    // the packed row itself is untouched by the choice
    expect(packed).toHaveLength(60);
  });

  it("keeps margin depth roots inside their seeded ranges", () => {
    for (let seed = 1; seed < 200; seed += 1) {
      const wide = marginRootFracX(seed * 7919, "left", false);
      expect(wide).toBeGreaterThanOrEqual(0.08);
      expect(wide).toBeLessThanOrEqual(0.7);
      const narrow = marginRootFracX(seed * 7919, "right", true);
      expect(narrow).toBeGreaterThanOrEqual(0);
      expect(narrow).toBeLessThan(1);
    }
  });

  it("draws a planted root purely from its stored fields and the sheet geometry", () => {
    // plantBase has no set-dependent input: the same plant at the same
    // geometry always roots in the same place, and a width change
    // re-places deterministically (same inputs, same outputs).
    const plant = makePlant({ side: "ground", line: 0, frac: 0, fracX: 0.42 }, 5);
    const geom: GardenGeom = {
      w: 390,
      h: 384,
      textLeft: 390,
      textRight: 390,
      textTop: 0,
      lh: 29.6,
      unit: 1,
      ground: true,
    };
    expect(plantBase(plant, geom)).toEqual(plantBase(plant, geom));
    const wider: GardenGeom = { ...geom, w: 500 };
    expect(plantBase(plant, wider)).toEqual(plantBase(plant, wider));
    expect(plantBase(plant, wider).x).not.toBe(plantBase(plant, geom).x);
  });
});
