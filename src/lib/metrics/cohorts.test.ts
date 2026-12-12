import { describe, expect, it } from "vitest";
import {
  COHORT_MIN_CELL,
  LIFECYCLE_TEMPLATE_KEYS,
  buildCohortRow,
  buildSendKeptRow,
  type RawCohortCounts,
} from "./cohorts";

function raw(overrides: Partial<RawCohortCounts> = {}): RawCohortCounts {
  return {
    claimDate: "2026-01-01",
    cohortSize: 40,
    a1N: 30,
    a2N: 10,
    a3N: 8,
    a3D: 40,
    d1N: 12,
    d1D: 40,
    d7N: 8,
    d7D: 40,
    d30N: 4,
    d30D: 40,
    realN: 2,
    realD: 40,
    ...overrides,
  };
}

describe("buildCohortRow", () => {
  it("computes rates against each metric denominator", () => {
    const row = buildCohortRow(raw());
    expect(row.suppressed).toBe(false);
    expect(row.cohortSize).toBe(40);
    expect(row.a1).toEqual({ numerator: 30, denominator: 40, rate: 0.75 });
    expect(row.a2.rate).toBeCloseTo(0.25);
    expect(row.a3.rate).toBeCloseTo(0.2);
    expect(row.d1.rate).toBeCloseTo(0.3);
    expect(row.d30.rate).toBeCloseTo(0.1);
    expect(row.realWriter.rate).toBeCloseTo(0.05);
  });

  it("suppresses the whole cohort under 20 writers, size included", () => {
    const row = buildCohortRow(
      raw({ cohortSize: COHORT_MIN_CELL - 1, a1N: 19, a3D: 19, a3N: 5 }),
    );
    expect(row.suppressed).toBe(true);
    expect(row.cohortSize).toBeNull();
    for (const key of ["a1", "a2", "a3", "d1", "d7", "d30", "realWriter"] as const) {
      expect(row[key]).toEqual({
        numerator: null,
        denominator: null,
        rate: null,
      });
    }
  });

  it("suppresses only the metrics whose denominator is under 20", () => {
    const row = buildCohortRow(raw({ cohortSize: 25, d30D: 12, d30N: 3 }));
    expect(row.suppressed).toBe(false);
    expect(row.cohortSize).toBe(25);
    expect(row.a1.denominator).toBe(25);
    expect(row.d30).toEqual({ numerator: null, denominator: null, rate: null });
  });

  it("does not suppress at exactly 20", () => {
    const row = buildCohortRow(raw({ cohortSize: 20, a1N: 20, a3D: 20 }));
    expect(row.suppressed).toBe(false);
    expect(row.a1.rate).toBe(1);
  });
});

describe("buildSendKeptRow", () => {
  it("computes the send-to-kept rate at or over 20 sends", () => {
    expect(
      buildSendKeptRow({
        templateKey: "line-letter",
        shard: "en",
        sends: 20,
        keptWithin48h: 5,
      }),
    ).toEqual({
      templateKey: "line-letter",
      shard: "en",
      suppressed: false,
      sends: 20,
      keptWithin48h: 5,
      rate: 0.25,
    });
  });

  it("suppresses the cell under 20 sends", () => {
    const row = buildSendKeptRow({
      templateKey: "line-letter-es",
      shard: "es",
      sends: 19,
      keptWithin48h: 19,
    });
    expect(row.suppressed).toBe(true);
    expect(row.sends).toBeNull();
    expect(row.keptWithin48h).toBeNull();
    expect(row.rate).toBeNull();
  });
});

describe("LIFECYCLE_TEMPLATE_KEYS", () => {
  it("covers the frozen catalogue in en/es/ja and no transactional keys", () => {
    expect(LIFECYCLE_TEMPLATE_KEYS).toHaveLength(24);
    expect(LIFECYCLE_TEMPLATE_KEYS).toContain("thread-digest-ja");
    expect(LIFECYCLE_TEMPLATE_KEYS).toContain("bound-month-es");
    for (const transactional of [
      "magic-link",
      "passkey-added",
      "passkey-removed",
      "owner-reveal-alert",
      "moderation-budget-alert",
    ]) {
      expect(LIFECYCLE_TEMPLATE_KEYS).not.toContain(transactional);
    }
  });
});
