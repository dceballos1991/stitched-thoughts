// Share card image: layout planning (pure) plus canvas drawing (imperative).
// The planner turns a thread into measured lines and coordinates; the drawing
// pass only paints a plan with theme colours and loaded font families read at
// runtime, so the card always matches the app around it.
import { colophon, countWords, threadColors } from "@/domain/rules";
import type { Stitch, Thread } from "@/domain/types";

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;

/** Roughly the first 140 words of a thread, kept whole at stitch boundaries. */
export const CARD_MAX_WORDS = 140;

export type CardFontKind = "serif" | "italic" | "mono";

/** Measures rendered text width in card pixels for a font size and kind. */
export type CardMeasure = (text: string, fontPx: number, kind: CardFontKind) => number;

export type CardColours = {
  paper: string;
  ink: string;
  inkSoft: string;
  inkFaint: string;
  rule: string;
  ruleStrong: string;
  threads: string[];
};

export type CardFonts = {
  serif: string;
  mono: string;
};

export type CardLine = {
  text: string;
  baselineY: number;
};

export type CardStitchBlock = {
  stitchId: string;
  /** 1..6, assigned by threadColors in order of first stitch */
  colorIndex: number;
  lines: CardLine[];
  byline: string;
  bylineAnonymous: boolean;
  bylineBaselineY: number;
  knotY: number;
  segmentTop: number;
  segmentBottom: number;
};

export type CardGrain = {
  specks: { x: number; y: number; r: number; alpha: number }[];
  fibres: { x: number; y: number; length: number; alpha: number }[];
};

export type CardHandMark = {
  penName: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** outline polygons already scaled into card coordinates */
  strokes: number[][];
  labelBaselineY: number;
};

export type CardRenderOptions = {
  includeHandMarks?: boolean;
};

export type CardPlan = {
  width: number;
  height: number;
  textX: number;
  seamX: number;
  textWidth: number;
  frameInset: number;
  heading: string;
  headingIsTitle: boolean;
  headingLines: CardLine[];
  headingPx: number;
  bodyPx: number;
  lineHeight: number;
  bylinePx: number;
  stitches: CardStitchBlock[];
  usedWords: number;
  hasMore: boolean;
  moreCount: number;
  moreLine: string | null;
  moreLineBaselineY: number | null;
  totalHands: number;
  knotted: boolean;
  closingKnot: boolean;
  closingKnotY: number | null;
  dashedTailTop: number | null;
  footer: string;
  footerBaselineY: number;
  bodyBottom: number;
  handMarks: CardHandMark[];
  grain: CardGrain;
};

const TOP = 92;
const TEXT_X = 192;
const SEAM_X = 124;
const RIGHT_MARGIN = 100;
const FRAME_INSET = 40;
const FOOTER_BASELINE = CARD_HEIGHT - 80;
const BODY_LIMIT = FOOTER_BASELINE - 64;
const HEADING_PX = 56;
const HEADING_LINE_HEIGHT = 70;
const HEADING_GAP = 42;
const BYLINE_PX = 21;
const BYLINE_RISE = 34;
const STITCH_GAP = 28;
const BODY_PX_CANDIDATES = [40, 38, 36, 34, 32, 31];
const LINE_HEIGHT_FACTOR = 1.52;
const HAND_MARK_MAX_WIDTH = 240;
const HAND_MARK_GAP = 36;
/** Marks (84px tall at most) + pen-name line + breathing room above the footer. */
const HAND_MARK_RESERVE = 150;
const HAND_MARK_LABEL_RISE = 26;

function hasLetterOrDigit(token: string): boolean {
  return /[\p{L}\p{N}]/u.test(token);
}

/** Cut text after `maxWords` counted words, preserving whitespace up to the cut. */
export function truncateCountedWords(
  text: string,
  maxWords: number,
): { text: string; hasMore: boolean } {
  if (maxWords <= 0) {
    return { text: "", hasMore: countWords(text) > 0 };
  }
  let counted = 0;
  for (const match of text.matchAll(/\S+/gu)) {
    if (!hasLetterOrDigit(match[0])) {
      continue;
    }
    counted += 1;
    if (counted === maxWords) {
      const end = (match.index ?? 0) + match[0].length;
      return { text: text.slice(0, end), hasMore: countWords(text) > maxWords };
    }
  }
  return { text, hasMore: false };
}

