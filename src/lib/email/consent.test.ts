import { describe, expect, it } from "vitest";
import {
  CONSENT_COPY_VERSION,
  mintUnsubscribeToken,
  signupConsentMetadata,
  verifyUnsubscribeToken,
} from "./consent";

// Plan 21 WP-A unit tests: unsubscribe tokens are pure HMACs, so the
// mint/verify contract (round-trip, tamper, wrong stream, wrong
// secret, malformed input) pins here without a database.

const SECRET = "test-lifecycle-token-secret-not-a-real-secret-0123456789";

describe("lifecycle unsubscribe tokens (plan 21)", () => {
  it("round-trips a minted token for its writer and stream", () => {
    const token = mintUnsubscribeToken("user-1", "digest", SECRET);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyUnsubscribeToken(token, "user-1", "digest", SECRET)).toBe(true);
  });

  it("rejects a token minted for another stream", () => {
    const token = mintUnsubscribeToken("user-1", "digest", SECRET);
    expect(verifyUnsubscribeToken(token, "user-1", "line", SECRET)).toBe(false);
  });

  it("rejects a token minted for another writer", () => {
    const token = mintUnsubscribeToken("user-1", "digest", SECRET);
    expect(verifyUnsubscribeToken(token, "user-2", "digest", SECRET)).toBe(false);
  });

  it("rejects a token minted under another secret", () => {
    const token = mintUnsubscribeToken("user-1", "digest", SECRET);
    expect(verifyUnsubscribeToken(token, "user-1", "digest", `${SECRET}x`)).toBe(false);
  });

  it("rejects tampered and malformed tokens without throwing", () => {
    const token = mintUnsubscribeToken("user-1", "line", SECRET);
    const flipped = `${token.slice(0, -1)}${token.endsWith("0") ? "1" : "0"}`;
    expect(verifyUnsubscribeToken(flipped, "user-1", "line", SECRET)).toBe(false);
    expect(verifyUnsubscribeToken("", "user-1", "line", SECRET)).toBe(false);
    expect(verifyUnsubscribeToken("not-hex", "user-1", "line", SECRET)).toBe(false);
    expect(verifyUnsubscribeToken(token.toUpperCase(), "user-1", "line", SECRET)).toBe(false);
  });

  it("does not leak the writer id into the token", () => {
    const token = mintUnsubscribeToken("user-distinctive-1", "invites", SECRET);
    expect(token).not.toContain("user-distinctive-1");
  });

  it("freezes the consent copy version the ledger stamps", () => {
    expect(CONSENT_COPY_VERSION).toBe("lifecycle-v1");
  });
});

// G1 amended 2026-12-12, W13 same day: signup grants stamp
// which claim-screen boxes arrived plus how the weekly default
// was presented (`defaultChecked` + `regionBasis`, with the
// country code on the ip basis), so consent from a pre-checked
// box can be treated differently from consent a writer ticked
// themselves without rewriting history.
describe("signup consent metadata", () => {
  it("stamps an ip default-checked weekly grant with its country", () => {
    expect(
      signupConsentMetadata(
        { weekly: true, daily: false },
        { defaultChecked: true, regionBasis: "ip", country: "US" },
      ),
    ).toEqual({
      signup: true,
      defaultChecked: true,
      regionBasis: "ip",
      country: "US",
      weekly: true,
      daily: false,
    });
  });

  it("records both boxes when daily was ticked too", () => {
    expect(
      signupConsentMetadata(
        { weekly: true, daily: true },
        { defaultChecked: true, regionBasis: "timezone" },
      ),
    ).toEqual({
      signup: true,
      defaultChecked: true,
      regionBasis: "timezone",
      weekly: true,
      daily: true,
    });
  });

  it("reads defaultChecked false when the weekly box started unchecked, even if ticked", () => {
    // W13: an EU/EEA/UK/CH writer who ticks the box themselves
    // submits weekly:true over an unchecked default.
    expect(
      signupConsentMetadata(
        { weekly: true, daily: false },
        { defaultChecked: false, regionBasis: "ip", country: "de" },
      ),
    ).toEqual({
      signup: true,
      defaultChecked: false,
      regionBasis: "ip",
      country: "DE",
      weekly: true,
      daily: false,
    });
  });

  it("never marks default-checked when weekly was not submitted", () => {
    expect(
      signupConsentMetadata(
        { weekly: false, daily: true },
        { defaultChecked: false, regionBasis: "ip", country: "US" },
      ),
    ).toEqual({
      signup: true,
      defaultChecked: false,
      regionBasis: "ip",
      country: "US",
      weekly: false,
      daily: true,
    });
  });

  it("stamps the unknown safe default when no region verdict arrives", () => {
    expect(signupConsentMetadata({ weekly: true, daily: false })).toEqual({
      signup: true,
      defaultChecked: false,
      regionBasis: "unknown",
      weekly: true,
      daily: false,
    });
  });
});
