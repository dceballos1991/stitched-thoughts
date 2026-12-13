// Pure ink geometry: captured pointer points become variable-width outline
// polygons in mark units (the mark box is 200 by 70). No React, no DOM.
// Velocity widens a slow stroke and thins a fast one to flying white; real
// pen pressure overrides velocity when the device reports varying pressure;
// ink load drains with distance and speed since the last dip, so a long
// stroke starves and breaks near its end; holding still pools ink into a
// capped feathered blot.

export type CapturedPoint = {
  x: number;
  y: number;
  /** milliseconds, any monotone clock (performance.now or event timeStamp) */
  t: number;
  pressure?: number;
};

export type PoolInfo = {
  x: number;
  y: number;
  radius: number;
  holdMs: number;
};

export type StrokeResult = {
  polygons: number[][];
  endInkLoad: number;
  pools: PoolInfo[];
};

export const MARK_WIDTH = 200;
export const MARK_HEIGHT = 70;
export const MAX_STROKES = 6;
export const MAX_DRAW_MS = 8000;

/** Width range in mark units at the 200 by 70 scale. */
export const MIN_WIDTH = 2;
export const MAX_WIDTH = 7;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(bx - ax, by - ay);

/** Holding still at least this long pools ink. */
export const POOL_HOLD_MS = 450;

/** Pointer jumps longer than this are interpolated before outlining, so a
 * fast mouse move lands as a smooth curve rather than one long corner. */
export const DENSIFY_MAX_STEP = 3;

/**
 * Insert interpolated points wherever successive captured points are more
 * than DENSIFY_MAX_STEP units apart. Time (and pressure, when present) is
 * interpolated with position, so speeds along the jump are preserved.
 */
export function densifyPoints(points: CapturedPoint[]): CapturedPoint[] {
  if (points.length < 2) return [...points];
  const out: CapturedPoint[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const d = dist(a.x, a.y, b.x, b.y);
    const steps = Math.ceil(d / DENSIFY_MAX_STEP);
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const pressure =
        a.pressure !== undefined && b.pressure !== undefined
          ? lerp(a.pressure, b.pressure, t)
          : (b.pressure !== undefined && t > 0.5 ? b.pressure : a.pressure);
      out.push({
        x: lerp(a.x, b.x, t),
        y: lerp(a.y, b.y, t),
        t: lerp(a.t, b.t, t),
        ...(pressure !== undefined ? { pressure } : {}),
      });
    }
    out.push(b);
  }
  return out;
}
const POOL_MAX_RADIUS = 6.8;
/** Mark units of (speed-adjusted) travel that drain a full nib. */
export const INK_RANGE = 900;

/** Deterministic 0..1 hash, so starved gaps repeat identically everywhere. */
function hash01(n: number): number {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
}

/** Width from speed in mark units per second: slow wide, fast thin. */
export function speedToWidth(speed: number): number {
  const lo = Math.log10(14);
  const hi = Math.log10(330);
  const t = clamp((Math.log10(Math.max(speed, 0) + 1) - lo) / (hi - lo), 0, 1);
  const smooth = t * t * (3 - 2 * t);
  return lerp(MAX_WIDTH, MIN_WIDTH, smooth);
}

/**
 * Real pressure only when the device reports it meaningfully: a mouse
 * reports a constant 0.5 (and 0 at the ends), which must not override
 * velocity. The pad only passes pen pressure through; this guards the rest.
 */
function hasRealPressure(points: CapturedPoint[]): boolean {
  const ps = points.map((p) => p.pressure).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (ps.length === 0) return false;
  if (ps.every((v) => v <= 0)) return false;
  if (ps.every((v) => Math.abs(v - 0.5) < 1e-6)) return false;
  return true;
}

type Sample = {
  x: number;
  y: number;
  speed: number;
  pressure: number;
  keep: boolean;
};

type CentreSample = Sample & { w: number; load: number };

function perpendicularDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return dist(px, py, ax, ay);
  return Math.abs((px - ax) * dy - (py - ay) * dx) / len;
}

/** Douglas-Peucker over centreline samples, endpoints and keep-points preserved. */
function simplifySamples(samples: Sample[], epsilon: number): Sample[] {
  if (samples.length <= 2) return samples;
  const kept = new Uint8Array(samples.length);
  kept[0] = 1;
  kept[samples.length - 1] = 1;
  samples.forEach((s, i) => {
    if (s.keep) kept[i] = 1;
  });
  const stack: Array<[number, number]> = [[0, samples.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop() as [number, number];
    if (b - a < 2) continue;
    let maxDist = -1;
    let maxIdx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = perpendicularDistance(samples[i].x, samples[i].y, samples[a].x, samples[a].y, samples[b].x, samples[b].y);
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }
    if (maxIdx > a && maxDist > epsilon) {
      kept[maxIdx] = 1;
      stack.push([a, maxIdx], [maxIdx, b]);
    }
  }
  return samples.filter((_, i) => kept[i] === 1);
}

