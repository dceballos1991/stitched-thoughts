// Sumi ink drawing for the word garden: tapered strokes, washed petals,
// ink only — the rare accent parts read by value (darker ink), never hue.
// Colours arrive as token values read from the page
// at runtime; nothing here hard-codes a hue. Bottom plants settle in
// three shallow rows along the foot of the sheet, ground plants in two
// rows in the phone band, and narrow gutters shrink margin plants to
// small variants that still grow alongside the lines in view.
import {
  growDurationMs,
  isWithering,
  maturationBucket,
  maturationOf,
  mulberry32,
  seedFromString,
  witherDroopOf,
  witherFadeOf,
  type Plant,
} from "./plants";
import {
  growBorderPlant,
  type BorderSpecies,
  type GrownBorderPlant,
} from "./grow/p8-border";
import {
  planVines,
  vineGeometry,
  vineLinesGrown,
  type VineGeometry,
  type VinePlant,
} from "./grow/vines";
import type { WeaveLayout } from "./grow/weave";

export type GardenPalette = {
  ink: string;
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
  /**
   * garden-tall: the live sheet and band draw plants at ~4x height,
   * rising behind/into the text with ink fading by height. Absent
   * (exports, specimens) keeps the composed border heights.
   */
  tall?: boolean;
  /**
   * Legibility (garden-gl): absolute ink alpha cap applied where a
   * fragment sits inside a glyph row of the text column, so stems
   * rising behind the writing never compete with the glyphs. Full
   * strength remains in the leading gaps, the margins and below the
   * text block. Absent = no cap.
   */
  rowCap?: number;
};

/** Glyph-row ink caps: light paper takes the weaker cap, dark the stronger. */
export const ROW_CAP_LIGHT = 0.22;
export const ROW_CAP_DARK = 0.28;

/**
 * How deep inside a glyph row a point sits (0..1): 1 across the glyph
 * body of a text line (ascender tops ~0.18 lh to descender feet
 * ~0.88 lh at this leading), 0 in the leading gap between lines,
 * outside the text column, above the first line, or below the text
 * block (the foot band). Smooth ramps keep stems from banding.
 */
export function glyphRowWeight(x: number, y: number, geom: GardenGeom): number {
  const lh = geom.lh;
  if (lh <= 0 || geom.rowCap === undefined) return 0;
  const unit = geom.unit > 0 ? geom.unit : 1;
  const colW =
    smoothstep01(geom.textLeft - 6 * unit, geom.textLeft + 6 * unit, x) *
    (1 - smoothstep01(geom.textRight - 6 * unit, geom.textRight + 6 * unit, x));
  if (colW <= 0) return 0;
  let yGate = smoothstep01(geom.textTop - 2 * unit, geom.textTop + 4 * unit, y);
  if (yGate <= 0) return 0;
  if (geom.textBottom !== undefined) {
    yGate *= 1 - smoothstep01(geom.textBottom - 4 * unit, geom.textBottom + 4 * unit, y);
    if (yGate <= 0) return 0;
  }
  const rel = (y - geom.textTop) / lh;
  const phase = rel - Math.floor(rel);
  const band = smoothstep01(0.06, 0.2, phase) * (1 - smoothstep01(0.76, 0.92, phase));
  return colW * yGate * band;
}

/** Ink alpha after the glyph-row cap (identity without a cap). */
export function cappedInkAlpha(alpha: number, x: number, y: number, geom: GardenGeom): number {
  const cap = geom.rowCap;
  if (cap === undefined || alpha <= cap) return alpha;
  const w = glyphRowWeight(x, y, geom);
  if (w <= 0) return alpha;
  return alpha * (1 - w) + cap * w;
}

const OPEN_MS = 2400;

/* ------------------------------------------------------------------ */
/* Brush looks (garden-look): two sumi-way settings explored on the    */
/* specimens page. Both keep the ink below text weight (alphas clamp  */
/* under 1) and keep the depth inkScale, so back rows stay paler      */
/* than front rows; they differ in how crisp the stem line and the    */
/* leaf edge are. `a` is the moderate crisp-stem setting, `b` the     */
/* full sumi setting: stronger pressure taper, no dry-brush breakup,  */
/* no ground wash. The garden and the plates draw with                  */
/* DEFAULT_LOOK_ID; the specimens page can preview either.             */
/* ------------------------------------------------------------------ */

export type GardenLookId = "a" | "b";

export type GardenLook = {
  /** stem ink multiplier on each part's alpha (clamped below text weight) */
  stemAlpha: number;
  /** stem width multiplier */
  stemWidth: number;
  /** fraction of base width lost by the tip (pressure taper) */
  taper: number;
  /** dry-brush breakup amount, 0 = an unbroken line */
  dryness: number;
  /** leaf wash fill multiplier */
  leafFill: number;
  /** midrib (vein) alpha multiplier */
  ribAlpha: number;
  /** midrib width multiplier */
  ribWidth: number;
  /** crisp edge stroke on one side of each leaf */
  edgeAlpha: number;
  /** petal wash fill multiplier */
  petalFill: number;
  /** petal vein stroke multiplier */
  petalVein: number;
  /** closed bud fill multiplier */
  budAlpha: number;
  /** seed/berry dot alpha multiplier */
  dotAlpha: number;
  /** foxglove bell fill multiplier */
  bellAlpha: number;
  /** ground wash ellipse multiplier, 0 removes the mushy pool */
  wash: number;
};

export const GARDEN_LOOKS: Record<GardenLookId, GardenLook> = {
  a: {
    // Tuned down after the 400-word desktop shot: at full margin density
    // the first setting stacked overlapping plants into near-black mass.
    // Stems stay ~3x the old ink, but the sheet as a whole stays mid-grey.
    stemAlpha: 1.45,
    stemWidth: 1.35,
    taper: 0.78,
    dryness: 0.3,
    leafFill: 1.15,
    ribAlpha: 2.1,
    ribWidth: 1.5,
    edgeAlpha: 0.3,
    petalFill: 1.5,
    petalVein: 2.0,
    budAlpha: 1.3,
    dotAlpha: 1.3,
    bellAlpha: 1.25,
    wash: 0.35,
  },
  b: {
    stemAlpha: 2.0,
    stemWidth: 1.9,
    taper: 0.88,
    dryness: 0,
    leafFill: 1.5,
    ribAlpha: 3.2,
    ribWidth: 1.8,
    edgeAlpha: 0.5,
    petalFill: 2.0,
    petalVein: 3.0,
    budAlpha: 1.5,
    dotAlpha: 1.5,
    bellAlpha: 1.45,
    wash: 0,
  },
};

/** The look the garden and saved-image plates draw with. */
export const DEFAULT_LOOK_ID: GardenLookId = "a";

export function lookById(id?: GardenLookId | GardenLook | null): GardenLook {
  if (id === undefined || id === null) return GARDEN_LOOKS[DEFAULT_LOOK_ID];
  return typeof id === "string" ? GARDEN_LOOKS[id] : id;
}

