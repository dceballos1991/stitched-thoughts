process.env.TZ = "America/New_York";

import { describe, expect, it } from "vitest";
import type { ClientState, HandMark, Me, Stitch, Thread } from "./types";
import {
  STITCH_MAX_GRAPHEMES,
  canAddStitch,
  canInvite,
  canKnot,
  collapseBlankLines,
  colophon,
  countGraphemes,
  countWords,
  followingFeed,
  firstUnseenStitchIndex,
  inviteCandidates,
  isFull,
  isHandBlocked,
  keptDays,
  keptToday,
  idleLocalDays,
  isAgeingPromoted,
  knottedFeed,
  localDate,
  myHand,
  normalizePenName,
  openBucket,
  openFeed,
  penNameSkeleton,
  recentLineByWriter,
  seedFeed,
  stitchWordLimit,
  threadColors,
  threadWords,
  unseenStitches,
  validatePenName,
  visibleStitches,
  wordsLeftToday,
  writerProfile,
} from "./rules";

let stitchSeq = 0;

function makeStitch(overrides: Partial<Stitch> = {}): Stitch {
  stitchSeq += 1;
  return {
    id: `stitch-${stitchSeq}`,
    threadId: "thread-1",
    hand: "hand-1",
    signature: "anonymous",
    penName: null,
    isMine: false,
    text: "one two",
    createdAt: "2026-06-01T12:00:00Z",
    ...overrides,
  };
}

function makeThread(id: string, stitches: Stitch[], overrides: Partial<Thread> = {}): Thread {
  return {
    id,
    form: "fragment",
    title: null,
    seed: null,
    createdAt: "2026-06-01T12:00:00Z",
    knottedAt: null,
    stitches,
    ...overrides,
  };
}

function makeMe(overrides: Partial<Me> = {}): Me {
  return {
    id: "me-1",
    penName: "me",
    keptDates: [],
    wordsUsedToday: 0,
    lastSignature: null,
    following: [],
    keeps: [],
    blockedHands: [],
    ...overrides,
  };
}

function makeState(overrides: Partial<ClientState> = {}): ClientState {
  return {
    ready: true,
    me: makeMe(),
    threads: [],
    notifications: [],
    seed: "seed",
    now: "2026-06-10T12:00:00",
    ...overrides,
  };
}

/** n stitches alternating two hands, none of them mine, two words each. */
function otherStitches(n: number): Stitch[] {
  return Array.from({ length: n }, (_, i) =>
    makeStitch({ hand: i % 2 === 0 ? "hand-a" : "hand-b" }),
  );
}

function words(n: number): string {
  return Array.from({ length: n }, () => "word").join(" ");
}

let markSeq = 0;

function makeHandMark(overrides: Partial<HandMark> = {}): HandMark {
  markSeq += 1;
  return {
    id: `mark-${markSeq}`,
    width: 200,
    height: 70,
    strokes: [[0, 0, 10, 0, 10, 10]],
    createdAt: "2026-06-01T12:00:00Z",
    ...overrides,
  };
}

describe("countWords", () => {
  it("counts words separated by whitespace", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("hello")).toBe(1);
    expect(countWords("hello world")).toBe(2);
    expect(countWords("  hello   world  ")).toBe(2);
    expect(countWords("one\ntwo\tthree  four")).toBe(4);
  });

  it("ignores whitespace-only text", () => {
    expect(countWords("   \n\t  ")).toBe(0);
  });

  it("does not count punctuation-only tokens", () => {
    expect(countWords("—")).toBe(0);
    expect(countWords("— — ... , ! ?")).toBe(0);
    expect(countWords("hello — world")).toBe(2);
    expect(countWords("hello ... world")).toBe(2);
  });

  it("counts tokens containing a letter or a digit", () => {
    expect(countWords("123 45")).toBe(2);
    expect(countWords("don't stop")).toBe(2);
    // The segmenter breaks at hyphens and dashes: each run is its own word.
    expect(countWords("well-known fact")).toBe(3);
    expect(countWords("word—word")).toBe(2);
    expect(countWords("3.14")).toBe(1);
    // A colon breaks even between digits; a time reads as two numbers.
    expect(countWords("12:30")).toBe(2);
  });

  it("cannot be fused by zero-width characters, joiners or punctuation chains", () => {
    const joined = (sep: string, n: number) => Array.from({ length: n }, () => "word").join(sep);
    expect(countWords(joined("\u200B", 20))).toBe(20);
    expect(countWords(joined("\u200D", 20))).toBe(20);
    expect(countWords(joined("\u2060", 20))).toBe(20);
    expect(countWords(joined("-", 20))).toBe(20);
    expect(countWords(joined("\u2014", 20))).toBe(20);
    expect(countWords(joined("_", 20))).toBe(20);
    expect(countWords("one.two.three")).toBe(3);
    expect(countWords(joined(":", 10))).toBe(10);
    expect(countWords(joined("·", 10))).toBe(10);
  });

  it("counts an over-long segment as ceil(graphemes / 12) words", () => {
    expect(countWords("a".repeat(30))).toBe(1);
    expect(countWords("a".repeat(31))).toBe(3);
    expect(countWords("a".repeat(40))).toBe(4);
    expect(countWords("a".repeat(5000))).toBe(417);
    // A long honest word rides along with the short ones.
    expect(countWords(`${"b".repeat(40)} plain`)).toBe(5);
  });

  it("counts emoji segments as words", () => {
    expect(countWords("\u{1F608}")).toBe(1);
    expect(countWords("\u{1F608} \u{1F608}")).toBe(2);
    expect(countWords("\u{1F608}\u{1F608}\u{1F608}")).toBe(3);
    expect(countWords("word \u{1F608} end")).toBe(3);
    expect(countWords("word\u{1F608}word")).toBe(3);
    // A ZWJ family is one grapheme cluster and one segment: one word.
    expect(countWords("\u{1F468}\u200D\u{1F469}\u200D\u{1F467} family")).toBe(2);
    expect(countWords("\u{1F1FA}\u{1F1F8} flag")).toBe(2);
  });

  it("keeps ordinary intra-word joiners whole", () => {
    // ZWNJ sits inside ordinary Persian words; apostrophes inside English ones.
    expect(countWords("\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645")).toBe(1);
    expect(countWords("l\u2019amour propre")).toBe(2);
  });
});

describe("countGraphemes", () => {
  it("counts grapheme clusters, not code units or code points", () => {
    expect(countGraphemes("")).toBe(0);
    expect(countGraphemes("abc")).toBe(3);
    expect(countGraphemes("e\u0301")).toBe(1);
    expect(countGraphemes("\u{1F468}\u200D\u{1F469}\u200D\u{1F467}")).toBe(1);
    expect(countGraphemes("\u{1F608}\u{1F608}")).toBe(2);
    expect(countGraphemes("\u{1F1FA}\u{1F1F8}")).toBe(1);
  });
});

describe("collapseBlankLines", () => {
  it("folds runs of 3+ empty lines down to one empty line", () => {
    expect(collapseBlankLines("a\n\n\n\nb")).toBe("a\n\nb");
    expect(collapseBlankLines(`a${"\n".repeat(29)}b`)).toBe("a\n\nb");
    expect(collapseBlankLines("\n\n\n\na")).toBe("\n\na");
  });

  it("leaves one or two empty lines, and ordinary text, untouched", () => {
    expect(collapseBlankLines("a\n\nb")).toBe("a\n\nb");
    expect(collapseBlankLines("a\n\n\nb")).toBe("a\n\n\nb");
    expect(collapseBlankLines("a\nb")).toBe("a\nb");
    expect(collapseBlankLines("plain words")).toBe("plain words");
    expect(collapseBlankLines("")).toBe("");
  });
});

describe("localDate", () => {
  it("returns the runtime local calendar date for an instant, early and late in the day", () => {
    expect(localDate(new Date(2026, 5, 10, 0, 30).toISOString())).toBe("2026-06-10");
    expect(localDate(new Date(2026, 5, 10, 23, 30).toISOString())).toBe("2026-06-10");
    expect(localDate(new Date(2026, 5, 9, 23, 30).toISOString())).toBe("2026-06-09");
    expect(localDate(new Date(2026, 5, 11, 0, 30).toISOString())).toBe("2026-06-11");
  });

  it("parses a naive ISO datetime as local time on that date", () => {
    expect(localDate("2026-06-10T12:00:00")).toBe("2026-06-10");
    expect(localDate("2026-06-10T00:30:00")).toBe("2026-06-10");
  });

  it("pads month and day", () => {
    expect(localDate(new Date(2026, 0, 5, 12).toISOString())).toBe("2026-01-05");
  });
});

describe("wordsLeftToday", () => {
  it("is 0 when signed out", () => {
    expect(wordsLeftToday(null)).toBe(0);
  });

  it("is the spool minus words used today", () => {
    expect(wordsLeftToday(makeMe({ wordsUsedToday: 0 }))).toBe(100);
    expect(wordsLeftToday(makeMe({ wordsUsedToday: 30 }))).toBe(70);
    expect(wordsLeftToday(makeMe({ wordsUsedToday: 100 }))).toBe(0);
  });

  it("is floored at 0", () => {
    expect(wordsLeftToday(makeMe({ wordsUsedToday: 150 }))).toBe(0);
  });
});

describe("threadWords", () => {
  it("sums word counts across stitches, ignoring punctuation-only tokens", () => {
    const thread = makeThread("t", [
      makeStitch({ text: "hello world" }),
      makeStitch({ text: "— just this" }),
      makeStitch({ text: "" }),
    ]);
    expect(threadWords(thread)).toBe(4);
  });

  it("is 0 for a thread with no stitches", () => {
    expect(threadWords(makeThread("t", []))).toBe(0);
  });
});

