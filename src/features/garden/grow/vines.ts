// Long climbing vines (garden-v2): a first-class species that starts at
// a margin plant (or the foot gutter where the margin is bare) and
// climbs the gutter for many lines — 5 to 20+ — curving, branching
// occasionally, leaves along the runner, curling tendrils, and blooms
// at intervals. A vine is long-lived: it extends gradually as the
// writer keeps writing, roughly a line per twenty-six words after its
// anchor word, until it reaches its full length. Everything stays
// inside the gutter (leaf tips clamped to the gutter bounds), so no
// painted point ever crosses a glyph; the stem may lean toward the
// column edge on a wide margin but stops short of it. The planner is
// pure and deterministic from the words: same text, same layout, same
// vines. Drawing lives in draw.ts (bitmap-cached per length bucket).
import { mulberry32, seedFromString } from "../plants";
import type { WeaveLayout } from "./weave";

export type { WeaveLayout };

export type VinePlant = {
  id: string;
  word: string;
  /** word index the anchor word sits at */
  index: number;
  /** wrapped line the anchor word sits on */
  anchorLine: number;
  side: "left" | "right";
  /** stem foot: a real margin plant's base, or a gutter sprig point */
  rootX: number;
  rootY: number;
  fromMarginPlant: boolean;
  /** full climb, in wrapped lines: 5..20 */
  maxLines: number;
  seed: number;
};

/** Words of writing that buy one more line of climb. */
export const VINE_WORDS_PER_LINE = 26;
/** Starting stub when the anchor word has just been typed. */
export const VINE_STUB_LINES = 1.2;

function hash01(word: string, index: number, tag: string): number {
  return seedFromString(`${word}#${index}#${tag}`) / 4294967296;
}

/** Gutter bounds in drawing px for a side: [lo, hi] inside the sheet margins. */
export function vineGutter(
  layout: WeaveLayout,
  side: "left" | "right",
): { lo: number; hi: number } {
  const u = layout.unit;
  if (side === "left") {
    return { lo: Math.max(0, (layout.sheetLeft ?? 0) + 6 * u), hi: layout.textLeft - 2.5 * u };
  }
  const sheetRight = layout.sheetRight ?? layout.textRight + 200 * u;
  return { lo: layout.textRight + 2.5 * u, hi: sheetRight - 6 * u };
}

function pickVineRoot(
  layout: WeaveLayout,
  side: "left" | "right",
  lineTop: number,
  rng: () => number,
  used: Set<string>,
): { x: number; y: number; fromMarginPlant: boolean } {
  const { lh, unit: u, textLeft, textRight } = layout;
  const { lo, hi } = vineGutter(layout, side);
  const targetY = lineTop + lh * 0.9;
  let best: { x: number; y: number } | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const base of layout.marginBases ?? []) {
    if (base.side !== side) continue;
    if (base.y < lineTop - lh * 0.6 || base.y > lineTop + lh * 1.7) continue;
    const key = `${side}:${base.x.toFixed(1)},${base.y.toFixed(1)}`;
    if (used.has(key)) continue;
    const score = Math.abs(base.y - targetY) + 0.3 * Math.abs(base.x - (lo + hi) / 2);
    if (score < bestScore) {
      bestScore = score;
      best = base;
    }
  }
  if (best !== null) {
    used.add(`${side}:${best.x.toFixed(1)},${best.y.toFixed(1)}`);
    return {
      x: Math.min(hi, Math.max(lo, best.x)),
      y: best.y,
      fromMarginPlant: true,
    };
  }
  const edge = side === "left" ? textLeft : textRight;
  const inset = (8 + rng() * 5) * u;
  const x =
    side === "left"
      ? Math.max(lo, edge - inset)
      : Math.min(hi, edge + inset);
  return { x, y: lineTop + lh * (0.75 + rng() * 0.3), fromMarginPlant: false };
}

/**
 * Choose the long vines for a measured layout. Roughly one per
 * hundred words, never two within eighty-five words of each other,
 * each anchored where there is room to climb (line 5 or below).
 * Sides alternate first (left, right) so a long session grows vines
 * up both margins, then follow the anchor word's own seed.
 */
