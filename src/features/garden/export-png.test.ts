import { afterEach, describe, expect, it, vi } from "vitest";
import {
  gardenFooterLine,
  gardenPngFileName,
  renderGardenCanvas,
  type GardenPngInput,
} from "./export-png";
import { starterPlants } from "./plants";

const AT = new Date(2026, 11, 12, 14, 3);

describe("word garden postcard footer", () => {
  it("composes place, day, word count, and session timer", () => {
    expect(gardenFooterLine(AT, 212, "14:03")).toBe(
      "stitched thoughts · word garden · 12 dec. · 212 words · 14:03",
    );
    expect(gardenFooterLine(AT, 1, "0:07")).toBe(
      "stitched thoughts · word garden · 12 dec. · 1 word · 0:07",
    );
    expect(gardenFooterLine(AT, 0, "0:00")).toContain("0 words · 0:00");
  });

  it("names the file by day", () => {
    expect(gardenPngFileName(AT)).toBe("word-garden-2026-12-12.png");
  });
});

describe("word garden postcard canvas", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("paints the writing, the header, and the footer line (no badge)", () => {
    const drawn: string[] = [];
    const noop = () => {};
    const fakeCtx = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "measureText") {
            return (text: string) => ({ width: text.length * 10 });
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

    const input: GardenPngInput = {
      text: "the quietest garden grows from ordinary afternoons, written slowly.",
      plants: starterPlants(0),
      palette: { ink: "ink", seal: "seal", paper: "paper", rule: "rule" },
      serifFamily: "serif",
      monoFamily: "monospace",
      at: AT,
      wordCount: 9,
      timerLabel: "0:42",
    };
    const canvas = renderGardenCanvas(input);

    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBeGreaterThan(300);
    expect(drawn).toContain("word garden.");
    expect(drawn).toContain("12 dec.");
    expect(drawn).toContain("the quietest garden grows from ordinary afternoons, written slowly.");
    expect(drawn).toContain("stitched thoughts · word garden · 12 dec. · 9 words · 0:42");
    // the odd red "g" badge is gone: no lone g stamp is painted
    expect(drawn.filter((text) => text === "g")).toHaveLength(0);
  });
});