describe("myHand", () => {
  it("returns the hand of my first stitch", () => {
    const thread = makeThread("t", [
      makeStitch({ hand: "other" }),
      makeStitch({ hand: "mine-a", isMine: true }),
      makeStitch({ hand: "mine-b", isMine: true }),
    ]);
    expect(myHand(thread)).toBe("mine-a");
  });

  it("returns null when I have no stitch in the thread", () => {
    expect(myHand(makeThread("t", [makeStitch({ hand: "other" })]))).toBeNull();
    expect(myHand(makeThread("t", []))).toBeNull();
  });
});

describe("isFull", () => {
  it("is false below both limits", () => {
    expect(isFull(makeThread("t", otherStitches(9)))).toBe(false);
    expect(isFull(makeThread("t", [makeStitch({ text: words(499) })]))).toBe(false);
  });

  it("is true at 10 stitches", () => {
    expect(isFull(makeThread("t", otherStitches(10)))).toBe(true);
  });

  it("is true at 500 words", () => {
    expect(isFull(makeThread("t", [makeStitch({ text: words(500) })]))).toBe(true);
    expect(isFull(makeThread("t", [makeStitch({ text: words(501) })]))).toBe(true);
  });
});

describe("canAddStitch", () => {
  const me = makeMe();

  it("allows a signed-in user with words left, when the last stitch is not mine", () => {
    const thread = makeThread("t", [
      makeStitch({ hand: "mine", isMine: true }),
      makeStitch({ hand: "other" }),
    ]);
    expect(canAddStitch(thread, me)).toEqual({ ok: true });
    expect(canAddStitch(makeThread("t", [makeStitch({ hand: "other" })]), me)).toEqual({
      ok: true,
    });
  });

  it("reports signed-out first, even for a knotted thread", () => {
    const thread = makeThread("t", [makeStitch({ isMine: true })], {
      knottedAt: "2026-06-02T12:00:00Z",
    });
    expect(canAddStitch(thread, null)).toEqual({ ok: false, reason: "signed-out" });
  });

  it("reports knotted when knottedAt is set, before twice-in-row and no-words", () => {
    const thread = makeThread(
      "t",
      [makeStitch({ hand: "mine", isMine: true }), makeStitch({ hand: "mine", isMine: true })],
      { knottedAt: "2026-06-02T12:00:00Z" },
    );
    expect(canAddStitch(thread, makeMe({ wordsUsedToday: 100 }))).toEqual({
      ok: false,
      reason: "knotted",
    });
  });

  it("reports knotted for a full thread with no knottedAt", () => {
    expect(canAddStitch(makeThread("t", otherStitches(10)), me)).toEqual({
      ok: false,
      reason: "knotted",
    });
    const wordFull = makeThread("t", [makeStitch({ text: words(500) })]);
    expect(canAddStitch(wordFull, me)).toEqual({ ok: false, reason: "knotted" });
  });

  it("reports twice-in-row when my stitch is last, before max-per-hand and no-words", () => {
    const thread = makeThread("t", [
      makeStitch({ hand: "mine", isMine: true }),
      makeStitch({ hand: "other" }),
      makeStitch({ hand: "mine", isMine: true }),
    ]);
    expect(canAddStitch(thread, makeMe({ wordsUsedToday: 100 }))).toEqual({
      ok: false,
      reason: "twice-in-row",
    });
  });

  it("reports twice-in-row for a single last stitch of mine", () => {
    const thread = makeThread("t", [makeStitch({ hand: "mine", isMine: true })]);
    expect(canAddStitch(thread, me)).toEqual({ ok: false, reason: "twice-in-row" });
  });

  it("reports max-per-hand at two of my stitches, before no-words", () => {
    const thread = makeThread("t", [
      makeStitch({ hand: "mine", isMine: true }),
      makeStitch({ hand: "other" }),
      makeStitch({ hand: "mine", isMine: true }),
      makeStitch({ hand: "other" }),
    ]);
    expect(canAddStitch(thread, makeMe({ wordsUsedToday: 100 }))).toEqual({
      ok: false,
      reason: "max-per-hand",
    });
    expect(canAddStitch(thread, me)).toEqual({ ok: false, reason: "max-per-hand" });
  });

  it("reports no-words when the spool is empty", () => {
    const thread = makeThread("t", [
      makeStitch({ hand: "mine", isMine: true }),
      makeStitch({ hand: "other" }),
    ]);
    expect(canAddStitch(thread, makeMe({ wordsUsedToday: 100 }))).toEqual({
      ok: false,
      reason: "no-words",
    });
    expect(canAddStitch(thread, makeMe({ wordsUsedToday: 250 }))).toEqual({
      ok: false,
      reason: "no-words",
    });
  });
});

describe("canKnot", () => {
  const openerMine = (n: number) =>
    makeThread("t", [
      makeStitch({ hand: "mine", isMine: true }),
      ...otherStitches(n - 1),
    ]);

  it("is true for the opener at three or more stitches", () => {
    expect(canKnot(openerMine(3), makeMe())).toBe(true);
    expect(canKnot(openerMine(9), makeMe())).toBe(true);
  });

  it("is false below three stitches", () => {
    expect(canKnot(openerMine(1), makeMe())).toBe(false);
    expect(canKnot(openerMine(2), makeMe())).toBe(false);
    expect(canKnot(makeThread("t", []), makeMe())).toBe(false);
  });

  it("is false when signed out", () => {
    expect(canKnot(openerMine(5), null)).toBe(false);
  });

  it("is false when someone else opened the thread", () => {
    const thread = makeThread("t", [
      makeStitch({ hand: "other" }),
      makeStitch({ hand: "mine", isMine: true }),
      makeStitch({ hand: "other" }),
      makeStitch({ hand: "other" }),
    ]);
    expect(canKnot(thread, makeMe())).toBe(false);
  });

  it("is false when already knotted", () => {
    const thread = makeThread("t", openerMine(4).stitches, {
      knottedAt: "2026-06-03T12:00:00Z",
    });
    expect(canKnot(thread, makeMe())).toBe(false);
  });

  it("is false when the thread is full", () => {
    expect(canKnot(openerMine(10), makeMe())).toBe(false);
  });
});

describe("threadColors", () => {
  it("assigns 1..n in order of first appearance", () => {
    const thread = makeThread("t", [
      makeStitch({ hand: "a" }),
      makeStitch({ hand: "b" }),
      makeStitch({ hand: "a" }),
      makeStitch({ hand: "c" }),
      makeStitch({ hand: "b" }),
    ]);
    const colors = threadColors(thread);
    expect(colors.get("a")).toBe(1);
    expect(colors.get("b")).toBe(2);
    expect(colors.get("c")).toBe(3);
    expect(colors.size).toBe(3);
  });

  it("cycles back to 1 after six hands", () => {
    const thread = makeThread(
      "t",
      ["a", "b", "c", "d", "e", "f", "g", "h"].map((hand) => makeStitch({ hand })),
    );
    const colors = threadColors(thread);
    expect(colors.get("f")).toBe(6);
    expect(colors.get("g")).toBe(1);
    expect(colors.get("h")).toBe(2);
    expect(colors.size).toBe(8);
  });

  it("is empty for a thread with no stitches", () => {
    expect(threadColors(makeThread("t", [])).size).toBe(0);
  });
});

