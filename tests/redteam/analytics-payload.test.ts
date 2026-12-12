import { afterEach, describe, expect, it, vi } from "vitest";

// Plan 17 case 13 (S22/S23/S24): captured PostHog/Sentry/audit bodies
// carry no stitch text, email, query, token URL, writerId, strokes,
// mutationId, authorization, or cookie; errors ship code+name only;
// compose/search/auth client events drop wholesale; the audit pairing
// guard drops silently; PostHog timestamps are hour-aligned with
// coarse count buckets; timezone appears nowhere. This file carries
// no .integration. suffix (plan 17 Test plan): run-redteam invokes it
// by explicit path outside the integration include. No database.
const sentryCapture = vi.hoisted(() => vi.fn());
vi.mock("@sentry/nextjs", () => ({
  captureEvent: (event: unknown) => sentryCapture(event),
}));

import {
  countBucket,
  setAnalyticsClientForTests,
  trackAggregate,
  type AnalyticsClientLike,
} from "@/lib/analytics";
import { captureServerError } from "@/lib/observability";
import {
  beforeSendSentryEvent,
  scrubSentryEvent,
  SENSITIVE_KEYS,
} from "@/lib/sentry-scrub";
import { audit, isPairedAuditData, observabilityCounters } from "@/lib/audit";

type Captured = {
  distinctId: string;
  event: string;
  properties: Record<string, unknown>;
  timestamp: Date;
};

function fakeClient() {
  const sent: Captured[] = [];
  const client: AnalyticsClientLike = {
    captureImmediate: vi.fn(async (props: Captured) => {
      sent.push(props);
    }),
    flush: vi.fn(async () => undefined),
  };
  return { client, sent };
}

const FORBIDDEN = [
  "writerId", "strokes", "mutationId", "authorization", "cookie",
  "credential", "handMark", "timezone", "email", "penName",
];

afterEach(() => {
  setAnalyticsClientForTests(null);
  sentryCapture.mockClear();
  vi.restoreAllMocks();
});

