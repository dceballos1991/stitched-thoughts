import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  DelayedThreadShell,
  FeedShell,
  FormShell,
  MeShell,
  RootShell,
  SearchShell,
  TagShell,
  ThreadShell,
  WriterShell,
} from "./shells";

afterEach(() => cleanup());

const shells = [
  ["thread", ThreadShell],
  ["writer", WriterShell],
  ["tag", TagShell],
  ["search", SearchShell],
  ["me", MeShell],
  ["feed", FeedShell],
  ["form", FormShell],
] as const;

describe("layout-stable shells (perf-nav P4)", () => {
  it.each(shells)("the %s shell is quiet blank space: no words, no shimmer classes", (_name, Shell) => {
    const { container } = render(<Shell />);
    const shell = container.firstElementChild as HTMLElement;
    expect(shell.getAttribute("aria-hidden")).toBe("true");
    expect(shell.textContent?.trim()).toBe("");
    expect(shell.querySelector("[class*='animate-']")).toBeNull();
    for (const bar of shell.querySelectorAll("span")) {
      expect(bar.className).toContain("bg-ink-wash");
    }
  });

  it("the thread shell reserves the loaded frame's rows at the same heights", () => {
    const { container } = render(<ThreadShell />);
    const shell = container.firstElementChild as HTMLElement;
    // Back-link row: the loaded link is min-h-11; the title row is the
    // text-title line (h-8); the writing lines are text-piece rows (h-5).
    expect(shell.querySelector(".min-h-11")).toBeTruthy();
    expect(shell.querySelector(".h-8")).toBeTruthy();
    expect(shell.querySelectorAll(".h-5")).toHaveLength(5);
  });

  it("the delayed thread shell stands only after real waiting (150 ms), never flashing on a warm tap", async () => {
    render(<DelayedThreadShell />);
    // Nothing stands in the first tick: a fast navigation replaces the
    // previous screen with content instead of flashing grey.
    expect(document.querySelector('[data-shell="thread"]')).toBeNull();
    await waitFor(() => {
      expect(document.querySelector('[data-shell="thread"]')).toBeTruthy();
    });
  });

  it("the root shell carries the real header bar at its fired height", () => {
    const { container } = render(<RootShell />);
    expect(container.querySelector('[data-shell="root"]')).toBeTruthy();
    expect(container.querySelector(".h-14")).toBeTruthy();
    expect(container.textContent).toContain("Stitched Thoughts");
  });
});
