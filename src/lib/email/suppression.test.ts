import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  canonicalEmail,
  computeEmailHmac,
  emailHmacFor,
  isDisposableDomain,
} from "./suppression";

const TEST_KEY = "test-email-hmac-key-not-a-real-secret-0123456789ab";

describe("canonicalEmail (D-23)", () => {
  it("trims, lowercases, and NFC-normalises", () => {
    expect(canonicalEmail("  User@Example.COM ")).toBe("user@example.com");
        expect(canonicalEmail("cafe\u0301@example.com")).toBe("caf\u00e9@example.com");
  });

  it("strips gmail dots and +tag, including googlemail", () => {
    expect(canonicalEmail("a.b.c@gmail.com")).toBe("abc@gmail.com");
    expect(canonicalEmail("x+tag@gmail.com")).toBe("x@gmail.com");
    expect(canonicalEmail("a.b+tag@googlemail.com")).toBe("ab@gmail.com");
    expect(canonicalEmail("X.Y+Tag@GMAIL.COM")).toBe("xy@gmail.com");
  });

  it("preserves dots and +tag outside gmail", () => {
    expect(canonicalEmail("x+tag@example.com")).toBe("x+tag@example.com");
    expect(canonicalEmail("a.b@example.com")).toBe("a.b@example.com");
    expect(canonicalEmail("a.b+tag@googlemail.example.com")).toBe(
      "a.b+tag@googlemail.example.com",
    );
  });
});

describe("email HMAC derivation", () => {
  it("dedupes two canonical forms of one gmail address to one HMAC", () => {
    const dotted = emailHmacFor("First.Last+notes@googlemail.com", TEST_KEY);
    const plain = emailHmacFor("firstlast@gmail.com", TEST_KEY);
    expect(dotted).toBe(plain);
  });

  it("is a keyed hex digest, never the raw address or an unsalted hash", () => {
    const email = "someone.private@example.com";
    const canonical = canonicalEmail(email);
    const hmac = computeEmailHmac(canonical, TEST_KEY);
    expect(hmac).toMatch(/^[0-9a-f]{64}$/);
    expect(hmac).not.toContain("someone");
    expect(hmac).not.toContain("example");
    const unsalted = createHash("sha256").update(canonical).digest("hex");
    expect(hmac).not.toBe(unsalted);
    const otherKey = computeEmailHmac(canonical, TEST_KEY + "x");
    expect(hmac).not.toBe(otherKey);
  });
});

describe("isDisposableDomain", () => {
  it("flags listed domains, case-insensitively, with or without local part", () => {
    expect(isDisposableDomain("mailinator.com")).toBe(true);
    expect(isDisposableDomain("MAILINATOR.COM")).toBe(true);
    expect(isDisposableDomain("x@mailinator.com")).toBe(true);
    expect(isDisposableDomain("yopmail.com")).toBe(true);
  });

  it("flags subdomains of listed domains", () => {
    expect(isDisposableDomain("sub.mailinator.com")).toBe(true);
    expect(isDisposableDomain("deep.sub.mailinator.com")).toBe(true);
  });

  it("passes unlisted domains", () => {
    expect(isDisposableDomain("example.com")).toBe(false);
    expect(isDisposableDomain("gmail.com")).toBe(false);
    expect(isDisposableDomain("definitely-unlisted-domain-xyz.com")).toBe(false);
    expect(isDisposableDomain("mailinator.com.example.org")).toBe(false);
  });
});
