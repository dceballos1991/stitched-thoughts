import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./palette", () => ({
  readGardenPalette: () => ({ ink: "dark-ink", seal: "dark-seal", paper: "dark-paper", rule: "dark-rule" }),
  readInkFaint: () => "dark-faint",
  readPlatePalette: () => ({
    ink: "light-ink",
    inkFaint: "light-faint",
    seal: "light-seal",
    paper: "light-paper",
    rule: "light-rule",
  }),
  readGardenFonts: () => ({ serifFamily: "serif", monoFamily: "monospace" }),
}));

import {
  PLATE_FORMATS,
  PLATE_MAX_PAGES,
  paletteForFormat,
  planPlates,
  plateCaption,
  plateFileName,
  plateGeom,
  renderPlateCanvases,
  smartQuotes,
  type PlateFormatId,
  type PlateMeasure,
} from "./postcard";

const AT = new Date(2026, 11, 13, 9, 30);
const measure: PlateMeasure = (text, px) => text.length * px * 0.5;
const FORMATS: PlateFormatId[] = ["feed", "story", "print"];

function words(n: number, prefix = "word"): string {
  return Array.from({ length: n }, (_unused, i) => `${prefix}${i % 37}`).join(" ");
}

function poemText(stanzas: number, linesPer: number): string {
  const stanzasText: string[] = [];
  for (let s = 0; s < stanzas; s += 1) {
    const lines: string[] = [];
    for (let i = 0; i < linesPer; i += 1) lines.push(`quiet line ${s} number ${i} stays`);
    stanzasText.push(lines.join("\n"));
  }
  return stanzasText.join("\n\n");
}

describe("botanical plate colophon and file names", () => {
  it("writes the centred colophon: date, words, time spent, site", () => {
    expect(plateCaption(1, 1, AT, 412, "4:12")).toBe(
      "13 december 2026 · 412 words · 4:12 spent · stitchedthoughts.com",
    );
    expect(plateCaption(2, 3, AT, 1, "0:07")).toBe(
      "13 december 2026 · 1 word · 0:07 spent · stitchedthoughts.com · 2 of 3",
    );
  });

  it("names single and paginated plates by day and shape", () => {
    expect(plateFileName(AT, "feed", 1, 1)).toBe("word-garden-2026-12-13-feed-plate.png");
    expect(plateFileName(AT, "story", 2, 3)).toBe("word-garden-2026-12-13-story-plate-2-of-3.png");
  });

  it("gives every format its output size, measure, and size ladder", () => {
    expect(PLATE_FORMATS.feed).toMatchObject({ w: 2160, h: 2700, textWFrac: 0.63 });
    expect(PLATE_FORMATS.feed.bodySizes).toEqual([58, 54, 52, 48, 46, 44, 42]);
    expect(PLATE_FORMATS.story).toMatchObject({ w: 2160, h: 3840, textWFrac: 0.74 });
    expect(PLATE_FORMATS.story.bodySizes).toEqual([64, 60, 56, 52, 50, 48]);
    expect(PLATE_FORMATS.print).toMatchObject({ w: 1748, h: 2480, textWFrac: 0.64 });
    expect(PLATE_FORMATS.print.bodySizes).toEqual([46, 43, 40, 38]);
    expect(PLATE_FORMATS.feed.w / PLATE_FORMATS.feed.h).toBeCloseTo(4 / 5);
    expect(PLATE_FORMATS.story.w / PLATE_FORMATS.story.h).toBeCloseTo(9 / 16);
  });

  it("geometry runs from the canvas edge with the meadow band at the foot", () => {
    for (const id of FORMATS) {
      const geom = plateGeom(PLATE_FORMATS[id]);
      expect(geom.captionBaselineY).toBe(Math.round(geom.h - geom.h * 0.042));
      expect(geom.groundY).toBe(Math.round(geom.captionBaselineY - geom.h * 0.048));
      expect(geom.meadowTop).toBe(geom.groundY - geom.meadowH);
      expect(geom.textBottomLimit).toBe(Math.round(geom.meadowTop - geom.h * 0.03));
      expect(geom).not.toHaveProperty("frameOuter");
      expect(geom).not.toHaveProperty("frameInner");
    }
    expect(plateGeom(PLATE_FORMATS.feed).textTop).toBe(Math.round(2700 * 0.085));
    expect(plateGeom(PLATE_FORMATS.story).textTop).toBe(Math.round(3840 * 0.075));
    expect(plateGeom(PLATE_FORMATS.feed).meadowH).toBe(Math.round(2700 * 0.13));
    expect(plateGeom(PLATE_FORMATS.story).meadowH).toBe(Math.round(3840 * 0.115));
    expect(plateGeom(PLATE_FORMATS.print).meadowH).toBe(Math.round(2480 * 0.12));
  });
});

