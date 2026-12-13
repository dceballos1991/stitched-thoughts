// Stable roots (garden-tall): a plant's root position is decided once,
// at planting, from its own seed and the roots already on its row —
// and never revised. Adding a plant can only take a free gap on its
// row or layer behind an existing root (depth); it never shifts a
// root that is already planted. Draw-time geometry (plantBase) is a
// pure function of the stored root fields and the sheet geometry, so
// a root moves only when the sheet width or text column itself moves,
// and then every plant re-places by the same pure rule.
import { mulberry32 } from "./plants";

/** Rows whose roots spread along a horizontal line (fracX across the sheet). */
export type FootRow = "ground" | "bottom" | "right";

function footRange(side: FootRow): [number, number] {
  return side === "ground" ? [0.06, 0.94] : [0.03, 0.97];
}

function footMinGap(side: FootRow): number {
  // Tall plants (garden-tall) need more air along the row than the old
  // short border did; the ground band is the narrowest row.
  return side === "ground" ? 0.075 : side === "right" ? 0.07 : 0.05;
}

/**
 * The fracX root for a new foot-row plant: seeded candidates in the
 * plant's own stream, first one keeping the row's minimum air wins;
 * when the row is full the candidate farthest from its neighbours
 * roots anyway and `layered` marks it — it draws behind the row
 * (depth class by seed) instead of pushing anyone aside.
 */
export function footRootX(
  existing: readonly number[],
  seed: number,
  side: FootRow,
): { x: number; layered: boolean } {
  const [lo, hi] = footRange(side);
  const minGap = footMinGap(side);
  const rand = mulberry32((seed ^ 0x51ab) >>> 0);
  let best = lo;
  let bestScore = -1;
  for (let i = 0; i < 14; i += 1) {
    const c = lo + rand() * (hi - lo);
    const score =
      existing.length === 0 ? Number.POSITIVE_INFINITY : Math.min(...existing.map((t) => Math.abs(t - c)));
    if (score >= minGap) {
      return { x: c, layered: false };
    }
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return { x: best, layered: true };
}

/**
 * The depth root for a margin plant: fracX runs from the text edge
 * (0, front) to the sheet edge (1, tall pale back layer). Pure from
 * the plant's own seed — margin roots never consult the row, so a
 * later plant cannot move them; spacing between margin plants is
 * the caller's line-window rule.
 */
export function marginRootFracX(seed: number, side: "left" | "right", narrow: boolean): number {
  const rand = mulberry32((seed ^ (side === "left" ? 0x11d3 : 0x77aa)) >>> 0);
  const roll = rand();
  return narrow ? roll : 0.08 + roll * 0.62;
}
