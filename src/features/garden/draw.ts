// Sumi ink drawing for the word garden: tapered strokes, washed petals,
// one vermilion accent. Colours arrive as token values read from the page
// at runtime; nothing here hard-codes a hue. Bottom plants settle in
// three shallow rows along the foot of the sheet, ground plants in two
// rows in the phone band, and narrow gutters shrink margin plants to
// small variants that still grow alongside the lines in view.
import { mulberry32, seedFromString, type Plant } from "./plants";
import {
  growBorderPlant,
  type BorderSpecies,
  type GrownBorderPlant,
} from "./grow/p8-border";

export type GardenPalette = {
  ink: string;
  seal: string;
  paper: string;
  rule: string;
};

export type GardenGeom = {
  /** sheet width and height in drawing pixels */
  w: number;
  h: number;
  /** text column edges and first-line top, in drawing pixels */
  textLeft: number;
  textRight: number;
  textTop: number;
  /** one wrapped line's height, drawing pixels */
  lh: number;
  /** drawing pixels per css pixel (export scale; 1 on the live sheet) */
  unit: number;
  /** plants keep their heads below this y (the printed postcard's header band) */
  topPad?: number;
  /** y of the text block's foot; foot plants never grow above it */
  textBottom?: number;
  /** true on the phone ground band canvas: ground plants draw small in two rows */
  ground?: boolean;
};

const GROW_MS = 1150;
const OPEN_MS = 1700;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function easeOutCubic(p: number): number {
  return 1 - Math.pow(1 - p, 3);
}

/** Growth 0..1 from the planting instant; restored plants (bornAt 0) are grown. */
export function growthOf(plant: Plant, now: number): number {
  if (plant.bornAt <= 0) {
    return 1;
  }
  return easeOutCubic(clamp01((now - plant.bornAt) / GROW_MS));
}

/** Bud opening 0..1: closed until openedAt lands, then a slow unfold. */
export function openingOf(plant: Plant, now: number, forceOpen: boolean): number {
  if (forceOpen) {
    return 1;
  }
  if (plant.openedAt === null) {
    return 0;
  }
  if (plant.openedAt <= 0) {
    return 1;
  }
  return easeOutCubic(clamp01((now - plant.openedAt) / OPEN_MS));
}

function footBase(
  plant: Plant,
  geom: GardenGeom,
  rows: number,
  rowH: number,
  padBottom: number,
): { x: number; y: number } {
  const u = geom.unit;
  const x = Math.min(geom.w - 14 * u, Math.max(14 * u, plant.fracX * geom.w));
  const row = plant.seed % rows;
  return { x, y: geom.h - padBottom * u - row * rowH * u };
}

function bottomBase(plant: Plant, geom: GardenGeom): { x: number; y: number } {
  return footBase(plant, geom, 3, 13, 30);
}

function groundBase(plant: Plant, geom: GardenGeom): { x: number; y: number } {
  // One soil line for the whole band: every plant sits its roots on the
  // same ground (drawPlant raises each base by its own root length), so
  // the band reads as one composed border, not scattered rows.
  return footBase(plant, geom, 1, 0, 14);
}

/** A gutter under this width cannot hold even a small plant; the foot takes it. */
const MIN_GUTTER = 18;

/** Where a plant sits: margin plants hug the text edge first, bottom plants the sheet foot. */
export function plantBase(plant: Plant, geom: GardenGeom): { x: number; y: number } {
  const u = geom.unit;
  if (plant.side === "bottom") {
    return bottomBase(plant, geom);
  }
  if (plant.side === "ground") {
    return geom.ground === true ? groundBase(plant, geom) : bottomBase(plant, geom);
  }
  const y = geom.textTop + (plant.line + plant.frac) * geom.lh + geom.lh * 0.58;
  if (plant.side === "left") {
    // A phone gutter (20-24px) still holds ink: small plants grow
    // alongside the lines in view. Only a sliver gives way to the foot.
    if (geom.textLeft < MIN_GUTTER * u) {
      return bottomBase(plant, geom);
    }
    const narrowGutter = geom.textLeft < 44 * u;
    if (narrowGutter) {
      // Bases spread across the gutter instead of filing along the
      // sheet edge, so margins feel grown rather than ruled.
      const spread = Math.max(6 * u, geom.textLeft - 13 * u);
      const x = Math.min(
        geom.textLeft - 7 * u,
        Math.max(6 * u, geom.textLeft - 7 * u - plant.fracX * spread),
      );
      return { x, y };
    }
    const zone = Math.max(8 * u, geom.textLeft - 16 * u);
    const x = Math.max(15 * u, geom.textLeft - 9 * u - plant.fracX * zone);
    return { x, y };
  }
  if (geom.w - geom.textRight < MIN_GUTTER * u) {
    return bottomBase(plant, geom);
  }
  const narrowGutter = geom.w - geom.textRight < 44 * u;
  if (narrowGutter) {
    const spread = Math.max(6 * u, geom.w - geom.textRight - 13 * u);
    const x = Math.max(
      geom.textRight + 7 * u,
      Math.min(geom.w - 6 * u, geom.textRight + 7 * u + plant.fracX * spread),
    );
    return { x, y };
  }
  const zone = Math.max(8 * u, geom.w - geom.textRight - 16 * u);
  const x = Math.min(geom.w - 15 * u, geom.textRight + 9 * u + plant.fracX * zone);
  return { x, y };
}

/**
 * Signed lean (drawing pixels) that settles a narrow-gutter head over
 * the middle of its gutter: bases near the sheet edge lean in toward
 * the text, bases near the text lean back, and the head with its spray
 * or petals always stays inside the gutter, never over a glyph and
 * never past the sheet edge. Wide margins keep their outward lean.
 */
export function marginHeadLean(plant: Plant, geom: GardenGeom, baseX: number, h: number): number {
  const u = geom.unit;
  if (plant.side !== "left" && plant.side !== "right") {
    return 0;
  }
  if (
    plant.kind !== "grass" &&
    plant.kind !== "seedhead" &&
    plant.kind !== "bud" &&
    plant.kind !== "flower"
  ) {
    return 0;
  }
  const gutterLo = plant.side === "left" ? 0 : geom.textRight;
  const gutterHi = plant.side === "left" ? geom.textLeft : geom.w;
  if (gutterHi - gutterLo >= 44 * u) {
    return 0;
  }
  const headHalf = h * 0.4;
  const center = (gutterLo + gutterHi) / 2;
  let lean = Math.min(h * 0.38, Math.max(-h * 0.38, center - baseX));
  const lo = gutterLo + 2 * u + headHalf - baseX;
  const hi = gutterHi - 2 * u - headHalf - baseX;
  if (lo <= hi) {
    lean = Math.min(hi, Math.max(lo, lean));
  } else {
    // Head wider than the gutter can hold: centre it and let the
    // petal cap in the small variants keep the bloom inside.
    lean = center - baseX;
  }
  return lean;
}

function withAlpha(ctx: CanvasRenderingContext2D, alpha: number, paint: () => void): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  paint();
  ctx.restore();
}

