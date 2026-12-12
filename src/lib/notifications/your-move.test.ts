import { describe, expect, it } from "vitest";
import { deriveStrands, unseenStitches } from "@/domain/rules";
import type { Me, Stitch, Thread } from "@/domain/types";
import {
  deriveYourMoveHeads,
  type MoveThreadInput,
  type VisibleStitchForMove,
} from "./your-move";

let seq = 0;
function stitch(overrides: Partial<Stitch> = {}): Stitch {
  seq += 1;
  return {
    id: `stitch-${seq}`,
    threadId: "thread-1",
    parentStitchId: null,
    hand: "hand-other",
    signature: "anonymous",
    penName: null,
    isMine: false,
    text: "some words here now",
    createdAt: "2026-06-10T09:00:00.000Z",
    ...overrides,
  };
}

function domainThread(input: Stitch[]): Thread {
  const stitches = input.map((entry, index) =>
    index === 0 || entry.parentStitchId !== null
      ? entry
      : { ...entry, parentStitchId: input[index - 1]?.id ?? null },
  );
  return {
    id: "thread-1",
    form: "fragment",
    title: null,
    seed: null,
    tags: [],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: "2026-06-10T08:00:00.000Z",
    knottedAt: null,
    keptByMe: false,
    stitches,
    strands: deriveStrands({ stitches, knottedAt: null }),
  };
}

function domainMe(overrides: Partial<Me> = {}): Me {
  return {
    id: "me-1",
    penName: "me",
    claimed: true,
    keptDates: [],
    spoolByUnit: { word: 0, char: 0 },
    wordsUsedToday: 0,
    lastSignature: null,
    following: [],
    keeps: [],
    readLanguages: [],
    blockedHands: [],
    ...overrides,
  };
}

const BUCKET = new Date("2026-06-10T10:01:00.000Z");

function toInput(
  thread: Thread,
  me: Me,
  bucketStart: Date = BUCKET,
): MoveThreadInput {
  const mine = thread.stitches.find((s) => s.isMine);
  return {
    threadId: thread.id,
    title: thread.title,
    knottedAt: thread.knottedAt,
    hiddenAt: null,
    openingHidden: false,
    visibleStitches: thread.stitches.map(
      (s, index): VisibleStitchForMove => ({
        id: s.id,
        threadId: s.threadId,
        handId: s.hand,
        seq: index + 1,
        signature: s.signature,
        displayPenName: s.penName,
        text: s.text,
        createdAt: s.createdAt,
      }),
    ),
    myHandId: mine?.hand ?? null,
    markerStitchId: me.lastReadStitchIds?.[thread.id] ?? null,
    blockedHandIds: new Set(
      me.blockedHands
        .filter((b) => b.threadId === thread.id)
        .map((b) => b.hand),
    ),
    bucketStart,
  };
}

describe("deriveYourMoveHeads vs domain unseenStitches", () => {
  it("head matches the last unseen stitch (marker present)", () => {
    const mine = stitch({ hand: "hand-me", isMine: true });
    const first = stitch({ text: "first new words arrive here" });
    const reply = stitch({
      hand: "hand-me",
      isMine: true,
      text: "my own reply after",
    });
    const named = stitch({
      signature: "named",
      penName: "marrow",
      text: "named words from marrow today",
      createdAt: "2026-06-10T09:30:00.000Z",
    });
    const thread = domainThread([mine, first, reply, named]);
    const me = domainMe({
      lastReadStitchIds: { "thread-1": mine.id },
    });
    const unseen = unseenStitches(thread, me);
    expect(unseen.map((s) => s.id)).toEqual([first.id, named.id]);

    const heads = deriveYourMoveHeads([toInput(thread, me)]);
    expect(heads).toHaveLength(1);
    expect(heads[0]?.stitchId).toBe(unseen[unseen.length - 1]?.id);
    expect(heads[0]).toMatchObject({
      threadId: "thread-1",
      actorPenName: "marrow",
      stitchLead: "named words from marrow today",
      // hand order: hand-me (1), hand-other (2) — the named head is
      // hand-other's second stitch.
      colorSeq: 2,
      createdAt: "2026-06-10T09:30:00.000Z",
    });
  });

  it("no marker falls back to my last stitch; blocked hands never count", () => {
    const mine = stitch({ hand: "hand-me", isMine: true });
    const blocked = stitch({ hand: "hand-blocked" });
    const visible = stitch({ hand: "hand-other" });
    const thread = domainThread([mine, blocked, visible]);
    const me = domainMe({
      blockedHands: [{ threadId: "thread-1", hand: "hand-blocked" }],
    });
    expect(unseenStitches(thread, me).map((s) => s.id)).toEqual([visible.id]);
    const heads = deriveYourMoveHeads([toInput(thread, me)]);
    expect(heads).toHaveLength(1);
    expect(heads[0]?.stitchId).toBe(visible.id);
    expect(heads[0]?.actorPenName).toBeNull();
    expect(heads[0]?.stitchLead).toBe("some words here now");
  });

  it("no marker and no stitch of mine means nothing is new", () => {
    const thread = domainThread([stitch({}), stitch({})]);
    const me = domainMe();
    expect(unseenStitches(thread, me)).toEqual([]);
    expect(deriveYourMoveHeads([toInput(thread, me)])).toEqual([]);
  });

  it("a current-minute head falls back to the previous unseen stitch", () => {
    const mine = stitch({ hand: "hand-me", isMine: true });
    const older = stitch({ createdAt: "2026-06-10T09:59:00.000Z" });
    const held = stitch({ createdAt: "2026-06-10T10:00:00.000Z" });
    const thread = domainThread([mine, older, held]);
    const me = domainMe({ lastReadStitchIds: { "thread-1": mine.id } });
    // Polling inside minute 10:00 (bucket start 10:00).
    const heads = deriveYourMoveHeads([
      toInput(thread, me, new Date("2026-06-10T10:00:00.000Z")),
    ]);
    expect(heads).toHaveLength(1);
    expect(heads[0]?.stitchId).toBe(older.id);
    // Thread absent when the only unseen stitch is held.
    const only = domainThread([mine, held]);
    expect(
      deriveYourMoveHeads([
        toInput(only, me, new Date("2026-06-10T10:00:00.000Z")),
      ]),
    ).toEqual([]);
  });

  it("sorts heads by createdAt desc and caps at three", () => {
    const threads: Thread[] = [];
    const me = domainMe();
    for (let i = 0; i < 5; i += 1) {
      const mine = stitch({ hand: "hand-me", isMine: true });
      const other = stitch({
        threadId: `thread-${i}`,
        createdAt: `2026-06-10T09:0${i}:00.000Z`,
      });
      const thread = domainThread([mine, other]);
      thread.id = `thread-${i}`;
      threads.push(thread);
    }
    const heads = deriveYourMoveHeads(
      threads.map((t) => toInput(t, me)),
    );
    expect(heads).toHaveLength(3);
    expect(heads.map((h) => h.threadId)).toEqual([
      "thread-4",
      "thread-3",
      "thread-2",
    ]);
  });
});
