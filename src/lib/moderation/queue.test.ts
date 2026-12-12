import { describe, expect, it } from "vitest";
import {
  ageBucketForDays,
  buildQueueRows,
  confidenceBucketOf,
  reporterWeightForBucket,
  reviewStateOf,
  tierForWeight,
  type RawOpenReport,
} from "./queue";

// Plan 10 queue weighting (D-08): a Sybil burst of new accounts
// scores tier `new`, below one established report. The steward DTO
// carries exactly the documented fields — this suite pins the key
// set so no identity field can creep in.

const NOW = new Date("2026-06-20T12:00:00.000Z");

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
}

function report(
  stitchId: string,
  reporterAgeDays: number,
  reportedAt: Date,
): RawOpenReport {
  return {
    stitchId,
    stitchText: `text of ${stitchId}`,
    threadTitle: "a thread",
    signature: "anonymous",
    reporterCreatedAt: daysAgo(reporterAgeDays),
    reportCreatedAt: reportedAt,
  };
}

describe("age buckets and weights", () => {
  it("buckets at the documented boundaries", () => {
    expect(ageBucketForDays(0)).toBe("0-7d");
    expect(ageBucketForDays(7)).toBe("0-7d");
    expect(ageBucketForDays(8)).toBe("8-30d");
    expect(ageBucketForDays(30)).toBe("8-30d");
    expect(ageBucketForDays(31)).toBe("31-365d");
    expect(ageBucketForDays(365)).toBe("31-365d");
    expect(ageBucketForDays(366)).toBe("365d+");
  });

  it("new accounts weigh zero; tiers follow the summed weight", () => {
    expect(reporterWeightForBucket("0-7d")).toBe(0);
    expect(reporterWeightForBucket("8-30d")).toBe(1);
    expect(reporterWeightForBucket("31-365d")).toBe(2);
    expect(reporterWeightForBucket("365d+")).toBe(3);
    expect(tierForWeight(0)).toBe("new");
    expect(tierForWeight(1)).toBe("established");
    expect(tierForWeight(2)).toBe("established");
    expect(tierForWeight(3)).toBe("trusted");
  });
});

describe("buildQueueRows", () => {
  it("a sybil burst of new accounts stays tier new, below one established report", () => {
    const burst = Array.from({ length: 12 }, (_, i) =>
      report("stitch-a", 1, new Date(NOW.getTime() - (i + 1) * 60_000)),
    );
    const rows = buildQueueRows(
      [...burst, report("stitch-b", 100, NOW)],
      NOW,
    );
    expect(rows[0]?.stitchId).toBe("stitch-b");
    expect(rows[0]?.weightTier).toBe("established");
    expect(rows[0]?.reporterAgeBucket).toBe("31-365d");
    expect(rows[1]?.stitchId).toBe("stitch-a");
    expect(rows[1]?.weightTier).toBe("new");
    expect(rows[1]?.reporterAgeBucket).toBe("0-7d");
    expect(rows[1]?.reportCount).toBe(12);
  });

  it("bucket is the highest-weight reporter's; oldestAt is the earliest report", () => {
    const rows = buildQueueRows(
      [
        report("s1", 2, new Date("2026-06-19T10:00:30.000Z")),
        report("s1", 400, new Date("2026-06-18T09:00:00.000Z")),
      ],
      NOW,
    );
    expect(rows[0]?.reporterAgeBucket).toBe("365d+");
    expect(rows[0]?.weightTier).toBe("trusted");
    expect(rows[0]?.oldestAt).toBe("2026-06-18T09:00:00.000Z");
  });

  it("steward DTO carries exactly the documented fields", () => {
    const rows = buildQueueRows([report("s1", 100, NOW)], NOW);
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual(
      [
        "stitchId",
        "stitchText",
        "threadTitle",
        "signature",
        "reportCount",
        "weightTier",
        "reporterAgeBucket",
        "oldestAt",
        "tier1",
        "tier2",
        "reviewState",
        "reversed",
        "aiHidden",
        "mode",
      ].sort(),
    );
    expect(rows[0]).toMatchObject({
      tier1: null,
      tier2: null,
      reviewState: "none",
      reversed: false,
      aiHidden: false,
      mode: null,
    });
    const json = JSON.stringify(rows);
    expect(json).not.toContain("userId");
    expect(json).not.toContain("email");
    expect(json).not.toContain("reporterId");
  });

  it("deleted reporters (null account) weigh as new", () => {
    const rows = buildQueueRows(
      [
        {
          stitchId: "s1",
          stitchText: "words",
          threadTitle: null,
          signature: "named",
          reporterCreatedAt: null,
          reportCreatedAt: NOW,
        },
      ],
      NOW,
    );
    expect(rows[0]?.weightTier).toBe("new");
    expect(rows[0]?.reporterAgeBucket).toBe("0-7d");
  });
});

describe("AI queue summaries (plan 20)", () => {
  it("confidence buckets at 0.9, never raw values", () => {
    expect(confidenceBucketOf(0.99)).toBe("high");
    expect(confidenceBucketOf("0.900")).toBe("high");
    expect(confidenceBucketOf(0.5)).toBe("medium");
    expect(confidenceBucketOf(null)).toBe("medium");
  });

  it("review state derives quarantine, live, dead, proposed-hide, refused", () => {
    expect(
      reviewStateOf({ quarantined: true, jobStatus: "pending", tier2Verdict: null, hidden: true }),
    ).toBe("quarantined");
    expect(
      reviewStateOf({ quarantined: false, jobStatus: "pending", tier2Verdict: "hide", hidden: false }),
    ).toBe("pending");
    expect(
      reviewStateOf({ quarantined: false, jobStatus: "dead", tier2Verdict: null, hidden: false }),
    ).toBe("dead");
    expect(
      reviewStateOf({ quarantined: false, jobStatus: "done", tier2Verdict: "hide", hidden: false }),
    ).toBe("proposed-hide");
    expect(
      reviewStateOf({ quarantined: false, jobStatus: "done", tier2Verdict: "hide", hidden: true }),
    ).toBe("done");
    expect(
      reviewStateOf({ quarantined: false, jobStatus: "done", tier2Verdict: "refusal", hidden: false }),
    ).toBe("refused");
    expect(
      reviewStateOf({ quarantined: false, jobStatus: null, tier2Verdict: null, hidden: false }),
    ).toBe("none");
  });
});