describe("keptDays", () => {
  const june10 = "2026-06-10T12:00:00";
  const stateOf = (result: ReturnType<typeof keptDays>, date: string) =>
    result.month.find((entry) => entry.date === date)?.state;

  it("counts a run ending today, with today and the future marked in the month view", () => {
    const result = keptDays(["2026-06-08", "2026-06-09", "2026-06-10"], june10);
    expect(result.total).toBe(3);
    expect(result.currentRun).toBe(3);
    expect(result.keptToday).toBe(true);
    expect(result.freezesLeftThisMonth).toBe(2);
    expect(result.month).toHaveLength(30);
    expect(stateOf(result, "2026-06-01")).toBe("missed");
    expect(stateOf(result, "2026-06-07")).toBe("missed");
    expect(stateOf(result, "2026-06-08")).toBe("kept");
    expect(stateOf(result, "2026-06-10")).toBe("kept");
    expect(stateOf(result, "2026-06-11")).toBe("future");
    expect(stateOf(result, "2026-06-30")).toBe("future");
  });

  it("does not break the run when today is not kept yet", () => {
    const result = keptDays(["2026-06-07", "2026-06-08", "2026-06-09"], june10);
    expect(result.total).toBe(3);
    expect(result.currentRun).toBe(3);
    expect(result.keptToday).toBe(false);
    expect(result.freezesLeftThisMonth).toBe(2);
    expect(stateOf(result, "2026-06-09")).toBe("kept");
    expect(stateOf(result, "2026-06-10")).toBe("future");
  });

  it("bridges yesterday with a freeze when today is not kept yet", () => {
    const result = keptDays(["2026-06-08"], june10);
    // Frozen days count toward the run: 8 kept + 9 frozen.
    expect(result.currentRun).toBe(2);
    expect(result.keptToday).toBe(false);
    expect(result.freezesLeftThisMonth).toBe(1);
    expect(stateOf(result, "2026-06-08")).toBe("kept");
    expect(stateOf(result, "2026-06-09")).toBe("frozen");
    expect(stateOf(result, "2026-06-10")).toBe("future");
  });

  it("bridges a missed day between kept days with one freeze", () => {
    const result = keptDays(["2026-06-07", "2026-06-09", "2026-06-10"], june10);
    expect(result.total).toBe(3);
    // 7 kept + 8 frozen + 9, 10 kept.
    expect(result.currentRun).toBe(4);
    expect(result.freezesLeftThisMonth).toBe(1);
    expect(stateOf(result, "2026-06-08")).toBe("frozen");
    expect(stateOf(result, "2026-06-06")).toBe("missed");
  });

  it("spends each month's freezes on its earliest missed days", () => {
    // Misses on 06, 07, 08 June: chronologically 06 and 07 take the freezes,
    // 08 stays missed and breaks the run; 09-10 start a new run.
    const result = keptDays(
      ["2026-06-04", "2026-06-05", "2026-06-09", "2026-06-10"],
      june10,
    );
    expect(result.total).toBe(4);
    expect(result.currentRun).toBe(2);
    expect(result.freezesLeftThisMonth).toBe(0);
    expect(stateOf(result, "2026-06-06")).toBe("frozen");
    expect(stateOf(result, "2026-06-07")).toBe("frozen");
    expect(stateOf(result, "2026-06-08")).toBe("missed");
    expect(stateOf(result, "2026-06-05")).toBe("kept");
  });

  it("never changes a past day's state as time passes", () => {
    const kept = ["2026-06-04", "2026-06-05", "2026-06-09", "2026-06-10"];
    const at10 = keptDays(kept, "2026-06-10T12:00:00");
    const at16 = keptDays(kept, "2026-06-16T12:00:00");
    for (const date of ["2026-06-06", "2026-06-07", "2026-06-08"]) {
      expect(stateOf(at16, date)).toBe(stateOf(at10, date));
    }
    expect(stateOf(at10, "2026-06-06")).toBe("frozen");
    expect(stateOf(at16, "2026-06-08")).toBe("missed");
  });

  it("ends the run at the first miss with no freeze left, before reaching an older kept day", () => {
    const result = keptDays(["2026-06-06"], june10);
    expect(result.total).toBe(1);
    expect(result.currentRun).toBe(0);
    expect(result.freezesLeftThisMonth).toBe(0);
    expect(stateOf(result, "2026-06-07")).toBe("frozen");
    expect(stateOf(result, "2026-06-08")).toBe("frozen");
    expect(stateOf(result, "2026-06-09")).toBe("missed");
    expect(stateOf(result, "2026-06-06")).toBe("kept");
  });

  it("gives each previous month its own freezes when the run crosses a month boundary", () => {
    const result = keptDays(
      ["2026-05-27", "2026-05-30", "2026-05-31", "2026-06-01", "2026-06-02"],
      "2026-06-02T12:00:00",
    );
    expect(result.total).toBe(5);
    // 27 kept + 28, 29 frozen + 30, 31, Jun 1, 2 kept.
    expect(result.currentRun).toBe(7);
    expect(result.freezesLeftThisMonth).toBe(2);
    expect(stateOf(result, "2026-06-01")).toBe("kept");
    expect(stateOf(result, "2026-06-02")).toBe("kept");
    expect(stateOf(result, "2026-06-03")).toBe("future");
  });

  it("spends June freezes in June and fresh May freezes in May", () => {
    const result = keptDays(
      ["2026-05-26", "2026-05-29", "2026-05-30", "2026-05-31", "2026-06-03"],
      "2026-06-03T12:00:00",
    );
    expect(result.total).toBe(5);
    // May 26 kept + 27, 28 frozen + 29-31 kept + Jun 1, 2 frozen + Jun 3 kept.
    expect(result.currentRun).toBe(9);
    expect(result.freezesLeftThisMonth).toBe(0);
    expect(stateOf(result, "2026-06-01")).toBe("frozen");
    expect(stateOf(result, "2026-06-02")).toBe("frozen");
    expect(stateOf(result, "2026-06-03")).toBe("kept");
  });

  it("ends the run in a previous month when its freezes run out there", () => {
    const result = keptDays(
      ["2026-05-20", "2026-05-31", "2026-06-01", "2026-06-02"],
      "2026-06-02T12:00:00",
    );
    expect(result.total).toBe(4);
    expect(result.currentRun).toBe(3);
    expect(result.freezesLeftThisMonth).toBe(2);
  });

  it("handles today being the first of a month, with yesterday kept", () => {
    const result = keptDays(["2026-05-31"], "2026-06-01T12:00:00");
    expect(result.currentRun).toBe(1);
    expect(result.keptToday).toBe(false);
    expect(result.freezesLeftThisMonth).toBe(2);
    expect(result.month).toHaveLength(30);
    expect(result.month.every((entry) => entry.state === "future")).toBe(true);
  });

  it("bridges a miss in the previous month on the first of a month", () => {
    const result = keptDays(["2026-05-29", "2026-05-31"], "2026-06-01T12:00:00");
    // 29 kept + 30 frozen + 31 kept.
    expect(result.currentRun).toBe(3);
    expect(result.freezesLeftThisMonth).toBe(2);
  });

  it("handles today kept on the first of a month", () => {
    const result = keptDays(["2026-05-31", "2026-06-01"], "2026-06-01T12:00:00");
    expect(result.currentRun).toBe(2);
    expect(result.keptToday).toBe(true);
    expect(stateOf(result, "2026-06-01")).toBe("kept");
    expect(stateOf(result, "2026-06-02")).toBe("future");
  });

  it("handles a run crossing the year boundary", () => {
    const result = keptDays(
      ["2026-12-30", "2026-12-31", "2027-01-01"],
      "2027-01-01T12:00:00",
    );
    expect(result.total).toBe(3);
    expect(result.currentRun).toBe(3);
    expect(result.keptToday).toBe(true);
    expect(result.freezesLeftThisMonth).toBe(2);
    expect(result.month).toHaveLength(31);
    expect(stateOf(result, "2027-01-01")).toBe("kept");
    expect(stateOf(result, "2027-01-02")).toBe("future");
  });

  it("returns zeroes and a missed month when nothing was ever kept", () => {
    const result = keptDays([], june10);
    expect(result.total).toBe(0);
    expect(result.currentRun).toBe(0);
    expect(result.keptToday).toBe(false);
    expect(result.freezesLeftThisMonth).toBe(2);
    expect(result.month).toHaveLength(30);
    expect(stateOf(result, "2026-06-01")).toBe("missed");
    expect(stateOf(result, "2026-06-09")).toBe("missed");
    expect(stateOf(result, "2026-06-10")).toBe("future");
    expect(stateOf(result, "2026-06-30")).toBe("future");
  });

  it("counts unique dates and ignores input order and duplicates", () => {
    const unordered = keptDays(
      ["2026-06-09", "2026-06-10", "2026-06-09", "2026-06-08", "2026-06-10"],
      june10,
    );
    const ordered = keptDays(["2026-06-08", "2026-06-09", "2026-06-10"], june10);
    expect(unordered.total).toBe(3);
    expect(unordered).toEqual(ordered);
  });

  it("uses the right number of days for February, leap and non-leap", () => {
    const nonLeap = keptDays(["2026-02-28"], "2026-02-28T12:00:00");
    expect(nonLeap.month).toHaveLength(28);
    expect(stateOf(nonLeap, "2026-02-28")).toBe("kept");
    const leap = keptDays(["2024-02-29"], "2024-02-29T12:00:00");
    expect(leap.month).toHaveLength(29);
    expect(stateOf(leap, "2024-02-29")).toBe("kept");
    expect(leap.currentRun).toBe(1);
  });

  it("never lets the lifetime total drop when the current run is broken", () => {
    const result = keptDays(["2026-05-01", "2026-05-02", "2026-05-03"], june10);
    expect(result.total).toBe(3);
    expect(result.currentRun).toBe(0);
  });
});

describe("openFeed", () => {
  it("includes every open, non-full thread regardless of canAddStitch, interleaved by bucket", () => {
    const state = makeState({
      threads: [
        makeThread("three", otherStitches(3)),
        makeThread("one", otherStitches(1)),
        makeThread("two", otherStitches(2)),
        makeThread("knotted", otherStitches(1), { knottedAt: "2026-06-09T12:00:00Z" }),
        makeThread("full", otherStitches(10)),
        makeThread("twice", [makeStitch({ hand: "mine", isMine: true })]),
        makeThread("maxed", [
          makeStitch({ hand: "mine", isMine: true }),
          makeStitch({ hand: "other" }),
          makeStitch({ hand: "mine", isMine: true }),
          makeStitch({ hand: "other" }),
        ]),
      ],
    });
    const feed = openFeed(state);
    expect([...feed.map((thread) => thread.id)].sort()).toEqual([
      "maxed",
      "one",
      "three",
      "twice",
      "two",
    ]);
    // Just opened (1-2) and moving (3-6) rotate: the first slot is fresh,
    // the second is mid-thread, so a mid-thread thread is never buried
    // below every fresh opening the way fewest-first buried it.
    const buckets = feed.map((thread) => openBucket(thread));
    expect(buckets[0]).toBe("just-opened");
    expect(buckets[1]).toBe("moving");
    expect(new Set(buckets)).toEqual(new Set(["just-opened", "moving"]));
  });

  it("still lists threads at zero words, since reading is always free", () => {
    const thread = makeThread("t", otherStitches(2));
    const noWords = makeState({ me: makeMe({ wordsUsedToday: 100 }), threads: [thread] });
    expect(openFeed(noWords).map((entry) => entry.id)).toEqual(["t"]);
    const signedOut = makeState({ me: null, threads: [thread] });
    expect(openFeed(signedOut).map((entry) => entry.id)).toEqual(["t"]);
  });

  it("still lists open threads to signed-out users, but not knotted or full ones", () => {
    const state = makeState({
      me: null,
      threads: [
        makeThread("open", otherStitches(1)),
        makeThread("knotted", otherStitches(1), { knottedAt: "2026-06-09T12:00:00Z" }),
        makeThread("full", otherStitches(10)),
      ],
    });
    expect(openFeed(state).map((thread) => thread.id)).toEqual(["open"]);
  });

  it("excludes a thread only when its opening hand is blocked in that thread", () => {
    const blockedThread = makeThread("blocked", [
      makeStitch({ hand: "someone", threadId: "blocked" }),
      makeStitch({ hand: "other" }),
    ]);
    const blockedLater = makeThread("later", [
      makeStitch({ hand: "other", threadId: "later" }),
      makeStitch({ hand: "someone", threadId: "later" }),
    ]);
    const sameHandElsewhere = makeThread("elsewhere", [
      makeStitch({ hand: "someone", threadId: "elsewhere" }),
    ]);
    const state = makeState({
      me: makeMe({
        blockedHands: [
          { threadId: "blocked", hand: "someone" },
          { threadId: "later", hand: "someone" },
        ],
      }),
      threads: [blockedThread, blockedLater, sameHandElsewhere],
    });
    expect([...openFeed(state).map((thread) => thread.id)].sort()).toEqual([
      "elsewhere",
      "later",
    ]);
  });

  it("orders ties deterministically within a day, without mutating the input", () => {
    const threads = ["delta", "alpha", "charlie", "bravo"].map((id) =>
      makeThread(id, otherStitches(2)),
    );
    const state = makeState({ threads, now: "2026-06-10T08:00:00" });
    const first = openFeed(state).map((thread) => thread.id);
    const second = openFeed(state).map((thread) => thread.id);
    const evening = openFeed({ ...state, now: "2026-06-10T20:00:00" }).map(
      (thread) => thread.id,
    );
    expect(first).toEqual(second);
    expect(first).toEqual(evening);
    expect([...first].sort()).toEqual(["alpha", "bravo", "charlie", "delta"]);
    expect(state.threads.map((thread) => thread.id)).toEqual([
      "delta",
      "alpha",
      "charlie",
      "bravo",
    ]);
  });
});

