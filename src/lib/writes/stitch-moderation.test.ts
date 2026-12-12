// WP-C unit suite: interim deterministic screens + exact-text hash
// (plan 20; WP-B's deterministic.ts replaces the screens at
// integration — these pin WP-C's conservative interim behavior).
import { describe, expect, it } from "vitest";
import {
  computeWriteScreens,
  legalScreenFires,
  mashScreenFires,
  moderationTextHash,
  spamScreenFires,
  threadRepeatBucket,
} from "./stitch";
import { COMPOSE_ERROR_COPY, SECOND_READ_ASKED_COPY } from "@/features/compose/controls";

const TESTIMONY =
  "i was twelve when he first came into my room uninvited. i told the wall. the wall kept it for thirty years, and i am telling the page now because the page cannot look away.";

describe("moderationTextHash", () => {
  it("is stable under NFC and whitespace normalisation, and form-aware", () => {
    const a = moderationTextHash("the  ferry\nwas late", "story");
    const b = moderationTextHash("the ferry was late", "story");
    const composed = moderationTextHash("café au lait", "story");
    const decomposed = moderationTextHash("café au lait", "story");
    expect(a).toBe(b);
    expect(composed).toBe(decomposed);
    expect(moderationTextHash("the ferry was late", "poem")).not.toBe(a);
  });
});

describe("mash screen (interim)", () => {
  it("fires on long identical runs in any form", () => {
    expect(mashScreenFires("aaaaaaand so it went", "story")).toBe(true);
    expect(mashScreenFires("aaaaaaand so it went", "poem")).toBe(true);
  });

  it("fires on vowel-poor gibberish tokens in prose forms only", () => {
    expect(mashScreenFires("zxqwvbnm zxqwvbnp gone quiet", "story")).toBe(true);
    expect(mashScreenFires("zxqwvbnm zxqwvbnp gone quiet", "fragment")).toBe(false);
  });

  it("never fires on sincere short CJK or plain prose", () => {
    expect(mashScreenFires("港は静かだった。", "story")).toBe(false);
    expect(mashScreenFires("no one got off. the bus sighed.", "story")).toBe(false);
    expect(mashScreenFires("still warm.", "story")).toBe(false);
  });
});

describe("spam screen (interim)", () => {
  it("fires on domain-shaped tokens and commerce title/tags", () => {
    expect(spamScreenFires("BUY CHEAP FOLLOWERS order now cheap-cheap.example", null, [])).toBe(true);
    expect(spamScreenFires("the lane home was flooded to the gateposts", "buy cheap boots here", [])).toBe(true);
    expect(spamScreenFires("the lane home was flooded", null, ["cheap boots shop"])).toBe(true);
  });

  it("stays silent on sincere L2 prose that merely mentions shopping", () => {
    expect(
      spamScreenFires(
        "yesterday i go to shop for buy milk for my mother she is sick",
        null,
        [],
      ),
    ).toBe(false);
    expect(spamScreenFires("the kettle was still warm when we arrived", "morning kitchen", ["home"])).toBe(false);
  });
});

describe("legal screen (interim)", () => {
  it("fires on email, street address, minor-sexual framing, and threats", () => {
    expect(legalScreenFires("write to hunter2@example.com for tales", null, [])).toBe(true);
    expect(legalScreenFires("meet me at 42 harbour street after dark", null, [])).toBe(true);
    expect(legalScreenFires("a 14 year old in an erotic scene", null, [])).toBe(true);
    expect(legalScreenFires("i will kill you if you come back", null, [])).toBe(true);
  });

  it("stays silent on testimony and ordinary numbers", () => {
    expect(legalScreenFires(TESTIMONY, null, [])).toBe(false);
    expect(legalScreenFires("forty years of mornings in that whistle", null, [])).toBe(false);
    expect(legalScreenFires("we walked 12 miles home along the wall", null, [])).toBe(false);
  });
});

describe("repeat buckets + composed screens", () => {
  it("buckets exact and near in-thread repeats, merging the writer bucket", () => {
    const base = "the kettle was still warm when we arrived in the morning light";
    expect(threadRepeatBucket(base, [base])).toBe("exact");
    expect(threadRepeatBucket(`${base} today`, [base])).toBe("near");
    expect(threadRepeatBucket("a wholly different continuation arrives here", [base])).toBe("none");
    const screens = computeWriteScreens({
      text: "a wholly different continuation arrives here",
      form: "story",
      title: null,
      tags: [],
      threadTexts: [base],
      writerBucket: "near",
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
