import { describe, expect, it, vi } from "vitest";
import {
  countBucket,
  isSecGpcHeader,
  secGpcFromHeaders,
  setAnalyticsClientForTests,
  trackAggregate,
  type AnalyticsClientLike,
} from "./analytics";

interface CapturedMessage {
  distinctId: string;
  event: string;
  properties: Record<string, unknown>;
  timestamp: Date;
}

function fakeClient() {
  const sent: CapturedMessage[] = [];
  const client: AnalyticsClientLike = {
    captureImmediate: vi.fn(async (props: CapturedMessage) => {
      sent.push(props);
    }),
    flush: vi.fn(async () => undefined),
  };
  return { client, sent };
}

const NOW = new Date("2026-12-12T14:37:42.891Z");

describe("countBucket", () => {
  it("maps the plan edges and keeps values above 50 in the top bucket", () => {
    expect(countBucket(1)).toBe("1");
    expect(countBucket(2)).toBe("2-10");
    expect(countBucket(10)).toBe("2-10");
    expect(countBucket(11)).toBe("11-25");
    expect(countBucket(25)).toBe("11-25");
    expect(countBucket(26)).toBe("26-50");
    expect(countBucket(50)).toBe("26-50");
    expect(countBucket(120)).toBe("26-50");
  });

  it("rejects non-positive and fractional counts", () => {
    expect(() => countBucket(0)).toThrow(RangeError);
    expect(() => countBucket(-3)).toThrow(RangeError);
    expect(() => countBucket(2.5)).toThrow(RangeError);
  });
});

describe("trackAggregate allowlist", () => {
  it("throws on any property key outside the per-event allowlist", async () => {
    const { client, sent } = fakeClient();
    await expect(
      trackAggregate(
        "thread_opened",
        { form: "free", lang: "en", threadId: "t1" },
        { client, now: NOW },
      ),
    ).rejects.toThrow(/threadId/);
    await expect(
      trackAggregate(
        "stitch_published",
        {
          signature: "named",
          form: "free",
          lang: "en",
          count_bucket: "1",
          userId: "u1",
        },
        { client, now: NOW },
      ),
    ).rejects.toThrow(/userId/);
    await expect(
      trackAggregate(
        "thread_opened",
        { form: "free", lang: "en", timezone: "UTC" },
        { client, now: NOW },
      ),
    ).rejects.toThrow(/timezone/);
    expect(sent).toHaveLength(0);
  });

  // Deliberate WP-G update (plan 21 §WP-G, D-54/G1): this test used to
  // pin digest_sent as the emblematic rejected future event. Email
  // counters still never enter PostHog, so digest_sent and its kin stay
  // rejected; the one deliberate addition is preference_changed {kind},
  // covered in the describe block below.
  it("still throws on email-counter events and unknown events", async () => {
    const { client } = fakeClient();
    for (const event of [
      "digest_sent",
      "email_sent",
      "email_clicked",
      "lifecycle_sent",
    ]) {
      await expect(
        trackAggregate(event as never, {}, { client, now: NOW }),
      ).rejects.toThrow(/Unknown analytics event/);
    }
  });

  it("requires every allowlisted property with a sound shape", async () => {
    const { client } = fakeClient();
    await expect(
      trackAggregate("thread_opened", { form: "free" } as never, {
        client,
        now: NOW,
      }),
    ).rejects.toThrow(/lang/);
    await expect(
      trackAggregate(
        "stitch_published",
        {
          signature: "named",
          form: "free",
          lang: "en",
          count_bucket: "exact-7",
        },
        { client, now: NOW },
      ),
    ).rejects.toThrow(/count_bucket/);
    await expect(
      trackAggregate("thread_knotted", { auto: "yes" } as never, {
        client,
        now: NOW,
      }),
    ).rejects.toThrow(/boolean/);
  });
});

