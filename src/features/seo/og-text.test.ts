import { describe, expect, it } from "vitest";
import {
  shareVersion,
  threadExcerpt,
  threadHeadline,
  threadOgImagePath,
  threadTwitterImagePath,
} from "./og-text";

describe("thread headline", () => {
  it("prefers the opener's title, folded to one line", () => {
    expect(threadHeadline("  warm   milk  ", "marrow added to warm milk")).toBe(
      "warm milk",
    );
  });

  it("falls back to the opening's first six counted words", () => {
    expect(threadHeadline(null, "marrow added to warm milk at midnight")).toBe(
      "marrow added to warm milk at...",
    );
    expect(threadHeadline("", "short opening")).toBe("short opening");
  });

  it("drops a sentence stop the cut landed on before the ellipsis", () => {
    expect(
      threadHeadline(null, "one two three four five six. seven eight"),
    ).toBe("one two three four five six...");
  });
});

describe("thread excerpt", () => {
  it("cuts at twenty counted words with an ellipsis", () => {
    const words = Array.from({ length: 30 }, (_, i) => `w${i + 1}`).join(" ");
    const excerpt = threadExcerpt(words);
    expect(excerpt.endsWith("...")).toBe(true);
    expect(excerpt.startsWith("w1 w2")).toBe(true);
    expect(excerpt).not.toContain("w21");
  });

  it("keeps short openings whole", () => {
    expect(threadExcerpt("a few words here.")).toBe("a few words here.");
  });
});

describe("share version", () => {
  const base = {
    threadId: "11111111-1111-1111-1111-111111111111",
    title: null,
    openingText: "marrow added to warm milk",
    visibleStitchIds: ["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"],
  };

  it("is stable for the same content regardless of stitch order", () => {
    expect(shareVersion(base)).toBe(shareVersion({ ...base }));
    expect(
      shareVersion({
        ...base,
        visibleStitchIds: [
          "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
          "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        ],
      }),
    ).toBe(
      shareVersion({
        ...base,
        visibleStitchIds: [
          "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
          "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
        ],
      }),
    );
  });

  it("changes when the title, opening, or visible stitches change", () => {
    const v = shareVersion(base);
    expect(shareVersion({ ...base, title: "warm milk" })).not.toBe(v);
    expect(
      shareVersion({ ...base, openingText: "marrow added to cold water" }),
    ).not.toBe(v);
    expect(shareVersion({ ...base, visibleStitchIds: [] })).not.toBe(v);
  });

  it("stamps versioned image paths", () => {
    expect(threadOgImagePath(base.threadId, "abc123")).toBe(
      `/t/${base.threadId}/opengraph-image-1vhq0h?v=abc123`,
    );
    expect(threadTwitterImagePath(base.threadId, "abc123")).toBe(
      `/t/${base.threadId}/twitter-image-1vhq0h?v=abc123`,
    );
  });
});
