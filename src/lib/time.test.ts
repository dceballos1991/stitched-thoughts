import { describe, expect, it } from "vitest";
import { hourBucket, isMinuteTruncated, truncateToMinute } from "./time";

describe("truncateToMinute", () => {
  it("zeroes seconds and milliseconds, keeps the minute", () => {
    const out = truncateToMinute(new Date("2026-12-12T10:24:37.891Z"));
    expect(out.toISOString()).toBe("2026-12-12T10:24:00.000Z");
  });

  it("does not mutate its input", () => {
    const input = new Date("2026-12-12T10:24:37.891Z");
    truncateToMinute(input);
    expect(input.toISOString()).toBe("2026-12-12T10:24:37.891Z");
  });

  it("is idempotent on an already truncated instant", () => {
    const once = truncateToMinute(new Date("2026-12-12T10:24:59.999Z"));
    expect(truncateToMinute(once).getTime()).toBe(once.getTime());
  });
});

describe("isMinuteTruncated", () => {
  it("is true on a minute boundary and false off it", () => {
    expect(isMinuteTruncated(new Date("2026-12-12T10:24:00.000Z"))).toBe(true);
    expect(isMinuteTruncated(new Date("2026-12-12T10:24:00.001Z"))).toBe(false);
    expect(isMinuteTruncated(new Date("2026-12-12T10:24:01.000Z"))).toBe(false);
  });

  it("is false for an invalid date", () => {
    expect(isMinuteTruncated(new Date(Number.NaN))).toBe(false);
  });
});

describe("hourBucket", () => {
  it("truncates to the hour", () => {
    const out = hourBucket(new Date("2026-12-12T10:24:37.891Z"));
    expect(out.toISOString()).toBe("2026-12-12T10:00:00.000Z");
  });

  it("does not mutate its input", () => {
    const input = new Date("2026-12-12T10:24:37.891Z");
    hourBucket(input);
    expect(input.toISOString()).toBe("2026-12-12T10:24:37.891Z");
  });
});
