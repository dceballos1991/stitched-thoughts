// Botanical plate: the garden's saved image as a herbarium sheet.
// Generous paper margins, the writing set as the specimen text in the
// page serif, the garden grown as a layered meadow at the foot of the
// sheet and a few quiet plants in the side margins, and one centred
// mono colophon under a faint ground rule. No frame: paper, margins
// and grain carry the sheet, like the screen. Border plants render
// through the same garden renderer as the live sheet (garden-gl:
// WebGL2 geometry to an offscreen surface at plate resolution, the
// 2D brush as fallback), fully grown and open, sampled from the
// words on each page so every page grows its own meadow.
import {
  drawBorderPlant,
  lookById,
  lookIdOf,
  ROW_CAP_DARK,
  ROW_CAP_LIGHT,
  type GardenGeom,
} from "./draw";
import { createGardenRenderer, type ScenePlant } from "./gl/renderer";
import {
  borderForSentence,
  speciesForWord,
  type BorderSlot,
} from "./grow/p8-border";
import { mulberry32, seedFromString } from "./plants";
import {
  readGardenPalette,
  readInkFaint,
  readPlatePalette,
  type PlatePalette,
} from "./palette";

export type PlateFormatId = "feed" | "story" | "print";

export type PlateFormat = {
  id: PlateFormatId;
  /** output pixels */
  w: number;
  h: number;
  /** specimen measure as a fraction of the width */
  textWFrac: number;
  /** body sizes tried, largest first; the floor is the last size */
  bodySizes: number[];
};

export const PLATE_FORMATS: Record<PlateFormatId, PlateFormat> = {
  // portrait 4:5, the social feed post (logical 1080x1350 at 2x)
  feed: { id: "feed", w: 2160, h: 2700, textWFrac: 0.63, bodySizes: [58, 54, 52, 48, 46, 44, 42] },
  // portrait 9:16, the story (logical 1080x1920 at 2x)
  story: { id: "story", w: 2160, h: 3840, textWFrac: 0.74, bodySizes: [64, 60, 56, 52, 50, 48] },
  // A5 at 300dpi (148x210mm): the plate as a physical print
  print: { id: "print", w: 1748, h: 2480, textWFrac: 0.64, bodySizes: [46, 43, 40, 38] },
};

/** Long writing paginates into at most this many plates (a carouselful). */
export const PLATE_MAX_PAGES = 10;

const PROSE_LEADING = 1.6;
const POEM_LEADING = 1.95;
const STANZA_GAP = 0.55;
const HANG_CHARS = new Set([",", ".", ";", ":", "?", "!", "…", "—", "“", "”", "‘", "’", '"', "'"]);
const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
] as const;

export function plateDateLabel(at: Date): string {
  return `${at.getDate()} ${MONTHS[at.getMonth()]} ${at.getFullYear()}`;
}

export function plateWordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed === "" ? 0 : trimmed.split(/\s+/).length;
}

/** The colophon line: date, word count, time spent, site, and page on sets. */
export function plateCaption(
  page: number,
  pages: number,
  at: Date,
  wordCount: number,
  timerLabel: string,
): string {
  const words = wordCount === 1 ? "1 word" : `${wordCount} words`;
  const base = `${plateDateLabel(at)} · ${words} · ${timerLabel} spent · stitchedthoughts.com`;
  return pages > 1 ? `${base} · ${page} of ${pages}` : base;
}

export function plateFileName(at: Date, format: PlateFormatId, page: number, pages: number): string {
  const mm = String(at.getMonth() + 1).padStart(2, "0");
  const dd = String(at.getDate()).padStart(2, "0");
  const day = `word-garden-${at.getFullYear()}-${mm}-${dd}`;
  return pages > 1 ? `${day}-${format}-plate-${page}-of-${pages}.png` : `${day}-${format}-plate.png`;
}

/**
 * Straight quotes become curly for display only; the stored text is
 * never changed. An apostrophe between letters, or after a letter at
 * a word end, closes (yesterday's, dogs'); a word-initial apostrophe
 * opens ('tis, 'quoted'). A double quote opens after whitespace or
 * at the start of the text and closes otherwise.
 */