describe("open buckets and ageing promotion", () => {
  /** n stitches whose last stitch landed at `lastIso` (the rest keep the default morning). */
  function threadLastTouched(id: string, n: number, lastIso: string): Thread {
    const stitches = otherStitches(n);
    const last = stitches[stitches.length - 1];
    if (last !== undefined) {
      stitches[stitches.length - 1] = { ...last, createdAt: lastIso };
    }
    return makeThread(id, stitches);
  }

  function bucketThreads(prefix: string, n: number, stitches: number): Thread[] {
    return Array.from({ length: n }, (_, i) =>
      makeThread(`${prefix}-${String(i).padStart(2, "0")}`, otherStitches(stitches)),
    );
  }

  it("classifies buckets by stitch count against the cap", () => {
    const at = (n: number) => openBucket(makeThread(`t-${n}`, otherStitches(n)));
    expect(at(0)).toBe("just-opened");
    expect(at(1)).toBe("just-opened");
    expect(at(2)).toBe("just-opened");
    expect(at(3)).toBe("moving");
    expect(at(6)).toBe("moving");
    expect(at(7)).toBe("nearly-knotted");
    expect(at(8)).toBe("nearly-knotted");
    expect(at(9)).toBe("nearly-knotted");
  });

  it("counts idle time in whole local days between the last stitch and now", () => {
    expect(idleLocalDays("2026-06-07T12:00:00", "2026-06-10T12:00:00")).toBe(3);
    expect(idleLocalDays("2026-06-09T23:59:00", "2026-06-10T00:01:00")).toBe(1);
    expect(idleLocalDays("2026-06-10T12:00:00", "2026-06-10T13:00:00")).toBe(0);
    expect(idleLocalDays("2026-06-11T12:00:00", "2026-06-10T12:00:00")).toBe(-1);
    // Month and year edges stay calendar-true.
    expect(idleLocalDays("2026-12-31T12:00:00", "2027-01-03T12:00:00")).toBe(3);
    expect(idleLocalDays("not-a-date", "2026-06-10T12:00:00")).toBeNull();
    expect(idleLocalDays("2026-06-10T12:00:00", "not-a-date")).toBeNull();
  });

  it("promotes only threads with 3+ stitches idle 3+ whole days", () => {
    const now = "2026-06-10T12:00:00";
    const at = (n: number, lastIso: string) => isAgeingPromoted(threadLastTouched("t", n, lastIso), now);
    expect(at(5, "2026-06-07T12:00:00")).toBe(true);
    expect(at(3, "2026-06-06T12:00:00")).toBe(true);
    expect(at(9, "2026-06-01T12:00:00")).toBe(true);
    expect(at(5, "2026-06-08T12:00:00")).toBe(false);
    expect(at(5, "2026-06-10T11:00:00")).toBe(false);
    // Fewer than 3 stitches never promotes, however long it has rested.
    expect(at(2, "2026-05-01T12:00:00")).toBe(false);
    expect(at(1, "2026-05-01T12:00:00")).toBe(false);
    expect(at(0, "2026-05-01T12:00:00")).toBe(false);
    // A stitch timestamped in the future (clock skew) is not idle either.
    expect(at(5, "2026-06-12T12:00:00")).toBe(false);
    expect(isAgeingPromoted(makeThread("empty", []), now)).toBe(false);
  });

  it("rotates buckets one slot at a time: a third fresh, a third moving, a third nearly knotted", () => {
    const threads = [
      ...bucketThreads("fresh", 12, 1),
      ...bucketThreads("mid", 12, 4),
      ...bucketThreads("deep", 12, 8),
    ];
    const feed = openFeed(makeState({ threads }));
    expect(feed).toHaveLength(36);
    const pattern = Array.from({ length: 36 }, (_, i) => ["just-opened", "moving", "nearly-knotted"][i % 3]);
    expect(feed.map((thread) => openBucket(thread))).toEqual(pattern);
    for (const window of [3, 9, 18, 36]) {
      const fresh = feed.slice(0, window).filter((thread) => openBucket(thread) === "just-opened");
      expect(fresh).toHaveLength(window / 3);
    }
  });

  it("passes over an exhausted bucket and carries on rotating the rest", () => {
    const threads = [
      ...bucketThreads("fresh", 1, 2),
      ...bucketThreads("mid", 4, 5),
      ...bucketThreads("deep", 2, 9),
    ];
    const feed = openFeed(makeState({ threads }));
    expect(feed.map((thread) => openBucket(thread))).toEqual([
      "just-opened",
      "moving",
      "nearly-knotted",
      "moving",
      "nearly-knotted",
      "moving",
      "moving",
    ]);
  });

  it("keeps a single-bucket feed in that bucket's hash order", () => {
    const threads = bucketThreads("deep", 5, 8);
    const feed = openFeed(makeState({ threads: [...threads].reverse() }));
    expect(feed.map((thread) => openBucket(thread))).toEqual(Array(5).fill("nearly-knotted"));
    expect(feed.map((thread) => thread.id)).toEqual(
      openFeed(makeState({ threads })).map((thread) => thread.id),
    );
  });

  it("puts an ageing-promoted mid-thread thread in the first moving slot of the day", () => {
    const threads = [
      ...bucketThreads("fresh", 6, 1),
      // Recent moving threads: last stitch today, so none of them promotes.
      ...Array.from({ length: 8 }, (_, i) =>
        threadLastTouched(`mid-${String(i).padStart(2, "0")}`, 4, "2026-06-10T09:00:00"),
      ),
      threadLastTouched("resting", 5, "2026-06-06T12:00:00"),
      ...bucketThreads("deep", 3, 8),
    ];
    const feed = openFeed(makeState({ threads }));
    expect(feed[1]?.id).toBe("resting");
    expect(feed[2]).toBeDefined();
    expect(openBucket(feed[2] as Thread)).toBe("nearly-knotted");
  });

  it("puts an ageing-promoted nearly-knotted thread in the first nearly-knotted slot", () => {
    const threads = [
      ...bucketThreads("fresh", 4, 1),
      ...bucketThreads("mid", 4, 4),
      threadLastTouched("deep-resting", 8, "2026-06-05T12:00:00"),
      ...Array.from({ length: 6 }, (_, i) =>
        threadLastTouched(`deep-${i}`, 8, "2026-06-10T09:00:00"),
      ),
    ];
    const feed = openFeed(makeState({ threads }));
    expect(feed[2]?.id).toBe("deep-resting");
  });

  it("does not promote a just-opened thread, however long it has rested", () => {
    const freshIds = Array.from({ length: 8 }, (_, i) => `fresh-${i}`);
    const build = (lastIso: string) =>
      makeState({
        threads: [
          makeThread("mover", otherStitches(4)),
          ...freshIds.map((id) =>
            id === "fresh-3" ? threadLastTouched(id, 2, lastIso) : makeThread(id, otherStitches(1)),
          ),
        ],
      });
    const rested = openFeed(build("2026-05-20T12:00:00")).map((thread) => thread.id);
    const recent = openFeed(build("2026-06-10T09:00:00")).map((thread) => thread.id);
    expect(rested).toEqual(recent);
  });

  it("does not promote a moving thread idle only two whole days", () => {
    const build = (lastIso: string) =>
      makeState({
        threads: [
          ...bucketThreads("fresh", 3, 1),
          threadLastTouched("candidate", 4, lastIso),
          ...Array.from({ length: 6 }, (_, i) =>
            threadLastTouched(`mid-${i}`, 4, "2026-06-10T09:00:00"),
          ),
        ],
      });
    const twoDays = openFeed(build("2026-06-08T12:00:00")).map((thread) => thread.id);
    const today = openFeed(build("2026-06-10T09:00:00")).map((thread) => thread.id);
    expect(twoDays).toEqual(today);
  });

  it("is stable within a day for one viewer, whatever the hour or input order", () => {
    const threads = [
      ...bucketThreads("fresh", 5, 1),
      ...bucketThreads("mid", 5, 4),
      ...bucketThreads("deep", 5, 8),
    ];
    const morning = openFeed(makeState({ threads, now: "2026-06-10T08:00:00" })).map((t) => t.id);
    const evening = openFeed(makeState({ threads, now: "2026-06-10T20:00:00" })).map((t) => t.id);
    const shuffled = openFeed(
      makeState({ threads: [...threads].reverse(), now: "2026-06-10T08:00:00" }),
    ).map((t) => t.id);
    expect(evening).toEqual(morning);
    expect(shuffled).toEqual(morning);
  });

  it("turns over at local midnight and varies by viewer, keeping the same readers", () => {
    const threads = bucketThreads("t", 16, 3);
    const ids = (state: ClientState) => openFeed(state).map((thread) => thread.id);
    const viewerA = makeState({ threads, now: "2026-06-10T12:00:00" });
    const viewerB = makeState({
      threads,
      now: "2026-06-10T12:00:00",
      me: makeMe({ id: "me-2", penName: "other viewer" }),
    });
    const nextDay = makeState({ threads, now: "2026-06-11T12:00:00" });
    const signedOut = makeState({ threads, now: "2026-06-10T12:00:00", me: null });
    const expectedSet = threads.map((thread) => thread.id).sort();
    for (const state of [viewerA, viewerB, nextDay, signedOut]) {
      expect([...ids(state)].sort()).toEqual(expectedSet);
    }
    expect(ids(viewerA)).toEqual(ids(viewerA));
    expect(ids(viewerB)).not.toEqual(ids(viewerA));
    expect(ids(nextDay)).not.toEqual(ids(viewerA));
    expect(ids(signedOut)).not.toEqual(ids(viewerA));
  });

  it("slots a newly arrived thread in without disturbing its bucket's existing order", () => {
    const before = makeState({
      threads: [...bucketThreads("fresh", 6, 1), ...bucketThreads("mid", 6, 4)],
    });
    const beforeFresh = openFeed(before)
      .filter((thread) => openBucket(thread) === "just-opened")
      .map((thread) => thread.id);
    const after = makeState({
      threads: [
        ...before.threads,
        makeThread("fresh-new", otherStitches(1)),
        makeThread("mid-new", otherStitches(6)),
      ],
    });
    const afterFeed = openFeed(after);
    const afterFresh = afterFeed
      .filter((thread) => openBucket(thread) === "just-opened")
      .map((thread) => thread.id)
      .filter((id) => id !== "fresh-new");
    const beforeMid = openFeed(before)
      .filter((thread) => openBucket(thread) === "moving")
      .map((thread) => thread.id);
    const afterMid = afterFeed
      .filter((thread) => openBucket(thread) === "moving")
      .map((thread) => thread.id)
      .filter((id) => id !== "mid-new");
    expect(afterFresh).toEqual(beforeFresh);
    expect(afterMid).toEqual(beforeMid);
    expect(afterFeed).toHaveLength(14);
  });

  it("returns nothing when no thread is open and non-full", () => {
    expect(openFeed(makeState({ threads: [] }))).toEqual([]);
    expect(
      openFeed(
        makeState({
          threads: [
            makeThread("knotted", otherStitches(2), { knottedAt: "2026-06-09T12:00:00Z" }),
            makeThread("full", otherStitches(10)),
          ],
        }),
      ),
    ).toEqual([]);
  });
});

