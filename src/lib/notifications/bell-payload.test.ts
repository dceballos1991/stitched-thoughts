import { describe, expect, it } from "vitest";
import { deriveStrands, threadColors } from "@/domain/rules";
import type { Stitch, Thread } from "@/domain/types";
// Test-only parity imports (plan 08): server code never imports features.
import {
  openingWords as formatOpeningWords,
  quoteLead as formatQuoteLead,
  threadLabel as formatThreadLabel,
} from "@/features/reading/format";
import {
  colorSeqForHand,
  handColorMap,
  openingWords,
  quoteLead,
  moderationCategorySentence,
  threadLabel,
  toBellRow,
  type StoredNotificationRow,
} from "./bell-payload";

function makeStitch(overrides: Partial<Stitch> = {}): Stitch {
  return {
    id: "stitch-1",
    threadId: "thread-1",
    parentStitchId: null,
    hand: "hand-1",
    signature: "anonymous",
    penName: null,
    isMine: false,
    text: "one two",
    createdAt: "2026-06-01T12:00:00Z",
    ...overrides,
  };
}

function makeThread(
  input: Stitch[],
  overrides: Partial<Thread> = {},
): Thread {
  const stitches = input.map((entry, index) =>
    index === 0 || entry.parentStitchId !== null
      ? entry
      : { ...entry, parentStitchId: input[index - 1]?.id ?? null },
  );
  const knottedAt = overrides.knottedAt ?? null;
  return {
    id: "thread-1",
    form: "fragment",
    title: null,
    seed: null,
    tags: [],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: "2026-06-01T12:00:00Z",
    knottedAt: null,
    keptByMe: false,
    stitches,
    ...overrides,
    strands: overrides.strands ?? deriveStrands({ stitches, knottedAt }),
  };
}

describe("derivation ports parity vs features/reading/format", () => {
  const texts = [
    "short line",
    "one two three four five six seven eight",
    "ends with a stop. and then quite a few more words follow here",
    "  padded   whitespace\n\nacross lines here now  ",
    "one",
    "",
    "word ".repeat(20).trim(),
    "punctuation, only: tokens! should? count: properly here now",
    "日本語 の テキスト は どう ですか これは テスト です",
  ];

  it("quoteLead matches format.quoteLead (cut/ellipsis cases)", () => {
    for (const text of texts) {
      expect(quoteLead(text, 6)).toEqual(formatQuoteLead(text, 6));
      expect(quoteLead(text)).toEqual(formatQuoteLead(text));
      expect(quoteLead(text, 3)).toEqual(formatQuoteLead(text, 3));
    }
  });

  it("openingWords matches format.openingWords via thread fixtures", () => {
    for (const text of texts) {
      const thread = makeThread([makeStitch({ text })]);
      expect(openingWords(text)).toBe(formatOpeningWords(thread));
    }
    expect(openingWords("")).toBe(formatOpeningWords(makeThread([])));
    expect(openingWords(null)).toBe("");
  });

  it("threadLabel matches format.threadLabel (title and fallback)", () => {
    const titled = makeThread([makeStitch({})], { title: "a title" });
    expect(threadLabel("a title", "one two three")).toBe(
      formatThreadLabel(titled),
    );
    for (const text of texts) {
      const thread = makeThread([makeStitch({ text })]);
      expect(threadLabel(null, text)).toBe(formatThreadLabel(thread));
      expect(threadLabel("", text)).toBe(formatThreadLabel(thread));
    }
  });

  it("colour first-appearance matches domain threadColors", () => {
    const sequences: string[][] = [
      ["a"],
      ["a", "b", "a", "c", "b"],
      ["a", "b", "c", "d", "e", "f", "g", "h"],
      [],
    ];
    for (const hands of sequences) {
      const thread = makeThread(hands.map((hand) => makeStitch({ hand })));
      const expected = threadColors(thread);
      expect(handColorMap(hands)).toEqual(expected);
      for (const hand of new Set(hands)) {
        expect(colorSeqForHand(hands, hand)).toBe(expected.get(hand));
      }
      expect(colorSeqForHand(hands, "absent")).toBeNull();
    }
  });
});

function storedRow(overrides: Partial<StoredNotificationRow> = {}): StoredNotificationRow {
  return {
    id: "notif-1",
    kind: "stitched",
    actor_pen_name: "marrow",
    stitch_id: "stitch-9",
    thread_id: "thread-9",
    stitch_lead: "from the doorway",
    thread_label: "the doorway thread",
    color_seq: 2,
    read_at: null,
    created_at: "2026-06-10T10:00:00.000Z",
    ...overrides,
  };
}

