import { describe, expect, it } from "vitest";
import {
  rewriteMagicLinkUrl,
  tokenHash,
  validateCallbackURL,
} from "./magic-link-continue";

describe("validateCallbackURL", () => {
  it("accepts plain same-origin paths", () => {
    expect(validateCallbackURL("/")).toBe("/");
    expect(validateCallbackURL("/t/abc123")).toBe("/t/abc123");
    expect(validateCallbackURL("/search?q=harbour")).toBe("/search?q=harbour");
    expect(validateCallbackURL("/sign-in/continue")).toBe("/sign-in/continue");
  });

  it("rejects protocol-relative and absolute URLs", () => {
    expect(validateCallbackURL("//evil.example/phish")).toBeNull();
    expect(validateCallbackURL("https://evil.example/phish")).toBeNull();
    expect(validateCallbackURL("http://127.0.0.1:3200/t/x")).toBeNull();
    expect(validateCallbackURL("javascript:alert(1)")).toBeNull();
  });

  it("rejects encoded slash and backslash escapes", () => {
    expect(validateCallbackURL("/%2F%2Fevil.example")).toBeNull();
    expect(validateCallbackURL("/%5Cevil")).toBeNull();
    expect(validateCallbackURL("%2F%2Fevil.example")).toBeNull();
  });

  it("rejects backslashes and controls", () => {
    expect(validateCallbackURL("/\\evil")).toBeNull();
    expect(validateCallbackURL("/foo\n/evil")).toBeNull();
    expect(validateCallbackURL("/foo\u0007bar")).toBeNull();
  });

  it("rejects dot segments, raw and encoded", () => {
    expect(validateCallbackURL("/foo/../bar")).toBeNull();
    expect(validateCallbackURL("/foo/./bar")).toBeNull();
    expect(validateCallbackURL("/%2e%2e/bar")).toBeNull();
    expect(validateCallbackURL("/..")).toBeNull();
  });

  it("rejects empty and missing values", () => {
    expect(validateCallbackURL("")).toBeNull();
    expect(validateCallbackURL(null)).toBeNull();
    expect(validateCallbackURL(undefined)).toBeNull();
    expect(validateCallbackURL("relative/path")).toBeNull();
  });
});

describe("rewriteMagicLinkUrl", () => {
  it("points plugin verify URLs at the continue page", () => {
    const rewritten = rewriteMagicLinkUrl(
      "http://127.0.0.1:3200/api/auth/magic-link/verify?token=abc&callbackURL=%2F",
    );
    expect(rewritten).toBe(
      "http://127.0.0.1:3200/sign-in/continue?token=abc&callbackURL=%2F",
    );
  });

  it("leaves non-verify URLs unchanged", () => {
    expect(rewriteMagicLinkUrl("not a url")).toBe("not a url");
    expect(rewriteMagicLinkUrl("http://x.test/other?token=a")).toBe(
      "http://x.test/other?token=a",
    );
  });
});

describe("tokenHash", () => {
  it("is stable sha256 hex", () => {
    expect(tokenHash("abc")).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenHash("abc")).toBe(tokenHash("abc"));
    expect(tokenHash("abc")).not.toBe(tokenHash("abd"));
  });
});
