import { describe, expect, it } from "vitest";
import {
  GARDEN_IDLE_MS,
  formatGardenTimer,
  gardenTimerActivity,
  gardenTimerElapsed,
  gardenTimerParts,
  newGardenTimer,
} from "./garden-timer";

const T0 = 1_000_000;

describe("word garden session timer", () => {
  it("rests at zero before the first keystroke", () => {
    expect(gardenTimerElapsed(newGardenTimer(), T0)).toBe(0);
    expect(gardenTimerElapsed(newGardenTimer(), T0 + 600_000)).toBe(0);
  });

  it("starts on the first keystroke and counts while writing", () => {
    let timer = gardenTimerActivity(newGardenTimer(), T0);
    expect(gardenTimerElapsed(timer, T0)).toBe(0);
    expect(gardenTimerElapsed(timer, T0 + 5_000)).toBe(5_000);
    timer = gardenTimerActivity(timer, T0 + 8_000);
    expect(gardenTimerElapsed(timer, T0 + 20_000)).toBe(20_000);
  });

  it("pauses after a minute idle: long rests never count", () => {
    let timer = gardenTimerActivity(newGardenTimer(), T0);
    timer = gardenTimerActivity(timer, T0 + 10_000);
    // an hour passes with no keystroke: only the idle allowance counts
    expect(gardenTimerElapsed(timer, T0 + 10_000 + GARDEN_IDLE_MS)).toBe(10_000 + GARDEN_IDLE_MS);
    expect(gardenTimerElapsed(timer, T0 + 3_600_000)).toBe(10_000 + GARDEN_IDLE_MS);
  });

  it("resumes after a rest, banking the counted part", () => {
    let timer = gardenTimerActivity(newGardenTimer(), T0);
    timer = gardenTimerActivity(timer, T0 + 30_000);
    const backAt = T0 + 30_000 + 600_000;
    timer = gardenTimerActivity(timer, backAt);
    expect(gardenTimerElapsed(timer, backAt)).toBe(30_000 + GARDEN_IDLE_MS);
    expect(gardenTimerElapsed(timer, backAt + 5_000)).toBe(30_000 + GARDEN_IDLE_MS + 5_000);
  });

  it("formats m:ss, with minutes running past the hour mark", () => {
    expect(formatGardenTimer(0)).toBe("0:00");
    expect(formatGardenTimer(9_000)).toBe("0:09");
    expect(formatGardenTimer(65_000)).toBe("1:05");
    expect(formatGardenTimer(843_000)).toBe("14:03");
    expect(formatGardenTimer(4_500_000)).toBe("75:00");
    expect(gardenTimerParts(843_000)).toEqual({ minutes: 14, seconds: 3 });
    expect(gardenTimerParts(65_000)).toEqual({ minutes: 1, seconds: 5 });
  });
});