export function cardHeading(thread: Thread): { text: string; isTitle: boolean } {
  const title = thread.title?.trim() ?? "";
  if (title !== "") {
    return { text: title, isTitle: true };
  }
  const opening = thread.stitches[0];
  if (opening === undefined) {
    return { text: "", isTitle: false };
  }
  const { text, hasMore } = truncateCountedWords(opening.text.trim(), 6);
  return { text: hasMore ? `${text}...` : text, isTitle: false };
}

export function cardByline(stitch: Stitch): { text: string; anonymous: boolean } {
  if (stitch.signature === "named" && stitch.penName !== null && stitch.penName.trim() !== "") {
    return { text: stitch.penName, anonymous: false };
  }
  return { text: "anonymous", anonymous: true };
}

export function cardHands(thread: Thread): number {
  const hands = new Set<string>();
  for (const stitch of thread.stitches) {
    hands.add(stitch.hand);
  }
  return hands.size;
}

export function cardFooter(thread: Thread): string {
  const hands = cardHands(thread);
  return `stitched by ${hands} ${hands === 1 ? "hand" : "hands"} · stitchedthoughts.com`;
}

/**
 * Whole stitches up to the word budget, never cut mid-stitch: a stitch joins
 * only while the running total stays within budget. The opening stitch always
 * joins, so a card never opens mid-thought.
 */
export function selectCardStitches(
  thread: Thread,
  maxWords: number = CARD_MAX_WORDS,
): { stitches: Stitch[]; hasMore: boolean; moreCount: number; usedWords: number } {
  const stitches: Stitch[] = [];
  let usedWords = 0;
  for (const stitch of thread.stitches) {
    const words = countWords(stitch.text);
    if (stitches.length > 0 && usedWords + words > maxWords) {
      break;
    }
    stitches.push(stitch);
    usedWords += words;
  }
  const moreCount = thread.stitches.length - stitches.length;
  return { stitches, hasMore: moreCount > 0, moreCount, usedWords };
}

/** File name for a downloaded card: stitched-<first-words>.png */
export function cardFileName(thread: Thread): string {
  const heading = cardHeading(thread).text;
  const slug = heading
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((part) => part !== "")
    .slice(0, 5)
    .join("-")
    .slice(0, 48)
    .replace(/-+$/u, "");
  return `stitched-${slug === "" ? "thread" : slug}.png`;
}

/** Hard-break one over-long word into chunks that fit the measure. */
function breakWord(word: string, maxWidth: number, measure: (text: string) => number): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const char of word) {
    const candidate = current + char;
    if (current !== "" && measure(candidate) > maxWidth) {
      chunks.push(current);
      current = char;
    } else {
      current = candidate;
    }
  }
  if (current !== "") {
    chunks.push(current);
  }
  return chunks.length > 0 ? chunks : [word];
}

/**
 * Wrap text to a pixel width with a caller-supplied measure. Explicit line
 * breaks are kept (poems and lyrics), blank lines stay blank, and a single
 * word wider than the measure is broken by characters.
 */
export function wrapText(
  text: string,
  maxWidth: number,
  measure: (text: string) => number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    const words = paragraph.split(/\s+/u).filter((word) => word !== "");
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of words) {
      const candidate = line === "" ? word : `${line} ${word}`;
      if (measure(candidate) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line !== "") {
        lines.push(line);
        line = "";
      }
      if (measure(word) <= maxWidth) {
        line = word;
      } else {
        const chunks = breakWord(word, maxWidth, measure);
        for (let index = 0; index < chunks.length - 1; index += 1) {
          lines.push(chunks[index]);
        }
        line = chunks[chunks.length - 1] ?? "";
      }
    }
    if (line !== "") {
      lines.push(line);
    }
  }
  while (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  while (lines.length > 0 && lines[0] === "") {
    lines.shift();
  }
  return lines;
}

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

