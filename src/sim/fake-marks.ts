// Procedural hand marks for fake writers, generated deterministically from
// the pen name: the same name always draws the same mark. Deleted with
// src/sim one day.
import type { HandMark } from "@/domain/types";

export const FAKE_MARK_WIDTH = 200;
export const FAKE_MARK_HEIGHT = 70;

/** Share of writers who have a hand mark at all (about 70%). */
const FAKE_MARK_SHARE = 0.7;

const FAKE_MARK_CREATED_AT = "2026-01-15T12:00:00.000Z";

/** FNV-1a hash, for stable per-writer randomness. */
function hashSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Small deterministic PRNG (mulberry32) seeded from the writer's name. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

type Point = { x: number; y: number };

function quantise(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * A smooth wandering centreline: like quick handwriting with loops and
 * garlands, or a small looped doodle, depending on the draw.
 */
function centreline(rand: () => number): Point[] {
  const points: Point[] = [];
  if (rand() < 0.35) {
    // A looped doodle: a flattened spiral-ish scribble with an exit tail.
    const cx = 55 + rand() * 50;
    const cy = 22 + rand() * 10;
    const baseRadius = 9 + rand() * 9;
    const turns = 1.4 + rand() * 1.1;
    const steps = 22 + Math.floor(rand() * 12);
    const theta0 = rand() * Math.PI * 2;
    const wobbleFreq = 1.5 + rand() * 2.5;
    const wobblePhase = rand() * Math.PI * 2;
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const theta = theta0 + t * turns * Math.PI * 2;
      const radius = baseRadius * (0.78 + 0.34 * Math.sin(t * wobbleFreq * Math.PI * 2 + wobblePhase));
      points.push({
        x: cx + Math.cos(theta) * radius * 1.5,
        y: cy + Math.sin(theta) * radius * 0.72,
      });
    }
    // Short tail leaving the loop, like a flourish ending a signature.
    let { x, y } = points[points.length - 1] ?? { x: cx, y: cy };
    let heading = theta0 + turns * Math.PI * 2 + Math.PI / 2;
    for (let i = 0; i < 5; i += 1) {
      heading += (rand() - 0.5) * 0.5;
      x += Math.cos(heading) * (3 + rand() * 2);
      y += Math.sin(heading) * (3 + rand() * 2) * 0.7;
      points.push({ x, y });
    }
    return points;
  }
  // Handwriting-like garland: rightward wandering with a springy baseline,
  // an occasional tall rise and the odd tight loop.
  const steps = 26 + Math.floor(rand() * 20);
  const baseY = 20 + rand() * 14;
  let x = rand() * 8;
  let y = baseY + (rand() - 0.5) * 8;
  let heading = (rand() - 0.5) * 0.5;
  // Steps until a loop or rise starts (-1: never), and steps left in one.
  let loopIn = rand() < 0.6 ? 4 + Math.floor(rand() * 10) : -1;
  let loopLeft = 0;
  let riseIn = rand() < 0.45 ? 3 + Math.floor(rand() * 10) : -1;
  let riseLeft = 0;
  points.push({ x, y });
  for (let i = 0; i < steps; i += 1) {
    const stepLen = 2.8 + rand() * 2.2;
    if (loopLeft === 0 && loopIn === 0) {
      loopLeft = 7;
    }
    if (loopLeft === 0 && riseLeft === 0 && riseIn === 0) {
      riseLeft = 3 + Math.floor(rand() * 3);
    }
    if (loopLeft > 0) {
      heading += (Math.PI * 2) / 7 + (rand() - 0.5) * 0.25;
      loopLeft -= 1;
      if (loopLeft === 0) {
        loopIn = rand() < 0.3 ? 6 + Math.floor(rand() * 10) : -1;
      }
    } else if (riseLeft > 0) {
      heading += (-1.05 - heading) * 0.45 + (rand() - 0.5) * 0.3;
      riseLeft -= 1;
      if (riseLeft === 0) {
        riseIn = rand() < 0.25 ? 5 + Math.floor(rand() * 10) : -1;
      }
    } else {
      heading =
        heading * 0.88 +
        (rand() - 0.5) * 1.0 +
        Math.max(-0.35, Math.min(0.35, (baseY - y) * 0.03));
    }
    x += Math.cos(heading) * stepLen;
    y += Math.sin(heading) * stepLen;
    points.push({ x, y });
    if (loopLeft === 0 && loopIn > 0) loopIn -= 1;
    if (riseLeft === 0 && riseIn > 0) riseIn -= 1;
  }
  return points;
}