describe("smart quotes", () => {
  it("curls apostrophes between letters and at word ends", () => {
    expect(smartQuotes("yesterday's page")).toBe("yesterday’s page");
    expect(smartQuotes("the dogs' toys")).toBe("the dogs’ toys");
  });

  it("opens a word-initial apostrophe and a quoted word", () => {
    expect(smartQuotes("'tis true")).toBe("‘tis true");
    expect(smartQuotes("a 'quoted word' sat")).toBe("a ‘quoted word’ sat");
  });

  it("alternates double quotes by position", () => {
    expect(smartQuotes(`"it writes on mine too," he said.`)).toBe("“it writes on mine too,” he said.");
    expect(smartQuotes(`he nodded. "yes."`)).toBe("he nodded. “yes.”");
  });

  it("handles a nested quote inside double quotes", () => {
    expect(smartQuotes(`"she said 'the ferry's late,' and smiled."`)).toBe(
      "“she said ‘the ferry’s late,’ and smiled.”",
    );
  });

  it("leaves curly quotes and stored text untouched", () => {
    expect(smartQuotes("mother’s letter")).toBe("mother’s letter");
  });

  it("typesets curly quotes in the plan, never straight ones", () => {
    const plan = planPlates(`yesterday's page. "it writes on mine too," he said.`, "feed", measure);
    const text = plan.pages.flatMap((page) => page.lines.map((line) => line.text)).join(" ");
    expect(text).toContain("yesterday’s");
    expect(text).toContain("“it writes on mine too,”");
    expect(text).not.toContain("'");
    expect(text).not.toContain('"');
  });
});

describe("palette for format", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const stubScheme = (matches: boolean) => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches,
        media: "(prefers-color-scheme: dark)",
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(() => false),
      })),
    );
  };

  it("follows the screen theme for post and story in a dark scheme", () => {
    stubScheme(true);
    expect(paletteForFormat("feed")).toEqual({
      palette: { ink: "dark-ink", seal: "dark-seal", paper: "dark-paper", rule: "dark-rule", inkFaint: "dark-faint" },
      dark: true,
    });
    expect(paletteForFormat("story").dark).toBe(true);
    expect(paletteForFormat("story").palette.paper).toBe("dark-paper");
  });

  it("is always light for print, and light for post in a light scheme", () => {
    stubScheme(true);
    expect(paletteForFormat("print").dark).toBe(false);
    expect(paletteForFormat("print").palette.paper).toBe("light-paper");
    stubScheme(false);
    expect(paletteForFormat("feed").dark).toBe(false);
    expect(paletteForFormat("feed").palette.paper).toBe("light-paper");
  });
});

