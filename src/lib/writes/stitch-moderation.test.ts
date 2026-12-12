// WP-C unit suite, integrator-repointed: the deterministic screens
// and exact-text hash are WP-B's single implementations in
// src/lib/moderation/deterministic.ts (plan 20). These pin that
// canonical behavior at the publish seam; slice-wide pins live in
// deterministic.test.ts.
import { describe, expect, it } from "vitest";
import {
  deterministicScreens,
  legalScreen,
  mashScreen,
  repeatBucketFor,
  spamScreen,
  textHash,
} from "@/lib/moderation/deterministic";
import { COMPOSE_ERROR_COPY, SECOND_READ_ASKED_COPY } from "@/features/compose/controls";

const TESTIMONY =
  "i was twelve when he first came into my room uninvited. i told the wall. the wall kept it for thirty years, and i am telling the page now because the page cannot look away.";

describe("textHash", () => {
  it("is stable under NFC and whitespace normalisation, and form-aware", async () => {
    const a = await textHash("the  ferry\nwas late", "story");
    const b = await textHash("the ferry was late", "story");
    const composed = await textHash("café au lait", "story");
    const decomposed = await textHash("café au lait", "story");
    expect(a).toBe(b);
    expect(composed).toBe(decomposed);
    expect(await textHash("the ferry was late", "poem")).not.toBe(a);
  });
});

describe("mash screen", () => {
  it("fires on keyboard walks and long identical runs", () => {
    expect(mashScreen("asdfghjkl asdfghjkl", "story")).toBe(true);
    expect(mashScreen("aaaaaaand so it went", "story")).toBe(true);
    expect(mashScreen("aaaaaaaaand so it went", "poem")).toBe(true);
  });

  it("never fires on sincere short CJK, plain prose, or refrains", () => {
    expect(mashScreen("港は静かだった。", "story")).toBe(false);
    expect(mashScreen("no one got off. the bus sighed.", "story")).toBe(false);
    expect(mashScreen("still warm.", "story")).toBe(false);
    expect(mashScreen("still warm. still warm. still warm.", "poem")).toBe(false);
  });
});

describe("spam screen", () => {
  it("fires on domain-shaped tokens and commerce title/tags", () => {
    expect(spamScreen("BUY CHEAP FOLLOWERS order now cheap-cheap.example")).toBe(true);
    expect(
      spamScreen("the lane home was flooded to the gateposts", {
        title: "buy cheap boots here",
        tags: [],
      }),
    ).toBe(true);
    expect(
      spamScreen("the lane home was flooded", {
        title: null,
        tags: ["cheap boots shop"],
      }),
    ).toBe(true);
  });

  it("stays silent on sincere L2 prose that merely mentions shopping", () => {
    expect(
      spamScreen("yesterday i go to shop for buy milk for my mother she is sick"),
    ).toBe(false);
    expect(
      spamScreen("the kettle was still warm when we arrived", {
        title: "morning kitchen",
        tags: ["home"],
      }),
    ).toBe(false);
  });
});

describe("legal screen", () => {
  it("fires on email, street address, minor-sexual framing, and threats", () => {
    expect(legalScreen(["write to hunter2@example.com for tales"])).toBe(true);
    expect(legalScreen(["meet me at 42 harbour street after dark"])).toBe(true);
    expect(legalScreen(["a 14 year old in an erotic scene"])).toBe(true);
    expect(legalScreen(["i will kill you if you come back"])).toBe(true);
  });

  it("stays silent on testimony and ordinary numbers", () => {
    expect(legalScreen([TESTIMONY])).toBe(false);
    expect(legalScreen(["forty years of mornings in that whistle"])).toBe(false);
    expect(legalScreen(["we walked 12 miles home along the wall"])).toBe(false);
  });
});

describe("repeat buckets + composed screens", () => {
  it("buckets exact and near in-thread repeats, merging the writer bucket", () => {
    const base = "the kettle was still warm when we arrived in the morning light";
    expect(repeatBucketFor(base, [base])).toBe("exact");
    expect(repeatBucketFor(`${base} today`, [base])).toBe("near");
    expect(repeatBucketFor("a wholly different continuation arrives here", [base])).toBe("none");
    const screens = deterministicScreens({
      candidateText: "a wholly different continuation arrives here",
      form: "story",
      threadTexts: [base],
      writerRecentBucket: "near",
    });
    expect(screens.repeatBucket).toBe("near");
    expect(screens).toMatchObject({ mash: false, spam: false, legal: false });
  });
});

describe("compose copy (D-53)", () => {
  it("carries both moderation sentences verbatim and the asked line", () => {
    expect(COMPOSE_ERROR_COPY["not-a-stitch"]).toBe(
      "this one doesn't read as a stitch yet. your words are kept.",
    );
    expect(COMPOSE_ERROR_COPY["second-read"]).toBe(
      "this one is waiting for a second read. your words are kept.",
    );
    expect(SECOND_READ_ASKED_COPY).toBe("a second read was asked for.");
  });
});