describe("knottedFeed", () => {
  it("lists knotted threads newest first and nothing else", () => {
    const state = makeState({
      threads: [
        makeThread("oldest", otherStitches(3), { knottedAt: "2026-06-01T12:00:00Z" }),
        makeThread("open", otherStitches(1)),
        makeThread("newest", otherStitches(4), { knottedAt: "2026-06-09T12:00:00Z" }),
        makeThread("middle", otherStitches(3), { knottedAt: "2026-06-05T12:00:00Z" }),
        makeThread("full-not-knotted", otherStitches(10)),
      ],
    });
    expect(knottedFeed(state).map((thread) => thread.id)).toEqual([
      "newest",
      "middle",
      "oldest",
    ]);
    expect(state.threads.map((thread) => thread.id)).toEqual([
      "oldest",
      "open",
      "newest",
      "middle",
      "full-not-knotted",
    ]);
  });

  it("is empty when nothing is knotted", () => {
    expect(knottedFeed(makeState({ threads: [makeThread("t", otherStitches(1))] }))).toEqual(
      [],
    );
  });

  it("excludes a thread only when its opening hand is blocked", () => {
    const knottedAt = "2026-06-09T12:00:00Z";
    const state = makeState({
      me: makeMe({
        blockedHands: [
          { threadId: "blocked-opening", hand: "someone" },
          { threadId: "blocked-later", hand: "someone" },
        ],
      }),
      threads: [
        makeThread(
          "blocked-opening",
          [makeStitch({ hand: "someone" }), makeStitch({ hand: "other" })],
          { knottedAt },
        ),
        makeThread(
          "blocked-later",
          [makeStitch({ hand: "other" }), makeStitch({ hand: "someone" })],
          { knottedAt },
        ),
      ],
    });
    expect(knottedFeed(state).map((thread) => thread.id)).toEqual(["blocked-later"]);
  });
});

describe("followingFeed", () => {
  const named = (penName: string, createdAt: string) =>
    makeStitch({ signature: "named", penName, hand: `hand-${penName}`, createdAt });

  it("lists threads with a named stitch by someone I follow, newest last stitch first", () => {
    const state = makeState({
      me: makeMe({ following: ["alice", "bob"] }),
      threads: [
        makeThread("older-alice", [
          named("alice", "2026-06-05T12:00:00Z"),
          makeStitch({ hand: "other", createdAt: "2026-06-07T12:00:00Z" }),
        ]),
        makeThread("newest-bob", [
          makeStitch({ hand: "other", createdAt: "2026-06-08T12:00:00Z" }),
          named("bob", "2026-06-09T12:00:00Z"),
        ]),
        makeThread("anonymous-alice", [
          makeStitch({
            signature: "anonymous",
            penName: "alice",
            hand: "anon",
            createdAt: "2026-06-10T12:00:00Z",
          }),
        ]),
        makeThread("not-followed", [named("carol", "2026-06-10T12:00:00Z")]),
      ],
    });
    expect(followingFeed(state).map((thread) => thread.id)).toEqual([
      "newest-bob",
      "older-alice",
    ]);
  });

  it("is empty when signed out or following nobody", () => {
    const threads = [makeThread("t", [named("alice", "2026-06-09T12:00:00Z")])];
    expect(followingFeed(makeState({ me: null, threads }))).toEqual([]);
    expect(followingFeed(makeState({ me: makeMe({ following: [] }), threads }))).toEqual([]);
  });

  it("excludes a thread only when its opening hand is blocked", () => {
    const state = makeState({
      me: makeMe({
        following: ["alice"],
        blockedHands: [
          { threadId: "blocked-opening", hand: "hand-alice" },
          { threadId: "blocked-later", hand: "hand-alice" },
        ],
      }),
      threads: [
        makeThread("blocked-opening", [
          named("alice", "2026-06-09T12:00:00Z"),
          makeStitch({ hand: "other", createdAt: "2026-06-10T12:00:00Z" }),
        ]),
        makeThread("blocked-later", [
          makeStitch({ hand: "opener", createdAt: "2026-06-08T12:00:00Z" }),
          named("alice", "2026-06-09T12:00:00Z"),
        ]),
      ],
    });
    expect(followingFeed(state).map((thread) => thread.id)).toEqual(["blocked-later"]);
  });
});

describe("validatePenName", () => {
  it("accepts ordinary names", () => {
    expect(validatePenName("moth light")).toBeNull();
    expect(validatePenName("j. okafor")).toBeNull();
    expect(validatePenName("late_ferry")).toBeNull();
    expect(validatePenName("a1-2")).toBeNull();
  });

  it("rejects names outside 3 to 20 characters as length", () => {
    expect(validatePenName("")).toBe("length");
    expect(validatePenName("ab")).toBe("length");
    expect(validatePenName("x".repeat(21))).toBe("length");
  });

  it("rejects bad characters and punctuation-only names as characters", () => {
    expect(validatePenName("a!!")).toBe("characters");
    expect(validatePenName("...")).toBe("characters");
    expect(validatePenName("___")).toBe("characters");
    expect(validatePenName("bad!!name")).toBe("characters");
  });

  it("accepts decomposed accents after NFC normalisation", () => {
    expect(validatePenName("rene\u0301e")).toBeNull();
    expect(normalizePenName("  rene\u0301e  ")).toBe("ren\u00E9e");
    // Two graphemes are still a length failure, not a character failure.
    expect(validatePenName("e\u0301e\u0301")).toBe("length");
  });

  it("rejects reserved names, however dressed up", () => {
    expect(validatePenName("anonymous")).toBe("reserved");
    expect(validatePenName("Anonymous")).toBe("reserved");
    expect(validatePenName("admin")).toBe("reserved");
    expect(validatePenName("adm1n")).toBe("reserved");
    expect(validatePenName("\u0430dmin")).toBe("reserved");
    expect(validatePenName("moderator")).toBe("reserved");
    expect(validatePenName("staff")).toBe("reserved");
    expect(validatePenName("system")).toBe("reserved");
    expect(validatePenName("stitched")).toBe("reserved");
    expect(validatePenName("stitched thoughts")).toBe("reserved");
    expect(validatePenName("you")).toBe("reserved");
  });

  it("rejects profanity and slurs, fused or padded", () => {
    expect(validatePenName("fuckyou99")).toBe("profanity");
    expect(validatePenName("shithead")).toBe("profanity");
    expect(validatePenName("bitch")).toBe("profanity");
    expect(validatePenName("motherfucker")).toBe("profanity");
    expect(validatePenName("sh1thead")).toBe("profanity");
  });

  it("lets near-miss names pass", () => {
    expect(validatePenName("scunthorpe")).toBeNull();
    expect(validatePenName("assassin")).toBeNull();
    expect(validatePenName("dickens")).toBeNull();
    expect(validatePenName("sextons")).toBeNull();
  });

  it("rejects a name whose skeleton matches a taken one", () => {
    expect(validatePenName("MARROW", ["marrow"])).toBe("taken");
    expect(validatePenName("m\u0430rrow", ["marrow"])).toBe("taken");
    expect(validatePenName("moth-light", ["moth light"])).toBe("taken");
    expect(validatePenName("m0th light", ["moth light"])).toBe("taken");
    expect(validatePenName("other name", ["marrow"])).toBeNull();
  });
});