/**
 * One Chaikin corner-cutting pass: smooths the wander without
 * straightening character, and keeps the outline light enough to store.
 */
function smooth(points: Point[]): Point[] {
  let current = points;
  for (let pass = 0; pass < 1; pass += 1) {
    if (current.length < 3) return current;
    const next: Point[] = [current[0] as Point];
    for (let i = 0; i < current.length - 1; i += 1) {
      const a = current[i] as Point;
      const b = current[i + 1] as Point;
      next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      next.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    next.push(current[current.length - 1] as Point);
    current = next;
  }
  return current;
}

/**
 * Variable-width outline of one centreline: slower, curvier parts (sharp
 * turns) draw thicker, like ink pooling where the hand hesitates; the ends
 * taper in and out.
 */
function outline(points: Point[], baseWidth: number): Point[] {
  const count = points.length;
  if (count < 2) return [...points];
  const widths: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const prev = points[Math.max(0, i - 1)] as Point;
    const here = points[i] as Point;
    const next = points[Math.min(count - 1, i + 1)] as Point;
    const inX = here.x - prev.x;
    const inY = here.y - prev.y;
    const outX = next.x - here.x;
    const outY = next.y - here.y;
    const inLen = Math.hypot(inX, inY);
    const outLen = Math.hypot(outX, outY);
    let turn = 0;
    if (inLen > 0 && outLen > 0) {
      const cos = Math.max(-1, Math.min(1, (inX * outX + inY * outY) / (inLen * outLen)));
      turn = Math.acos(cos);
    }
    const edge = Math.min(i, count - 1 - i);
    const taper = Math.max(0.3, Math.min(1, edge / Math.max(1, count * 0.18)));
    const curvy = Math.min(1, turn / 1.1);
    widths.push(baseWidth * (0.15 + taper) * (0.55 + 0.85 * curvy));
  }
  const left: Point[] = [];
  const right: Point[] = [];
  for (let i = 0; i < count; i += 1) {
    const prev = points[Math.max(0, i - 1)] as Point;
    const here = points[i] as Point;
    const next = points[Math.min(count - 1, i + 1)] as Point;
    let dx = next.x - prev.x;
    let dy = next.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (len === 0) {
      dx = 1;
      dy = 0;
    } else {
      dx /= len;
      dy /= len;
    }
    const half = (widths[i] ?? baseWidth) / 2;
    left.push({ x: here.x - dy * half, y: here.y + dx * half });
    right.push({ x: here.x + dy * half, y: here.y - dx * half });
  }
  return [...left, ...right.reverse()];
}

function slugFor(penName: string): string {
  const slug = penName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "writer" : slug;
}

/**
 * The fake writer's hand mark, or null for the roughly 30% of writers who
 * never drew one. Fully deterministic from the pen name.
 */
export function fakeHandMarkFor(penName: string): HandMark | null {
  const seed = hashSeed(`fake-mark:${penName}`);
  if ((seed % 1000) / 1000 >= FAKE_MARK_SHARE) {
    return null;
  }
  const rand = mulberry32(seed);
  const strokeCount = 1 + Math.floor(rand() * 4);
  const rawStrokes: Point[][] = [];
  for (let stroke = 0; stroke < strokeCount; stroke += 1) {
    const line = smooth(centreline(rand));
    const baseWidth = 3.4 + rand() * 2.2;
    rawStrokes.push(outline(line, baseWidth));
  }
  // Normalise every stroke into the shared box, preserving aspect ratio.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of rawStrokes) {
    for (const point of stroke) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
  }
  const boxW = Math.max(0.001, maxX - minX);
  const boxH = Math.max(0.001, maxY - minY);
  const margin = 6;
  const scale = Math.min(
    (FAKE_MARK_WIDTH - margin * 2) / boxW,
    (FAKE_MARK_HEIGHT - margin * 2) / boxH,
  );
  const offsetX = (FAKE_MARK_WIDTH - boxW * scale) / 2 - minX * scale;
  const offsetY = (FAKE_MARK_HEIGHT - boxH * scale) / 2 - minY * scale;
  const strokes = rawStrokes.map((stroke) =>
    stroke.flatMap((point) => [
      quantise(Math.max(0, Math.min(FAKE_MARK_WIDTH, point.x * scale + offsetX))),
      quantise(Math.max(0, Math.min(FAKE_MARK_HEIGHT, point.y * scale + offsetY))),
    ]),
  );
  return {
    id: `handmark-fake-${slugFor(penName)}`,
    width: FAKE_MARK_WIDTH,
    height: FAKE_MARK_HEIGHT,
    strokes,
    createdAt: FAKE_MARK_CREATED_AT,
  };
}