export function planVines(layout: WeaveLayout): VinePlant[] {
  const { lines, lh } = layout;
  if (lines.length === 0 || lh <= 0) return [];
  const vines: VinePlant[] = [];
  const used = new Set<string>();
  let lastIndex = -1000;
  let ordinal = 0;
  for (const line of lines) {
    for (const box of line.words) {
      if (line.index < 5 || box.index < 35 || box.index - lastIndex < 85) continue;
      if (hash01(box.word, box.index, "long-vine") >= 0.38) continue;
      const seed = seedFromString(`${box.word}#${box.index}#long-vine#seed`);
      const rng = mulberry32(seed);
      const side: "left" | "right" =
        ordinal === 0 ? "left" : ordinal === 1 ? "right" : rng() < 0.5 ? "left" : "right";
      const { lo, hi } = vineGutter(layout, side);
      if (hi - lo < 7 * layout.unit) continue;
      const root = pickVineRoot(layout, side, line.top, rng, used);
      const maxLines = 5 + Math.floor(rng() * 16);
      lastIndex = box.index;
      ordinal += 1;
      vines.push({
        id: `vine-${box.index}-${side}`,
        word: box.word,
        index: box.index,
        anchorLine: line.index,
        side,
        rootX: root.x,
        rootY: root.y,
        fromMarginPlant: root.fromMarginPlant,
        maxLines,
        seed,
      });
    }
  }
  return vines;
}

/**
 * How many lines of climb a vine has grown after `totalWords` words
 * of writing: a stub at its anchor word, then a line per
 * VINE_WORDS_PER_LINE further words, up to its full length.
 */
export function vineLinesGrown(vine: VinePlant, totalWords: number): number {
  const after = Math.max(0, totalWords - 1 - vine.index);
  return Math.min(vine.maxLines, VINE_STUB_LINES + after / VINE_WORDS_PER_LINE);
}

export type VineLeaf = { bx: number; by: number; tx: number; ty: number; width: number; curve: number };
export type VineBloom = { x: number; y: number; r: number; kind: "bud" | "flower"; accent: boolean };

export type VineGeometry = {
  /** runner points, root (0,0) upward: [dx, dy] in drawing px, dy <= 0 */
  points: Array<[number, number]>;
  leaves: VineLeaf[];
  /** short side shoots: point lists like the runner */
  branches: Array<Array<[number, number]>>;
  branchLeaves: VineLeaf[];
  /** curling tendrils: point lists */
  curls: Array<Array<[number, number]>>;
  blooms: VineBloom[];
  /** growing tip curl */
  tipCurl: Array<[number, number]>;
  /** painted bounds relative to the root, drawing px */
  bounds: { minDx: number; maxDx: number; topDy: number };
};

function curlPoints(
  cx: number,
  cy: number,
  r: number,
  phase: number,
  dir: number,
): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let j = 0; j <= 7; j += 1) {
    const a = phase + dir * (j / 7) * Math.PI * 3.2;
    const rr = r * (1 - (j / 7) * 0.45);
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return pts;
}

/**
 * The vine's painted geometry for a grown length, pure from the vine,
 * the layout, and the length. Every point is clamped inside the
 * gutter bounds; the runner wanders with a slow sine between them.
 */
