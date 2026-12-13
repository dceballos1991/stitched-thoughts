// Colour rule (garden-gl): the garden is monochrome ink on paper.
// Every colour any drawing path touches must come from the
// ink / paper / rule palette (plus the plate's ink-faint). Accent
// parts read by value — darker ink — never by hue, so no seal or
// thread colour may appear here. Two nets: a sentinel-palette render
// over every drawing path, and a source scan so a new colour
// assignment cannot slip in untested.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  drawBorderPlant,
  drawPlant,
  drawVinePlan,
  type GardenGeom,
  type GardenPalette,
} from "./draw";
import { growBorderPlant, type BorderSpecies } from "./grow/p8-border";
import { drawWeavePlan, type WeaveLayout, type WeaveLine, type WeaveWord } from "./grow/weave";
import { renderPlateCanvases } from "./postcard";
import type { Plant } from "./plants";

const SENTINEL: GardenPalette = {
  ink: "sentinel-ink",
  paper: "sentinel-paper",
  rule: "sentinel-rule",
};
const ALLOWED = new Set(["sentinel-ink", "sentinel-paper", "sentinel-rule", "sentinel-faint"]);

/** A canvas ctx that records every fill/stroke colour assignment. */
function recordingCtx(styles: string[]): CanvasRenderingContext2D {
  const store: Record<string, unknown> = {};
  const noop = () => {};
  const fake = new Proxy(store, {
    get(target, prop) {
      if (prop === "measureText") {
        return (text: string) => ({ width: text.length * 12 });
      }
      if (prop in target) return target[prop as string];
      return noop;
    },
    set(target, prop, value) {
      target[prop as string] = value;
      if (prop === "fillStyle" || prop === "strokeStyle") {
        styles.push(String(value));
      }
      return true;
    },
  });
  return fake as unknown as CanvasRenderingContext2D;
}

function expectInkOnly(styles: string[]): void {
  expect(styles.length).toBeGreaterThan(0);
  for (const style of styles) {
    expect(ALLOWED.has(style), `non-palette colour drawn: ${style}`).toBe(true);
  }
}

const GEOM: GardenGeom = {
  w: 390,
  h: 800,
  textLeft: 48,
  textRight: 342,
  textTop: 120,
  lh: 29.6,
  unit: 1,
  tall: true,
};

function makePlant(overrides: Partial<Plant>): Plant {
  return {
    id: "p1",
    kind: "grass",
    side: "left",
    line: 2,
    frac: 0.5,
    fracX: 0.3,
    tier: 1,
    seed: 42,
    accent: false,
    bornAt: 1000,
    openedAt: null,
    word: "meadow",
    ...overrides,
  };
}

