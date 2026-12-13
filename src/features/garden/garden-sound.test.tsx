import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeSoundProvider, makeFakeSound } from "@/test/fake-sound";
import {
  GARDEN_SEED_GUST,
  GARDEN_WIND_IDLE_MS,
  speciesForPlant,
  useGardenSound,
} from "./garden-sound";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderGardenSound(fake: ReturnType<typeof makeFakeSound>) {
  return renderHook(() => useGardenSound(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <FakeSoundProvider api={fake.api}>{children}</FakeSoundProvider>
    ),
  });
}

describe("speciesForPlant", () => {
  it("prefers the border species and falls back to the kind", () => {
    expect(speciesForPlant({ species: "herb", kind: "grass" })).toBe("herb");
    expect(speciesForPlant({ kind: "stone" })).toBe("stone");
    expect(speciesForPlant({ kind: "grass" })).toBe("grass");
  });
});

describe("useGardenSound", () => {
  it("says nothing at all while sound is off", () => {
    const fake = makeFakeSound({ setting: "off" });
    const { result } = renderGardenSound(fake);
    act(() => {
      result.current.onTyping();
      result.current.onPlantsPlanted([{ kind: "grass", seed: 7 }]);
      result.current.onBudsOpened([{ seed: 5 }]);
      result.current.onSeedsReleased();
    });
    expect(fake.gardenCalls).toEqual([]);
  });

  it("wakes the breeze bed on typing and sprouts each planted growth by species and seed", () => {
    const fake = makeFakeSound();
    const { result } = renderGardenSound(fake);
    act(() => {
      result.current.onPlantsPlanted([
        { kind: "grass", seed: 7 },
        { species: "herb", kind: "grass", seed: 9 },
        { kind: "stone", seed: 11 },
      ]);
    });
    expect(fake.gardenCalls).toEqual([
      { method: "activity", args: [true] },
      { method: "sprout", args: ["grass", 7] },
      { method: "sprout", args: ["herb", 9] },
      { method: "sprout", args: ["stone", 11] },
    ]);
  });

  it("blooms once for a batch of opening buds, and stays quiet for none", () => {
    const fake = makeFakeSound();
    const { result } = renderGardenSound(fake);
    act(() => {
      result.current.onBudsOpened([]);
      result.current.onBudsOpened([{ seed: 5 }, { seed: 6 }, { seed: 7 }]);
    });
    expect(fake.gardenCalls).toEqual([{ method: "bloom", args: [5] }]);
  });

  it("puffs the seeds and stirs a gust when seeds drift", () => {
    const fake = makeFakeSound();
    const { result } = renderGardenSound(fake);
    act(() => {
      result.current.onSeedsReleased();
    });
    expect(fake.gardenCalls).toEqual([
      { method: "seeds", args: [] },
      { method: "gust", args: [GARDEN_SEED_GUST] },
    ]);
  });

  it("fades the bed out after a long idle, re-armed by fresh typing", () => {
    vi.useFakeTimers();
    const fake = makeFakeSound();
    const { result } = renderGardenSound(fake);
    act(() => {
      result.current.onTyping();
    });
    /* occasional gust swells may fire during the long advances; the
       idle contract is about the activity calls alone */
    const activityCalls = () => fake.gardenCalls.filter((call) => call.method === "activity");
    act(() => {
      vi.advanceTimersByTime(GARDEN_WIND_IDLE_MS - 1);
    });
    expect(activityCalls()).toEqual([{ method: "activity", args: [true] }]);
    act(() => {
      result.current.onTyping();
      vi.advanceTimersByTime(GARDEN_WIND_IDLE_MS - 1);
    });
    expect(activityCalls()).toEqual([{ method: "activity", args: [true] }]);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(activityCalls()).toEqual([
      { method: "activity", args: [true] },
      { method: "activity", args: [false] },
    ]);
  });

  it("releases the bed on unmount and keeps one stable handler identity across settings", () => {
    let fake = makeFakeSound();
    const { result, rerender, unmount } = renderHook(() => useGardenSound(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <FakeSoundProvider api={fake.api}>{children}</FakeSoundProvider>
      ),
    });
    const first = result.current;
    act(() => {
      result.current.onTyping();
    });
    fake = makeFakeSound({ setting: "off" });
    rerender();
    /* same handlers, still silent under the new off setting */
    expect(result.current).toBe(first);
    act(() => {
      result.current.onTyping();
      result.current.onPlantsPlanted([{ kind: "grass", seed: 7 }]);
    });
    expect(fake.gardenCalls).toEqual([]);
    unmount();
    expect(fake.gardenCalls).toContainEqual({ method: "activity", args: [false] });
  });
});
