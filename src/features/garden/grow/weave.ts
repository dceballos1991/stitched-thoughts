// Plants in and behind the writing (weave): three restrained layers
// grown procedurally from the words, placed only where measured text
// geometry leaves room. The planner is pure: it takes word and line
// boxes measured from the mirror (live sheet) or from canvas text
// metrics (postcard export) and decides which words earn a plant —
//   behind  tall thin forms rising from just under their anchor line
//           up behind the column like a watermark (~1 per 120 words,
//           never two within sight of each other),
//   tendril a pea-like climber: the stem grows continuously out of a
//           margin plant's base (or a small sprig where the margin is
//           bare), climbs the gutter, then arches into the leading
//           above its line — leaves all the way, ending in a curl, a
//           bud or a tiny flower (~1 per 70 words). A rarer form
//           climbs the gutter and reaches diagonally into the empty
//           trailing space at a paragraph's last line instead.
//   sprout  a tiny 2-leaf sprout in a paragraph gap, at the end of a
//           short last line, or (rarest) in a double space.
// Nothing here knows about the DOM: builders measure, the planner
// chooses, the drawer paints. The line being typed and the two lines
// above it stay completely clear (see weaveGrowth).
import { mulberry32, seedFromString } from "../plants";
import type { GardenPalette } from "../draw";

export type WeaveWord = { word: string; index: number; x0: number; x1: number };

export type WeaveLine = {
  index: number;
  top: number;
  words: WeaveWord[];
  blank: boolean;
  /** last line of a paragraph (a blank line or the sheet end follows) */
  paragraphLast: boolean;
};

export type WeaveLayout = {
  lines: WeaveLine[];
  textLeft: number;
  textRight: number;
  lh: number;
  /** drawing pixels per css pixel (export scale; 1 on the live sheet) */
  unit: number;
  /** sheet edges in drawing pixels, when the builder knows them */
  sheetLeft?: number;
  sheetRight?: number;
  /**
   * Bases of the real margin plants (side plants only), in drawing
   * pixels. Tendril stems grow out of these bases so the climber is
   * visibly continuous with a margin plant; builders that cannot
   * supply them get sprig-footed tendrils instead.
   */
  marginBases?: Array<{ x: number; y: number; side: "left" | "right" }>;
};

export type BehindForm = "reeds" | "fountain" | "branch";

export type WeavePlant =
  | {
      layer: "behind";
      word: string;
      index: number;
      anchorLine: number;
      x: number;
      baseY: number;
      height: number;
      lean: number;
      form: BehindForm;
      seed: number;
    }
  | {
      layer: "tendril";
      word: string;
      index: number;
      anchorLine: number;
      side: "left" | "right";
      /** arch into the leading, or climb into a line-end trailing gap */
      variant: "arch" | "line-end";
      /** stem foot: a real margin plant's base, or a sprig in the gutter */
      originX: number;
      originY: number;
      fromMarginPlant: boolean;
      tipX: number;
      tipY: number;
      /** arch: inward reach from the column edge; line-end: gap reach */
      inward: number;
      /** line-end only: last word's right edge; nothing crosses it */
      gapLeftX: number;
      tipKind: "curl" | "bud" | "flower";
      seed: number;
    }
  | {
      layer: "sprout";
      kind: "gap" | "line-end" | "double-space";
      word: string;
      index: number;
      anchorLine: number;
      x: number;
      baseY: number;
      height: number;
      maxLeft: number;
      maxRight: number;
      seed: number;
    };

/** Baseline offset inside a line box, as a fraction of the line height. */
const BASELINE_FRAC = 0.72;

function hash01(word: string, index: number, tag: string): number {
  return seedFromString(`${word}#${index}#${tag}`) / 4294967296;
}

function plantSeed(word: string, index: number, tag: string): number {
  return seedFromString(`${word}#${index}#${tag}#seed`);
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/**
 * Choose the weave plants for a measured layout. Deterministic from
 * the words and their order: the same text on the same layout always
 * grows the same weave. Densities are ceilings, not targets — the
 * spacing strides below already keep behind plants a whole screen
 * apart, so two are never in view at once.
 */
/* Leading tendrils were parked (Opus review, 2026-12-13) because thin
   runners lying in the leading read as underlines. The redesign grows
   each one out of a margin plant's base: a leafy stem climbs the
   gutter (mostly vertical, never a baseline-parallel run), then arches
   a short way into the leading and ends in a curl, bud or tiny flower.
   The inward arch stays inside the measured leading band and the
   line-end form inside the measured trailing gap, so no painted point
   ever crosses a glyph box. */
export const WEAVE_TENDRILS_ENABLED = true;

/**
 * Leading band inside the column, as fractions of lh from the line
 * top: below the descenders of the line above (baseline 0.72 lh,
 * descenders to ~0.88 lh, i.e. -0.12) and above the ascenders of the
 * line below (accents from ~0.18 lh). The same band the parked
 * runners used.
 */
export const TENDRIL_BAND_TOP = -0.08;
export const TENDRIL_BAND_BOT = 0.15;

/**
 * Where a tendril stem is footed: the nearest real margin plant base
 * beside the anchor line (or the line below it, so the stem always
 * climbs up), unused by an earlier tendril in this plan; otherwise a
 * sprig point in the gutter at the anchor line's own height.
 */
function pickTendrilOrigin(
  layout: WeaveLayout,
  side: "left" | "right",
  lineTop: number,
  rng: () => number,
  used: Set<string>,
): { x: number; y: number; fromMarginPlant: boolean } {
  const { lh, unit: u, textLeft, textRight } = layout;
  const targetX = side === "left" ? textLeft - 11 * u : textRight + 11 * u;
  const targetY = lineTop + lh * 0.95;
  let best: { x: number; y: number } | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const base of layout.marginBases ?? []) {
    if (base.side !== side) continue;
    if (base.y < lineTop + lh * 0.45 || base.y > lineTop + lh * 1.85) continue;
    const key = `${base.x.toFixed(1)},${base.y.toFixed(1)}`;
    if (used.has(key)) continue;
    const score = Math.abs(base.y - targetY) + 0.4 * Math.abs(base.x - targetX);
    if (score < bestScore) {
      bestScore = score;
      best = base;
    }
  }
  // A base deep in a wide margin would send the stem on a long
  // shallow traverse across the gutter; only near-edge bases earn a
  // climber, the rest of the time a sprig feet it at the edge.
  const edgeX = side === "left" ? textLeft : textRight;
  if (best !== null && Math.abs(best.x - edgeX) <= 48 * u) {
    used.add(`${best.x.toFixed(1)},${best.y.toFixed(1)}`);
    return { x: best.x, y: best.y, fromMarginPlant: true };
  }
  let x =
    side === "left"
      ? Math.max(6.5 * u, textLeft - (9 + rng() * 4) * u)
      : textRight + (9 + rng() * 4) * u;
  if (layout.sheetRight !== undefined && side === "right") {
    x = Math.min(x, layout.sheetRight - 5 * u);
  }
  if (side === "left") x = Math.min(x, textLeft - 4 * u);
  return { x, y: lineTop + lh * (0.72 + rng() * 0.35), fromMarginPlant: false };
}

