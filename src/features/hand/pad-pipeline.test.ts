import { describe, expect, it } from "vitest";
import { validateHandMarkInput } from "@/lib/handmarks/validate";
import {
  buildHandMark,
  isMeaningfulMark,
  strokeToPolygons,
  MAX_STORED_BYTES,
  MAX_STORED_STROKES,
  type CapturedPoint,
} from "./stroke";

// The pad pipeline end to end: captured strokes the pad would keep
// (finishStroke's span/pool rule, ink load carried across strokes
// unless the writer dipped) and whose size passes the meaningful-mark
// gate (keep's rule) must build into a mark the keeper's validator
// accepts. Before the stored-form folding in buildHandMark, starved
// flecks, pool blotches and dense outlines routinely broke that.

const clampX = (v: number) => Math.min(200, Math.max(0, v));
const clampY = (v: number) => Math.min(70, Math.max(0, v));

/** Mulberry32: a fixed seed keeps the property crawl reproducible. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Drawn = { strokes: CapturedPoint[][]; dips: boolean[] };

function padFinishable(drawn: Drawn): { kept: CapturedPoint[][]; startLoads: number[] } | null {
  const kept: CapturedPoint[][] = [];
  const startLoads: number[] = [];
  let load = 1;
  drawn.strokes.slice(0, 6).forEach((pts, i) => {
    if (drawn.dips[i]) load = 1;
    const result = strokeToPolygons(pts, load);
    const span =
      pts.length > 1
        ? Math.hypot(
            Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x)),
            Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y)),
          )
        : 0;
    if (pts.length >= 2 && (span >= 2 || result.pools.length > 0)) {
      kept.push(pts);
      startLoads.push(load);
      load = result.endInkLoad;
    }
  });
  if (kept.length === 0 || !isMeaningfulMark(kept)) return null;
  return { kept, startLoads };
}

function expectValid(drawn: Drawn): void {
  const finishable = padFinishable(drawn);
  expect(finishable).not.toBeNull();
  if (finishable === null) return;
  const mark = buildHandMark(finishable.kept, { startLoads: finishable.startLoads });
  expect(mark.strokes.length).toBeGreaterThanOrEqual(1);
  expect(mark.strokes.length).toBeLessThanOrEqual(MAX_STORED_STROKES);
  expect(new TextEncoder().encode(JSON.stringify(mark)).length).toBeLessThanOrEqual(
    MAX_STORED_BYTES,
  );
  expect(() => validateHandMarkInput(mark)).not.toThrow();
}

function line(x0: number, y0: number, x1: number, y1: number, steps: number, dtMs: number, t0 = 0): CapturedPoint[] {
  const pts: CapturedPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push({ x: clampX(x0 + (x1 - x0) * t), y: clampY(y0 + (y1 - y0) * t), t: t0 + i * dtMs });
  }
  return pts;
}

function wiggle(
  x0: number, y0: number, x1: number, y1: number,
  steps: number, dtMs: number, amp: number, freq: number, t0 = 0,
): CapturedPoint[] {
  const pts: CapturedPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push({
      x: clampX(x0 + (x1 - x0) * t),
      y: clampY(y0 + (y1 - y0) * t + Math.sin(t * freq) * amp),
      t: t0 + i * dtMs,
    });
  }
  return pts;
}

function poolStroke(x0: number, y: number, holdMs: number, t0: number, dtMs: number): CapturedPoint[] {
  const pts = wiggle(x0, y, x0 + 70, y, 22, Math.max(dtMs, 25), 2, 8, t0);
  const holdSteps = Math.max(2, Math.round(holdMs / 110));
  for (let i = 0; i < holdSteps; i++) {
    pts.push({ x: x0 + 70, y, t: pts[pts.length - 1].t + 110 });
  }
  pts.push(
    { x: x0 + 105, y: y - 2, t: pts[pts.length - 1].t + 200 },
    { x: x0 + 140, y, t: pts[pts.length - 1].t + 200 },
  );
  return pts.map((p) => ({ ...p, x: clampX(p.x), y: clampY(p.y) }));
}

/** One plausible drawing: 1 to 6 captured strokes, as the pad captures them. */
function randomDrawing(rand: () => number): Drawn {
  const strokes: CapturedPoint[][] = [];
  const dips: boolean[] = [];
  const count = 1 + Math.floor(rand() * 6);
  let clock = 0;
  for (let s = 0; s < count; s++) {
    const kind = rand();
    const dtMs = 4 + rand() * 60;
    const y = 6 + rand() * 58;
    let pts: CapturedPoint[];
    if (kind < 0.34) {
      // A flourish or squiggle across the pad.
      pts = wiggle(4 + rand() * 24, y, 150 + rand() * 46, 6 + rand() * 58,
        30 + Math.floor(rand() * 130), dtMs, rand() * 13, 12 + rand() * 110, clock);
    } else if (kind < 0.5) {
      // A random-walk scribble.
      pts = [];
      let x = 6 + rand() * 60;
      let py = y;
      let heading = (rand() - 0.5) * 1.2;
      const steps = 24 + Math.floor(rand() * 110);
      for (let i = 0; i <= steps; i++) {
        heading += (rand() - 0.5) * 0.9;
        x += Math.cos(heading) * (1 + rand() * 3);
        py += Math.sin(heading) * (1 + rand() * 3);
        pts.push({ x: clampX(x), y: clampY(py), t: clock + i * dtMs });
      }
    } else if (kind < 0.62) {
      pts = poolStroke(6 + rand() * 30, y, 600 + rand() * 1800, clock, dtMs);
    } else if (kind < 0.74) {
      // Along an edge, where captured points clamp to the border.
      if (rand() < 0.5) {
        pts = line(0, rand() < 0.5 ? 0 : 70, 200, rand() < 0.5 ? 0 : 70, 40 + Math.floor(rand() * 60), dtMs, clock);
      } else {
        pts = line(rand() < 0.5 ? 0 : 200, 4, rand() < 0.5 ? 0 : 200, 66, 30 + Math.floor(rand() * 50), dtMs, clock);
      }
    } else if (kind < 0.86) {
      // Short dashes and dots beside one real flourish.
      const dx = 16 + rand() * 150;
      pts = line(dx, y, dx + 2 + rand() * 22, clampY(y + (rand() - 0.5) * 8), 3 + Math.floor(rand() * 6), dtMs, clock);
    } else {
      // A tiny tick at the meaningful-size boundary.
      pts = line(80 + rand() * 40, 30 + rand() * 8, 98 + rand() * 40, 34 + rand() * 8, 8 + Math.floor(rand() * 8), dtMs, clock);
    }
    if (rand() < 0.22) {
      // A pen reports varying pressure.
      pts = pts.map((p) => ({ ...p, pressure: 0.1 + rand() * 0.85 }));
    }
    strokes.push(pts);
    dips.push(s > 0 && rand() < 0.25);
    clock = pts[pts.length - 1].t + 150 + rand() * 500;
  }
  return { strokes, dips };
}

