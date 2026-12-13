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

describe("useDrawOn start conditions", () => {
  it("waits until the target is on screen and the tab visible, then a beat, then draws", async () => {
    const { vi } = await import("vitest");
    vi.useFakeTimers();
    const observers: Array<{ cb: IntersectionObserverCallback }> = [];
    class FakeIO {
      cb: IntersectionObserverCallback;
      constructor(cb: IntersectionObserverCallback) {
        this.cb = cb;
        observers.push(this);
      }
      observe() {}
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return [];
      }
    }
    const original = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = FakeIO as unknown as typeof IntersectionObserver;
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const target = { current: document.createElement("div") };
    let starts = 0;
    try {
      const { result } = renderHook(() =>
        useDrawOn(true, DRAW_ON_TOTAL_MS, { target, delayMs: 350, onStart: () => (starts += 1) }),
      );
      expect(result.current.drawn).toBe(false);
      // Seen while the tab is hidden: still waiting.
      observers[0]?.cb([{ isIntersecting: true } as IntersectionObserverEntry], observers[0] as unknown as IntersectionObserver);
      vi.advanceTimersByTime(1000);
      expect(starts).toBe(0);
      // Tab becomes visible: the beat, then the draw.
      visibility.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(349);
      expect(starts).toBe(0);
      vi.advanceTimersByTime(1);
      expect(starts).toBe(1);
    } finally {
      globalThis.IntersectionObserver = original;
      visibility.mockRestore();
      vi.useRealTimers();
    }
  });

  it("starts watching at a fifth visible, so a tall map already on screen still grows", async () => {
    const { vi } = await import("vitest");
    const seen: Array<IntersectionObserverInit | undefined> = [];
    class FakeIO {
      constructor(_cb: IntersectionObserverCallback, init?: IntersectionObserverInit) {
        seen.push(init);
      }
      observe() {}
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return [];
      }
    }
    const original = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = FakeIO as unknown as typeof IntersectionObserver;
    try {
      const target = { current: document.createElement("div") };
      renderHook(() => useDrawOn(true, DRAW_ON_TOTAL_MS, { target }));
      expect(seen).toHaveLength(1);
      const threshold = seen[0]?.threshold as number;
      expect(threshold).toBeGreaterThan(0);
      expect(threshold).toBeLessThanOrEqual(0.25);
    } finally {
      globalThis.IntersectionObserver = original;
    }
  });

  it("never waits when disabled (reduced motion)", () => {
    const target = { current: document.createElement("div") };
    const { result } = renderHook(() => useDrawOn(false, DRAW_ON_TOTAL_MS, { target, delayMs: 350 }));
    expect(result.current).toEqual({ drawn: true, finished: true });
  });
});