export function planWeave(
  layout: WeaveLayout,
  { tendrils = WEAVE_TENDRILS_ENABLED }: { tendrils?: boolean } = {},
): WeavePlant[] {
  const { lines, textLeft, textRight, lh, unit } = layout;
  if (lines.length === 0 || lh <= 0) return [];
  const colW = Math.max(1, textRight - textLeft);
  const firstTop = lines[0]?.top ?? 0;
  const plants: WeavePlant[] = [];

  const words: Array<{ box: WeaveWord; line: number }> = [];
  for (const line of lines) {
    for (const box of line.words) words.push({ box, line: line.index });
  }

  // 1. Behind: ~1 per 120 words, spaced at least 118 words apart.
  let lastBehind = -1000;
  for (const { box, line } of words) {
    if (box.index < 30 || box.index - lastBehind < 118) continue;
    if (hash01(box.word, box.index, "behind") >= 0.62) continue;
    const seed = plantSeed(box.word, box.index, "behind");
    const rng = mulberry32(seed);
    const formPick = rng();
    const form: BehindForm = formPick < 0.4 ? "reeds" : formPick < 0.72 ? "fountain" : "branch";
    // Base just under the anchor line (a margin plant beside its own
    // line, stems rising behind the lines above). Anchoring at the
    // paragraph foot instead would leave the plant crushed by the
    // caret clear-zone for the whole paragraph while typing.
    const anchorLineObj = lines[line] as WeaveLine;
    const baseY = anchorLineObj.top + lh * (BASELINE_FRAC + 0.4);
    let height =
      form === "reeds"
        ? lh * (3.2 + rng() * 1.4)
        : form === "fountain"
          ? lh * (2.4 + rng() * 1.0)
          : lh * (3.6 + rng() * 1.6);
    // never grow above the text block's top
    height = Math.min(height, baseY - (firstTop - lh * 0.4));
    if (height < lh * 1.7) continue;
    lastBehind = box.index;
    let x = textLeft + colW * (0.14 + rng() * 0.72);
    let lean = 0;
    if (form === "branch") {
      // a slender branch rises from a margin and leans in behind the text
      const fromLeft = rng() < 0.5;
      x = fromLeft ? textLeft + (4 + rng() * 8) * unit : textRight - (4 + rng() * 8) * unit;
      lean = (fromLeft ? 1 : -1) * (colW * (0.1 + rng() * 0.12));
    }
    plants.push({
      layer: "behind",
      word: box.word,
      index: box.index,
      anchorLine: line,
      x,
      baseY,
      height,
      lean,
      form,
      seed,
    });
  }

  // 2. Into the text: a climber footed on a margin plant beside the
  // word's line, climbing the gutter and arching into the leading
  // above it (or reaching into a line-end trailing gap), ~1 per 70
  // words, spaced at least 62 words apart. Same caps as the parked
  // runners; the shape is what changes.
  let lastTendril = -1000;
  const usedOrigins = new Set<string>();
  for (const { box, line } of tendrils ? words : []) {
    if (line < 1 || box.index - lastTendril < 62) continue;
    if (hash01(box.word, box.index, "tendril") >= 0.5) continue;
    const seed = plantSeed(box.word, box.index, "tendril");
    const rng = mulberry32(seed);
    const side: "left" | "right" = rng() < 0.5 ? "left" : "right";
    const lineObj = lines[line] as WeaveLine;
    const lineTop = lineObj.top;
    const origin = pickTendrilOrigin(layout, side, lineTop, rng, usedOrigins);
    // The line-end form needs measured empty trailing space on a
    // paragraph-last line (right side only: line starts have none).
    let variant: Extract<WeavePlant, { layer: "tendril" }>["variant"] = "arch";
    let gapLeftX = side === "left" ? textLeft : textRight;
    let inward = Math.min(colW * 0.09, (20 + rng() * 10) * unit);
    let tipX = side === "left" ? textLeft + inward : textRight - inward;
    // the arch rises all the way into its tip, pea-tendril fashion,
    // using nearly the whole leading band over a short reach so no
    // run of it lies anywhere near parallel to the baseline
    let tipY = lineTop - lh * (0.055 + rng() * 0.02);
    if (side === "right" && lineObj.paragraphLast && lineObj.words.length > 0) {
      const lastWord = lineObj.words[lineObj.words.length - 1] as WeaveWord;
      const trailing = textRight - lastWord.x1;
      if (trailing >= Math.max(34 * unit, lh * 1.1) && rng() < 0.7) {
        const reach = Math.min(trailing - 8 * unit, (16 + rng() * 20) * unit + trailing * 0.15);
        if (reach >= 12 * unit) {
          variant = "line-end";
          gapLeftX = lastWord.x1;
          inward = reach;
          tipX = textRight - reach;
          tipY = lineTop + lh * (0.4 + rng() * 0.18);
        }
      }
    }
    if (inward < 12 * unit) continue;
    lastTendril = box.index;
    const tipRoll = rng();
    const tipKind: Extract<WeavePlant, { layer: "tendril" }>["tipKind"] =
      variant === "line-end"
        ? tipRoll < 0.3
          ? "curl"
          : tipRoll < 0.55
            ? "bud"
            : "flower"
        : tipRoll < 0.4
          ? "curl"
          : tipRoll < 0.75
            ? "bud"
            : "flower";
    plants.push({
      layer: "tendril",
      word: box.word,
      index: box.index,
      anchorLine: line,
      side,
      variant,
      originX: origin.x,
      originY: origin.y,
      fromMarginPlant: origin.fromMarginPlant,
      tipX,
      tipY,
      inward,
      gapLeftX,
      tipKind,
      seed,
    });
  }

  // 3a. Inside: a tiny sprout in a paragraph gap (the blank line).
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] as WeaveLine;
    if (!line.blank) continue;
    if (i > 0 && (lines[i - 1] as WeaveLine).blank) continue;
    const following = lines.slice(i + 1).find((l) => l.words.length > 0);
    if (following === undefined) continue;
    const first = following.words[0] as WeaveWord;
    if (hash01(first.word, first.index, "gap-sprout") >= 0.55) continue;
    const seed = plantSeed(first.word, first.index, "gap-sprout");
    const rng = mulberry32(seed);
    const x = Math.min(
      textRight - 6 * unit,
      Math.max(textLeft + 4 * unit, first.x0 + (36 + rng() * 140) * unit),
    );
    plants.push({
      layer: "sprout",
      kind: "gap",
      word: first.word,
      index: first.index,
      anchorLine: i,
      x,
      baseY: line.top + lh * BASELINE_FRAC,
      height: lh * (0.48 + rng() * 0.2),
      maxLeft: Math.min(x - textLeft, lh * 0.55),
      maxRight: Math.min(textRight - x, lh * 0.55),
      seed,
    });
  }

  // 3b. Inside: a sprout at the end of a short paragraph-last line,
  // in the empty space after the last word.
  for (const line of lines) {
    if (!line.paragraphLast || line.words.length === 0) continue;
    const last = line.words[line.words.length - 1] as WeaveWord;
    const trailing = textRight - last.x1;
    if (trailing < Math.max(34 * unit, lh * 1.05)) continue;
    if (hash01(last.word, last.index, "end-sprout") >= 0.38) continue;
    const seed = plantSeed(last.word, last.index, "end-sprout");
    const rng = mulberry32(seed);
    const x = last.x1 + (5 + rng() * 4) * unit;
    plants.push({
      layer: "sprout",
      kind: "line-end",
      word: last.word,
      index: last.index,
      anchorLine: line.index,
      x,
      baseY: line.top + lh * BASELINE_FRAC,
      height: lh * (0.38 + rng() * 0.16),
      maxLeft: Math.max(0, x - last.x1 - 2 * unit),
      maxRight: Math.min(textRight - x - 2 * unit, lh * 0.6),
      seed,
    });
  }

  // 3c. Inside, rarest: a sprout in a double space between words.
  for (const line of lines) {
    if (line.words.length < 3) continue;
    const gaps: number[] = [];
    for (let i = 1; i < line.words.length; i += 1) {
      gaps.push(
        (line.words[i] as WeaveWord).x0 - (line.words[i - 1] as WeaveWord).x1,
      );
    }
    const sorted = [...gaps].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] as number;
    for (let i = 1; i < line.words.length; i += 1) {
      const gap = gaps[i - 1] as number;
      if (gap < Math.max(median * 1.65, lh * 0.3)) continue;
      const box = line.words[i] as WeaveWord;
      if (hash01(box.word, box.index, "space-sprout") >= 0.3) continue;
      const seed = plantSeed(box.word, box.index, "space-sprout");
      const rng = mulberry32(seed);
      const prev = line.words[i - 1] as WeaveWord;
      const x = (prev.x1 + box.x0) / 2;
      plants.push({
        layer: "sprout",
        kind: "double-space",
        word: box.word,
        index: box.index,
        anchorLine: line.index,
        x,
        baseY: line.top + lh * BASELINE_FRAC,
        height: Math.min(lh * 0.3, lh * (0.2 + rng() * 0.1)),
        maxLeft: Math.max(0, x - prev.x1 - 1.5 * unit),
        maxRight: Math.max(0, box.x0 - x - 1.5 * unit),
        seed,
      });
    }
  }

  return plants;
}

