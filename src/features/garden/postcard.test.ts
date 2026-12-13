import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PLATE_FORMATS,
  planPlates,
  plateCaption,
  plateFileName,
  renderPlateCanvases,
  type PlateMeasure,
} from "./postcard";

const AT = new Date(2026, 11, 13, 9, 30);
const measure: PlateMeasure = (text, px) => text.length * px * 0.5;

function words(n: number, prefix = "word"): string {
  return Array.from({ length: n }, (_unused, i) => `${prefix}${i % 37}`).join(" ");
}

describe("botanical plate caption and file names", () => {
  it("writes the quiet plate caption with date, words, time, and site", () => {
    expect(plateCaption(1, 1, AT, 412, "4:12")).toBe(
      "plate i. written 13 december 2026. 412 words. 4:12. stitchedthoughts.com",
    );
    expect(plateCaption(2, 3, AT, 1, "0:07")).toContain("plate ii of iii. written 13 december 2026. 1 word.");
  });

  it("names single and paginated plates by day and shape", () => {
    expect(plateFileName(AT, "feed", 1, 1)).toBe("word-garden-2026-12-13-feed-plate.png");
    expect(plateFileName(AT, "story", 2, 3)).toBe("word-garden-2026-12-13-story-plate-2-of-3.png");
  });

  it("gives every format at least a 2x logical card", () => {
    expect(PLATE_FORMATS.feed.w / PLATE_FORMATS.feed.h).toBeCloseTo(4 / 5);
    expect(PLATE_FORMATS.story.w / PLATE_FORMATS.story.h).toBeCloseTo(9 / 16);
    expect(PLATE_FORMATS.print.w).toBeGreaterThanOrEqual(1600);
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

  it("indents later prose paragraphs and keeps every word inside the plate limit", () => {
    const text = `${words(120, "alpha")}\n\n${words(120, "beta")}`;
    const plan = planPlates(text, "feed", measure);
    expect(plan.isPoem).toBe(false);
    expect(plan.cut).toBe(false);
    const all = plan.pages.flatMap((page) => page.lines);
    expect(all.some((line) => line.indent)).toBe(true);
    const kept = all.map((line) => line.text).join(" ").split(/\s+/).filter(Boolean).length;
    expect(kept).toBe(240);
  });

  it("paginates long writing into at most three plates and declares the cut", () => {
    const plan = planPlates(words(1500), "feed", measure);
    expect(plan.pages.length).toBeLessThanOrEqual(3);
    expect(plan.cut).toBe(true);
    expect(plan.pages[plan.pages.length - 1]?.continuesAfter).toBe(true);
    expect(plan.totalWords).toBe(1500);
  });
});

describe("botanical plate canvas", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("paints at format size with the specimen text and the plate caption", () => {
    const drawn: string[] = [];
    const noop = () => {};
    const fakeCtx = new Proxy(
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
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      fakeCtx as unknown as CanvasRenderingContext2D,
    );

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
    expect(drawn.some((text) => text.includes("plate i. written 13 december 2026."))).toBe(true);
    expect(drawn.some((text) => text.includes("stitchedthoughts.com"))).toBe(true);
  });
});
