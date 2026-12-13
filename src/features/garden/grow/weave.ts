// Plants in and behind the writing (weave): three restrained layers
// grown procedurally from the words, placed only where measured text
// geometry leaves room. The planner is pure: it takes word and line
// boxes measured from the mirror (live sheet) or from canvas text
// metrics (postcard export) and decides which words earn a plant —
//   behind  tall thin forms rising from just under their anchor line
//           up behind the column like a watermark (~1 per 120 words,
//           never two within sight of each other),
//   tendril a hair-thin runner from a margin into the leading above
//           a line, ending in a leaf or tiny bud (~1 per 70 words),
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
      x0: number;
      y: number;
      length: number;
      bud: boolean;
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
/* Leading tendrils are parked (Opus review, 2026-12-13): drawn as thin
   runners in the leading they read as underlines or editing marks under
   the words. The geometry stays tested; the live sheet and the postcard
   plan without them until a redesign lands. */
export const WEAVE_TENDRILS_ENABLED = false;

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

  // 2. Into the text: a tendril in the leading above the word's line,
  // ~1 per 70 words, spaced at least 62 words apart.
  let lastTendril = -1000;
  for (const { box, line } of tendrils ? words : []) {
    if (line < 1 || box.index - lastTendril < 62) continue;
    if (hash01(box.word, box.index, "tendril") >= 0.5) continue;
    lastTendril = box.index;
    const seed = plantSeed(box.word, box.index, "tendril");
    const rng = mulberry32(seed);
    const side: "left" | "right" = rng() < 0.5 ? "left" : "right";
    const lineTop = (lines[line] as WeaveLine).top;
    plants.push({
      layer: "tendril",
      word: box.word,
      index: box.index,
      anchorLine: line,
      side,
      x0: side === "left" ? textLeft - 8 * unit : textRight + 8 * unit,
      // centre of the safe leading band (see drawTendril)
      y: lineTop + lh * 0.03,
      length: Math.min(colW * 0.3, (44 + rng() * 58) * unit),
      bud: rng() < 0.45,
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
  const d = caretLine - anchor;
  if (d >= 0 && d < 3) return 0;
  let growth = instant ? 1 : d >= 3 ? clamp01((d - 2) / 4) : 1;
  if (anchor > caretLine && plant.layer !== "tendril") {
    const cap = clamp01((plant.baseY - zoneBottomY) / Math.max(1, plant.height));
    growth = Math.min(growth, cap);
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

/**
 * A tendril in the leading: the safe band between two lines is only
 * ~0.22 lh tall (descenders above, ascenders below), so the runner
 * waves within ±0.035 lh of its centre line and leaves reach at most
 * ±0.055 lh vertically — every painted point stays inside the band
 * the planner measured, never across a glyph.
 */
function drawTendril(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  plant: Extract<WeavePlant, { layer: "tendril" }>,
  layout: WeaveLayout,
  p: number,
): void {
  if (p <= 0.02) return;
  const { x0, y, length, side, bud, seed } = plant;
  const u = layout.unit;
  const lh = layout.lh;
  const dir = side === "left" ? 1 : -1;
  const rng = mulberry32(seed);
  const phase = rng() * Math.PI * 2;
  const arc = (rng() - 0.5) * lh * 0.07;
  const step = 11 * u;
  const steps = Math.max(2, Math.round(length / step));
  const grownSteps = Math.max(1, Math.floor(steps * p));
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const wave = Math.sin(t * 11 + phase) * lh * 0.05 * (0.35 + 0.65 * t);
    const bow = Math.sin(t * Math.PI) * arc;
    pts.push([x0 + dir * length * t, y + wave + bow]);
  }
  ctx.lineCap = "round";
  withAlpha(ctx, 0.34, () => {
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = Math.max(0.7, 1 * u);
    ctx.beginPath();
    ctx.moveTo(pts[0]?.[0] ?? x0, pts[0]?.[1] ?? y);
    for (let i = 1; i <= grownSteps; i += 1) {
      ctx.lineTo(pts[i]?.[0] ?? x0, pts[i]?.[1] ?? y);
    }
    ctx.stroke();
  });
  // leaves lying along the runner like ivy, alternating up and down
  // inside the band, long enough to read as leaves at reading size
  const leafAt = [0.24, 0.44, 0.64, 0.82];
  for (let i = 0; i < leafAt.length; i += 1) {
    const t = leafAt[i] as number;
    if (t > p) continue;
    const idx = Math.min(steps, Math.round(t * steps));
    const [lx, ly] = pts[idx] as [number, number];
    const up = i % 2 === 0;
    const len = lh * (0.24 + rng() * 0.08) * (0.45 + 0.55 * p);
    const tipX = lx + dir * len * 0.95;
    const tipY = ly + (up ? -1 : 1) * Math.min(len * 0.3, lh * 0.045);
    withAlpha(ctx, 0.3, () => {
      ctx.fillStyle = palette.ink;
      leafShape(ctx, lx, ly, tipX, tipY, Math.max(0.7, lh * 0.045), (up ? -1 : 1) * len * 0.14);
    });
  }
  if (p > 0.75) {
    const [ex, ey] = pts[grownSteps] as [number, number];
    if (bud) {
      withAlpha(ctx, 0.34, () => {
        ctx.fillStyle = palette.ink;
        ctx.beginPath();
        ctx.ellipse(ex + dir * 2.5 * u, ey, Math.max(1.2, 2.8 * u), Math.max(1.4, 2 * u), 0, 0, Math.PI * 2);
        ctx.fill();
      });
    } else {
      withAlpha(ctx, 0.28, () => {
        ctx.fillStyle = palette.ink;
        leafShape(ctx, ex, ey, ex + dir * lh * 0.3, ey - lh * 0.045, Math.max(0.8, lh * 0.05), -lh * 0.02);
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
export function drawWeavePlan(
  ctx: CanvasRenderingContext2D,
  palette: GardenPalette,
  layout: WeaveLayout,
  caretLine: number | null,
  opts: { instant?: boolean } = {},
): void {
  const plants = planWeave(layout);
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

