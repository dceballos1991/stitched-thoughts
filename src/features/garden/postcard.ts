// Botanical plate: the garden's saved image as a herbarium sheet.
// Generous paper margins, the writing set as the specimen text in the
// page serif, the garden grown as a composed border inside a fine
// double frame, and a tiny plate caption under the border. The plate
// is always light paper (readPlatePalette probes the light token
// scope in tokens.css), whatever the screen theme: a sheet that
// prints and posts identically for everyone. Border plants are the
// screen's own brush (drawBorderPlant over growBorderPlant species),
// fully grown and mature, sampled from the words on each plate and
// composed for the frame instead of transplanted from live lines.
import { drawBorderPlant, type GardenPalette } from "./draw";
import { borderForSentence, type BorderSlot } from "./grow/p8-border";
import { mulberry32, seedFromString } from "./plants";

export type PlatePalette = GardenPalette & { inkFaint: string };

export type PlateFormatId = "feed" | "story" | "print";

export type PlateFormat = {
  id: PlateFormatId;
  /** output pixels: at least 2x the logical card */
  w: number;
  h: number;
  /** specimen measure as a fraction of the width */
  textWFrac: number;
  /** body sizes tried, largest first; the first that fits in 3 plates wins */
  bodySizes: number[];
};

export const PLATE_FORMATS: Record<PlateFormatId, PlateFormat> = {
  // portrait 4:5, the social feed plate (logical 1080x1350 at 2x)
  feed: { id: "feed", w: 2160, h: 2700, textWFrac: 0.63, bodySizes: [56, 52, 48, 44, 40, 37] },
  // portrait 9:16, the story plate (logical 810x1440 at 2x)
  story: { id: "story", w: 1620, h: 2880, textWFrac: 0.74, bodySizes: [48, 44, 41, 38, 35, 33] },
  // A5 at 300dpi (148x210mm): the plate as a physical print
  print: { id: "print", w: 1748, h: 2480, textWFrac: 0.64, bodySizes: [46, 43, 40, 37, 34, 32] },
};

/** Long writing paginates into at most this many plates, then cuts. */
export const PLATE_MAX_PAGES = 3;

const PROSE_LEADING = 1.6;
const POEM_LEADING = 1.95;
const HANG_CHARS = new Set([",", ".", ";", ":", "?", "!", "…", "—", "“", "”", "‘", "’", '"', "'"]);
const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
] as const;
const ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"] as const;

export function plateRoman(n: number): string {
  return ROMAN[Math.min(Math.max(1, n), ROMAN.length) - 1] as string;
}

export function plateDateLabel(at: Date): string {
  return `${at.getDate()} ${MONTHS[at.getMonth()]} ${at.getFullYear()}`;
}

export function plateWordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed === "" ? 0 : trimmed.split(/\s+/).length;
}

/** The plate caption, e.g. "plate i of iii. written 13 december 2026. 412 words. 4:12. stitchedthoughts.com" */
export function plateCaption(
  page: number,
  pages: number,
  at: Date,
  wordCount: number,
  timerLabel: string,
): string {
  const plate = pages > 1 ? `plate ${plateRoman(page)} of ${plateRoman(pages)}` : `plate ${plateRoman(page)}`;
  const words = wordCount === 1 ? "1 word" : `${wordCount} words`;
  return `${plate}. written ${plateDateLabel(at)}. ${words}. ${timerLabel}. stitchedthoughts.com`;
}

export function plateFileName(at: Date, format: PlateFormatId, page: number, pages: number): string {
  const mm = String(at.getMonth() + 1).padStart(2, "0");
  const dd = String(at.getDate()).padStart(2, "0");
  const day = `word-garden-${at.getFullYear()}-${mm}-${dd}`;
  return pages > 1 ? `${day}-${format}-plate-${page}-of-${pages}.png` : `${day}-${format}-plate.png`;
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
};

export type PlatePage = {
  lines: PlateLine[];
  /** the words that stand on this plate, for border sampling */
  sourceText: string;
  /** the writing runs past this plate (cut at the plate limit) */
  continuesAfter: boolean;
};