export function lookIdOf(id: GardenLookId | GardenLook | undefined | null): GardenLookId {
  if (typeof id === "string") return id;
  if (id === GARDEN_LOOKS.a) return "a";
  if (id === GARDEN_LOOKS.b) return "b";
  return DEFAULT_LOOK_ID;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smoothstep01(edge0: number, edge1: number, value: number): number {
  const t = clamp01((value - edge0) / Math.max(0.0001, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Ink retained at a height fraction of a tall plant (garden-tall):
 * 1 at the soil, falling to `1 - 0.68 * strength` at the tip.
 * Tall stems cross text lines on their way up; the higher they
 * climb past the ground row, the paler the ink, so glyphs painted
 * over them always stay the darkest thing on the sheet.
 */
export function heightFadeFor(frac: number, strength: number): number {
  if (strength <= 0) {
    return 1;
  }
  return 1 - 0.68 * strength * smoothstep01(0.22, 1, frac);
}

function easeOutCubic(p: number): number {
  return 1 - Math.pow(1 - p, 3);
}

function easeInOutCubic(p: number): number {
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
}

/**
 * Segment easing (garden-look): mostly linear with a soft cubic feel,
 * so growth speed at a segment join stays near the speed either side of
 * it. Pure ease-in-out reaches zero speed at every segment end, which
 * read as the stem stopping dead, waiting, then jumping on (measured:
 * a fifth of animating frames moved by nothing). Here the ends keep
 * 65% of the mean speed and the middle peaks at about 1.2x, so a stem
 * extends evenly through sprout and grow stages alike.
 */
export function easeSegment(p: number): number {
  const c = clamp01(p);
  return 0.65 * c + 0.35 * easeInOutCubic(c);
}

/**
 * Ink retained while withering (garden-wither): full ink for the
 * first stretch while the plant droops, then an eased fade to
 * nothing. Shared by the 2D brush and the GL fragment path (mirrored
 * in the vertex shader's alpha).
 */
export function witherAlphaOf(fade: number): number {
  const t = clamp01((fade - 0.3) / 0.7);
  return 1 - t * t * (3 - 2 * t);
}

/** easeOutBack: rises past 1 near the end, then settles (stem tip overshoot). */
function easeOutBack(p: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const q = p - 1;
  return 1 + c3 * q * q * q + c1 * q * q;
}

/**
 * Raw linear growth 0..1. Segment plants (wave 8) move `animFrom →
 * animTo` over their segment window and hold at `animTo` between
 * segments; legacy plants rise over their own `growDurationMs`.
 * Restored plants (bornAt 0, no segment) are grown.
 */
export function rawGrowthOf(plant: Plant, now: number): number {
  if (plant.animTo !== undefined) {
    const from = plant.animFrom ?? plant.animTo;
    const start = plant.animStartAt;
    const dur = plant.animDurationMs ?? 0;
    if (start === undefined || dur <= 0) {
      return plant.animTo;
    }
    const p = clamp01((now - start) / dur);
    return from + (plant.animTo - from) * p;
  }
  if (plant.bornAt <= 0) {
    return 1;
  }
  return clamp01((now - plant.bornAt) / growDurationMs(plant));
}

/**
 * Growth 0..1 through easeSegment, so the stages (seedling, stem,
 * leaves one by one, bud, bloom) spread across the whole rise while
 * the speed stays continuous across segment joins. Segment plants
 * hold their stage between segments.
 */
export function growthOf(plant: Plant, now: number): number {
  if (plant.animTo !== undefined) {
    const from = plant.animFrom ?? plant.animTo;
    const start = plant.animStartAt;
    const dur = plant.animDurationMs ?? 0;
    if (start === undefined || dur <= 0) {
      return plant.animTo;
    }
    if (now <= start) {
      return from;
    }
    const p = clamp01((now - start) / dur);
    return from + (plant.animTo - from) * easeSegment(p);
  }
  return easeSegment(rawGrowthOf(plant, now));
}

/* ------------------------------------------------------------------ */
/* Wind gusts (garden-v2): every so often a gust sweeps across the    */
/* sheet — left to right, then top to bottom, alternating — bending  */
/* plants as its front passes them, in sequence. Pure in `now`, so    */
/* the same gust passes at the same instant on every frame.           */
/* ------------------------------------------------------------------ */

export const GUST_CYCLE_MS = 11_000;
export const GUST_SWEEP_MS = 2_800;

/** Gust strength 0..1 at a point: a gaussian front sweeping the sheet. */
export function gustStrengthAt(
  x: number,
  y: number,
  sheetW: number,
  sheetH: number,
  now: number,
): number {
  if (!(now > 0) || now > 1e12 || sheetW <= 0 || sheetH <= 0) {
    return 0;
  }
  const cycle = Math.floor(now / GUST_CYCLE_MS);
  const local = now - cycle * GUST_CYCLE_MS;
  if (local > GUST_SWEEP_MS) {
    return 0;
  }
  const p = local / GUST_SWEEP_MS;
  const horizontal = cycle % 2 === 0;
  const extent = horizontal ? sheetW : sheetH;
  const front = -0.18 * extent + 1.36 * extent * p;
  const pos = horizontal ? x : y;
  const sigma = 0.14 * extent + 30;
  const d = (pos - front) / sigma;
  return Math.exp(-0.5 * d * d) * Math.sin(Math.PI * p);
}

/** Gust bend direction: +1 for left-to-right sweeps, alternating after. */
export function gustDirection(now: number): number {
  if (!(now > 0) || now > 1e12) {
    return 0;
  }
  const cycle = Math.floor(now / GUST_CYCLE_MS);
  if (cycle % 2 === 0) {
    return 1;
  }
  return Math.floor(cycle / 2) % 2 === 0 ? 1 : -1;
}

/**
 * Effective tier at `now`: during an at-target grow beat (growth held
 * flat at 1) the tier eases from animTierFrom to tier across the beat,
 * so the plant swells taller smoothly instead of popping bigger, or
 * shrinking back and regrowing. At rest it is simply plant.tier.
 */
export function tierForPlant(plant: Plant, now: number): number {
  const from = plant.animTierFrom;
  const start = plant.animStartAt;
  const dur = plant.animDurationMs;
  if (from === undefined || start === undefined || dur === undefined || dur <= 0) {
    return plant.tier;
  }
  const p = clamp01((now - start) / dur);
  if (p >= 1) {
    return plant.tier;
  }
  return from + (plant.tier - from) * easeSegment(p);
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
  // garden-v2: the foot border is taller — rows spread further apart
  // and sit higher off the sheet foot, so tall species read as a border.
  return footBase(plant, geom, 3, 19, 42);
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
  // Ink never reaches text weight: every plant stroke stays a shade under 1.
  ctx.globalAlpha = Math.min(0.96, Math.max(0, alpha));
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
  withAlpha(ctx, 0.02, () => {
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
    // on a phone the rare accent bud draws in darker ink while closed
    const accentBud = plant.accent && phone;
    withAlpha(ctx, accentBud ? 0.52 + open * 0.18 : 0.34 + open * 0.3, () => {
      ctx.fillStyle = palette.ink;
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
    withAlpha(ctx, 0.2 + open * 0.16 + (small ? 0.16 : 0), () => {
      ctx.fillStyle = palette.ink;
      brushPetal(ctx, cx, cy, angle, petalLen, petalLen * (small ? 0.5 : 0.42));
    });
    withAlpha(ctx, 0.3 + open * 0.2 + (small ? 0.14 : 0), () => {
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
  withAlpha(ctx, plant.accent ? 0.88 : 0.55, () => {
    ctx.fillStyle = palette.ink;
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
  withAlpha(ctx, 0.2, () => {
    ctx.fillStyle = palette.ink;
    ctx.fill();
  });
  withAlpha(ctx, 0.55, () => {
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = Math.max(1, 1.4 * unit);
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
    const rot = (rand() - 0.5) * 0.4;
    withAlpha(ctx, 0.26 + rand() * 0.08, () => {
      ctx.fillStyle = palette.ink;
      ctx.beginPath();
      ctx.ellipse(x + dx, y + dy, size * s, size * 0.55 * s, rot, 0, Math.PI * 2);
      ctx.fill();
    });
    withAlpha(ctx, 0.42, () => {
      ctx.strokeStyle = palette.ink;
      ctx.lineWidth = Math.max(0.8, 1.1 * unit);
      ctx.beginPath();
      ctx.ellipse(x + dx, y + dy, size * s, size * 0.55 * s, rot, Math.PI * 0.15, Math.PI * 0.85);
      ctx.stroke();
    });
  }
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
  /** ink budget multiplier: back layers and deep margins rest paler (0.55..1) */
  inkScale?: number;
  /** radians, rotation about the base */
  sway?: number;
  /** epoch ms for the shared wind bend; undefined/0 turns it off (export, reduced motion) */
  windTime?: number;
  /** gust bend in drawing px at the tip, scaled by height inside */
  gustPx?: number;
  /** brush look (garden-look); defaults to DEFAULT_LOOK_ID */
  look?: GardenLookId | GardenLook;
  /** garden-tall vertical stretch of stem/node spacing; 1 = composed border */
  stretchY?: number;
  /** garden-tall ink fade by height above the soil, 0..1; 0 = none */
  fadeTop?: number;
  /** glyph-row legibility geometry (garden-gl); absent = uncapped ink */
  glyphGeom?: GardenGeom;
};

function partProgress(order: number, growth: number): number {
  if (growth >= 1) return 1;
  return clamp01((growth - order * 0.72) / Math.max(0.12, 1 - order * 0.72));
}

/** Growth reveal of one part (0..1) — shared with the GL tessellator. */
export function partProgressOf(order: number, growth: number): number {
  return partProgress(order, growth);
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
  gustPx = 0,
): number {
  const f = Math.pow(clamp01(yFrac), 1.6);
  let offset = gustPx * f;
  if (windTime === undefined || windTime === 0) {
    return offset;
  }
  const phase = windTime * 0.0011 + (baseX + baseY) * 0.012;
  offset += (Math.sin(phase) + 0.35 * Math.sin(phase * 2.63 + 1.3)) * unitPx * 0.045 * f;
  return offset;
}

/** Width profile along a leaf spine: ovate (broad near the base) or lanceolate. */
function leafProfile(t: number, blade: boolean): number {
  const shaped = blade ? Math.pow(t, 1.35) : Math.pow(t, 0.8);
  return Math.pow(Math.max(0, Math.sin(Math.PI * shaped)), blade ? 0.65 : 0.8);
}

/** Leaf width profile — shared with the GL tessellator. */
export function leafProfileOf(t: number, blade: boolean): number {
  return leafProfile(t, blade);
}

/**
 * A translucent wash leaf (p4) along a curved spine: filled shape with a
 * tapered ink midrib. `e` is its growth reveal (0..1). Under the garden
 * looks the wash stays soft, but the midrib and one outline edge draw
 * crisp, so the leaf reads as ink on paper rather than a grey smudge.
 * While the plant is still growing (`cheap`) the edge and fine rib are
 * skipped; the settled plant redraws with the full brush.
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
  look: GardenLook,
  cheap: boolean,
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
  // blades (grass, fern ribs) are single brush strokes, so their wash
  // sits denser than a broad leaf's; broad leaves stay a soft wash
  const fillBase = blade ? 0.54 : small ? 0.44 : 0.36;
  const fillAlpha = Math.min(0.62, alpha * fillBase * look.leafFill * (0.45 + 0.55 * e));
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
  // tapered midrib: two strokes, thinner toward the tip; crisp under the
  // looks (a vein, not a second wash), drawn earlier and bolder than before
  const ribHalf = maxHalf * leafProfile(0.4, blade);
  if (ribHalf > (blade ? 0.5 : 0.9) && e > 0.3 && (!cheap || e > 0.6)) {
    withAlpha(
      ctx,
      Math.min(0.78, alpha * (small ? 0.28 : 0.34) * look.ribAlpha * (0.4 + 0.6 * e)),
      () => {
        ctx.strokeStyle = palette.ink;
        ctx.lineCap = "round";
        const upto = Math.max(2, Math.floor(spine.length * 0.85));
        ctx.lineWidth = Math.max(0.8, ribHalf * 0.22 * look.ribWidth);
        ctx.beginPath();
        for (let i = 0; i < upto; i += 1) {
          const p = spine[i] as PtPx;
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      },
    );
  }
  // one crisp edge: the lit side of the leaf outline, so the wash keeps a
  // drawn boundary without an ink cage all round
  if (!cheap && e > 0.45 && width >= 14 && left.length > 2) {
    withAlpha(ctx, Math.min(0.7, look.edgeAlpha * alpha * 2 * e), () => {
      ctx.strokeStyle = palette.ink;
      ctx.lineCap = "round";
      ctx.lineWidth = Math.max(0.8, width * 0.05);
      ctx.beginPath();
      for (let i = 0; i < left.length; i += 1) {
        const p = left[i] as PtPx;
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
 * The garden looks widen and darken the line and taper it harder (thick
 * at the base, a hairline at the tip); look `b` drops the dry-brush
 * breakup entirely. While a plant grows (`cheap`) the spine takes
 * coarser steps with no joint circles or breakup, so several growing
 * plants stay inside the frame budget; the settled plant redraws full.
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
  look: GardenLook,
  cheap: boolean,
  fadeTop = 0,
  fadeHeight = 0,
  widthScale = 1,
  capAlpha?: (x: number, y: number, alpha: number) => number,
): void {
  if (pts.length < 2 || stemLp <= 0) {
    return;
  }
  // subdivided pixel spine with per-sample arc position 0..1
  const spine: PtPx[] = [];
  const ts: number[] = [];
  const vs: number[] = [];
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
    const steps = Math.min(
      cheap ? 2 : 6,
      Math.max(1, Math.ceil(d / Math.max(4, unitPx * 0.09))),
    );
    for (let s = i === 1 ? 0 : 1; s <= steps; s += 1) {
      const t = s / steps;
      const u = a[0] + (b[0] - a[0]) * t;
      const v = a[1] + (b[1] - a[1]) * t;
      spine.push({ x: sx(u, v), y: sy(u, v) });
      ts.push((acc + d * t) / total);
      vs.push(v);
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
      const pool = 1 + 0.1 * Math.exp(-t * 5.5);
      return Math.max(0.35, wUnits * unitPx * widthScale * look.stemWidth * 0.5 * (1 - t * look.taper) * pool);
    };
    let wMul = 1;
    let a = Math.min(0.92, alpha * look.stemAlpha);
    if (fadeTop > 0 && fadeHeight > 0) {
      // garden-tall: ink thins with height above the soil
      const vMid = ((vs[i] as number) + (vs[i + 1] as number)) / 2;
      a *= heightFadeFor(vMid / fadeHeight, fadeTop);
    }
    if (!cheap && look.dryness > 0 && longUnits > 0.55 && ta > 0.55) {
      const dryness = 0.5 * look.dryness * ((ta - 0.55) / 0.45);
      const h = hash2(det * 0.913 + i * 3.7, i * 1.31 + order * 91);
      if (h < dryness * 0.3) {
        continue;
      }
      a *= 1 - dryness * 0.45 * h;
      wMul *= 1 - dryness * 0.25 * h;
    }
    if (capAlpha !== undefined) {
      a = capAlpha(p0.x, p0.y, a);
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
      if (!cheap) {
        ctx.beginPath();
        ctx.arc(p1.x, p1.y, w1 * 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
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
  gustPx = 0,
  inkScale = 1,
  look: GardenLook = lookById(),
  stretchY = 1,
  fadeTop = 0,
  glyphGeom?: GardenGeom,
): void {
  // While the plant grows, the brush runs coarse (fewer spine steps, no
  // edge, vein or breakup detail); the settled plant redraws full-size
  // through the bitmap cache, so the growth frames stay inside budget.
  const cheap = growth < 0.999;
  const det = seedFromString(grown.word) % 997;
  const sx = (u: number, v: number) =>
    x +
    u * unitPx * squashX +
    windOffsetPx(windTime, x, y, grown.height > 0 ? v / grown.height : 0, unitPx, gustPx);
  // garden-tall: stems and nodes stretch vertically; leaf bodies
  // stretch less (below), so tall plants keep leaf-shaped leaves.
  const sy = (_u: number, v: number) => y - v * unitPx * stretchY;
  const leafStretch = 1 + (stretchY - 1) * 0.62;
  // Tall plants carry a larger unit; stem ink width stays at the old
  // pixel weight so a 4x stem does not become a 4x-thick stem.
  const stemWScale = fadeTop > 0 ? Math.min(1, 110 / Math.max(1, unitPx)) : 1;
  const fadeAt = (vUnits: number): number =>
    grown.height > 0 ? heightFadeFor(vUnits / grown.height, fadeTop) : 1;
  // glyph-row legibility (garden-gl): cap ink where parts cross a
  // text line inside the column; stems cap per segment (below),
  // smaller parts at their centre.
  const capAt = (px: number, py: number, alpha: number): number =>
    glyphGeom === undefined ? alpha : cappedInkAlpha(alpha, px, py, glyphGeom);
  const isFlower =
    grown.species === "flower" ||
    grown.species === "herb" ||
    grown.species === "creeper" ||
    grown.species === "vine";
  const small = unitPx < 42;
  for (const part of grown.parts) {
    const lp = partProgress(part.order, growth);
    if (lp <= 0.01 && part.type !== "wash") {
      continue;
    }
    switch (part.type) {
      case "wash": {
        if (cheap || look.wash <= 0) break;
        withAlpha(ctx, capAt(sx(part.x, part.y), sy(part.x, part.y), part.alpha * inkScale * look.wash), () => {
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
        drawBrushStem(ctx, palette, part.points, part.w, part.alpha * inkScale, part.order, det, sx, sy, unitPx, stemLp, look, cheap, fadeTop, grown.height, stemWScale, glyphGeom === undefined ? undefined : capAt);
        break;
      }
      case "leaf":
      case "blade": {
        const e = 1 - Math.pow(1 - lp, 2);
        const baseYpx = sy(part.base[0], part.base[1]);
        const lbx = sx(part.base[0], part.base[1]);
        const ltx = sx(part.tip[0], part.tip[1]);
        // leaf body stretches less than the stem spacing does
        const lty = baseYpx - (part.tip[1] - part.base[1]) * unitPx * leafStretch;
        drawWashLeaf(
          ctx,
          palette,
          lbx,
          baseYpx,
          ltx,
          lty,
          part.width * unitPx * squashX,
          part.curve * unitPx,
          capAt((lbx + ltx) / 2, (baseYpx + lty) / 2, part.alpha * inkScale * fadeAt(part.base[1])),
          part.type === "blade",
          e,
          small,
          look,
          cheap,
        );
        break;
      }
      case "petal": {
        if (!isFlower || open < 0.45) break;
        const len = part.len * unitPx * (0.5 + 0.55 * open) * lp;
        const pcx = sx(part.cx, part.cy);
        const pcy = sy(part.cx, part.cy);
        withAlpha(ctx, capAt(sx(part.cx, part.cy), sy(part.cx, part.cy), part.alpha * (0.5 + 0.4 * open) * lp * inkScale * look.petalFill * fadeAt(part.cy)), () => {
          ctx.fillStyle = palette.ink;
          brushPetal(ctx, pcx, pcy, part.angle, len, part.wid * unitPx * (0.5 + 0.5 * open));
        });
        if (cheap) break;
        withAlpha(ctx, capAt(pcx, pcy, 0.2 * open * lp * inkScale * look.petalVein * fadeAt(part.cy)), () => {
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
        withAlpha(ctx, capAt(sx(part.cx, part.cy), sy(part.cx, part.cy), part.alpha * (0.4 + 0.6 * r) * arrived * inkScale * look.budAlpha * fadeAt(part.cy)), () => {
          ctx.fillStyle = palette.ink;
          ctx.beginPath();
          ctx.ellipse(sx(part.cx, part.cy), sy(part.cx, part.cy), Math.max(0.8, part.rx * unitPx * (0.5 + 0.5 * r)), Math.max(1, part.ry * unitPx * r), part.lean, 0, Math.PI * 2);
          ctx.fill();
        });
        break;
      }
      case "bell": {
        withAlpha(ctx, capAt(sx(part.cx, part.cy), sy(part.cx, part.cy), part.alpha * (0.4 + 0.6 * lp) * inkScale * 0.85 * look.bellAlpha * fadeAt(part.cy)), () => {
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
        withAlpha(ctx, capAt(sx(part.x, part.y), sy(part.x, part.y), part.alpha * (0.35 + 0.5 * lp) * inkScale * look.dotAlpha * fadeAt(part.y)), () => {
          ctx.fillStyle = palette.ink;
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
  drawGrownVector(
    ctx,
    palette,
    grown,
    opts.x,
    opts.y,
    opts.unitPx,
    growth,
    open,
    squashX,
    opts.windTime,
    opts.gustPx ?? 0,
    opts.inkScale ?? 1,
    lookById(opts.look),
    opts.stretchY ?? 1,
    opts.fadeTop ?? 0,
    opts.glyphGeom,
  );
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
  inkScale = 1,
  look: GardenLook = lookById(),
  lookId: GardenLookId = lookIdOf(look),
  stretchY = 1,
  fadeTop = 0,
): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const unitBucket = Math.round(unitPx / 4);
  const squashBucket = Math.round(squashX * 20);
  const inkBucket = Math.round(inkScale * 20);
  const stretchBucket = Math.round(stretchY * 20);
  const fadeBucket = Math.round(fadeTop * 20);
  const key = `${cacheWord}|${unitBucket}|${squashBucket}|${openBucket}|i${inkBucket}|${lookId}|${palette.ink}|s${stretchBucket}|f${fadeBucket}`;
  const hit = bitmapCache.get(key);
  if (hit) return hit;
  const pad = Math.max(6, unitPx * 0.24);
  const wPx = Math.max(2, grown.width * unitPx * squashX);
  const hPx = Math.max(2, grown.height * unitPx * stretchY);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(wPx + pad * 2);
  canvas.height = Math.ceil(hPx + pad * 2);
  const cctx = canvas.getContext("2d");
  if (cctx === null) return null;
  drawGrownVector(cctx, palette, grown, pad + wPx / 2, pad + hPx, unitPx, 1, openBucket === 0 ? 0 : openBucket === 1 ? 0.5 : 1, squashX, undefined, 0, inkScale, look, stretchY, fadeTop);
  if (bitmapCache.size > 520) {
    // Evict the oldest fifth instead of clearing all: a clear-all hitch
    // would stall a long session's frame exactly when the cache fills.
    let evict = 100;
    for (const key of bitmapCache.keys()) {
      if (evict <= 0) break;
      bitmapCache.delete(key);
      evict -= 1;
    }
  }
  bitmapCache.set(key, canvas);
  return canvas;
}

const grownCache = new Map<string, GrownBorderPlant>();

/**
 * Grown geometry per plant (word + occurrence + species + mature
 * bucket), cached: a long session's plants stay cheap because the
 * geometry (and below, the bitmap) is built once per bucket.
 */
function grownForPlant(
  plant: Plant,
  forceSpecies?: BorderSpecies,
  mature = false,
): GrownBorderPlant {
  const hasWord = typeof plant.word === "string" && plant.word.trim() !== "";
  const key = hasWord
    ? `${plant.word as string}#${plant.occurrence ?? 0}#${forceSpecies ?? plant.species ?? ""}#${mature ? 1 : 0}`
    : `${plant.kind}-${plant.seed % 35}-${forceSpecies ?? ""}#${mature ? 1 : 0}`;
  const hit = grownCache.get(key);
  if (hit !== undefined) {
    return hit;
  }
  const grown = hasWord
    ? growBorderPlant(plant.word as string, {
        occurrence: plant.occurrence ?? 0,
        forceSpecies: forceSpecies ?? (plant.species as BorderSpecies | undefined),
        mature,
      })
    : growBorderPlant(`${plant.kind}${plant.seed % 7}`, {
        occurrence: plant.seed % 5,
        forceSpecies: forceSpecies ?? KIND_SPECIES[plant.kind] ?? "grass",
        mature,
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

/** One faint root hair under the soil line (p9), in base-relative px (y down). */
export type RootSegment = {
  points: Array<[number, number]>;
  halfWidth: number;
  alpha: number;
};

/** Root polylines for a plant — shared by the 2D brush and the GL tessellator. */
export function rootSegments(seed: number, rootLen: number, unit: number, growth: number): RootSegment[] {
  if (rootLen <= 0 || growth <= 0.05) {
    return [];
  }
  const rand = mulberry32((seed ^ 0x9e37) >>> 0);
  const segments: RootSegment[] = [];
  for (let i = 0; i < 3; i += 1) {
    const off = (i - 1) * rootLen * 0.24;
    const len = rootLen * (i === 1 ? 1 : 0.6 + rand() * 0.22);
    const drift = (rand() - 0.5) * rootLen * 0.55;
    segments.push({
      points: [
        [off, 1],
        [off + drift * 0.4, len * 0.55],
        [off + drift, len],
      ],
      halfWidth: Math.max(0.3, (i === 1 ? 0.45 : 0.325) * unit),
      alpha: (i === 1 ? 0.09 : 0.06) * growth,
    });
  }
  return segments;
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
  ctx.lineCap = "round";
  for (const seg of rootSegments(seed, rootLen, unit, growth)) {
    withAlpha(ctx, seg.alpha, () => {
      ctx.strokeStyle = palette.ink;
      ctx.lineWidth = seg.halfWidth * 2;
      ctx.beginPath();
      seg.points.forEach(([px, py], i) => {
        if (i === 0) ctx.moveTo(x + px, yBase + py);
        else ctx.lineTo(x + px, yBase + py);
      });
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

/**
 * Where one plant stands at `now`: its grown geometry resolved for the
 * gutter it landed in, the drawing origin, rest size, squash, ink and
 * height fade. Shared by the 2D brush (`drawPlant`) and the GL
 * tessellator, so both renderers place every plant identically.
 * Returns null while the plant has not sprouted yet. Stones and
 * pebbles have no placement (they draw through the legacy brush).
 */
export type PlantPlacement = {
  grown: GrownBorderPlant;
  /** drawing origin in sheet px (the plant base after any ground raise) */
  x: number;
  y: number;
  /** soil-line base before the ground-band growth rise (gust field input) */
  baseY: number;
  /** rest drawing pixels per grown unit (before the growth overshoot) */
  unitPx: number;
  squashX: number;
  inkScale: number;
  /** bud opening 0..1 for flower/herb species */
  open: number;
  stretchY: number;
  fadeTop: number;
  tilt: number;
  atFoot: boolean;
  rootLen: number;
  /** full rest height in px (grown.height * unitPx * stretchY) */
  fullH: number;
  growth: number;
  /** wither fade progress 0..1 at placement (0 = living) */
  witherFade: number;
  /** wither droop progress 0..1 at placement (0 = fade-only or living) */
  witherDroop: number;
  matureBucket: number;
  mature: boolean;
  hasWord: boolean;
  /** geom.unit at placement time (export scale; 1 on the live sheet) */
  unit: number;
};

export function placePlant(
  plant: Plant,
  geom: GardenGeom,
  now: number,
  forceOpen: boolean,
): PlantPlacement | null {
  const growth = growthOf(plant, now);
  if (growth <= 0.01) {
    return null;
  }
  const tall = geom.tall === true;
  const unit = geom.unit;
  const base = plantBase(plant, geom);
  const hasWord = typeof plant.word === "string" && plant.word.trim() !== "";
  const matureBucket = maturationBucket(plant, now);
  const mature = matureBucket >= 1;
  let grown = grownForPlant(plant, undefined, mature);
  const marginGutter =
    plant.side === "left"
      ? geom.textLeft
      : plant.side === "right"
        ? geom.w - geom.textRight
        : Number.POSITIVE_INFINITY;
  // A phone gutter (under 44px) holds vertical legible forms — herbs,
  // grass tufts, vines and creepers climbing the gutter, small umbels
  // and flowers — grown tall enough to span lines (see the height
  // boost below). Wide or flat species (bush, tree, reed) regrow as
  // one of these rather than shrinking into a smudge.
  // A sliver gutter (under MIN_GUTTER: the phone's 16px right gutter)
  // sent this margin plant to the foot in plantBase. It draws there as
  // a foot plant — spread by its own fracX across the border — never
  // re-centred and squashed into the sliver, which stacked every such
  // plant into one dark column at the sheet edge.
  const footFallback =
    (plant.side === "left" || plant.side === "right") && marginGutter < MIN_GUTTER * unit;
  const narrowGutter =
    !footFallback && marginGutter < 44 * unit && (plant.side === "left" || plant.side === "right");
  if (
    narrowGutter &&
    grown.species !== "herb" &&
    grown.species !== "grass" &&
    grown.species !== "flower" &&
    grown.species !== "umbel" &&
    grown.species !== "vine" &&
    grown.species !== "creeper" &&
    grown.species !== "fern" &&
    grown.species !== "clover" &&
    grown.species !== "oats"
  ) {
    const picks: BorderSpecies[] = ["herb", "grass", "flower", "umbel", "vine", "creeper", "fern", "clover", "oats"];
    const pick = picks[seedFromString(`${plant.word ?? plant.kind}#${plant.seed}`) % picks.length] as BorderSpecies;
    grown = grownForPlant(plant, pick, mature);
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
  if (footFallback) {
    layerScale = 0.74 + (plant.seed % 3) * 0.1;
  } else if (plant.side === "ground" && geom.ground === true) {
    // The band is composed like the desktop border: tall at the back,
    // low at the front, all on the one soil line (garden draws the
    // back class first).
    layerScale = [1.02, 0.86, 0.7][plant.seed % 3] as number;
  } else if (plant.side === "bottom" || plant.side === "ground") {
    layerScale = 0.74 + (plant.seed % 3) * 0.1;
  }
  // Ink budget by depth: back layers, back rows and deep margins rest
  // paler, so the border recedes in layers (crisp low plants in front,
  // soft tall ones behind) instead of stacking into one dark mass where
  // plants overlap. Text stays the darkest thing on the page.
  let inkScale = 1;
  if (plant.side === "ground" && geom.ground === true) {
    inkScale = [0.62, 0.82, 1][plant.seed % 3] as number;
  } else if (plant.side === "bottom" || plant.side === "ground" || footFallback) {
    inkScale = [1, 0.8, 0.62][plant.seed % 3] as number;
  } else {
    const layerInk = grown.layer === "back" ? 0.76 : grown.layer === "mid" ? 0.9 : 1;
    inkScale = (1 - plant.fracX * 0.4) * layerInk;
    if (narrowGutter) {
      inkScale *= 0.9;
    }
    if (tall) {
      // tall canopies overlap along the gutter; keep the stack pale
      inkScale *= 0.82;
    }
  }
  let zoneScale = 1;
  if (footFallback) {
    zoneScale = 1;
  } else if (plant.side === "left") {
    zoneScale = Math.min(1, Math.max(0.36, geom.textLeft / (58 * unit)));
  } else if (plant.side === "right") {
    zoneScale = Math.min(1, Math.max(0.36, (geom.w - geom.textRight) / (58 * unit)));
  } else if (plant.side === "ground" && geom.ground === true) {
    zoneScale = 0.7;
  }
  // Heights: garden-v2 border forms stood ~2–6 lines. garden-tall
  // (geom.tall, the live sheet) stands ~4x taller — back forms span
  // many lines — with the extra length carried by vertical stretch
  // of stem spacing plus a larger unit, so leaves stay leaf-sized.
  // Exports/specimens keep the composed border heights.
  let layerBasePx =
    grown.layer === "back" ? (tall ? 205 : 112) : grown.layer === "front" ? (tall ? 125 : 66) : tall ? 170 : 92;
  if (plant.side === "ground" && geom.ground === true && !tall) {
    layerBasePx = Math.min(layerBasePx, 78);
  }
  const stretchY = tall ? (grown.layer === "back" ? 2.15 : grown.layer === "front" ? 1.85 : 2) : 1;
  const effTier = tierForPlant(plant, now);
  let unitPx = layerBasePx * unit * effTier * zoneScale * layerScale;
  // Wide-margin plants step down a touch: at full border size their
  // canopies span five lines and tangle into the neighbours. Tall
  // canopies step down further or they merge into one dark thicket.
  if ((plant.side === "left" || plant.side === "right") && !narrowGutter && !footFallback) {
    unitPx *= tall ? 0.62 : 0.85;
  }
  if (narrowGutter) {
    // Phone margins span lines now (garden-v2): 2-4 lines tall by
    // tier, whatever squash the narrow gutter then needs. Tall
    // plants (garden-tall) span ~6-11 lines the same way. The
    // top-fit below still shrinks a plant that would grow through
    // the header band.
    const targetH =
      (tall
        ? Math.min(330, Math.max(180, 180 + (effTier - 0.85) * 130))
        : Math.min(104, Math.max(54, 54 + (effTier - 0.85) * 40))) * unit;
    unitPx = Math.max(unitPx, targetH / Math.max(0.2, grown.height * stretchY));
  }
  // Slow maturation over the following minute: the plant keeps
  // growing a little taller (and leafier, via the mature geometry).
  unitPx *= 1 + maturationOf(plant, now) * 0.16;
  // Roots (p9) live under the soil line: on the phone band the plant
  // stands raised by its root length so roots fit inside the band.
  const rootLenPrelim = Math.min(22 * unit, Math.max(8 * unit, grown.height * unitPx * 0.2));
  const baseY = geom.ground === true ? base.y - rootLenPrelim : base.y;
  // fit inside the gutter horizontally by squashing, never over the text
  let squashX = 1;
  const gutter = footFallback
    ? Number.POSITIVE_INFINITY
    : plant.side === "left"
      ? geom.textLeft
      : plant.side === "right"
        ? geom.w - geom.textRight
        : Number.POSITIVE_INFINITY;
  if (Number.isFinite(gutter)) {
    const want = grown.width * unitPx * 1.25 + 6 * unit;
    squashX = Math.min(
      1,
      Math.max(narrowGutter ? 0.2 : 0.34, (gutter * 0.94) / Math.max(1, want)),
    );
  }
  // Foot plants keep a slot's width: wide canopies squash to their
  // planting slot instead of merging into the neighbours' ink.
  if (plant.side === "ground" || plant.side === "bottom" || footFallback) {
    const slotW = (plant.side === "ground" && geom.ground === true ? 58 : 76) * unit;
    const wantW = grown.width * unitPx;
    squashX = Math.min(squashX, Math.max(0.3, slotW / Math.max(1, wantW)));
  }
  const estH = grown.height * unitPx * stretchY * growth;
  // foot plants shrink to fit below the text block — except tall
  // plants (garden-tall), which rise well into the text above: the
  // sheet canvas sits under the transparent textarea, so glyphs
  // always paint over the stems, and ink fades with height (below).
  const atFoot =
    plant.side === "bottom" ||
    plant.side === "ground" ||
    (plant.side === "left" && geom.textLeft < MIN_GUTTER * unit) ||
    (plant.side === "right" && geom.w - geom.textRight < MIN_GUTTER * unit);
  if (atFoot && !tall && geom.textBottom !== undefined && estH > 0) {
    const avail = Math.max(8 * unit, baseY - (geom.textBottom + 6 * unit));
    if (estH > avail) {
      unitPx *= Math.min(1, Math.max(0.2, avail / estH));
    }
  }
  if (geom.ground === true) {
    const avail = Math.max(8 * unit, baseY - 3 * unit);
    const gh = grown.height * unitPx * stretchY;
    if (gh > avail) {
      unitPx *= Math.min(1, Math.max(0.22, avail / gh));
    }
  }
  // never grow through the header band (tall plants may use most of
  // the pad and keep a higher shrink floor, or a plant rooted near
  // the first line crushes into a dark knot)
  const minTop =
    geom.ground === true ? 3 * unit : tall ? 10 * unit : (geom.topPad ?? 14 * unit);
  const fullH = grown.height * unitPx * stretchY;
  if (baseY - fullH < minTop && fullH > 0) {
    unitPx *= Math.min(1, Math.max(tall ? 0.38 : 0.25, (baseY - minTop) / fullH));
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
  if ((plant.side === "left" || plant.side === "right") && !footFallback) {
    // tall canopies keep a small clear margin from the glyphs so a
    // bud chain at the canopy edge never sits on a letterform
    const edgeClear = tall ? 5 * unit : 0;
    const lo = plant.side === "left" ? 0 : geom.textRight + edgeClear;
    const hi = plant.side === "left" ? geom.textLeft - edgeClear : geom.w;
    const tiltShift = Math.abs(tilt) * fullH * 1.2;
    const wPx = grown.width * unitPx * squashX * 1.25 + unitPx * 0.2 + tiltShift * 2;
    drawX = hi - lo > wPx ? Math.min(hi - wPx / 2, Math.max(lo + wPx / 2, base.x)) : (lo + hi) / 2;
  }
  const y = baseY + (geom.ground === true ? (1 - growth) * 9 * unit : 0);
  const rootLen = Math.min(24 * unit, Math.max(7 * unit, grown.height * unitPx * 0.2));
  // Always alive (garden-v2): each grown plant breathes from its base
  // on its own slow phase, amplitude growing with its height, and a
  // travelling gust bends it further as the front passes. The bitmap
  // path rotates the cached bitmap about the base; the vector path
  // adds the same bend through sway plus a height-scaled gust shear.
  const still = now > 1e12;
  const swayAmp = 0.005 + Math.min(0.018, fullH * 0.0001);
  const swayPhase = (plant.seed % 628) / 100;
  const sway = still
    ? 0
    : Math.sin(now * 0.0008 + swayPhase) * swayAmp * Math.min(1, growth * 1.4);
  const gust = still ? 0 : gustStrengthAt(drawX, baseY, geom.w, geom.h, now);
  const gustBend = still ? 0 : gust * 0.05 * gustDirection(now);
  const gustPx = still ? 0 : gust * fullH * 0.16 * gustDirection(now);
  // Stem overshoot while growing: the whole plant stretches a few
  // percent past its rest size near the end of growth, then settles.
  const rawGrowth = rawGrowthOf(plant, now);
  const displayUnitPx =
    rawGrowth >= 1 ? unitPx : unitPx * (0.3 + 0.7 * Math.max(0.1, easeOutBack(clamp01(rawGrowth * 1.02))));
  const windTime = now > 1e12 ? undefined : now;
  // garden-tall ink fade by height: foot plants rising into the text
  // fade hardest, gutter plants (kept inside their gutter) least.
  const fadeTop = tall
    ? plant.side === "bottom" || plant.side === "ground" || footFallback
      ? 0.95
      : narrowGutter
        ? 0.6
        : 0.7
    : 0;
  return {
    grown,
    x: drawX,
    y,
    baseY,
    unitPx,
    squashX,
    inkScale,
    open,
    stretchY,
    fadeTop,
    tilt,
    atFoot,
    rootLen,
    fullH,
    growth,
    witherFade: witherFadeOf(plant, now),
    witherDroop: witherDroopOf(plant, now),
    matureBucket,
    mature,
    hasWord,
    unit,
  };
}

/**
 * Stem overshoot while growing: the plant stretches a few percent past
 * its rest size near the end of growth, then settles. 1 at rest.
 */
export function plantDisplayScale(plant: Plant, now: number): number {
  const rawGrowth = rawGrowthOf(plant, now);
  return rawGrowth >= 1
    ? 1
    : 0.3 + 0.7 * Math.max(0.1, easeOutBack(clamp01(rawGrowth * 1.02)));
}

/** Draw one plant at its grown fraction for `now`. `forceOpen` blooms buds (the printed postcard). */
export function drawPlant(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  plant: Plant,
  geom: GardenGeom,
  now: number,
  forceOpen: boolean,
  look: GardenLookId | GardenLook = DEFAULT_LOOK_ID,
): void {
  const lookObj = lookById(look);
  const lookId = lookIdOf(look);
  // Withering (garden-wither): the Canvas2D approximation of the GL
  // droop — an eased extra sway that tips the plant over about its
  // base (seeded direction) under the same fade the shader applies.
  const witherFade = witherFadeOf(plant, now);
  const witherDroop = witherDroopOf(plant, now);
  const witherAlpha = witherFade > 0 ? witherAlphaOf(witherFade) : 1;
  if (plant.kind === "stone" || plant.kind === "pebbles") {
    if (witherAlpha < 1) {
      ctx.save();
      ctx.globalAlpha *= witherAlpha;
      drawLegacyPlant(ctx, palette, plant, geom, now, forceOpen);
      ctx.restore();
    } else {
      drawLegacyPlant(ctx, palette, plant, geom, now, forceOpen);
    }
    return;
  }
  if (witherAlpha < 1) {
    ctx.save();
    ctx.globalAlpha *= witherAlpha;
    drawPlantWither(ctx, palette, plant, geom, now, forceOpen, lookObj, lookId, witherDroop);
    ctx.restore();
    return;
  }
  drawPlantWither(ctx, palette, plant, geom, now, forceOpen, lookObj, lookId, witherDroop);
}

function drawPlantWither(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  plant: Plant,
  geom: GardenGeom,
  now: number,
  forceOpen: boolean,
  lookObj: GardenLook,
  lookId: GardenLookId,
  witherDroop: number,
): void {
  const placed = placePlant(plant, geom, now, forceOpen);
  if (placed === null) {
    return;
  }
  const {
    grown,
    x: drawX,
    y,
    unitPx,
    squashX,
    inkScale,
    open,
    stretchY,
    fadeTop,
    tilt,
    atFoot,
    rootLen,
    fullH,
    growth,
    matureBucket,
    hasWord,
    unit,
  } = placed;
  // Always alive (garden-v2): each grown plant breathes from its base
  // on its own slow phase, amplitude growing with its height, and a
  // travelling gust bends it further as the front passes. The bitmap
  // path rotates the cached bitmap about the base; the vector path
  // adds the same bend through sway plus a height-scaled gust shear.
  const still = now > 1e12;
  const swayAmp = 0.005 + Math.min(0.018, fullH * 0.0001);
  const swayPhase = (plant.seed % 628) / 100;
  const sway = still
    ? 0
    : Math.sin(now * 0.0008 + swayPhase) * swayAmp * Math.min(1, growth * 1.4);
  const gust = still ? 0 : gustStrengthAt(drawX, placed.baseY, geom.w, geom.h, now);
  const gustBend = still ? 0 : gust * 0.05 * gustDirection(now);
  const gustPx = still ? 0 : gust * fullH * 0.16 * gustDirection(now);
  // Wither droop (2D approximation): tip over about the base along a
  // seeded direction as the droop eases in; living motion stills.
  const droopEase = witherDroop * witherDroop * (3 - 2 * witherDroop);
  const droopSway = (plant.seed % 2 === 0 ? 1 : -1) * droopEase * 1.35;
  const totalSway = sway * (1 - droopEase) + droopSway;
  const totalGustBend = gustBend * (1 - droopEase);
  const displayUnitPx = unitPx * plantDisplayScale(plant, now);
  const windTime = now > 1e12 ? undefined : now;
  // Glyph-row cap (garden-gl): a settled bitmap is position-blind, so
  // a plant whose canopy crosses the text column draws as vector
  // instead, where the cap can follow its stems across the rows.
  const canopyW = grown.width * unitPx * squashX * 1.25 + unitPx * 0.2;
  const crossesText =
    geom.rowCap !== undefined &&
    drawX + canopyW / 2 > geom.textLeft &&
    drawX - canopyW / 2 < geom.textRight;
  if (growth >= 0.999 && !crossesText && !isWithering(plant)) {
    const openBucket =
      grown.species !== "flower" && grown.species !== "herb" ? 2 : open < 0.45 ? 0 : open < 0.85 ? 1 : 2;
    const bmp = bitmapFor(
      grown,
      `${hasWord ? `${plant.word as string}#${plant.occurrence ?? 0}` : `${plant.kind}-${plant.seed % 35}`}#${grown.species}#m${matureBucket}`,
      palette,
      displayUnitPx,
      squashX,
      openBucket,
      inkScale,
      lookObj,
      lookId,
      stretchY,
      fadeTop,
    );
    if (bmp !== null) {
      const pad = Math.max(6, unitPx * 0.24);
      const wPx = grown.width * unitPx * squashX * 1.25 + unitPx * 0.2;
      ctx.save();
      ctx.translate(drawX, y);
      ctx.rotate(totalSway + tilt + totalGustBend);
      ctx.drawImage(bmp, -pad - wPx / 2, -(bmp.height - pad));
      ctx.restore();
      if (atFoot) {
        drawRoots(ctx, palette, drawX, y, rootLen, plant.seed, unit, growth);
      }
      return;
    }
  }
  drawBorderPlant(ctx, palette, grown, {
    x: drawX,
    y,
    unitPx: displayUnitPx,
    growth,
    open,
    squashX,
    inkScale,
    sway: totalSway + tilt + totalGustBend,
    windTime,
    gustPx,
    look: lookObj,
    stretchY,
    fadeTop,
    glyphGeom: geom,
  });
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

/** True while anything is still growing, unfolding or withering at `now`. */
export function plantIsAnimating(plant: Plant, now: number): boolean {
  if (isWithering(plant) && witherFadeOf(plant, now) < 1) {
    return true;
  }
  if (plant.animStartAt !== undefined && plant.animDurationMs !== undefined) {
    if (now < plant.animStartAt + plant.animDurationMs) {
      return true;
    }
  } else if (
    plant.animTo === undefined &&
    plant.bornAt > 0 &&
    now - plant.bornAt < growDurationMs(plant) + 60
  ) {
    return true;
  }
  if (plant.openedAt !== null && plant.openedAt > 0 && now - plant.openedAt < OPEN_MS + 60) {
    return true;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Long climbing vines (garden-v2): planned in grow/vines.ts, painted */
/* here. Each vine is cached as a bitmap per length bucket (a quarter */
/* line of climb); when the writer's words extend it past a bucket    */
/* the bitmap is redrawn once. Per frame a vine costs one rotated     */
/* drawImage about its root — breathing sway plus the passing gust.   */
/* ------------------------------------------------------------------ */

const vineBitmapCache = new Map<string, HTMLCanvasElement>();

function paintVineVector(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  geom: VineGeometry,
  unit: number,
  small: boolean,
  ox: number,
  oy: number,
  seed: number,
  look: GardenLook = lookById(),
): void {
  const det = seed % 997;
  const sx = (u: number): number => ox + u;
  const sy = (_u: number, v: number): number => oy - v;
  // Long vines keep the pixel weights they were tuned at (they are the
  // pale back layer), so the look multipliers are divided back out; the
  // harder taper still applies.
  const stem = (
    pts: Array<[number, number]>,
    widthPx: number,
    alpha: number,
    order: number,
  ): void => {
    if (pts.length < 2) return;
    drawBrushStem(
      ctx,
      palette,
      pts.map((p): [number, number] => [p[0], -p[1]]),
      widthPx / look.stemWidth,
      alpha / look.stemAlpha,
      order,
      det,
      sx,
      sy,
      1,
      1,
      look,
      false,
    );
  };
  stem(geom.points, Math.max(1.1, 1.7 * unit), 0.5, 0.05);
  for (const branch of geom.branches) {
    stem(branch, Math.max(0.8, 1.2 * unit), 0.46, 0.3);
  }
  for (const curl of geom.curls) {
    stem(curl, Math.max(0.7, 0.9 * unit), 0.42, 0.45);
  }
  stem(geom.tipCurl, Math.max(0.7, 0.9 * unit), 0.46, 0.85);
  const leaf = (l: VineGeometry["leaves"][number], alpha: number): void => {
    drawWashLeaf(
      ctx,
      palette,
      ox + l.bx,
      oy + l.by,
      ox + l.tx,
      oy + l.ty,
      l.width,
      l.curve,
      alpha / look.leafFill,
      false,
      1,
      small,
      look,
      false,
    );
  };
  for (const l of geom.leaves) leaf(l, 0.7);
  for (const l of geom.branchLeaves) leaf(l, 0.6);
  for (const bloom of geom.blooms) {
    const cx = ox + bloom.x;
    const cy = oy + bloom.y;
    if (bloom.kind === "bud") {
      withAlpha(ctx, bloom.accent ? 0.58 : 0.42, () => {
        ctx.fillStyle = palette.ink;
        ctx.beginPath();
        ctx.ellipse(cx, cy, bloom.r * 0.62, bloom.r * 0.95, 0.2, 0, Math.PI * 2);
        ctx.fill();
      });
    } else {
      for (let i = 0; i < 5; i += 1) {
        const angle = -Math.PI / 2 + (i * Math.PI * 2) / 5 + (seed % 5) * 0.06;
        withAlpha(ctx, 0.22, () => {
          ctx.fillStyle = palette.ink;
          brushPetal(ctx, cx, cy, angle, bloom.r * 1.7, bloom.r * 0.85);
        });
      }
      withAlpha(ctx, bloom.accent ? 0.7 : 0.45, () => {
        ctx.fillStyle = palette.ink;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(1.2, bloom.r * 0.42), 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }
}

function vineBitmapFor(
  geom: VineGeometry,
  palette: GardenPalette,
  unit: number,
  small: boolean,
  seed: number,
  look: GardenLook = lookById(),
): { canvas: HTMLCanvasElement; ox: number; oy: number } | null {
  if (typeof document === "undefined") return null;
  const pad = Math.max(6, 7 * unit);
  const wPx = Math.max(2, geom.bounds.maxDx - geom.bounds.minDx + pad * 2);
  const hPx = Math.max(2, -geom.bounds.topDy + pad * 2);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(wPx);
  canvas.height = Math.ceil(hPx);
  const cctx = canvas.getContext("2d");
  if (cctx === null) return null;
  const ox = -geom.bounds.minDx + pad;
  const oy = -geom.bounds.topDy + pad;
  paintVineVector(cctx, palette, geom, unit, small, ox, oy, seed, look);
  return { canvas, ox, oy };
}

/**
 * Vine plans and per-bucket geometry are pure in (layout, length
 * bucket) — every root is seed-fixed since garden-tall — and stable
 * while idle; memoizing them keeps the breathing repaint to bitmap
 * blits. The garden's layout cache returns the same layout object
 * until text or width changes.
 */
let vinePlanCache: { layout: WeaveLayout; vines: VinePlant[] } | null = null;
const vineGeomCache = new WeakMap<VinePlant, { layout: WeaveLayout; bucket: number; geom: VineGeometry }>();

function vinePlanMemo(layout: WeaveLayout): VinePlant[] {
  if (vinePlanCache !== null && vinePlanCache.layout === layout) {
    return vinePlanCache.vines;
  }
  const vines = planVines(layout);
  vinePlanCache = { layout, vines };
  return vines;
}

/**
 * Paint every long vine for a layout at the current word count.
 * `instant` (export) draws each vine at full length, still. Cull
 * bounds (sheet px) skip vines wholly outside the visible band.
 */
export function drawVinePlan(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  layout: WeaveLayout,
  totalWords: number,
  now: number,
  opts: {
    instant?: boolean;
    cullTop?: number;
    cullBottom?: number;
    /** paint only this vine index (chunked idle rendering) */
    onlyVine?: number;
    /** brush look; defaults to DEFAULT_LOOK_ID */
    look?: GardenLookId | GardenLook;
  } = {},
): void {
  const lookObj = lookById(opts.look);
  const lookId = lookIdOf(opts.look);
  const vines = vinePlanMemo(layout);
  if (vines.length === 0) return;
  const unit = layout.unit;
  const sheetW = layout.sheetRight ?? layout.textRight + 200 * unit;
  const lastLine = layout.lines[layout.lines.length - 1];
  const sheetH = lastLine !== undefined ? lastLine.top + layout.lh * 2 : layout.lh * 10;
  const gutterW =
    vines[0] !== undefined
      ? Math.max(...vines.map((v) => (v.side === "left" ? layout.textLeft : sheetW - layout.textRight)))
      : 0;
  const small = gutterW < 44 * unit;
  for (let vineIndex = 0; vineIndex < vines.length; vineIndex += 1) {
    if (opts.onlyVine !== undefined && vineIndex !== opts.onlyVine) continue;
    const vine = vines[vineIndex] as VinePlant;
    const grownLines = opts.instant === true ? vine.maxLines : vineLinesGrown(vine, totalWords);
    const topY = vine.rootY - grownLines * layout.lh;
    if (opts.cullTop !== undefined && vine.rootY < opts.cullTop - 80) continue;
    if (opts.cullBottom !== undefined && topY > opts.cullBottom + 80) continue;
    // Quantize to the cache bucket so a hit's geometry (and root
    // offset) matches the bitmap it was built from.
    const quantizedLines = Math.round(grownLines * 3) / 3;
    const geomBucket = Math.round(quantizedLines * 3);
    const geomHit = vineGeomCache.get(vine);
    let geom: VineGeometry;
    if (geomHit !== undefined && geomHit.layout === layout && geomHit.bucket === geomBucket) {
      geom = geomHit.geom;
    } else {
      geom = vineGeometry(vine, layout, Math.max(0.4, quantizedLines));
      vineGeomCache.set(vine, { layout, bucket: geomBucket, geom });
    }
    const still = opts.instant === true || now > 1e12;
    const swayAmp = 0.002 + Math.min(0.004, grownLines * layout.lh * 0.000006);
    const sway = still
      ? 0
      : Math.sin(now * 0.0007 + (vine.seed % 628) / 100) * swayAmp +
        gustStrengthAt(vine.rootX, vine.rootY, sheetW, sheetH, now) *
          0.02 *
          gustDirection(now);
    const bucket = Math.round(grownLines * 3);
    const key = `${vine.id}|${bucket}|${Math.round(unit * 10)}|${Math.round(vine.rootX)}|${Math.round(vine.rootY)}|${Math.round(layout.textLeft)}|${lookId}|${palette.ink}`;
    let bmp = vineBitmapCache.get(key);
    if (bmp === undefined) {
      const made = vineBitmapFor(geom, palette, unit, small, vine.seed, lookObj);
      if (made !== null) {
        bmp = made.canvas;
        if (vineBitmapCache.size > 240) {
          let evict = 60;
          for (const k of vineBitmapCache.keys()) {
            if (evict <= 0) break;
            vineBitmapCache.delete(k);
            evict -= 1;
          }
        }
        vineBitmapCache.set(key, bmp);
        ctx.save();
        ctx.translate(vine.rootX, vine.rootY);
        if (sway !== 0) ctx.rotate(sway);
        ctx.drawImage(bmp, -made.ox, -made.oy);
        ctx.restore();
        continue;
      }
    }
    if (bmp !== undefined) {
      // The bitmap's root offset is recomputed from the same geometry
      // bounds the cache was built with (same bucket, same layout).
      const pad = Math.max(6, 7 * unit);
      const ox = -geom.bounds.minDx + pad;
      const oy = -geom.bounds.topDy + pad;
      ctx.save();
      ctx.translate(vine.rootX, vine.rootY);
      if (sway !== 0) ctx.rotate(sway);
      ctx.drawImage(bmp, -ox, -oy);
      ctx.restore();
      continue;
    }
    // No DOM bitmaps (tests): paint the vector directly.
    ctx.save();
    ctx.translate(vine.rootX, vine.rootY);
    if (sway !== 0) ctx.rotate(sway);
    paintVineVector(ctx, palette, geom, unit, small, 0, 0, vine.seed, lookObj);
    ctx.restore();
  }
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