describe("botanical plate planner", () => {
  it("keeps poem breaks and hangs a leading quote", () => {
    const poem = ["“the ferry light stayed on", "long after the gulls came in,", "", "and the harbour kept its one lamp lit."].join("\n");
    const plan = planPlates(poem, "feed", measure);
    expect(plan.isPoem).toBe(true);
    expect(plan.pages).toHaveLength(1);
    const lines = (plan.pages[0] as NonNullable<(typeof plan.pages)[number]>).lines;
    expect(lines.map((line) => line.text)).toContain("“the ferry light stayed on");
    expect(lines[0]?.hang).toBeGreaterThan(0);
    expect(lines.some((line) => line.stanzaGap)).toBe(true);
  });

  it("indents later prose paragraphs and keeps every word", () => {
    const text = `${words(120, "alpha")}\n\n${words(120, "beta")}`;
    const plan = planPlates(text, "feed", measure);
    expect(plan.isPoem).toBe(false);
    expect(plan.cut).toBe(false);
    const all = plan.pages.flatMap((page) => page.lines);
    expect(all.some((line) => line.indent)).toBe(true);
    const kept = all.map((line) => line.text).join(" ").split(/\s+/).filter(Boolean).length;
    expect(kept).toBe(240);
  });

  it("chooses the largest size that gives the fewest pages", () => {
    // Expectations under the fake 0.5em measure, per format.
    expect(planPlates(words(400), "feed", measure)).toMatchObject({ bodyPx: 46, cut: false });
    expect(planPlates(words(400), "feed", measure).pages).toHaveLength(2);
    expect(planPlates(words(1500), "feed", measure).bodyPx).toBe(42);
    expect(planPlates(words(1500), "story", measure).bodyPx).toBe(50);
    expect(planPlates(words(1500), "print", measure).bodyPx).toBe(38);
  });

  it("never drops a word at session length", () => {
    for (const id of FORMATS) {
      const plan = planPlates(words(1500), id, measure);
      expect(plan.cut).toBe(false);
      expect(plan.totalWords).toBe(1500);
      const kept = plan.pages.flatMap((page) => page.lines).map((line) => line.text).join(" ").split(/\s+/).filter(Boolean).length;
      expect(kept).toBe(1500);
    }
  });

  it("cuts only beyond ten pages at the floor size, and declares it", () => {
    const plan = planPlates(words(5000), "feed", measure);
    expect(plan.cut).toBe(true);
    expect(plan.pages).toHaveLength(PLATE_MAX_PAGES);
    expect(plan.bodyPx).toBe(42);
    expect(plan.totalWords).toBe(5000);
    expect(plan.pages[plan.pages.length - 1]?.continuesAfter).toBe(true);
    expect(plan.pages.slice(0, -1).every((page) => !page.continuesAfter)).toBe(true);
  });

  it("balances pages with no near-empty last page and no lone split lines", () => {
    const samples = [
      { name: "short page", text: words(400) },
      { name: "long session", text: words(1500) },
      { name: "long poem", text: poemText(4, 18) },
    ];
    for (const sample of samples) {
      for (const id of FORMATS) {
        const plan = planPlates(sample.text, id, measure);
        const counts = plan.pages.map((page) => page.lines.length);
        const fullest = Math.max(...counts);
        const last = counts[counts.length - 1] as number;
        expect(last / fullest, `${sample.name} on ${id}`).toBeGreaterThanOrEqual(0.45);
        // No break leaves a single line of a paragraph or stanza alone
        // at the foot of a page or the head of the next.
        for (let p = 0; p < plan.pages.length - 1; p += 1) {
          const lines = (plan.pages[p] as NonNullable<(typeof plan.pages)[number]>).lines;
          const next = (plan.pages[p + 1] as NonNullable<(typeof plan.pages)[number]>).lines;
          const before = lines[lines.length - 1];
          const after = next[0];
          if (before === undefined || after === undefined || before.stanzaId !== after.stanzaId) continue;
          let back = 0;
          for (let i = lines.length - 1; i >= 0 && lines[i]?.stanzaId === before.stanzaId; i -= 1) back += 1;
          let fwd = 0;
          for (let i = 0; i < next.length && next[i]?.stanzaId === after.stanzaId; i += 1) fwd += 1;
          expect(back, `${sample.name} on ${id} page ${p + 1} foot`).toBeGreaterThanOrEqual(2);
          expect(fwd, `${sample.name} on ${id} page ${p + 2} head`).toBeGreaterThanOrEqual(2);
        }
        // Multi-page blocks start at textTop, so every page's last
        // baseline plus descender stays above the bottom limit.
        if (plan.pages.length > 1) {
          const geom = plateGeom(PLATE_FORMATS[id]);
          const firstBaseline = geom.textTop + Math.round(plan.bodyPx * 0.85);
          for (const page of plan.pages) {
            const gaps = page.lines.filter((line) => line.stanzaGap).length;
            const lastBaseline =
              firstBaseline +
              Math.max(0, page.lines.length - 1) * plan.lineHeight +
              gaps * Math.round(plan.lineHeight * 0.55);
            expect(lastBaseline + plan.bodyPx * 0.3).toBeLessThanOrEqual(geom.textBottomLimit + 1);
          }
        }
      }
    }
  });

  it("lands a break on a paragraph end when one is within reach", () => {
    const text = Array.from({ length: 8 }, (_unused, i) => words(50, `part${i}`)).join("\n\n");
    for (const id of ["feed", "print"] as PlateFormatId[]) {
      const plan = planPlates(text, id, measure);
      expect(plan.pages.length).toBeGreaterThan(1);
      let paraEnds = 0;
      for (let p = 0; p < plan.pages.length - 1; p += 1) {
        const before = plan.pages[p]?.lines.at(-1);
        const after = plan.pages[p + 1]?.lines[0];
        if (before !== undefined && after !== undefined && before.paragraphId !== after.paragraphId) paraEnds += 1;
      }
      expect(paraEnds).toBeGreaterThanOrEqual(1);
    }
  });
});

describe("botanical plate canvas", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function fakeCtx(drawn: string[]): CanvasRenderingContext2D {
    const noop = () => {};
    const fake = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "measureText") {
            return (text: string) => ({ width: text.length * 12 });
          }
          if (prop === "fillText") {
            return (text: string) => {
              drawn.push(text);
            };
          }
          return noop;
        },
        set: () => true,
      },
    );
    return fake as unknown as CanvasRenderingContext2D;
  }

  it("paints at format size with the specimen text and the colophon", () => {
    const drawn: string[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(fakeCtx(drawn));

    const canvases = renderPlateCanvases({
      text: "the quietest garden grows from ordinary afternoons, written slowly.",
      format: "feed",
      palette: { ink: "ink", inkFaint: "faint", seal: "seal", paper: "paper", rule: "rule" },
      serifFamily: "serif",
      monoFamily: "monospace",
      at: AT,
      timerLabel: "0:42",
    });

    expect(canvases).toHaveLength(1);
    expect(canvases[0]?.width).toBe(2160);
    expect(canvases[0]?.height).toBe(2700);
    expect(drawn).toContain("the quietest garden grows from ordinary afternoons, written slowly.");
    expect(drawn).toContain("13 december 2026 · 9 words · 0:42 spent · stitchedthoughts.com");
  });

  it("paints story at the 2x story size", () => {
    const drawn: string[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(fakeCtx(drawn));
    const canvases = renderPlateCanvases({
      text: "the quietest garden grows from ordinary afternoons, written slowly.",
      format: "story",
      palette: { ink: "ink", inkFaint: "faint", seal: "seal", paper: "paper", rule: "rule" },
      serifFamily: "serif",
      monoFamily: "monospace",
      at: AT,
      timerLabel: "0:42",
    });
    expect(canvases[0]?.width).toBe(2160);
    expect(canvases[0]?.height).toBe(3840);
  });
});
