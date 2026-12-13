// Plant tessellation (garden-gl): a grown border plant becomes ribbon
// and fan geometry in plant-local pixels (x right, y up, base at the
// origin), mirroring the 2D brush in draw.ts part for part — brush
// stems, wash leaves with rib and one crisp edge, petals, buds, bells,
// dots, ground wash and roots. Settled-state alphas are baked per
// vertex; growth reveal, breathing bend and flutter happen in the
// vertex shader from the order/arc/along attributes. Pure data in,
// pure arrays out, so the tessellation is unit-testable without a GPU.
import { heightFadeFor, leafProfileOf, rootSegments, type GardenLook } from "../draw";
import { seedFromString } from "../plants";
import type { GrownBorderPlant, Pt } from "../grow/p8-border";

/** Vertex kinds, shared with the shaders. */
export const KIND = {
  stem: 0,
  leafFill: 1,
  leafRib: 2,
  leafEdge: 3,
  petal: 4,
  petalVein: 5,
  bud: 6,
  bell: 7,
  dot: 8,
  dotFlower: 9,
  wash: 10,
  root: 11,
} as const;

/** Floats per vertex in the cached tessellation (plant id joins at assembly). */
export const STRIDE = 13;
// layout: pos.xy, attach.xy, bendT, arc, across, along, order, alpha, kind, phase, seg

export type Tessellation = {
  vertices: Float32Array;
  indices: Uint32Array;
};

export type TessellateInput = {
  grown: GrownBorderPlant;
  /** drawing px per grown unit (bucketed by the caller) */
  unitPx: number;
  squashX: number;
  stretchY: number;
  fadeTop: number;
  inkScale: number;
  look: GardenLook;
  /** bake root hairs (foot plants); alpha is the fully-grown value */
  roots?: { seed: number; rootLen: number; unit: number } | null;
};

type V = {
  x: number;
  y: number;
  ax: number;
  ay: number;
  bendT: number;
  arc: number;
  across: number;
  along: number;
  order: number;
  alpha: number;
  kind: number;
  phase: number;
  seg: number;
};

function clampAlpha(a: number): number {
  return Math.min(0.96, Math.max(0, a));
}

class Builder {
  verts: V[] = [];
  indices: number[] = [];

  push(v: V): number {
    this.verts.push(v);
    return this.verts.length - 1;
  }

  /** Triangle strip over rows of equal-length vertex rows. */
  strip(rows: number[][]): void {
    for (let r = 0; r + 1 < rows.length; r += 1) {
      const a = rows[r] as number[];
      const b = rows[r + 1] as number[];
      for (let c = 0; c + 1 < a.length; c += 1) {
        const a0 = a[c] as number;
        const a1 = a[c + 1] as number;
        const b0 = b[c] as number;
        const b1 = b[c + 1] as number;
        this.indices.push(a0, b0, a1, a1, b0, b1);
      }
    }
  }

  /** Fan around a centre vertex through a ring. */
  fan(centre: number, ring: number[]): void {
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i] as number;
      const b = ring[(i + 1) % ring.length] as number;
      this.indices.push(centre, a, b);
    }
  }

  build(): Tessellation {
    const vertices = new Float32Array(this.verts.length * STRIDE);
    this.verts.forEach((v, i) => {
      const o = i * STRIDE;
      vertices[o] = v.x;
      vertices[o + 1] = v.y;
      vertices[o + 2] = v.ax;
      vertices[o + 3] = v.ay;
      vertices[o + 4] = v.bendT;
      vertices[o + 5] = v.arc;
      vertices[o + 6] = v.across;
      vertices[o + 7] = v.along;
      vertices[o + 8] = v.order;
      vertices[o + 9] = v.alpha;
      vertices[o + 10] = v.kind;
      vertices[o + 11] = v.phase;
      vertices[o + 12] = v.seg;
    });
    return { vertices, indices: new Uint32Array(this.indices) };
  }
}

type StemSample = { x: number; y: number; arc: number };