/** Deterministic paper grain specks and fibres for a stable, testable plan. */
export function planGrain(seed = 987654321): CardGrain {
  const random = mulberry32(seed);
  const specks: CardGrain["specks"] = [];
  for (let index = 0; index < 2200; index += 1) {
    specks.push({
      x: random() * CARD_WIDTH,
      y: random() * CARD_HEIGHT,
      r: 0.6 + random() * 1.3,
      alpha: 0.02 + random() * 0.045,
    });
  }
  const fibres: CardGrain["fibres"] = [];
  for (let index = 0; index < 160; index += 1) {
    fibres.push({
      x: random() * CARD_WIDTH,
      y: random() * CARD_HEIGHT,
      length: 6 + random() * 16,
      alpha: 0.03 + random() * 0.035,
    });
  }
  return { specks, fibres };
}

/**
 * Colophon hand marks for the card footer (only when asked), scaled into
 * card coordinates in a row above the footer line. Anonymous writers
 * contribute nothing; each mark keeps its aspect, bottoms aligned.
 */
export function planHandMarks(thread: Thread, includeHandMarks: boolean): CardHandMark[] {
  if (!includeHandMarks) {
    return [];
  }
  const entries = colophon(thread).filter((entry) => entry.handMark !== null);
  if (entries.length === 0) {
    return [];
  }
  const textWidth = CARD_WIDTH - TEXT_X - RIGHT_MARGIN;
  const perWidth = Math.min(
    HAND_MARK_MAX_WIDTH,
    Math.floor((textWidth - HAND_MARK_GAP * (entries.length - 1)) / entries.length),
  );
  const maxHeight = HAND_MARK_MAX_WIDTH * 0.35;
  const rowBottom = FOOTER_BASELINE - HAND_MARK_RESERVE + maxHeight;
  const labelBaselineY = rowBottom + HAND_MARK_LABEL_RISE;
  return entries.map((entry, index) => {
    const mark = entry.handMark as NonNullable<typeof entry.handMark>;
    const width = perWidth;
    const height = Math.max(1, Math.round(width * (mark.height / Math.max(mark.width, 1))));
    const x = TEXT_X + index * (width + HAND_MARK_GAP);
    const y = rowBottom - height;
    const sx = width / Math.max(mark.width, 1);
    const sy = height / Math.max(mark.height, 1);
    return {
      penName: entry.penName,
      x,
      y,
      width,
      height,
      strokes: mark.strokes.map((poly) => {
        const out: number[] = [];
        for (let i = 0; i + 1 < poly.length; i += 2) {
          out.push(x + poly[i] * sx, y + poly[i + 1] * sy);
        }
        return out;
      }),
      labelBaselineY,
    };
  });
}

type LayoutInput = {
  thread: Thread;
  measure: CardMeasure;
  bodyPx: number;
  selected: Stitch[];
  handMarks: CardHandMark[];
  /** single-stitch slip overrides (heading, footer, colours, seam ending) */
  headingText?: string;
  footerText?: string;
  colorByStitchId?: Map<string, number>;
  totalStitchesOverride?: number;
  hideSeamEnding?: boolean;
};