/** Chaikin corner cutting, endpoints preserved, widths and load carried along. */
function chaikin(samples: Sample[]): Sample[] {
  if (samples.length < 3) return samples;
  const out: Sample[] = [samples[0]];
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    out.push(
      { x: lerp(a.x, b.x, 0.25), y: lerp(a.y, b.y, 0.25), speed: lerp(a.speed, b.speed, 0.25), pressure: lerp(a.pressure, b.pressure, 0.25), keep: false },
      { x: lerp(a.x, b.x, 0.75), y: lerp(a.y, b.y, 0.75), speed: lerp(a.speed, b.speed, 0.75), pressure: lerp(a.pressure, b.pressure, 0.75), keep: false },
    );
  }
  out.push(samples[samples.length - 1]);
  return out;
}

/** Insert interpolated samples so no segment is longer than maxStep. */
function resample(samples: Sample[], maxStep: number): Sample[] {
  if (samples.length < 2) return samples;
  const out: Sample[] = [samples[0]];
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    const d = dist(a.x, a.y, b.x, b.y);
    const steps = Math.floor(d / maxStep);
    for (let s = 1; s <= steps; s++) {
      const t = s / (steps + 1);
      out.push({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), speed: lerp(a.speed, b.speed, t), pressure: lerp(a.pressure, b.pressure, t), keep: false });
    }
    out.push(b);
  }
  return out;
}

/** Douglas-Peucker over outline points, anchors preserved. */
function simplifyOutline(points: Array<[number, number]>, epsilon: number): Array<[number, number]> {
  if (points.length <= 4) return points;
  const kept = new Uint8Array(points.length);
  kept[0] = 1;
  kept[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop() as [number, number];
    if (b - a < 2) continue;
    let maxDist = -1;
    let maxIdx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = perpendicularDistance(points[i][0], points[i][1], points[a][0], points[a][1], points[b][0], points[b][1]);
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }
    if (maxIdx > a && maxDist > epsilon) {
      kept[maxIdx] = 1;
      stack.push([a, maxIdx], [maxIdx, b]);
    }
  }
  return points.filter((_, i) => kept[i] === 1);
}

type Pt = { x: number; y: number };

function unitDir(a: Pt, b: Pt, fallback: Pt): Pt {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  return len < 1e-9 ? fallback : { x: dx / len, y: dy / len };
}

/** Arc points around a centre for a convex join, from normal nIn to nOut. */
function joinArc(p: Pt, nIn: Pt, nOut: Pt, r: number): Pt[] {
  const a1 = Math.atan2(nIn.y, nIn.x);
  let a2 = Math.atan2(nOut.y, nOut.x);
  while (a2 - a1 > Math.PI) a2 -= Math.PI * 2;
  while (a2 - a1 < -Math.PI) a2 += Math.PI * 2;
  const steps = Math.max(1, Math.ceil(Math.abs(a2 - a1) / 0.45));
  const out: Pt[] = [];
  for (let k = 1; k < steps; k++) {
    const a = a1 + ((a2 - a1) * k) / steps;
    out.push({ x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r });
  }
  return out;
}

/**
 * Outline one centreline run. At each sample the outside of a turn gets a
 * round arc and the inside trims to the offset intersection, so tight
 * turns never fold the outline inside-out. Ends get round caps.
 */
