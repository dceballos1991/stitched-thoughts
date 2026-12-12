import { describe, expect, it, vi } from "vitest";
import type { Sql } from "postgres";
import { parseEnv } from "@/lib/env";
import {
  addDaysToDate,
  diffLocalDays,
  drainLifecycleMail,
  enqueueLifecycleMail,
  instantForWall,
  jitterMinutes,
  localDateOf,
  quietClampInstant,
  slotInstantFor,
  sunsetFor,
  wallPartsAt,
  weekdayOfDate,
} from "./send-jobs";

// Plan 21 WP-C unit tests: claimed-timezone wall-clock math, quiet
// hours, DST gaps, sunset — and the master-switch no-op paths, which
// must return before any database or provider touch (G2).

describe("instantForWall / wallPartsAt", () => {
  it("round-trips an ordinary local time in a DST-observing zone", () => {
    const instant = instantForWall("America/New_York", 2026, 6, 15, 8, 0);
    expect(instant).not.toBeNull();
    expect(wallPartsAt("America/New_York", instant as Date)).toMatchObject({
      year: 2026,
      month: 6,
      day: 15,
      hour: 8,
      minute: 0,
    });
  });

  it("returns null inside the spring-forward DST gap (skip, never shift)", () => {
    // 2026-03-08 02:30 does not exist in America/New_York.
    expect(instantForWall("America/New_York", 2026, 3, 8, 2, 30)).toBeNull();
    // The neighbouring hour exists.
    expect(instantForWall("America/New_York", 2026, 3, 8, 3, 30)).not.toBeNull();
  });

  it("resolves an ambiguous fall-back wall time to a matching instant", () => {
    const instant = instantForWall("America/New_York", 2026, 11, 1, 1, 30);
    expect(instant).not.toBeNull();
    expect(wallPartsAt("America/New_York", instant as Date)).toMatchObject({
      month: 11,
      day: 1,
      hour: 1,
      minute: 30,
    });
  });

  it("throws on an invalid IANA name instead of guessing", () => {
    expect(() => wallPartsAt("Not/AZone", new Date())).toThrow();
  });
});

describe("local date helpers", () => {
  it("derives the local date in the claimed timezone, not UTC", () => {
    const instant = new Date("2026-06-01T01:00:00Z");
    expect(localDateOf("Asia/Tokyo", instant)).toBe("2026-06-01");
    expect(localDateOf("America/New_York", instant)).toBe("2026-05-31");
  });

  it("adds days across month and year boundaries", () => {
    expect(addDaysToDate("2026-01-31", 1)).toBe("2026-02-01");
    expect(addDaysToDate("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDaysToDate("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("diffs local days and finds weekdays", () => {
    expect(diffLocalDays("2026-06-01", "2026-06-11")).toBe(10);
    expect(diffLocalDays("2026-06-11", "2026-06-01")).toBe(-10);
    // 1970-01-01 was a Thursday; 2026-06-01 is a Monday.
    expect(weekdayOfDate("1970-01-01")).toBe(4);
    expect(weekdayOfDate("2026-06-01")).toBe(1);
    expect(weekdayOfDate("2026-06-07")).toBe(0);
  });
});

describe("window slots and jitter", () => {
  it("keeps jitter inside ±20 minutes and deterministic per seed", () => {
    for (let i = 0; i < 200; i += 1) {
      const value = jitterMinutes(`writer-${i}:line-letter:2026-06-01`);
      expect(value).toBeGreaterThanOrEqual(-20);
      expect(value).toBeLessThanOrEqual(20);
    }
    expect(jitterMinutes("seed")).toBe(jitterMinutes("seed"));
  });

  it("places morning slots at 07:40–08:20 and evening at 19:40–20:20 local", () => {
    for (const seed of ["a", "b", "c", "d", "e"]) {
      const morning = slotInstantFor("Europe/Paris", "2026-06-01", "morning", seed);
      const evening = slotInstantFor("Europe/Paris", "2026-06-01", "evening", seed);
      expect(morning).not.toBeNull();
      expect(evening).not.toBeNull();
      const m = wallPartsAt("Europe/Paris", morning as Date);
      const e = wallPartsAt("Europe/Paris", evening as Date);
      expect(m.hour === 7 && m.minute >= 40 || m.hour === 8 && m.minute <= 20).toBe(true);
      expect(e.hour === 19 && e.minute >= 40 || e.hour === 20 && e.minute <= 20).toBe(true);
    }
  });

  it("returns null for a window slot inside a DST gap", () => {
    // Morning slot base 08:00 always exists; construct the gap case via
    // instantForWall directly above. Here: a Pacific/Apia skipped day
    // (2011-12-30 never existed) yields null for any wall time.
    expect(slotInstantFor("Pacific/Apia", "2011-12-30", "morning", "seed")).toBeNull();
  });
});

describe("quiet hours", () => {
  it("defers a 22:00 local instant to the next morning slot", () => {
    const late = instantForWall("Europe/Paris", 2026, 6, 1, 22, 0) as Date;
    const clamped = quietClampInstant("Europe/Paris", late, "seed");
    expect(clamped.deferred).toBe(true);
    const parts = wallPartsAt("Europe/Paris", clamped.instant);
    expect(parts.day).toBe(2);
    expect(parts.hour === 7 || parts.hour === 8).toBe(true);
  });

  it("defers a 03:00 local instant to the same morning slot", () => {
    const night = instantForWall("Europe/Paris", 2026, 6, 1, 3, 0) as Date;
    const clamped = quietClampInstant("Europe/Paris", night, "seed");
    expect(clamped.deferred).toBe(true);
    expect(wallPartsAt("Europe/Paris", clamped.instant).day).toBe(1);
  });

  it("passes daytime instants unchanged", () => {
    const noon = instantForWall("Europe/Paris", 2026, 6, 1, 12, 0) as Date;
    const clamped = quietClampInstant("Europe/Paris", noon, "seed");
    expect(clamped.deferred).toBe(false);
    expect(clamped.instant.getTime()).toBe(noon.getTime());
  });
});

describe("sunset", () => {
  it("drops daily to weekly at 90 absent days and stops at 180", () => {
    expect(sunsetFor("daily", 89)).toEqual({ cadence: "daily", stopped: false });
    expect(sunsetFor("daily", 90)).toEqual({ cadence: "weekly", stopped: false });
    expect(sunsetFor("weekly", 120)).toEqual({ cadence: "weekly", stopped: false });
    expect(sunsetFor("daily", 180).stopped).toBe(true);
    expect(sunsetFor("off", 365).stopped).toBe(true);
  });
});

describe("master switch off (G2)", () => {
  const errSql = new Proxy({} as Sql, {
    get: () => {
      throw new Error("sql must not be touched while the switch is off");
    },
  });

  it("enqueue is a recorded no-op: zero stats, no sql", async () => {
    const stats = await enqueueLifecycleMail({
      sql: errSql,
      env: parseEnv({}),
      now: () => new Date("2026-06-01T05:00:00Z"),
    });
    expect(stats).toEqual({});
  });

  it("drain returns without provider calls while off", async () => {
    const deliver = vi.fn(async () => ({ outcome: "sent" as const, providerId: "x" }));
    const stats = await drainLifecycleMail({
      sql: errSql,
      env: parseEnv({}),
      deliver,
      now: () => new Date("2026-06-01T05:00:00Z"),
    });
    expect(stats).toEqual({});
    expect(deliver).not.toHaveBeenCalled();
  });
});