function layoutAt(input: LayoutInput): Omit<CardPlan, "grain" | "bodyPx"> & { bodyBottom: number } {
  const { thread, measure, bodyPx, selected } = input;
  const textWidth = CARD_WIDTH - TEXT_X - RIGHT_MARGIN;
  const lineHeight = Math.round(bodyPx * LINE_HEIGHT_FACTOR);
  const heading =
    input.headingText !== undefined
      ? { text: input.headingText, isTitle: true }
      : cardHeading(thread);
  const headingKind: CardFontKind = heading.isTitle ? "serif" : "italic";
  const rawHeadingLines = wrapText(heading.text, textWidth, (text) =>
    measure(text, HEADING_PX, headingKind),
  );
  const headingLinesText =
    rawHeadingLines.length > 3 ? [...rawHeadingLines.slice(0, 2), `${rawHeadingLines[2] ?? ""}...`] : rawHeadingLines;
  let cursor = TOP;
  const headingLines: CardLine[] = headingLinesText.map((text) => {
    cursor += HEADING_PX;
    const line = { text, baselineY: cursor };
    cursor += HEADING_LINE_HEIGHT - HEADING_PX;
    return line;
  });
  if (headingLines.length > 0) {
    cursor += HEADING_GAP - (HEADING_LINE_HEIGHT - HEADING_PX);
  }

  const colours = threadColors(thread);
  const blocks: CardStitchBlock[] = [];
  let bodyTop = cursor;
  for (let index = 0; index < selected.length; index += 1) {
    const stitch = selected[index];
    const wrapped = wrapText(stitch.text, textWidth, (text) => measure(text, bodyPx, "serif"));
    const lines: CardLine[] = [];
    let baseline = bodyTop + bodyPx;
    for (const text of wrapped) {
      lines.push({ text, baselineY: baseline });
      baseline += lineHeight;
    }
    const lastBaseline = lines.length > 0 ? (lines[lines.length - 1]?.baselineY ?? bodyTop) : bodyTop + bodyPx;
    const byline = cardByline(stitch);
    const bylineBaselineY = lastBaseline + BYLINE_RISE;
    blocks.push({
      stitchId: stitch.id,
      colorIndex: input.colorByStitchId?.get(stitch.id) ?? colours.get(stitch.hand) ?? 1,
      lines,
      byline: byline.text,
      bylineAnonymous: byline.anonymous,
      bylineBaselineY,
      knotY: bodyTop + Math.round(bodyPx * 0.5),
      segmentTop: 0,
      segmentBottom: 0,
    });
    bodyTop = bylineBaselineY + STITCH_GAP + Math.round(bodyPx * 0.32);
  }
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    const next = blocks[index + 1];
    if (block === undefined) {
      continue;
    }
    block.segmentTop = block.knotY;
    block.segmentBottom = next !== undefined ? next.knotY : block.bylineBaselineY + 14;
  }

  const totalStitches = input.totalStitchesOverride ?? thread.stitches.length;
  const hasMore = selected.length < totalStitches;
  const moreCount = totalStitches - selected.length;
  const lastBlock = blocks[blocks.length - 1];
  const lastBylineY = lastBlock !== undefined ? lastBlock.bylineBaselineY : cursor;
  const knotted = thread.knottedAt !== null;
  const closingKnot = knotted && !hasMore && lastBlock !== undefined && !input.hideSeamEnding;
  const closingKnotY = closingKnot ? lastBylineY + 40 : null;
  const moreLine =
    hasMore && moreCount > 0
      ? `+ ${moreCount} more ${moreCount === 1 ? "stitch" : "stitches"} · read the whole thread`
      : null;
  const moreLineBaselineY = moreLine !== null ? lastBylineY + 46 : null;
  const seamEndY = closingKnotY ?? (moreLineBaselineY !== null ? moreLineBaselineY + 18 : lastBylineY + 14);
  if (lastBlock !== undefined) {
    lastBlock.segmentBottom = seamEndY;
  }
  const bodyBottom = Math.max(seamEndY, moreLineBaselineY ?? 0, lastBylineY);

  return {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    textX: TEXT_X,
    seamX: SEAM_X,
    textWidth,
    frameInset: FRAME_INSET,
    heading: heading.text,
    headingIsTitle: heading.isTitle,
    headingLines,
    headingPx: HEADING_PX,
    lineHeight,
    bylinePx: BYLINE_PX,
    stitches: blocks,
    usedWords: selected.reduce((sum, stitch) => sum + countWords(stitch.text), 0),
    hasMore,
    moreCount,
    moreLine,
    moreLineBaselineY,
    totalHands: cardHands(thread),
    knotted,
    closingKnot,
    closingKnotY,
    dashedTailTop: closingKnot || input.hideSeamEnding ? null : seamEndY - 6,
    footer: input.footerText ?? cardFooter(thread),
    footerBaselineY: FOOTER_BASELINE,
    bodyBottom,
    handMarks: input.handMarks,
  };
}

/**
 * Plan a card for a thread: the title (or opening words), whole stitches up to
 * roughly 140 words, seam knots in each hand's thread colour, bylines, and the
 * footer. Body type steps down, then trailing stitches drop whole, until the
 * plan fits the card above the footer. The opening stitch never drops.
 */