function outlineRun(run: CentreSample[]): number[] {
  const n = run.length;
  const dirs: Pt[] = [];
  for (let j = 0; j < n - 1; j++) {
    dirs.push(unitDir(run[j], run[j + 1], dirs[j - 1] ?? { x: 1, y: 0 }));
  }
  const segNormals: Pt[] = dirs.map((d) => ({ x: -d.y, y: d.x }));

  const buildSide = (sign: 1 | -1): Pt[] => {
    const pts: Pt[] = [];
    const off = (i: number, nrm: Pt) => ({ x: run[i].x + sign * nrm.x * (run[i].w / 2), y: run[i].y + sign * nrm.y * (run[i].w / 2) });
    pts.push(off(0, segNormals[0]));
    for (let i = 1; i < n - 1; i++) {
      const dIn = dirs[i - 1];
      const dOut = dirs[i];
      const cross = dIn.x * dOut.y - dIn.y * dOut.x;
      const r = run[i].w / 2;
      // cross > 0: the +normal side is concave (trim), the other arcs.
      const concave = sign === 1 ? cross > 0 : cross < 0;
      if (concave) {
        const s = sign;
        const p = run[i];
        const ax = p.x + s * segNormals[i - 1].x * r;
        const ay = p.y + s * segNormals[i - 1].y * r;
        const bx = p.x + s * segNormals[i].x * r;
        const by = p.y + s * segNormals[i].y * r;
        const det = dIn.x * -dOut.y - dIn.y * -dOut.x;
        if (Math.abs(det) < 1e-9) {
          pts.push({ x: (ax + bx) / 2, y: (ay + by) / 2 });
        } else {
          const t = ((bx - ax) * -dOut.y - (by - ay) * -dOut.x) / det;
          pts.push({ x: ax + dIn.x * t, y: ay + dIn.y * t });
        }
      } else {
        const v1 = { x: sign * segNormals[i - 1].x, y: sign * segNormals[i - 1].y };
        const v2 = { x: sign * segNormals[i].x, y: sign * segNormals[i].y };
        pts.push({ x: run[i].x + v1.x * r, y: run[i].y + v1.y * r });
        pts.push(...joinArc(run[i], v1, v2, r));
        pts.push({ x: run[i].x + v2.x * r, y: run[i].y + v2.y * r });
      }
    }
    pts.push(off(n - 1, segNormals[n - 2]));
    return pts;
  };

  const left = buildSide(1);
  const right = buildSide(-1);
  const poly: Pt[] = [...left];
  // Round cap at the far end.
  const endS = run[n - 1];
  const endD = dirs[n - 2];
  for (let k = 1; k < 5; k++) {
    const a = (k / 5) * Math.PI;
    const nx = Math.cos(a);
    const sy = Math.sin(a);
    poly.push({
      x: endS.x + (segNormals[n - 2].x * nx + endD.x * sy) * (endS.w / 2),
      y: endS.y + (segNormals[n - 2].y * nx + endD.y * sy) * (endS.w / 2),
    });
  }
  for (let i = right.length - 1; i >= 0; i--) poly.push(right[i]);
  // Round cap at the start.
  const startS = run[0];
  const startD = dirs[0];
  for (let k = 1; k < 5; k++) {
    const a = (k / 5) * Math.PI;
    const nx = Math.cos(a);
    const sy = Math.sin(a);
    poly.push({
      x: startS.x + (-segNormals[0].x * nx - startD.x * sy) * (startS.w / 2),
      y: startS.y + (-segNormals[0].y * nx - startD.y * sy) * (startS.w / 2),
    });
  }
  // Simplify only substantial outlines; tiny flecks keep every point.
  let diag = 0;
  if (poly.length >= 16) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of poly) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    diag = Math.hypot(maxX - minX, maxY - minY);
  }
  // A whisper of simplification for storage size only: at this epsilon the
  // smooth render below cannot facet at zoom (the old 0.25 chord cut did).
  const simplified = diag > 0 ? simplifyOutline(poly.map((p) => [p.x, p.y] as [number, number]), Math.min(0.12, 0.04 + diag * 0.002)) : poly.map((p) => [p.x, p.y] as [number, number]);
  const flat: number[] = [];
  for (const [x, y] of simplified) flat.push(x, y);
  return flat;
}

function blobPolygon(pool: PoolInfo, angle: number): number[] {
  const seed = hash01(pool.x * 3.1 + pool.y * 7.7) * Math.PI * 2;
  const steps = 48;
  const flat: number[] = [];
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const r =
      pool.radius *
      (1 + 0.07 * Math.sin(3 * a + seed) + 0.04 * Math.sin(6 * a + seed * 1.7) + 0.02 * Math.sin(11 * a + seed * 0.6));
    // Gently elongated along the stroke, like ink gathering in the groove.
    const ex = Math.cos(a) * r * 1.28;
    const ey = Math.sin(a) * r * 0.92;
    flat.push(pool.x + ex * cosA - ey * sinA, pool.y + ex * sinA + ey * cosA);
  }
  return flat;
}

function dotPolygon(x: number, y: number, radius: number): number[] {
  const steps = 12;
  const flat: number[] = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    flat.push(x + Math.cos(a) * radius, y + Math.sin(a) * radius);
  }
  return flat;
}

type StillRun = { start: number; end: number; holdMs: number; x: number; y: number };

function findStillRuns(points: CapturedPoint[]): StillRun[] {
  const runs: StillRun[] = [];
  let start = 0;
  let sx = points[0].x;
  let sy = points[0].y;
  let count = 1;
  const flush = (end: number) => {
    const holdMs = points[end].t - points[start].t;
    if (holdMs >= POOL_HOLD_MS) {
      runs.push({ start, end, holdMs, x: sx / count, y: sy / count });
    }
  };
  for (let i = 1; i < points.length; i++) {
    const step = dist(points[i - 1].x, points[i - 1].y, points[i].x, points[i].y);
    if (step < 0.6) {
      sx += points[i].x;
      sy += points[i].y;
      count++;
    } else {
      flush(i - 1);
      start = i;
      sx = points[i].x;
      sy = points[i].y;
      count = 1;
    }
  }
  if (points.length > 0) flush(points.length - 1);
  return runs;
}

