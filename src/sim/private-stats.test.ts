import { describe, expect, it } from "vitest";
import type { ClientState, Me, Stitch, Thread } from "@/domain/types";
import { computePrivateStats } from "./private-stats";

function makeMe(): Me {
  return {
    id: "me-1",
    penName: "late_ferry",
    claimed: true,
    keptDates: [],
    spoolByUnit: { word: 0, char: 0 },
    wordsUsedToday: 0,
    lastSignature: null,
    following: [],
    keeps: [],
    readLanguages: [],
    blockedHands: [],
  };
}

function stitch(
  id: string,
  threadId: string,
  overrides: Partial<Stitch> = {},
): Stitch {
  return {
    id,
    threadId,
    parentStitchId: null,
    hand: "h1",
    signature: "named",
    penName: "late_ferry",
    isMine: true,
    text: "one two three",
    createdAt: "2026-12-10T09:00:00",
    ...overrides,
  };
}

function thread(id: string, stitches: Stitch[]): Thread {
  return {
    id,
    form: "fragment",
    title: null,
    seed: null,
    tags: [],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: stitches[0]?.createdAt ?? "2026-12-10T09:00:00",
    knottedAt: null,
    keptByMe: false,
    stitches,
    strands: [{ endStitchId: stitches[stitches.length - 1]?.id ?? "", length: stitches.length, knotted: false }],
  };
}

function state(threads: Thread[], me: Me | null = makeMe()): ClientState {
  return {
    ready: true,
    me,
    threads,
    notifications: [],
    seed: "ferry",
    now: "2026-12-11T12:00:00",
    readLanguages: [],
  };
}

describe("computePrivateStats (sim)", () => {
  it("aggregates my words, stitches and opened threads per local day", () => {
    const stats = computePrivateStats(
      state([
        thread("t1", [
          stitch("t1-s1", "t1", { text: "one two three four" }),
          stitch("t1-s2", "t1", {
            parentStitchId: "t1-s1",
            signature: "anonymous",
            penName: null,
            text: "five six",
            createdAt: "2026-12-10T10:00:00",
          }),
        ]),
        thread("t2", [
          stitch("t2-s1", "t2", {
            signature: "anonymous",
            penName: null,
            text: "seven",
            createdAt: "2026-12-11T08:00:00",
          }),
        ]),
      ]),
    );
    expect(stats.includesAnonymous).toBe(true);
    expect(stats.days).toEqual([
      { date: "2026-12-10", words: 6, stitches: 2, threadsOpened: 1 },
      { date: "2026-12-11", words: 1, stitches: 1, threadsOpened: 1 },
    ]);
  });

  it("never counts another hand's stitches", () => {
    const stats = computePrivateStats(
      state([
        thread("t1", [
          stitch("t1-s1", "t1", { isMine: false, penName: "moth", text: "not mine at all" }),
          stitch("t1-s2", "t1", {
            parentStitchId: "t1-s1",
            text: "mine reply",
            createdAt: "2026-12-10T11:00:00",
          }),
        ]),
      ]),
    );
    expect(stats.days).toEqual([
      { date: "2026-12-10", words: 2, stitches: 1, threadsOpened: 0 },
    ]);
  });

  it("is empty signed out", () => {
    const stats = computePrivateStats(
      state([thread("t1", [stitch("t1-s1", "t1")])], null),
    );
    expect(stats).toEqual({ days: [], includesAnonymous: false, keptByReaders: 0 });
  });

  it("counts distinct other readers over threads i stitched in, never myself", () => {
    const stats = computePrivateStats(
      state([
        thread("t1", [stitch("t1-s1", "t1")]),
        thread("t2", [
          stitch("t2-s1", "t2", {
            signature: "anonymous",
            penName: null,
          }),
        ]),
        thread("t3", [
          stitch("t3-s1", "t3", { isMine: false, penName: "moth" }),
        ]),
      ]),
      {
        // moth keeps two of my threads but counts once; heron keeps
        // one; my own keep never counts; a keeper of a thread with
        // no stitch of mine (t3) never counts.
        t1: ["moth", "heron", "late_ferry"],
        t2: ["moth"],
        t3: ["heron", "wren"],
      },
    );
    expect(stats.keptByReaders).toBe(2);
  });

  it("is zero when nobody kept my writing", () => {
    const stats = computePrivateStats(state([thread("t1", [stitch("t1-s1", "t1")])]));
    expect(stats.keptByReaders).toBe(0);
  });
});