export function planCard(
  thread: Thread,
  measure: CardMeasure,
  options?: { maxWords?: number; includeHandMarks?: boolean },
): CardPlan {
  const handMarks = planHandMarks(thread, options?.includeHandMarks ?? false);
  // With hand marks in the footer the body must stop above their row.
  const bodyLimit = handMarks.length > 0 ? FOOTER_BASELINE - HAND_MARK_RESERVE - 36 : BODY_LIMIT;
  const initial = selectCardStitches(thread, options?.maxWords ?? CARD_MAX_WORDS);
  // Prefer keeping every selected stitch: step the body type down first.
  for (const bodyPx of BODY_PX_CANDIDATES) {
    const layout = layoutAt({ thread, measure, bodyPx, selected: initial.stitches, handMarks });
    if (layout.bodyBottom <= bodyLimit) {
      return { ...layout, bodyPx, grain: planGrain() };
    }
  }
  // Only at the smallest size drop trailing stitches whole until it fits.
  const fallbackBodyPx = BODY_PX_CANDIDATES[BODY_PX_CANDIDATES.length - 1] ?? 31;
  let selected = [...initial.stitches];
  let layout = layoutAt({ thread, measure, bodyPx: fallbackBodyPx, selected, handMarks });
  while (layout.bodyBottom > bodyLimit && selected.length > 1) {
    selected = selected.slice(0, -1);
    layout = layoutAt({ thread, measure, bodyPx: fallbackBodyPx, selected, handMarks });
  }
  return { ...layout, bodyPx: fallbackBodyPx, grain: planGrain() };
}

/**
 * Plan a narrow single-stitch slip: only that stitch's words, its knot in
 * its thread colour, its byline as authored, headed "stitch 3 of 7". The
 * seam ends with the stitch (no closing knot, no tail, no more-line).
 */
export function planStitchCard(
  thread: Thread,
  stitch: Stitch,
  position: number,
  total: number,
  measure: CardMeasure,
): CardPlan {
  const caption = `stitch ${position} of ${total}`;
  const colors = threadColors(thread);
  const layout = layoutAt({
    thread,
    measure,
    bodyPx: 40,
    selected: [stitch],
    handMarks: [],
    headingText: caption,
    footerText: `${caption} · stitchedthoughts.com`,
    colorByStitchId: new Map([[stitch.id, colors.get(stitch.hand) ?? 1]]),
    totalStitchesOverride: 1,
    hideSeamEnding: true,
  });
  return { ...layout, bodyPx: 40, grain: planGrain() };
}

/** File name for a downloaded stitch slip: stitched-stitch-3-of-7.png */
export function stitchCardFileName(position: number, total: number): string {
  return `stitched-stitch-${position}-of-${total}.png`;
}

/** Copy-as-text for a whole thread: heading, each stitch with its byline as authored, then the link. */
export function threadShareText(thread: Thread, url: string): string {
  const heading = cardHeading(thread).text;
  const lines: string[] = [];
  if (heading !== "") {
    lines.push(heading, "");
  }
  for (const stitch of thread.stitches) {
    lines.push(stitch.text.trim(), `— ${cardByline(stitch).text}`, "");
  }
  lines.push(url);
  return lines.join("\n");
}

/** Copy-as-text for one stitch: its caption, its words, its byline as authored, then the link. */
export function stitchShareText(stitch: Stitch, position: number, total: number, url: string): string {
  return [
    `stitch ${position} of ${total}`,
    "",
    stitch.text.trim(),
    `— ${cardByline(stitch).text}`,
    "",
    url,
  ].join("\n");
}

function threadColour(colours: CardColours, colorIndex: number): string {
  return colours.threads[colorIndex - 1] ?? colours.ink;
}