/**
 * One captured stroke (pointer down to lift) becomes outline polygons.
 * `startLoad` is the ink on the nib at touchdown, 0..1 (1 freshly dipped).
 * Starved fast ends break into flying-white flecks; held-still points pool.
 */
export function strokeToPolygons(points: CapturedPoint[], startLoad = 1): StrokeResult {
  const clean = densifyPoints(
    points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.t)),
  );
  const load0 = clamp(startLoad, 0, 1);
  if (clean.length === 0) return { polygons: [], endInkLoad: load0, pools: [] };

  const usePressure = hasRealPressure(clean);
  const baseWidth = (i: number, speed: number): number => {
    if (usePressure) {
      const p = clamp(clean[i].pressure ?? 0.5, 0, 1);
      return lerp(MIN_WIDTH * 0.75, MAX_WIDTH, Math.pow(Math.max(p, 0.02), 0.75));
    }
    return speedToWidth(speed);
  };

  if (clean.length === 1) {
    const w = baseWidth(0, 0) * (0.45 + 0.55 * load0);
    return { polygons: [dotPolygon(clean[0].x, clean[0].y, Math.max(w / 2, 0.8))], endInkLoad: load0, pools: [] };
  }

  // Instantaneous speeds, forward then backward exponential smoothing so a
  // flick thins at both ends without jitter spikes.
  const rawSpeed: number[] = [0];
  for (let i = 1; i < clean.length; i++) {
    const dt = clean[i].t - clean[i - 1].t;
    const d = dist(clean[i - 1].x, clean[i - 1].y, clean[i].x, clean[i].y);
    rawSpeed.push(dt > 0 ? (d / dt) * 1000 : rawSpeed[i - 1]);
  }
  const smoothPass = (input: number[]): number[] => {
    const out: number[] = new Array(input.length);
    let acc = input[0];
    for (let i = 0; i < input.length; i++) {
      acc = lerp(acc, input[i], 0.4);
      out[i] = acc;
    }
    return out;
  };
  const fwd = smoothPass(rawSpeed);
  const bwd = smoothPass([...rawSpeed].reverse()).reverse();
  const speeds = rawSpeed.map((_, i) => (fwd[i] + bwd[i]) / 2);
  // Touchdown is a hesitation: the first point is nearly still, so the ink
  // lands wide. The lift drags a little slower than the body of the stroke.
  if (speeds.length >= 3) {
    speeds[0] = Math.min(speeds[0], speeds[1] * 0.4);
    speeds[speeds.length - 1] = Math.min(speeds[speeds.length - 1], speeds[speeds.length - 2] * 0.85);
  }

  // Ink load walk: distance drains, speed drains faster, stillness weeps.
  const loads: number[] = [load0];
  for (let i = 1; i < clean.length; i++) {
    const d = dist(clean[i - 1].x, clean[i - 1].y, clean[i].x, clean[i].y);
    const dt = Math.max(clean[i].t - clean[i - 1].t, 0);
    const speedNorm = clamp(speeds[i] / 330, 0, 1);
    let drain = (d / INK_RANGE) * (1 + 1.2 * speedNorm);
    if (d < 0.6) drain += dt * 0.00012;
    loads.push(clamp(loads[i - 1] - drain, 0.02, 1));
  }
  const endInkLoad = loads[loads.length - 1];

  // Pools: held-still runs at or past the threshold.
  const stillRuns = findStillRuns(clean);
  const pools: PoolInfo[] = stillRuns.map((run) => {
    const loadAtPool = loads[run.start];
    const beyond = run.holdMs - POOL_HOLD_MS;
    const grown = 3.0 + (baseWidth(run.start, speeds[run.start]) / 2) * 0.55 + 3.2 * (1 - Math.exp(-beyond / 600));
    return {
      x: run.x,
      y: run.y,
      radius: clamp(grown, 2, POOL_MAX_RADIUS) * (0.45 + 0.55 * loadAtPool),
      holdMs: run.holdMs,
    };
  });
  const poolStartIdx = new Set(stillRuns.map((r) => r.start));
  // Direction the stroke travels through each pool, for the blot's grain.
  const poolAngles = stillRuns.map((run) => {
    const before = clean[Math.max(0, run.start - 1)];
    const after = clean[Math.min(clean.length - 1, run.end + 1)];
    const dx = after.x - before.x;
    const dy = after.y - before.y;
    return dx === 0 && dy === 0 ? 0 : Math.atan2(dy, dx);
  });

  // Centreline geometry first: collapse near-duplicates (held-still runs
  // become one sample), simplify, soften. Width and load are computed on
  // this final centreline below, so simplification cannot flatten the
  // drain curve along a straight fast stroke.
  let samples: Sample[] = clean.map((p, i) => ({
    x: p.x,
    y: p.y,
    speed: speeds[i],
    pressure: typeof p.pressure === "number" && Number.isFinite(p.pressure) ? p.pressure : 0.5,
    keep: poolStartIdx.has(i),
  }));
  const collapsed: Sample[] = [];
  for (const s of samples) {
    const last = collapsed[collapsed.length - 1];
    if (last && !s.keep && dist(last.x, last.y, s.x, s.y) < 0.35) continue;
    collapsed.push(s);
  }
  samples = resample(collapsed, DENSIFY_MAX_STEP);
  samples = simplifySamples(samples, 0.55);
  samples = chaikin(samples);
  samples = chaikin(samples);
  samples = chaikin(samples);
  samples = resample(samples, DENSIFY_MAX_STEP);
  samples = chaikin(samples);
  samples = resample(samples, DENSIFY_MAX_STEP);

  // Arc positions for load, gaps and pool ordering.
  const arcs: number[] = [0];
  for (let i = 1; i < samples.length; i++) {
    arcs.push(arcs[i - 1] + dist(samples[i - 1].x, samples[i - 1].y, samples[i].x, samples[i].y));
  }

  // Ink load along the final centreline: distance drains, speed faster,
  // and each pool weeps a little extra where it gathers.
  const poolSamples = pools.map((pool) => {
    let best = 0;
    let bestD = Infinity;
    samples.forEach((s, i) => {
      const d = dist(s.x, s.y, pool.x, pool.y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  });
  const centreLoads: number[] = [load0];
  for (let i = 1; i < samples.length; i++) {
    const d = arcs[i] - arcs[i - 1];
    const speedNorm = clamp(((samples[i - 1].speed + samples[i].speed) / 2) / 330, 0, 1);
    let drain = (d / INK_RANGE) * (1 + 1.2 * speedNorm);
    const pi = poolSamples.indexOf(i - 1);
    if (pi >= 0) drain += pools[pi].holdMs * 0.00012;
    centreLoads.push(clamp(centreLoads[i - 1] - drain, 0.02, 1));
  }

  // Widths on the final centreline: pen pressure or velocity, thinned as
  // ink starves, lightly smoothed, swollen into each pool.
  let centre: CentreSample[] = samples.map((s, i) => {
    const base = usePressure
      ? lerp(MIN_WIDTH * 0.75, MAX_WIDTH, Math.pow(Math.max(clamp(s.pressure, 0, 1), 0.02), 0.75))
      : speedToWidth(s.speed);
    return {
      ...s,
      load: centreLoads[i],
      w: Math.max(base * (0.45 + 0.55 * centreLoads[i]), MIN_WIDTH * 0.55),
    };
  });
  if (centre.length > 2) {
    const ws = centre.map((s) => s.w);
    centre = centre.map((s, i) => {
      if (i === 0 || i === centre.length - 1) return s;
      return { ...s, w: ws[i - 1] * 0.25 + ws[i] * 0.5 + ws[i + 1] * 0.25 };
    });
  }
  pools.forEach((pool, pi) => {
    const centreArc = arcs[poolSamples[pi]] ?? 0;
    const target = pool.radius * 1.45;
    centre = centre.map((s, i) => {
      const dArc = Math.abs(arcs[i] - centreArc);
      if (dArc > 7) return s;
      const fall = Math.cos((dArc / 7) * (Math.PI / 2));
      return { ...s, w: lerp(s.w, Math.max(s.w, target), fall * fall * 0.8) };
    });
  });
  // A brush cannot change width in a step: clamp the gradient so tight
  // turns do not fold the outline inside-out, then taper the lift.
  if (centre.length > 1) {
    const ws = centre.map((s) => s.w);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < ws.length; i++) ws[i] = clamp(ws[i], ws[i - 1] - 1.1, ws[i - 1] + 1.1);
      for (let i = ws.length - 2; i >= 0; i--) ws[i] = clamp(ws[i], ws[i + 1] - 1.1, ws[i + 1] + 1.1);
    }
    const totalArc = arcs[arcs.length - 1] ?? 0;
    centre = centre.map((s, i) => {
      const fromEnd = totalArc - (arcs[i] ?? 0);
      const taper = fromEnd >= 12 ? 1 : 0.55 + 0.45 * (fromEnd / 12);
      return { ...s, w: ws[i] * taper };
    });
  }

  // Starved and fast segments drop out as flying white, deterministically.
  const segmentKept: boolean[] = [];
  for (let i = 0; i < centre.length - 1; i++) {
    const a = centre[i];
    const b = centre[i + 1];
    const load = (a.load + b.load) / 2;
    const speed = (a.speed + b.speed) / 2;
    let keepProb = 1;
    if (load < 0.32 && speed > 150) {
      keepProb = clamp((load / 0.32) * 0.55 + 0.3 * (1 - clamp(speed / 330, 0, 1)), 0.06, 0.8);
    }
    if (load < 0.08 && speed > 90) keepProb = Math.min(keepProb, 0.18);
    segmentKept.push(hash01(arcs[i] * 0.37 + clean[0].x * 0.13 + clean[0].y * 0.29) < keepProb);
  }

  type Item = { arc: number; poly: number[] };
  const items: Item[] = [];
  let runStart = -1;
  const flushRun = (endExclusive: number) => {
    if (runStart < 0) return;
    const run = centre.slice(runStart, endExclusive);
    const length = arcs[endExclusive - 1] - arcs[runStart];
    if (run.length >= 2 && length >= 0.8) {
      items.push({ arc: arcs[runStart], poly: outlineRun(run) });
    }
    runStart = -1;
  };
  for (let i = 0; i < segmentKept.length; i++) {
    if (segmentKept[i]) {
      if (runStart < 0) runStart = i;
    } else {
      flushRun(i + 1);
    }
  }
  flushRun(centre.length);

  pools.forEach((pool, pi) => {
    items.push({ arc: arcs[poolSamples[pi]] ?? 0, poly: blobPolygon(pool, poolAngles[pi] ?? 0) });
  });

  items.sort((a, b) => a.arc - b.arc);
  return { polygons: items.map((it) => it.poly), endInkLoad: centreLoads[centreLoads.length - 1] ?? endInkLoad, pools };
}