export function smartQuotes(text: string): string {
  const chars = [...text];
  const isLetter = (ch: string | undefined): boolean =>
    ch !== undefined && /\p{L}/u.test(ch);
  let out = "";
  let inSingle = false;
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i] as string;
    if (ch === '"') {
      const prev = i > 0 ? chars[i - 1] : undefined;
      out += prev === undefined || /\s/u.test(prev) ? "“" : "”";
    } else if (ch === "'") {
      const prev = i > 0 ? chars[i - 1] : undefined;
      const next = i + 1 < chars.length ? chars[i + 1] : undefined;
      if (isLetter(prev) && isLetter(next)) {
        out += "’";
      } else if (isLetter(prev)) {
        out += "’";
        if (inSingle) inSingle = false;
      } else if (inSingle) {
        out += "’";
        inSingle = false;
      } else {
        out += "‘";
        inSingle = true;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Post and story follow the screen theme, so the writer gets the
 * sheet they wrote on; print is always light paper. A dark sheet
 * reports `dark` so the renderer can lift the grain and inks a touch.
 */
export function paletteForFormat(format: PlateFormatId): { palette: PlatePalette; dark: boolean } {
  if (
    format !== "print" &&
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    return { palette: { ...readGardenPalette(), inkFaint: readInkFaint() }, dark: true };
  }
  return { palette: readPlatePalette(), dark: false };
}

export type PlateMeasure = (text: string, px: number, italic: boolean) => number;

export type PlateLine = {
  text: string;
  /** paragraph-first prose line: drawn indented unless it heads a page */
  indent: boolean;
  /** poem continuation of a wrapped long line */
  continuation: boolean;
  /** hanging-punctuation pull-back in output px */
  hang: number;
  /** stanza gap before this line (poem blank lines) */
  stanzaGap: boolean;
  paragraphId: number;
  /** prose paragraph id, or poem stanza id: the unit breaks must respect */
  stanzaId: number;
};

export type PlatePage = {
  lines: PlateLine[];
  /** the words that stand on this plate, for border sampling */
  sourceText: string;
  /** only on the last plate of a set cut beyond the page cap */
  continuesAfter: boolean;
};

export type PlatePlan = {
  format: PlateFormat;
  bodyPx: number;
  lineHeight: number;
  isPoem: boolean;
  totalWords: number;
  pages: PlatePage[];
  /** writing runs past ten plates at the floor size */
  cut: boolean;
};

function breakWord(
  word: string,
  maxWidth: number,
  measure: (text: string) => number,
): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const char of word) {
    const candidate = current + char;
    if (current !== "" && measure(candidate) > maxWidth) {
      chunks.push(`${current}-`);
      current = char;
    } else {
      current = candidate;
    }
  }
  if (current !== "") chunks.push(current);
  return chunks.length > 0 ? chunks : [word];
}

function hangFor(text: string, measure: (text: string) => number): number {
  const first = text.charAt(0);
  return first !== "" && HANG_CHARS.has(first) ? measure(first) : 0;
}

function isPoemText(text: string): boolean {
  const lines = text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  if (lines.length < 3) return false;
  const counts = lines.map((line) => line.split(/\s+/).length).sort((a, b) => a - b);
  const median = counts[Math.floor(counts.length / 2)] ?? 0;
  return median <= 11 && (counts[counts.length - 1] ?? 0) <= 14;
}

/** Wrap one prose paragraph; the first line may be narrower (the indent). */
function wrapParagraph(
  paragraph: string,
  firstWidth: number,
  restWidth: number,
  measure: (text: string) => number,
  paragraphId: number,
  indent: boolean,
): PlateLine[] {
  const words = paragraph.split(/\s+/u).filter((word) => word !== "");
  const lines: PlateLine[] = [];
  let line = "";
  let width = firstWidth;
  const flush = () => {
    lines.push({
      text: line,
      indent: indent && lines.length === 0,
      continuation: false,
      hang: hangFor(line, measure),
      stanzaGap: false,
      paragraphId,
      stanzaId: paragraphId,
    });
    line = "";
    width = restWidth;
  };
  for (const word of words) {
    const candidate = line === "" ? word : `${line} ${word}`;
    if (measure(candidate) <= width) {
      line = candidate;
      continue;
    }
    if (line !== "") flush();
    if (measure(word) <= width) {
      line = word;
    } else {
      const chunks = breakWord(word, width, measure);
      for (let i = 0; i < chunks.length - 1; i += 1) {
        line = chunks[i] as string;
        flush();
      }
      line = chunks[chunks.length - 1] ?? "";
    }
  }
  if (line !== "" || lines.length === 0) flush();
  return lines;
}

/** Poem lines keep their breaks; only over-long lines wrap, hung indented. */
function wrapPoem(
  text: string,
  width: number,
  measure: (text: string) => number,
): PlateLine[] {
  const lines: PlateLine[] = [];
  let paragraphId = 0;
  let stanzaId = 0;
  let stanzaGap = false;
  let pendingStanza = false;
  for (const raw of text.split("\n")) {
    const source = raw.replace(/\s+$/u, "");
    if (source.trim() === "") {
      if (lines.length > 0) pendingStanza = true;
      continue;
    }
    if (pendingStanza) {
      stanzaId += 1;
      pendingStanza = false;
      stanzaGap = true;
    }
    paragraphId += 1;
    const words = source.trim().split(/\s+/u);
    let line = "";
    let firstOfSource = true;
    const flush = () => {
      lines.push({
        text: line,
        indent: false,
        continuation: !firstOfSource,
        hang: hangFor(line, measure),
        stanzaGap,
        paragraphId,
        stanzaId,
      });
      stanzaGap = false;
      firstOfSource = false;
      line = "";
    };
    for (const word of words) {
      const candidate = line === "" ? word : `${line} ${word}`;
      if (measure(candidate) <= width) {
        line = candidate;
        continue;
      }
      if (line !== "") flush();
      if (measure(word) <= width) {
        line = word;
      } else {
        const chunks = breakWord(word, width, measure);
        for (let i = 0; i < chunks.length - 1; i += 1) {
          line = chunks[i] as string;
          flush();
        }
        line = chunks[chunks.length - 1] ?? "";
      }
    }
    if (line !== "") flush();
  }
  return lines;
}

export type PlateGeom = {
  w: number;
  h: number;
  textX: number;
  textW: number;
  textTop: number;
  textBottomLimit: number;
  groundY: number;
  captionBaselineY: number;
  meadowH: number;
  meadowTop: number;
};

