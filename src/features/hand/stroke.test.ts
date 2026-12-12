import { describe, expect, it } from "vitest";
import {
  buildHandMark,
  densifyPoints,
  isMeaningfulMark,
  polygonToSmoothPath,
  polygonsBBox,
  polygonsToPath,
  speedToWidth,
  strokeToPolygons,
  MARK_HEIGHT,
  MARK_WIDTH,
  MAX_WIDTH,
  MIN_WIDTH,
  POOL_HOLD_MS,
  type CapturedPoint,
} from "./stroke";

function line(x0: number, y0: number, x1: number, y1: number, steps: number, dtMs: number, t0 = 0): CapturedPoint[] {
  const pts: CapturedPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push({ x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, t: t0 + i * dtMs });
  }
  return pts;
}

function bboxHeight(polys: number[][]): number {
  const b = polygonsBBox(polys);
  return b === null ? 0 : b.maxY - b.minY;
}

function bboxWidth(polys: number[][]): number {
  const b = polygonsBBox(polys);
  return b === null ? 0 : b.maxX - b.minX;
}

describe("speedToWidth", () => {
  it("is wide when slow and thin when fast", () => {
    expect(speedToWidth(0)).toBeGreaterThan(MAX_WIDTH - 0.6);
    expect(speedToWidth(400)).toBeLessThan(MIN_WIDTH + 0.4);
    expect(speedToWidth(80)).toBeGreaterThan(speedToWidth(300));
  });
});

describe("strokeToPolygons velocity width", () => {
  it("draws a slow stroke wide and a fast stroke thin", () => {
    const slow = strokeToPolygons(line(0, 35, 120, 35, 40, 60)).polygons;
    const fast = strokeToPolygons(line(0, 35, 120, 35, 40, 4)).polygons;
    expect(bboxHeight(slow)).toBeGreaterThan(4.5);
    expect(bboxHeight(fast)).toBeLessThan(bboxHeight(slow) - 2);
    expect(bboxHeight(fast)).toBeLessThan(3.4);
  });

  it("removes hand jitter without widening the stroke", () => {
    // Slow line with a small perpendicular tremor: the outline should stay
    // a calm slow-width band, not chase every tremor point.
    const pts: CapturedPoint[] = [];
    for (let i = 0; i <= 40; i++) {
      pts.push({ x: i * 3, y: 35 + (i % 2 === 0 ? 0.8 : -0.8), t: i * 80 });
    }
    const result = strokeToPolygons(pts);
    expect(result.polygons.length).toBe(1);
    const h = bboxHeight(result.polygons);
    expect(h).toBeGreaterThan(4.5);
    expect(h).toBeLessThan(9.5);
  });
});

describe("pressure", () => {
  it("lets varying pen pressure override velocity", () => {
    const pressed: CapturedPoint[] = [];
    const light: CapturedPoint[] = [];
    for (let i = 0; i <= 30; i++) {
      const t = (i / 30) * 120;
      pressed.push({ x: t, y: 35, t: i * 4, pressure: 0.15 + 0.8 * (i / 30) });
      light.push({ x: t, y: 35, t: i * 4, pressure: 0.08 });
    }
    const hardH = bboxHeight(strokeToPolygons(pressed).polygons);
    const softH = bboxHeight(strokeToPolygons(light).polygons);
    expect(hardH).toBeGreaterThan(softH + 1.2);
  });

  it("ignores constant mouse pressure of 0.5", () => {
    const mouse = line(0, 35, 120, 35, 30, 4).map((p) => ({ ...p, pressure: 0.5 }));
    const fastH = bboxHeight(strokeToPolygons(mouse).polygons);
    expect(fastH).toBeLessThan(3.4);
  });
});

