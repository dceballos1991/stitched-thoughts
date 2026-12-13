import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FeedShell, FormShell, MeShell, RootShell, SearchShell, TagShell, ThreadShell, WriterShell } from "./shells";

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
      expect(bar.className).toContain("bg-paper-sunken");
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

  it("the root shell carries the real header bar at its fired height", () => {
    const { container } = render(<RootShell />);
    expect(container.querySelector('[data-shell="root"]')).toBeTruthy();
    expect(container.querySelector(".h-14")).toBeTruthy();
    expect(container.textContent).toContain("Stitched Thoughts");
  });
});