export function tessellatePlant(input: TessellateInput): Tessellation {
  const { grown, unitPx, squashX, stretchY, fadeTop, inkScale, look } = input;
  const b = new Builder();
  const det = seedFromString(grown.word) % 997;
  const X = (u: number): number => u * unitPx * squashX;
  const Y = (v: number): number => v * unitPx * stretchY;
  const leafStretch = 1 + (stretchY - 1) * 0.62;
  const stemWScale = fadeTop > 0 ? Math.min(1, 110 / Math.max(1, unitPx)) : 1;
  const fadeAt = (vUnits: number): number =>
    grown.height > 0 ? heightFadeFor(vUnits / grown.height, fadeTop) : 1;
  const small = unitPx < 42;
  const isFlower =
    grown.species === "flower" ||
    grown.species === "herb" ||
    grown.species === "creeper" ||
    grown.species === "vine";

  // Stem spine samples (local px + arc) for attachment lookups.
  const stemSamples: StemSample[] = [];
  const stemSpines = new Map<object, { pts: Array<{ x: number; y: number; t: number; v: number }>; total: number }>();
  for (const part of grown.parts) {
    if (part.type !== "stem" || part.points.length < 2) continue;
    const pts: Array<{ x: number; y: number; t: number; v: number }> = [];
    let total = 0;
    const segLens: number[] = [];
    for (let i = 1; i < part.points.length; i += 1) {
      const a = part.points[i - 1] as Pt;
      const c = part.points[i] as Pt;
      const d = Math.hypot(c[0] - a[0], c[1] - a[1]) * unitPx;
      segLens.push(d);
      total += d;
    }
    if (total <= 0) continue;
    let acc = 0;
    for (let i = 1; i < part.points.length; i += 1) {
      const a = part.points[i - 1] as Pt;
      const c = part.points[i] as Pt;
      const d = segLens[i - 1] as number;
      const steps = Math.min(6, Math.max(1, Math.ceil(d / Math.max(4, unitPx * 0.09))));
      for (let s = i === 1 ? 0 : 1; s <= steps; s += 1) {
        const t = s / steps;
        const u = a[0] + (c[0] - a[0]) * t;
        const v = a[1] + (c[1] - a[1]) * t;
        pts.push({ x: X(u), y: Y(v), t: (acc + d * t) / total, v });
        stemSamples.push({ x: X(u), y: Y(v), arc: (acc + d * t) / total });
      }
      acc += d;
    }
    stemSpines.set(part, { pts, total });
  }
  const arcAt = (x: number, y: number): number => {
    let best = 0;
    let bestD = Number.POSITIVE_INFINITY;
    for (const s of stemSamples) {
      const d = (s.x - x) * (s.x - x) + (s.y - y) * (s.y - y);
      if (d < bestD) {
        bestD = d;
        best = s.arc;
      }
    }
    return best;
  };

  const phaseOf = (order: number): number => ((det * 31 + order * 7919) % 997) / 997;

  for (const part of grown.parts) {
    switch (part.type) {
      case "wash": {
        if (look.wash <= 0) break;
        const cx = X(part.x);
        const cy = Y(part.y);
        const rx = Math.max(1, part.rx * unitPx * squashX);
        const ry = Math.max(0.8, part.ry * unitPx);
        const alpha = clampAlpha(part.alpha * inkScale * look.wash);
        const cen = b.push({
          x: cx, y: cy, ax: cx, ay: cy, bendT: arcAt(cx, cy), arc: 0, across: 0,
          along: 0, order: part.order, alpha, kind: KIND.wash, phase: phaseOf(part.order), seg: 0,
        });
        const ring: number[] = [];
        for (let i = 0; i < 12; i += 1) {
          const th = (i / 12) * Math.PI * 2;
          ring.push(b.push({
            x: cx + Math.cos(th) * rx, y: cy + Math.sin(th) * ry, ax: cx, ay: cy,
            bendT: arcAt(cx, cy), arc: 0, across: 1, along: 1, order: part.order,
            alpha, kind: KIND.wash, phase: phaseOf(part.order), seg: 0,
          }));
        }
        b.fan(cen, ring);
        break;
      }
      case "stem": {
        const spine = stemSpines.get(part);
        if (spine === undefined || spine.pts.length < 2) break;
        const baseAlpha = clampAlpha(part.alpha * inkScale * look.stemAlpha);
        const rows: number[][] = [];
        const halfAt = (t: number): number => {
          const pool = 1 + 0.1 * Math.exp(-t * 5.5);
          return Math.max(0.35, part.w * unitPx * stemWScale * look.stemWidth * 0.5 * (1 - t * look.taper) * pool);
        };
        spine.pts.forEach((p, i) => {
          const prev = spine.pts[Math.max(0, i - 1)] as { x: number; y: number };
          const next = spine.pts[Math.min(spine.pts.length - 1, i + 1)] as { x: number; y: number };
          let dx = next.x - prev.x;
          let dy = next.y - prev.y;
          const m = Math.hypot(dx, dy) || 1;
          dx /= m;
          dy /= m;
          const half = halfAt(p.t);
          const alpha = clampAlpha(baseAlpha * fadeAt(p.v));
          const phase = phaseOf(part.order);
          const mk = (sign: number): number =>
            b.push({
              x: p.x - dy * half * sign, y: p.y + dx * half * sign,
              ax: p.x, ay: p.y, bendT: p.t, arc: p.t, across: sign, along: p.t,
              order: part.order, alpha, kind: KIND.stem, phase, seg: i,
            });
          rows.push([mk(-1), mk(1)]);
        });
        b.strip(rows);
        break;
      }
      case "leaf":
      case "blade": {
        const blade = part.type === "blade";
        const bx = X(part.base[0]);
        const by = Y(part.base[1]);
        const tx = X(part.tip[0]);
        const ty = by + (part.tip[1] - part.base[1]) * unitPx * leafStretch;
        const widthPx = part.width * unitPx * squashX;
        const curvePx = part.curve * unitPx;
        const alpha0 = part.alpha * inkScale * fadeAt(part.base[1]);
        const dx = tx - bx;
        const dy = ty - by;
        const len = Math.max(0.001, Math.hypot(dx, dy));
        const ctrlX = (bx + tx) / 2 + (dy / len) * curvePx;
        const ctrlY = (by + ty) / 2 - (dx / len) * curvePx;
        const samples = 8;
        const spinePts: Array<{ x: number; y: number }> = [];
        for (let i = 0; i <= samples; i += 1) {
          const t = i / samples;
          const a = (1 - t) * (1 - t);
          const c2 = 2 * (1 - t) * t;
          const c3 = t * t;
          spinePts.push({ x: a * bx + c2 * ctrlX + c3 * tx, y: a * by + c2 * ctrlY + c3 * ty });
        }
        const maxHalf = (widthPx / 2) * 0.85;
        const halfAt = (t: number): number =>
          Math.max(0, maxHalf * leafProfileOf(t, blade) * (t <= 0 ? 0.25 : 1));
        const normals = spinePts.map((p, i) => {
          const prev = spinePts[Math.max(0, i - 1)] as { x: number; y: number };
          const next = spinePts[Math.min(spinePts.length - 1, i + 1)] as { x: number; y: number };
          let ndx = next.x - prev.x;
          let ndy = next.y - prev.y;
          const m = Math.hypot(ndx, ndy) || 1;
          ndx /= m;
          ndy /= m;
          return { x: -ndy, y: ndx };
        });
        const attachArc = arcAt(bx, by);
        const phase = phaseOf(part.order);
        // wash fill
        const fillBase = blade ? 0.54 : small ? 0.44 : 0.36;
        const fillAlpha = clampAlpha(alpha0 * fillBase * look.leafFill);
        const cols = [-1, -0.5, 0, 0.5, 1];
        const fillRows: number[][] = [];
        spinePts.forEach((p, i) => {
          const t = i / samples;
          const n = normals[i] as { x: number; y: number };
          const half = halfAt(t);
          fillRows.push(cols.map((across) =>
            b.push({
              x: p.x + n.x * half * across, y: p.y + n.y * half * across,
              ax: bx, ay: by, bendT: Math.min(1, attachArc + t * 0.18), arc: t,
              across, along: t, order: part.order, alpha: fillAlpha,
              kind: KIND.leafFill, phase, seg: i,
            }),
          ));
        });
        b.strip(fillRows);
        // midrib
        const ribHalf = maxHalf * leafProfileOf(0.4, blade);
        if (ribHalf > (blade ? 0.5 : 0.9)) {
          const ribW = Math.max(0.8, ribHalf * 0.22 * look.ribWidth);
          const ribAlpha = clampAlpha(alpha0 * (small ? 0.28 : 0.34) * look.ribAlpha);
          const ribRows: number[][] = [];
          const upto = Math.floor(samples * 0.85);
          for (let i = 0; i <= upto; i += 1) {
            const t = i / samples;
            const p = spinePts[i] as { x: number; y: number };
            const n = normals[i] as { x: number; y: number };
            const hw = (ribW / 2) * (1 - 0.6 * (t / 0.85));
            ribRows.push([-1, 1].map((s) =>
              b.push({
                x: p.x + n.x * hw * s, y: p.y + n.y * hw * s,
                ax: bx, ay: by, bendT: Math.min(1, attachArc + t * 0.18), arc: t,
                across: s, along: t, order: part.order, alpha: ribAlpha,
                kind: KIND.leafRib, phase, seg: i,
              }),
            ));
          }
          b.strip(ribRows);
        }
        // one crisp edge (the left outline, as in the 2D brush)
        if (widthPx >= 14) {
          const edgeAlpha = clampAlpha(Math.min(0.7, look.edgeAlpha * alpha0 * 2));
          const edgeRows: number[][] = [];
          spinePts.forEach((p, i) => {
            const t = i / samples;
            const n = normals[i] as { x: number; y: number };
            const half = halfAt(t);
            const hw = Math.max(0.4, widthPx * 0.025);
            const ex = p.x - n.x * half;
            const ey = p.y - n.y * half;
            edgeRows.push([-1, 1].map((s) =>
              b.push({
                x: ex + n.x * hw * s, y: ey + n.y * hw * s,
                ax: bx, ay: by, bendT: Math.min(1, attachArc + t * 0.18), arc: t,
                across: s, along: t, order: part.order, alpha: edgeAlpha,
                kind: KIND.leafEdge, phase, seg: i,
              }),
            ));
          });
          b.strip(edgeRows);
        }
        break;
      }
      case "petal": {
        if (!isFlower) break;
        const cx = X(part.cx);
        const cy = Y(part.cy);
        // baked at open=1, lp=1 (the shader re-scales while opening)
        const lenPx = part.len * unitPx * 1.05;
        const widPx = part.wid * unitPx;
        const alpha = clampAlpha(part.alpha * 0.9 * inkScale * look.petalFill * fadeAt(part.cy));
        const cosA = Math.cos(part.angle);
        const sinA = Math.sin(part.angle);
        const attachArc = arcAt(cx, cy);
        const phase = phaseOf(part.order);
        const rowsN = 6;
        const fillRows: number[][] = [];
        for (let i = 0; i <= rowsN; i += 1) {
          const s = i / rowsN;
          // brushPetal quadratic outline: half width along the axis
          const ax = (1 - s) * (1 - s) * 0 + 2 * (1 - s) * s * lenPx * 0.45 + s * s * lenPx;
          const ay = Math.abs(2 * (1 - s) * s * widPx);
          fillRows.push([-1, 0, 1].map((across) => {
            const lx = ax;
            const ly = across * ay;
            return b.push({
              x: cx + lx * cosA + ly * sinA,
              y: cy - (lx * sinA + ly * cosA),
              ax: cx, ay: cy, bendT: attachArc, arc: s, across, along: s,
              order: part.order, alpha, kind: KIND.petal, phase, seg: i,
            });
          }));
        }
        b.strip(fillRows);
        // vein along the axis
        const veinAlpha = clampAlpha(0.2 * inkScale * look.petalVein * fadeAt(part.cy));
        const veinRows: number[][] = [];
        const veinW = Math.max(0.35, unitPx * 0.006);
        for (let i = 0; i <= 4; i += 1) {
          const s = (i / 4) * 0.8;
          const ax = 2 * (1 - s) * s * lenPx * 0.45 + s * s * lenPx;
          veinRows.push([-1, 1].map((sgn) => {
            const ly = sgn * veinW;
            return b.push({
              x: cx + ax * cosA + ly * sinA,
              y: cy - (ax * sinA + ly * cosA),
              ax: cx, ay: cy, bendT: attachArc, arc: s, across: sgn, along: s,
              order: part.order, alpha: veinAlpha, kind: KIND.petalVein, phase, seg: i,
            });
          }));
        }
        b.strip(veinRows);
        break;
      }
      case "bud": {
        if (!isFlower) break;
        const cx = X(part.cx);
        const cy = Y(part.cy);
        const rx = Math.max(0.8, part.rx * unitPx);
        const ry = Math.max(1, part.ry * unitPx);
        const alpha = clampAlpha(part.alpha * inkScale * look.budAlpha * fadeAt(part.cy));
        const phase = phaseOf(part.order);
        const cen = b.push({
          x: cx, y: cy, ax: cx, ay: cy, bendT: arcAt(cx, cy), arc: 0, across: 0,
          along: 0, order: part.order, alpha, kind: KIND.bud, phase, seg: 0,
        });
        const ring: number[] = [];
        for (let i = 0; i < 12; i += 1) {
          const th = (i / 12) * Math.PI * 2;
          const sx2 = Math.cos(th) * rx;
          const sy2 = Math.sin(th) * ry;
          // canvas ellipse rotation, then screen y flips to local y-up
          const ox = sx2 * Math.cos(part.lean) - sy2 * Math.sin(part.lean);
          const oyScreen = sx2 * Math.sin(part.lean) + sy2 * Math.cos(part.lean);
          ring.push(b.push({
            x: cx + ox, y: cy - oyScreen, ax: cx, ay: cy, bendT: arcAt(cx, cy),
            arc: 1, across: 1, along: 1, order: part.order, alpha, kind: KIND.bud, phase, seg: 0,
          }));
        }
        b.fan(cen, ring);
        break;
      }
      case "bell": {
        const cx = X(part.cx);
        const cy = Y(part.cy);
        const rr = Math.max(0.8, part.r * unitPx);
        const alpha = clampAlpha(part.alpha * inkScale * 0.85 * look.bellAlpha * fadeAt(part.cy));
        const phase = phaseOf(part.order);
        // screen-space outline (y down), sampled from the brush path
        const outline: Array<[number, number]> = [];
        const quad = (p0: [number, number], c: [number, number], p1: [number, number]): void => {
          for (let i = 0; i <= 5; i += 1) {
            const t = i / 5;
            const a = (1 - t) * (1 - t);
            const b2 = 2 * (1 - t) * t;
            const c3 = t * t;
            outline.push([a * p0[0] + b2 * c[0] + c3 * p1[0], a * p0[1] + b2 * c[1] + c3 * p1[1]]);
          }
        };
        quad([-rr * 0.55, -rr * 1.1], [0, -rr * 1.5], [rr * 0.55, -rr * 1.1]);
        quad([rr * 0.55, -rr * 1.1], [rr * 0.8, rr * 0.5], [0, rr * 0.55]);
        quad([0, rr * 0.55], [-rr * 0.8, rr * 0.5], [-rr * 0.55, -rr * 1.1]);
        const gx = outline.reduce((s, p) => s + p[0], 0) / outline.length;
        const gy = outline.reduce((s, p) => s + p[1], 0) / outline.length;
        const topX = cx;
        const topY = cy + rr * 1.1;
        const cen = b.push({
          x: cx + gx, y: cy - gy, ax: topX, ay: topY, bendT: arcAt(topX, topY),
          arc: 0, across: 0, along: 0, order: part.order, alpha, kind: KIND.bell, phase, seg: 0,
        });
        const ring: number[] = [];
        const seen = new Set<string>();
        for (const [ox, oy] of outline) {
          const key = `${Math.round(ox * 10)}:${Math.round(oy * 10)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          ring.push(b.push({
            x: cx + ox, y: cy - oy, ax: topX, ay: topY, bendT: arcAt(topX, topY),
            arc: 1, across: 1, along: 1, order: part.order, alpha, kind: KIND.bell, phase, seg: 0,
          }));
        }
        b.fan(cen, ring);
        break;
      }
      case "dot": {
        const cx = X(part.x);
        const cy = Y(part.y);
        const r = Math.max(0.7, part.r * unitPx);
        const alpha = clampAlpha(part.alpha * 0.85 * inkScale * look.dotAlpha * fadeAt(part.y));
        const kind = isFlower && part.order >= 0.72 ? KIND.dotFlower : KIND.dot;
        const phase = phaseOf(part.order);
        const cen = b.push({
          x: cx, y: cy, ax: cx, ay: cy, bendT: arcAt(cx, cy), arc: 0, across: 0,
          along: 0, order: part.order, alpha, kind, phase, seg: 0,
        });
        const ring: number[] = [];
        for (let i = 0; i < 10; i += 1) {
          const th = (i / 10) * Math.PI * 2;
          ring.push(b.push({
            x: cx + Math.cos(th) * r, y: cy + Math.sin(th) * r, ax: cx, ay: cy,
            bendT: arcAt(cx, cy), arc: 1, across: 1, along: 1, order: part.order,
            alpha, kind, phase, seg: 0,
          }));
        }
        b.fan(cen, ring);
        break;
      }
    }
  }

  // root hairs: still ribbons under the soil line (bendT 0 at the base)
  if (input.roots) {
    const segs = rootSegments(input.roots.seed, input.roots.rootLen, input.roots.unit, 1);
    for (const seg of segs) {
      const rows: number[][] = [];
      seg.points.forEach(([px, py], i) => {
        const t = i / Math.max(1, seg.points.length - 1);
        const prev = seg.points[Math.max(0, i - 1)] as [number, number];
        const next = seg.points[Math.min(seg.points.length - 1, i + 1)] as [number, number];
        let dx = next[0] - prev[0];
        let dy = -(next[1] - prev[1]);
        const m = Math.hypot(dx, dy) || 1;
        dx /= m;
        dy /= m;
        const mk = (s: number): number =>
          b.push({
            x: px - dy * seg.halfWidth * s, y: -py + dx * seg.halfWidth * s,
            ax: 0, ay: 0, bendT: 0, arc: t, across: s, along: t,
            order: 0, alpha: clampAlpha(seg.alpha), kind: KIND.root, phase: 0, seg: i,
          });
        rows.push([mk(-1), mk(1)]);
      });
      b.strip(rows);
    }
  }

  return b.build();
}
