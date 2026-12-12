import { describe, expect, it } from "vitest";
import { textMatchScore } from "./search";

describe("textMatchScore tiers", () => {
  it("orders exact above prefix above CJK-contained above fuzzy", () => {
    const exact = textMatchScore(["lantern"], "the lantern swayed");
    const prefix = textMatchScore(["lant"], "the lantern swayed");
    const contained = textMatchScore(["空の"], "夜空の向こう");
    const fuzzy = textMatchScore(["lantrn"], "the lantern swayed");
    expect(exact).toBe(1);
    expect(prefix).toBe(0.8);
    expect(contained).toBe(0.7);
    expect(fuzzy).toBeGreaterThan(0);
    expect(fuzzy).toBeLessThan(contained);
    expect(textMatchScore(["lantern"], "a quiet harbour")).toBe(0);
  });

  it("is accent-insensitive through the shared fold", () => {
    expect(textMatchScore(["cafe"], "the café opened")).toBe(1);
    expect(textMatchScore(["cafe"], "the café opened")).toBe(1);
  });

  it("averages the best tier per query token", () => {
    // One exact token and one missing token average to a half.
    expect(textMatchScore(["quiet", "needle"], "a quiet harbour")).toBe(0.5);
    expect(textMatchScore([], "a quiet harbour")).toBe(0);
  });
});
