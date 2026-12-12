import { describe, expect, it } from "vitest";
import { renderModerationBudgetAlert } from "@/lib/email/templates";
import { textHash } from "./deterministic";
import {
  categoryForReason,
  emptyReviewStats,
  summariseReports,
} from "./review-worker";

// Plan 20 WP-D unit pins: category derivation, cache hashing,
// report weight summaries, budget template hygiene, stats keys.

describe("categoryForReason", () => {
  it("maps low-effort reasons to bell categories", () => {
    expect(categoryForReason("spam", "")).toBe("spam-repeat");
    expect(categoryForReason("near-duplicate", "")).toBe("spam-repeat");
    expect(categoryForReason("graphic-sexual", "")).toBe("graphic");
    expect(categoryForReason("derail", "")).toBe("not-writing");
    expect(categoryForReason("keyboard-mash", "")).toBe("not-writing");
  });

  it("legal-floor reads the note, defaulting to dox", () => {
    expect(categoryForReason("legal-floor", "reads as a real address")).toBe(
      "legal-dox",
    );
    expect(categoryForReason("legal-floor", "a credible threat")).toBe(
      "legal-threat",
    );
    expect(categoryForReason("legal-floor", "sexual content, minor")).toBe(
      "legal-minor",
    );
    expect(categoryForReason("legal-floor", "targeted harassment")).toBe(
      "legal-harassment",
    );
    expect(categoryForReason("legal-floor", "")).toBe("legal-dox");
  });
});

describe("textHash (WP-B cache key, shared with publish)", () => {
  it("is stable under NFC and whitespace normalisation", async () => {
    const a = await textHash("hello   world\nagain", "fragment");
    const b = await textHash("hello world again", "fragment");
    expect(a).toBe(b);
    expect(await textHash("café words", "story")).toBe(
      await textHash("café words", "story"),
    );
  });

  it("separates forms and texts", async () => {
    expect(await textHash("same words", "fragment")).not.toBe(
      await textHash("same words", "story"),
    );
    expect(await textHash("one", "fragment")).not.toBe(
      await textHash("two", "fragment"),
    );
  });
});

describe("summariseReports", () => {
  const NOW = new Date("2026-06-20T12:00:00.000Z");
  const daysAgo = (d: number) =>
    new Date(NOW.getTime() - d * 86_400_000);

  it("new-only bursts sum to zero with tier new", () => {
    const summary = summariseReports([daysAgo(1), daysAgo(3)], NOW);
    expect(summary.sum).toBe(0);
    expect(summary.highestTier).toBe("new");
    expect(summary.weightedCount).toBe(0);
  });

  it("established and trusted reporters weigh and cap at 3+", () => {
    const summary = summariseReports(
      [daysAgo(100), daysAgo(400), daysAgo(400)],
      NOW,
    );
    // 2 + 3 + 3 = 8 raw; payload caps at 3.
    expect(summary.sum).toBe(8);
    expect(summary.weightedCount).toBe(3);
    expect(summary.highestTier).toBe("trusted");
  });

  it("deleted reporters (null) weigh nothing", () => {
    expect(summariseReports([null], NOW).sum).toBe(0);
  });
});

describe("emptyReviewStats", () => {
  it("carries counts-only keys the job assertion accepts", () => {
    const stats = emptyReviewStats();
    for (const key of Object.keys(stats)) {
      expect(/user|cursor|token|secret|email/i.test(key)).toBe(false);
      expect(typeof stats[key]).toBe("number");
    }
    expect(stats.reviewed).toBe(0);
    expect(Object.keys(stats)).toContain("spendMicroUsd");
  });
});

describe("renderModerationBudgetAlert", () => {
  const at = new Date("2026-06-20T12:00:00.000Z");

  it("renders alarm copy with amounts and no exclamation", () => {
    const rendered = renderModerationBudgetAlert({
      kind: "alarm",
      spendUsd: 85.5,
      budgetUsd: 100,
      month: "2026-06",
      at,
    });
    expect(rendered.subject).toBe("moderation spend alert.");
    expect(rendered.text).toContain("past 80 percent");
    expect(rendered.text).toContain("$85.50");
    expect(rendered.text).not.toContain("!");
  });

  it("hard-stop states routine reviews pause; tripwire names the rate", () => {
    const hard = renderModerationBudgetAlert({
      kind: "hard-stop",
      spendUsd: 100,
      budgetUsd: 100,
      month: "2026-06",
      at,
    });
    expect(hard.text).toContain("routine tier-2 reviews are paused");
    const trip = renderModerationBudgetAlert({
      kind: "holds-tripwire",
      spendUsd: 10,
      budgetUsd: null,
      month: "2026-06",
      at,
    });
    expect(trip.text).toContain("above 10 percent");
    expect(trip.text).toContain("not set");
  });
});
