// Sumi ink drawing for the word garden: tapered strokes, washed petals,
// one vermilion accent. Colours arrive as token values read from the page
// at runtime; nothing here hard-codes a hue. Bottom plants settle in
// three shallow rows along the foot of the sheet, ground plants in two
// rows in the phone band, and narrow gutters shrink margin plants to
// small variants that still grow alongside the lines in view.
import { mulberry32, type Plant } from "./plants";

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
  return footBase(plant, geom, 2, 22, 6);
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
    const zone = Math.max(8 * u, geom.textLeft - 16 * u);
    // In a narrow gutter the plant hugs the sheet edge, clear of the
    // first letter; wide margins keep their breathing room.
    const narrowGutter = geom.textLeft < 44 * u;
    const x = Math.max(
      narrowGutter ? 9 * u : 15 * u,
      geom.textLeft - (narrowGutter ? 13 * u : 9 * u) - plant.fracX * zone,
    );
    return { x, y };
  }
  if (geom.w - geom.textRight < MIN_GUTTER * u) {
    return bottomBase(plant, geom);
  }
  const zone = Math.max(8 * u, geom.w - geom.textRight - 16 * u);
  const narrowGutter = geom.w - geom.textRight < 44 * u;
  const x = Math.min(
    narrowGutter ? geom.w - 9 * u : geom.w - 15 * u,
    geom.textRight + (narrowGutter ? 13 * u : 9 * u) + plant.fracX * zone,
  );
  return { x, y };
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
): void {
  groundWash(ctx, palette, x, y, h * 0.34);
  ctx.fillStyle = palette.ink;
  const blades = 5;
  for (let i = 0; i < blades; i += 1) {
    const spread = (i / (blades - 1) - 0.5) * 2;
    const len = h * (0.72 + rand() * 0.42);
    withAlpha(ctx, 0.66 + rand() * 0.26, () => {
      blade(ctx, x + spread * h * 0.16, y, len, 4.8 * unit, spread * h * 0.34, (rand() - 0.5) * h * 0.22);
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
): void {
  ctx.fillStyle = palette.ink;
  withAlpha(ctx, 0.84, () => {
    // three broad leaves from one ground point: a small fan, tallest in the middle
    blade(ctx, x - h * 0.14, y, h * 1.02, 5.8 * unit, -h * 0.5, -h * 0.16);
    blade(ctx, x, y, h * 1.3, 6.2 * unit, dir * h * 0.12, dir * h * 0.05);
    blade(ctx, x + h * 0.14, y, h * 0.98, 5.4 * unit, h * 0.5, h * 0.16);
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
): void {
  groundWash(ctx, palette, x, y, h * 0.2);
  const lean = dir * h * (0.08 + rand() * 0.28) + (rand() - 0.5) * h * 0.1;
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
    const len = h * (0.21 + rand() * 0.09) * (1 - Math.abs(spread) * 0.22);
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
): void {
  groundWash(ctx, palette, x, y, h * 0.2);
  const lean = dir * h * (0.08 + rand() * 0.3) + (rand() - 0.5) * h * 0.12;
  ctx.fillStyle = palette.ink;
  let tip = { tipX: x, tipY: y };
  withAlpha(ctx, 0.84, () => {
    tip = stemTo(ctx, x, y, h, lean, 3 * unit);
  });
  withAlpha(ctx, 0.6, () => {
    blade(ctx, x, y - h * 0.2, h * 0.4, 5 * unit, dir * h * 0.34, h * 0.08);
  });
  const headR = h * 0.24 * (0.72 + open * 0.4);
  const cx = tip.tipX;
  const cy = tip.tipY - headR * 0.55;
  if (open < 0.45) {
    // closed bud: one teardrop, tip up, a seam line down its middle
    withAlpha(ctx, 0.34 + open * 0.3, () => {
      ctx.fillStyle = palette.ink;
      ctx.beginPath();
      ctx.ellipse(cx, cy, headR * 0.52, headR * 0.95, lean * 0.004, 0, Math.PI * 2);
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
  // open flower: brush petals from a small heart, none alike
  const petals = rand() < 0.5 ? 5 : 6;
  for (let i = 0; i < petals; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI * 2) / petals + (rand() - 0.5) * 0.3;
    const petalLen = headR * (1.25 + open * 0.55) * (0.8 + rand() * 0.4);
    withAlpha(ctx, 0.13 + open * 0.13, () => {
      ctx.fillStyle = palette.ink;
      brushPetal(ctx, cx, cy, angle, petalLen, petalLen * 0.42);
    });
    withAlpha(ctx, 0.16 + open * 0.14, () => {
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
    ctx.arc(cx, cy, headR * 0.2, 0, Math.PI * 2);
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

/** Draw one plant at its grown fraction for `now`. `forceOpen` blooms buds (the printed postcard). */
export function drawPlant(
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
  // margin plant down toward two-fifths, the ground band settles plants
  // at a little over half size. Wide margins keep full size.
  let zoneScale = 1;
  if (plant.side === "left") {
    zoneScale = Math.min(1, Math.max(0.38, geom.textLeft / (56 * unit)));
  } else if (plant.side === "right") {
    zoneScale = Math.min(1, Math.max(0.38, (geom.w - geom.textRight) / (56 * unit)));
  } else if (plant.side === "ground" && geom.ground === true) {
    zoneScale = 0.55;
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
  const grown = estH * fit;
  // Nudge the base down so a tall plant near the top stays inside the sheet.
  const minTop = geom.topPad ?? 14 * unit;
  const y = base.y + Math.max(0, minTop - (base.y - grown));
  const x = base.x;
  const scaled = growth * fit * zoneScale;
  switch (plant.kind) {
    case "grass":
      drawGrass(ctx, palette, x, y, 46 * unit * tier * scaled, rand, unit);
      break;
    case "sprout":
      drawSprout(ctx, palette, x, y, 34 * unit * tier * scaled, dir, rand, unit);
      break;
    case "seedhead":
      drawSeedhead(ctx, palette, x, y, 76 * unit * tier * scaled, dir, rand, unit);
      break;
    case "bud":
    case "flower": {
      const open = Math.max(openingOf(plant, now, forceOpen), plant.kind === "flower" ? 1 : 0);
      drawBudFlower(ctx, palette, plant, x, y, 60 * unit * tier * scaled, dir, open, rand, unit);
      break;
    }
    case "stone": {
      const size = 13 * unit * tier * (0.4 + growth * 0.6) * fit * zoneScale;
      drawStone(ctx, palette, x, y, size, rand, unit, false);
      if (plant.tier > 1.08) {
        drawStone(ctx, palette, x - size * 0.2, y - size * 0.95, size * 0.62, rand, unit, true);
      }
      break;
    }
    case "pebbles":
      drawPebbles(ctx, palette, x, y, 10 * unit * tier * (0.4 + growth * 0.6) * fit * zoneScale, rand, unit);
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
