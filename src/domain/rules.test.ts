process.env.TZ = "America/New_York";

import { describe, expect, it } from "vitest";
import type { ClientState, HandMark, Me, Stitch, Thread } from "./types";
import {
  COMMON_LANGUAGES,
  STITCH_MAX_GRAPHEMES,
  THREAD_MAX_STITCHES,
  browserReadLanguages,
  LIMITS,
  canAddStitch,
  canInvite,
  canKnot,
  canSplitFrom,
  cardSliceCount,
  cardSnippet,
  childrenMap,
  collapseBlankLines,
  colophon,
  countForText,
  countGraphemes,
  countWords,
  dailyDoors,
  defaultStrand,
  deriveStrands,
  descendantStitches,
  dailyLineIndex,
  dailyLineShard,
  detectLanguage,
  feedCardForThread,
  followingFeed,
  firstUnseenStitchIndex,
  hasForbiddenControls,
  highlightRanges,
  inReaderLanguages,
  inviteCandidates,
  isFull,
  isHandBlocked,
  keptDays,
  keptToday,
  idleLocalDays,
  isAgeingPromoted,
  knottedFeed,
  languageName,
  localDate,
  myHand,
  myStats,
  normalizePenName,
  normalizeProfileNote,
  normalizeReadLanguages,
  profileNoteProblem,
  normalizeTag,
  openBucket,
  openFeed,
  parentIdOf,
  parseSearch,
  penNameSkeleton,
  primaryLanguageSubtag,
  publicStats,
  recentLineByWriter,
  seedFeed,
  seedPlacement,
  sharedPrefixLength,
  spoolLeftToday,
  strandDepth,
  strandOf,
  strandPaths,
  stitchWordLimit,
  threadColors,
  threadUnits,
  threadWords,
  tokenMatchScore,
  trigramSimilarity,
  unitForText,
  unseenStitches,
  validatePenName,
  validateTags,
  validateTitle,
  visibleStitches,
  wordsLeftToday,
  writerProfile,
  DEFAULT_EMAIL_PREFERENCES,
  LIFECYCLE_STREAMS,
  emailStreamGranted,
} from "./rules";

let stitchSeq = 0;