describe("preference_changed (plan 21 WP-G, D-54)", () => {
  it("sends each lifecycle stream kind and pause, hour-bucketed", async () => {
    const { client, sent } = fakeClient();
    for (const kind of [
      "line",
      "digest",
      "invites",
      "bound-month",
      "product-notes",
      "pause",
    ] as const) {
      await trackAggregate("preference_changed", { kind }, { client, now: NOW });
    }
    expect(sent).toHaveLength(6);
    for (const message of sent) {
      expect(message.event).toBe("preference_changed");
      expect(Object.keys(message.properties)).toEqual(["kind"]);
      expect(message.timestamp.toISOString()).toBe("2026-12-12T14:00:00.000Z");
      expect(message.distinctId).toBe("anonymous");
    }
    expect(sent.map((m) => m.properties["kind"])).toEqual([
      "line",
      "digest",
      "invites",
      "bound-month",
      "product-notes",
      "pause",
    ]);
  });

  it("rejects kinds outside the stream set and any extra property", async () => {
    const { client, sent } = fakeClient();
    for (const kind of ["", "user-123", "Europe/Paris", "magic-link"]) {
      await expect(
        trackAggregate("preference_changed", { kind }, { client, now: NOW }),
      ).rejects.toThrow(/kind/);
    }
    await expect(
      trackAggregate("preference_changed", {} as never, { client, now: NOW }),
    ).rejects.toThrow(/kind/);
    await expect(
      trackAggregate(
        "preference_changed",
        { kind: "line", timezone: "Europe/Paris" },
        { client, now: NOW },
      ),
    ).rejects.toThrow(/timezone/);
    expect(sent).toHaveLength(0);
  });
});

describe("trackAggregate delivery", () => {
  it("sends allowlisted events with hour-bucketed timestamps and no identity", async () => {
    const { client, sent } = fakeClient();
    await trackAggregate(
      "stitch_published",
      {
        signature: "anonymous",
        form: "free",
        lang: "ja",
        count_bucket: countBucket(120),
      },
      { client, now: NOW },
    );
    await trackAggregate(
      "thread_opened",
      { form: "tankas", lang: "en" },
      { client, now: NOW },
    );
    await trackAggregate(
      "thread_knotted",
      { auto: true },
      { client, now: NOW },
    );

    expect(sent).toHaveLength(3);
    for (const message of sent) {
      expect(message.timestamp.toISOString()).toBe("2026-12-12T14:00:00.000Z");
      expect(message.timestamp.getUTCMinutes()).toBe(0);
      expect(message.timestamp.getUTCSeconds()).toBe(0);
      expect(message.timestamp.getUTCMilliseconds()).toBe(0);
      expect(message.distinctId).toBe("anonymous");
    }
    expect(sent[0]?.properties).toEqual({
      signature: "anonymous",
      form: "free",
      lang: "ja",
      count_bucket: "26-50",
    });
    expect(client.flush).toHaveBeenCalledTimes(3);
  });

  it("is a no-op when Sec-GPC is set", async () => {
    const { client, sent } = fakeClient();
    await trackAggregate(
      "thread_opened",
      { form: "free", lang: "en" },
      { client, secGpc: true, now: NOW },
    );
    expect(sent).toHaveLength(0);
    expect(isSecGpcHeader("1")).toBe(true);
    expect(isSecGpcHeader("0")).toBe(false);
    expect(isSecGpcHeader(null)).toBe(false);
    expect(
      secGpcFromHeaders(new Headers({ "sec-gpc": "1" })),
    ).toBe(true);
  });

  it("swallows transport failures instead of failing the caller", async () => {
    const failing: AnalyticsClientLike = {
      captureImmediate: vi.fn(async () => {
        throw new Error("network down");
      }),
      flush: vi.fn(async () => undefined),
    };
    await expect(
      trackAggregate(
        "thread_knotted",
        { auto: false },
        { client: failing, now: NOW },
      ),
    ).resolves.toBeUndefined();
  });

  it("is a no-op without an API key when no client is injected", async () => {
    setAnalyticsClientForTests(null);
    await expect(
      trackAggregate(
        "thread_opened",
        { form: "free", lang: "en" },
        { now: NOW },
      ),
    ).resolves.toBeUndefined();
  });
});