export type PlatePlan = {
  format: PlateFormat;
  bodyPx: number;
  lineHeight: number;
  isPoem: boolean;
  totalWords: number;
  pages: PlatePage[];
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
  let stanzaGap = false;
  for (const raw of text.split("\n")) {
    const source = raw.replace(/\s+$/u, "");
    if (source.trim() === "") {
      if (lines.length > 0) stanzaGap = true;
      continue;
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

/** Split wrapped lines into pages, keeping a paragraph's last line off a page top alone. */
function paginate(lines: PlateLine[], capacity: number, maxPages: number): { pages: PlateLine[][]; cut: boolean } {
  const pages: PlateLine[][] = [];
  let cut = false;
  let index = 0;
  while (index < lines.length) {
    if (pages.length >= maxPages) {
      cut = true;
      break;
    }
    let take = Math.min(capacity, lines.length - index);
    const isLastPage = index + take >= lines.length;
    const roomForCutLine = !isLastPage && pages.length === maxPages - 1;
    const effective = roomForCutLine ? Math.min(take, capacity - 1) : take;
    take = effective;
    if (!isLastPage && take >= 3 && take < lines.length - index) {
      const lastTaken = lines[index + take - 1] as PlateLine;
      const next = lines[index + take] as PlateLine;
      if (next.paragraphId === lastTaken.paragraphId) {
        const afterNext = lines[index + take + 1];
        if (afterNext === undefined || afterNext.paragraphId !== next.paragraphId) {
          take -= 1;
        }
      }
    }
    if (take < 1) take = 1;
    pages.push(lines.slice(index, index + take));
    index += take;
  }
  return { pages, cut };
}

export type PlateGeom = {
  w: number;
  h: number;
  frameOuter: number;
  frameInner: number;
  textX: number;
  textW: number;
  textTop: number;
  textBottomLimit: number;
  groundY: number;
  captionBaselineY: number;
  innerW: number;
};

/** Fixed plate geometry for a format, in output pixels. */
export function plateGeom(format: PlateFormat): PlateGeom {
  const { w, h } = format;
  const frameOuter = Math.round(w * 0.03);
  const frameInner = frameOuter + Math.round(w * 0.014);
  const textW = Math.round(w * format.textWFrac);
  const captionBaselineY = Math.round(h - frameInner - h * 0.034);
  const groundY = Math.round(captionBaselineY - h * 0.045);
  return {
    w,
    h,
    frameOuter,
    frameInner,
    textX: Math.round((w - textW) / 2),
    textW,
    textTop: Math.round(frameInner + h * 0.075),
    textBottomLimit: Math.round(groundY - h * 0.095),
    groundY,
    captionBaselineY,
    innerW: w - frameInner * 2,
  };
}

/** Lines that fit one plate at a body size (stanza gaps counted roughly). */
function pageCapacity(format: PlateFormat, geom: PlateGeom, bodyPx: number, isPoem: boolean): number {
  const lh = Math.round(bodyPx * (isPoem ? POEM_LEADING : PROSE_LEADING));
  const firstBaseline = geom.textTop + Math.round(bodyPx * 0.85);
  const capacity = Math.floor((geom.textBottomLimit - bodyPx * 0.3 - firstBaseline) / lh) + 1;
  return Math.max(4, capacity);
}

export function planPlates(text: string, formatId: PlateFormatId, measure: PlateMeasure): PlatePlan {
  const format = PLATE_FORMATS[formatId];
  const geom = plateGeom(format);
  const isPoem = isPoemText(text);
  const totalWords = plateWordCount(text);
  // Poems set larger when their lines allow: the bumped size leads,
  // then the plain list; a size that wraps a poem line is passed over
  // whenever an unwrapped size exists.
  const sizes = isPoem
    ? [Math.round((format.bodySizes[0] as number) * 1.15), ...format.bodySizes]
    : format.bodySizes;
  const floorPx = formatId === "feed" ? 40 : formatId === "story" ? 36 : 34;
  type Candidate = { bodyPx: number; pages: PlatePage[]; cut: boolean; wrapped: boolean };
  const candidates: Candidate[] = [];

  for (let s = 0; s < sizes.length; s += 1) {
    const bodyPx = sizes[s] as number;
    const measureAt = (value: string) => measure(value, bodyPx, false);
    let lines: PlateLine[];
    if (isPoem) {
      lines = wrapPoem(text, geom.textW, measureAt);
    } else {
      const indentPx = Math.round(bodyPx * 1.15);
      const paragraphs = text.split(/\n[ \t]*\n/u);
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
        lines = [{ text: "", indent: false, continuation: false, hang: 0, stanzaGap: false, paragraphId: 0 }];
      }
    }
    // a stanza gap spends part of a line, so capacity drops a little
    const gapCount = lines.filter((line) => line.stanzaGap).length;
    const capacity = Math.max(4, pageCapacity(format, geom, bodyPx, isPoem) - Math.ceil(gapCount / 3));
    const { pages: rawPages, cut } = paginate(lines, capacity, PLATE_MAX_PAGES);
    const pages: PlatePage[] = rawPages.map((pageLines, pageIndex) => ({
      lines: pageLines,
      sourceText: pageLines.map((line) => line.text).join(" "),
      continuesAfter: cut && pageIndex === rawPages.length - 1,
    }));
    candidates.push({ bodyPx, pages, cut, wrapped: lines.some((line) => line.continuation) });
  }
  // Fewest plates first at a readable size: the largest setting that
  // fits in two plates wins; otherwise the largest at or above the
  // floor that fits in three; otherwise the smallest setting, which
  // prints the most words before the declared cut.
  const clean = candidates.filter((candidate) => !candidate.wrapped);
  const pool = clean.length > 0 ? clean : candidates;
  const chosen =
    pool.find((candidate) => !candidate.cut && candidate.pages.length <= 2) ??
    pool.find((candidate) => !candidate.cut && candidate.bodyPx >= floorPx) ??
    (candidates[candidates.length - 1] as Candidate);
  const fallback = chosen;
  return {
    format,
    bodyPx: fallback.bodyPx,
    lineHeight: Math.round(fallback.bodyPx * (isPoem ? POEM_LEADING : PROSE_LEADING)),
    isPoem,
    totalWords,
    pages: fallback.pages.length > 0 ? fallback.pages : [{ lines: [], sourceText: "", continuesAfter: false }],
    cut: fallback.cut,
  };
}

/** Light paper tokens for the plate, probed from the .garden-plate-paper scope. */
export function readPlatePalette(): PlatePalette {
  const probe = document.createElement("span");
  probe.className = "garden-plate-paper";
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  document.body.appendChild(probe);
  const style = getComputedStyle(probe);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  const palette: PlatePalette = {
    paper: read("--st-paper", "white"),
    ink: read("--st-ink", "black"),
    inkFaint: read("--st-ink-faint", "gray"),
    rule: read("--st-rule", "gray"),
    seal: read("--st-seal", "red"),
  };
  probe.remove();
  return palette;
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

function plateBorder(
  page: PlatePage,
  pageIndex: number,
  geom: PlateGeom,
  bodyPx: number,
  lineHeight: number,
  textTopY: number,
  textBottomY: number,
): { sides: BorderPlacement[]; foot: BorderPlacement[] } {
  const slots = borderForSentence(page.sourceText);
  const rng = mulberry32(seedFromString(`plate-border-${pageIndex}-${page.sourceText.length}`));
  const blockH = Math.max(lineHeight, textBottomY - textTopY);
  const perSide = Math.min(10, Math.max(3, Math.round(blockH / (lineHeight * 4.1))));
  // Narrow gutters (story) hold tall thin species only; wide ones take all.
  const thinSlots = slots.filter((slot) => slot.plant.width <= 0.95);
  const sidePool = thinSlots.length >= perSide * 2 ? thinSlots : slots;
  const sideSlots = sampleSlots(sidePool, perSide * 2);
  const sides: BorderPlacement[] = [];
  const leftZone = { lo: geom.frameInner + bodyPx * 0.5, hi: geom.textX - bodyPx * 0.8 };
  const rightZone = { lo: geom.textX + geom.textW + bodyPx * 0.8, hi: geom.w - geom.frameInner - bodyPx * 0.5 };
  sideSlots.forEach((slot, i) => {
    const side = Math.floor(i / 2) % 2 === 0 ? "left" : "right";
    const withinSide = Math.floor(i / 2);
    const zone = side === "left" ? leftZone : rightZone;
    const t = perSide <= 1 ? 0.5 : withinSide / Math.max(1, perSide - 1);
    const y = textTopY + blockH * (0.08 + 0.84 * t) + (rng() - 0.5) * lineHeight * 0.7;
    const depthScale = slot.depth < 0 ? 1.22 : slot.depth > 0 ? 0.88 : 1.04;
    const unitPx = lineHeight * 2.2 * depthScale * (0.88 + rng() * 0.26);
    const zoneW = Math.max(10, zone.hi - zone.lo);
    const plantW = slot.plant.width * unitPx;
    const squashX = Math.min(1, zoneW / Math.max(1, plantW));
    if (squashX < 0.42) return;
    const cx = zone.lo + zoneW * (0.3 + rng() * 0.4);
    const x = Math.min(zone.hi, Math.max(zone.lo, cx));
    sides.push({ slot, x, y, unitPx, squashX, inkScale: slot.depth < 0 ? 0.9 : 1 });
  });

  const footBandH = Math.max(80, geom.groundY - geom.textBottomLimit);
  const footUnit = Math.min(footBandH / 1.32, geom.innerW / 11);
  const footCount = Math.min(18, Math.max(6, Math.floor(geom.innerW / (footUnit * 0.95))));
  // Low wide creepers read as dirt dashes at plate scale; the foot
  // border stands on taller species when the words offer enough.
  const tallSlots = slots.filter((slot) => slot.plant.height >= 0.5);
  const footPool = tallSlots.length >= 6 ? tallSlots : slots;
  const footSlots = sampleSlots(footPool, footCount);
  const totalAdvance = footSlots.reduce((sum, slot) => sum + slot.plant.width, 0);
  const scale = totalAdvance > 0 ? Math.min(footUnit, (geom.innerW * 0.92) / totalAdvance) : footUnit;
  let cursor = geom.frameInner + (geom.innerW - totalAdvance * scale) / 2;
  const ordered = [...footSlots].sort((a, b) => a.depth - b.depth);
  const foot: BorderPlacement[] = [];
  for (const slot of ordered) {
    const slotIndex = footSlots.indexOf(slot);
    const before = footSlots.slice(0, slotIndex).reduce((sum, s2) => sum + s2.plant.width, 0);
    const centerOffset = slot.plant.width / 2 + before;
    const rawX = geom.frameInner + (geom.innerW - totalAdvance * scale) / 2 + centerOffset * scale;
    const x = Math.min(
      geom.w - geom.frameInner - scale * 0.4,
      Math.max(geom.frameInner + scale * 0.4, rawX),
    );
    void cursor;
    const centreDip = 1 - 0.16 * (1 - Math.abs(x / geom.w - 0.5) * 2);
    const edgeBonus = Math.abs(x / geom.w - 0.5) > 0.38 ? 1.22 : 1;
    foot.push({
      slot,
      x,
      y: geom.groundY + slot.depth * scale * 0.07,
      unitPx: scale * centreDip * edgeBonus * (slot.depth < 0 ? 1.18 : slot.depth > 0 ? 0.85 : 1),
      squashX: 1,
      inkScale: slot.depth < 0 ? 0.88 : slot.depth > 0 ? 0.95 : 1,
    });
    cursor += slot.plant.width * scale;
  }
  return { sides, foot };
}

function drawPaperGrain(ctx: CanvasRenderingContext2D, palette: PlatePalette, w: number, h: number): void {
  const grain = mulberry32(20261213);
  const unit = w / 2160;
  ctx.fillStyle = palette.ink;
  const specks = Math.min(1700, Math.round((w * h) / 3200));
  for (let i = 0; i < specks; i += 1) {
    ctx.save();
    ctx.globalAlpha = 0.018 + grain() * 0.04;
    ctx.beginPath();
    ctx.arc(grain() * w, grain() * h, (0.6 + grain() * 1.5) * Math.max(0.6, unit), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.strokeStyle = palette.ink;
  for (let i = 0; i < 140; i += 1) {
    ctx.save();
    ctx.globalAlpha = 0.015 + grain() * 0.03;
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
  const monoPx = Math.round(format.w * 0.0135);
  const captionLinesFor = (pageIndex: number): string[] => {
    const full = plateCaption(pageIndex + 1, plan.pages.length, at, plan.totalWords, timerLabel);
    scratch.font = `400 ${monoPx}px ${monoFamily}`;
    if (scratch.measureText(full).width <= geom.innerW * 0.94) return [full];
    const head = full.slice(0, full.lastIndexOf(". stitchedthoughts.com"));
    return [`${head}.`, "stitchedthoughts.com"];
  };

  return plan.pages.map((page, pageIndex) => {
    const canvas = document.createElement("canvas");
    canvas.width = format.w;
    canvas.height = format.h;
    const ctx = canvas.getContext("2d");
    if (ctx === null) throw new Error("canvas unavailable");

    ctx.fillStyle = palette.paper;
    ctx.fillRect(0, 0, format.w, format.h);
    drawPaperGrain(ctx, palette, format.w, format.h);

    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = Math.max(2, Math.round(format.w * 0.0011));
    ctx.strokeRect(geom.frameOuter, geom.frameOuter, format.w - geom.frameOuter * 2, format.h - geom.frameOuter * 2);
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = Math.max(1, Math.round(format.w * 0.0006));
    ctx.strokeRect(geom.frameInner, geom.frameInner, format.w - geom.frameInner * 2, format.h - geom.frameInner * 2);
    ctx.restore();

    // specimen block position: full pages start at the top band,
    // short plates centre their block in the text area
    const blockLines = page.lines.length + (page.continuesAfter ? 1 : 0);
    const blockH = Math.max(lineHeight, blockLines * lineHeight);
    const areaTop = geom.textTop;
    const areaBottom = geom.textBottomLimit;
    const firstLineTop = blockH >= areaBottom - areaTop - lineHeight
      ? areaTop
      : Math.round(areaTop + ((areaBottom - areaTop) - blockH) / 2);
    const firstBaseline = firstLineTop + Math.round(bodyPx * 0.85);
    const lastBaseline = firstBaseline + Math.max(0, page.lines.length - 1) * lineHeight;

    // poem blocks centre on their longest line
    let textX = geom.textX;
    if (plan.isPoem && page.lines.length > 0) {
      ctx.font = `400 ${bodyPx}px ${serifFamily}`;
      const longest = Math.max(...page.lines.map((line) => ctx.measureText(line.text).width));
      textX = Math.round(format.w / 2 - Math.min(longest, geom.textW) / 2);
    }

    const border = plateBorder(page, pageIndex, geom, bodyPx, lineHeight, firstLineTop, lastBaseline);
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = palette.rule;
    ctx.lineWidth = Math.max(1, Math.round(format.w * 0.0006));
    ctx.beginPath();
    ctx.moveTo(geom.frameInner + bodyPx * 0.4, geom.groundY);
    ctx.lineTo(format.w - geom.frameInner - bodyPx * 0.4, geom.groundY);
    ctx.stroke();
    ctx.restore();
    for (const place of border.foot) {
      drawBorderPlant(ctx, palette, place.slot.plant, {
        x: place.x, y: place.y, unitPx: place.unitPx, growth: 1, open: 1,
        squashX: place.squashX, inkScale: place.inkScale,
      });
    }
    for (const place of border.sides) {
      drawBorderPlant(ctx, palette, place.slot.plant, {
        x: place.x, y: place.y, unitPx: place.unitPx, growth: 1, open: 1,
        squashX: place.squashX, inkScale: place.inkScale,
      });
    }

    ctx.fillStyle = palette.ink;
    ctx.font = `400 ${bodyPx}px ${serifFamily}`;
    ctx.textAlign = "left";
    let baseline = firstBaseline;
    page.lines.forEach((line, lineIndex) => {
      if (line.stanzaGap) baseline += Math.round(lineHeight * 0.55);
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
      ctx.fillText("continued.", format.w / 2, baseline);
      ctx.restore();
      ctx.textAlign = "left";
    }

    const captionLines = captionLinesFor(pageIndex);
    ctx.fillStyle = palette.inkFaint;
    ctx.font = `400 ${monoPx}px ${monoFamily}`;
    ctx.textAlign = "center";
    captionLines.forEach((caption, i) => {
      const y = geom.captionBaselineY - (captionLines.length - 1 - i) * Math.round(monoPx * 1.5);
      ctx.fillText(caption, format.w / 2, y);
    });
    ctx.textAlign = "left";
    return canvas;
  });
}

export async function renderPlateBlobs(input: PlateInput): Promise<Blob[]> {
  if (typeof document.fonts !== "undefined") {
    await document.fonts.ready;
  }
  const canvases = renderPlateCanvases(input);
  return Promise.all(canvases.map((canvas) => canvasToPng(canvas)));
}
