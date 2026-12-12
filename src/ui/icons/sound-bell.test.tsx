import { cleanup, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { SoundBellIcon } from "./sound-bell";

afterEach(() => {
  cleanup();
});

const MUTE_STROKE = "20.4 2.8";

function parts(element: ReactElement) {
  const { container } = render(element);
  const svg = container.querySelector("svg");
  const paths = [...container.querySelectorAll("path")].map((path) => path.getAttribute("d") ?? "");
  const tubes = [...container.querySelectorAll("rect")];
  return { svg, paths, tubes };
}

describe("SoundBellIcon (wind chime)", () => {
  it("draws three tubes of different lengths, swaying, with a striker", () => {
    const { svg, tubes } = parts(<SoundBellIcon aria-hidden="true" />);
    expect(svg?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg?.getAttribute("stroke-width")).toBe("1.5");
    expect(tubes).toHaveLength(3);
    expect(new Set(tubes.map((tube) => tube.getAttribute("height"))).size).toBe(3);
    expect(tubes.filter((tube) => tube.getAttribute("transform") !== null)).toHaveLength(2);
    expect(svg?.querySelectorAll("circle")).toHaveLength(1);
  });

  it("muted hangs the tubes straight and adds a diagonal stroke", () => {
    const { paths, tubes } = parts(<SoundBellIcon muted aria-hidden="true" />);
    expect(tubes.every((tube) => tube.getAttribute("transform") === null)).toBe(true);
    expect(paths.some((d) => d.includes(MUTE_STROKE))).toBe(true);
  });

  it("music adds two sound arcs and never combines with muted", () => {
    const plain = parts(<SoundBellIcon aria-hidden="true" />).paths.length;
    cleanup();
    expect(parts(<SoundBellIcon music aria-hidden="true" />).paths.length).toBe(plain + 2);
    cleanup();
    const mutedMusic = parts(<SoundBellIcon muted music aria-hidden="true" />).paths;
    expect(mutedMusic.some((d) => d.includes(MUTE_STROKE))).toBe(true);
    expect(mutedMusic.length).toBe(plain + 1);
  });
});
