// The garden as a postcard: paper, the writing set in serif, the ink
// garden re-drawn in the margins with every bud in bloom, and a quiet
// footer line. Colours and fonts are read from the live page tokens so
// the print matches the sheet around it.
import { drawPlant, drawVinePlan, plantBase, type GardenGeom, type GardenPalette } from "./draw";
import { drawWeavePlan, type WeaveLine, type WeaveWord } from "./grow/weave";
import { mulberry32, type Plant } from "./plants";

export const GARDEN_PNG_WIDTH = 1600;
const TEXT_X = 304;
const TEXT_WIDTH = 992;
const FRAME_OUTER = 34;
const FRAME_INNER = 46;
const HEADER_BASELINE = 128;
const FOOTER_GAP = 96;

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function probeFamily(className: string): string {
  const probe = document.createElement("span");
  probe.className = className;
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  document.body.appendChild(probe);
  const family = getComputedStyle(probe).fontFamily.trim();
  probe.remove();
  return family;
}

/** Token colours for canvas painting, read at export time. */
export function readGardenPalette(): GardenPalette {
  return {
    ink: cssVar("--st-ink") || "black",
    seal: cssVar("--st-seal") || "red",
    paper: cssVar("--st-paper") || "white",
    rule: cssVar("--st-rule") || "gray",
  };
}

