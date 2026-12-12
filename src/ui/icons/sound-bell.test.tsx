import { cleanup, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { SoundBellIcon, SoundChimeIcon, SoundFurinIcon, SoundSpeakerIcon } from "./sound-bell";

afterEach(() => {
  cleanup();
});

const MUTE_STROKE = "20.4 2.8";
const SPEAKER_BODY = "M4 9.5v5h3.5L13 19V5L7.5 9.5H4z";

function parts(element: ReactElement) {
  const { container } = render(element);
  const svg = container.querySelector("svg");
  const paths = [...container.querySelectorAll("path")].map((path) => path.getAttribute("d") ?? "");
  const tubes = [...container.querySelectorAll("rect")];
  return { svg, paths, tubes };
}

describe("SoundBellIcon (R6 winner: speaker)", () => {
  it("draws the speaker body with one arc when on", () => {
    const { svg, paths, tubes } = parts(<SoundBellIcon aria-hidden="true" />);
    expect(svg?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg?.getAttribute("stroke-width")).toBe("1.5");
    expect(paths[0]).toBe(SPEAKER_BODY);
    expect(paths).toHaveLength(2);
    expect(tubes).toHaveLength(0);
    expect(svg?.querySelectorAll("circle")).toHaveLength(0);
  });

  it("muted drops the arcs and adds the diagonal stroke", () => {
    const { paths } = parts(<SoundBellIcon muted aria-hidden="true" />);
    expect(paths).toHaveLength(2);
    expect(paths.some((d) => d.includes(MUTE_STROKE))).toBe(true);
  });

  it("music adds a second arc and never combines with muted", () => {
    const plain = parts(<SoundBellIcon aria-hidden="true" />).paths.length;
    cleanup();
    expect(parts(<SoundBellIcon music aria-hidden="true" />).paths.length).toBe(plain + 1);
    cleanup();
    const mutedMusic = parts(<SoundBellIcon muted music aria-hidden="true" />).paths;
    expect(mutedMusic.some((d) => d.includes(MUTE_STROKE))).toBe(true);
    expect(mutedMusic.length).toBe(plain);
  });

  it("never draws the merged multi-tube block the audit flagged", () => {
    const { tubes } = parts(<SoundBellIcon aria-hidden="true" />);
    expect(tubes.length).toBeLessThan(3);
  });
});

describe("sound icon candidates (R6 record)", () => {
  it("candidate A is a single tube with a striker", () => {
    const { tubes, svg } = parts(<SoundChimeIcon aria-hidden="true" />);
    expect(tubes).toHaveLength(1);
    expect(svg?.querySelectorAll("circle")).toHaveLength(1);
  });

  it("candidate B matches the winner's speaker", () => {
    const { paths } = parts(<SoundSpeakerIcon aria-hidden="true" />);
    expect(paths[0]).toBe(SPEAKER_BODY);
  });

  it("candidate C is the furin dome with a paper strip", () => {
    const { paths, tubes } = parts(<SoundFurinIcon aria-hidden="true" />);
    expect(paths.some((d) => d.includes("a6.2 6.2"))).toBe(true);
    expect(tubes).toHaveLength(1);
  });

  it("every candidate reads muted under the same diagonal", () => {
    for (const Icon of [SoundChimeIcon, SoundSpeakerIcon, SoundFurinIcon]) {
      cleanup();
      const { paths } = parts(<Icon muted aria-hidden="true" />);
      expect(paths.some((d) => d.includes(MUTE_STROKE))).toBe(true);
    }
  });
});