describe("ink load and flying white", () => {
  it("makes a freshly dipped stroke wider than a starved one at the same speed", () => {
    const pts = line(0, 35, 90, 35, 30, 40);
    const dipped = bboxHeight(strokeToPolygons(pts, 1).polygons);
    const starved = bboxHeight(strokeToPolygons(pts, 0.25).polygons);
    expect(dipped).toBeGreaterThan(starved + 1);
  });

  it("drains load over distance and speed", () => {
    const short = strokeToPolygons(line(0, 35, 40, 35, 10, 50), 1);
    const longFast = strokeToPolygons(line(0, 35, 180, 35, 30, 5), 1);
    expect(longFast.endInkLoad).toBeLessThan(short.endInkLoad);
    expect(longFast.endInkLoad).toBeLessThan(0.75);
    expect(short.endInkLoad).toBeGreaterThan(0.85);
  });

  it("breaks a long fast starved stroke into flecks with gaps near the end", () => {
    const pts = line(0, 35, 280, 35, 84, 6);
    const { polygons } = strokeToPolygons(pts, 0.6);
    expect(polygons.length).toBeGreaterThan(2);
    const b = polygonsBBox(polygons);
    expect(b).not.toBeNull();
    // Ink does not reach the end of the path: the tail starved away.
    expect(b?.maxX ?? 0).toBeLessThan(285);
    // Gaps: total inked span is well under the path length, but the stroke
    // still reads (flying white is ragged streaks, not invisibility).
    const inked = polygons.reduce((acc, poly) => {
      const pb = polygonsBBox([poly]);
      return acc + (pb ? pb.maxX - pb.minX : 0);
    }, 0);
    expect(inked).toBeLessThan(240);
    expect(inked).toBeGreaterThan(120);
  });

  it("keeps a slow starved stroke continuous, only thinner", () => {
    const pts = line(0, 35, 120, 35, 40, 60);
    const { polygons } = strokeToPolygons(pts, 0.3);
    expect(polygons.length).toBe(1);
    const b = polygonsBBox(polygons);
    expect(b?.maxX ?? 0).toBeGreaterThan(118);
  });

  it("carries load across strokes but a dip reloads", () => {
    const one = line(0, 20, 120, 20, 30, 30);
    const two = line(0, 50, 120, 50, 30, 30);
    const carried = buildHandMark([one, two]);
    const dippedSecond = buildHandMark([one, two], { startLoads: [1, 1] });
    const secondHeight = (mark: { strokes: number[][] }) =>
      Math.max(...mark.strokes.filter((_, i) => i >= 1).map((p) => {
        const b = polygonsBBox([p]);
        return b ? b.maxY - b.minY : 0;
      }));
    expect(secondHeight(dippedSecond)).toBeGreaterThanOrEqual(secondHeight(carried));
  });
});

describe("pooling", () => {
  function poolStroke(holdMs: number): CapturedPoint[] {
    const pts = line(0, 35, 80, 35, 16, 40);
    const t0 = pts[pts.length - 1].t;
    // Held still: same place, climbing timestamps.
    for (let held = 80; held <= holdMs; held += 80) {
      pts.push({ x: 80, y: 35, t: t0 + held });
    }
    const t1 = pts[pts.length - 1].t;
    pts.push({ x: 110, y: 35, t: t1 + 200 });
    pts.push({ x: 140, y: 35, t: t1 + 400 });
    return pts;
  }

  it("pools a feathered blot after holding still past the threshold", () => {
    const result = strokeToPolygons(poolStroke(1600));
    expect(result.pools.length).toBe(1);
    expect(result.pools[0].holdMs).toBeGreaterThanOrEqual(POOL_HOLD_MS);
    const blob = result.pools[0];
    expect(blob.radius).toBeGreaterThan(4);
    // The pool is emitted as its own polygon near the hold point.
    const near = result.polygons.some((poly) => {
      const b = polygonsBBox([poly]);
      return b !== null && b.minX < 88 && b.maxX > 72 && b.maxY - b.minY > 8;
    });
    expect(near).toBe(true);
  });

  it("does not pool for a brief pause", () => {
    const result = strokeToPolygons(poolStroke(240));
    expect(result.pools.length).toBe(0);
  });

  it("caps pool growth on a very long hold", () => {
    const result = strokeToPolygons(poolStroke(6000));
    expect(result.pools.length).toBe(1);
    const short = strokeToPolygons(poolStroke(900));
    expect(result.pools[0].radius).toBeGreaterThanOrEqual(short.pools[0].radius);
    expect(result.pools[0].radius).toBeLessThanOrEqual(10.5);
  });
});

