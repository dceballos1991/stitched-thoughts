import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeSoundProvider, makeFakeSound } from "@/test/fake-sound";
import {
  GARDEN_DUCK_RELEASE_MS,
  GARDEN_SEED_GUST,
  GARDEN_WIND_IDLE_MS,
  GARDEN_WITHER_GUST,
  GARDEN_WITHER_MIN_MS,
  isFastGardenTyping,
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
      result.current.onWithered([{ seed: 5 }]);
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
      { method: "enterGarden", args: [] },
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
    expect(fake.gardenCalls).toEqual([
      { method: "enterGarden", args: [] },
      { method: "bloom", args: [5] },
    ]);
  });

  it("rustles once softly per wither batch, rate-limited, and never for an empty one", () => {
    vi.useFakeTimers();
    const fake = makeFakeSound();
    const { result } = renderGardenSound(fake);
    act(() => {
      result.current.onWithered([]);
      result.current.onWithered([{ seed: 5 }, { seed: 6 }]);
      result.current.onWithered([{ seed: 7 }]);
    });
    expect(fake.gardenCalls).toEqual([
      { method: "enterGarden", args: [] },
      { method: "gust", args: [GARDEN_WITHER_GUST] },
    ]);
    act(() => {
      vi.advanceTimersByTime(GARDEN_WITHER_MIN_MS + 1);
      result.current.onWithered([{ seed: 9 }]);
    });
    expect(fake.gardenCalls.filter((call) => call.method === "gust")).toEqual([
      { method: "gust", args: [GARDEN_WITHER_GUST] },
      { method: "gust", args: [GARDEN_WITHER_GUST] },
    ]);
    expect(GARDEN_WITHER_GUST).toBeLessThan(GARDEN_SEED_GUST);
  });

  it("puffs the seeds and stirs a gust when seeds drift", () => {
    const fake = makeFakeSound();
    const { result } = renderGardenSound(fake);
    act(() => {
      result.current.onSeedsReleased();
    });
    expect(fake.gardenCalls).toEqual([
      { method: "enterGarden", args: [] },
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

describe("garden typing taps", () => {
  function keyEvent(key: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) {
    return {
      key,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      ...mods,
      currentTarget: { value: "" },
    } as unknown as Parameters<ReturnType<typeof useGardenSound>["onKeyDown"]>[0];
  }

  function inputEvent(value: string, inputType = "insertText") {
    return {
      currentTarget: { value },
      nativeEvent: { inputType },
    } as unknown as Parameters<ReturnType<typeof useGardenSound>["onInput"]>[0];
  }

  it("maps keys to organic garden taps by class, never the page nib", () => {
    const fake = makeFakeSound();
    const { result } = renderGardenSound(fake);
    act(() => {
      result.current.onKeyDown(keyEvent("a"));
      result.current.onKeyDown(keyEvent("Z"));
      result.current.onKeyDown(keyEvent(" "));
      result.current.onKeyDown(keyEvent("."));
      result.current.onKeyDown(keyEvent("Enter"));
      result.current.onKeyDown(keyEvent("Backspace"));
      result.current.onKeyDown(keyEvent("Shift"));
      result.current.onKeyDown(keyEvent("ArrowLeft"));
      result.current.onKeyDown(keyEvent("a", { ctrlKey: true }));
      result.current.onKeyDown(keyEvent("a", { metaKey: true }));
    });
    const taps = fake.gardenCalls.filter((call) => call.method === "type").map((call) => call.args[0]);
    expect(taps).toEqual(["letter", "letter", "space", "punct", "newline", "erase"]);
    expect(fake.plays).toEqual([]);
  });

  it("sounds IME commits from the input delta and swallows the keydown echo", () => {
    const fake = makeFakeSound();
    const { result } = renderGardenSound(fake);
    act(() => {
      /* keydown handled, its input echo arrives inside 100 ms: no tap */
      result.current.onKeyDown(keyEvent("a"));
      result.current.onInput(inputEvent("a"));
      /* a later commit with no keydown (virtual keyboard) taps */
      result.current.onInput(inputEvent("ab"));
      result.current.onInput(inputEvent("ab "));
      result.current.onInput(inputEvent("ab"));
      /* paste stays silent */
      result.current.onInput(inputEvent("ab pasted words here", "insertFromPaste"));
    });
    const taps = fake.gardenCalls.filter((call) => call.method === "type").map((call) => call.args[0]);
    expect(taps).toEqual(["letter", "letter", "space", "erase"]);
  });

  it("ducks the ambience when typing runs fast and releases after a pause", () => {
    vi.useFakeTimers();
    const fake = makeFakeSound();
    const { result } = renderGardenSound(fake);
    const duckCalls = () => fake.gardenCalls.filter((call) => call.method === "duckTyping");
    act(() => {
      for (let i = 0; i < 4; i += 1) {
        result.current.onKeyDown(keyEvent("a"));
      }
    });
    expect(duckCalls()).toEqual([]);
    act(() => {
      result.current.onKeyDown(keyEvent("a"));
    });
    expect(duckCalls()).toEqual([{ method: "duckTyping", args: [true] }]);
    act(() => {
      vi.advanceTimersByTime(GARDEN_DUCK_RELEASE_MS - 1);
    });
    expect(duckCalls()).toEqual([{ method: "duckTyping", args: [true] }]);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(duckCalls()).toEqual([
      { method: "duckTyping", args: [true] },
      { method: "duckTyping", args: [false] },
    ]);
  });

  it("answers a grow beat with the plant's species and seed", () => {
    const fake = makeFakeSound();
    const { result } = renderGardenSound(fake);
    act(() => {
      result.current.onGrow({ species: "herb", kind: "grass", seed: 9 });
    });
    expect(fake.gardenCalls).toContainEqual({ method: "grow", args: ["herb", 9] });
  });

  it("enters garden mode once while mounted and leaves on unmount", () => {
    const fake = makeFakeSound();
    const { result, unmount } = renderGardenSound(fake);
    act(() => {
      result.current.onTyping();
    });
    expect(fake.gardenCalls.filter((call) => call.method === "enterGarden")).toHaveLength(1);
    unmount();
    expect(fake.gardenCalls.filter((call) => call.method === "leaveGarden")).toHaveLength(1);
  });

  it("stays silent for keys while sound is off", () => {
    const fake = makeFakeSound({ setting: "off" });
    const { result } = renderGardenSound(fake);
    act(() => {
      result.current.onKeyDown(keyEvent("a"));
      result.current.onInput(inputEvent("a"));
      result.current.onGrow({ kind: "grass", seed: 1 });
    });
    expect(fake.gardenCalls).toEqual([]);
  });
});

describe("isFastGardenTyping", () => {
  it("reads five taps inside the window as fast, older taps as calm", () => {
    expect(isFastGardenTyping([0, 200, 400, 600], 700)).toBe(false);
    expect(isFastGardenTyping([0, 200, 400, 600, 800], 900)).toBe(true);
    expect(isFastGardenTyping([0, 200, 400, 600, 800], 5000)).toBe(false);
    expect(isFastGardenTyping([], 0)).toBe(false);
  });
});
