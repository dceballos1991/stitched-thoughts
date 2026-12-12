import { describe, expect, it } from "vitest";
import { isRecentSession } from "./recent-auth";
import { isValidTimezone } from "./require-writer";

describe("isValidTimezone", () => {
  it("accepts IANA names from the runtime set", () => {
    expect(isValidTimezone("Europe/London")).toBe(true);
    expect(isValidTimezone("Asia/Tokyo")).toBe(true);
  });

  it("rejects offsets, abbreviations, and free text", () => {
    expect(isValidTimezone("GMT+1")).toBe(false);
    expect(isValidTimezone("EST")).toBe(false);
    expect(isValidTimezone("not a zone")).toBe(false);
    expect(isValidTimezone("")).toBe(false);
  });
});

describe("isRecentSession", () => {
  it("is true inside ten minutes and false beyond", () => {
    const now = new Date("2026-01-01T12:00:00.000Z");
    expect(isRecentSession(new Date("2026-01-01T11:50:01.000Z"), now)).toBe(
      true,
    );
    expect(isRecentSession(new Date("2026-01-01T11:50:00.000Z"), now)).toBe(
      false,
    );
    expect(isRecentSession(new Date("2026-01-01T11:00:00.000Z"), now)).toBe(
      false,
    );
  });

  it("is false for future-dated sessions", () => {
    const now = new Date("2026-01-01T12:00:00.000Z");
    expect(isRecentSession(new Date("2026-01-01T12:05:00.000Z"), now)).toBe(
      false,
    );
  });
});