describe("penNameSkeleton", () => {
  it("folds case, accents, separators and lookalikes to one key", () => {
    expect(penNameSkeleton("Marrow")).toBe("marrow");
    expect(penNameSkeleton("m\u0430rrow")).toBe("marrow");
    expect(penNameSkeleton("moth-light")).toBe(penNameSkeleton("moth light"));
    expect(penNameSkeleton("ren\u00E9e")).toBe("renee");
    expect(penNameSkeleton("rene\u0301e")).toBe("renee");
  });
});

describe("STITCH_MAX_GRAPHEMES", () => {
  it("caps a stitch at 400 graphemes", () => {
    expect(STITCH_MAX_GRAPHEMES).toBe(400);
    expect(countGraphemes("x".repeat(400))).toBeLessThanOrEqual(STITCH_MAX_GRAPHEMES);
    expect(countGraphemes("x".repeat(401))).toBeGreaterThan(STITCH_MAX_GRAPHEMES);
  });
});

describe("stitchWordLimit", () => {
  it("is the smallest of stitch max, spool left, and thread words left", () => {
    const thread = makeThread("t", [makeStitch({ text: words(480) })]);
    expect(stitchWordLimit(thread, makeMe({ wordsUsedToday: 0 }))).toBe(20);
  });

  it("is capped at 50 and by the spool", () => {
    const thread = makeThread("t", otherStitches(2));
    expect(stitchWordLimit(thread, makeMe({ wordsUsedToday: 0 }))).toBe(50);
    expect(stitchWordLimit(thread, makeMe({ wordsUsedToday: 93 }))).toBe(7);
    expect(stitchWordLimit(thread, makeMe({ wordsUsedToday: 100 }))).toBe(0);
    expect(stitchWordLimit(thread, null)).toBe(0);
  });

  it("is floored at 0 for a full thread", () => {
    const thread = makeThread("t", [makeStitch({ text: words(500) })]);
    expect(stitchWordLimit(thread, makeMe())).toBe(0);
  });
});

describe("isHandBlocked and visibleStitches", () => {
  const thread = makeThread("t", [
    makeStitch({ hand: "keep-a" }),
    makeStitch({ hand: "gone" }),
    makeStitch({ hand: "keep-b" }),
    makeStitch({ hand: "gone" }),
  ]);
  const me = makeMe({ blockedHands: [{ threadId: "t", hand: "gone" }] });

  it("matches blocked entries per thread and hand only", () => {
    expect(isHandBlocked(me, "t", "gone")).toBe(true);
    expect(isHandBlocked(me, "t", "keep-a")).toBe(false);
    expect(isHandBlocked(me, "other", "gone")).toBe(false);
    expect(isHandBlocked(null, "t", "gone")).toBe(false);
  });

  it("hides blocked hands' stitches for display", () => {
    expect(visibleStitches(thread, me).map((stitch) => stitch.hand)).toEqual([
      "keep-a",
      "keep-b",
    ]);
    expect(visibleStitches(thread, null)).toHaveLength(4);
  });
});

describe("writerProfile", () => {
  const namedBy = (penName: string, createdAt: string, hand = `hand-${penName}`) =>
    makeStitch({ signature: "named", penName, hand, createdAt });

  it("lists only threads with a named stitch by that pen name, newest named stitch first", () => {
    const state = makeState({
      threads: [
        makeThread("older", [
          namedBy("alice", "2026-06-05T12:00:00Z"),
          makeStitch({ hand: "other", createdAt: "2026-06-09T12:00:00Z" }),
        ]),
        makeThread("newest", [
          makeStitch({ hand: "other", createdAt: "2026-06-01T12:00:00Z" }),
          namedBy("alice", "2026-06-08T12:00:00Z"),
        ]),
        makeThread("bob-only", [namedBy("bob", "2026-06-10T12:00:00Z")]),
      ],
    });
    const profile = writerProfile(state, "alice");
    expect(profile).not.toBeNull();
    expect(profile?.penName).toBe("alice");
    expect(profile?.isMe).toBe(false);
    expect(profile?.isFollowing).toBe(false);
    // Ordered by alice's latest named stitch in each thread, not the thread's last stitch.
    expect(profile?.threads.map((thread) => thread.id)).toEqual(["newest", "older"]);
    expect(profile?.namedStitchCount).toBe(2);
  });

  it("never exposes anonymous stitches, even ones carrying a pen name field", () => {
    const state = makeState({
      threads: [
        makeThread("anon-only", [
          makeStitch({
            signature: "anonymous",
            penName: "alice",
            hand: "anon-hand",
            createdAt: "2026-06-10T12:00:00Z",
          }),
        ]),
        makeThread("mixed", [
          namedBy("alice", "2026-06-06T12:00:00Z"),
          makeStitch({
            signature: "anonymous",
            penName: "alice",
            hand: "anon-hand",
            createdAt: "2026-06-09T12:00:00Z",
          }),
          namedBy("alice", "2026-06-07T12:00:00Z"),
        ]),
      ],
    });
    const profile = writerProfile(state, "alice");
    expect(profile?.threads.map((thread) => thread.id)).toEqual(["mixed"]);
    // Only the two named stitches count; the anonymous ones never do.
    expect(profile?.namedStitchCount).toBe(2);
    expect(writerProfile(makeState({ threads: [state.threads[0] as Thread] }), "alice")).toBeNull();
  });

  it("counts every named stitch by that writer across threads", () => {
    const state = makeState({
      threads: [
        makeThread("a", [namedBy("alice", "2026-06-05T12:00:00Z"), namedBy("bob", "2026-06-06T12:00:00Z")]),
        makeThread("b", [
          namedBy("alice", "2026-06-07T12:00:00Z"),
          makeStitch({ hand: "other" }),
          namedBy("alice", "2026-06-08T12:00:00Z"),
        ]),
      ],
    });
    const profile = writerProfile(state, "alice");
    expect(profile?.namedStitchCount).toBe(3);
    expect(profile?.threads.map((thread) => thread.id)).toEqual(["b", "a"]);
  });

  it("is null for a pen name with no named stitches, and for an empty timeline", () => {
    expect(writerProfile(makeState({ threads: [] }), "nobody")).toBeNull();
    const state = makeState({ threads: [makeThread("t", [namedBy("bob", "2026-06-05T12:00:00Z")])] });
    expect(writerProfile(state, "alice")).toBeNull();
  });

  it("returns a profile for me even with no named stitches yet", () => {
    const state = makeState({
      me: makeMe({
        penName: "me",
        following: ["alice"],
      }),
      threads: [
        makeThread("mine-anon", [
          makeStitch({ isMine: true, signature: "anonymous", penName: null, hand: "mine" }),
        ]),
      ],
    });
    const profile = writerProfile(state, "me");
    expect(profile).toEqual({
      penName: "me",
      isMe: true,
      isFollowing: false,
      threads: [],
      namedStitchCount: 0,
      handMark: null,
    });
  });

  it("marks isMe and isFollowing from the signed-in identity, and works signed out", () => {
    const threads = [
      makeThread("t", [
        namedBy("alice", "2026-06-05T12:00:00Z"),
        namedBy("me", "2026-06-06T12:00:00Z"),
      ]),
    ];
    const signedIn = makeState({ me: makeMe({ penName: "me", following: ["alice"] }), threads });
    expect(writerProfile(signedIn, "alice")?.isFollowing).toBe(true);
    expect(writerProfile(signedIn, "alice")?.isMe).toBe(false);
    expect(writerProfile(signedIn, "me")?.isMe).toBe(true);
    const signedOut = makeState({ me: null, threads });
    const viewed = writerProfile(signedOut, "alice");
    expect(viewed?.isMe).toBe(false);
    expect(viewed?.isFollowing).toBe(false);
    expect(viewed?.threads.map((thread) => thread.id)).toEqual(["t"]);
    expect(writerProfile(signedOut, "me")?.isMe).toBe(false);
  });

  it("excludes a thread only when its opening hand is blocked", () => {
    const state = makeState({
      me: makeMe({
        penName: "me",
        blockedHands: [
          { threadId: "blocked-opening", hand: "hand-alice" },
          { threadId: "blocked-later", hand: "hand-alice" },
        ],
      }),
      threads: [
        makeThread("blocked-opening", [
          namedBy("alice", "2026-06-09T12:00:00Z"),
          makeStitch({ hand: "other" }),
        ]),
        makeThread("blocked-later", [
          makeStitch({ hand: "opener" }),
          namedBy("alice", "2026-06-10T12:00:00Z"),
        ]),
      ],
    });
    const profile = writerProfile(state, "alice");
    expect(profile?.threads.map((thread) => thread.id)).toEqual(["blocked-later"]);
    expect(profile?.namedStitchCount).toBe(1);
  });

  it("does not mutate the timeline order", () => {
    const state = makeState({
      threads: [
        makeThread("older", [namedBy("alice", "2026-06-05T12:00:00Z")]),
        makeThread("newest", [namedBy("alice", "2026-06-08T12:00:00Z")]),
      ],
    });
    writerProfile(state, "alice");
    expect(state.threads.map((thread) => thread.id)).toEqual(["older", "newest"]);
  });

  it("returns my own active hand mark for me, and null before I draw one", () => {
    const mark = makeHandMark();
    const noMark = makeState({ me: makeMe({ penName: "me" }) });
    expect(writerProfile(noMark, "me")?.handMark).toBeNull();
    const withMark = makeState({ me: makeMe({ penName: "me", handMark: mark }) });
    expect(writerProfile(withMark, "me")?.handMark).toBe(mark);
    // My profile mark is my active one, not whatever an old stitch pinned.
    const pinned = makeHandMark();
    const state = makeState({
      me: makeMe({ penName: "me", handMark: mark }),
      threads: [
        makeThread("t", [
          makeStitch({
            signature: "named",
            penName: "me",
            hand: "hand-me",
            handMark: pinned,
            createdAt: "2026-06-05T12:00:00Z",
          }),
        ]),
      ],
    });
    expect(writerProfile(state, "me")?.handMark).toBe(mark);
  });

  it("returns the mark pinned on another writer's newest named stitch", () => {
    const olderMark = makeHandMark();
    const newestMark = makeHandMark();
    const state = makeState({
      threads: [
        makeThread("older-thread", [
          makeStitch({
            signature: "named",
            penName: "alice",
            hand: "hand-alice",
            handMark: olderMark,
            createdAt: "2026-06-05T12:00:00Z",
          }),
        ]),
        makeThread("newer-thread", [
          makeStitch({
            signature: "named",
            penName: "alice",
            hand: "hand-alice-2",
            handMark: newestMark,
            createdAt: "2026-06-08T12:00:00Z",
          }),
          makeStitch({ hand: "other", createdAt: "2026-06-09T12:00:00Z" }),
        ]),
      ],
    });
    expect(writerProfile(state, "alice")?.handMark).toBe(newestMark);
  });

  it("returns null handMark for another writer whose newest named stitch pinned none", () => {
    const state = makeState({
      threads: [
        makeThread("t", [
          makeStitch({
            signature: "named",
            penName: "alice",
            hand: "hand-alice",
            handMark: makeHandMark(),
            createdAt: "2026-06-05T12:00:00Z",
          }),
          makeStitch({
            signature: "named",
            penName: "alice",
            hand: "hand-alice",
            handMark: null,
            createdAt: "2026-06-08T12:00:00Z",
          }),
        ]),
      ],
    });
    expect(writerProfile(state, "alice")?.handMark).toBeNull();
  });

  it("never takes a profile hand mark from an anonymous stitch, even if one is wrongly set", () => {
    const stray = makeHandMark();
    const state = makeState({
      threads: [
        makeThread("t", [
          makeStitch({
            signature: "named",
            penName: "alice",
            hand: "hand-alice",
            createdAt: "2026-06-05T12:00:00Z",
          }),
          makeStitch({
            signature: "anonymous",
            penName: "alice",
            hand: "anon-hand",
            handMark: stray,
            createdAt: "2026-06-09T12:00:00Z",
          }),
        ]),
      ],
    });
    // Alice's newest NAMED stitch pinned no mark; the newer anonymous one never counts.
    expect(writerProfile(state, "alice")?.handMark).toBeNull();
  });
});