/** Fixed plate geometry for a format, in output pixels. Margins run from the canvas edge. */
export function plateGeom(format: PlateFormat): PlateGeom {
  const { w, h } = format;
  const textW = Math.round(w * format.textWFrac);
  const textTopFrac = format.id === "story" ? 0.075 : 0.085;
  const meadowHFrac = format.id === "feed" ? 0.13 : format.id === "story" ? 0.115 : 0.12;
  const captionBaselineY = Math.round(h - h * 0.042);
  const groundY = Math.round(captionBaselineY - h * 0.048);
  const meadowH = Math.round(h * meadowHFrac);
  const meadowTop = groundY - meadowH;
  return {
    w,
    h,
    textX: Math.round((w - textW) / 2),
    textW,
    textTop: Math.round(h * textTopFrac),
    textBottomLimit: Math.round(meadowTop - h * 0.03),
    groundY,
    captionBaselineY,
    meadowH,
    meadowTop,
  };
}

/** Lines that fit one plate at a body size, starting flush at textTop. */
function pageCapacity(geom: PlateGeom, bodyPx: number, isPoem: boolean): number {
  const lh = Math.round(bodyPx * (isPoem ? POEM_LEADING : PROSE_LEADING));
  const firstBaseline = geom.textTop + Math.round(bodyPx * 0.85);
  const capacity = Math.floor((geom.textBottomLimit - bodyPx * 0.3 - firstBaseline) / lh) + 1;
  return Math.max(4, capacity);
}

/** A stanza gap spends part of a line, so a gapped line costs more than one. */
function lineCost(line: PlateLine): number {
  return line.stanzaGap ? 1 + STANZA_GAP : 1;
}

function costBetween(lines: PlateLine[], from: number, to: number): number {
  let cost = 0;
  for (let i = from; i < to; i += 1) cost += lineCost(lines[i] as PlateLine);
  return cost;
}

/** Pages needed when every page is filled to the budget (the fewest achievable). */
function greedyPageCount(lines: PlateLine[], budget: number, cap: number): number {
  let pages = 1;
  let cost = 0;
  for (const line of lines) {
    const c = lineCost(line);
    if (cost > 0 && cost + c > budget + 1e-9) {
      pages += 1;
      if (pages > cap) return pages;
      cost = 0;
    }
    cost += c;
  }
  return lines.length === 0 ? 1 : pages;
}

/** The lines that fill at most `pageCount` pages greedily. */
function greedyPrefix(lines: PlateLine[], budget: number, pageCount: number): PlateLine[] {
  let pages = 1;
  let cost = 0;
  let end = lines.length;
  for (let i = 0; i < lines.length; i += 1) {
    const c = lineCost(lines[i] as PlateLine);
    if (cost > 0 && cost + c > budget + 1e-9) {
      pages += 1;
      if (pages > pageCount) {
        end = i;
        break;
      }
      cost = 0;
    }
    cost += c;
  }
  return lines.slice(0, end);
}

/**
 * Spread lines evenly over `pageCount` pages, then nudge each break
 * by at most two lines to land on a paragraph (or stanza) end and to
 * keep at least two lines of a split paragraph on either side. A
 * break that would head a page with a stanza gap loses to one that
 * does not; the renderer also suppresses a gap at a page top.
 */
function balancePages(lines: PlateLine[], pageCount: number, budget: number): PlateLine[][] {
  if (lines.length === 0) return [[]];
  if (pageCount <= 1) return [lines];
  const totalCost = costBetween(lines, 0, lines.length);
  const groupOf = (line: PlateLine): number => line.stanzaId;
  const widowOk = (end: number, start: number): boolean => {
    const before = lines[end - 1] as PlateLine;
    const after = lines[end] as PlateLine;
    if (groupOf(before) !== groupOf(after)) return true;
    let back = 0;
    for (let i = end - 1; i >= start && groupOf(lines[i] as PlateLine) === groupOf(before); i -= 1) back += 1;
    if (back < 2) return false;
    let fwd = 0;
    let cost = 0;
    for (let i = end; i < lines.length && groupOf(lines[i] as PlateLine) === groupOf(after); i += 1) {
      if (cost > budget) break;
      fwd += 1;
      cost += lineCost(lines[i] as PlateLine);
    }
    return fwd >= 2;
  };

  const pages: PlateLine[][] = [];
  let start = 0;
  for (let k = 0; k < pageCount - 1; k += 1) {
    const remainingPages = pageCount - k;
    const remainingCost = totalCost - costBetween(lines, 0, start);
    const idealCost = Math.ceil(remainingCost / remainingPages);
    let idealEnd = start + 1;
    let acc = 0;
    while (idealEnd < lines.length && acc < idealCost) {
      acc += lineCost(lines[idealEnd - 1] as PlateLine);
      if (acc >= idealCost) break;
      idealEnd += 1;
    }
    // Hard bounds: this page fits the budget, and what remains fits
    // the pages after it with at least one line apiece.
    let hi = start + 1;
    let cost = lineCost(lines[start] as PlateLine);
    while (hi < lines.length && cost + lineCost(lines[hi] as PlateLine) <= budget + 1e-9) {
      cost += lineCost(lines[hi] as PlateLine);
      hi += 1;
    }
    hi = Math.min(hi, lines.length - (remainingPages - 1));
    let lo = start + 1;
    while (
      lo < hi &&
      costBetween(lines, lo, lines.length) > (remainingPages - 1) * budget + 1e-9
    ) {
      lo += 1;
    }
    const offsets = [0, -1, 1, -2, 2, -3, 3, -4, 4];
    const near = offsets.filter((offset) => {
      const e = idealEnd + offset;
      return e >= lo && e <= hi && e > start;
    });
    type Pick = { end: number; paraEnd: number; gapStart: number; dist: number; order: number };
    const score = (e: number, order: number): Pick => ({
      end: e,
      paraEnd: groupOf(lines[e - 1] as PlateLine) !== groupOf(lines[e] as PlateLine) ? 0 : 1,
      gapStart: (lines[e] as PlateLine).stanzaGap ? 1 : 0,
      dist: Math.abs(e - idealEnd),
      order,
    });
    const better = (a: Pick, b: Pick | null): Pick =>
      b === null ||
      a.paraEnd < b.paraEnd ||
      (a.paraEnd === b.paraEnd && a.gapStart < b.gapStart) ||
      (a.paraEnd === b.paraEnd && a.gapStart === b.gapStart && a.dist < b.dist) ||
      (a.paraEnd === b.paraEnd && a.gapStart === b.gapStart && a.dist === b.dist && a.order < b.order)
        ? a
        : b;
    let pick: Pick | null = null;
    for (let order = 0; order < near.length; order += 1) {
      const offset = near[order] as number;
      const e = idealEnd + offset;
      if (Math.abs(offset) <= 2 && widowOk(e, start)) pick = better(score(e, order), pick);
    }
    if (pick === null) {
      for (let order = 0; order < near.length; order += 1) {
        const e = idealEnd + (near[order] as number);
        if (widowOk(e, start)) pick = better(score(e, order), pick);
      }
    }
    if (pick === null) {
      for (let order = 0; order < near.length; order += 1) {
        pick = better(score(idealEnd + (near[order] as number), order), pick);
      }
    }
    const picked: Pick | null = pick;
    const end = picked !== null ? picked.end : Math.min(Math.max(idealEnd, lo), Math.max(lo, hi));
    pages.push(lines.slice(start, end));
    start = end;
  }
  pages.push(lines.slice(start));
  return pages.filter((page) => page.length > 0);
}

