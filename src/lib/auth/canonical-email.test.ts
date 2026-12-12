import { describe, expect, it } from "vitest";
import { canonicalEmail } from "./canonical-email";

describe("canonicalEmail", () => {
  it("strips gmail dots and plus tags", () => {
    expect(canonicalEmail("First.Last+spool@gmail.com")).toBe(
      "firstlast@gmail.com",
    );
    expect(canonicalEmail("firstlast@gmail.com")).toBe("firstlast@gmail.com");
  });

  it("folds googlemail.com to gmail.com", () => {
    expect(canonicalEmail("First.Last@googlemail.com")).toBe(
      "firstlast@gmail.com",
    );
  });

  it("preserves non-gmail plus tags and dots", () => {
    expect(canonicalEmail("First.Last+tag@example.com")).toBe(
      "first.last+tag@example.com",
    );
  });

  it("trims, lowercases, and NFC-normalises", () => {
    expect(canonicalEmail("  USER@Example.COM ")).toBe("user@example.com");
    // e + combining acute -> precomposed é
    expect(canonicalEmail("cafe\u0301@example.com")).toBe(
      "caf\u00e9@example.com",
    );
  });

  it("leaves malformed values lowercased and trimmed", () => {
    expect(canonicalEmail("  Not-An-Email ")).toBe("not-an-email");
  });
});