/** One tapered blade: a filled leaf shape from base to tip, bowing with the lean. */
function blade(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  len: number,
  width: number,
  lean: number,
  bend: number,
): void {
  const tipX = x + lean + bend * 0.55;
  const tipY = y - len;
  const c1x = x + lean * 0.25 + bend * 0.18;
  const c1y = y - len * 0.55;
  const c2x = x + lean * 0.2 + bend * 0.1;
  const c2y = y - len * 0.45;
  ctx.beginPath();
  ctx.moveTo(x - width / 2, y);
  ctx.quadraticCurveTo(c1x, c1y, tipX, tipY);
  ctx.quadraticCurveTo(c2x, c2y, x + width / 2, y);
  ctx.closePath();
  ctx.fill();
}

/** A stem with a whisper of S, drawn to the grown fraction of its height. */
function stemTo(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  height: number,
  lean: number,
  width: number,
): { tipX: number; tipY: number } {
  const midX = x + lean * 0.3;
  const midY = y - height * 0.55;
  const tipX = x + lean;
  const tipY = y - height;
  ctx.beginPath();
  ctx.moveTo(x - width / 2, y);
  ctx.quadraticCurveTo(midX - width / 2, midY, tipX - width * 0.22, tipY);
  ctx.lineTo(tipX + width * 0.22, tipY);
  ctx.quadraticCurveTo(midX + width / 2, midY, x + width / 2, y);
  ctx.closePath();
  ctx.fill();
  return { tipX, tipY };
}

function groundWash(ctx: CanvasRenderingContext2D, palette: GardenPalette, x: number, y: number, radius: number): void {
  withAlpha(ctx, 0.045, () => {
    ctx.fillStyle = palette.ink;
    ctx.beginPath();
    ctx.ellipse(x, y, radius, radius * 0.22, 0, 0, Math.PI * 2);
    ctx.fill();
  });
}

function drawGrass(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  x: number,
  y: number,
  h: number,
  rand: () => number,
  unit: number,
  inward = 0,
  small = false,
): void {
  groundWash(ctx, palette, x, y, h * 0.34);
  ctx.fillStyle = palette.ink;
  const blades = small ? 4 : 5;
  const width = 4.8 * unit * (small ? 0.72 : 1);
  for (let i = 0; i < blades; i += 1) {
    const spread = (i / (blades - 1) - 0.5) * 2;
    const len = h * (0.72 + rand() * 0.42);
    withAlpha(ctx, 0.66 + rand() * 0.26, () => {
      blade(
        ctx,
        x + spread * h * (small ? 0.12 : 0.16),
        y,
        len,
        width,
        spread * h * (small ? 0.26 : 0.34) + inward,
        (rand() - 0.5) * h * (small ? 0.16 : 0.22),
      );
    });
  }
}

function drawSprout(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  x: number,
  y: number,
  h: number,
  dir: number,
  rand: () => number,
  unit: number,
  small = false,
): void {
  ctx.fillStyle = palette.ink;
  // At phone size the leaves narrow and fold in a touch, so a sprout
  // stays a sprout instead of a chunky crown.
  const wScale = small ? 0.62 : 1;
  const fan = small ? 0.42 : 0.5;
  withAlpha(ctx, 0.84, () => {
    // three broad leaves from one ground point: a small fan, tallest in the middle
    blade(ctx, x - h * 0.14, y, h * 1.02, 5.8 * unit * wScale, -h * fan, -h * 0.16);
    blade(ctx, x, y, h * 1.3, 6.2 * unit * wScale, dir * h * 0.12, dir * h * 0.05);
    blade(ctx, x + h * 0.14, y, h * 0.98, 5.4 * unit * wScale, h * fan, h * 0.16);
  });
}