export function planPlates(text: string, formatId: PlateFormatId, measure: PlateMeasure): PlatePlan {
  const format = PLATE_FORMATS[formatId];
  const geom = plateGeom(format);
  const displayText = smartQuotes(text);
  const isPoem = isPoemText(displayText);
  const totalWords = plateWordCount(text);
  // Poems set larger when their lines allow: the bumped size leads,
  // then the plain list; a size that wraps a poem line is passed over
  // whenever an unwrapped size exists.
  const sizes = isPoem
    ? [Math.round((format.bodySizes[0] as number) * 1.15), ...format.bodySizes]
    : format.bodySizes;
  type Candidate = { bodyPx: number; lines: PlateLine[]; budget: number; minPages: number; wrapped: boolean };
  const candidates: Candidate[] = sizes.map((bodyPx) => {
    const measureAt = (value: string) => measure(value, bodyPx, false);
    let lines: PlateLine[];
    if (isPoem) {
      lines = wrapPoem(displayText, geom.textW, measureAt);
    } else {
      const indentPx = Math.round(bodyPx * 1.15);
      const paragraphs = displayText.split(/\n[ \t]*\n/u);
      lines = [];
      paragraphs.forEach((paragraph, paragraphIndex) => {
        const collapsed = paragraph.replace(/\s+/gu, " ").trim();
        if (collapsed === "") return;
        const indent = paragraphIndex > 0;
        lines.push(
          ...wrapParagraph(
            collapsed,
            geom.textW - (indent ? indentPx : 0),
            geom.textW,
            measureAt,
            paragraphIndex,
            indent,
          ),
        );
      });
      if (lines.length === 0) {
        lines = [{ text: "", indent: false, continuation: false, hang: 0, stanzaGap: false, paragraphId: 0, stanzaId: 0 }];
      }
    }
    const budget = pageCapacity(geom, bodyPx, isPoem);
    return {
      bodyPx,
      lines,
      budget,
      minPages: greedyPageCount(lines, budget, PLATE_MAX_PAGES),
      wrapped: lines.some((line) => line.continuation),
    };
  });

  const clean = candidates.filter((candidate) => !candidate.wrapped);
  const pool = isPoem && clean.length > 0 ? clean : candidates;
  const minPages = Math.min(...pool.map((candidate) => candidate.minPages));
  const cut = minPages > PLATE_MAX_PAGES;
  // The largest size that still gives the fewest pages; a cut beyond
  // ten pages is taken only at the floor size.
  const chosen = cut
    ? (candidates[candidates.length - 1] as Candidate)
    : (pool.find((candidate) => candidate.minPages === minPages) as Candidate);

  let rawPages: PlateLine[][];
  if (cut) {
    // Hold back a line on the last plate for the closing note.
    const prefix = greedyPrefix(chosen.lines, chosen.budget, PLATE_MAX_PAGES).slice(0, -1);
    rawPages = balancePages(prefix, PLATE_MAX_PAGES, chosen.budget);
  } else {
    rawPages = balancePages(chosen.lines, chosen.minPages, chosen.budget);
  }
  const pages: PlatePage[] = rawPages.map((pageLines, pageIndex) => ({
    lines: pageLines,
    sourceText: pageLines.map((line) => line.text).join(" "),
    continuesAfter: cut && pageIndex === rawPages.length - 1,
  }));
  return {
    format,
    bodyPx: chosen.bodyPx,
    lineHeight: Math.round(chosen.bodyPx * (isPoem ? POEM_LEADING : PROSE_LEADING)),
    isPoem,
    totalWords,
    pages: pages.length > 0 ? pages : [{ lines: [], sourceText: "", continuesAfter: false }],
    cut,
  };
}