describe("toBellRow pass-through rules", () => {
  it("stitched passes stored actor/lead/colour through, read derives from read_at", () => {
    expect(toBellRow(storedRow())).toEqual({
      id: "notif-1",
      kind: "stitched",
      threadId: "thread-9",
      actorPenName: "marrow",
      stitchId: "stitch-9",
      stitchLead: "from the doorway",
      threadLabel: "the doorway thread",
      colorSeq: 2,
      moderationCategory: null,
      createdAt: "2026-06-10T10:00:00.000Z",
      read: false,
    });
    expect(
      toBellRow(storedRow({ read_at: "2026-06-10T11:00:00.000Z" })).read,
    ).toBe(true);
  });

  it("createdAt is re-truncated to the minute defensively", () => {
    expect(
      toBellRow(storedRow({ created_at: "2026-06-10T10:00:45.500Z" }))
        .createdAt,
    ).toBe("2026-06-10T10:00:00.000Z");
  });

  it("invited passes the stamped actor only; lead and colour stay null", () => {
    const row = toBellRow(
      storedRow({
        kind: "invited",
        actor_pen_name: "marrow",
        stitch_id: null,
        stitch_lead: "should not ship",
        color_seq: 4,
      }),
    );
    expect(row.actorPenName).toBe("marrow");
    expect(row.stitchLead).toBeNull();
    expect(row.colorSeq).toBeNull();
    const anonymous = toBellRow(
      storedRow({ kind: "invited", actor_pen_name: null, stitch_id: null }),
    );
    expect(anonymous.actorPenName).toBeNull();
  });

  it("knotted carries no actor, lead, or colour", () => {
    const row = toBellRow(
      storedRow({
        kind: "knotted",
        actor_pen_name: "marrow",
        stitch_id: null,
        stitch_lead: "nope",
        color_seq: 1,
      }),
    );
    expect(row.actorPenName).toBeNull();
    expect(row.stitchLead).toBeNull();
    expect(row.colorSeq).toBeNull();
  });

  it("moderation carries its AI category through; other kinds force null", () => {
    const row = toBellRow(
      storedRow({
        kind: "moderation",
        moderation_category: "spam-repeat",
      }),
    );
    expect(row.moderationCategory).toBe("spam-repeat");
    expect(
      toBellRow(storedRow({ moderation_category: "spam-repeat" }))
        .moderationCategory,
    ).toBeNull();
  });

  it("category sentences render in house voice with the second-read route", () => {
    expect(moderationCategorySentence("spam-repeat")).toBe(
      "hidden as advertising or repeated posting. a steward reads every hidden stitch again on request — report the stitch to ask.",
    );
    expect(moderationCategorySentence("second-read-kept")).toBe(
      "a second read kept your words. publish them when ready.",
    );
    expect(moderationCategorySentence(null)).toBeNull();
    expect(moderationCategorySentence("bogus")).toBeNull();
  });

  it("moderation never quotes a stitch and carries null actor/colour", () => {
    const row = toBellRow(
      storedRow({
        kind: "moderation",
        actor_pen_name: "steward",
        stitch_lead: "hidden words",
        color_seq: 3,
      }),
    );
    expect(row.actorPenName).toBeNull();
    expect(row.stitchLead).toBeNull();
    expect(row.colorSeq).toBeNull();
    expect(row.stitchId).toBe("stitch-9");
  });

  it("hidden or blocked stitched rows lose actor and lead together", () => {
    for (const ctx of [
      { stitchHiddenOrMissing: true },
      { stitchBlocked: true },
    ]) {
      const row = toBellRow(storedRow(), ctx);
      expect(row.actorPenName).toBeNull();
      expect(row.stitchLead).toBeNull();
      // Colour is the thread-colour rule, not a quote; suppression in
      // this port also drops it — assert the shipped contract (poll
      // integration asserts the same). Colourless rows render a plain
      // rule, matching blocked/gone rows in the current bell.
      expect(row.colorSeq).toBeNull();
    }
  });

  it("falls back to the derived label only when stored label is null", () => {
    expect(
      toBellRow(storedRow({ thread_label: null }), {
        threadLabelFallback: "derived label",
      }).threadLabel,
    ).toBe("derived label");
    expect(toBellRow(storedRow({ thread_label: null })).threadLabel).toBe("");
  });

  it("payload carries no identity keys (recursive scan)", () => {
    const banned = new Set(["userId", "writerId", "authorId", "handId"]);
    const scan = (value: unknown): void => {
      if (Array.isArray(value)) {
        value.forEach(scan);
      } else if (typeof value === "object" && value !== null) {
        for (const [key, entry] of Object.entries(value)) {
          expect(banned.has(key)).toBe(false);
          scan(entry);
        }
      }
    };
    for (const kind of ["stitched", "knotted", "invited", "moderation"]) {
      scan(toBellRow(storedRow({ kind })));
    }
  });
});
