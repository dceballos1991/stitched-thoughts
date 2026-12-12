import { describe, expect, it } from "vitest";
import {
  CONSENT_COPY_VERSION,
  mintUnsubscribeToken,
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