/**
 * How grown a weave plant may be right now, 0..1. The line being typed
 * and the two lines above it stay completely clear: a plant anchored
 * there is 0, and one anchored below the caret may only grow up to
 * the clear zone's foot (lines are extrapolated past the measured
 * block, so a caret on a fresh line still guards correctly). Above
 * the zone, growth ramps in over four lines of caret travel so a
 * plant settles gently instead of appearing. `instant` (reduced
 * motion, export) skips the ramp but never the clear zone.
 */
export function weaveGrowth(
  plant: WeavePlant,
  layout: WeaveLayout,
  caretLine: number | null,
  instant = false,
): number {
  if (caretLine === null) return 1;
  const firstTop = layout.lines[0]?.top ?? 0;
  const zoneBottomY = firstTop + (caretLine + 1) * layout.lh;
  let anchor = plant.anchorLine;
  if (plant.layer === "behind") {
    const baseLine = Math.floor((plant.baseY - firstTop) / layout.lh);
    anchor = Math.max(anchor, baseLine);
  }
  if (plant.layer === "tendril") {
    // the stem foot's line guards too: the climb starts there
    const originLine = Math.floor((plant.originY - firstTop) / layout.lh);
    anchor = Math.max(anchor, originLine);
  }
  const d = caretLine - anchor;
  if (d >= 0 && d < 3) return 0;
  let growth = instant ? 1 : d >= 3 ? clamp01((d - 2) / 4) : 1;
  if (anchor > caretLine && plant.layer !== "tendril") {
    const cap = clamp01((plant.baseY - zoneBottomY) / Math.max(1, plant.height));
    growth = Math.min(growth, cap);
  }
  if (anchor > caretLine && plant.layer === "tendril") {
    // cap the reveal at the arc length that stays below the zone foot
    const geom = tendrilGeometry(plant, layout);
    let allowed = 0;
    for (let i = 1; i < geom.pts.length; i += 1) {
      const [px, py] = geom.pts[i] as [number, number];
      const [qx, qy] = geom.pts[i - 1] as [number, number];
      const seg = Math.hypot(px - qx, py - qy);
      if (py < zoneBottomY) {
        const f = seg > 0 ? clamp01((qy - zoneBottomY) / (qy - py)) : 0;
        allowed += seg * f;
        break;
      }
      allowed += seg;
    }
    growth = Math.min(growth, geom.total > 0 ? allowed / geom.total : 1);
  }
  return growth;
}

function withAlpha(ctx: CanvasRenderingContext2D, alpha: number, paint: () => void): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  paint();
  ctx.restore();
}

/** A point scaled from the plant base toward its full-grown place. */
function scaled(
  baseX: number,
  baseY: number,
  x: number,
  y: number,
  p: number,
): [number, number] {
  return [baseX + (x - baseX) * p, baseY + (y - baseY) * p];
}