function drawSeedhead(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  x: number,
  y: number,
  h: number,
  dir: number,
  rand: () => number,
  unit: number,
  inward = 0,
  small = false,
): void {
  groundWash(ctx, palette, x, y, h * 0.2);
  let lean = dir * h * (0.08 + rand() * 0.28) + (rand() - 0.5) * h * 0.1;
  if (inward !== 0) {
    lean = lean * 0.2 + inward * 0.8;
  }
  ctx.fillStyle = palette.ink;
  let tip = { tipX: x, tipY: y };
  withAlpha(ctx, 0.84, () => {
    tip = stemTo(ctx, x, y, h, lean, 3 * unit);
  });
  // a millet spray: short branchlets fan from the tip, each ending in one seed dot
  const branchlets = 5;
  const ends: Array<{ spread: number; len: number; endX: number; endY: number }> = [];
  for (let i = 0; i < branchlets; i += 1) {
    const spread = (i / (branchlets - 1) - 0.5) * 1.7;
    const len = h * ((small ? 0.27 : 0.21) + rand() * 0.09) * (1 - Math.abs(spread) * 0.22);
    ends.push({
      spread,
      len,
      endX: tip.tipX + Math.sin(spread) * len + lean * 0.06,
      endY: tip.tipY - Math.cos(spread) * len,
    });
  }
  withAlpha(ctx, 0.6, () => {
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = Math.max(1, 1.3 * unit);
    ctx.lineCap = "round";
    for (const end of ends) {
      ctx.beginPath();
      ctx.moveTo(tip.tipX, tip.tipY);
      ctx.quadraticCurveTo(tip.tipX + Math.sin(end.spread) * end.len * 0.4, tip.tipY - end.len * 0.55, end.endX, end.endY);
      ctx.stroke();
    }
  });
  withAlpha(ctx, 0.8, () => {
    ctx.fillStyle = palette.ink;
    for (const end of ends) {
      ctx.beginPath();
      ctx.arc(end.endX, end.endY, 2.3 * unit, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  // one low leaf for company
  withAlpha(ctx, 0.62, () => {
    blade(ctx, x, y - h * 0.16, h * 0.36, 4.6 * unit, dir * h * 0.3, h * 0.08);
  });
}

/** One brush petal: a pointed leaf shape from the heart outward, no outline cage. */
function brushPetal(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  angle: number,
  len: number,
  wid: number,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(len * 0.45, -wid, len, 0);
  ctx.quadraticCurveTo(len * 0.45, wid, 0, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawBudFlower(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  plant: Plant,
  x: number,
  y: number,
  h: number,
  dir: number,
  open: number,
  rand: () => number,
  unit: number,
  inward = 0,
  small = false,
  phone = false,
): void {
  groundWash(ctx, palette, x, y, h * 0.2);
  let lean = dir * h * (0.08 + rand() * 0.3) + (rand() - 0.5) * h * 0.12;
  if (inward !== 0) {
    lean = lean * 0.2 + inward * 0.8;
  }
  ctx.fillStyle = palette.ink;
  let tip = { tipX: x, tipY: y };
  withAlpha(ctx, 0.84, () => {
    tip = stemTo(ctx, x, y, h, lean, 3 * unit);
  });
  withAlpha(ctx, 0.6, () => {
    blade(ctx, x, y - h * 0.2, h * 0.4, 5 * unit, dir * h * 0.34, h * 0.08);
  });
  const headR = h * (small ? 0.3 : 0.24) * (0.72 + open * 0.4);
  const cx = tip.tipX;
  const cy = tip.tipY - headR * 0.55;
  if (open < 0.45) {
    // closed bud: one teardrop, tip up, a seam line down its middle;
    // on a phone the rare accent bud is vermilion even while closed
    const redBud = plant.accent && phone;
    withAlpha(ctx, redBud ? 0.52 + open * 0.18 : 0.34 + open * 0.3, () => {
      ctx.fillStyle = redBud ? palette.seal : palette.ink;
      ctx.beginPath();
      ctx.ellipse(cx, cy, headR * (small ? 0.72 : 0.52), headR * 0.95, lean * 0.004, 0, Math.PI * 2);
      ctx.fill();
    });
    withAlpha(ctx, 0.5, () => {
      ctx.strokeStyle = palette.ink;
      ctx.lineWidth = Math.max(1, 1.1 * unit);
      ctx.beginPath();
      ctx.moveTo(cx - headR * 0.3, cy + headR * 0.6);
      ctx.quadraticCurveTo(cx - headR * 0.12, cy, cx + headR * 0.05, cy - headR * 0.8);
      ctx.stroke();
    });
    return;
  }
  // open flower: brush petals from a small heart, none alike; at small
  // scale the petals hold together, rounder and inkier, so the bloom
  // still reads in a phone gutter
  const petals = rand() < 0.5 ? 5 : 6;
  for (let i = 0; i < petals; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI * 2) / petals + (rand() - 0.5) * 0.3;
    const petalLen = small
      ? headR * (1.02 + rand() * 0.16)
      : headR * (1.25 + open * 0.55) * (0.8 + rand() * 0.4);
    withAlpha(ctx, 0.13 + open * 0.13 + (small ? 0.16 : 0), () => {
      ctx.fillStyle = palette.ink;
      brushPetal(ctx, cx, cy, angle, petalLen, petalLen * (small ? 0.5 : 0.42));
    });
    withAlpha(ctx, 0.16 + open * 0.14 + (small ? 0.14 : 0), () => {
      ctx.strokeStyle = palette.ink;
      ctx.lineWidth = Math.max(1, 1 * unit);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(petalLen * 0.08, 0);
      ctx.quadraticCurveTo(petalLen * 0.45, -petalLen * 0.42, petalLen, 0);
      ctx.stroke();
      ctx.restore();
    });
  }
  withAlpha(ctx, 0.88, () => {
    ctx.fillStyle = plant.accent ? palette.seal : palette.ink;
    ctx.beginPath();
    ctx.arc(cx, cy, small ? Math.max(2 * unit, headR * 0.26) : headR * 0.2, 0, Math.PI * 2);
    ctx.fill();
  });
}

function drawStone(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  x: number,
  y: number,
  size: number,
  rand: () => number,
  unit: number,
  stacked: boolean,
): void {
  const w = size * 1.85;
  const hgt = size * (stacked ? 0.7 : 1.05);
  const cy = y - hgt * 0.5;
  ctx.beginPath();
  const steps = 7;
  for (let i = 0; i <= steps; i += 1) {
    const a = (i / steps) * Math.PI * 2;
    const jitter = 0.82 + rand() * 0.3;
    const px = x + Math.cos(a) * w * 0.5 * jitter;
    const py = cy + Math.sin(a) * hgt * 0.5 * jitter;
    if (i === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  }
  ctx.closePath();
  withAlpha(ctx, 0.13, () => {
    ctx.fillStyle = palette.ink;
    ctx.fill();
  });
  withAlpha(ctx, 0.34, () => {
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = Math.max(1, 1.2 * unit);
    ctx.beginPath();
    ctx.ellipse(x, cy, w * 0.5, hgt * 0.5, 0, Math.PI * 0.12, Math.PI * 0.88);
    ctx.stroke();
  });
}

function drawPebbles(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  x: number,
  y: number,
  size: number,
  rand: () => number,
  unit: number,
): void {
  const spots: Array<[number, number, number]> = [
    [0, 0, 1],
    [size * 1.5, -size * 0.1, 0.66],
    [-size * 1.4, -size * 0.06, 0.5],
  ];
  for (const [dx, dy, s] of spots) {
    withAlpha(ctx, 0.16 + rand() * 0.08, () => {
      ctx.fillStyle = palette.ink;
      ctx.beginPath();
      ctx.ellipse(x + dx, y + dy, size * s, size * 0.55 * s, (rand() - 0.5) * 0.4, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  void unit;
}

/* ------------------------------------------------------------------ */
/* p8 planted border: a grown species plant, cached as a bitmap once   */
/* finished, vector-drawn while it grows, swaying gently as a whole.   */
/* ------------------------------------------------------------------ */

export type BorderDrawOptions = {
  x: number;
  y: number;
  /** drawing pixels per height unit */
  unitPx: number;
  growth?: number;
  open?: number;
  squashX?: number;
  /** radians, rotation about the base */
  sway?: number;
  /** epoch ms for the shared wind bend; undefined/0 turns it off (export, reduced motion) */
  windTime?: number;
};

function partProgress(order: number, growth: number): number {
  if (growth >= 1) return 1;
  return clamp01((growth - order * 0.72) / Math.max(0.12, 1 - order * 0.72));
}

type PtPx = { x: number; y: number };

/** Deterministic 0..1 hash for dry-brush breakup (stable across frames). */
function hash2(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Shared slow wind field (p4): sideways drift growing with height. */
function windOffsetPx(
  windTime: number | undefined,
  baseX: number,
  baseY: number,
  yFrac: number,
  unitPx: number,
): number {
  if (windTime === undefined || windTime === 0) {
    return 0;
  }
  const f = Math.pow(clamp01(yFrac), 1.6);
  const phase = windTime * 0.0011 + (baseX + baseY) * 0.012;
  return (Math.sin(phase) + 0.35 * Math.sin(phase * 2.63 + 1.3)) * unitPx * 0.045 * f;
}

/** Width profile along a leaf spine: ovate (broad near the base) or lanceolate. */
function leafProfile(t: number, blade: boolean): number {
  const shaped = blade ? Math.pow(t, 1.35) : Math.pow(t, 0.8);
  return Math.pow(Math.max(0, Math.sin(Math.PI * shaped)), blade ? 0.65 : 0.8);
}

/**
 * A translucent wash leaf (p4) along a curved spine: filled shape with a
 * tapered ink midrib. `e` is its growth reveal (0..1).
 */
function drawWashLeaf(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  bx: number,
  by: number,
  tx: number,
  ty: number,
  width: number,
  curve: number,
  alpha: number,
  blade: boolean,
  e: number,
  small: boolean,
): void {
  if (e <= 0.01) {
    return;
  }
  const dx = tx - bx;
  const dy = ty - by;
  const len = Math.max(0.001, Math.hypot(dx, dy));
  const cx = (bx + tx) / 2 + (-dy / len) * curve;
  const cy = (by + ty) / 2 + (dx / len) * curve;
  const samples = 7;
  const spine: PtPx[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const t = (i / samples) * e;
    const a = (1 - t) * (1 - t);
    const b = 2 * (1 - t) * t;
    const c = t * t;
    spine.push({ x: a * bx + b * cx + c * tx, y: a * by + b * cy + c * ty });
  }
  const maxHalf = ((width / 2) * 0.85 * (0.35 + 0.65 * e)) || 0.001;
  const halfAt = (i: number): number => {
    const t = i / samples;
    return Math.max(0, maxHalf * leafProfile(t / Math.max(e, 0.001) * e, blade) * (t <= 0 ? 0.25 : 1));
  };
  const left: PtPx[] = [];
  const right: PtPx[] = [];
  for (let i = 0; i < spine.length; i += 1) {
    const p = spine[i] as PtPx;
    const prev = spine[Math.max(0, i - 1)] as PtPx;
    const next = spine[Math.min(spine.length - 1, i + 1)] as PtPx;
    let ddx = next.x - prev.x;
    let ddy = next.y - prev.y;
    const m = Math.hypot(ddx, ddy) || 1;
    ddx /= m;
    ddy /= m;
    const w = halfAt(i);
    left.push({ x: p.x - ddy * w, y: p.y + ddx * w });
    right.push({ x: p.x + ddy * w, y: p.y - ddx * w });
  }
  const fillAlpha = Math.min(0.92, alpha * (small ? 0.55 : 0.38) * (0.45 + 0.55 * e));
  withAlpha(ctx, fillAlpha, () => {
    ctx.fillStyle = palette.ink;
    ctx.beginPath();
    ctx.moveTo((left[0] as PtPx).x, (left[0] as PtPx).y);
    for (let i = 1; i < left.length; i += 1) {
      ctx.lineTo((left[i] as PtPx).x, (left[i] as PtPx).y);
    }
    for (let i = right.length - 1; i >= 0; i -= 1) {
      ctx.lineTo((right[i] as PtPx).x, (right[i] as PtPx).y);
    }
    ctx.closePath();
    ctx.fill();
  });
  // tapered midrib: two strokes, thinner toward the tip
  const ribHalf = maxHalf * leafProfile(0.4, blade);
  if (ribHalf > 1.6 && e > 0.4) {
    withAlpha(ctx, Math.min(0.8, alpha * (small ? 0.32 : 0.42) * (0.4 + 0.6 * e)), () => {
      ctx.strokeStyle = palette.ink;
      ctx.lineCap = "round";
      const upto = Math.max(2, Math.floor(spine.length * 0.85));
      ctx.lineWidth = Math.max(0.7, ribHalf * 0.3);
      ctx.beginPath();
      for (let i = 0; i < upto; i += 1) {
        const p = spine[i] as PtPx;
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    });
  }
}

/**
 * A pressure-tapered brush stem (p4): variable-width quads along the
 * spine, ink pooling where the stroke starts, gentle dry-brush breakup
 * toward the tip of long strokes, small joint circles (0.6x, never beaded).
 */
function drawBrushStem(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  pts: Array<[number, number]>,
  wUnits: number,
  alpha: number,
  order: number,
  det: number,
  sx: (u: number, v: number) => number,
  sy: (u: number, v: number) => number,
  unitPx: number,
  stemLp: number,
): void {
  if (pts.length < 2 || stemLp <= 0) {
    return;
  }
  // subdivided pixel spine with per-sample arc position 0..1
  const spine: PtPx[] = [];
  const ts: number[] = [];
  let total = 0;
  const segLens: number[] = [];
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1] as [number, number];
    const b = pts[i] as [number, number];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) * unitPx;
    segLens.push(d);
    total += d;
  }
  if (total <= 0) {
    return;
  }
  let acc = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1] as [number, number];
    const b = pts[i] as [number, number];
    const d = segLens[i - 1] as number;
    const steps = Math.min(6, Math.max(1, Math.ceil(d / Math.max(4, unitPx * 0.09))));
    for (let s = i === 1 ? 0 : 1; s <= steps; s += 1) {
      const t = s / steps;
      const u = a[0] + (b[0] - a[0]) * t;
      const v = a[1] + (b[1] - a[1]) * t;
      spine.push({ x: sx(u, v), y: sy(u, v) });
      ts.push((acc + d * t) / total);
    }
    acc += d;
  }
  const longUnits = total / Math.max(1, unitPx);
  const budget = stemLp;
  ctx.fillStyle = palette.ink;
  for (let i = 0; i < spine.length - 1; i += 1) {
    const t0 = ts[i] as number;
    const t1 = ts[i + 1] as number;
    if (t0 >= budget) {
      break;
    }
    const p0 = spine[i] as PtPx;
    let p1 = spine[i + 1] as PtPx;
    let ta = t0;
    let tb = t1;
    if (tb > budget) {
      const f = budget <= t0 ? 0 : (budget - t0) / Math.max(0.0001, tb - t0);
      p1 = { x: p0.x + (p1.x - p0.x) * f, y: p0.y + (p1.y - p0.y) * f };
      tb = budget;
      ta = t0;
    }
    const halfAt = (t: number): number => {
      const pool = 1 + 0.24 * Math.exp(-t * 5.5);
      return Math.max(0.55, wUnits * unitPx * 0.5 * (1 - t * 0.55) * pool);
    };
    let wMul = 1;
    let a = alpha;
    if (longUnits > 0.55 && ta > 0.55) {
      const dryness = 0.5 * ((ta - 0.55) / 0.45);
      const h = hash2(det * 0.913 + i * 3.7, i * 1.31 + order * 91);
      if (h < dryness * 0.3) {
        continue;
      }
      a *= 1 - dryness * 0.45 * h;
      wMul *= 1 - dryness * 0.25 * h;
    }
    let dx = p1.x - p0.x;
    let dy = p1.y - p0.y;
    const m = Math.hypot(dx, dy) || 1;
    dx /= m;
    dy /= m;
    const w0 = halfAt(ta) * wMul;
    const w1 = halfAt(tb) * wMul;
    withAlpha(ctx, a, () => {
      ctx.beginPath();
      ctx.moveTo(p0.x - dy * w0, p0.y + dx * w0);
      ctx.lineTo(p1.x - dy * w1, p1.y + dx * w1);
      ctx.lineTo(p1.x + dy * w1, p1.y - dx * w1);
      ctx.lineTo(p0.x + dy * w0, p0.y - dx * w0);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.arc(p1.x, p1.y, w1 * 0.6, 0, Math.PI * 2);
      ctx.fill();
    });
  }
}

function drawGrownVector(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  grown: GrownBorderPlant,
  x: number,
  y: number,
  unitPx: number,
  growth: number,
  open: number,
  squashX: number,
  windTime?: number,
): void {
  const det = seedFromString(grown.word) % 997;
  const sx = (u: number, v: number) =>
    x + u * unitPx * squashX + windOffsetPx(windTime, x, y, grown.height > 0 ? v / grown.height : 0, unitPx);
  const sy = (_u: number, v: number) => y - v * unitPx;
  const isFlower = grown.species === "flower" || grown.species === "herb" || grown.species === "creeper";
  const small = unitPx < 42;
  for (const part of grown.parts) {
    const lp = partProgress(part.order, growth);
    if (lp <= 0.01 && part.type !== "wash") {
      continue;
    }
    switch (part.type) {
      case "wash": {
        withAlpha(ctx, part.alpha, () => {
          ctx.fillStyle = palette.ink;
          ctx.beginPath();
          ctx.ellipse(sx(part.x, part.y), sy(part.x, part.y), Math.max(1, part.rx * unitPx * squashX), Math.max(0.8, part.ry * unitPx), 0, 0, Math.PI * 2);
          ctx.fill();
        });
        break;
      }
      case "stem": {
        // stems lead the growth: the tip arrives well before the leaves
        const stemLp = growth >= 1 ? 1 : clamp01(growth * 1.35 - part.order * 0.25);
        void lp;
        drawBrushStem(ctx, palette, part.points, part.w, part.alpha, part.order, det, sx, sy, unitPx, stemLp);
        break;
      }
      case "leaf":
      case "blade": {
        const e = 1 - Math.pow(1 - lp, 2);
        drawWashLeaf(
          ctx,
          palette,
          sx(part.base[0], part.base[1]),
          sy(part.base[0], part.base[1]),
          sx(part.tip[0], part.tip[1]),
          sy(part.tip[0], part.tip[1]),
          part.width * unitPx * squashX,
          part.curve * unitPx,
          part.alpha,
          part.type === "blade",
          e,
          small,
        );
        break;
      }
      case "petal": {
        if (!isFlower || open < 0.45) break;
        const len = part.len * unitPx * (0.5 + 0.55 * open) * lp;
        const pcx = sx(part.cx, part.cy);
        const pcy = sy(part.cx, part.cy);
        withAlpha(ctx, part.alpha * (0.5 + 0.4 * open) * lp, () => {
          ctx.fillStyle = palette.ink;
          brushPetal(ctx, pcx, pcy, part.angle, len, part.wid * unitPx * (0.5 + 0.5 * open));
        });
        withAlpha(ctx, 0.2 * open * lp, () => {
          ctx.strokeStyle = palette.ink;
          ctx.lineWidth = Math.max(0.7, unitPx * 0.012);
          ctx.beginPath();
          ctx.moveTo(pcx, pcy);
          ctx.lineTo(pcx + Math.cos(part.angle) * len * 0.8, pcy + Math.sin(part.angle) * len * 0.8);
          ctx.stroke();
        });
        break;
      }
      case "bud": {
        if (!isFlower || open >= 0.62) break;
        const r = lp;
        const arrived = growth >= 1 ? 1 : clamp01((growth - 0.52) / 0.22);
        withAlpha(ctx, part.alpha * (0.4 + 0.6 * r) * arrived, () => {
          ctx.fillStyle = palette.ink;
          ctx.beginPath();
          ctx.ellipse(sx(part.cx, part.cy), sy(part.cx, part.cy), Math.max(0.8, part.rx * unitPx * (0.5 + 0.5 * r)), Math.max(1, part.ry * unitPx * r), part.lean, 0, Math.PI * 2);
          ctx.fill();
        });
        break;
      }
      case "bell": {
        withAlpha(ctx, part.alpha * (0.4 + 0.6 * lp), () => {
          ctx.fillStyle = palette.ink;
          const bx = sx(part.cx, part.cy);
          const by = sy(part.cx, part.cy);
          const rr = Math.max(0.8, part.r * unitPx);
          ctx.beginPath();
          ctx.moveTo(bx - rr * 0.55, by - rr * 1.1);
          ctx.quadraticCurveTo(bx, by - rr * 1.5, bx + rr * 0.55, by - rr * 1.1);
          ctx.quadraticCurveTo(bx + rr * 0.8, by + rr * 0.5, bx, by + rr * 0.55);
          ctx.quadraticCurveTo(bx - rr * 0.8, by + rr * 0.5, bx - rr * 0.55, by - rr * 1.1);
          ctx.closePath();
          ctx.fill();
        });
        break;
      }
      case "dot": {
        if (isFlower && part.order >= 0.72 && open < 0.45) break;
        withAlpha(ctx, part.alpha * (0.4 + 0.6 * lp), () => {
          ctx.fillStyle = part.seal ? palette.seal : palette.ink;
          ctx.beginPath();
          ctx.arc(sx(part.x, part.y), sy(part.x, part.y), Math.max(0.7, part.r * unitPx), 0, Math.PI * 2);
          ctx.fill();
        });
        break;
      }
    }
  }
}

/** Draw one grown border plant with ink on paper. Used by the specimen page and the garden cache. */
export function drawBorderPlant(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  grown: GrownBorderPlant,
  opts: BorderDrawOptions,
): void {
  const growth = opts.growth ?? 1;
  const open = opts.open ?? 1;
  const squashX = opts.squashX ?? 1;
  ctx.save();
  if (opts.sway) {
    ctx.translate(opts.x, opts.y);
    ctx.rotate(opts.sway);
    ctx.translate(-opts.x, -opts.y);
  }
  drawGrownVector(ctx, palette, grown, opts.x, opts.y, opts.unitPx, growth, open, squashX, opts.windTime);
  ctx.restore();
}

const bitmapCache = new Map<string, HTMLCanvasElement>();

function bitmapFor(
  grown: GrownBorderPlant,
  cacheWord: string,
  palette: GardenPalette,
  unitPx: number,
  squashX: number,
  openBucket: number,
): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const unitBucket = Math.round(unitPx / 4);
  const squashBucket = Math.round(squashX * 20);
  const key = `${cacheWord}|${unitBucket}|${squashBucket}|${openBucket}|${palette.ink}|${palette.seal}`;
  const hit = bitmapCache.get(key);
  if (hit) return hit;
  const pad = Math.max(6, unitPx * 0.24);
  const wPx = Math.max(2, grown.width * unitPx * squashX);
  const hPx = Math.max(2, grown.height * unitPx);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(wPx + pad * 2);
  canvas.height = Math.ceil(hPx + pad * 2);
  const cctx = canvas.getContext("2d");
  if (cctx === null) return null;
  drawGrownVector(cctx, palette, grown, pad + wPx / 2, pad + hPx, unitPx, 1, openBucket === 0 ? 0 : openBucket === 1 ? 0.5 : 1, squashX);
  if (bitmapCache.size > 260) {
    bitmapCache.clear();
  }
  bitmapCache.set(key, canvas);
  return canvas;
}

const grownCache = new Map<string, GrownBorderPlant>();

/** Grown geometry per plant (word + occurrence + species), cached (p4): 300 plants stay cheap. */
function grownForPlant(plant: Plant, forceSpecies?: BorderSpecies): GrownBorderPlant {
  const hasWord = typeof plant.word === "string" && plant.word.trim() !== "";
  const key = hasWord
    ? `${plant.word as string}#${plant.occurrence ?? 0}#${forceSpecies ?? plant.species ?? ""}`
    : `${plant.kind}-${plant.seed % 35}-${forceSpecies ?? ""}`;
  const hit = grownCache.get(key);
  if (hit !== undefined) {
    return hit;
  }
  const grown = hasWord
    ? growBorderPlant(plant.word as string, {
        occurrence: plant.occurrence ?? 0,
        forceSpecies: forceSpecies ?? (plant.species as BorderSpecies | undefined),
      })
    : growBorderPlant(`${plant.kind}${plant.seed % 7}`, {
        occurrence: plant.seed % 5,
        forceSpecies: forceSpecies ?? KIND_SPECIES[plant.kind] ?? "grass",
      });
  grownCache.set(key, grown);
  if (grownCache.size > 512) {
    const first = grownCache.keys().next().value;
    if (first !== undefined) {
      grownCache.delete(first);
    }
  }
  return grown;
}

/** Faint roots under the soil line (p9), very low alpha, beneath foot plants. */
function drawRoots(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  x: number,
  yBase: number,
  rootLen: number,
  seed: number,
  unit: number,
  growth: number,
): void {
  if (rootLen <= 0 || growth <= 0.05) {
    return;
  }
  const rand = mulberry32((seed ^ 0x9e37) >>> 0);
  ctx.lineCap = "round";
  for (let i = 0; i < 3; i += 1) {
    const off = (i - 1) * rootLen * 0.24;
    const len = rootLen * (i === 1 ? 1 : 0.6 + rand() * 0.22);
    const drift = (rand() - 0.5) * rootLen * 0.55;
    const mx = x + off + drift * 0.4;
    const my = yBase + len * 0.55;
    const ex = x + off + drift;
    const ey = yBase + len;
    const alpha = (i === 1 ? 0.17 : 0.12) * growth;
    withAlpha(ctx, alpha, () => {
      ctx.strokeStyle = palette.ink;
      ctx.lineWidth = Math.max(0.7, (i === 1 ? 1.15 : 0.8) * unit);
      ctx.beginPath();
      ctx.moveTo(x + off, yBase + 1);
      ctx.lineTo(mx, my);
      ctx.stroke();
      ctx.lineWidth = Math.max(0.6, 0.7 * unit);
      ctx.beginPath();
      ctx.moveTo(mx, my);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    });
  }
}

const KIND_SPECIES: Record<string, BorderSpecies> = {
  grass: "grass",
  sprout: "bush",
  seedhead: "reed",
  bud: "flower",
  flower: "flower",
};

/** Draw one plant at its grown fraction for `now`. `forceOpen` blooms buds (the printed postcard). */
export function drawPlant(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  plant: Plant,
  geom: GardenGeom,
  now: number,
  forceOpen: boolean,
): void {
  if (plant.kind === "stone" || plant.kind === "pebbles") {
    drawLegacyPlant(ctx, palette, plant, geom, now, forceOpen);
    return;
  }
  const growth = growthOf(plant, now);
  if (growth <= 0.01) {
    return;
  }
  const unit = geom.unit;
  const base = plantBase(plant, geom);
  const hasWord = typeof plant.word === "string" && plant.word.trim() !== "";
  let grown = grownForPlant(plant);
  // Phone gutters hold small species only (grass, herb, creeper, small
  // flowers); tall species belong in the ground band there. A tall
  // plant already in a narrow margin regrows as a small kind.
  const marginGutter =
    plant.side === "left"
      ? geom.textLeft
      : plant.side === "right"
        ? geom.w - geom.textRight
        : Number.POSITIVE_INFINITY;
  // A phone gutter (under 44px) holds only legible small forms — herbs,
  // grass tufts, small umbels and flowers — grown tall enough to read
  // as plants (see the height boost below). Flat or tall species
  // regrow as one of these rather than shrinking into a smudge.
  const narrowGutter =
    marginGutter < 44 * unit && (plant.side === "left" || plant.side === "right");
  if (
    narrowGutter &&
    grown.species !== "herb" &&
    grown.species !== "grass" &&
    grown.species !== "flower" &&
    grown.species !== "umbel"
  ) {
    const picks: BorderSpecies[] = ["herb", "herb", "grass", "flower", "umbel"];
    const pick = picks[seedFromString(`${plant.word ?? plant.kind}#${plant.seed}`) % picks.length] as BorderSpecies;
    grown = grownForPlant(plant, pick);
  }
  let open = 1;
  if (grown.species === "flower") {
    open = Math.max(openingOf(plant, now, forceOpen), plant.kind === "flower" ? 1 : 0);
  } else if (grown.species === "herb") {
    open =
      plant.kind === "bud"
        ? openingOf(plant, now, forceOpen)
        : plant.kind === "flower"
          ? 1
          : 0.65;
  }
  // Deep margin (fracX toward the sheet edge) is the back of the border:
  // taller there, low at the front near the text so words stay clear.
  let layerScale = 0.78 + plant.fracX * 0.3;
  if (plant.side === "ground" && geom.ground === true) {
    // The band is composed like the desktop border: tall at the back,
    // low at the front, all on the one soil line (garden draws the
    // back class first).
    layerScale = [1.02, 0.86, 0.7][plant.seed % 3] as number;
  } else if (plant.side === "bottom" || plant.side === "ground") {
    layerScale = 0.74 + (plant.seed % 3) * 0.1;
  }
  let zoneScale = 1;
  if (plant.side === "left") {
    zoneScale = Math.min(1, Math.max(0.36, geom.textLeft / (58 * unit)));
  } else if (plant.side === "right") {
    zoneScale = Math.min(1, Math.max(0.36, (geom.w - geom.textRight) / (58 * unit)));
  } else if (plant.side === "ground" && geom.ground === true) {
    zoneScale = 0.92;
  }
  let unitPx = 66 * unit * plant.tier * zoneScale * layerScale;
  if (narrowGutter) {
    // Legible at phone width: 22-36px tall (by tier), whatever squash
    // the gutter then needs. The top-fit below still shrinks a plant
    // that would grow through the header band.
    const targetH = Math.min(36, Math.max(22, 27 + (plant.tier - 1) * 9)) * unit;
    unitPx = Math.max(unitPx, targetH / Math.max(0.2, grown.height));
  }
  // Roots (p9) live under the soil line: on the phone band the plant
  // stands raised by its root length so roots fit inside the band.
  const rootLenPrelim = Math.min(22 * unit, Math.max(8 * unit, grown.height * unitPx * 0.2));
  const baseY = geom.ground === true ? base.y - rootLenPrelim : base.y;
  // fit inside the gutter horizontally by squashing, never over the text
  let squashX = 1;
  const gutter =
    plant.side === "left"
      ? geom.textLeft
      : plant.side === "right"
        ? geom.w - geom.textRight
        : Number.POSITIVE_INFINITY;
  if (Number.isFinite(gutter)) {
    const want = grown.width * unitPx * 1.25 + 6 * unit;
    squashX = Math.min(1, Math.max(0.34, (gutter * 0.94) / Math.max(1, want)));
  }
  const estH = grown.height * unitPx * growth;
  // foot plants shrink to fit below the text block
  const atFoot =
    plant.side === "bottom" ||
    plant.side === "ground" ||
    (plant.side === "left" && geom.textLeft < MIN_GUTTER * unit) ||
    (plant.side === "right" && geom.w - geom.textRight < MIN_GUTTER * unit);
  if (atFoot && geom.textBottom !== undefined && estH > 0) {
    const avail = Math.max(8 * unit, baseY - (geom.textBottom + 6 * unit));
    if (estH > avail) {
      unitPx *= Math.min(1, Math.max(0.2, avail / estH));
    }
  }
  if (geom.ground === true) {
    const avail = Math.max(8 * unit, baseY - 3 * unit);
    const gh = grown.height * unitPx;
    if (gh > avail) {
      unitPx *= Math.min(1, Math.max(0.22, avail / gh));
    }
  }
  // never grow through the header band
  const minTop = geom.ground === true ? 3 * unit : (geom.topPad ?? 14 * unit);
  const fullH = grown.height * unitPx;
  if (baseY - fullH < minTop && fullH > 0) {
    unitPx *= Math.min(1, Math.max(0.25, (baseY - minTop) / fullH));
  }
  // Phone gutter plants lean a touch toward the text, like herbs
  // reaching for the light over the column edge. The clamp below
  // widens for the lean so the head stays inside the gutter.
  let tilt = 0;
  if (narrowGutter) {
    const mag = 0.045 + (plant.seed % 5) * 0.008;
    tilt = plant.side === "left" ? mag : -mag;
  }
  // centre the plant inside its gutter so canopy never crosses the text
  let drawX = base.x;
  if (geom.ground === true) {
    // keep band plants whole inside the band, never clipped at an edge
    const wPx = grown.width * unitPx * squashX * 1.1;
    drawX = Math.min(geom.w - wPx / 2, Math.max(wPx / 2, base.x));
  }
  if (plant.side === "left" || plant.side === "right") {
    const lo = plant.side === "left" ? 0 : geom.textRight;
    const hi = plant.side === "left" ? geom.textLeft : geom.w;
    const tiltShift = Math.abs(tilt) * fullH * 1.2;
    const wPx = grown.width * unitPx * squashX * 1.25 + unitPx * 0.2 + tiltShift * 2;
    drawX = hi - lo > wPx ? Math.min(hi - wPx / 2, Math.max(lo + wPx / 2, base.x)) : (lo + hi) / 2;
  }
  const y = baseY + (geom.ground === true ? (1 - growth) * 9 * unit : 0);
  const rootLen = Math.min(24 * unit, Math.max(7 * unit, grown.height * unitPx * 0.2));
  const sway =
    now > 1e12 || growth < 0.999
      ? 0
      : Math.sin(now * 0.0009 + base.x * 0.02 + (seedFromString(grown.word) % 628) / 100) * 0.016;
  const windTime = now > 1e12 ? undefined : now;
  if (growth >= 0.999) {
    const openBucket =
      grown.species !== "flower" && grown.species !== "herb" ? 2 : open < 0.45 ? 0 : open < 0.85 ? 1 : 2;
    const bmp = bitmapFor(
      grown,
      `${hasWord ? `${plant.word as string}#${plant.occurrence ?? 0}` : `${plant.kind}-${plant.seed % 35}`}#${grown.species}`,
      palette,
      unitPx,
      squashX,
      openBucket,
    );
    if (bmp !== null) {
      const pad = Math.max(6, unitPx * 0.24);
      const wPx = grown.width * unitPx * squashX * 1.25 + unitPx * 0.2;
      ctx.save();
      ctx.translate(drawX, y);
      ctx.rotate(sway + tilt);
      ctx.drawImage(bmp, -pad - wPx / 2, -(bmp.height - pad));
      ctx.restore();
      if (atFoot) {
        drawRoots(ctx, palette, drawX, y, rootLen, plant.seed, unit, growth);
      }
      return;
    }
  }
  drawBorderPlant(ctx, palette, grown, { x: drawX, y, unitPx, growth, open, squashX, sway: sway + tilt, windTime });
  if (atFoot) {
    drawRoots(ctx, palette, drawX, y, rootLen, plant.seed, unit, growth);
  }
}

/** The legacy ink plant, kept for stones and pebbles in the border. */
function drawLegacyPlant(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  plant: Plant,
  geom: GardenGeom,
  now: number,
  forceOpen: boolean,
): void {
  const growth = growthOf(plant, now);
  if (growth <= 0.01) {
    return;
  }
  const rand = mulberry32(plant.seed);
  const unit = geom.unit;
  const base = plantBase(plant, geom);
  // Plants lean away from the text; bottom plants follow their own seed.
  const dir = plant.side === "left" ? -1 : plant.side === "right" ? 1 : rand() < 0.5 ? -1 : 1;
  const tier = plant.tier;
  const heightOf =
    plant.kind === "grass"
      ? 52
      : plant.kind === "sprout"
        ? 40
        : plant.kind === "seedhead"
          ? 104
          : plant.kind === "bud" || plant.kind === "flower"
            ? 96
            : 20;
  // Small variants where the zone is narrow: a phone gutter scales a
  // margin plant down toward two-fifths, the ground band settles
  // plants a little over half size so blooms stay inside the band.
  // Wide margins keep full size.
  let zoneScale = 1;
  if (plant.side === "left") {
    zoneScale = Math.min(1, Math.max(0.38, geom.textLeft / (56 * unit)));
  } else if (plant.side === "right") {
    zoneScale = Math.min(1, Math.max(0.38, (geom.w - geom.textRight) / (56 * unit)));
  } else if (plant.side === "ground" && geom.ground === true) {
    zoneScale =
      plant.kind === "seedhead" || plant.kind === "bud" || plant.kind === "flower"
        ? 0.58
        : plant.kind === "stone" || plant.kind === "pebbles"
          ? 0.7
          : 0.62;
  }
  const estH = heightOf * unit * tier * growth * zoneScale;
  // Foot plants (including margin plants a sliver gutter sent to the
  // foot) shrink to fit below the text: never over the words.
  const atFoot =
    plant.side === "bottom" ||
    plant.side === "ground" ||
    (plant.side === "left" && geom.textLeft < MIN_GUTTER * unit) ||
    (plant.side === "right" && geom.w - geom.textRight < MIN_GUTTER * unit);
  let fit = 1;
  if (atFoot && geom.textBottom !== undefined && estH > 0) {
    const avail = base.y - (geom.textBottom + 6 * unit);
    fit = Math.min(1, Math.max(0.22, avail / estH));
  }
  if (geom.ground === true && estH > 0) {
    // Band plants fit their row: tall stems settle, never clipped away.
    const availGround = base.y - 3 * unit;
    fit = Math.min(fit, Math.max(0.22, availGround / estH));
  }
  const grown = estH * fit;
  // Nudge the base down so a tall plant near the top stays inside the sheet.
  // On the ground band a new plant also starts sunk a touch and rises
  // into place as it grows, so arrivals read as emergence.
  const minTop = geom.ground === true ? 3 * unit : (geom.topPad ?? 14 * unit);
  const rise = geom.ground === true ? (1 - growth) * 9 * unit : 0;
  const y = base.y + Math.max(0, minTop - (base.y - grown)) + rise;
  const x = base.x;
  const scaled = growth * fit * zoneScale;
  const stemH =
    plant.kind === "seedhead"
      ? 76 * unit * tier * scaled
      : plant.kind === "bud" || plant.kind === "flower"
        ? 60 * unit * tier * scaled
        : plant.kind === "grass"
          ? 46 * unit * tier * scaled
          : 0;
  // Small variants are for genuinely small plants in phone contexts;
  // a band flower at full height keeps the delicate full-size drawing.
  const narrowMargin =
    (plant.side === "left" || plant.side === "right") && zoneScale < 0.75;
  const sproutH = 34 * unit * tier * scaled;
  const small =
    (narrowMargin || geom.ground === true) &&
    ((stemH > 0 && stemH < 34 * unit) || (plant.kind === "sprout" && sproutH < 26 * unit));
  const headLean = stemH > 0 ? marginHeadLean(plant, geom, x, stemH) : 0;
  const inward = plant.kind === "grass" ? headLean * 0.85 : headLean;
  const phoneContext = narrowMargin || geom.ground === true;
  // Stones stay legible in a narrow gutter instead of shrinking away.
  const rockScale = narrowMargin ? Math.max(zoneScale, 0.6) : zoneScale;
  switch (plant.kind) {
    case "grass":
      drawGrass(ctx, palette, x, y, 46 * unit * tier * scaled, rand, unit, inward, small);
      break;
    case "sprout":
      drawSprout(ctx, palette, x, y, 34 * unit * tier * scaled, dir, rand, unit, small);
      break;
    case "seedhead":
      drawSeedhead(ctx, palette, x, y, 76 * unit * tier * scaled, dir, rand, unit, inward, small);
      break;
    case "bud":
    case "flower": {
      const open = Math.max(openingOf(plant, now, forceOpen), plant.kind === "flower" ? 1 : 0);
      drawBudFlower(ctx, palette, plant, x, y, 60 * unit * tier * scaled, dir, open, rand, unit, inward, small, phoneContext);
      break;
    }
    case "stone": {
      const size = 13 * unit * tier * (0.4 + growth * 0.6) * fit * rockScale;
      drawStone(ctx, palette, x, y, size, rand, unit, false);
      if (plant.tier > 1.08) {
        drawStone(ctx, palette, x - size * 0.2, y - size * 0.95, size * 0.62, rand, unit, true);
      }
      break;
    }
    case "pebbles":
      drawPebbles(ctx, palette, x, y, 10 * unit * tier * (0.4 + growth * 0.6) * fit * rockScale, rand, unit);
      break;
  }
}

/** True while anything is still growing or unfolding at `now`. */
export function plantIsAnimating(plant: Plant, now: number): boolean {
  if (plant.bornAt > 0 && now - plant.bornAt < GROW_MS + 60) {
    return true;
  }
  if (plant.openedAt !== null && plant.openedAt > 0 && now - plant.openedAt < OPEN_MS + 60) {
    return true;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Seed drift (p6/p9, restrained): after a pause a mature seed head   */
/* releases seeds that ride the shared wind and sprout nearby. The   */
/* garden owns the seed list and plants the landing; this only      */
/* paints the flight. Nothing drifts over glyphs: flights run from  */
/* a head to nearby soil on the same side.                          */
/* ------------------------------------------------------------------ */

export type DriftSeed = {
  id: string;
  bornAt: number;
  duration: number;
  seed: number;
  /** snapshot of the releasing plant at release time */
  source: Plant;
  landSide: Plant["side"];
  landLine: number;
  landFracX: number;
};

export function seedHeadPoint(plant: Plant, geom: GardenGeom): { x: number; y: number } {
  const base = plantBase(plant, geom);
  return { x: base.x, y: base.y - 54 * geom.unit * plant.tier };
}

/** Position along the drift arc at `now`: rises, rides the wind, settles. */
export function driftSeedPosition(
  seed: DriftSeed,
  from: { x: number; y: number },
  to: { x: number; y: number },
  now: number,
): { x: number; y: number; p: number } {
  const p = clamp01((now - seed.bornAt) / Math.max(1, seed.duration));
  const e = p * p * (3 - 2 * p);
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const lift = Math.min(64 * 1, dist * 0.3 + 18);
  const cx = (from.x + to.x) / 2 + (seed.seed % 17) - 8;
  const cy = Math.min(from.y, to.y) - lift;
  const a = (1 - e) * (1 - e);
  const b = 2 * (1 - e) * e;
  const c = e * e;
  const wobble = Math.sin(p * 10 + seed.seed) * 5 * (1 - p);
  return { x: a * from.x + b * cx + c * to.x + wobble, y: a * from.y + b * cy + c * to.y, p };
}

export function drawDriftSeeds(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  seeds: DriftSeed[],
  plants: Plant[],
  geom: GardenGeom,
  now: number,
): void {
  const unit = geom.unit;
  for (const seed of seeds) {
    const onGroundCanvas = geom.ground === true;
    // Ground-side seeds paint in the phone band, or on a wide sheet
    // where ground plants settle along the foot (never both).
    const sheetNarrow = !onGroundCanvas && geom.w < 640 * unit;
    if (onGroundCanvas && seed.landSide !== "ground") {
      continue;
    }
    if (sheetNarrow && seed.landSide === "ground") {
      continue;
    }
    const source = plants.find((plant) => plant.id === seed.source.id) ?? seed.source;
    const from = seedHeadPoint(source, geom);
    const landing: Plant = {
      ...source,
      id: `${seed.id}-land`,
      side: seed.landSide,
      line: seed.landLine,
      fracX: seed.landFracX,
    };
    const base = plantBase(landing, geom);
    const to = { x: base.x, y: base.y + 2 * unit };
    const pos = driftSeedPosition(seed, from, to, now);
    if (pos.p >= 1) {
      continue;
    }
    // faint trail ghosts behind the seed
    for (const back of [0.09, 0.045]) {
      const ghost = driftSeedPosition(seed, from, to, now - seed.duration * back);
      if (ghost.p <= 0) {
        continue;
      }
      withAlpha(ctx, back > 0.06 ? 0.2 : 0.34, () => {
        ctx.fillStyle = palette.ink;
        ctx.beginPath();
        ctx.arc(ghost.x, ghost.y, Math.max(1, 1.9 * unit), 0, Math.PI * 2);
        ctx.fill();
      });
    }
    withAlpha(ctx, 0.85, () => {
      ctx.fillStyle = palette.ink;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, Math.max(1.4, 2.7 * unit), 0, Math.PI * 2);
      ctx.fill();
    });
  }
}