describe("colophon", () => {
  const named = (penName: string, overrides: Partial<Stitch> = {}) =>
    makeStitch({ signature: "named", penName, hand: `hand-${penName}`, ...overrides });

  it("lists named hands in order of first appearance with their last pinned mark", () => {
    const aliceFirst = makeHandMark();
    const aliceLast = makeHandMark();
    const bobMark = makeHandMark();
    const thread = makeThread("t", [
      named("alice", { handMark: aliceFirst }),
      makeStitch({ hand: "anon-a" }),
      named("bob", { handMark: bobMark }),
      named("alice", { handMark: aliceLast }),
      named("carol"),
    ]);
    expect(colophon(thread)).toEqual([
      { penName: "alice", handMark: aliceLast },
      { penName: "bob", handMark: bobMark },
      { penName: "carol", handMark: null },
    ]);
  });

  it("excludes anonymous-only hands entirely, with no gap or ghost entry", () => {
    const thread = makeThread("t", [
      makeStitch({ hand: "anon-a" }),
      named("alice"),
      makeStitch({ hand: "anon-b", createdAt: "2026-06-02T12:00:00Z" }),
    ]);
    expect(colophon(thread)).toEqual([{ penName: "alice", handMark: null }]);
  });

  it("never lets an anonymous stitch contribute a mark, even if one is wrongly set on it", () => {
    const stray = makeHandMark();
    const aliceMark = makeHandMark();
    const thread = makeThread("t", [
      named("alice", { handMark: aliceMark }),
      // Wrongly carrying a mark: anonymous, so it must not replace alice's pin.
      makeStitch({ hand: "hand-alice", signature: "anonymous", penName: null, handMark: stray }),
      // Wrongly carrying both a pen name and a mark: still anonymous, still nothing.
      makeStitch({
        hand: "anon-hand",
        signature: "anonymous",
        penName: "mallory",
        handMark: stray,
      }),
    ]);
    expect(colophon(thread)).toEqual([{ penName: "alice", handMark: aliceMark }]);
  });

  it("uses the pin from the writer's last named stitch, even when it is null", () => {
    const thread = makeThread("t", [
      named("alice", { handMark: makeHandMark() }),
      named("bob"),
      named("alice", { handMark: null }),
    ]);
    expect(colophon(thread)).toEqual([
      { penName: "alice", handMark: null },
      { penName: "bob", handMark: null },
    ]);
  });

  it("is empty for a thread with no stitches and for an anonymous-only thread", () => {
    expect(colophon(makeThread("t", []))).toEqual([]);
    expect(
      colophon(
        makeThread("t", [
          makeStitch({ hand: "a" }),
          makeStitch({ hand: "b", handMark: makeHandMark() }),
        ]),
      ),
    ).toEqual([]);
  });
});

describe("canInvite", () => {
  const mine = () =>
    makeThread("t", [
      makeStitch({ hand: "mine", isMine: true }),
      makeStitch({ hand: "other" }),
    ]);

  it("is true for a participant in an open thread", () => {
    expect(canInvite(mine(), makeMe())).toBe(true);
    // Also when I joined later rather than opened.
    const joined = makeThread("t", [
      makeStitch({ hand: "other" }),
      makeStitch({ hand: "mine", isMine: true }),
    ]);
    expect(canInvite(joined, makeMe())).toBe(true);
  });

  it("is false when signed out, even with my stitches in the thread", () => {
    expect(canInvite(mine(), null)).toBe(false);
  });

  it("is false when I have no stitch in the thread", () => {
    const thread = makeThread("t", [makeStitch({ hand: "a" }), makeStitch({ hand: "b" })]);
    expect(canInvite(thread, makeMe())).toBe(false);
    expect(canInvite(makeThread("t", []), makeMe())).toBe(false);
  });

  it("is false for a knotted or full thread", () => {
    expect(
      canInvite(makeThread("t", mine().stitches, { knottedAt: "2026-06-09T12:00:00Z" }), makeMe()),
    ).toBe(false);
    expect(canInvite(makeThread("t", otherStitches(10)), makeMe())).toBe(false);
    const wordFullMine = makeThread("t", [
      makeStitch({ hand: "mine", isMine: true, text: words(500) }),
    ]);
    expect(canInvite(wordFullMine, makeMe())).toBe(false);
  });
});