/* ------------------------------------------------------------------ */
/* The foot meadow: two interleaved rows sampled from the page's own  */
/* words, height-first, squeezed to the full measure width.           */
/* ------------------------------------------------------------------ */

const FOOT_SQUASH = 0.8;
/** Row bases step up by this fraction of the target height. */
const FOOT_ROW_STEP = 0.15;
/** Horizontal squeeze never narrows a plant past this fraction. */
const FOOT_MIN_SQUEEZE = 0.5;
/** Words sampled for one page's garden before squeezing, by format. */
const FOOT_TARGET_PLANTS: Partial<Record<PlateFormatId, number>> = { story: 22 };
const FOOT_TARGET_DEFAULT = 24;
/** At most one creeper in every this many slots of a row. */
const CREEPER_EVERY = 6;

type FootRow = { slots: BorderSlot[]; totalUnits: number };

function meadowBorder(
  pageText: string,
  availW: number,
  targetMaxH: number,
  targetPlants: number,
): { rows: FootRow[]; unitPx: number; squeeze: number } | null {
  const tokens = pageText.trim().split(/\s+/).filter((t) => t !== "");
  if (tokens.length === 0) return null;
  const isCreeper = (word: string): boolean => speciesForWord(word) === "creeper";
  const rowOf = (sampledIdxs: number[], sampledSet: Set<number>, allowCreepers: boolean): FootRow => {
    const kept: string[] = [];
    let sinceCreeper = CREEPER_EVERY;
    let refillPtr = 0;
    const refill = (): string | null => {
      while (refillPtr < tokens.length) {
        const idx = refillPtr;
        refillPtr += 1;
        if (sampledSet.has(idx)) continue;
        const word = tokens[idx] as string;
        if (isCreeper(word) && (!allowCreepers || sinceCreeper < CREEPER_EVERY)) continue;
        return word;
      }
      return null;
    };
    for (const idx of sampledIdxs) {
      const word = tokens[idx] as string;
      if (isCreeper(word) && (!allowCreepers || sinceCreeper < CREEPER_EVERY)) {
        // Drop the extra creeper and refill the slot from the next words.
        const next = refill();
        if (next !== null) {
          kept.push(next);
          sinceCreeper = isCreeper(next) ? 0 : sinceCreeper + 1;
        }
        continue;
      }
      kept.push(word);
      sinceCreeper = isCreeper(word) ? 0 : sinceCreeper + 1;
    }
    const slots = kept.length === 0 ? [] : borderForSentence(kept.join(" "));
    const last = slots[slots.length - 1];
    return { slots, totalUnits: last === undefined ? 0 : last.x + last.plant.width / 2 };
  };
  const baseStride = Math.max(1, Math.ceil(tokens.length / targetPlants));
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const stride = Math.max(1, Math.round(baseStride * Math.pow(1.35, attempt)));
    const sampledIdxs = tokens.map((_, i) => i).filter((i) => i % stride === 0);
    if (sampledIdxs.length === 0) sampledIdxs.push(0);
    const sampledSet = new Set(sampledIdxs);
    // The back row may carry a creeper every CREEPER_EVERY slots; the
    // front soil row carries none, so no dark flower blot sits on the
    // ground line.
    const rows = [1, 0].map((parity) =>
      rowOf(
        sampledIdxs.filter((_, i) => i % 2 === parity),
        sampledSet,
        parity === 1,
      ),
    );
    const all = rows.flatMap((r) => r.slots);
    if (all.length === 0) return null;
    const maxH = Math.max(...all.map((s) => s.plant.height));
    const unitPx = targetMaxH / Math.max(0.2, maxH);
    const widest = Math.max(...rows.map((r) => r.totalUnits)) * unitPx * FOOT_SQUASH;
    const squeeze = widest <= 0 ? 1 : Math.min(1, availW / widest);
    if (squeeze >= FOOT_MIN_SQUEEZE || attempt === 23) {
      return { rows, unitPx, squeeze: Math.max(squeeze, 0.3) };
    }
  }
  return null;
}

function meadowPlacements(
  pageText: string,
  geom: { left: number; availW: number; groundY: number; targetMaxH: number },
  opts: { frontInk: number; targetPlants: number },
): BorderPlacement[] {
  const border = meadowBorder(pageText, geom.availW, geom.targetMaxH, opts.targetPlants);
  if (border === null) return [];
  const placements: BorderPlacement[] = [];
  // rows[0] is the back row (paler), rows[1] the front soil row.
  const rowInks = [0.85, opts.frontInk];
  const step = geom.targetMaxH * FOOT_ROW_STEP;
  const squashX = FOOT_SQUASH * border.squeeze;
  border.rows.forEach((row, rowIndex) => {
    if (row.slots.length === 0) return;
    const baseY = geom.groundY - (1 - rowIndex) * step;
    const totalW = row.totalUnits * border.unitPx * squashX;
    const offsetX = geom.left + (geom.availW - totalW) / 2;
    // Back species first, front last, so drifts overlap in depth order.
    const ordered = [...row.slots].sort((a, b) => a.depth - b.depth);
    for (const slot of ordered) {
      const depthInk = slot.depth < 0 ? 0.9 : 1;
      // Creeper flower heads pack dense parts; thin their ink so the
      // plant reads as a pale sprig, not a dark tangle.
      const speciesInk = slot.plant.species === "creeper" ? 0.6 : 1;
      placements.push({
        slot,
        x: offsetX + slot.x * border.unitPx * squashX,
        y: baseY,
        unitPx: border.unitPx,
        squashX,
        inkScale: (rowInks[rowIndex] ?? 1) * depthInk * speciesInk,
      });
    }
  });
  return placements;
}