function wrapParagraph(
  paragraph: string,
  maxWidth: number,
  measure: (text: string) => number,
): string[] {
  if (paragraph === "") {
    return [""];
  }
  const lines: string[] = [];
  let current = "";
  for (const word of paragraph.split(" ")) {
    const candidate = current === "" ? word : `${current} ${word}`;
    if (current !== "" && measure(candidate) > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  lines.push(current);
  return lines;
}

function dateLabel(at: Date): string {
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"] as const;
  return `${at.getDate()} ${months[at.getMonth()]}`;
}

/** The postcard footer: place, day, word count, and the session timer. */
export function gardenFooterLine(at: Date, wordCount: number, timerLabel: string): string {
  const words = wordCount === 1 ? "1 word" : `${wordCount} words`;
  return `stitched thoughts · word garden · ${dateLabel(at)}. · ${words} · ${timerLabel}`;
}

export function gardenPngFileName(at: Date): string {
  const mm = String(at.getMonth() + 1).padStart(2, "0");
  const dd = String(at.getDate()).padStart(2, "0");
  return `word-garden-${at.getFullYear()}-${mm}-${dd}.png`;
}

export type GardenPngInput = {
  text: string;
  plants: Plant[];
  palette: GardenPalette;
  serifFamily: string;
  monoFamily: string;
  at: Date;
  wordCount: number;
  /** session timer as m:ss, from garden-timer formatGardenTimer */
  timerLabel: string;
  /** weave layers print too, unless turned off (default on) */
  weave?: boolean;
  /** tendril climbers print too, unless turned off (default on) */
  tendrils?: boolean;
  /** long climbing vines print too, unless turned off (default on) */
  vines?: boolean;
};

/** Render the postcard canvas. Buds print in bloom: the press of the garden. */
export function renderGardenCanvas(input: GardenPngInput): HTMLCanvasElement {
  const { text, plants, palette, serifFamily, monoFamily, at, wordCount, timerLabel } = input;
  const width = GARDEN_PNG_WIDTH;

  // Measure with a scratch context so font size can step down for long pages.
  const scratch = document.createElement("canvas").getContext("2d");
  if (scratch === null) {
    throw new Error("canvas unavailable");
  }
  const sizes = [46, 42, 38, 34, 31];
  let bodyPx = sizes[sizes.length - 1];
  let lineHeight = 0;
  let lines: string[] = [];
  let height = 0;
  for (const size of sizes) {
    scratch.font = `400 ${size}px ${serifFamily}`;
    const lh = Math.round(size * 1.72);
    const wrapped: string[] = [];
    for (const paragraph of text.split("\n")) {
      wrapped.push(...wrapParagraph(paragraph, TEXT_WIDTH, (t) => scratch.measureText(t).width));
    }
    const total = Math.round(HEADER_BASELINE + 64) + wrapped.length * lh + FOOTER_GAP + 120;
    bodyPx = size;
    lineHeight = lh;
    lines = wrapped;
    height = total;
    if (total <= 2700) {
      break;
    }
  }
  height = Math.min(height, 3200);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    throw new Error("canvas unavailable");
  }

  // paper and grain
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, width, height);
  const grain = mulberry32(20261212);
  ctx.fillStyle = palette.ink;
  for (let i = 0; i < 1100; i += 1) {
    ctx.save();
    ctx.globalAlpha = 0.025 + grain() * 0.045;
    ctx.beginPath();
    ctx.arc(grain() * width, grain() * height, 0.6 + grain() * 1.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.strokeStyle = palette.ink;
  for (let i = 0; i < 130; i += 1) {
    ctx.save();
    ctx.globalAlpha = 0.02 + grain() * 0.035;
    ctx.lineWidth = 1;
    const x = grain() * width;
    const y = grain() * height;
    const a = grain() * Math.PI;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * (6 + grain() * 14), y + Math.sin(a) * (6 + grain() * 14));
    ctx.stroke();
    ctx.restore();
  }

  // double frame
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 2;
  ctx.strokeRect(FRAME_OUTER, FRAME_OUTER, width - FRAME_OUTER * 2, height - FRAME_OUTER * 2);
  ctx.lineWidth = 1;
  ctx.strokeRect(FRAME_INNER, FRAME_INNER, width - FRAME_INNER * 2, height - FRAME_INNER * 2);

  // header: the page name left, the day right, both quiet mono
  ctx.fillStyle = palette.ink;
  ctx.font = `400 27px ${monoFamily}`;
  ctx.textAlign = "left";
  ctx.fillText("word garden.", FRAME_INNER + 34, HEADER_BASELINE);
  ctx.textAlign = "right";
  ctx.fillText(`${dateLabel(at)}.`, width - FRAME_INNER - 34, HEADER_BASELINE);
  ctx.textAlign = "left";

  // the writing
  const firstBaseline = HEADER_BASELINE + 78;
  ctx.font = `400 ${bodyPx}px ${serifFamily}`;

  const geom: GardenGeom = {
    w: width,
    h: height,
    textLeft: TEXT_X,
    textRight: TEXT_X + TEXT_WIDTH,
    textTop: firstBaseline - lineHeight * 0.72,
    textBottom: firstBaseline + Math.max(0, lines.length - 1) * lineHeight + lineHeight * 0.3,
    lh: lineHeight,
    unit: width / 1152,
    topPad: HEADER_BASELINE + 30,
  };

  // weave layers under the writing (watermark, leading tendrils and
  // gap sprouts planned from the same wrapped lines), so glyphs
  // always paint over any ink that strays onto them
  if (input.weave !== false) {
    let wordIndex = 0;
    const weaveLines: WeaveLine[] = lines.map((lineText, i) => {
      const words: WeaveWord[] = [];
      const re = /\S+/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(lineText)) !== null) {
        const before = scratch.measureText(lineText.slice(0, match.index)).width;
        const w = scratch.measureText(match[0]).width;
        words.push({ word: match[0], index: wordIndex, x0: TEXT_X + before, x1: TEXT_X + before + w });
        wordIndex += 1;
      }
      return {
        index: i,
        top: firstBaseline - lineHeight * 0.72 + i * lineHeight,
        words,
        blank: words.length === 0,
        paragraphLast: false,
      };
    });
    weaveLines.forEach((line, i) => {
      const next = weaveLines[i + 1];
      line.paragraphLast = next === undefined || next.blank;
    });
    const weaveLayout = {
      lines: weaveLines,
      textLeft: TEXT_X,
      textRight: TEXT_X + TEXT_WIDTH,
      lh: lineHeight,
      unit: width / 1152,
      sheetLeft: 0,
      sheetRight: width,
      marginBases: plants.flatMap((plant) => {
        if (plant.side !== "left" && plant.side !== "right") return [];
        if (plant.kind === "stone" || plant.kind === "pebbles") return [];
        const base = plantBase(plant, geom);
        return [{ x: base.x, y: base.y, side: plant.side }];
      }),
    };
    drawWeavePlan(ctx, palette, weaveLayout, null, {
      instant: true,
      tendrils: input.tendrils !== false,
    });
    if (input.vines !== false) {
      drawVinePlan(ctx, palette, weaveLayout, wordCount, Number.MAX_SAFE_INTEGER, {
        instant: true,
      });
    }
  }

  lines.forEach((line, index) => {
    if (line !== "") {
      ctx.fillText(line, TEXT_X, firstBaseline + index * lineHeight);
    }
  });

  // the garden, in bloom; foot plants keep to the corners so the
  // footer line stays clear to read
  for (const plant of plants) {
    if (
      (plant.side === "bottom" || plant.side === "ground") &&
      plant.fracX > 0.16 &&
      plant.fracX < 0.84
    ) {
      continue;
    }
    drawPlant(ctx, palette, plant, geom, Number.MAX_SAFE_INTEGER, true);
  }

  // footer: place, day, word count, session timer
  const footerY = height - 74;
  ctx.font = `400 25px ${monoFamily}`;
  ctx.save();
  ctx.globalAlpha = 0.72;
  ctx.textAlign = "center";
  ctx.fillText(gardenFooterLine(at, wordCount, timerLabel), width / 2, footerY);
  ctx.restore();
  ctx.textAlign = "left";

  return canvas;
}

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

/** The downloadable postcard PNG for a garden. */
export async function renderGardenPngBlob(input: GardenPngInput): Promise<Blob> {
  if (typeof document.fonts !== "undefined") {
    await document.fonts.ready;
  }
  return canvasToPng(renderGardenCanvas(input));
}

/** Loaded serif and mono families from the page's own utilities. */
export function readGardenFonts(): { serifFamily: string; monoFamily: string } {
  return {
    serifFamily: probeFamily("font-serif") || "serif",
    monoFamily: probeFamily("font-mono") || "monospace",
  };
}
