import { describe, expect, it } from "vitest";
import { checkCronRequest, cronSecretOk, utcBoundary } from "./run-job";

const SECRET = "unit-test-cron-secret-not-a-real-secret";

function urlWith(query: string): URL {
  return new URL(`https://example.test/api/cron/stats${query}`);
}

describe("cronSecretOk", () => {
  it("passes with the valid bearer header", () => {
    expect(
      cronSecretOk(`Bearer ${SECRET}`, urlWith(""), SECRET),
    ).toBe(true);
  });

  it("rejects a wrong header", () => {
    expect(cronSecretOk("Bearer wrong", urlWith(""), SECRET)).toBe(false);
  });

  it("rejects a query-string secret even alongside a valid header", () => {
    expect(
      cronSecretOk(`Bearer ${SECRET}`, urlWith("?secret=x"), SECRET),
    ).toBe(false);
    expect(
      cronSecretOk(`Bearer ${SECRET}`, urlWith("?token=x"), SECRET),
    ).toBe(false);
    expect(
      cronSecretOk(`Bearer ${SECRET}`, urlWith("?key=x"), SECRET),
    ).toBe(false);
  });

  it("rejects missing header, non-bearer schemes, and unset secrets", () => {
    expect(cronSecretOk(null, urlWith(""), SECRET)).toBe(false);
    expect(cronSecretOk(SECRET, urlWith(""), SECRET)).toBe(false);
    expect(cronSecretOk("Bearer ", urlWith(""), SECRET)).toBe(false);
    expect(cronSecretOk(`Bearer ${SECRET}`, urlWith(""), undefined)).toBe(
      false,
    );
    expect(cronSecretOk(`Bearer ${SECRET}`, urlWith(""), "  ")).toBe(false);
  });

  it("checkCronRequest reads the header and URL from the request", () => {
    const previous = process.env.CRON_SECRET;
    process.env.CRON_SECRET = SECRET;
    try {
      const ok = new Request(urlWith(""), {
        headers: { authorization: `Bearer ${SECRET}` },
      });
      const bad = new Request(urlWith("?secret=leak"), {
        headers: { authorization: `Bearer ${SECRET}` },
      });
      expect(checkCronRequest(ok)).toBe(true);
      expect(checkCronRequest(bad)).toBe(false);
    } finally {
      if (previous === undefined) {
        delete process.env.CRON_SECRET;
      } else {
        process.env.CRON_SECRET = previous;
      }
    }
  });
});

describe("utcBoundary", () => {
  it("freezes at the current UTC midnight with its date key", () => {
    const { boundary, asOf } = utcBoundary(
      new Date("2026-01-02T00:01:00.000Z"),
    );
    expect(boundary.toISOString()).toBe("2026-01-02T00:00:00.000Z");
    expect(asOf).toBe("2026-01-02");
  });

  it("a late-evening run still freezes at that date's midnight", () => {
    const { boundary, asOf } = utcBoundary(
      new Date("2026-12-31T23:59:59.000Z"),
    );
    expect(boundary.toISOString()).toBe("2026-12-31T00:00:00.000Z");
    expect(asOf).toBe("2026-12-31");
  });
});