/**
 * Plate plants through the garden renderer (garden-gl): the WebGL2
 * backend draws the same geometry the live sheet shows, to an
 * offscreen surface at plate resolution, composited under the text.
 * The Canvas2D brush is the fallback when WebGL2 is unavailable.
 */
function drawPlatePlants(
  ctx: CanvasRenderingContext2D,
  palette: PlatePalette,
  placements: BorderPlacement[],
  glyphGeom: GardenGeom,
  w: number,
  h: number,
): void {
  if (placements.length > 0) {
    try {
      const off = document.createElement("canvas");
      const renderer = createGardenRenderer(off, { preserveDrawingBuffer: true });
      if (renderer.kind === "webgl2") {
        renderer.resize(w, h, 1);
        const scene: ScenePlant[] = placements.map((p, i) => ({
          placement: {
            grown: p.slot.plant,
            x: p.x,
            y: p.y,
            baseY: p.y,
            unitPx: p.unitPx,
            squashX: p.squashX,
            inkScale: p.inkScale,
            open: 1,
            stretchY: 1,
            fadeTop: 0,
            tilt: 0,
            atFoot: false,
            rootLen: 0,
            fullH: p.slot.plant.height * p.unitPx,
            growth: 1,
            witherFade: 0,
            witherDroop: 0,
            matureBucket: 1,
            mature: true,
            hasWord: true,
            unit: 1,
          },
          seed: 7919 * (i + 1),
        }));
        const look = lookById();
        renderer.render(scene, {
          now: 0,
          timeMs: 0,
          motion: false,
          sheetW: w,
          sheetH: h,
          ink: palette.ink,
          palette,
          geom: glyphGeom,
          look,
          lookId: lookIdOf(look),
        });
        ctx.drawImage(off, 0, 0);
        renderer.destroy();
        return;
      }
      renderer.destroy();
    } catch {
      // fall through to the 2D brush
    }
  }
  for (const p of placements) {
    drawBorderPlant(ctx, palette, p.slot.plant, {
      x: p.x,
      y: p.y,
      unitPx: p.unitPx,
      growth: 1,
      open: 1,
      squashX: p.squashX,
      inkScale: p.inkScale,
      glyphGeom,
    });
  }
}

/** Evenly stride-sample slots down to at most `count`, keeping order. */
function sampleSlots(slots: BorderSlot[], count: number): BorderSlot[] {
  if (slots.length <= count || count <= 0) return slots;
  const out: BorderSlot[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(slots[Math.floor((i * slots.length) / count)] as BorderSlot);
  }
  return out;
}

type BorderPlacement = { slot: BorderSlot; x: number; y: number; unitPx: number; squashX: number; inkScale: number };

/**
 * A few pale plants in the side margins, alternating left and right,
 * toned down so the foot meadow leads. A plant that would have to
 * squash below 0.6 to fit its gutter is omitted, and none draws
 * above textTop or below the text bottom limit.
 */
function sideBorder(
  page: PlatePage,
  pageIndex: number,
  geom: PlateGeom,
  textBottomLimit: number,
  bodyPx: number,
  lineHeight: number,
  dark: boolean,
  maxTotal: number,
): BorderPlacement[] {
  const slots = borderForSentence(page.sourceText);
  const rng = mulberry32(seedFromString(`plate-border-${pageIndex}-${page.sourceText.length}`));
  const perSide = Math.ceil(maxTotal / 2);
  const thinSlots = slots.filter((slot) => slot.plant.width <= 0.95);
  const sidePool = thinSlots.length >= maxTotal ? thinSlots : slots;
  const sideSlots = sampleSlots(sidePool, maxTotal);
  const inkBase = dark ? 0.9 : 0.8;
  const sides: BorderPlacement[] = [];
  const leftZone = { lo: bodyPx * 0.5, hi: geom.textX - bodyPx * 0.8 };
  const rightZone = { lo: geom.textX + geom.textW + bodyPx * 0.8, hi: geom.w - bodyPx * 0.5 };
  sideSlots.forEach((slot, i) => {
    const side = Math.floor(i / 2) % 2 === 0 ? "left" : "right";
    const withinSide = Math.floor(i / 2);
    const zone = side === "left" ? leftZone : rightZone;
    const t = perSide <= 1 ? 0.5 : withinSide / Math.max(1, perSide - 1);
    const depthScale = slot.depth < 0 ? 1.22 : slot.depth > 0 ? 0.88 : 1.04;
    const unitPx = lineHeight * 2.4 * depthScale * (0.88 + rng() * 0.26);
    const plantH = slot.plant.height * unitPx;
    if (plantH > textBottomLimit - geom.textTop) return;
    let y = geom.textTop + (textBottomLimit - geom.textTop) * (0.12 + 0.76 * t) + (rng() - 0.5) * lineHeight * 0.7;
    y = Math.max(geom.textTop + plantH, Math.min(textBottomLimit, y));
    const zoneW = Math.max(10, zone.hi - zone.lo);
    const plantW = slot.plant.width * unitPx;
    const squashX = Math.min(1, zoneW / Math.max(1, plantW));
    if (squashX < 0.6) return;
    const cx = zone.lo + zoneW * (0.3 + rng() * 0.4);
    const x = Math.min(zone.hi, Math.max(zone.lo, cx));
    sides.push({ slot, x, y, unitPx, squashX, inkScale: inkBase * (slot.depth < 0 ? 0.9 : 1) });
  });
  return sides;
}