const quantise = (v: number) => Math.round(v * 10) / 10;

/** Flattened polygons to an SVG points attribute string. */
export function polygonPoints(poly: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i + 1 < poly.length; i += 2) {
    parts.push(`${Math.round(poly[i] * 100) / 100},${Math.round(poly[i + 1] * 100) / 100}`);
  }
  return parts.join(" ");
}

const pathNum = (v: number): string => `${Math.round(v * 100) / 100}`;

/**
 * One flattened outline polygon to a smooth closed SVG path: quadratic
 * Beziers through successive edge midpoints, with each stored vertex as
 * the control point. The curve passes through every edge midpoint and
 * never cuts a straight chord between vertices, so a zoomed edge stays
 * round instead of faceted. A closing duplicate vertex is dropped.
 */
export function polygonToSmoothPath(poly: number[]): string {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i + 1 < poly.length; i += 2) {
    pts.push([poly[i], poly[i + 1]]);
  }
  if (
    pts.length > 3 &&
    pts[0][0] === pts[pts.length - 1][0] &&
    pts[0][1] === pts[pts.length - 1][1]
  ) {
    pts.pop();
  }
  if (pts.length < 3) return "";
  const mid = (a: [number, number], b: [number, number]): string =>
    `${pathNum((a[0] + b[0]) / 2)} ${pathNum((a[1] + b[1]) / 2)}`;
  const parts: string[] = [`M${mid(pts[pts.length - 1], pts[0])}`];
  for (let i = 0; i < pts.length; i++) {
    const vertex = pts[i];
    const next = pts[(i + 1) % pts.length];
    parts.push(`Q${pathNum(vertex[0])} ${pathNum(vertex[1])} ${mid(vertex, next)}`);
  }
  parts.push("Z");
  return parts.join(" ");
}

