import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  DRAW_ON_SEGMENT_MS,
  DRAW_ON_STAGGER_MS,
  DRAW_ON_TOTAL_MS,
  drawOnDelayClass,
  useDrawOn,
} from "./draw-on";

describe("drawOnDelayClass", () => {
  it("starts the first segment at once and spreads the rest over the stagger window", () => {
    expect(drawOnDelayClass(0, 11)).toBe("");
    expect(drawOnDelayClass(0, 1)).toBe("");
    expect(drawOnDelayClass(3, 1)).toBe("");
    const classes = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((order) => drawOnDelayClass(order, 11));
    // Monotone in the stagger scale, widest at the last segment.
    expect(classes).toEqual([
      "",
      "delay-75",
      "delay-75",
      "delay-150",
      "delay-150",
      "delay-200",
      "delay-200",
      "delay-300",
      "delay-300",
      "delay-300",
      "delay-300",
    ]);
  });

  it("keeps the whole sequence inside the fast budget (600-900 ms)", () => {
    expect(DRAW_ON_TOTAL_MS).toBe(DRAW_ON_STAGGER_MS + DRAW_ON_SEGMENT_MS);
    expect(DRAW_ON_TOTAL_MS).toBeGreaterThanOrEqual(600);
    expect(DRAW_ON_TOTAL_MS).toBeLessThanOrEqual(900);
    // The widest delay class the helper ever returns is the stagger cap.
    for (let order = 0; order < 40; order += 1) {
      expect(["", "delay-75", "delay-150", "delay-200", "delay-300"]).toContain(
        drawOnDelayClass(order, 40),
      );
    }
  });
});

describe("useDrawOn", () => {
  it("is drawn and finished at once when disabled (reduced motion)", () => {
    const { result } = renderHook(() => useDrawOn(false));
    expect(result.current).toEqual({ drawn: true, finished: true });
  });

  it("starts undrawn when enabled and draws on the next frame", async () => {
    const { result } = renderHook(() => useDrawOn(true));
    expect(result.current.drawn).toBe(false);
    expect(result.current.finished).toBe(false);
    await waitFor(() => {
      expect(result.current.drawn).toBe(true);
    });
  });
});
