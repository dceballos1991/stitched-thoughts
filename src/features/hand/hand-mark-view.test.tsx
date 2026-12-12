import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { HandMark } from "@/domain/types";
import { buildHandMark } from "./stroke";
import { HandMarkView } from "./hand-mark-view";

afterEach(() => {
  cleanup();
});

function stubMatchMedia(reducedMotion: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("prefers-reduced-motion") ? reducedMotion : false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  }));
}

beforeAll(() => {
  stubMatchMedia(false);
});

function sampleMark(): HandMark {
  const built = buildHandMark([
    [
      { x: 10, y: 50, t: 0 },
      { x: 60, y: 20, t: 300 },
      { x: 110, y: 45, t: 600 },
      { x: 160, y: 25, t: 900 },
    ],
    [
      { x: 120, y: 60, t: 1200 },
      { x: 170, y: 55, t: 1500 },
    ],
  ]);
  return { id: "mark-1", createdAt: "2026-12-11T12:00:00Z", ...built };
}

describe("HandMarkView", () => {
  it("renders every stored polygon with the writer's label", () => {
    const mark = sampleMark();
    render(<HandMarkView mark={mark} penName="moth light" size="profile" />);
    const img = screen.getByRole("img", { name: "moth light's hand mark" });
    expect(img.querySelectorAll("path").length).toBe(mark.strokes.length);
    expect(img.getAttribute("viewBox")).toBe(`0 0 ${mark.width} ${mark.height}`);
  });

  it("renders outlines as smooth curves, never straight segments, through the baked filter", () => {
    const mark = sampleMark();
    const { container } = render(<HandMarkView mark={mark} penName="moth light" size="profile" />);
    const paths = container.querySelectorAll('svg[role="img"] path');
    expect(paths.length).toBe(mark.strokes.length);
    for (const path of paths) {
      const d = path.getAttribute("d") ?? "";
      expect(d).toContain("Q");
      expect(d).not.toContain("L");
      expect(d.trim().endsWith("Z")).toBe(true);
    }
    // The baked chain really wraps the paths.
    expect(container.querySelector('svg[role="img"] g[filter="#hand-mark-ink"], svg[role="img"] g[filter="url(#hand-mark-ink)"]')).toBeTruthy();
    const filter = document.querySelector("#hand-mark-ink");
    expect(filter?.querySelector("feTurbulence")?.getAttribute("seed")).toBe("7");
    expect(filter?.querySelector("feDisplacementMap")?.getAttribute("scale")).toBe("2.8");
    expect(filter?.querySelector("feGaussianBlur")).toBeTruthy();
    expect(filter?.querySelector("feComponentTransfer")).toBeTruthy();
  });

  it("offsets a replay by replayDelayMs", () => {
    stubMatchMedia(false);
    const { container } = render(
      <HandMarkView mark={sampleMark()} penName="moth light" size="colophon" replay replayDelayMs={150} />,
    );
    const firstBegin = Number.parseFloat(
      container.querySelector("clipPath animate")?.getAttribute("begin") ?? "0",
    );
    expect(firstBegin).toBeCloseTo(0.15, 5);
  });

  it("zeroes the replay delay under reduced motion (a11y#27)", () => {
    stubMatchMedia(true);
    const { container } = render(
      <HandMarkView mark={sampleMark()} penName="moth light" size="colophon" replay replayDelayMs={600} />,
    );
    const begin = container.querySelector("g > animate")?.getAttribute("begin");
    expect(begin).toBe("0s");
  });

  it("falls back to a plain label without a pen name", () => {
    render(<HandMarkView mark={sampleMark()} size="note" />);
    expect(screen.getByRole("img", { name: "hand mark" })).toBeTruthy();
  });

  it("defines the baked ink filter once for the whole page", () => {
    const mark = sampleMark();
    render(
      <>
        <HandMarkView mark={mark} penName="one" size="profile" />
        <HandMarkView mark={mark} penName="two" size="colophon" />
        <HandMarkView mark={mark} penName="three" size="note" />
      </>,
    );
    const filters = document.querySelectorAll("#hand-mark-ink");
    expect(filters.length).toBe(1);
    const turbulence = filters[0].querySelector("feTurbulence");
    expect(turbulence?.getAttribute("seed")).toBe("7");
    expect(filters[0].querySelector("feDisplacementMap")).toBeTruthy();
    expect(filters[0].querySelector("feGaussianBlur")).toBeTruthy();
    expect(filters[0].querySelector("feComponentTransfer")).toBeTruthy();
  });

  it("sizes note, colophon and profile differently", () => {
    const mark = sampleMark();
    render(
      <>
        <HandMarkView mark={mark} penName="n" size="note" />
        <HandMarkView mark={mark} penName="c" size="colophon" />
        <HandMarkView mark={mark} penName="p" size="profile" />
      </>,
    );
    const byLabel = (name: string) => screen.getByRole("img", { name: `${name}'s hand mark` }).getAttribute("class") ?? "";
    expect(byLabel("n")).toContain("w-22");
    expect(byLabel("c")).toContain("w-18");
    expect(byLabel("p")).toContain("w-32");
  });

  it("replays stroke by stroke behind animated clips", () => {
    stubMatchMedia(false);
    const mark = sampleMark();
    const { container } = render(<HandMarkView mark={mark} penName="moth light" size="profile" replay />);
    const clips = container.querySelectorAll("clipPath");
    expect(clips.length).toBe(mark.strokes.length);
    const anims = container.querySelectorAll("clipPath animate");
    expect(anims.length).toBe(mark.strokes.length);
    const begins = [...anims].map((a) => Number.parseFloat(a.getAttribute("begin") ?? "0"));
    expect(begins[0]).toBeLessThan(begins[begins.length - 1]);
    const last = [...anims][anims.length - 1];
    const end = begins[begins.length - 1] + Number.parseFloat(last.getAttribute("dur") ?? "0");
    expect(end).toBeCloseTo(0.9, 1);
  });

  it("does not animate clips without replay", () => {
    stubMatchMedia(false);
    const { container } = render(<HandMarkView mark={sampleMark()} penName="moth light" size="profile" />);
    expect(container.querySelectorAll("clipPath").length).toBe(0);
  });

  it("fades instead of drawing on under reduced motion", () => {
    stubMatchMedia(true);
    const { container } = render(<HandMarkView mark={sampleMark()} penName="moth light" size="profile" replay />);
    expect(container.querySelectorAll("clipPath").length).toBe(0);
    expect(container.querySelectorAll("g > animate").length).toBe(1);
  });

  it("renders an empty labelled svg for an empty mark", () => {
    const empty: HandMark = { id: "e", createdAt: "", width: 200, height: 70, strokes: [] };
    render(<HandMarkView mark={empty} penName="moth light" size="colophon" />);
    const img = screen.getByRole("img", { name: "moth light's hand mark" });
    expect(img.querySelectorAll("path").length).toBe(0);
  });
});