describe("garden monochrome ink (colour rule)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("border plants draw only palette colours, every species, accent included", () => {
    const styles: string[] = [];
    const ctx = recordingCtx(styles);
    const species: BorderSpecies[] = [
      "bush", "reed", "grass", "creeper", "tree", "vine", "flower",
      "herb", "umbel", "seedhead", "fern", "clover", "oats", "clock",
    ];
    // punctuation words carry the accent roll in growBorderPlant
    const words = ["meadow", "hello?", "word…", "the end.", "fern", "strawberry"];
    for (const sp of species) {
      for (const word of words) {
        const grown = growBorderPlant(word, { forceSpecies: sp });
        for (const growth of [1, 0.35]) {
          for (const open of [1, 0.15]) {
            drawBorderPlant(ctx, SENTINEL, grown, {
              x: 100, y: 300, unitPx: 60, growth, open, squashX: 0.8, inkScale: 0.9,
            });
          }
        }
        // accent plants are the historical red-dot source: draw settled
        drawBorderPlant(ctx, SENTINEL, grown, {
          x: 100, y: 300, unitPx: 42, growth: 1, open: 1, inkScale: 1,
        });
      }
    }
    expectInkOnly(styles);
  });

  it("live plants (grown kinds, legacy stone/pebbles, accent buds) draw only ink", () => {
    const styles: string[] = [];
    const ctx = recordingCtx(styles);
    const plants: Plant[] = [
      makePlant({ kind: "grass", accent: true }),
      makePlant({ kind: "bud", accent: true, word: "hello?" }),
      makePlant({ kind: "bud", accent: false, word: "quietly" }),
      makePlant({ kind: "flower", accent: true, word: "thunderstorm" }),
      makePlant({ kind: "seedhead", accent: true, side: "ground" }),
      makePlant({ kind: "sprout", word: "fern" }),
      makePlant({ kind: "stone", accent: true, side: "bottom" }),
      makePlant({ kind: "pebbles", side: "bottom" }),
    ];
    for (const plant of plants) {
      // growing (vector path) and settled (bitmap falls back to vector in tests)
      drawPlant(ctx, SENTINEL, plant, GEOM, 1400, false);
      drawPlant(ctx, SENTINEL, plant, GEOM, Number.MAX_SAFE_INTEGER, false);
      drawPlant(ctx, SENTINEL, plant, GEOM, Number.MAX_SAFE_INTEGER, true);
    }
    expectInkOnly(styles);
  });

  it("vines and weave layers draw only ink", () => {
    const styles: string[] = [];
    const ctx = recordingCtx(styles);
    const LH = 29.6;
    const lines: WeaveLine[] = [];
    let index = 0;
    for (let l = 0; l < 60; l += 1) {
      const words: WeaveWord[] = [];
      let x = 100;
      for (let w = 0; w < 8; w += 1) {
        words.push({ word: `word${index}`, index, x0: x, x1: x + 44 });
        index += 1;
        x += 50;
      }
      lines.push({ index: l, top: l * LH, words, blank: false, paragraphLast: l % 7 === 6 });
    }
    const layout: WeaveLayout = {
      lines,
      textLeft: 100,
      textRight: 580,
      lh: LH,
      unit: 1,
      sheetLeft: 0,
      sheetRight: 640,
    };
    drawVinePlan(ctx, SENTINEL, layout, 480, Number.MAX_SAFE_INTEGER, { instant: true });
    drawWeavePlan(ctx, SENTINEL, layout, null, { instant: true });
    expectInkOnly(styles);
  });

  it("the saved-image plate draws only palette colours", () => {
    const styles: string[] = [];
    const ctx = recordingCtx(styles);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
    renderPlateCanvases({
      text: "the garden keeps what the hand forgets, row after row. softly, the kettle began to sing in the blue kitchen. winter stores its seeds in dark pockets of the earth.",
      format: "feed",
      palette: { ...SENTINEL, inkFaint: "sentinel-faint" },
      serifFamily: "serif",
      monoFamily: "monospace",
      at: new Date("2026-12-13T10:00:00Z"),
      timerLabel: "0:42",
    });
    expectInkOnly(styles);
  });

  it("no drawing source assigns a non-palette colour", () => {
    const root = join(process.cwd(), "src/features/garden");
    const files = [
      "draw.ts",
      "plants.ts",
      "palette.ts",
      "postcard.ts",
      "grow/weave.ts",
      "grow/vines.ts",
      "grow/p8-border.ts",
      "gl/renderer.ts",
      "gl/geometry.ts",
    ];
    for (const rel of files) {
      const src = readFileSync(join(root, rel), "utf8");
      // the seal (and friends) never reach the garden canvas
      expect(src, `${rel} references the seal`).not.toMatch(
        /palette\.seal|--st-seal|bg-seal|text-seal|border-seal|fill-seal/,
      );
      // no literal colour functions or hex colours in drawing code
      expect(src, `${rel} contains a literal colour`).not.toMatch(
        /rgba?\(|hsla?\(|oklch\(|#[0-9a-fA-F]{6}\b/,
      );
      // every canvas style assignment reads from the palette (the GL
      // renderer's parseCssColor takes its css argument from palette.ink)
      for (const m of src.matchAll(/(?:fillStyle|strokeStyle)\s*=\s*([^;\n]+)/g)) {
        const rhs = (m[1] as string).trim();
        expect(
          /^palette\.(ink|paper|rule|inkFaint)$/.test(rhs) || rhs === "css",
          `${rel} assigns non-palette colour: ${rhs}`,
        ).toBe(true);
      }
    }
    // the GL fragment shader has exactly one colour source: uInk,
    // fed from palette.ink by the renderer
    const renderer = readFileSync(join(root, "gl/renderer.ts"), "utf8");
    expect(renderer).toContain("outColor = vec4(uInk, a);");
    expect(renderer).not.toMatch(/vec3\(\s*[0-9]/);
    expect(renderer).not.toMatch(/vec4\(\s*[0-9.]/);
  });
});
