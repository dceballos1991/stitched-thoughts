import { describe, expect, it } from "vitest";
import {
  clampSearchLimit,
  escapeLike,
  isOverlongQuery,
  likeContains,
  likePrefix,
  MAX_QUERY_CHARS,
} from "./escape";

describe("clampSearchLimit", () => {
  it.each([
    ["omitted", undefined, 20],
    ["null", null, 20],
    ["zero gives empty groups", 0, 0],
    ["negative gives empty groups", -3, 0],
    ["NaN falls back to default", Number.NaN, 20],
    ["Infinity falls back to default", Number.POSITIVE_INFINITY, 20],
    ["-Infinity falls back to default", Number.NEGATIVE_INFINITY, 20],
    ["999 clamps to 50", 999, 50],
    ["51 clamps to 50", 51, 50],
    ["50 stays 50", 50, 50],
    ["fractional floors", 20.9, 20],
    ["one stays one", 1, 1],
  ] as const)("limit %s -> %i", (_label, input, expected) => {
    expect(clampSearchLimit(input)).toBe(expected);
  });
});

describe("escapeLike", () => {
  it("escapes percent, underscore and backslash", () => {
    expect(escapeLike("100%")).toBe("100\\%");
    expect(escapeLike("a_b")).toBe("a\\_b");
    expect(escapeLike("a\\b")).toBe("a\\\\b");
    expect(escapeLike("%_\\")).toBe("\\%\\_\\\\");
  });

  it("leaves quotes and ordinary text untouched (bound parameters)", () => {
    expect(escapeLike("o'clock")).toBe("o'clock");
    expect(escapeLike('say "hi"')).toBe('say "hi"');
    expect(escapeLike("plain words")).toBe("plain words");
    expect(escapeLike("")).toBe("");
  });

  it("builds contains and prefix patterns from the escaped term", () => {
    expect(likeContains("a%b")).toBe("%a\\%b%");
    expect(likePrefix("a_b")).toBe("a\\_b%");
  });
});

describe("isOverlongQuery", () => {
  it("accepts up to the cap and rejects beyond it", () => {
    expect(isOverlongQuery("")).toBe(false);
    expect(isOverlongQuery("a".repeat(MAX_QUERY_CHARS))).toBe(false);
    expect(isOverlongQuery("a".repeat(MAX_QUERY_CHARS + 1))).toBe(true);
  });
});