describe("pad pipeline regression cases", () => {
  it("keeps six fast undipped squiggles (starved flecks fold back)", () => {
    expectValid({
      strokes: Array.from({ length: 6 }, (_, i) =>
        wiggle(15, 12 + i * 10, 185, 10 + i * 10, 60, 8, 3, 25, i * 600)),
      dips: [false, false, false, false, false, false],
    });
  });

  it("keeps a three-stroke fast signature", () => {
    expectValid({
      strokes: [
        wiggle(10, 40, 90, 25, 50, 7, 6, 30),
        wiggle(95, 25, 150, 45, 40, 7, 5, 35, 500),
        wiggle(150, 45, 190, 30, 30, 7, 4, 30, 1000),
      ],
      dips: [false, false, false],
    });
  });

  it("keeps one dense eight-second scribble", () => {
    expectValid({
      strokes: [wiggle(10, 35, 190, 35, 400, 20, 14, 120)],
      dips: [false],
    });
  });

  it("keeps pooled strokes, dipped or not (blotch folds into its stroke)", () => {
    const strokes = [0, 1, 2, 3].map((i) => poolStroke(10, 18 + i * 14, 1600, i * 4000, 40));
    expectValid({ strokes, dips: [false, true, true, true] });
    expectValid({ strokes, dips: [false, false, false, false] });
  });

  it("keeps six slow detailed strokes inside the size budget", () => {
    expectValid({
      strokes: Array.from({ length: 6 }, (_, i) =>
        wiggle(8, 8 + i * 11, 192, 8 + i * 11, 260, 30, 5, 140, i * 8000)),
      dips: [false, true, true, true, true, true],
    });
  });

  it("keeps edge-running strokes and a tiny tick", () => {
    expectValid({
      strokes: [line(0, 0, 200, 0, 80, 8), line(0, 4, 200, 4, 80, 8, 1000)],
      dips: [false, false],
    });
    expectValid({ strokes: [line(90, 33, 106, 37, 10, 40)], dips: [false] });
    expectValid({ strokes: [line(90, 33, 106, 37, 10, 5)], dips: [false] });
  });

  it("folds nine initials sub-strokes (three H letters) into the cap", () => {
    const strokes: CapturedPoint[][] = [];
    for (let li = 0; li < 3; li++) {
      const ox = 30 + li * 55;
      strokes.push(line(ox, 15, ox, 55, 14, 90, li * 2000));
      strokes.push(line(ox + 30, 15, ox + 30, 55, 14, 90, li * 2000 + 300));
      strokes.push(line(ox, 35, ox + 30, 35, 10, 90, li * 2000 + 600));
    }
    const mark = buildHandMark(strokes, { startLoads: strokes.map(() => 1) });
    expect(mark.strokes.length).toBeLessThanOrEqual(MAX_STORED_STROKES);
    expect(() => validateHandMarkInput(mark)).not.toThrow();
  });

  it("leaves ink whole where pool blotches fold in (no holed overlap)", () => {
    const strokes = [0, 1, 2, 3].map((i) => poolStroke(10, 18 + i * 14, 1800, i * 4000, 40));
    const mark = buildHandMark(strokes, { startLoads: strokes.map(() => 1) });
    expect(mark.strokes.length).toBeLessThanOrEqual(MAX_STORED_STROKES);
    // Winding number at each pool centre in mark space: the blotch and
    // its stroke overlap there, so opposite windings would cancel to 0.
    // Recompute buildHandMark's transform from the raw outlines (same
    // margin/scale/centring) to locate the centres.
    const raw = strokes.flatMap((s) => strokeToPolygons(s, 1).polygons);
    const rb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const poly of raw) {
      for (let i = 0; i + 1 < poly.length; i += 2) {
        rb.minX = Math.min(rb.minX, poly[i]);
        rb.maxX = Math.max(rb.maxX, poly[i]);
        rb.minY = Math.min(rb.minY, poly[i + 1]);
        rb.maxY = Math.max(rb.maxY, poly[i + 1]);
      }
    }
    const scale = Math.min(192 / (rb.maxX - rb.minX), 62 / (rb.maxY - rb.minY));
    const tx = (200 - (rb.maxX - rb.minX) * scale) / 2 - rb.minX * scale;
    const ty = (70 - (rb.maxY - rb.minY) * scale) / 2 - rb.minY * scale;
    const toMarkX = (x: number) => x * scale + tx;
    const toMarkY = (y: number) => y * scale + ty;
    // Each stored stroke renders as its own filled path, so ink is
    // whole at a centre when some single stroke's winding there is
    // nonzero. A folded blotch with mismatched winding would cancel
    // inside its own stroke and leave the centre bare.
    const windingIn = (poly: number[], px: number, py: number): number => {
      let wn = 0;
      const verts: Array<[number, number]> = [];
      for (let i = 0; i + 1 < poly.length; i += 2) verts.push([poly[i], poly[i + 1]]);
      for (let i = 0; i < verts.length; i++) {
        const [x1, y1] = verts[i];
        const [x2, y2] = verts[(i + 1) % verts.length];
        if (y1 <= py) {
          if (y2 > py && (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) > 0) wn++;
        } else if (y2 <= py && (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) < 0) {
          wn--;
        }
      }
      return wn;
    };
    strokes.forEach((_, i) => {
      const px = toMarkX(80);
      const py = toMarkY(18 + i * 14);
      const best = Math.max(...mark.strokes.map((poly) => Math.abs(windingIn(poly, px, py))));
      expect(best).toBeGreaterThan(0);
    });
  });
});

describe("pad pipeline property", () => {
  it("validates 500 random plausible drawings", () => {
    const rand = mulberry32(20261213);
    let validated = 0;
    let attempts = 0;
    while (validated < 500 && attempts < 6000) {
      attempts++;
      const drawn = randomDrawing(rand);
      const finishable = padFinishable(drawn);
      // Drawings the pad would not let the writer finish (too small to
      // keep) are outside the promise; everything else must validate.
      if (finishable === null) continue;
      const mark = buildHandMark(finishable.kept, { startLoads: finishable.startLoads });
      expect(() => validateHandMarkInput(mark)).not.toThrow();
      validated++;
    }
    expect(validated).toBe(500);
  }, 180_000);
});