function strokeQuad(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cx: number,
  cy: number,
  tx: number,
  ty: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(cx, cy, tx, ty);
  ctx.stroke();
}

/** A small filled leaf from (x,y) toward (tx,ty), bowing by `curve`. */
function leafShape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  tx: number,
  ty: number,
  wid: number,
  curve: number,
): void {
  const mx = (x + tx) / 2;
  const my = (y + ty) / 2;
  const dx = tx - x;
  const dy = ty - y;
  const len = Math.max(1, Math.hypot(dx, dy));
  const nx = (-dy / len) * curve;
  const ny = (dx / len) * curve;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(mx + nx - (dy / len) * wid, my + ny + (dx / len) * wid, tx, ty);
  ctx.quadraticCurveTo(mx + nx + (dy / len) * wid, my + ny - (dx / len) * wid, x, y);
  ctx.closePath();
  ctx.fill();
}

/** Behind forms at watermark alpha (ink 8-12%), no dark nodes anywhere. */
function drawBehind(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  plant: Extract<WeavePlant, { layer: "behind" }>,
  layout: WeaveLayout,
  p: number,
): void {
  if (p <= 0.02) return;
  const { x, baseY, height, lean, form, seed } = plant;
  const u = layout.unit;
  const rng = mulberry32(seed);
  ctx.lineCap = "round";
  if (form === "reeds") {
    const stems = 3 + Math.floor(rng() * 3);
    for (let i = 0; i < stems; i += 1) {
      const bx = x + (rng() - 0.5) * 12 * u;
      const h = height * (0.78 + rng() * 0.3);
      const tipX = bx + (rng() - 0.5) * height * 0.14 + lean * (0.3 + rng() * 0.3);
      const tipY = baseY - h;
      const [scx, scy] = scaled(bx, baseY, (bx + tipX) / 2 + (rng() - 0.5) * 6 * u, baseY - h * 0.55, p);
      const [stx, sty] = scaled(bx, baseY, tipX, tipY, p);
      withAlpha(ctx, 0.1, () => {
        ctx.strokeStyle = palette.ink;
        ctx.lineWidth = Math.max(0.7, (0.9 + rng() * 0.5) * u);
        strokeQuad(ctx, bx, baseY, scx, scy, stx, sty);
      });
      // one long thin blade spiralling off each stem, watermark-pale
      const at = 0.3 + rng() * 0.3;
      const umx = bx + (tipX - bx) * at;
      const umy = baseY - h * at;
      const [mx, my] = scaled(bx, baseY, umx, umy, p);
      const side = rng() < 0.5 ? -1 : 1;
      const bl = h * (0.28 + rng() * 0.14);
      const [btx, bty] = scaled(bx, baseY, umx + side * bl * 0.55, umy - bl * 0.8, p);
      withAlpha(ctx, 0.085, () => {
        ctx.strokeStyle = palette.ink;
        ctx.lineWidth = Math.max(0.6, 0.75 * u);
        strokeQuad(ctx, mx, my, (mx + btx) / 2, (my + bty) / 2 - 2 * u, btx, bty);
      });
    }
    return;
  }
  if (form === "fountain") {
    const blades = 8 + Math.floor(rng() * 5);
    for (let i = 0; i < blades; i += 1) {
      const t = blades === 1 ? 0.5 : i / (blades - 1);
      const spread = (t - 0.5) * 2;
      const len = height * (0.8 + rng() * 0.35) * (1 - Math.abs(spread) * 0.22);
      const tipX = x + spread * height * 0.34 + lean * Math.abs(spread);
      const tipY = baseY - len * (1 - Math.abs(spread) * 0.3);
      // bases spread a few pixels so the strokes never stack into a node
      const bx = x + (rng() - 0.5) * 7 * u;
      const [scx, scy] = scaled(bx, baseY, bx + spread * height * 0.1, baseY - len * 0.62, p);
      const [stx, sty] = scaled(bx, baseY, tipX, tipY, p);
      withAlpha(ctx, 0.1, () => {
        ctx.strokeStyle = palette.ink;
        ctx.lineWidth = Math.max(0.6, 0.8 * u);
        strokeQuad(ctx, bx, baseY, scx, scy, stx, sty);
      });
    }
    return;
  }
  // branch: one slender stem leaning in, a few small pale leaves, a
  // tip bud at watermark alpha — a node, but never a dark one
  const tipX = x + lean;
  const tipY = baseY - height;
  const [mcx, mcy] = scaled(x, baseY, x + lean * 0.25, baseY - height * 0.5, p);
  const [mtx, mty] = scaled(x, baseY, tipX, tipY, p);
  withAlpha(ctx, 0.11, () => {
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = Math.max(0.9, 1.3 * u);
    strokeQuad(ctx, x, baseY, mcx, mcy, mtx, mty);
  });
  const leaves = 4 + Math.floor(rng() * 3);
  for (let i = 0; i < leaves; i += 1) {
    const t = 0.25 + (i / Math.max(1, leaves - 1)) * 0.6;
    // point on the (unscaled) stem, then scale toward the base
    const ex = (1 - t) * (1 - t) * x + 2 * (1 - t) * t * (x + lean * 0.25) + t * t * tipX;
    const ey = (1 - t) * (1 - t) * baseY + 2 * (1 - t) * t * (baseY - height * 0.5) + t * t * tipY;
    const [lx, ly] = scaled(x, baseY, ex, ey, p);
    const side = i % 2 === 0 ? -1 : 1;
    const len = height * (0.1 + rng() * 0.05) * (0.4 + 0.6 * p);
    withAlpha(ctx, 0.1, () => {
      ctx.fillStyle = palette.ink;
      leafShape(ctx, lx, ly, lx + side * len * 0.9, ly - len * 0.55, len * 0.22, side * len * 0.1);
    });
  }
  if (p > 0.6) {
    withAlpha(ctx, 0.12, () => {
      ctx.fillStyle = palette.ink;
      ctx.beginPath();
      ctx.ellipse(mtx, mty - 2 * u, Math.max(1, 2.2 * u), Math.max(1.4, 3.2 * u), lean * 0.002, 0, Math.PI * 2);
      ctx.fill();
    });
  }
}

export type TendrilLeafSpec = {
  x: number;
  y: number;
  tx: number;
  ty: number;
  wid: number;
  curve: number;
  /** arc-length fraction where the leaf springs from the stem */
  at: number;
  zone: "gutter" | "band" | "gap";
};