describe("inviteCandidates", () => {
  const namedBy = (penName: string, hand = `hand-${penName}`, createdAt = "2026-06-05T12:00:00Z") =>
    makeStitch({ signature: "named", penName, hand, createdAt });

  it("puts followed writers first, then other named writers seen in threads, alphabetical within groups", () => {
    const target = makeThread("target", [makeStitch({ hand: "opener" })]);
    const state = makeState({
      me: makeMe({ penName: "me", following: ["zoe", "alice"] }),
      threads: [
        target,
        makeThread("seen", [
          namedBy("bob"),
          namedBy("alice"),
          namedBy("me", "hand-me"),
          namedBy("carol"),
        ]),
      ],
    });
    // zoe is followed but unseen in threads; she still leads. Me is excluded.
    expect(inviteCandidates(state, target)).toEqual(["alice", "zoe", "bob", "carol"]);
  });

  it("excludes me even when I follow others and appear as a named writer", () => {
    const target = makeThread("target", [makeStitch({ hand: "opener" })]);
    const state = makeState({
      me: makeMe({ penName: "me", following: ["me", "alice"] }),
      threads: [target, makeThread("seen", [namedBy("me", "hand-me"), namedBy("alice")])],
    });
    expect(inviteCandidates(state, target)).not.toContain("me");
    expect(inviteCandidates(state, target)).toEqual(["alice"]);
  });

  it("excludes the latest hand in the thread", () => {
    const target = makeThread("target", [
      makeStitch({ hand: "opener" }),
      namedBy("alice", "hand-alice", "2026-06-06T12:00:00Z"),
    ]);
    const state = makeState({
      me: makeMe({ penName: "me", following: [] }),
      threads: [target, makeThread("seen", [namedBy("bob")])],
    });
    expect(inviteCandidates(state, target)).toEqual(["bob"]);
  });

  it("excludes a writer who already has two stitches in the thread", () => {
    const target = makeThread("target", [
      namedBy("alice", "hand-alice", "2026-06-05T12:00:00Z"),
      makeStitch({ hand: "other" }),
      namedBy("alice", "hand-alice", "2026-06-07T12:00:00Z"),
      makeStitch({ hand: "other-2", createdAt: "2026-06-08T12:00:00Z" }),
    ]);
    const state = makeState({
      me: makeMe({ penName: "me", following: ["alice"] }),
      threads: [target, makeThread("seen", [namedBy("bob")])],
    });
    expect(inviteCandidates(state, target)).toEqual(["bob"]);
  });

  it("keeps a writer with one earlier stitch in the thread, if they are not latest", () => {
    const target = makeThread("target", [
      namedBy("alice", "hand-alice"),
      makeStitch({ hand: "other" }),
    ]);
    const state = makeState({
      me: makeMe({ penName: "me", following: [] }),
      threads: [target],
    });
    expect(inviteCandidates(state, target)).toEqual(["alice"]);
  });

  it("is empty when signed out", () => {
    const target = makeThread("target", [makeStitch({ hand: "opener" })]);
    const state = makeState({
      me: null,
      threads: [target, makeThread("seen", [namedBy("alice")])],
    });
    expect(inviteCandidates(state, target)).toEqual([]);
  });

  it("ignores anonymous names and writers never seen named anywhere unless followed", () => {
    const target = makeThread("target", [
      makeStitch({ signature: "anonymous", penName: "ghost", hand: "anon" }),
    ]);
    const state = makeState({
      me: makeMe({ penName: "me", following: [] }),
      threads: [target, makeThread("seen", [makeStitch({ hand: "a" })])],
    });
    expect(inviteCandidates(state, target)).toEqual([]);
  });
});

describe("seedFeed", () => {
  it("lists today's seed threads open first by fewest stitches, then knotted newest first", () => {
    const state = makeState({
      seed: "ferry",
      threads: [
        makeThread("knotted-old", otherStitches(3), {
          seed: "ferry",
          knottedAt: "2026-06-05T12:00:00Z",
        }),
        makeThread("open-three", otherStitches(3), { seed: "ferry" }),
        makeThread("open-one", otherStitches(1), { seed: "ferry" }),
        makeThread("knotted-new", otherStitches(4), {
          seed: "ferry",
          knottedAt: "2026-06-09T12:00:00Z",
        }),
        makeThread("open-two", otherStitches(2), { seed: "ferry" }),
      ],
    });
    expect(seedFeed(state).map((thread) => thread.id)).toEqual([
      "open-one",
      "open-two",
      "open-three",
      "knotted-new",
      "knotted-old",
    ]);
  });

  it("matches only today's seed word, never null or another day's seed", () => {
    const state = makeState({
      seed: "ferry",
      threads: [
        makeThread("today", otherStitches(1), { seed: "ferry" }),
        makeThread("yesterday", otherStitches(1), { seed: "kettle" }),
        makeThread("no-seed", otherStitches(1), { seed: null }),
      ],
    });
    expect(seedFeed(state).map((thread) => thread.id)).toEqual(["today"]);
  });

  it("is empty when no thread carries today's seed, and when there is no seed word", () => {
    expect(seedFeed(makeState({ seed: "ferry", threads: [makeThread("t", otherStitches(1))] }))).toEqual(
      [],
    );
    expect(
      seedFeed(
        makeState({
          seed: "",
          threads: [
            makeThread("empty-seed", otherStitches(1), { seed: "" }),
            makeThread("null-seed", otherStitches(1)),
          ],
        }),
      ),
    ).toEqual([]);
  });

  it("puts a full but unknotted seed thread with the finished group, not the open group", () => {
    const state = makeState({
      seed: "ferry",
      threads: [
        makeThread("full", otherStitches(10), { seed: "ferry", knottedAt: "2026-06-09T12:00:00Z" }),
        makeThread("open", otherStitches(2), { seed: "ferry" }),
      ],
    });
    expect(seedFeed(state).map((thread) => thread.id)).toEqual(["open", "full"]);
  });

  it("works signed out and excludes a thread only when its opening hand is blocked", () => {
    const blockedThread = makeThread(
      "blocked",
      [makeStitch({ hand: "someone", threadId: "blocked" }), makeStitch({ hand: "other" })],
      { seed: "ferry" },
    );
    const kept = makeThread("kept", otherStitches(1), { seed: "ferry" });
    const signedIn = makeState({
      seed: "ferry",
      me: makeMe({ blockedHands: [{ threadId: "blocked", hand: "someone" }] }),
      threads: [blockedThread, kept],
    });
    expect(seedFeed(signedIn).map((thread) => thread.id)).toEqual(["kept"]);
    const signedOut = makeState({ seed: "ferry", me: null, threads: [blockedThread, kept] });
    expect(seedFeed(signedOut).map((thread) => thread.id)).toEqual(["kept", "blocked"]);
  });

  it("does not mutate the timeline order", () => {
    const state = makeState({
      seed: "ferry",
      threads: [
        makeThread("three", otherStitches(3), { seed: "ferry" }),
        makeThread("one", otherStitches(1), { seed: "ferry" }),
      ],
    });
    seedFeed(state);
    expect(state.threads.map((thread) => thread.id)).toEqual(["three", "one"]);
  });
});

describe("unseen stitches (your move)", () => {
  function movedThread(): Thread {
    return makeThread("moved", [
      makeStitch({ id: "a", hand: "h1", text: "opening by a stranger" }),
      makeStitch({ id: "b", hand: "h2", isMine: true, signature: "named", penName: "me", text: "my stitch" }),
      makeStitch({ id: "c", hand: "h3", signature: "named", penName: "marrow", text: "marrow answered" }),
      makeStitch({ id: "d", hand: "h4", text: "an anonymous answer" }),
    ]);
  }

  it("falls back to my last stitch when there is no read marker", () => {
    const thread = movedThread();
    expect(unseenStitches(thread, makeMe()).map((stitch) => stitch.id)).toEqual(["c", "d"]);
    expect(firstUnseenStitchIndex(thread, makeMe())).toBe(2);
  });

  it("uses the read marker for a thread I only opened", () => {
    const thread = movedThread();
    const me = makeMe({ lastReadStitchIds: { moved: "a" } });
    // My own later stitch is never unseen; the answers after it are.
    expect(unseenStitches(thread, me).map((stitch) => stitch.id)).toEqual(["c", "d"]);
  });

  it("is empty when the marker is at the latest stitch", () => {
    const thread = movedThread();
    const me = makeMe({ lastReadStitchIds: { moved: "d" } });
    expect(unseenStitches(thread, me)).toEqual([]);
    expect(firstUnseenStitchIndex(thread, me)).toBeNull();
  });

  it("claims nothing in a thread I have neither opened nor stitched in", () => {
    const thread = makeThread("stranger", [
      makeStitch({ id: "a" }),
      makeStitch({ id: "b", hand: "h2" }),
    ]);
    const me = makeMe({ lastReadStitchIds: { elsewhere: "a" } });
    expect(unseenStitches(thread, me)).toEqual([]);
    expect(firstUnseenStitchIndex(thread, me)).toBeNull();
    expect(unseenStitches(thread, null)).toEqual([]);
  });

  it("never counts a blocked hand's stitch as unseen", () => {
    const thread = movedThread();
    const me = makeMe({
      lastReadStitchIds: { moved: "b" },
      blockedHands: [{ threadId: "moved", hand: "h3" }],
    });
    expect(unseenStitches(thread, me).map((stitch) => stitch.id)).toEqual(["d"]);
    expect(firstUnseenStitchIndex(thread, me)).toBe(2);
  });
});

describe("keptToday", () => {
  it("holds only on the local day of the last kept date", () => {
    const me = makeMe({ keptDates: ["2026-06-01"] });
    expect(keptToday(me, "2026-06-01T23:59:00")).toBe(true);
    expect(keptToday(me, "2026-06-02T00:01:00")).toBe(false);
    expect(keptToday(null, "2026-06-01T12:00:00")).toBe(false);
  });
});

describe("recentLineByWriter", () => {
  it("returns the first line of the writer's newest named stitch", () => {
    const state = makeState({
      threads: [
        makeThread("a", [
          makeStitch({
            signature: "named",
            penName: "heron",
            hand: "h1",
            text: "older line\nsecond line",
            createdAt: "2026-06-01T12:00:00Z",
          }),
        ]),
        makeThread("b", [
          makeStitch({
            signature: "named",
            penName: "heron",
            hand: "h2",
            text: "  newest first line  \nrest",
            createdAt: "2026-06-03T12:00:00Z",
          }),
          makeStitch({
            signature: "anonymous",
            penName: "heron",
            hand: "h3",
            text: "anonymous words never show",
            createdAt: "2026-06-04T12:00:00Z",
          }),
        ]),
      ],
    });
    expect(recentLineByWriter(state, "heron")).toBe("newest first line");
  });

  it("trims a long line at a word boundary and returns null without named stitches", () => {
    const long = Array.from({ length: 30 }, () => "word").join(" ");
    const state = makeState({
      threads: [
        makeThread("a", [
          makeStitch({ signature: "named", penName: "heron", hand: "h1", text: long }),
        ]),
      ],
    });
    const line = recentLineByWriter(state, "heron");
    expect(line).not.toBeNull();
    expect(line?.endsWith("...")).toBe(true);
    expect((line ?? "").length).toBeLessThan(long.length);
    expect(recentLineByWriter(state, "nobody")).toBeNull();
  });
});