/** Flattened polygons to one SVG path of smooth closed subpaths. */
export function polygonsToPath(polys: number[][]): string {
  return polys.map((poly) => polygonToSmoothPath(poly)).filter(Boolean).join(" ");
}

export type BBox = { minX: number; minY: number; maxX: number; maxY: number };

export function polygonsBBox(polys: number[][]): BBox | null {
  let found = false;
  const box: BBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const poly of polys) {
    for (let i = 0; i + 1 < poly.length; i += 2) {
      found = true;
      box.minX = Math.min(box.minX, poly[i]);
      box.maxX = Math.max(box.maxX, poly[i]);
      box.minY = Math.min(box.minY, poly[i + 1]);
      box.maxY = Math.max(box.maxY, poly[i + 1]);
    }
  }
  return found ? box : null;
}

export function pointsBBox(strokes: CapturedPoint[][]): BBox | null {
  const pts = strokes.flat();
  if (pts.length === 0) return null;
  const box: BBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of pts) {
    box.minX = Math.min(box.minX, p.x);
    box.maxX = Math.max(box.maxX, p.x);
    box.minY = Math.min(box.minY, p.y);
    box.maxY = Math.max(box.maxY, p.y);
  }
  return box;
}

/**
 * Minimum-size rule: an accidental tap or dot is not a hand mark. A wide
 * flourish or a tall narrow sign both count; ink width alone does not.
 */
export function isMeaningfulMark(strokes: CapturedPoint[][]): boolean {
  const box = pointsBBox(strokes);
  if (box === null) return false;
  const w = box.maxX - box.minX;
  const h = box.maxY - box.minY;
  return (w >= 16 && h >= 4) || (h >= 16 && w >= 4);
}