function drawPaperGrain(
  ctx: CanvasRenderingContext2D,
  palette: PlatePalette,
  w: number,
  h: number,
  dark: boolean,
): void {
  const grain = mulberry32(20261213);
  const unit = w / 2160;
  const alphaScale = dark ? 0.6 : 1;
  ctx.fillStyle = palette.ink;
  const specks = Math.min(1700, Math.round((w * h) / 3200));
  for (let i = 0; i < specks; i += 1) {
    ctx.save();
    ctx.globalAlpha = (0.018 + grain() * 0.04) * alphaScale;
    ctx.beginPath();
    ctx.arc(grain() * w, grain() * h, (0.6 + grain() * 1.5) * Math.max(0.6, unit), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.strokeStyle = palette.ink;
  for (let i = 0; i < 140; i += 1) {
    ctx.save();
    ctx.globalAlpha = (0.015 + grain() * 0.03) * alphaScale;
    ctx.lineWidth = Math.max(1, unit);
    const x = grain() * w;
    const y = grain() * h;
    const a = grain() * Math.PI;
    const len = (6 + grain() * 15) * Math.max(0.6, unit);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    ctx.stroke();
    ctx.restore();
  }
}

export type PlateInput = {
  text: string;
  format: PlateFormatId;
  palette: PlatePalette;
  /** dark sheet: gentler grain, stronger inks (see paletteForFormat) */
  dark?: boolean;
  serifFamily: string;
  monoFamily: string;
  at: Date;
  /** session time spent, formatted m:ss by the garden timer */
  timerLabel: string;
};

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) {
        reject(new Error("couldn't make the image"));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}

export function renderPlateCanvases(input: PlateInput): HTMLCanvasElement[] {
  const { palette, serifFamily, monoFamily, at, timerLabel } = input;
  const dark = input.dark === true;
  const scratch = document.createElement("canvas").getContext("2d");
  if (scratch === null) throw new Error("canvas unavailable");
  const measure: PlateMeasure = (value, px, italic) => {
    scratch.font = `${italic ? "italic " : ""}400 ${px}px ${serifFamily}`;
    return scratch.measureText(value).width;
  };
  const plan = planPlates(input.text, input.format, measure);
  const { format } = plan;
  const geom = plateGeom(format);
  const { bodyPx, lineHeight } = plan;
  const monoPx = Math.round(format.w * 0.0125);
  const areaH = geom.textBottomLimit - geom.textTop;
  const targetPlants = FOOT_TARGET_PLANTS[format.id] ?? FOOT_TARGET_DEFAULT;

  const captionFor = (pageIndex: number): string[] => {
    const full = plateCaption(pageIndex + 1, plan.pages.length, at, plan.totalWords, timerLabel);
    scratch.font = `400 ${monoPx}px ${monoFamily}`;
    if (scratch.measureText(full).width <= format.w * 0.88) return [full];
    const suffix = plan.pages.length > 1 ? ` · ${pageIndex + 1} of ${plan.pages.length}` : "";
    const domain = `stitchedthoughts.com${suffix}`;
    const head = full.slice(0, full.length - domain.length - 3);
    return [head, domain];
  };

  return plan.pages.map((page, pageIndex) => {
    const canvas = document.createElement("canvas");
    canvas.width = format.w;
    canvas.height = format.h;
    canvas.dataset.plateBodyPx = String(bodyPx);
    canvas.dataset.platePages = String(plan.pages.length);
    const ctx = canvas.getContext("2d");
    if (ctx === null) throw new Error("canvas unavailable");

    ctx.fillStyle = palette.paper;
    ctx.fillRect(0, 0, format.w, format.h);
    drawPaperGrain(ctx, palette, format.w, format.h, dark);

    // Per-page meadow height: a sparse single page grows a taller
    // garden, and the text then rests on the optical centre.
    const gapCount = page.lines.filter((line) => line.stanzaGap).length;
    const blockH = Math.max(
      lineHeight,
      page.lines.length * lineHeight + Math.round(gapCount * STANZA_GAP * lineHeight) +
        (page.continuesAfter ? lineHeight : 0),
    );
    const sparse = plan.pages.length === 1 && blockH < areaH * 0.55;
    const meadowH = sparse
      ? Math.min(Math.round(geom.meadowH * 1.35), Math.round(format.h * 0.18))
      : geom.meadowH;
    const meadowTop = geom.groundY - meadowH;
    const textBottomLimit = Math.round(meadowTop - format.h * 0.03);

    let firstLineTop = geom.textTop;
    if (plan.pages.length === 1 && blockH < areaH * 0.7) {
      const centre = geom.textTop + (meadowTop - geom.textTop) * 0.46;
      // The optical centre never leaves more than a quarter of the
      // sheet empty above the text.
      firstLineTop = Math.min(
        Math.round(format.h * 0.25),
        Math.max(geom.textTop, Math.round(centre - blockH / 2)),
      );
    }
    const firstBaseline = firstLineTop + Math.round(bodyPx * 0.85);

    // poem blocks centre on their longest line
    let textX = geom.textX;
    if (plan.isPoem && page.lines.length > 0) {
      ctx.font = `400 ${bodyPx}px ${serifFamily}`;
      const longest = Math.max(...page.lines.map((line) => ctx.measureText(line.text).width));
      textX = Math.round(format.w / 2 - Math.min(longest, geom.textW) / 2);
    }

    // faint ground rule under the meadow's width
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = Math.max(1, Math.round(format.w * 0.0006));
    ctx.beginPath();
    ctx.moveTo(Math.round(format.w * 0.06), geom.groundY);
    ctx.lineTo(Math.round(format.w * 0.94), geom.groundY);
    ctx.stroke();
    ctx.restore();

    // Plants draw in ink only (colour-audit): accent parts read by
    // value, so the live garden and this plate paint the same ink.
    // The glyph-row cap (garden-gl) rides along for parity with the
    // live sheet, even though plate plants compose clear of glyphs.
    let textBottomEst = firstBaseline;
    page.lines.forEach((line, lineIndex) => {
      if (line.stanzaGap && lineIndex > 0) {
        textBottomEst += Math.round(lineHeight * STANZA_GAP);
      }
      textBottomEst += lineHeight;
    });
    const glyphGeom: GardenGeom = {
      w: format.w,
      h: format.h,
      textLeft: textX,
      textRight: textX + geom.textW,
      textTop: firstLineTop,
      textBottom: textBottomEst + Math.round(bodyPx * 0.3),
      lh: lineHeight,
      unit: 1,
      rowCap: dark ? ROW_CAP_DARK : ROW_CAP_LIGHT,
    };
    const singlePoem = plan.pages.length === 1 && plan.isPoem;
    const maxSides = singlePoem ? 2 : format.id === "story" ? 4 : 6;
    const placements: BorderPlacement[] = [
      ...meadowPlacements(
        page.sourceText,
        {
          left: Math.round(format.w * 0.06),
          availW: Math.round(format.w * 0.88),
          groundY: geom.groundY,
          targetMaxH: meadowH,
        },
        { frontInk: dark ? 1.15 : 1.1, targetPlants },
      ),
      ...sideBorder(page, pageIndex, geom, textBottomLimit, bodyPx, lineHeight, dark, maxSides),
    ];
    drawPlatePlants(ctx, palette, placements, glyphGeom, format.w, format.h);

    ctx.fillStyle = palette.ink;
    ctx.font = `400 ${bodyPx}px ${serifFamily}`;
    ctx.textAlign = "left";
    let baseline = firstBaseline;
    page.lines.forEach((line, lineIndex) => {
      if (line.stanzaGap && lineIndex > 0) baseline += Math.round(lineHeight * STANZA_GAP);
      if (line.text !== "") {
        const pageFirst = lineIndex === 0;
        const indentPx = line.continuation
          ? Math.round(bodyPx * 0.9)
          : line.indent && !pageFirst
            ? Math.round(bodyPx * 1.15)
            : 0;
        ctx.fillText(line.text, textX + indentPx - line.hang, baseline);
      }
      baseline += lineHeight;
    });
    if (page.continuesAfter) {
      ctx.save();
      ctx.font = `italic 400 ${bodyPx}px ${serifFamily}`;
      ctx.textAlign = "center";
      ctx.fillText("continued in the garden.", format.w / 2, baseline);
      ctx.restore();
      ctx.textAlign = "left";
    }

    // Colophon: one centred mono line led by an ink dot. The sheet is
    // monochrome ink on paper; dot and text centre together as one unit.
    const captionLines = captionFor(pageIndex);
    ctx.font = `400 ${monoPx}px ${monoFamily}`;
    const dotD = Math.round(format.w * 0.0045);
    const dotGap = Math.round(monoPx * 0.9);
    const xAscent = ctx.measureText("x").actualBoundingBoxAscent;
    const xHeight = typeof xAscent === "number" && Number.isFinite(xAscent) && xAscent > 0 ? xAscent : monoPx * 0.5;
    const drawCaptionLine = (text: string, baselineY: number, withDot: boolean) => {
      const textW = ctx.measureText(text).width;
      const totalW = (withDot ? dotD + dotGap : 0) + textW;
      const startX = Math.round((format.w - totalW) / 2);
      if (withDot) {
        ctx.save();
        ctx.fillStyle = palette.ink;
        ctx.beginPath();
        ctx.arc(startX + dotD / 2, baselineY - xHeight / 2, Math.max(1, dotD / 2), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = palette.inkFaint;
      ctx.textAlign = "left";
      ctx.fillText(text, startX + (withDot ? dotD + dotGap : 0), baselineY);
    };
    captionLines.forEach((caption, i) => {
      const y = geom.captionBaselineY - (captionLines.length - 1 - i) * Math.round(monoPx * 1.5);
      drawCaptionLine(caption, y, i === 0);
    });
    ctx.textAlign = "left";
    return canvas;
  });
}

export async function renderPlateBlobs(input: PlateInput): Promise<Blob[]> {
  if (typeof document.fonts !== "undefined") {
    const format = PLATE_FORMATS[input.format];
    const first = format.bodySizes[0] as number;
    try {
      await document.fonts.load(`400 ${first}px ${input.serifFamily}`);
    } catch {
      // a failed load still renders, in whatever face is available
    }
    try {
      await document.fonts.load(`italic 400 ${first}px ${input.serifFamily}`);
    } catch {
      // a failed load still renders
    }
    try {
      await document.fonts.load(`400 32px ${input.monoFamily}`);
    } catch {
      // a failed load still renders
    }
    try {
      await document.fonts.ready;
    } catch {
      // a failed load still renders
    }
  }
  const canvases = renderPlateCanvases(input);
  return Promise.all(canvases.map((canvas) => canvasToPng(canvas)));
}
