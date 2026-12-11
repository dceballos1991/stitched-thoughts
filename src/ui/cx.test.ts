import { describe, expect, it } from "vitest";
import { cx } from "./cx";

describe("cx (tailwind-merge with Stitched tokens)", () => {
  it("keeps the font size when a later colour overrides (design#16)", () => {
    const merged = cx("text-ink text-meta", "text-ink-soft");
    expect(merged).toContain("text-meta");
    expect(merged).toContain("text-ink-soft");
    expect(merged).not.toContain("text-ink ");
    expect(merged.split(" ")).not.toContain("text-ink");
  });

  it("lets a later font size win over an earlier one", () => {
    expect(cx("text-meta", "text-ui")).toBe("text-ui");
    expect(cx("font-serif text-piece", "text-title")).toBe("font-serif text-title");
  });

  it("lets later size and padding win, as at the Keep toggle call site", () => {
    expect(cx("h-9 px-3", "h-8 px-2")).toBe("h-8 px-2");
  });

  it("merges colours within one group and leaves other groups alone", () => {
    expect(cx("bg-ink text-paper", "bg-seal text-seal-ink")).toBe("bg-seal text-seal-ink");
    expect(cx("bg-thread/10 text-thread", "bg-thread/20")).toBe("text-thread bg-thread/20");
    expect(cx("border border-rule", "border-ink")).toBe("border border-ink");
  });

  it("merges radius and shadow tokens", () => {
    expect(cx("rounded-xs shadow-sheet", "shadow-float rounded-sm")).toBe("shadow-float rounded-sm");
  });

  it("keeps coarse-pointer sizes alongside the base size", () => {
    expect(cx("h-9", "pointer-coarse:h-11")).toBe("h-9 pointer-coarse:h-11");
    expect(cx("size-9", "size-11 sm:size-9")).toBe("size-11 sm:size-9");
  });

  it("resolves text-transform conflicts for casing overrides", () => {
    const merged = cx("uppercase tracking-wider", "normal-case tracking-normal");
    expect(merged).toContain("normal-case");
    expect(merged.split(" ")).not.toContain("uppercase");
  });

  it("drops falsy parts", () => {
    expect(cx("flex", false, null, undefined, "gap-2")).toBe("flex gap-2");
  });
});