export type TendrilGeometry = {
  /** stem spine from the margin foot to the tip, drawing pixels */
  pts: Array<[number, number]>;
  leaves: TendrilLeafSpec[];
  curlPts: Array<[number, number]> | null;
  budCentre: [number, number] | null;
  budAngle: number;
  flowerCentre: [number, number] | null;
  flowerPetals: Array<{ tx: number; ty: number; wid: number; curve: number }> | null;
  total: number;
  tangent: number;
};

/** Uniform Catmull-Rom sampling through control points (camera-less). */
function catmullRom(
  controls: Array<[number, number]>,
  samplesPerSeg: number,
): Array<[number, number]> {
  const first = controls[0] as [number, number];
  const last = controls[controls.length - 1] as [number, number];
  const ext = [first, ...controls, last];
  const out: Array<[number, number]> = [];
  for (let i = 0; i < controls.length - 1; i += 1) {
    const p0 = ext[i] as [number, number];
    const p1 = ext[i + 1] as [number, number];
    const p2 = ext[i + 2] as [number, number];
    const p3 = ext[i + 3] as [number, number];
    for (let j = 0; j < samplesPerSeg; j += 1) {
      const t = j / samplesPerSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      out.push([
        0.5 *
          (2 * p1[0] +
            (-p0[0] + p2[0]) * t +
            (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
            (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 *
          (2 * p1[1] +
            (-p0[1] + p2[1]) * t +
            (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
            (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  out.push(last);
  return out;
}

/**
 * The climber's painted geometry, pure from the plant + layout (the
 * drawer and the tests share it). The stem climbs the gutter from its
 * margin foot, then arches into the leading band — or, for line-end
 * plants, diagonally into the trailing gap. Every sampled point is
 * clamped back into measured free space: gutter points stay outside
 * the column, arch points inside the column stay in the leading
 * band, line-end points never cross the last word's right edge.
 * Leaves follow the same zones (full leaves in the gutter and gap,
 * band-clamped leaves on the arch).
 */
const tendrilGeomCache = new WeakMap<
  Extract<WeavePlant, { layer: "tendril" }>,
  { layout: WeaveLayout; geom: TendrilGeometry }
>();

/** Memoized geometry: pure in (plant, layout), repainted every frame live. */
export function tendrilGeometry(
  plant: Extract<WeavePlant, { layer: "tendril" }>,
  layout: WeaveLayout,
): TendrilGeometry {
  const hit = tendrilGeomCache.get(plant);
  if (hit !== undefined && hit.layout === layout) {
    return hit.geom;
  }
  const geom = tendrilGeometryComputed(plant, layout);
  tendrilGeomCache.set(plant, { layout, geom });
  return geom;
}

function tendrilGeometryComputed(
  plant: Extract<WeavePlant, { layer: "tendril" }>,
  layout: WeaveLayout,
): TendrilGeometry {
  const u = layout.unit;
  const lh = layout.lh;
  const lineTop = layout.lines[plant.anchorLine]?.top ?? plant.tipY;
  const bandTopY = lineTop + TENDRIL_BAND_TOP * lh;
  const bandBotY = lineTop + TENDRIL_BAND_BOT * lh;
  const dir = plant.side === "left" ? 1 : -1;
  const edgeX = plant.side === "left" ? layout.textLeft : layout.textRight;
  const sheetL = layout.sheetLeft ?? 0;
  const sheetR =
    layout.sheetRight ?? (plant.side === "right" ? layout.textRight + 48 * u : layout.textRight + 600 * u);
  const rng = mulberry32((plant.seed ^ 0x9e3779b9) >>> 0);
  const shoulderY =
    plant.variant === "arch"
      ? lineTop + lh * (0.12 + rng() * 0.02)
      : lineTop + lh * (0.05 + rng() * 0.03);
  const climbH = Math.max(lh * 0.3, plant.originY - shoulderY);
  const c0: [number, number] = [plant.originX, plant.originY];
  // the climb leans slightly outward, clear of the host plant's own
  // foliage (which paints over the stem foot), so the leafy stem
  // silhouettes against the paper beside its plant
  const c1: [number, number] = [
    plant.originX - dir * (2 + rng() * 3.5) * u,
    plant.originY - climbH * (0.45 + rng() * 0.1),
  ];
  const c2: [number, number] = [edgeX - dir * (1.5 + rng() * 1.5) * u, shoulderY];
  const c4: [number, number] = [plant.tipX, plant.tipY];
  const c3: [number, number] =
    plant.variant === "arch"
      ? [edgeX + dir * plant.inward * (0.48 + rng() * 0.06), lineTop - lh * (0.028 + rng() * 0.014)]
      : [
          (plant.tipX + edgeX) / 2 + (rng() - 0.5) * 6 * u,
          lineTop + lh * (0.26 + rng() * 0.06),
        ];
  // a bend between the climb and the shoulder, so the stem curves
  // over like a reaching shoot instead of running level across the
  // gutter: steep beside the foot, easing down to the shoulder
  const c1b: [number, number] = [
    (c1[0] + c2[0]) / 2 + dir * (rng() - 0.5) * 4 * u,
    c2[1] + climbH * (0.16 + rng() * 0.08),
  ];
  let pts = catmullRom([c0, c1, c1b, c2, c3, c4], 8);
  pts = pts.map(([x, y]) => {
    let nx = Math.min(sheetR - 1 * u, Math.max(sheetL + 1 * u, x));
    let ny = y;
    if (plant.variant === "arch") {
      if (ny < bandTopY || ny > bandBotY) {
        nx = dir > 0 ? Math.min(nx, layout.textLeft - 1.5 * u) : Math.max(nx, layout.textRight + 1.5 * u);
      }
      if (nx > layout.textLeft - 1.5 * u && nx < layout.textRight + 1.5 * u) {
        ny = Math.min(bandBotY, Math.max(bandTopY, ny));
      }
    } else if (nx < layout.textRight + 2 * u) {
      nx = Math.max(nx, plant.gapLeftX + 2 * u);
    }
    return [nx, ny] as [number, number];
  });
  pts[0] = c0;
  pts[pts.length - 1] = c4;
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i += 1) {
    const [x, y] = pts[i] as [number, number];
    const [qx, qy] = pts[i - 1] as [number, number];
    cum.push((cum[i - 1] as number) + Math.hypot(x - qx, y - qy));
  }
  const total = cum[cum.length - 1] as number;
  const leaves: TendrilLeafSpec[] = [];
  const firstTop = layout.lines[0]?.top ?? lineTop;
  const clampGutterX = (x: number): number =>
    dir > 0 ? Math.min(x, layout.textLeft - 2 * u) : Math.max(x, layout.textRight + 2 * u);
  const clampSheetX = (x: number): number => Math.min(sheetR - 1.5 * u, Math.max(sheetL + 1.5 * u, x));
  if (!plant.fromMarginPlant) {
    // a small sprig at the foot, so the stem never starts from nowhere
    const sprig: Array<{ dx: number; dy: number; len: number }> = [
      { dx: -dir * 0.5, dy: -0.85, len: 0.3 },
      { dx: dir * 0.45, dy: -0.9, len: 0.26 },
      { dx: dir * 0.08, dy: -1, len: 0.34 },
    ];
    for (const s of sprig) {
      const len = lh * s.len * (0.85 + rng() * 0.3);
      leaves.push({
        x: plant.originX,
        y: plant.originY,
        tx: clampSheetX(clampGutterX(plant.originX + s.dx * len)),
        ty: Math.max(firstTop - lh * 0.15, plant.originY + s.dy * len),
        wid: Math.max(0.9, len * 0.34),
        curve: s.dx * len * 0.14,
        at: 0.01,
        zone: "gutter",
      });
    }
  }
  let gutterOutward = true;
  let bandUp = true;
  let gapUp = true;
  let nextGutter = lh * 0.22;
  let nextBand = Number.POSITIVE_INFINITY;
  let nextGap = Number.POSITIVE_INFINITY;
  for (let i = 1; i < pts.length; i += 1) {
    const [x, y] = pts[i] as [number, number];
    const s = cum[i] as number;
    const inGutter = dir > 0 ? x < layout.textLeft - 2 * u : x > layout.textRight + 2 * u;
    if (inGutter) {
      if (s >= nextGutter && i < pts.length - 2) {
        const len = lh * (0.32 + rng() * 0.12);
        let tx = x + (gutterOutward ? -dir * len * 0.38 : dir * len * 0.38);
        tx = gutterOutward ? clampSheetX(tx) : clampGutterX(tx);
        if (!gutterOutward && Math.abs(tx - x) < 2.5 * u) {
          tx = clampSheetX(x - dir * len * 0.38);
        }
        leaves.push({
          x,
          y,
          tx,
          ty: Math.max(firstTop - lh * 0.15, y - len * 0.95),
          wid: Math.max(0.9, len * 0.48),
          curve: (gutterOutward ? -dir : dir) * len * 0.14,
          at: total > 0 ? s / total : 0,
          zone: "gutter",
        });
        gutterOutward = !gutterOutward;
        nextGutter = s + lh * (0.24 + rng() * 0.12);
      }
      continue;
    }
    if (plant.variant === "arch") {
      if (!Number.isFinite(nextBand)) nextBand = s + 5 * u;
      if (s >= nextBand && i < pts.length - 1) {
        // forward-swept ivy leaves overlapping the arch, alternating
        // up and down but never against the band's near edge
        const len = lh * (0.34 + rng() * 0.1);
        const roomUp = y - bandTopY;
        const roomDown = bandBotY - y;
        const wantUp = bandUp ? roomUp >= 2 * u : roomDown < 2 * u;
        const room = wantUp ? roomUp : roomDown;
        const dy = Math.min(len * 0.42, room * 0.92);
        if (dy >= 1 * u) {
          leaves.push({
            x,
            y,
            tx: x + dir * len * 0.85,
            ty: y + (wantUp ? -1 : 1) * dy,
            wid: Math.max(0.9, len * 0.62),
            curve: (wantUp ? -dir : dir) * len * 0.1,
            at: total > 0 ? s / total : 0,
            zone: "band",
          });
        }
        bandUp = !bandUp;
        nextBand = s + (12 + rng() * 4) * u;
      }
    } else {
      if (!Number.isFinite(nextGap)) nextGap = s + 4 * u;
      if (s >= nextGap && i < pts.length - 1) {
        const len = lh * (0.3 + rng() * 0.1);
        const room = x - (plant.gapLeftX + 2 * u);
        if (room >= 3 * u) {
          const tx = Math.max(plant.gapLeftX + 2 * u, x - len * 0.5);
          const ty = Math.min(
            lineTop + lh * 0.88,
            Math.max(lineTop + lh * 0.04, y + (gapUp ? -1 : 1) * len * 0.8),
          );
          leaves.push({
            x,
            y,
            tx,
            ty,
            wid: Math.max(0.9, len * 0.48),
            curve: (gapUp ? 1 : -1) * len * 0.12,
            at: total > 0 ? s / total : 0,
            zone: "gap",
          });
        }
        gapUp = !gapUp;
        nextGap = s + (9 + rng() * 4) * u;
      }
    }
  }
  const [tipX, tipY] = c4;
  const [prevX, prevY] = pts[pts.length - 2] as [number, number];
  const tangent = Math.atan2(tipY - prevY, tipX - prevX);
  const tanX = Math.cos(tangent);
  const tanY = Math.sin(tangent);
  let curlPts: Array<[number, number]> | null = null;
  let budCentre: [number, number] | null = null;
  let flowerCentre: [number, number] | null = null;
  let flowerPetals: TendrilGeometry["flowerPetals"] = null;
  if (plant.tipKind === "curl") {
    const r0 = lh * (plant.variant === "arch" ? 0.08 : 0.105);
    const turn = rng() < 0.5 ? -1 : 1;
    const perpX = Math.sin(tangent);
    const perpY = -Math.cos(tangent);
    const centre: [number, number] = [
      tipX + tanX * r0 * 0.55 + perpX * r0 * 0.45,
      tipY + tanY * r0 * 0.55 + perpY * r0 * 0.45,
    ];
    const startAng = Math.atan2(tipY - centre[1], tipX - centre[0]);
    curlPts = [];
    for (let k = 0; k <= 10; k += 1) {
      const ang = startAng + turn * k * 0.62;
      const rr = r0 * (1 - k * 0.075);
      const cx = centre[0] + Math.cos(ang) * rr;
      let cy = centre[1] + Math.sin(ang) * rr;
      if (plant.variant === "arch") cy = Math.min(bandBotY, Math.max(bandTopY, cy));
      curlPts.push([cx, cy]);
    }
    curlPts[0] = c4;
  } else if (plant.tipKind === "bud") {
    budCentre = [tipX + tanX * 2.6 * u, tipY + tanY * 2.6 * u];
    if (plant.variant === "arch") {
      budCentre[1] = Math.min(bandBotY - 1 * u, Math.max(bandTopY + 1 * u, budCentre[1]));
    }
  } else {
    flowerCentre = [tipX + tanX * 1.6 * u, tipY + tanY * 1.6 * u];
    flowerPetals = [];
    for (const off of [-0.95, -0.33, 0.33, 0.95]) {
      const len = lh * 0.16 * (0.9 + rng() * 0.2);
      const ang = tangent + off;
      let tx = (flowerCentre[0] as number) + Math.cos(ang) * len;
      let ty = (flowerCentre[1] as number) + Math.sin(ang) * len;
      if (plant.variant === "arch") {
        ty = Math.min(bandBotY, Math.max(bandTopY, ty));
        tx = dir > 0 ? Math.max(tx, flowerCentre[0]) : Math.min(tx, flowerCentre[0]);
      }
      flowerPetals.push({
        tx,
        ty: ty as number,
        wid: Math.max(0.8, lh * 0.07),
        curve: off * len * 0.12,
      });
    }
  }
  return { pts, leaves, curlPts, budCentre, budAngle: tangent, flowerCentre, flowerPetals, total, tangent };
}
/**
 * Paint a climber: a tapered ink stem (ink pooling at the foot,
 * thinning to the tip, like the margin plants' brush stems) revealed
 * along its arc, washed leaves with midribs springing from it as the
 * growth front passes, joint dots where leaves attach, and the tip
 * ornament (curl, bud or tiny flower) last. All geometry comes from
 * tendrilGeometry, so nothing here can stray across a glyph.
 */
function drawTendril(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  plant: Extract<WeavePlant, { layer: "tendril" }>,
  layout: WeaveLayout,
  p: number,
): void {
  if (p <= 0.02) return;
  const geom = tendrilGeometry(plant, layout);
  const u = layout.unit;
  const { pts, total } = geom;
  if (total <= 0 || pts.length < 2) return;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const target = total * p;
  let acc = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const [ax, ay] = pts[i - 1] as [number, number];
    const [bx, by] = pts[i] as [number, number];
    const seg = Math.hypot(bx - ax, by - ay);
    if (seg <= 0) continue;
    if (acc >= target) break;
    const frac = Math.min(1, (target - acc) / seg);
    const ex = ax + (bx - ax) * frac;
    const ey = ay + (by - ay) * frac;
    const t0 = acc / total;
    const width = Math.max(0.65, (1.15 - 0.5 * t0) * u);
    withAlpha(ctx, 0.52 - 0.1 * t0, () => {
      ctx.strokeStyle = palette.ink;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    });
    acc += seg;
  }
  for (const leaf of geom.leaves) {
    if (leaf.at >= p) continue;
    const local = clamp01((p - leaf.at) / 0.16);
    const grow = 0.35 + 0.65 * (1 - (1 - local) * (1 - local));
    const tx = leaf.x + (leaf.tx - leaf.x) * grow;
    const ty = leaf.y + (leaf.ty - leaf.y) * grow;
    const wid = leaf.wid * (0.5 + 0.5 * grow);
    withAlpha(ctx, leaf.zone === "band" ? 0.44 : 0.36, () => {
      ctx.fillStyle = palette.ink;
      leafShape(ctx, leaf.x, leaf.y, tx, ty, wid, leaf.curve * grow);
    });
    // tapered midrib along the leaf's curved spine
    const mdx = tx - leaf.x;
    const mdy = ty - leaf.y;
    const mlen = Math.max(1, Math.hypot(mdx, mdy));
    const ribX = leaf.x + mdx * 0.92;
    const ribY = leaf.y + mdy * 0.92;
    const ctrlX = (leaf.x + ribX) / 2 + (-mdy / mlen) * leaf.curve * 0.5 * grow;
    const ctrlY = (leaf.y + ribY) / 2 + (mdx / mlen) * leaf.curve * 0.5 * grow;
    withAlpha(ctx, 0.25, () => {
      ctx.strokeStyle = palette.ink;
      ctx.lineWidth = Math.max(0.6, 0.7 * u);
      ctx.beginPath();
      ctx.moveTo(leaf.x, leaf.y);
      ctx.quadraticCurveTo(ctrlX, ctrlY, ribX, ribY);
      ctx.stroke();
    });
    withAlpha(ctx, 0.5, () => {
      ctx.fillStyle = palette.ink;
      ctx.beginPath();
      ctx.arc(leaf.x, leaf.y, Math.max(0.7, 0.85 * u), 0, Math.PI * 2);
      ctx.fill();
    });
  }
  if (p > 0.8) {
    const k = clamp01((p - 0.8) / 0.2);
    const e = 1 - (1 - k) * (1 - k);
    if (geom.curlPts !== null) {
      withAlpha(ctx, 0.5, () => {
        ctx.strokeStyle = palette.ink;
        ctx.lineWidth = Math.max(0.65, 0.8 * u);
        ctx.beginPath();
        geom.curlPts?.forEach(([cx, cy], i) => {
          const sx = plant.tipX + (cx - plant.tipX) * e;
          const sy = plant.tipY + (cy - plant.tipY) * e;
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.stroke();
      });
    } else if (geom.budCentre !== null) {
      const cx = plant.tipX + (geom.budCentre[0] - plant.tipX) * e;
      const cy = plant.tipY + (geom.budCentre[1] - plant.tipY) * e;
      withAlpha(ctx, 0.52, () => {
        ctx.fillStyle = palette.ink;
        ctx.beginPath();
        ctx.ellipse(
          cx,
          cy,
          Math.max(0.9, 2.3 * u * (0.45 + 0.55 * e)),
          Math.max(1.1, 3.4 * u * (0.45 + 0.55 * e)),
          geom.budAngle + Math.PI / 2,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      });
      withAlpha(ctx, 0.4 * e, () => {
        ctx.strokeStyle = palette.ink;
        ctx.lineWidth = Math.max(0.6, 0.7 * u);
        const ax = cx + Math.cos(geom.budAngle) * 2.4 * u * e;
        const ay = cy + Math.sin(geom.budAngle) * 2.4 * u * e;
        const bx2 = cx - Math.cos(geom.budAngle) * 1.6 * u * e;
        const by2 = cy - Math.sin(geom.budAngle) * 1.6 * u * e;
        ctx.beginPath();
        ctx.moveTo(bx2, by2);
        ctx.lineTo(ax, ay);
        ctx.stroke();
      });
    } else if (geom.flowerCentre !== null && geom.flowerPetals !== null) {
      const [fcx, fcy] = geom.flowerCentre;
      for (const petal of geom.flowerPetals) {
        const tx = fcx + (petal.tx - fcx) * e;
        const ty = fcy + (petal.ty - fcy) * e;
        withAlpha(ctx, 0.42, () => {
          ctx.fillStyle = palette.ink;
          leafShape(ctx, fcx, fcy, tx, ty, petal.wid * (0.5 + 0.5 * e), petal.curve * e);
        });
      }
      withAlpha(ctx, 0.85, () => {
        ctx.fillStyle = palette.ink;
        ctx.beginPath();
        ctx.arc(fcx, fcy, Math.max(0.9, 1.25 * u * e), 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }
}

/** A tiny sprout: hair stem, one or two leaves, never over a glyph box. */
function drawSprout(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  plant: Extract<WeavePlant, { layer: "sprout" }>,
  layout: WeaveLayout,
  p: number,
): void {
  if (p <= 0.02) return;
  const { x, baseY, height, maxLeft, maxRight, kind, seed } = plant;
  const u = layout.unit;
  const lh = layout.lh;
  const rng = mulberry32(seed);
  const lean =
    kind === "line-end"
      ? height * (0.1 + rng() * 0.12)
      : kind === "gap"
        ? (rng() - 0.5) * height * 0.2
        : (rng() - 0.5) * height * 0.08;
  const [tcx, tcy] = scaled(x, baseY, x + lean, baseY - height, p);
  ctx.lineCap = "round";
  withAlpha(ctx, 0.42, () => {
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = Math.max(0.7, 1 * u);
    strokeQuad(ctx, x, baseY, (x + tcx) / 2 + lean * 0.1, (baseY + tcy) / 2, tcx, tcy);
  });
  // a leaf pair near the top (the sprout read) plus one lower leaf;
  // the main leaf leans away from the nearest glyphs (right at a line
  // end, either side in a gap, both sides hemmed in a double space)
  const mainDir = kind === "line-end" ? 1 : kind === "gap" ? (rng() < 0.5 ? -1 : 1) : 1;
  const leafSpecs =
    kind === "double-space"
      ? rng() < 0.5
        ? [
            { t: 0.8, dir: 1 },
            { t: 0.62, dir: -1 },
          ]
        : [{ t: 0.78, dir: -1 }]
      : [
          { t: 0.82, dir: mainDir },
          { t: 0.66, dir: -mainDir },
          { t: 0.42, dir: mainDir },
        ];
  for (const spec of leafSpecs) {
    if (spec.t > p + 0.01) continue;
    const [lx, ly] = scaled(x, baseY, x + lean * spec.t, baseY - height * spec.t, p);
    const room = spec.dir < 0 ? maxLeft : maxRight;
    if (room < 1.5 * u) continue;
    const cap = kind === "double-space" ? lh * 0.18 : lh * 0.3;
    const len = Math.min(height * 0.5 * (0.45 + 0.55 * p), room / 0.85, cap);
    if (len <= 0) continue;
    withAlpha(ctx, 0.32, () => {
      ctx.fillStyle = palette.ink;
      leafShape(
        ctx,
        lx,
        ly,
        lx + spec.dir * len * 0.85,
        ly - len * (0.35 + rng() * 0.2),
        Math.max(0.7, len * 0.22),
        spec.dir * len * 0.08,
      );
    });
  }
}

/**
 * Paint the whole weave for a layout: behind plants first (watermark
 * under everything), then tendrils, then sprouts. `caretLine` null
 * means no clear zone (export, specimens). Export draws this before
 * the writing itself, so glyphs always win any micro-overlap.
 */
/**
 * The plan for a layout depends only on the layout and its margin
 * bases, both stable while idle — but the live sheet repaints every
 * frame for breathing, so re-planning 1,500 words sixty times a
 * second was pure waste. Memoized per layout object; the garden's
 * layout cache already hands back the same object until the text or
 * width changes, and a changed margin-base signature re-plans.
 */
const weavePlanCache = new WeakMap<WeaveLayout, { sig: string; plants: WeavePlant[] }>();

function marginBaseSig(layout: WeaveLayout): string {
  return (layout.marginBases ?? [])
    .map((b) => `${b.side}:${Math.round(b.x)},${Math.round(b.y)}`)
    .join(";");
}

export function planWeaveMemo(layout: WeaveLayout, tendrils?: boolean): WeavePlant[] {
  const sig = `${tendrils === undefined ? "d" : tendrils ? "1" : "0"}|${marginBaseSig(layout)}`;
  const hit = weavePlanCache.get(layout);
  if (hit !== undefined && hit.sig === sig) {
    return hit.plants;
  }
  const plants = planWeave(layout, tendrils === undefined ? {} : { tendrils });
  weavePlanCache.set(layout, { sig, plants });
  return plants;
}

export function drawWeavePlan(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  layout: WeaveLayout,
  caretLine: number | null,
  opts: {
    instant?: boolean;
    tendrils?: boolean;
    /** sheet-px visible band; plants wholly outside it are skipped */
    cullTop?: number;
    cullBottom?: number;
  } = {},
): void {
  const planned = planWeaveMemo(layout, opts.tendrils);
  const plants =
    opts.cullTop === undefined || opts.cullBottom === undefined
      ? planned
      : planned.filter((plant) => {
          const top = opts.cullTop as number;
          const bottom = opts.cullBottom as number;
          if (plant.layer === "behind") {
            return plant.baseY >= top - 40 && plant.baseY - plant.height <= bottom + 40;
          }
          if (plant.layer === "tendril") {
            const lo = Math.min(plant.originY, plant.tipY) - 40;
            const hi = Math.max(plant.originY, plant.tipY) + 40;
            return hi >= top && lo <= bottom;
          }
          return plant.baseY >= top - 40 && plant.baseY - plant.height <= bottom + 40;
        });
  for (const plant of plants) {
    if (plant.layer !== "behind") continue;
    drawBehind(ctx, palette, plant, layout, weaveGrowth(plant, layout, caretLine, opts.instant));
  }
  for (const plant of plants) {
    if (plant.layer !== "tendril") continue;
    drawTendril(ctx, palette, plant, layout, weaveGrowth(plant, layout, caretLine, opts.instant));
  }
  for (const plant of plants) {
    if (plant.layer !== "sprout") continue;
    drawSprout(ctx, palette, plant, layout, weaveGrowth(plant, layout, caretLine, opts.instant));
  }
}

