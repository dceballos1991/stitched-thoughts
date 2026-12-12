import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SoundBellIcon } from "./sound-bell";

afterEach(() => {
  cleanup();
});

describe("SoundBellIcon (ui1)", () => {
  it("draws the bell with an off-centre clapper by default", () => {
    const { container } = render(<SoundBellIcon aria-hidden="true" />);
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg?.getAttribute("stroke-width")).toBe("1.5");
    expect(container.querySelectorAll("circle")).toHaveLength(2);
  });

  it("muted drops the clapper for a diagonal stroke", () => {
    const { container } = render(<SoundBellIcon muted aria-hidden="true" />);
    expect(container.querySelectorAll("circle")).toHaveLength(1);
    const paths = [...container.querySelectorAll("path")].map((path) => path.getAttribute("d"));
    expect(paths.some((d) => d?.includes("19.2 19.6"))).toBe(true);
  });

  it("music adds one sound arc and never combines with muted", () => {
    const { container } = render(<SoundBellIcon music aria-hidden="true" />);
    expect(container.querySelectorAll("path")).toHaveLength(3);
    cleanup();
    const mutedMusic = render(<SoundBellIcon muted music aria-hidden="true" />);
    expect(mutedMusic.container.querySelectorAll("circle")).toHaveLength(1);
  });
});