describe("caps and dots", () => {
  it("rounds the caps beyond both endpoints", () => {
    const { polygons } = strokeToPolygons(line(20, 35, 120, 35, 20, 50));
    const b = polygonsBBox(polygons);
    expect(b?.minX ?? 99).toBeLessThan(19.4);
    expect(b?.maxX ?? 0).toBeGreaterThan(120.6);
  });

  it("makes a dot from a single tap point", () => {
    const { polygons } = strokeToPolygons([{ x: 50, y: 35, t: 0 }]);
    expect(polygons.length).toBe(1);
    expect(bboxWidth(polygons)).toBeGreaterThan(1.4);
    expect(bboxHeight(polygons)).toBeGreaterThan(1.4);
  });

  it("returns nothing for no points", () => {
    expect(strokeToPolygons([]).polygons).toEqual([]);
  });
});

describe("outline integrity", () => {
  // Winding number: ink coverage under the nonzero fill rule SVG uses.
  // Tight hairpins legitimately merge legs (the outline loop crosses
  // itself there, like real ink), but coverage must never hole through.
  function windingNumber(px: number, py: number, verts: number[][]): number {
    let wn = 0;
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
  }

  it("keeps ink continuous through tight zigzag turns, with no holes", () => {
    const pts: CapturedPoint[] = [];
    for (let i = 0; i <= 7; i++) {
      pts.push({ x: i * 4.5, y: i % 2 === 0 ? 18 : 52, t: i * 60 });
    }
    const { polygons } = strokeToPolygons(pts);
    expect(polygons.length).toBe(1);
    const verts: number[][] = [];
    const poly = polygons[0];
    for (let i = 0; i + 1 < poly.length; i += 2) verts.push([poly[i], poly[i + 1]]);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      const nx = (-dy / len) * 0.4;
      const ny = (dx / len) * 0.4;
      // Segment midpoints: corner cutting moves the smoothed centreline
      // most near the tips, least at the middle of each leg.
      for (const f of [0.5]) {
        const cx = a.x + dx * f;
        const cy = a.y + dy * f;
        expect(Math.abs(windingNumber(cx + nx, cy + ny, verts))).toBeGreaterThan(0);
        expect(Math.abs(windingNumber(cx - nx, cy - ny, verts))).toBeGreaterThan(0);
      }
    }
  });
});

describe("simplification", () => {
  it("collapses a long collinear run to a small polygon", () => {
    const { polygons } = strokeToPolygons(line(0, 35, 150, 35, 200, 20));
    expect(polygons.length).toBe(1);
    expect(polygons[0].length / 2).toBeLessThan(30);
  });
});

describe("buildHandMark normalisation", () => {
  it("fits drawing into the mark box, centred, quantised to 0.1", () => {
    const scribble = line(300, 400, 380, 430, 20, 40);
    const mark = buildHandMark([scribble]);
    expect(mark.width).toBe(MARK_WIDTH);
    expect(mark.height).toBe(MARK_HEIGHT);
    expect(mark.strokes.length).toBeGreaterThan(0);
    const b = polygonsBBox(mark.strokes);
    expect(b?.minX).toBeGreaterThanOrEqual(0);
    expect(b?.minY).toBeGreaterThanOrEqual(0);
    expect(b?.maxX).toBeLessThanOrEqual(MARK_WIDTH);
    expect(b?.maxY).toBeLessThanOrEqual(MARK_HEIGHT);
    // Aspect preserved: whichever dimension limits, it fills its axis.
    const fillW = ((b?.maxX ?? 0) - (b?.minX ?? 0)) / (MARK_WIDTH - 8);
    const fillH = ((b?.maxY ?? 0) - (b?.minY ?? 0)) / (MARK_HEIGHT - 8);
    expect(Math.max(fillW, fillH)).toBeGreaterThan(0.92);
    for (const poly of mark.strokes) {
      for (const v of poly) {
        expect(Math.abs(v * 10 - Math.round(v * 10))).toBeLessThan(1e-9);
      }
    }
  });

  it("preserves aspect: a tall narrow mark fills height, not width", () => {
    const tall = line(50, 0, 60, 120, 24, 40);
    const mark = buildHandMark([tall]);
    const b = polygonsBBox(mark.strokes);
    expect((b?.maxY ?? 0) - (b?.minY ?? 0)).toBeGreaterThan(50);
    expect((b?.maxX ?? 0) - (b?.minX ?? 0)).toBeLessThan(40);
  });

  it("returns an empty mark for no strokes", () => {
    expect(buildHandMark([])).toEqual({ width: MARK_WIDTH, height: MARK_HEIGHT, strokes: [] });
    expect(buildHandMark([[]]).strokes).toEqual([]);
  });
});

