import { describe, expect, it } from "vitest";
import { StitchedError } from "@/data/errors";
import {
  REVEAL_REASON_MAX_CHARS,
  moderatorErrorCode,
  validateRevealReason,
} from "./reveal-client";

// Plan 10 reveal reason gate (D-08): required, ≤280 chars after
// trimming, and free of the target stitch's text. SQLSTATE mapping
// keeps every definer denial one quiet code.

function codeOf(fn: () => unknown): string {
  try {
    fn();
    return "no-throw";
  } catch (err) {
    return err instanceof StitchedError ? err.code : "other";
  }
}

describe("validateRevealReason", () => {
  const stitchText = "the river keeps what it is given";

  it("accepts a clean short reason and returns it trimmed", () => {
    expect(validateRevealReason("  repeat abuse pattern  ", stitchText)).toBe(
      "repeat abuse pattern",
    );
  });

  it("rejects empty and whitespace-only reasons", () => {
    expect(codeOf(() => validateRevealReason("", stitchText))).toBe(
      "not-allowed",
    );
    expect(codeOf(() => validateRevealReason("   ", stitchText))).toBe(
      "not-allowed",
    );
  });

  it("rejects reasons over 280 characters", () => {
    const long = "x".repeat(REVEAL_REASON_MAX_CHARS + 1);
    expect(codeOf(() => validateRevealReason(long, stitchText))).toBe(
      "not-allowed",
    );
    const atCap = "x".repeat(REVEAL_REASON_MAX_CHARS);
    expect(validateRevealReason(atCap, stitchText)).toBe(atCap);
  });

  it("rejects a reason containing the stitch text", () => {
    expect(
      codeOf(() =>
        validateRevealReason(
          `the stitch says "${stitchText}" so reveal`,
          stitchText,
        ),
      ),
    ).toBe("not-allowed");
  });
});

describe("moderatorErrorCode", () => {
  it("maps definer denials to not-allowed and missing rows to not-found", () => {
    expect(moderatorErrorCode({ code: "42501" })).toBe("not-allowed");
    expect(moderatorErrorCode({ code: "22023" })).toBe("not-allowed");
    expect(moderatorErrorCode({ code: "P0002" })).toBe("not-found");
    expect(moderatorErrorCode({ code: "XX000" })).toBeNull();
    expect(moderatorErrorCode(new Error("boom"))).toBeNull();
    expect(moderatorErrorCode(null)).toBeNull();
  });
});