export function strokeDurationMs(points: CapturedPoint[]): number {
  if (points.length < 2) return 0;
  return Math.max(0, points[points.length - 1].t - points[0].t);
}

/**
 * Stored-mark bounds, mirroring the server guard in
 * `src/lib/handmarks/validate.ts` (and its sim copy). `buildHandMark`
 * guarantees every mark it returns sits inside them, so a mark the pad
 * lets the writer finish always validates: at most six stored strokes
 * and at most 12 KB serialised, points clamped inside the box.
 */
export const MAX_STORED_STROKES = 6;
export const MAX_STORED_BYTES = 12 * 1024;

type PtTuple = [number, number];

function flatToPoints(poly: number[]): PtTuple[] {
  const pts: PtTuple[] = [];
  for (let i = 0; i + 1 < poly.length; i += 2) pts.push([poly[i], poly[i + 1]]);
  return pts;
}

function pointsToFlat(pts: PtTuple[]): number[] {
  const flat: number[] = [];
  for (const [x, y] of pts) flat.push(x, y);
  return flat;
}

function signedPolygonArea(pts: PtTuple[]): number {
  let acc = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    acc += x1 * y2 - x2 * y1;
  }
  return acc / 2;
}

function polygonAreaAbs(pts: PtTuple[]): number {
  return Math.abs(signedPolygonArea(pts));
}

/** Closest vertex pair between two point loops, or null when either is empty. */
function closestPair(a: PtTuple[], b: PtTuple[]): { i: number; j: number; d2: number } | null {
  if (a.length === 0 || b.length === 0) return null;
  let bi = 0;
  let bj = 0;
  let bd = Infinity;
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      const dx = a[i][0] - b[j][0];
      const dy = a[i][1] - b[j][1];
      const d2 = dx * dx + dy * dy;
      if (d2 < bd) {
        bd = d2;
        bi = i;
        bj = j;
      }
    }
  }
  return { i: bi, j: bj, d2: bd };
}

/**
 * Splice two outline loops into one at their closest vertices: the
 * merged loop pinches through a single shared point, so both shapes
 * fill as before and only a hairline wedge joins them. Used to fold
 * flying-white flecks and pool blotches back into their stroke when
 * the stored-stroke cap would otherwise be exceeded. Both loops keep
 * their winding, so nonzero fill covers both interiors.
 */
function mergeTwoPolygons(aIn: PtTuple[], bIn: PtTuple[]): PtTuple[] {
  // Stroke outlines and pool blotches wind in opposite directions;
  // splicing opposite windings would cancel where they overlap and
  // punch a hole, so match b's winding to a's first.
  const a = aIn;
  const b =
    signedPolygonArea(a) * signedPolygonArea(bIn) < 0 ? [...bIn].reverse() : bIn;
  const hit = closestPair(a, b);
  if (hit === null) return a.length > 0 ? a : b;
  const { i, j } = hit;
  return [
    ...a.slice(0, i + 1),
    ...b.slice(j),
    ...b.slice(0, j),
    a[i],
    ...a.slice(i + 1),
  ];
}

/** Serialised size of the mark as the validator measures it. */
function storedBytes(strokes: number[][]): number {
  return new TextEncoder().encode(
    JSON.stringify({ width: MARK_WIDTH, height: MARK_HEIGHT, strokes }),
  ).length;
}

/** Quantise to 0.1, clamp inside the mark box, drop consecutive duplicates. */
function quantiseClamp(pts: PtTuple[]): number[] {
  const out: number[] = [];
  for (const [x, y] of pts) {
    const qx = clamp(quantise(x), 0, MARK_WIDTH);
    const qy = clamp(quantise(y), 0, MARK_HEIGHT);
    const lx = out[out.length - 2];
    const ly = out[out.length - 1];
    if (out.length === 0 || lx !== qx || ly !== qy) out.push(qx, qy);
  }
  // Drop a closing duplicate left by quantisation.
  if (out.length > 4 && out[0] === out[out.length - 2] && out[1] === out[out.length - 1]) {
    out.pop();
    out.pop();
  }
  return out;
}

/**
 * Captured strokes to a stored mark: outline polygons normalised into the
 * mark box with a small margin, quantised to 0.1. Ink load carries across
 * strokes unless `startLoads` says the writer dipped between them.
 *
 * One drawn stroke can outline as several polygons (starved flecks, a
 * pool blotch), so the flattened list can exceed the stored-stroke cap
 * even when the pad allowed the drawing. When it would, polygons are
 * pinched back together — same-stroke fragments first, then the
 * closest pair across strokes — until the cap holds, and outlines are
 * simplified until the serialised size fits. Marks already inside both
 * bounds keep their exact previous form.
 */