describe("plan 17 case 13 analytics/audit payloads", () => {
  it("S23: stitch_published ships allowlisted props only, hour-aligned timestamp, coarse bucket, fixed distinct id", async () => {
    const { client, sent } = fakeClient();
    const now = new Date("2026-06-10T09:37:42.000Z");
    await trackAggregate(
      "stitch_published",
      { signature: "anonymous", form: "fragment", lang: "en", count_bucket: countBucket(7) },
      { client, now },
    );
    expect(sent).toHaveLength(1);
    const hit = sent[0];
    expect(hit?.distinctId).toBe("anonymous");
    expect(Object.keys(hit?.properties ?? {}).sort()).toEqual([
      "count_bucket", "form", "lang", "signature",
    ]);
    // Hour-aligned: minutes and seconds are zero (S23).
    expect(hit?.timestamp.getMinutes()).toBe(0);
    expect(hit?.timestamp.getSeconds()).toBe(0);
    expect(hit?.timestamp.getUTCHours()).toBe(9);
    expect(hit?.properties["count_bucket"]).toBe("2-10");
    const json = JSON.stringify(hit);
    for (const key of FORBIDDEN) {
      expect(json).not.toContain(`"${key}"`);
    }
    expect(json).not.toContain("2026-06-10T09:37");
  });

  it("S23/S24: countBucket is coarse at every edge and timezone is a throwing disallowed key", async () => {
    expect(countBucket(1)).toBe("1");
    expect(countBucket(2)).toBe("2-10");
    expect(countBucket(10)).toBe("2-10");
    expect(countBucket(11)).toBe("11-25");
    expect(countBucket(25)).toBe("11-25");
    expect(countBucket(26)).toBe("26-50");
    expect(countBucket(500)).toBe("26-50");
    expect(() => countBucket(0)).toThrow();
    const { client, sent } = fakeClient();
    await expect(
      trackAggregate(
        "stitch_published",
        {
          signature: "named", form: "story", lang: "en",
          count_bucket: "1", timezone: "Europe/London",
        } as never,
        { client },
      ),
    ).rejects.toThrow();
    expect(sent).toEqual([]);
    // Sec-GPC suppresses entirely.
    await trackAggregate(
      "thread_opened",
      { form: "poem", lang: "en" },
      { client, secGpc: true },
    );
    expect(sent).toEqual([]);
  });

  it("S22: captureServerError ships code and name only — a message embedding email + stitch text never leaves", () => {
    const secretText = "victim@example.test wrote lantern words in the harbour";
    const error = new Error(secretText) as Error & { code?: string };
    error.code = "23505";
    captureServerError(error, { route: "publish-stitch" });
    expect(sentryCapture).toHaveBeenCalledTimes(1);
    const event = sentryCapture.mock.calls[0]?.[0] as Record<string, unknown>;
    const json = JSON.stringify(event);
    expect(json).not.toContain("victim@example.test");
    expect(json).not.toContain("lantern words");
    expect(json).not.toContain(secretText);
    const values = (event["exception"] as { values: { type: string; value: string }[] }).values;
    expect(values[0]?.value).toBe(values[0]?.type);
    expect(event["tags"]).toEqual({ route: "publish-stitch", code: "23505" });
  });

  it("S22/S36: scrubber drops sensitive keys recursively and drops compose/search/auth routes wholesale", () => {
    expect(SENSITIVE_KEYS.has("authorization")).toBe(true);
    expect(SENSITIVE_KEYS.has("cookie")).toBe(true);
    expect(SENSITIVE_KEYS.has("writerid")).toBe(true);
    const dirty = {
      level: "error",
      request: {
        url: "https://example.test/t/thread-1?q=lantern+words",
        headers: { authorization: "Bearer secret-token", cookie: "session=abc" },
      },
      contexts: { observability: { mutationId: "mut-1" } },
      extra: {
        writerId: "u-123",
        handMark: { strokes: [[0, 0, 1, 1]] },
        email: "victim@example.test",
        q: "lantern words",
        token: "tok-123",
        timezone: "Europe/London",
        note: "keep this ordinary diagnostic",
      },
      exception: { values: [{ type: "Error", value: "ordinary failure" }] },
    };
    const scrubbed = scrubSentryEvent(dirty);
    expect(scrubbed).not.toBeNull();
    const json = JSON.stringify(scrubbed);
    for (const needle of [
      "secret-token", "session=abc", "u-123", "victim@example.test",
      "lantern words", "tok-123", "mut-1", "Europe/London",
    ]) {
      expect(json).not.toContain(needle);
    }
    // The shipped scrubber is stricter than key-deletion: extra data
    // drops wholesale and exception values collapse to the type name.
    expect(json).not.toContain("extra");
    expect(json).toContain('"value":"Error"');
    expect(json).not.toContain("?q=");
    for (const route of ["/compose/new", "/search?q=x", "/sign-in/continue"]) {
      expect(
        scrubSentryEvent({ request: { url: `https://x.test${route}` } }),
        route,
      ).toBeNull();
      expect(
        beforeSendSentryEvent({ request: { url: `https://x.test${route}` } }),
        route,
      ).toBeNull();
    }
  });

  it("S22: audit pairing guard drops silently in production — no write, no console.error, counter moves", async () => {
    expect(isPairedAuditData({ writerId: "u-1", stitchId: "s-1" })).toBe(true);
    expect(isPairedAuditData({ action: "hide_stitch" })).toBe(false);
    const executor = vi.fn(async () => undefined);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const before = observabilityCounters.auditDropped;
    await audit(
      executor as never,
      {
        actorUserId: "mod-1",
        action: "hide_stitch",
        data: { writerId: "u-9", stitchId: "s-9", note: "paired probe" },
      },
      { production: true },
    );
    expect(executor).not.toHaveBeenCalled();
    expect(observabilityCounters.auditDropped).toBe(before + 1);
    expect(errorSpy).not.toHaveBeenCalled();
    // Dev/test behaviour throws instead (guard is loud, never silent-loss).
    await expect(
      audit(
        executor as never,
        { action: "x", data: { email: "a@b.test", stitchId: "s-1" } },
        { production: false },
      ),
    ).rejects.toThrow();
    expect(executor).not.toHaveBeenCalled();
  });
});
