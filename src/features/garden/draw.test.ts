import { describe, expect, it } from "vitest";
import { heightFadeFor } from "./draw";

describe("tall plant ink fade (garden-tall)", () => {
  it("keeps full ink at the soil and thins toward the tip", () => {
    expect(heightFadeFor(0, 0.95)).toBe(1);
    expect(heightFadeFor(0.1, 0.95)).toBe(1);
    const mid = heightFadeFor(0.5, 0.95);
    const tip = heightFadeFor(1, 0.95);
    expect(mid).toBeLessThan(1);
    expect(mid).toBeGreaterThan(tip);
    // at full strength the tip keeps about a third of its ink, never
    // reaching text weight anywhere on the plant
    expect(tip).toBeGreaterThan(0.3);
    expect(tip).toBeLessThan(0.4);
  });

  it("is monotonic and clamps outside the plant", () => {
    let prev = Number.POSITIVE_INFINITY;
    for (let i = 0; i <= 20; i += 1) {
      const value = heightFadeFor(i / 20, 0.8);
      expect(value).toBeLessThanOrEqual(prev);
      prev = value;
    }
    expect(heightFadeFor(-1, 0.8)).toBe(1);
    expect(heightFadeFor(2, 0.8)).toBe(heightFadeFor(1, 0.8));
  });

  it("is a no-op without strength (exports and specimens)", () => {
    expect(heightFadeFor(0.9, 0)).toBe(1);
    expect(heightFadeFor(0.9, -1)).toBe(1);
  });
});