/** Paint a planned card onto a 2D context. Colours and fonts come from the caller. */
export function drawCard(
  ctx: CanvasRenderingContext2D,
  plan: CardPlan,
  colours: CardColours,
  fonts: CardFonts,
): void {
  ctx.save();
  ctx.fillStyle = colours.paper;
  ctx.fillRect(0, 0, plan.width, plan.height);

  ctx.fillStyle = colours.ink;
  for (const speck of plan.grain.specks) {
    ctx.globalAlpha = speck.alpha;
    ctx.beginPath();
    ctx.arc(speck.x, speck.y, speck.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = colours.ink;
  ctx.lineWidth = 1.1;
  ctx.lineCap = "round";
  for (const fibre of plan.grain.fibres) {
    ctx.globalAlpha = fibre.alpha;
    ctx.beginPath();
    ctx.moveTo(fibre.x, fibre.y);
    ctx.lineTo(fibre.x + fibre.length, fibre.y + fibre.length * 0.08);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  if (plan.frameInset > 0) {
    ctx.strokeStyle = colours.ruleStrong;
    ctx.globalAlpha = 0.16;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(plan.frameInset, plan.frameInset, plan.width - plan.frameInset * 2, plan.height - plan.frameInset * 2);
    ctx.globalAlpha = 1;
  }

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const headingFont = plan.headingIsTitle
    ? `400 ${plan.headingPx}px ${fonts.serif}`
    : `italic 400 ${plan.headingPx}px ${fonts.serif}`;
  ctx.font = headingFont;
  ctx.fillStyle = colours.ink;
  for (const line of plan.headingLines) {
    ctx.fillText(line.text, plan.textX, line.baselineY);
  }

  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  for (const block of plan.stitches) {
    ctx.strokeStyle = threadColour(colours, block.colorIndex);
    ctx.beginPath();
    ctx.moveTo(plan.seamX, block.segmentTop);
    ctx.lineTo(plan.seamX, block.segmentBottom);
    ctx.stroke();
  }
  if (plan.closingKnotY !== null) {
    ctx.fillStyle = colours.ink;
    ctx.beginPath();
    ctx.arc(plan.seamX, plan.closingKnotY, 10, 0, Math.PI * 2);
    ctx.fill();
  } else if (plan.dashedTailTop !== null && plan.stitches.length > 0) {
    ctx.strokeStyle = colours.ruleStrong;
    const alphas = [0.65, 0.4, 0.2];
    for (let index = 0; index < alphas.length; index += 1) {
      ctx.globalAlpha = alphas[index] ?? 0.4;
      const top = plan.dashedTailTop + index * 17;
      ctx.beginPath();
      ctx.moveTo(plan.seamX, top);
      ctx.lineTo(plan.seamX, top + 9);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  ctx.font = `400 ${plan.bodyPx}px ${fonts.serif}`;
  ctx.fillStyle = colours.ink;
  for (const block of plan.stitches) {
    for (const line of block.lines) {
      if (line.text !== "") {
        ctx.fillText(line.text, plan.textX, line.baselineY);
      }
    }
    ctx.fillStyle = threadColour(colours, block.colorIndex);
    ctx.beginPath();
    ctx.arc(plan.seamX, block.knotY, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `400 ${plan.bylinePx}px ${fonts.mono}`;
    ctx.fillStyle = block.bylineAnonymous ? colours.inkFaint : threadColour(colours, block.colorIndex);
    ctx.fillText(block.byline, plan.textX, block.bylineBaselineY);
    ctx.font = `400 ${plan.bodyPx}px ${fonts.serif}`;
    ctx.fillStyle = colours.ink;
  }

  if (plan.moreLine !== null && plan.moreLineBaselineY !== null) {
    ctx.font = `400 ${plan.bylinePx}px ${fonts.mono}`;
    ctx.fillStyle = colours.inkFaint;
    ctx.fillText(plan.moreLine, plan.textX, plan.moreLineBaselineY);
  }

  const handMarks = plan.handMarks ?? [];
  if (handMarks.length > 0) {
    // Ink in the theme colour (read from CSS variables by the caller),
    // with a whisper of canvas blur so the edge bleeds a little.
    ctx.save();
    ctx.fillStyle = colours.ink;
    ctx.globalAlpha = 0.92;
    try {
      ctx.filter = "blur(0.6px)";
    } catch {
      // A context without filter support still draws the outlines.
    }
    for (const mark of handMarks) {
      for (const poly of mark.strokes) {
        const pts: Array<[number, number]> = [];
        for (let i = 0; i + 1 < poly.length; i += 2) {
          pts.push([poly[i], poly[i + 1]]);
        }
        if (pts.length < 3) {
          continue;
        }
        ctx.beginPath();
        if (typeof ctx.quadraticCurveTo === "function") {
          const first = pts[0];
          const last = pts[pts.length - 1];
          ctx.moveTo((last[0] + first[0]) / 2, (last[1] + first[1]) / 2);
          for (let i = 0; i < pts.length; i++) {
            const vertex = pts[i];
            const next = pts[(i + 1) % pts.length];
            ctx.quadraticCurveTo(
              vertex[0],
              vertex[1],
              (vertex[0] + next[0]) / 2,
              (vertex[1] + next[1]) / 2,
            );
          }
        } else {
          ctx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) {
            ctx.lineTo(pts[i][0], pts[i][1]);
          }
        }
        if (typeof ctx.closePath === "function") {
          ctx.closePath();
        }
        ctx.fill();
      }
    }
    try {
      ctx.filter = "none";
    } catch {
      // See above.
    }
    ctx.globalAlpha = 1;
    ctx.font = `400 ${plan.bylinePx}px ${fonts.mono}`;
    ctx.fillStyle = colours.inkSoft;
    for (const mark of handMarks) {
      ctx.fillText(mark.penName, mark.x, mark.labelBaselineY);
    }
    ctx.restore();
  }

  ctx.font = `400 23px ${fonts.mono}`;
  ctx.fillStyle = colours.inkFaint;
  ctx.fillText(plan.footer, plan.textX, plan.footerBaselineY);
  ctx.restore();
}

function themeValue(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function probeFamily(className: string): string {
  const probe = document.createElement("span");
  probe.className = className;
  document.body.appendChild(probe);
  try {
    return getComputedStyle(probe).fontFamily.trim();
  } finally {
    probe.remove();
  }
}

/** Loaded font families, read from elements using the serif and mono utilities. */
export function readCardFonts(): CardFonts {
  return {
    serif: probeFamily("font-serif") || "serif",
    mono: probeFamily("font-mono") || "monospace",
  };
}

/** Theme colours from the CSS variables on the root element, read at runtime. */
export function readCardColours(): CardColours {
  const ink = themeValue("--st-ink");
  const paper =
    themeValue("--st-paper") ||
    themeValue("--st-paper-raised") ||
    getComputedStyle(document.body).backgroundColor;
  const threads: string[] = [];
  for (let index = 1; index <= 6; index += 1) {
    threads.push(themeValue(`--st-thread-${index}`) || ink);
  }
  return {
    paper,
    ink,
    inkSoft: themeValue("--st-ink-soft") || ink,
    inkFaint: themeValue("--st-ink-faint") || ink,
    rule: themeValue("--st-rule") || ink,
    ruleStrong: themeValue("--st-rule-strong") || ink,
    threads,
  };
}

async function canvasForPlan(buildPlan: (measure: CardMeasure) => CardPlan): Promise<HTMLCanvasElement> {
  if (typeof document.fonts !== "undefined") {
    await document.fonts.ready;
  }
  const fonts = readCardFonts();
  const colours = readCardColours();
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    throw new Error("canvas unavailable");
  }
  const measure: CardMeasure = (text, fontPx, kind) => {
    if (kind === "mono") {
      ctx.font = `400 ${fontPx}px ${fonts.mono}`;
    } else if (kind === "italic") {
      ctx.font = `italic 400 ${fontPx}px ${fonts.serif}`;
    } else {
      ctx.font = `400 ${fontPx}px ${fonts.serif}`;
    }
    return ctx.measureText(text).width;
  };
  drawCard(ctx, buildPlan(measure), colours, fonts);
  return canvas;
}

/** Render the card canvas for a thread using the page theme and loaded fonts. */
export async function renderCardCanvas(
  thread: Thread,
  options?: CardRenderOptions,
): Promise<HTMLCanvasElement> {
  return canvasForPlan((measure) => planCard(thread, measure, options));
}

/** Render the narrow single-stitch slip canvas using the page theme and loaded fonts. */
export async function renderStitchCardCanvas(
  thread: Thread,
  stitch: Stitch,
  position: number,
  total: number,
): Promise<HTMLCanvasElement> {
  return canvasForPlan((measure) => planStitchCard(thread, stitch, position, total, measure));
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob !== null) {
        resolve(blob);
      } else {
        reject(new Error("could not encode image"));
      }
    }, "image/png");
  });
}

/** Render the card and encode it as a PNG blob. */
export async function renderCardBlob(thread: Thread, options?: CardRenderOptions): Promise<Blob> {
  return canvasToPng(await renderCardCanvas(thread, options));
}

/** Render the narrow stitch slip and encode it as a PNG blob. */
export async function renderStitchCardBlob(
  thread: Thread,
  stitch: Stitch,
  position: number,
  total: number,
): Promise<Blob> {
  return canvasToPng(await renderStitchCardCanvas(thread, stitch, position, total));
}