describe("densifyPoints and smooth paths", () => {
  it("interpolates a long pointer jump into steps of at most about 3 units", () => {
    const dense = densifyPoints([
      { x: 0, y: 0, t: 0 },
      { x: 30, y: 40, t: 100 },
    ]);
    expect(dense.length).toBeGreaterThan(10);
    for (let i = 1; i < dense.length; i++) {
      expect(Math.hypot(dense[i].x - dense[i - 1].x, dense[i].y - dense[i - 1].y)).toBeLessThanOrEqual(3.001);
    }
    expect(dense[0]).toEqual({ x: 0, y: 0, t: 0 });
    expect(dense[dense.length - 1]).toEqual({ x: 30, y: 40, t: 100 });
  });

  it("leaves already-dense points untouched", () => {
    const pts = line(0, 0, 10, 0, 10, 10);
    expect(densifyPoints(pts)).toEqual(pts);
  });

  it("renders a polygon as quadratic Beziers through edge midpoints, with no straight segments", () => {
    const d = polygonToSmoothPath([0, 0, 10, 0, 10, 10, 0, 10]);
    expect(d.startsWith("M0 5")).toBe(true);
    expect(d).toContain("Q0 0 5 0");
    expect(d).toContain("Q10 0 10 5");
    expect(d).toContain("Q0 10 0 5");
    expect(d).not.toContain("L");
    expect(d.endsWith("Z")).toBe(true);
  });

  it("drops a closing duplicate vertex", () => {
    const open = polygonToSmoothPath([0, 0, 10, 0, 10, 10]);
    const closed = polygonToSmoothPath([0, 0, 10, 0, 10, 10, 0, 0]);
    expect(closed).toBe(open);
  });

  it("smooths sparse fast input instead of cornering at the jump", () => {
    // Three far-apart points at speed: the outline must still be a single
    // continuous inked run spanning the path, not disjoint straight chords.
    const sparse: CapturedPoint[] = [
      { x: 0, y: 35, t: 0 },
      { x: 60, y: 10, t: 40 },
      { x: 120, y: 35, t: 80 },
    ];
    const { polygons } = strokeToPolygons(sparse);
    expect(polygons.length).toBeGreaterThan(0);
    const joined = polygonsToPath(polygons);
    expect(joined).toContain("Q");
    expect(joined).not.toContain("L");
    const b = polygonsBBox(polygons);
    expect(b?.maxX ?? 0).toBeGreaterThan(110);
  });
});

describe("isMeaningfulMark", () => {
  it("rejects taps and dots, accepts a real flourish", () => {
    expect(isMeaningfulMark([[{ x: 10, y: 10, t: 0 }]])).toBe(false);
    expect(isMeaningfulMark([line(10, 10, 14, 12, 4, 30)])).toBe(false);
    expect(isMeaningfulMark([line(10, 10, 90, 30, 20, 30)])).toBe(true);
    expect(isMeaningfulMark([line(50, 0, 55, 80, 16, 30)])).toBe(true);
    expect(isMeaningfulMark([])).toBe(false);
  });
});
