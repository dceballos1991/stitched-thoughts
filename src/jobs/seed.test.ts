import { describe, expect, it } from "vitest";
import {
  SEED_ENTRIES_BY_LANG,
  seedEntriesForLang,
  seedEntryForDate,
  seedWindowDates,
} from "./seed-words";

describe("seed words table", () => {
  it("carries the 60-word English shelf with a gloss per word", () => {
    const entries = seedEntriesForLang("en");
    expect(entries).toHaveLength(60);
    expect(new Set(entries.map((entry) => entry.word)).size).toBe(60);
    for (const entry of entries) {
      expect(entry.word).toMatch(/^[a-z]+$/);
      expect(entry.gloss.length).toBeGreaterThan(0);
    }
    expect(SEED_ENTRIES_BY_LANG.en).toBe(entries);
  });

  it("unknown languages have no shelf yet", () => {
    expect(seedEntriesForLang("ja")).toEqual([]);
    expect(seedEntryForDate("ja", new Date("2026-01-02T00:00:00.000Z"))).toBeNull();
  });
});

describe("seedEntryForDate", () => {
  it("is deterministic and matches the sim day-index mapping", () => {
    const date = new Date("2026-01-02T00:00:00.000Z");
    const first = seedEntryForDate("en", date);
    expect(seedEntryForDate("en", date)).toEqual(first);
    const dayIndex = Math.floor(date.getTime() / 86_400_000);
    const expected = seedEntriesForLang("en")[dayIndex % 60];
    expect(first).toEqual(expected);
  });

  it("epoch day zero is the first shelf entry", () => {
    expect(
      seedEntryForDate("en", new Date("1970-01-01T00:00:00.000Z"))?.word,
    ).toBe("ferry");
  });
});

describe("seedWindowDates", () => {
  it("covers today plus/minus two UTC days at midnight", () => {
    const dates = seedWindowDates(new Date("2026-01-02T00:01:00.000Z"));
    expect(dates.map((date) => date.toISOString())).toEqual([
      "2025-12-31T00:00:00.000Z",
      "2026-01-01T00:00:00.000Z",
      "2026-01-02T00:00:00.000Z",
      "2026-01-03T00:00:00.000Z",
      "2026-01-04T00:00:00.000Z",
    ]);
  });
});
