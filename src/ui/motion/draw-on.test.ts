import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  DRAW_ON_SEGMENT_MS,
  DRAW_ON_STAGGER_MS,
  DRAW_ON_TOTAL_MS,
  GROW_OVERLAP,
  GROW_TOTAL_MAX_MS,
  GROW_TOTAL_MIN_MS,
  buildGrowthSchedule,
  drawOnDelayClass,
  growSegmentMs,
  growthLatchMs,
  growthTotalMs,
  segmentDurationScale,
  segmentStaggerMs,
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

describe("organic growth timing", () => {
  it("totals 1.8-2.4 s by depth, growing with depth and capped", () => {
    for (let levels = 1; levels <= 30; levels += 1) {
      const total = growthTotalMs(levels);
      expect(total).toBeGreaterThanOrEqual(GROW_TOTAL_MIN_MS);
      expect(total).toBeLessThanOrEqual(GROW_TOTAL_MAX_MS);
      expect(total).toBeGreaterThanOrEqual(growthTotalMs(levels - 1));
    }
    expect(growthTotalMs(30)).toBe(GROW_TOTAL_MAX_MS);
  });

  it("the base segment fills the total under the 65% overlap", () => {
    for (const levels of [1, 2, 3, 5, 8, 12]) {
      const filled = growSegmentMs(levels) * (1 + GROW_OVERLAP * (levels - 1));
      expect(Math.abs(filled - growthTotalMs(levels))).toBeLessThanOrEqual(levels);
    }
    // Deeper trees draw each segment faster, never slower than the total.
    expect(growSegmentMs(12)).toBeLessThan(growSegmentMs(2));
    expect(growthLatchMs(8)).toBeGreaterThan(growthTotalMs(8));
  });

  it("per-id scale and stagger are deterministic and bounded", () => {
    for (const id of ["a", "b", "s11", "stitch-xyz"]) {
      expect(segmentDurationScale(id)).toBe(segmentDurationScale(id));
      expect(segmentDurationScale(id)).toBeGreaterThanOrEqual(0.88);
      expect(segmentDurationScale(id)).toBeLessThanOrEqual(1.14);
      expect(segmentStaggerMs(id)).toBe(segmentStaggerMs(id));
      expect(segmentStaggerMs(id)).toBeGreaterThanOrEqual(0);
      expect(segmentStaggerMs(id)).toBeLessThanOrEqual(55);
    }
  });

  it("a child starts at 65% of its parent plus its own stagger; the opening's children start at once", () => {
    const parentOf = new Map<string, string | null>([
      ["root", null],
      ["trunk", "root"],
      ["leaf-a", "trunk"],
      ["leaf-b", "trunk"],
    ]);
    const levels = new Map([
      ["root", 0],
      ["trunk", 1],
      ["leaf-a", 2],
      ["leaf-b", 2],
    ]);
    const schedule = buildGrowthSchedule(parentOf, levels, 2);
    const trunk = schedule.get("trunk");
    expect(trunk).toBeDefined();
    // First segment: only its own stagger.
    expect(trunk?.startMs).toBe(segmentStaggerMs("trunk"));
    for (const leaf of ["leaf-a", "leaf-b"]) {
      const step = schedule.get(leaf);
      const expected =
        Math.round((trunk?.startMs ?? 0) + GROW_OVERLAP * (trunk?.durationMs ?? 0)) +
        segmentStaggerMs(leaf);
      expect(step?.startMs).toBe(expected);
      // Overlapping, not sequential: the leaf starts before the trunk ends.
      expect((step?.startMs ?? 0) + (trunk?.durationMs ?? 0)).toBeGreaterThan(
        (trunk?.startMs ?? 0) + (trunk?.durationMs ?? 0),
      );
      expect(step?.startMs).toBeLessThan((trunk?.startMs ?? 0) + (trunk?.durationMs ?? 0));
    }
    // Same inputs, same schedule.
    expect(buildGrowthSchedule(parentOf, levels, 2)).toEqual(schedule);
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