export function buildHandMark(
  strokes: CapturedPoint[][],
  opts: { startLoad?: number; startLoads?: number[] } = {},
): { width: number; height: number; strokes: number[][] } {
  const attempt = (freshNib: boolean): number[][] => {
    let load = clamp(opts.startLoad ?? 1, 0, 1);
    const groups: PtTuple[][][] = [];
    strokes.forEach((pts, i) => {
      const start = freshNib
        ? 1
        : opts.startLoads?.[i] !== undefined
          ? clamp(opts.startLoads[i], 0, 1)
          : load;
      const result = strokeToPolygons(pts, start);
      load = result.endInkLoad;
      if (result.polygons.length > 0) {
        groups.push(result.polygons.map((poly) => flatToPoints(poly)));
      }
    });
    const total = () => groups.reduce((acc, g) => acc + g.length, 0);

    // Fold same-stroke fragments together until the cap holds. A pool
    // blotch overlaps its stroke, so its pinch is invisible; flecks
    // rejoin along the path they broke from.
    if (total() > MAX_STORED_STROKES) {
      for (let g = 0; g < groups.length && total() > MAX_STORED_STROKES; g++) {
        let acc = groups[g][0];
        for (let k = 1; k < groups[g].length; k++) {
          acc = mergeTwoPolygons(acc, groups[g][k]);
        }
        groups[g] = [acc];
      }
    }
    // More source strokes than the cap (typed initials run to nine
    // sub-strokes): pinch the closest pair across strokes instead.
    while (groups.length > MAX_STORED_STROKES) {
      let bestD2 = Infinity;
      let bestA = -1;
      let bestB = -1;
      for (let a = 0; a < groups.length; a++) {
        for (let b = a + 1; b < groups.length; b++) {
          const hit = closestPair(groups[a][0], groups[b][0]);
          if (hit !== null && hit.d2 < bestD2) {
            bestD2 = hit.d2;
            bestA = a;
            bestB = b;
          }
        }
      }
      if (bestA < 0) break;
      const merged = mergeTwoPolygons(groups[bestA][0], groups[bestB][0]);
      groups[bestA] = [merged];
      groups.splice(bestB, 1);
    }

    const flat = groups.flatMap((g) => g.map((pts) => pointsToFlat(pts)));
    const box = polygonsBBox(flat);
    if (box === null) return [];
    const bw = Math.max(box.maxX - box.minX, 0.001);
    const bh = Math.max(box.maxY - box.minY, 0.001);
    const margin = 4;
    const scale = Math.min((MARK_WIDTH - margin * 2) / bw, (MARK_HEIGHT - margin * 2) / bh);
    const tx = (MARK_WIDTH - bw * scale) / 2 - box.minX * scale;
    const ty = (MARK_HEIGHT - bh * scale) / 2 - box.minY * scale;
    let stored = flat
      .map((poly) =>
        quantiseClamp(
          flatToPoints(poly).map(([x, y]): PtTuple => [x * scale + tx, y * scale + ty]),
        ),
      )
      .filter((poly) => poly.length >= 6);

    // Serialised-size budget: simplify harder, then shed the smallest
    // strokes, then decimate. Each step strictly shrinks the mark, and
    // a three-point stroke is a few dozen bytes, so this terminates
    // inside the cap whenever any stroke survives.
    if (stored.length > 0 && storedBytes(stored) > MAX_STORED_BYTES) {
      for (const epsilon of [0.4, 0.8, 1.6, 3.2, 6.4, 12.8]) {
        stored = stored
          .map((poly) => quantiseClamp(simplifyOutline(flatToPoints(poly), epsilon)))
          .filter((poly) => poly.length >= 6);
        if (stored.length === 0 || storedBytes(stored) <= MAX_STORED_BYTES) break;
      }
    }
    while (stored.length > 1 && storedBytes(stored) > MAX_STORED_BYTES) {
      let smallest = 0;
      let smallestArea = Infinity;
      stored.forEach((poly, i) => {
        const area = polygonAreaAbs(flatToPoints(poly));
        if (area < smallestArea) {
          smallestArea = area;
          smallest = i;
        }
      });
      stored.splice(smallest, 1);
    }
    while (stored.length > 0 && storedBytes(stored) > MAX_STORED_BYTES) {
      let largest = -1;
      let largestCount = 0;
      stored.forEach((poly, i) => {
        const count = poly.length / 2;
        if (count > largestCount) {
          largestCount = count;
          largest = i;
        }
      });
      if (largest < 0 || largestCount <= 4) break;
      const pts = flatToPoints(stored[largest]);
      stored[largest] = quantiseClamp(pts.filter((_, i) => i % 2 === 0));
      if (stored[largest].length < 6) stored.splice(largest, 1);
    }
    return stored;
  };

  let stored = attempt(false);
  // A starved nib can outline to nothing at all; a fresh dip cannot.
  if (stored.length === 0 && strokes.some((s) => s.length >= 2)) {
    stored = attempt(true);
  }
  return { width: MARK_WIDTH, height: MARK_HEIGHT, strokes: stored };
}