function makeStitch(overrides: Partial<Stitch> = {}): Stitch {
  stitchSeq += 1;
  return {
    id: `stitch-${stitchSeq}`,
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

function makeThread(id: string, stitches: Stitch[], overrides: Partial<Thread> = {}): Thread {
  // Strands (ST0): stitches made without an explicit parent continue
  // the previous one (the linear chain existing tests mean); the
  // strand projection derives from the result unless overridden.
  const chained = stitches.map((stitch, index) =>
    index === 0 || stitch.parentStitchId !== null
      ? stitch
      : { ...stitch, parentStitchId: stitches[index - 1]?.id ?? null },
  );
  const knottedAt = overrides.knottedAt ?? null;
  return {
    id,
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
    stitches: chained,
    ...overrides,
    strands: overrides.strands ?? deriveStrands({ stitches: chained, knottedAt }),
  };
}

function makeMe(overrides: Partial<Me> = {}): Me {
  return {
    id: "me-1",
    penName: "me",
    keptDates: [],
    wordsUsedToday: 0,
    claimed: true,
    spoolByUnit: { word: 0, char: 0 },
    lastSignature: null,
    following: [],
    keeps: [],
    readLanguages: [],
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
    readLanguages: [],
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
    expect(THREAD_MAX_STITCHES).toBe(8);
    expect(isFull(makeThread("t", otherStitches(7)))).toBe(false);
    expect(isFull(makeThread("t", [makeStitch({ text: words(499) })]))).toBe(false);
  });

  it("is true at 8 stitches", () => {
    expect(isFull(makeThread("t", otherStitches(8)))).toBe(true);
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
    expect(canKnot(openerMine(7), makeMe())).toBe(true);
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
    expect(at(4)).toBe("moving");
    expect(at(5)).toBe("nearly-knotted");
    expect(at(6)).toBe("nearly-knotted");
    expect(at(7)).toBe("nearly-knotted");
    expect(at(8)).toBe("nearly-knotted");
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
    expect(at(4, "2026-06-07T12:00:00")).toBe(true);
    expect(at(3, "2026-06-06T12:00:00")).toBe(true);
    expect(at(7, "2026-06-01T12:00:00")).toBe(true);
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
      ...bucketThreads("deep", 12, 7),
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
      ...bucketThreads("mid", 4, 4),
      ...bucketThreads("deep", 2, 7),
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
    const threads = bucketThreads("deep", 5, 7);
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
      threadLastTouched("resting", 4, "2026-06-06T12:00:00"),
      ...bucketThreads("deep", 3, 7),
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
      threadLastTouched("deep-resting", 7, "2026-06-05T12:00:00"),
      ...Array.from({ length: 6 }, (_, i) =>
        threadLastTouched(`deep-${i}`, 7, "2026-06-10T09:00:00"),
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
      ...bucketThreads("deep", 5, 7),
    ];
    const morning = openFeed(makeState({ threads, now: "2026-06-10T08:00:00" })).map((t) => t.id);
    const evening = openFeed(makeState({ threads, now: "2026-06-10T20:00:00" })).map((t) => t.id);
    const shuffled = openFeed(
      makeState({ threads: [...threads].reverse(), now: "2026-06-10T08:00:00" }),
    ).map((t) => t.id);
    expect(evening).toEqual(morning);
    expect(shuffled).toEqual(morning);
  });

  it("turns over at local midnight and varies by rotation secret, never by viewer (F20)", () => {
    const threads = bucketThreads("t", 16, 3);
    const ids = (state: ClientState) => openFeed(state).map((thread) => thread.id);
    const viewerA = makeState({
      threads,
      now: "2026-06-10T12:00:00",
      feedRotationKey: "secret-day-one",
    });
    const viewerB = makeState({
      threads,
      now: "2026-06-10T12:00:00",
      feedRotationKey: "secret-day-one",
      me: makeMe({ id: "me-2", penName: "other viewer" }),
    });
    const otherSecret = makeState({
      threads,
      now: "2026-06-10T12:00:00",
      feedRotationKey: "secret-day-two",
    });
    const nextDay = makeState({
      threads,
      now: "2026-06-11T12:00:00",
      feedRotationKey: "secret-day-one",
    });
    const signedOut = makeState({
      threads,
      now: "2026-06-10T12:00:00",
      me: null,
      feedRotationKey: "secret-day-one",
    });
    const expectedSet = threads.map((thread) => thread.id).sort();
    for (const state of [viewerA, viewerB, otherSecret, nextDay, signedOut]) {
      expect([...ids(state)].sort()).toEqual(expectedSet);
    }
    expect(ids(viewerA)).toEqual(ids(viewerA));
    // The reader's identity takes no part: another viewer (or signed
    // out) under the same daily secret sees the same order, so an
    // observed feed order cannot be dictionary-matched to a pen name.
    expect(ids(viewerB)).toEqual(ids(viewerA));
    expect(ids(signedOut)).toEqual(ids(viewerA));
    // A different secret, or the next day, turns the order over.
    expect(ids(otherSecret)).not.toEqual(ids(viewerA));
    expect(ids(nextDay)).not.toEqual(ids(viewerA));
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
        makeThread("mid-new", otherStitches(4)),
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

  it("folds Greek lookalikes (omicron, alpha) onto their Latin twins", () => {
    expect(penNameSkeleton("m\u03BFth")).toBe("moth");
    expect(penNameSkeleton("\u03B1lpha")).toBe(penNameSkeleton("alpha"));
    expect(validatePenName("m\u03BFth", ["moth"])).toBe("taken");
    expect(validatePenName("m\u0430rrow", ["marrow"])).toBe("taken");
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
      profileNote: null,
      publicStats: null,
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

// --- round 3: tags, language, quiet counts, search helpers ---

describe("normalizeTag and validateTags", () => {
  it("normalises case, spacing, hyphens and a leading hash", () => {
    expect(normalizeTag("  Night  Bus ")).toBe("night bus");
    expect(normalizeTag("#Sea-Wall")).toBe("sea-wall");
    expect(normalizeTag("a--b")).toBe("a-b");
    expect(normalizeTag("--x--")).toBe("x");
    expect(normalizeTag("Café")).toBe("café");
    expect(normalizeTag("route 66")).toBe("route 66");
  });

  it("returns null for empty, over-long or symbol-bearing tags", () => {
    expect(normalizeTag("")).toBeNull();
    expect(normalizeTag("   ")).toBeNull();
    expect(normalizeTag("#")).toBeNull();
    expect(normalizeTag("x".repeat(25))).toBeNull();
    expect(normalizeTag("bad!tag")).toBeNull();
    expect(normalizeTag("under_score")).toBeNull();
    expect(normalizeTag("a.b")).toBeNull();
  });

  it("accepts a normalised tag in NFC form and rejects decomposed input", () => {
    expect(normalizeTag("café")).toBe("café");
    expect(validateTags(["café"])).toEqual({ ok: true });
    expect(validateTags(["café"])).toEqual({ ok: false, reason: "invalid-tag" });
  });

  it("validates count, strict form and duplicates", () => {
    expect(validateTags([])).toEqual({ ok: true });
    expect(validateTags(["a", "b-c d", "e"])).toEqual({ ok: true });
    expect(validateTags(["a", "b", "c", "d"])).toEqual({ ok: false, reason: "too-many" });
    expect(validateTags(["Night"])).toEqual({ ok: false, reason: "invalid-tag" });
    expect(validateTags(["#night"])).toEqual({ ok: false, reason: "invalid-tag" });
    expect(validateTags(["a", "a"])).toEqual({ ok: false, reason: "duplicate" });
  });
});

describe("detectLanguage", () => {
  // One natural sample per supported language, each 15–50 words by the
  // segmenter (CJK included), so detection is proved at stitch length.
  const samples: Record<string, string> = {
    en: "The ferry leaves the harbour before dawn and the gulls settle on the railing while the crew stack crates of fish below deck and an old woman buys bread for her sister",
    es: "La casa de mi abuela huele a pan recién hecho y café cuando llegamos con las maletas mojadas por la lluvia de la noche; ella pone la mesa sin decir nada y nos mira",
    fr: "Nous avons laissé les valises dans le couloir et nous sommes entrés dans la cuisine où la soupe de ma mère attendait sur la table depuis le matin",
    pt: "Deixamos as malas no corredor e entramos na cozinha onde a sopa da minha mãe estava sobre a mesa desde manhã, com o cheiro do pão quente no ar",
    de: "Wir haben die Koffer im Flur gelassen und sind in die Küche gegangen, wo die Suppe meiner Mutter seit dem Morgen auf dem Tisch stand und nach Brot roch",
    it: "Abbiamo lasciato le valigie nel corridoio e siamo entrati in cucina dove la zuppa di mia madre aspettava sulla tavola dalla mattina con il profumo del pane caldo",
    nl: "We hebben de koffers in de gang gelaten en zijn de keuken binnengegaan waar de soep van mijn moeder sinds de ochtend op tafel stond en naar brood rook",
    ca: "Nosaltres hem deixat les maletes al passadís i també hem entrat a la cuina perquè la sopa de la meva mare ens esperava sobre la taula des del matí",
    zh: "渡轮在黎明前离开港口，海鸥落在栏杆上，船员在甲板下堆放鱼箱，一位老妇人给姐姐买了面包放在篮子里",
    ja: "フェリーは夜明け前に港を出て、カモメが手すりに止まり、船員は甲板の下に魚の箱を積み、老婦人は姉のためにパンを買って籠に入れた",
    ko: "페리는 새벽 전에 항구를 떠나고 갈매기가 난간에 앉으며 선원들은 갑판 아래에 생선 상자를 쌓고 할머니는 언니를 위해 빵을 사서 바구니에 넣었다",
    ru: "Паром покидает гавань перед рассветом, чайки садятся на перила, команда складывает ящики с рыбой под палубой, а пожилая женщина покупает хлеб для своей сестры",
    uk: "Паром покидає гавань перед світанком, чайки сідають на перила, команда складає ящики з рибою під палубою, а літня жінка купує хліб для своєї сестри",
    fa: "کشتی پیش از سپیده‌دم بندر را ترک می‌کند، مرغ‌های دریایی روی نرده‌ها می‌نشینند، خدمه جعبه‌های ماهی را زیر عرشه می‌چینند و زن سالخورده‌ای برای خواهرش از بازار نزدیک خانه نان می‌خرد",
    ur: "کشتی صبح سے پہلے بندرگاہ چھوڑتی ہے، سمندری پرندے ریلنگ پر بیٹھتے ہیں، عملہ ڈیک کے نیچے مچھلی کے بکسے رکھتا ہے، اور ایک بوڑھی عورت اپنی بہن کے لیے قریب کے بازار سے روٹی خریدتی ہے",
    el: "Το πλοίο φεύγει από το λιμάνι πριν την αυγή, οι γλάροι κάθονται στα κάγκελα, το πλήρωμα στοιβάζει κιβώτια με ψάρια κάτω από το κατάστρωμα και μια ηλικιωμένη γυναίκα αγοράζει ψωμί για την αδελφή της",
    ar: "تغادر العبارة الميناء قبل الفجر، وتستقر النوارس على الدرابزين، ويكدّس الطاقم صناديق السمك تحت السطح، وتشتري امرأة مسنة الخبز لأختها في السوق القريب من البيت",
    he: "המעבורת עוזבת את הנמל לפני עלות השחר, השחפים מתיישבים על המעקה, הצוות מערם ארגזי דגים מתחת לסיפון, ואישה זקנה קונה לחם לאחותה בשוק הקרוב לבית",
    hi: "नौका सुबह से पहले बंदरगाह छोड़ती है, सीगल रेलिंग पर बैठते हैं, चालक दल डेक के नीचे मछली के बक्से रखता है, और एक बूढ़ी औरत अपनी बहन के लिए बाज़ार से रोटी खरीदती है",
    th: "เรือเฟอร์รี่ออกจากท่าเรือก่อนรุ่งสาง นกนางนวลเกาะอยู่บนราวเรือ ลูกเรือเรียงลังปลาไว้ใต้ดาดฟ้า และหญิงชรากำลังซื้อขนมปังให้พี่สาวของเธอที่ตลาดใกล้บ้าน",
  };

  it("detects each supported language from a short natural sample", () => {
    for (const [lang, text] of Object.entries(samples)) {
      const words = countWords(text);
      expect(words, `${lang} sample word count`).toBeGreaterThanOrEqual(15);
      expect(words, `${lang} sample word count`).toBeLessThanOrEqual(50);
      expect(detectLanguage(text), `${lang} sample`).toBe(lang);
    }
  });

  it("lets the majority script win in mixed-script text", () => {
    expect(
      detectLanguage("The ferry leaves before dawn and she said 船が出る前に while stacking crates below deck with the crew"),
    ).toBe("en");
    expect(
      detectLanguage("フェリーは夜明け前に港を出て、船員は甲板の下に魚の箱を積み、彼女は姉のために買ったパンを籠に入れた"),
    ).toBe("ja");
    expect(
      detectLanguage("Dejamos las maletas en el pasillo y entramos en la cocina donde la sopa de mi madre esperaba sobre la mesa desde la mañana con un olor a bread and butter"),
    ).toBe("es");
  });

  it("returns und when there is nothing to go on", () => {
    expect(detectLanguage("")).toBe("und");
    expect(detectLanguage("   ")).toBe("und");
    expect(detectLanguage("123 456")).toBe("und");
    expect(detectLanguage("?!...")).toBe("und");
  });

  it("tells scripts shared by several languages apart by their own cues (code#9)", () => {
    // Kana anywhere is Japanese, Hangul Korean, Han alone Chinese — even
    // in a word or two of pure script.
    expect(detectLanguage("あい")).toBe("ja");
    // Han with no kana is Chinese by the same rule, however Japanese
    // the word looks; one kana syllable is enough to read Japanese.
    expect(detectLanguage("窓辺")).toBe("zh");
    expect(detectLanguage("窓辺に")).toBe("ja");
    expect(detectLanguage("새벽")).toBe("ko");
    expect(detectLanguage("港")).toBe("zh");
    expect(detectLanguage("朝の港は息を止めている")).toBe("ja");
    // Cyrillic: Ukrainian letters and words against Russian ones, and
    // the Russian default still holds their samples above (ru, uk).
    expect(detectLanguage("і та що це")).toBe("uk");
    expect(detectLanguage("что это и как")).toBe("ru");
    // The Arabic script: Persian and Urdu letters and words against
    // Arabic ones (fa, ur, ar samples in the table above).
    expect(detectLanguage("این خانه برای من است")).toBe("fa");
    expect(detectLanguage("یہ گھر میرے لیے ہے")).toBe("ur");
    expect(detectLanguage("هذا البيت لي")).toBe("ar");
  });

  it("reads short and unaccented Latin text, and stays undetermined on a low-evidence tie (code#9)", () => {
    expect(detectLanguage("ja nao sei")).toBe("pt");
    expect(detectLanguage("já não sei")).toBe("pt");
    expect(detectLanguage("eu nao sei onde fica a casa")).toBe("pt");
    expect(detectLanguage("no se nada de la casa")).toBe("es");
    expect(detectLanguage("the ferry leaves at dawn")).toBe("en");
    // Shared tokens alone cannot tell these apart; guessing English
    // would mislabel them, and undetermined threads show for all.
    expect(detectLanguage("a casa")).toBe("und");
    expect(detectLanguage("no me digas nada")).toBe("und");
    expect(detectLanguage("harbour")).toBe("und");
  });

  it("shares one common-language list and reads a browser's languages from any navigator (code#10)", () => {
    expect(COMMON_LANGUAGES).toContain("uk");
    expect(COMMON_LANGUAGES).toContain("en");
    expect(browserReadLanguages({ languages: ["uk-UA", "en-US", "en-GB"] })).toEqual(["uk", "en"]);
    expect(browserReadLanguages({ languages: [], language: "de-DE" })).toEqual(["de"]);
    expect(browserReadLanguages({ languages: null, language: null })).toEqual([]);
    expect(browserReadLanguages(null)).toEqual(
      browserReadLanguages(globalThis.navigator),
    );
  });

  it("names languages with Intl.DisplayNames and falls back to the code", () => {
    expect(languageName("en")).toBe("English");
    expect(languageName("es")).toBe("Spanish");
    expect(languageName("ja")).toBe("Japanese");
    expect(languageName("en-US")).toBe("English");
    expect(languageName("xx-notreal")).toBe("xx-notreal");
    expect(primaryLanguageSubtag("en-US")).toBe("en");
    expect(primaryLanguageSubtag("ZH_hans")).toBe("zh");
    expect(primaryLanguageSubtag("")).toBe("");
    expect(normalizeReadLanguages(["en-US", "ES-es", "fr", "en", ""])).toEqual(["en", "es", "fr"]);
  });
});

describe("inReaderLanguages and the feeds", () => {
  const enThread = makeThread("en-t", otherStitches(1), { lang: "en" });
  const esThread = makeThread("es-t", otherStitches(1), { lang: "es" });

  it("treats an empty list as all languages and matches primary subtags", () => {
    expect(inReaderLanguages(esThread, [])).toBe(true);
    expect(inReaderLanguages(esThread, ["es"])).toBe(true);
    expect(inReaderLanguages(esThread, ["en-US"])).toBe(false);
    expect(inReaderLanguages(enThread, ["en-US", "fr"])).toBe(true);
  });

  it("filters open, knotted and following feeds by readLanguages", () => {
    const namedEs = makeThread("es-named", [
      makeStitch({ hand: "h-es", signature: "named", penName: "paloma" }),
    ], { lang: "es" });
    const state = makeState({
      threads: [enThread, esThread, namedEs],
      readLanguages: ["en"],
      me: makeMe({ following: ["paloma"] }),
    });
    expect(openFeed(state).map((thread) => thread.id)).toEqual(["en-t"]);
    expect(followingFeed(state)).toEqual([]);
    const all = makeState({ ...state, readLanguages: [] });
    expect(openFeed(all).map((thread) => thread.id).sort()).toEqual(["en-t", "es-named", "es-t"]);
    expect(followingFeed(all).map((thread) => thread.id)).toEqual(["es-named"]);
  });

  it("shows undetermined threads to every reader in all three feeds (code#4)", () => {
    const undThread = makeThread("und-t", [
      makeStitch({ hand: "h-und", signature: "named", penName: "paloma" }),
    ], { lang: "und" });
    const blankThread = makeThread("blank-t", otherStitches(1), { lang: "" });
    const knottedUnd = makeThread("und-k", otherStitches(2), {
      lang: "und",
      knottedAt: "2026-06-09T12:00:00Z",
    });
    expect(inReaderLanguages(undThread, ["es"])).toBe(true);
    expect(inReaderLanguages(blankThread, ["es"])).toBe(true);
    const state = makeState({
      threads: [undThread, blankThread, knottedUnd],
      readLanguages: ["en"],
      me: makeMe({ following: ["paloma"] }),
    });
    expect(openFeed(state).map((thread) => thread.id).sort()).toEqual(["blank-t", "und-t"]);
    expect(knottedFeed(state).map((thread) => thread.id)).toEqual(["und-k"]);
    expect(followingFeed(state).map((thread) => thread.id)).toEqual(["und-t"]);
  });

  it("keeps a knotted thread out of the knotted feed when its language is unread", () => {
    const knotted = makeThread("k-es", otherStitches(2), {
      lang: "es",
      knottedAt: "2026-06-09T12:00:00Z",
    });
    expect(knottedFeed(makeState({ threads: [knotted], readLanguages: ["en"] }))).toEqual([]);
    expect(knottedFeed(makeState({ threads: [knotted], readLanguages: [] }))).toHaveLength(1);
  });
});

describe("publicStats and myStats", () => {
  const named = (penName: string) =>
    makeStitch({ hand: `h-${penName}`, signature: "named", penName });
  const anon = (hand: string) => makeStitch({ hand });

  it("counts only named work publicly, keeps by others only", () => {
    const threads = [
      makeThread("a", [named("heron"), anon("h-x")]),
      makeThread("b", [anon("h-heron-anon"), named("wren")]),
      makeThread("c", [anon("h-heron-anon")]),
    ];
    const keepsBy = { a: ["wren", "heron", "pale finch"], b: ["heron"], c: ["wren", "pale finch"] };
    // heron: thread a only (b and c hold no named heron stitch);
    // keeps by others on a: wren + pale finch, heron's own keep excluded.
    expect(publicStats(threads, "heron", keepsBy, "2026-06-10")).toEqual({
      threadsStitched: 1,
      keptCount: 2,
      asOf: "2026-06-10",
    });
    expect(publicStats(threads, "wren", keepsBy, "2026-06-10")).toEqual({
      threadsStitched: 1,
      keptCount: 1,
      asOf: "2026-06-10",
    });
    expect(publicStats(threads, "nobody", keepsBy, "2026-06-10")).toEqual({
      threadsStitched: 0,
      keptCount: 0,
      asOf: "2026-06-10",
    });
  });

  it("counts my anonymous work privately and live", () => {
    const threads = [
      makeThread("a", [
        makeStitch({ id: "m1", isMine: true, signature: "named", penName: "me" }),
        makeStitch({ id: "o1", hand: "ho" }),
      ]),
      makeThread("b", [
        makeStitch({ id: "o2", hand: "ho" }),
        makeStitch({ id: "m2", isMine: true, hand: "hm" }),
        makeStitch({ id: "m3", isMine: true, hand: "hm" }),
      ]),
      makeThread("c", [makeStitch({ id: "o3", hand: "ho" })]),
    ];
    const state = makeState({ threads });
    const stats = myStats(state, { a: ["wren", "me"], b: ["wren"], c: ["wren"] });
    expect(stats).toEqual({
      threadsStitched: 2,
      keptCount: 2,
      anonymousStitches: 2,
      namedStitches: 1,
    });
    // Without keepsBy, keptCount is 0: a bare snapshot knows only my keeps.
    expect(myStats(state).keptCount).toBe(0);
    // Signed out: named counts are zero, the anonymous count is null
    // (never a fabricated 0, plan 04).
    expect(myStats(makeState({ me: null, threads }))).toEqual({
      threadsStitched: 0,
      keptCount: 0,
      anonymousStitches: null,
      namedStitches: 0,
    });
  });

  it("surfaces the per-profile fetched snapshot on the writer profile and null without one (F7)", () => {
    const thread = makeThread("a", [named("heron")]);
    const state = makeState({ threads: [thread] });
    // The caller fetches this one writer's frozen numbers (privacy
    // F7); writerProfile itself reads no bulk map from state.
    expect(
      writerProfile(state, "heron", { threadsStitched: 7, keptCount: 3, asOf: "2026-06-10" })
        ?.publicStats,
    ).toEqual({
      threadsStitched: 7,
      keptCount: 3,
      asOf: "2026-06-10",
    });
    expect(writerProfile(state, "heron")?.publicStats).toBeNull();
    expect("publicStatsSnapshot" in state).toBe(false);
  });
});

describe("search helpers", () => {
  it("parses the # and @ prefixes", () => {
    expect(parseSearch("#night bus")).toEqual({ scope: "tags", term: "night bus" });
    expect(parseSearch("@marrow")).toEqual({ scope: "writers", term: "marrow" });
    expect(parseSearch("  ferry  ")).toEqual({ scope: "all", term: "ferry" });
    expect(parseSearch("#")).toEqual({ scope: "tags", term: "" });
    expect(parseSearch("")).toEqual({ scope: "all", term: "" });
  });

  it("scores exact above prefix above fuzzy, folding accents", () => {
    expect(tokenMatchScore("ferry", "ferry")).toBe(1);
    expect(tokenMatchScore("ferr", "ferry")).toBe(0.8);
    const fuzzy = tokenMatchScore("harbor", "harbour");
    expect(fuzzy).toBeGreaterThan(0);
    expect(fuzzy).toBeLessThan(0.8);
    expect(tokenMatchScore("cafe", "café")).toBe(1);
    expect(tokenMatchScore("zzzzz", "ferry")).toBe(0);
    expect(trigramSimilarity("café", "cafe")).toBe(1);
    expect(trigramSimilarity("ferry", "ferry")).toBe(1);
    expect(trigramSimilarity("", "ferry")).toBe(0);
    expect(trigramSimilarity("harbour", "harbor")).toBeGreaterThan(0.3);
    expect(trigramSimilarity("harbour", "harbor")).toBeLessThan(1);
  });

  it("highlights in the original text, accents and combining marks intact", () => {
    const text = "un café au lait";
    const ranges = highlightRanges(text, "cafe");
    expect(ranges).toEqual([[3, 7]]);
    expect(text.slice(ranges[0]?.[0] ?? -1, ranges[0]?.[1] ?? -1)).toBe("café");
    const decomposed = "un café au lait";
    const [range] = highlightRanges(decomposed, "café");
    expect(range).toBeDefined();
    expect(decomposed.slice(range?.[0] ?? -1, range?.[1] ?? -1)).toBe("café");
    const harbour = "the harbour lights";
    const [hRange] = highlightRanges(harbour, "harbor");
    expect(harbour.slice(hRange?.[0] ?? -1, hRange?.[1] ?? -1)).toBe("harbour");
    expect(highlightRanges("the harbour lights", "zzzz")).toEqual([]);
    expect(highlightRanges("the harbour lights", "")).toEqual([]);
    expect(highlightRanges("", "ferry")).toEqual([]);
  });

  it("highlights every token tied at the best score and merges repeats", () => {
    const text = "ferry ferryboat ferry";
    const ranges = highlightRanges(text, "ferry");
    expect(ranges).toEqual([[0, 5], [16, 21]]);
    expect(highlightRanges("ferry", "ferry ferry")).toEqual([[0, 5]]);
  });

  it("matches one-character and non-initial CJK queries inside a longer run (flows#2)", () => {
    const clause = "朝の港は息を止めている";
    expect(tokenMatchScore("港", clause)).toBeGreaterThan(0);
    expect(tokenMatchScore("港の外", "海は港の外で待ち続けた")).toBe(0.7);
    expect(tokenMatchScore("の港", clause)).toBe(0.7);
    // A Latin substring inside a word is not a contained match.
    expect(tokenMatchScore("our", "harbour")).toBe(0);
    const harbour = "海は港の外で待ち続けた";
    const [range] = highlightRanges(harbour, "港");
    expect(range).toBeDefined();
    expect(harbour.slice(range?.[0] ?? -1, range?.[1] ?? -1)).toBe("港");
  });

  it("marks only the matched characters on prefix and CJK hits (flows#5)", () => {
    const latin = "the ferryboat waits";
    expect(highlightRanges(latin, "ferry")).toEqual([[4, 9]]);
    expect(latin.slice(4, 9)).toBe("ferry");
    const clause = "窓辺に小さなろうそくが並んだ";
    const ranges = highlightRanges(clause, "窓辺");
    expect(ranges).toHaveLength(1);
    expect(clause.slice(ranges[0]?.[0] ?? -1, ranges[0]?.[1] ?? -1)).toBe("窓辺");
  });

  it("demotes a long query over a short token below the prefix tier (flows#5)", () => {
    expect(tokenMatchScore("backerei", "back")).toBeLessThan(0.8);
    expect(tokenMatchScore("harbourmaster", "harbour")).toBeLessThan(0.8);
    // Extending a token by a character or two still counts as prefix.
    expect(tokenMatchScore("ferryx", "ferry")).toBe(0.8);
    expect(tokenMatchScore("harbourmaster", "cat")).toBe(0);
  });
});

describe("daily line shard and index (daily line round, WP0)", () => {
  function addDays(dateStr: string, days: number): string {
    const date = new Date(`${dateStr}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  it("takes the first language read, else the browser's, else English", () => {
    expect(dailyLineShard(["es", "en"])).toBe("es");
    expect(dailyLineShard(["en-US", "es"])).toBe("en");
    expect(dailyLineShard([], ["ja-JP"])).toBe("ja");
    expect(dailyLineShard([])).toBe("en");
    expect(dailyLineShard(["", "fr-FR"])).toBe("fr");
    expect(dailyLineShard(["not a code!", "de"])).toBe("de");
  });

  it("is deterministic for a date and shard, and in range", () => {
    for (const count of [28, 42]) {
      for (let day = 0; day < 60; day += 1) {
        const date = addDays("2026-01-01", day);
        const index = dailyLineIndex(date, "en", count);
        expect(index, `${date} en/${count}`).toBeGreaterThanOrEqual(0);
        expect(index, `${date} en/${count}`).toBeLessThan(count);
        expect(dailyLineIndex(date, "en", count)).toBe(index);
      }
    }
    expect(dailyLineIndex("2026-06-10", "en", 42)).toBe(
      dailyLineIndex("2026-06-10", "en", 42),
    );
    expect(dailyLineIndex("not-a-date", "en", 42)).toBeGreaterThanOrEqual(0);
    expect(dailyLineIndex("2026-06-10", "en", 0)).toBe(0);
  });

  it("never repeats a line within fourteen days, for either table size", () => {
    for (const count of [28, 42]) {
      for (const shard of ["en", "es", "ja"]) {
        const picks: number[] = [];
        for (let day = 0; day < 400; day += 1) {
          picks.push(dailyLineIndex(addDays("2025-03-01", day), shard, count));
        }
        for (let day = 14; day < picks.length; day += 1) {
          const window = picks.slice(day - 14, day);
          expect(window, `${shard}/${count} day ${day}`).not.toContain(picks[day]);
        }
      }
    }
  });

  it("walks a different rotation per shard", () => {
    const en: number[] = [];
    const es: number[] = [];
    for (let day = 0; day < 60; day += 1) {
      const date = addDays("2026-01-01", day);
      en.push(dailyLineIndex(date, "en", 28));
      es.push(dailyLineIndex(date, "es", 28));
    }
    expect(en).not.toEqual(es);
  });
});

describe("dailyDoors (daily line round, WP0)", () => {
  function doorStitches(n: number, lastAt: string, mineLast = false): Stitch[] {
    return Array.from({ length: n }, (_, index) =>
      makeStitch({
        hand: index % 2 === 0 ? "hand-a" : "hand-b",
        createdAt: index === n - 1 ? lastAt : "2026-06-01T09:00:00Z",
        isMine: mineLast && index === n - 1,
      }),
    );
  }

  function doorThread(
    id: string,
    n: number,
    lastAt: string,
    overrides: Partial<Thread> = {},
  ): Thread {
    return makeThread(id, doorStitches(n, lastAt), overrides);
  }

  const doorState = (threads: Thread[], overrides: Partial<ClientState> = {}) =>
    makeState({ threads, now: "2026-06-10T12:00:00", readLanguages: [], ...overrides });

  it("picks one thread per stretch, longest-waiting first within a stretch", () => {
    const state = doorState([
      doorThread("fresh-new", 1, "2026-06-09T09:00:00Z"),
      doorThread("fresh-old", 2, "2026-06-02T09:00:00Z"),
      doorThread("mid-new", 3, "2026-06-09T09:00:00Z"),
      doorThread("mid-old", 4, "2026-06-03T09:00:00Z"),
      doorThread("near-new", 5, "2026-06-09T09:00:00Z"),
      doorThread("near-old", 6, "2026-06-04T09:00:00Z"),
    ]);
    const doors = dailyDoors(state);
    expect(doors.map((thread) => thread.id)).toEqual(["fresh-old", "mid-old", "near-old"]);
    // Stable per date and shard: the same state picks the same doors.
    expect(dailyDoors(state).map((thread) => thread.id)).toEqual(
      doors.map((thread) => thread.id),
    );
  });

  it("passes over an empty stretch and returns fewer than three", () => {
    const state = doorState([doorThread("only-fresh", 1, "2026-06-09T09:00:00Z")]);
    expect(dailyDoors(state).map((thread) => thread.id)).toEqual(["only-fresh"]);
    expect(dailyDoors(doorState([]))).toEqual([]);
  });

  it("skips knotted, full, out-of-language, blocked-opening, and mine-last threads", () => {
    const me = makeMe({ blockedHands: [{ threadId: "blocked", hand: "hand-a" }] });
    const state = doorState(
      [
        doorThread("knotted", 1, "2026-06-01T09:00:00Z", { knottedAt: "2026-06-09T09:00:00Z" }),
        doorThread("full", 8, "2026-06-01T09:00:00Z"),
        doorThread("spanish", 1, "2026-06-01T09:00:00Z", { lang: "es" }),
        doorThread("blocked", 1, "2026-06-01T09:00:00Z"),
        makeThread("mine-last", doorStitches(1, "2026-06-01T09:00:00Z", true)),
        doorThread("eligible", 1, "2026-06-09T09:00:00Z"),
      ],
      { me, readLanguages: ["en"] },
    );
    expect(dailyDoors(state).map((thread) => thread.id)).toEqual(["eligible"]);
    // With every language read, the Spanish thread waits longest instead.
    const allLangs = doorState(state.threads, { me, readLanguages: [] });
    expect(dailyDoors(allLangs)[0]?.id).toBe("spanish");
  });

  it("refills a used slot with the next waiting thread when excluded", () => {
    const state = doorState([
      doorThread("fresh-old", 1, "2026-06-02T09:00:00Z"),
      doorThread("fresh-next", 1, "2026-06-05T09:00:00Z"),
    ]);
    expect(dailyDoors(state).map((thread) => thread.id)).toEqual(["fresh-old"]);
    expect(dailyDoors(state, ["fresh-old"]).map((thread) => thread.id)).toEqual([
      "fresh-next",
    ]);
  });

  it("never counts the head: words and colophon come from stitches only", () => {
    const thread = makeThread(
      "line-thread",
      [
        makeStitch({
          hand: "hand-a",
          signature: "named",
          penName: "moth light",
          text: "one two three",
        }),
      ],
      { dailyLineId: "en-000" },
    );
    expect(threadWords(thread)).toBe(3);
    expect(colophon(thread)).toEqual([{ penName: "moth light", handMark: null }]);
  });
});

describe("seedPlacement (daily line round, WP0)", () => {
  it("buckets a placed seed, case and accents aside", () => {
    expect(seedPlacement("the Mending fell near the close", "mending")).toBe("found");
    expect(seedPlacement("un café con leche", "cafe")).toBe("found");
    expect(seedPlacement("港の外で待った", "港")).toBe("found");
  });

  it("buckets an absent seed without inventing a verdict", () => {
    expect(seedPlacement("the ferry was late again", "mending")).toBe("not-found");
    expect(seedPlacement("mendings and endings", "mending")).toBe("not-found");
    expect(seedPlacement("some words here", "")).toBe("not-found");
    expect(seedPlacement("", "mending")).toBe("not-found");
  });
});

// --- per-script counting (plan 04, D-15) ---

describe("per-script counting", () => {
  const ja = (n: number): string => "\u6D77".repeat(n);

  it("counts an English sentence in words, with graphemes alongside", () => {
    const counted = countForText("the harbour light held steady");
    expect(counted.unit).toBe("word");
    expect(counted.units).toBe(5);
    expect(counted.words).toBe(5);
    expect(counted.graphemes).toBe(countGraphemes("the harbour light held steady"));
  });

  it("counts a 130-character Japanese string as char units over the stitch limit", () => {
    const counted = countForText(ja(130));
    expect(counted.unit).toBe("char");
    expect(counted.units).toBe(130);
    expect(counted.graphemes).toBe(130);
    expect(LIMITS.char.stitch).toBe(120);
    expect(counted.units).toBeGreaterThan(LIMITS.char.stitch);
    expect(stitchWordLimit(makeThread("t", []), makeMe(), "char")).toBe(120);
    expect(stitchWordLimit(makeThread("t", []), makeMe(), "word")).toBe(50);
  });

  it("counts Chinese characters as char units", () => {
    const counted = countForText("\u6D77\u6E2F\u5916\u6B7B\u7ED5");
    expect(counted.unit).toBe("char");
    expect(counted.units).toBe(5);
  });

  it("Korean stays word-mode (spaced script)", () => {
    expect(unitForText("\uB9CC\uC740 \uD56D\uAD50")).toBe("word");
    expect(countForText("\uC0C8\uBCA9 \uD56D\uAD6C")).toMatchObject({ unit: "word", units: 2 });
  });

  it("decides the unit by the first letter or digit, ignoring leading punctuation and emoji", () => {
    expect(unitForText("\u2014 \u2014 \u6D77\u306F")).toBe("char");
    expect(unitForText("\u{1F600}\u{1F600} \u6D77\u306F")).toBe("char");
    expect(unitForText("... 123 abc")).toBe("word");
    expect(unitForText("  \u{1F600} hello")).toBe("word");
    expect(unitForText("\u2014 \u2014")).toBe("word");
    expect(unitForText("")).toBe("word");
  });

  it("counts emoji graphemes as single clusters", () => {
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    expect(countForText(family).graphemes).toBe(1);
    expect(countForText(`${family} family`)).toMatchObject({ graphemes: 8, words: 2 });
  });

  it("keeps a long fused Latin token bounded in word units", () => {
    const counted = countForText("a".repeat(5000));
    expect(counted.unit).toBe("word");
    expect(counted.units).toBe(417);
    expect(counted.units).toBeGreaterThan(LIMITS.word.stitch);
  });

  it("caps word and char subtotals independently in a mixed thread", () => {
    const nearBoth = makeThread("t", [
      makeStitch({ text: words(499) }),
      makeStitch({ text: ja(1499), hand: "hand-ja" }),
    ]);
    expect(threadUnits(nearBoth, "word")).toBe(499);
    expect(threadUnits(nearBoth, "char")).toBe(1499);
    expect(isFull(nearBoth)).toBe(false);
    expect(stitchWordLimit(nearBoth, makeMe(), "word")).toBe(1);
    expect(stitchWordLimit(nearBoth, makeMe(), "char")).toBe(1);
    const wordFull = makeThread("t", [
      makeStitch({ text: words(500) }),
      makeStitch({ text: ja(100), hand: "hand-ja" }),
    ]);
    expect(isFull(wordFull)).toBe(true);
    const charFull = makeThread("t", [
      makeStitch({ text: words(10) }),
      makeStitch({ text: ja(1500), hand: "hand-ja" }),
    ]);
    expect(isFull(charFull)).toBe(true);
  });

  it("validates titles at 6 words and 30 graphemes", () => {
    expect(validateTitle(null)).toBe(true);
    expect(validateTitle("")).toBe(true);
    expect(validateTitle("one two three four five six")).toBe(true);
    expect(validateTitle("one two three four five six seven")).toBe(false);
    expect(validateTitle(ja(30))).toBe(true);
    expect(validateTitle(ja(31))).toBe(false);
  });

  it("rejects forbidden controls and bidi marks, allows newline, tab and joiners", () => {
    expect(hasForbiddenControls("bad\u0007text")).toBe(true);
    expect(hasForbiddenControls("carriage\rreturn")).toBe(true);
    expect(hasForbiddenControls("del\u007Fhere")).toBe(true);
    expect(hasForbiddenControls("embed\u202Etext")).toBe(true);
    expect(hasForbiddenControls("isolate\u2066text")).toBe(true);
    expect(hasForbiddenControls("mark\u200Ftext")).toBe(true);
    expect(hasForbiddenControls("line\nbreak\ttab")).toBe(false);
    expect(hasForbiddenControls("\u{1F468}\u200D\u{1F469}\u200D\u{1F467} family")).toBe(false);
    expect(hasForbiddenControls("\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645")).toBe(false);
    expect(hasForbiddenControls("ordinary text.")).toBe(false);
  });

  it("keeps per-unit spools and the wordsLeftToday wrapper in parity", () => {
    const me = makeMe({ spoolByUnit: { word: 30, char: 120 } });
    expect(spoolLeftToday(me, "word")).toBe(70);
    expect(spoolLeftToday(me, "char")).toBe(180);
    expect(wordsLeftToday(me)).toBe(spoolLeftToday(me, "word"));
    expect(wordsLeftToday(me)).toBe(70);
    expect(spoolLeftToday(null, "word")).toBe(0);
    expect(spoolLeftToday(null, "char")).toBe(0);
    expect(spoolLeftToday(makeMe({ spoolByUnit: { word: 0, char: 300 } }), "char")).toBe(0);
  });

  it("canAddStitch checks the spool of the mode being written", () => {
    const thread = makeThread("t", [makeStitch({ hand: "other" })]);
    const wordSpent = makeMe({ spoolByUnit: { word: 100, char: 0 } });
    expect(canAddStitch(thread, wordSpent)).toEqual({ ok: false, reason: "no-words" });
    expect(canAddStitch(thread, wordSpent, "char")).toEqual({ ok: true });
    const charSpent = makeMe({ spoolByUnit: { word: 0, char: 300 } });
    expect(canAddStitch(thread, charSpent, "char")).toEqual({ ok: false, reason: "no-words" });
    expect(canAddStitch(thread, charSpent)).toEqual({ ok: true });
  });

  it("slices cards by cumulative units and graphemes, first stitch always whole", () => {
    expect(cardSliceCount([])).toBe(0);
    expect(cardSliceCount([words(10)])).toBe(1);
    // Short tokens keep graphemes under the 270 budget so units bind.
    const w = (n: number): string => Array.from({ length: n }, () => "w").join(" ");
    expect(cardSliceCount([w(50), w(50)])).toBe(1);
    expect(cardSliceCount([w(50), w(40), w(10)])).toBe(2);
    expect(cardSliceCount([w(91), w(1)])).toBe(1);
    // Grapheme budget binds before the unit budget here.
    const longWords = Array.from({ length: 45 }, () => "aaaa").join(" ");
    const shortWords = Array.from({ length: 45 }, () => "aa").join(" ");
    expect(cardSliceCount([longWords, shortWords])).toBe(1);
    expect(cardSliceCount([shortWords, shortWords, shortWords])).toBe(2);
  });

  it("cuts card snippets unit-aware at 6 words or 18 graphemes", () => {
    expect(cardSnippet("one two three four five six seven")).toBe("one two three four five six...");
    expect(cardSnippet("one two three")).toBe("one two three");
    expect(cardSnippet(ja(20))).toBe(`${ja(18)}...`);
    expect(cardSnippet(ja(18))).toBe(ja(18));
  });
});

/*
 * Strands (ST0, D-52; binding rules docs/plans/strands-rules.md).
 * Fixture: a-b-c trunk, d first child of c, e second child of c,
 * f under d, g first child of f, h second child of f. Paths:
 * main a-b-c-d-f-g (6), strand 2 a-b-c-e (4), strand 3 a-b-c-d-f-h (6).
 */
function branchedStitches(mineId?: string): Stitch[] {
  const s = (id: string, parentStitchId: string | null, hand: string, text = "one two three four"): Stitch =>
    makeStitch({ id, parentStitchId, hand, text, isMine: id === mineId });
  return [
    s("a", null, "hand-a"),
    s("b", "a", "hand-b"),
    s("c", "b", "hand-c"),
    s("d", "c", "hand-d"),
    s("e", "c", "hand-e"),
    s("f", "d", "hand-f"),
    s("g", "f", "hand-g"),
    s("h", "f", "hand-h"),
  ];
}

function branchedThread(overrides: Partial<Thread> = {}, mineId?: string): Thread {
  return makeThread("t-strand", branchedStitches(mineId), overrides);
}

const spoolMe = (): Me => makeMe();

describe("strands: graph helpers", () => {
  it("derives strand paths in creation order with shared-prefix depths", () => {
    const thread = branchedThread();
    const paths = strandPaths(thread).map((path) => path.map((stitch) => stitch.id));
    expect(paths).toEqual([
      ["a", "b", "c", "d", "f", "g"],
      ["a", "b", "c", "e"],
      ["a", "b", "c", "d", "f", "h"],
    ]);
    expect(sharedPrefixLength(strandPaths(thread))).toBe(3);
    expect(strandOf(thread, "e").map((stitch) => stitch.id)).toEqual(["a", "b", "c", "e"]);
    expect(strandOf(thread, "missing")).toEqual([]);
    expect(strandDepth(thread, "g")).toBe(6);
    expect(strandDepth(thread, "missing")).toBe(0);
    expect(childrenMap(thread).get("c")).toEqual(["d", "e"]);
    expect(descendantStitches(thread, "c").map((stitch) => stitch.id)).toEqual([
      "d",
      "e",
      "f",
      "g",
      "h",
    ]);
  });

  it("takes the default strand from the most recent stitch and deriving keeps creation order stable as a strand grows", () => {
    const thread = branchedThread();
    expect(defaultStrand(thread).map((stitch) => stitch.id)).toEqual(["a", "b", "c", "d", "f", "h"]);
    const grown = makeThread("t-strand", [
      ...branchedStitches(),
      makeStitch({ id: "g2", parentStitchId: "g", hand: "hand-g2" }),
    ]);
    // Extending the main strand moves its end but not its birth: the
    // order is unchanged, and the new stitch's strand is now default.
    expect(strandPaths(grown).map((path) => path[path.length - 1]?.id)).toEqual(["g2", "e", "h"]);
    expect(defaultStrand(grown).at(-1)?.id).toBe("g2");
  });

  it("derives StrandRefs with per-strand knot flags", () => {
    expect(deriveStrands(branchedThread())).toEqual([
      { endStitchId: "g", length: 6, knotted: false },
      { endStitchId: "e", length: 4, knotted: false },
      { endStitchId: "h", length: 6, knotted: false },
    ]);
    expect(deriveStrands(branchedThread(), ["e"])[1]).toEqual({
      endStitchId: "e",
      length: 4,
      knotted: true,
    });
    expect(deriveStrands(branchedThread({ knottedAt: "2026-06-01T12:00:00Z" }))).toEqual([
      { endStitchId: "g", length: 6, knotted: true },
      { endStitchId: "e", length: 4, knotted: true },
      { endStitchId: "h", length: 6, knotted: true },
    ]);
  });

  it("falls back to array order for a pre-strand stitch with no parent recorded", () => {
    const opening = makeStitch({ id: "l1", parentStitchId: null });
    const second = makeStitch({ id: "l2" });
    delete (second as { parentStitchId?: string | null }).parentStitchId;
    const legacy = { stitches: [opening, second] };
    expect(parentIdOf(legacy.stitches, 1)).toBe("l1");
    expect(parentIdOf(legacy.stitches, 0)).toBeNull();
    expect(strandPaths(legacy).map((path) => path.map((stitch) => stitch.id))).toEqual([
      ["l1", "l2"],
    ]);
  });

  it("offers a deliberate split only where every publish gate already passes", () => {
    const s = (id: string, parentStitchId: string | null, isMine = false): Stitch =>
      makeStitch({ id, parentStitchId, hand: `hand-${id}`, isMine });
    const twoStrands = makeThread("t-split", [
      s("a", null),
      s("b", "a"),
      s("c", "b"),
      s("d", "c"),
      s("e", "c"),
    ]);
    expect(canSplitFrom(twoStrands, "b", spoolMe())).toBe(true);
    expect(canSplitFrom(twoStrands, "c", spoolMe())).toBe(false);
    expect(canSplitFrom(twoStrands, "b", null)).toBe(false);
    expect(canSplitFrom(twoStrands, "e", spoolMe())).toBe(false);
    expect(canSplitFrom(twoStrands, "missing", spoolMe())).toBe(false);
    // Not my own stitch, not already at two continuations, not a third
    // strand, not knotted, and still under my two-per-thread.
    const ownSplit = makeThread("t-split", [
      s("a", null, true),
      s("b", "a"),
      s("c", "b", true),
      s("d", "c"),
    ]);
    expect(canSplitFrom(ownSplit, "c", spoolMe())).toBe(false);
    expect(canSplitFrom(branchedThread(), "d", spoolMe())).toBe(false);
    expect(canSplitFrom(twoStrands, "b", spoolMe())).toBe(true);
    const maxed = makeThread("t-split", [
      s("a", null, true),
      s("b", "a", true),
      s("c", "b"),
      s("d", "c"),
    ]);
    expect(canSplitFrom(maxed, "c", spoolMe())).toBe(false);
    expect(
      canSplitFrom(
        makeThread("t-split", twoStrands.stitches, { knottedAt: "2026-06-01T12:00:00Z" }),
        "b",
        spoolMe(),
      ),
    ).toBe(false);
  });

  it("reads canAddStitch along the target stitch's path", () => {
    const me = spoolMe();
    expect(canAddStitch(branchedThread(), me, "word", "g")).toEqual({ ok: true });
    expect(canAddStitch(branchedThread(), me, "word", "c")).toEqual({ ok: true });
    expect(canAddStitch(branchedThread(), me, "word", "missing")).toEqual({
      ok: false,
      reason: "knotted",
    });
    // My stitch on a side strand refuses there even though the thread's
    // last stitch is someone else's; the default end being mine does
    // not refuse the other strand's end.
    expect(canAddStitch(branchedThread({}, "e"), me, "word", "e")).toEqual({
      ok: false,
      reason: "twice-in-row",
    });
    expect(canAddStitch(branchedThread({}, "h"), me, "word", "g")).toEqual({ ok: true });
    expect(canAddStitch(branchedThread({}, "h"), me)).toEqual({
      ok: false,
      reason: "twice-in-row",
    });
    // A knotted strand end refuses while its siblings stay open.
    const oneKnotted = branchedThread({
      strands: [
        { endStitchId: "g", length: 6, knotted: true },
        { endStitchId: "e", length: 4, knotted: false },
        { endStitchId: "h", length: 6, knotted: false },
      ],
    });
    expect(canAddStitch(oneKnotted, me, "word", "g")).toEqual({ ok: false, reason: "knotted" });
    expect(canAddStitch(oneKnotted, me, "word", "e")).toEqual({ ok: true });
  });

  it("caps canAddStitch per strand path, not per thread", () => {
    const me = spoolMe();
    const linear = makeThread("t-cap", otherStitches(8));
    expect(canAddStitch(linear, me, "word", linear.stitches[7]?.id)).toEqual({
      ok: false,
      reason: "knotted",
    });
    expect(canAddStitch(linear, me, "word", linear.stitches[2]?.id)).toEqual({ ok: true });
  });

  it("knots per strand through canKnot", () => {
    const opener = spoolMe();
    const s = (id: string, parentStitchId: string | null, isMine = false): Stitch =>
      makeStitch({ id, parentStitchId, hand: `hand-${id}`, isMine });
    const twoStrands = makeThread("t-knot", [
      s("a", null, true),
      s("b", "a"),
      s("c", "b"),
      s("d", "c"),
      s("e", "c"),
    ]);
    expect(canKnot(twoStrands, opener)).toBe(true);
    expect(canKnot(twoStrands, opener, "d")).toBe(true);
    expect(canKnot(twoStrands, opener, "c")).toBe(false);
    expect(canKnot(twoStrands, null)).toBe(false);
    const notOpener = makeThread("t-knot", [
      s("a", null),
      s("b", "a"),
      s("c", "b"),
    ]);
    expect(canKnot(notOpener, opener)).toBe(false);
    const short = makeThread("t-knot", [s("a", null, true), s("b", "a")]);
    expect(canKnot(short, opener)).toBe(false);
    const capped = makeThread(
      "t-knot",
      Array.from({ length: 8 }, (_, i) =>
        makeStitch({
          id: `c${i}`,
          parentStitchId: i === 0 ? null : `c${i - 1}`,
          hand: `hand-c${i}`,
          isMine: i === 0,
        }),
      ),
    );
    expect(canKnot(capped, opener)).toBe(false);
  });

  it("is full only when every strand path is at its cap", () => {
    const trunk = [
      makeStitch({ id: "a", parentStitchId: null, hand: "hand-a" }),
      makeStitch({ id: "b", parentStitchId: "a", hand: "hand-b" }),
    ];
    const chain = (prefix: string, parent: string, count: number): Stitch[] =>
      Array.from({ length: count }, (_, i) =>
        makeStitch({
          id: `${prefix}${i}`,
          parentStitchId: i === 0 ? parent : `${prefix}${i - 1}`,
          hand: `hand-${prefix}${i}`,
        }),
      );
    const mainFull = makeThread("t-full", [...trunk, ...chain("m", "b", 6), ...chain("s", "b", 5)]);
    expect(isFull(mainFull)).toBe(false);
    const allFull = makeThread("t-full", [...trunk, ...chain("m", "b", 6), ...chain("s", "b", 6)]);
    expect(isFull(allFull)).toBe(true);
    expect(isFull(makeThread("t-full", otherStitches(8)))).toBe(true);
    expect(isFull(makeThread("t-full", otherStitches(7)))).toBe(false);
  });

  it("shows the default strand on the feed card while hands stay per thread", () => {
    const sized = (id: string, parentStitchId: string | null, hand: string, n: number, at?: string): Stitch =>
      makeStitch({
        id,
        parentStitchId,
        hand,
        text: Array.from({ length: n }, (_, i) => `${id}${i}`).join(" "),
        ...(at === undefined ? {} : { createdAt: at }),
      });
    const thread = makeThread("t-card", [
      sized("a", null, "hand-a", 10),
      sized("b", "a", "hand-b", 10),
      sized("c", "b", "hand-c", 10),
      sized("d", "c", "hand-d", 10),
      sized("e", "c", "hand-e", 5),
      sized("f", "d", "hand-f", 10),
      sized("g", "f", "hand-g", 10),
      sized("h", "f", "hand-h", 7, "2026-06-03T12:00:00Z"),
    ]);
    const card = feedCardForThread(thread, thread.stitches);
    expect(card.strandCount).toBe(3);
    expect(card.strands).toEqual([
      { endStitchId: "g", length: 6, knotted: false },
      { endStitchId: "e", length: 4, knotted: false },
      { endStitchId: "h", length: 6, knotted: false },
    ]);
    expect(card.defaultStrandEndId).toBe("h");
    expect(card.stitchCount).toBe(6);
    expect(card.wordCount).toBe(57);
    expect(card.handCount).toBe(8);
    expect(card.visibleStitches.map((stitch) => stitch.id)).toEqual(["a", "b", "c", "d", "f", "h"]);
    expect(card.visibleStitches.map((stitch) => stitch.parentStitchId)).toEqual([
      null,
      "a",
      "b",
      "c",
      "d",
      "f",
    ]);
    expect(card.lastSnippet).toBe(cardSnippet("h0 h1 h2 h3 h4 h5 h6"));
    expect(card.lastStitchAt).toBe("2026-06-03T12:00:00Z");
    // A blocked trunk stitch ends the shown path there on this view.
    const withoutC = thread.stitches.filter((stitch) => stitch.id !== "c");
    const subset = feedCardForThread(thread, withoutC);
    expect(subset.stitchCount).toBe(3);
    expect(subset.visibleStitches.map((stitch) => stitch.id)).toEqual(["d", "f", "h"]);
  });

  it("measures the next-stitch room on the default strand's path", () => {
    const w = (n: number): string => Array.from({ length: n }, () => "word").join(" ");
    const s = (id: string, parentStitchId: string | null, n: number): Stitch =>
      makeStitch({ id, parentStitchId, hand: `hand-${id}`, text: w(n) });
    const thread = makeThread("t-room", [
      s("a", null, 30),
      s("b", "a", 30),
      s("x1", "b", 50),
      s("x2", "x1", 50),
      s("x3", "x2", 50),
      s("y1", "x1", 50),
      s("y2", "y1", 50),
      s("y3", "y2", 50),
      s("y4", "y3", 50),
      s("y5", "y4", 50),
      s("s3", "b", 10),
    ]);
    // Whole thread: 470 words (30 of room). Default strand (s3, last
    // published): a+b+s3 = 70 words, so 430 of room — the stitch cap
    // binds, where the whole-thread room would have allowed only 30.
    expect(threadWords(thread)).toBe(470);
    expect(stitchWordLimit(thread, spoolMe())).toBe(50);
  });
});

// --- lifecycle email preferences (plan 21, D-54) ---

describe("lifecycle email preferences", () => {
  it("defaults every stream off with no window and no pause", () => {
    expect(DEFAULT_EMAIL_PREFERENCES).toEqual({
      lineCadence: "off",
      lineWindow: null,
      digest: false,
      invites: false,
      boundMonth: false,
      productNotes: false,
      pausedUntil: null,
    });
    for (const stream of LIFECYCLE_STREAMS) {
      expect(emailStreamGranted(DEFAULT_EMAIL_PREFERENCES, stream)).toBe(false);
    }
  });

  it("grants line exactly when cadence is not off", () => {
    const weekly = { ...DEFAULT_EMAIL_PREFERENCES, lineCadence: "weekly" as const };
    const daily = { ...DEFAULT_EMAIL_PREFERENCES, lineCadence: "daily" as const };
    expect(emailStreamGranted(weekly, "line")).toBe(true);
    expect(emailStreamGranted(daily, "line")).toBe(true);
    expect(emailStreamGranted(weekly, "digest")).toBe(false);
  });

  it("pause is not consent state", () => {
    const paused = {
      ...DEFAULT_EMAIL_PREFERENCES,
      digest: true,
      pausedUntil: "2027-01-31",
    };
    expect(emailStreamGranted(paused, "digest")).toBe(true);
    expect(emailStreamGranted(paused, "line")).toBe(false);
  });

  it("freezes the five streams in centre order", () => {
    expect([...LIFECYCLE_STREAMS]).toEqual([
      "line",
      "digest",
      "invites",
      "bound-month",
      "product-notes",
    ]);
  });
});

describe("profile note rules (wave 8)", () => {
  it("trims the ends, folds CRLF to LF, and keeps the writer's case", () => {
    expect(normalizeProfileNote("  Quiet pieces, mostly.  ")).toBe("Quiet pieces, mostly.");
    expect(normalizeProfileNote("one.\r\ntwo.\rthree.")).toBe("one.\ntwo.\nthree.");
    expect(normalizeProfileNote("\n\n  kept inner\n\nblank lines  \n")).toBe(
      "kept inner\n\nblank lines",
    );
  });

  it("reads empty, whitespace-only, and null as cleared", () => {
    expect(normalizeProfileNote("")).toBeNull();
    expect(normalizeProfileNote("   \n\t ")).toBeNull();
    expect(normalizeProfileNote(null)).toBeNull();
    expect(normalizeProfileNote(undefined)).toBeNull();
  });

  it("allows 280 graphemes and refuses 281 as too-long", () => {
    expect(profileNoteProblem("a".repeat(280))).toBeNull();
    expect(profileNoteProblem("a".repeat(281))).toBe("too-long");
    // Graphemes, not code points: a family emoji is one character here.
    expect(profileNoteProblem("👨‍👩‍👧‍👦".repeat(280))).toBeNull();
    expect(profileNoteProblem("👨‍👩‍👧‍👦".repeat(281))).toBe("too-long");
  });

  it("allows three line breaks and refuses a fourth", () => {
    expect(profileNoteProblem("one.\ntwo.\nthree.\nfour.")).toBeNull();
    expect(profileNoteProblem("one.\ntwo.\nthree.\nfour.\nfive.")).toBe(
      "too-many-line-breaks",
    );
    // Leading and trailing breaks trim away before counting.
    expect(profileNoteProblem("\n\none.\ntwo.\nthree.\nfour.\n\n")).toBeNull();
  });

  it("never fails a cleared note", () => {
    expect(profileNoteProblem(null)).toBeNull();
    expect(profileNoteProblem("")).toBeNull();
    expect(profileNoteProblem("  \n  ")).toBeNull();
  });
});
