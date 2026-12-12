import { describe, expect, it } from "vitest";
import {
  RATE_LIMITS,
  bucketWindow,
  domainSubject,
  hashSubject,
  ipSubject,
  rateLimitAllow,
  rateLimitRecord,
  type RateLimitBucket,
} from "./rate-limit";

const EXPECTED: Record<RateLimitBucket, [number, number]> = {
  "magic-link-email": [5, 900],
  "magic-link-ip": [30, 60],
  "cohort-signup-ip": [5, 86_400],
  "cohort-signup-domain": [20, 86_400],
  "availability-session": [10, 86_400],
  "availability-ip": [10, 86_400],
  "claim-session": [10, 86_400],
  "claim-ip": [10, 86_400],
  "publish-burst": [20, 60],
  "publish-writer": [30, 86_400],
  "thread-open-writer": [10, 86_400],
  "invite-burst": [10, 60],
  "invite-writer": [10, 86_400],
  "report-burst": [10, 60],
  "report-writer": [20, 86_400],
  "search-ip": [60, 60],
  "set-timezone": [10, 86_400],
  "ai-write": [40, 86_400],
};

describe("RATE_LIMITS", () => {
  it("contains every plan bucket with its limit and window", () => {
    expect(Object.keys(RATE_LIMITS).sort()).toEqual(
      Object.keys(EXPECTED).sort(),
    );
    for (const [bucket, [limit, windowSeconds]] of Object.entries(EXPECTED)) {
      const row = RATE_LIMITS[bucket as RateLimitBucket];
      expect(row.limit).toBe(limit);
      expect(row.windowSeconds).toBe(windowSeconds);
    }
  });

  it("throws on an unknown bucket", async () => {
    await expect(
      rateLimitAllow("nope" as RateLimitBucket, "subject"),
    ).rejects.toThrow(/unknown rate-limit bucket/);
    await expect(
      rateLimitRecord("nope" as RateLimitBucket, "subject"),
    ).rejects.toThrow(/unknown rate-limit bucket/);
  });

  it("windows align to the epoch and rows live window_end + 48h", () => {
    const now = new Date("2026-01-01T00:07:30.000Z");
    const minute = bucketWindow("magic-link-ip", now);
    expect(minute.start.toISOString()).toBe("2026-01-01T00:07:00.000Z");
    expect(minute.expiresAt.getTime() - minute.start.getTime()).toBe(
      (60 + 48 * 3600) * 1000,
    );
    const daily = bucketWindow("claim-ip", now);
    expect(daily.start.toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });
});

describe("subjects", () => {
  it("hashes subjects to sha256 hex", () => {
    expect(hashSubject("a@example.com")).toMatch(/^[a-f0-9]{64}$/);
    expect(hashSubject("a@example.com")).not.toBe(hashSubject("b@example.com"));
  });

  it("collapses IPv6 to its /64 network", () => {
    expect(ipSubject("2001:db8:abcd:0012:0000:0000:0000:0001")).toBe(
      "2001:db8:abcd:12::/64",
    );
    expect(ipSubject("2001:db8:abcd:12::99")).toBe("2001:db8:abcd:12::/64");
    expect(ipSubject("2001:db8:abcd:12::1")).toBe(ipSubject("2001:db8:abcd:12::2"));
    expect(ipSubject("2001:db8:abcd:13::1")).not.toBe(ipSubject("2001:db8:abcd:12::1"));
  });

  it("keeps IPv4 addresses whole", () => {
    expect(ipSubject("203.0.113.7")).toBe("203.0.113.7");
  });

  it("takes the registrable domain with a small suffix list", () => {
    expect(domainSubject("a@mail.example.com")).toBe("example.com");
    expect(domainSubject("a@example.com")).toBe("example.com");
    expect(domainSubject("a@shop.example.co.uk")).toBe("example.co.uk");
  });
});