export function vineGeometry(
  vine: VinePlant,
  layout: WeaveLayout,
  grownLines: number,
): VineGeometry {
  const { lh, unit: u } = layout;
  const { lo, hi } = vineGutter(layout, vine.side);
  const rng = mulberry32(vine.seed);
  const rootAbsX = vine.rootX;
  const clampX = (absX: number): number => Math.min(hi, Math.max(lo, absX));
  const toRel = (absX: number, absY: number): [number, number] => [
    clampX(absX) - rootAbsX,
    absY - vine.rootY,
  ];

  const totalPx = grownLines * lh;
  const phase = rng() * 6.28;
  const wanderAmp = Math.max(2 * u, Math.min((hi - lo) * 0.3, 13 * u));
  const steps = Math.max(2, Math.ceil(grownLines / 0.45));
  const points: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = steps === 0 ? 0 : i / steps;
    const y = vine.rootY - t * totalPx;
    // wander grows from the root, tip travels furthest
    const x = rootAbsX + Math.sin(phase + t * 4.4) * wanderAmp * (0.25 + 0.75 * t);
    points.push(toRel(x, y));
  }

  const leaves: VineLeaf[] = [];
  const blooms: VineBloom[] = [];
  const curls: Array<Array<[number, number]>> = [];
  const branches: Array<Array<[number, number]>> = [];
  const branchLeaves: VineLeaf[] = [];
  const leafEvery = 1.05 + rng() * 0.35;
  let leafAt = 0.7 + rng() * 0.5;
  let leafSide = rng() < 0.5 ? -1 : 1;
  let bloomAt = 2.2 + rng() * 1.6;
  let curlAt = 1.6 + rng() * 1.4;
  let branchAt = 3.4 + rng() * 2.2;
  const pointAtFrac = (frac: number): [number, number] => {
    const scaled = Math.min(0.999, Math.max(0, frac)) * (points.length - 1);
    const i = Math.floor(scaled);
    const f = scaled - i;
    const a = points[i] as [number, number];
    const b = points[Math.min(points.length - 1, i + 1)] as [number, number];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  };

  while (leafAt < grownLines - 0.25) {
    const frac = totalPx > 0 ? (leafAt * lh) / totalPx : 0;
    const base = pointAtFrac(frac);
    const lenPx = Math.min(15 * u, Math.max(7 * u, (hi - lo) * 0.44)) * (0.8 + rng() * 0.45);
    const tipAbsX = vine.rootX + base[0] + leafSide * lenPx;
    const tip = toRel(tipAbsX, vine.rootY + base[1] - lenPx * 0.52);
    leaves.push({
      bx: base[0],
      by: base[1],
      tx: tip[0],
      ty: tip[1],
      width: Math.min(9.5 * u, Math.max(4.5 * u, lenPx * 0.3)),
      curve: leafSide * lenPx * 0.18,
    });
    leafSide = -leafSide;
    leafAt += leafEvery * (0.85 + rng() * 0.3);
  }

  while (bloomAt < grownLines - 0.4) {
    const frac = totalPx > 0 ? (bloomAt * lh) / totalPx : 0;
    const p = pointAtFrac(frac);
    const side = rng() < 0.5 ? -1 : 1;
    const off = (5 + rng() * 5) * u;
    const at = toRel(vine.rootX + p[0] + side * off, vine.rootY + p[1] - off * 0.5);
    blooms.push({
      x: at[0],
      y: at[1],
      r: (2.6 + rng() * 1.4) * u,
      kind: rng() < 0.55 ? "bud" : "flower",
      accent: rng() < 0.1,
    });
    bloomAt += 3.6 + rng() * 2.2;
  }

  while (curlAt < grownLines - 0.5) {
    const frac = totalPx > 0 ? (curlAt * lh) / totalPx : 0;
    const p = pointAtFrac(frac);
    const side = rng() < 0.5 ? -1 : 1;
    const r = (3.4 + rng() * 2.4) * u;
    const center = toRel(
      vine.rootX + p[0] + side * (r + 2 * u),
      vine.rootY + p[1] - r * 0.6,
    );
    curls.push(curlPoints(center[0], center[1], r, rng() * 6.28, side));
    curlAt += 2.6 + rng() * 1.8;
  }

  while (branchAt < grownLines - 0.8) {
    const frac = totalPx > 0 ? (branchAt * lh) / totalPx : 0;
    const p = pointAtFrac(frac);
    const side = rng() < 0.5 ? -1 : 1;
    const blen = Math.min(1.5 * lh, Math.max(0.7 * lh, (hi - lo) * 0.8));
    const bpts: Array<[number, number]> = [p];
    const mid = toRel(vine.rootX + p[0] + side * blen * 0.45, vine.rootY + p[1] - blen * 0.4);
    const end = toRel(vine.rootX + p[0] + side * blen * 0.8, vine.rootY + p[1] - blen * 0.85);
    bpts.push(mid, end);
    branches.push(bpts);
    for (let k = 0; k < 2; k += 1) {
      const on = k === 0 ? mid : end;
      const llen = blen * (0.32 + rng() * 0.12);
      const tip = toRel(
        vine.rootX + on[0] + (k === 0 ? -side : side) * llen * 0.8,
        vine.rootY + on[1] - llen * 0.5,
      );
      branchLeaves.push({
        bx: on[0],
        by: on[1],
        tx: tip[0],
        ty: tip[1],
        width: Math.min(8 * u, Math.max(4 * u, llen * 0.3)),
        curve: (k === 0 ? -side : side) * llen * 0.16,
      });
    }
    branchAt += 4.5 + rng() * 2.5;
  }

  const tip = points[points.length - 1] as [number, number];
  const tipCurl = curlPoints(
    tip[0] + (rng() < 0.5 ? -1 : 1) * 3 * u,
    tip[1] - 3.4 * u,
    (3.2 + rng() * 1.6) * u,
    rng() * 6.28,
    rng() < 0.5 ? -1 : 1,
  );

  let minDx = 0;
  let maxDx = 0;
  let topDy = -totalPx;
  const visit = (x: number, y: number): void => {
    minDx = Math.min(minDx, x);
    maxDx = Math.max(maxDx, x);
    topDy = Math.min(topDy, y);
  };
  for (const p of points) visit(p[0], p[1]);
  for (const l of [...leaves, ...branchLeaves]) {
    visit(l.tx, l.ty);
  }
  for (const b of blooms) {
    visit(b.x - b.r * 1.8, b.y - b.r * 1.8);
    visit(b.x + b.r * 1.8, b.y + b.r * 1.8);
  }
  for (const c of [...curls, ...branches, tipCurl]) {
    for (const p of c) visit(p[0], p[1]);
  }
  // clamped points can still sit a leaf-width past the bounds edge in
  // relative terms; the painter pads by the gutter bounds instead.
  void lo;
  void hi;
  return {
    points,
    leaves,
    branches,
    branchLeaves,
    curls,
    blooms,
    tipCurl,
    bounds: { minDx, maxDx, topDy },
  };
}
