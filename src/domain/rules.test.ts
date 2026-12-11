process.env.TZ = "America/New_York";

import { describe, expect, it } from "vitest";
import type { ClientState, Me, Stitch, Thread } from "./types";
import {
  canAddStitch,
  canKnot,
  countWords,
  followingFeed,
  isFull,
  keptDays,
  knottedFeed,
  localDate,
  myHand,
  openFeed,
  threadColors,
  threadWords,
  wordsLeftToday,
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
    expect(countWords("well-known fact")).toBe(2);
    expect(countWords("word—word")).toBe(1);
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
    expect(result.currentRun).toBe(1);
    expect(result.keptToday).toBe(false);
    expect(result.freezesLeftThisMonth).toBe(1);
    expect(stateOf(result, "2026-06-08")).toBe("kept");
    expect(stateOf(result, "2026-06-09")).toBe("frozen");
    expect(stateOf(result, "2026-06-10")).toBe("future");
  });

  it("bridges a missed day between kept days with one freeze", () => {
    const result = keptDays(["2026-06-07", "2026-06-09", "2026-06-10"], june10);
    expect(result.total).toBe(3);
    expect(result.currentRun).toBe(3);
    expect(result.freezesLeftThisMonth).toBe(1);
    expect(stateOf(result, "2026-06-08")).toBe("frozen");
    expect(stateOf(result, "2026-06-06")).toBe("missed");
  });

  it("spends freezes on the most recent misses first, keeping the longest run", () => {
    // Misses on 06, 07, 08 June: walking back from today spends the two
    // freezes on 07 and 08, so the run reaches 09-10 June; 06 stays missed.
    const result = keptDays(
      ["2026-06-04", "2026-06-05", "2026-06-09", "2026-06-10"],
      june10,
    );
    expect(result.total).toBe(4);
    expect(result.currentRun).toBe(2);
    expect(result.freezesLeftThisMonth).toBe(0);
    expect(stateOf(result, "2026-06-08")).toBe("frozen");
    expect(stateOf(result, "2026-06-07")).toBe("frozen");
    expect(stateOf(result, "2026-06-06")).toBe("missed");
    expect(stateOf(result, "2026-06-05")).toBe("kept");
  });

  it("ends the run at the first miss with no freeze left, before reaching an older kept day", () => {
    const result = keptDays(["2026-06-06"], june10);
    expect(result.total).toBe(1);
    expect(result.currentRun).toBe(0);
    expect(result.freezesLeftThisMonth).toBe(0);
    expect(stateOf(result, "2026-06-09")).toBe("frozen");
    expect(stateOf(result, "2026-06-08")).toBe("frozen");
    expect(stateOf(result, "2026-06-07")).toBe("missed");
    expect(stateOf(result, "2026-06-06")).toBe("kept");
  });

  it("gives each previous month its own freezes when the run crosses a month boundary", () => {
    const result = keptDays(
      ["2026-05-27", "2026-05-30", "2026-05-31", "2026-06-01", "2026-06-02"],
      "2026-06-02T12:00:00",
    );
    expect(result.total).toBe(5);
    expect(result.currentRun).toBe(5);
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
    expect(result.currentRun).toBe(5);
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
    expect(result.currentRun).toBe(2);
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
  it("includes only open, non-full threads I can stitch, fewest stitches first", () => {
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
    expect(openFeed(state).map((thread) => thread.id)).toEqual(["one", "two", "three"]);
  });

  it("excludes every thread when I have no words left, but signed-out users still browse", () => {
    const thread = makeThread("t", otherStitches(2));
    const noWords = makeState({ me: makeMe({ wordsUsedToday: 100 }), threads: [thread] });
    expect(openFeed(noWords)).toEqual([]);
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

  it("excludes threads containing a hand I blocked in that thread only", () => {
    const blockedThread = makeThread("blocked", [
      makeStitch({ hand: "someone", threadId: "blocked" }),
      makeStitch({ hand: "other" }),
    ]);
    const sameHandElsewhere = makeThread("elsewhere", [
      makeStitch({ hand: "someone", threadId: "elsewhere" }),
    ]);
    const state = makeState({
      me: makeMe({ blockedHands: [{ threadId: "blocked", hand: "someone" }] }),
      threads: [blockedThread, sameHandElsewhere],
    });
    expect(openFeed(state).map((thread) => thread.id)).toEqual(["elsewhere"]);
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
});
