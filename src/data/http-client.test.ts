import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedCard } from "@/domain/types";
import type { HandMark, Me, Thread } from "@/domain/types";
import type { PollResponse } from "@/lib/notifications/poll-service";
import { deriveStrands } from "@/domain/rules";
import { StitchedError } from "./errors";
import {
  createMemoryDraftStore,
  accountHashFor,
  type DraftStore,
} from "./draft-store";
import {
  makeHttpClient,
  mapTransportError,
  type HttpStitchedClient,
  type HttpTransport,
} from "./http-client";

const NOW = "2026-06-10T12:00:00.000Z";

function makeMe(overrides: Partial<Me> = {}): Me {
  return {
    id: "writer-a",
    penName: "marrow",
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

function makeThread(overrides: Partial<Thread> = {}): Thread {
  const base: Thread = {
    id: "thread-1",
    form: "fragment",
    title: null,
    seed: null,
    tags: [],
    lang: "en",
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: "2026-06-10T11:00:00.000Z",
    knottedAt: null,
    keptByMe: false,
    stitches: [
      {
        id: "stitch-1",
        threadId: "thread-1",
        parentStitchId: null,
        hand: "hand-1",
        signature: "named",
        penName: "marrow",
        isMine: true,
        text: "the harbour at dawn",
        createdAt: "2026-06-10T11:00:00.000Z",
      },
    ],
    strands: [],
    ...overrides,
  };
  const stitches = base.stitches.map((entry, index) =>
    index === 0 || entry.parentStitchId !== null
      ? entry
      : { ...entry, parentStitchId: base.stitches[index - 1]?.id ?? null },
  );
  return {
    ...base,
    stitches,
    strands: overrides.strands ?? deriveStrands({ stitches, knottedAt: base.knottedAt }),
  };
}

function bellRow(overrides: Partial<PollResponse["notifications"][number]> = {}): PollResponse["notifications"][number] {
  return {
    id: "notif-1",
    kind: "stitched",
    threadId: "thread-1",
    actorPenName: "sabel",
    stitchId: "stitch-2",
    stitchLead: "second hands answer",
    threadLabel: "the harbour at dawn",
    colorSeq: 2,
    createdAt: "2026-06-10T11:30:00.000Z",
    read: false,
    ...overrides,
  };
}

function emptyPoll(overrides: Partial<PollResponse> = {}): PollResponse {
  return { cursor: null, nextCursor: null, notifications: [], yourMove: [], unreadCount: 0, ...overrides };
}

const MARK: HandMark = {
  id: "mark-1",
  width: 100,
  height: 40,
  strokes: [
    [10, 10, 90, 10, 90, 30, 10, 30],
  ],
  createdAt: NOW,
};

function cardWithMark(overrides: Partial<FeedCard> = {}): FeedCard {
  return {
    id: "thread-1",
    form: "story",
    title: "Marked",
    lang: "en",
    seed: null,
    tags: [],
    dailyLineId: null,
    dailyLineHead: null,
    strands: [{ endStitchId: "s3", length: 3, knotted: true }],
    strandCount: 1,
    defaultStrandEndId: "s3",
    stitchCount: 3,
    wordCount: 9,
    charCount: 27,
    handCount: 2,
    knottedAt: NOW,
    lastStitchAt: NOW,
    lastSnippet: null,
    openingSnippet: null,
    bucket: "just-opened",
    visibleStitches: [
      { id: "s1", parentStitchId: null, text: "one two three", signature: "named", penName: "marrow", isMine: false, handMarkId: "mark-1", colorSeq: 0 },
      { id: "s2", parentStitchId: "s1", text: "four five six", signature: "anonymous", penName: null, isMine: false, handMarkId: null, colorSeq: 1 },
      { id: "s3", parentStitchId: "s2", text: "seven eight nine", signature: "named", penName: "marrow", isMine: false, handMarkId: "mark-1", colorSeq: 0 },
    ],
    ...overrides,
  };
}

type FakeState = {
  me: Me | null;
  poll: PollResponse;
  thread: Thread | null;
  stats: { threadsStitched: number; keptCount: number; asOf: string } | null;
};

function makeTransport(state: FakeState): HttpTransport & { calls: string[] } {
  const calls: string[] = [];
  const transport: HttpTransport = {
    fetchFeedPage: async () => {
      calls.push("fetchFeedPage");
      return { cards: [], nextCursor: null };
    },
    fetchThread: async (id) => {
      calls.push("fetchThread");
      return state.thread !== null && state.thread.id === id ? state.thread : null;
    },
    fetchProfilePage: async (penName) => {
      calls.push("fetchProfilePage");
      return {
        profile: {
          penName,
          isMe: state.me?.penName === penName,
          isFollowing: false,
          threads: [],
          namedStitchCount: 0,
          handMark: null,
          publicStats: state.stats,
        },
        nextCursor: null,
      };
    },
    getInviteCandidates: async () => [],
    fetchSeed: async () => ({ word: "marrow", gloss: "the inner part" }),
    fetchSentInvites: async () => [],
    getMyStats: async () => ({
      threadsStitched: 0,
      keptCount: 0,
      anonymousStitches: null,
      namedStitches: 0,
    }),
    getMeState: async () => {
      calls.push("getMeState");
      return state.me === null ? null : { me: state.me, sentInvites: [] };
    },
    search: async () => ({ writers: [], tags: [], threads: [] }),
    suggestTags: async () => [],
    openThread: async (input) =>
      makeThread({
        id: "opened-1",
        stitches: [
          {
            id: "stitch-open",
            threadId: "opened-1",
            parentStitchId: null,
            hand: "hand-1",
            signature: input.signature,
            penName: "marrow",
            isMine: true,
            text: input.text,
            createdAt: NOW,
          },
        ],
      }),
    addStitch: async (input) => ({
      id: "stitch-new",
      threadId: input.threadId,
      parentStitchId: input.afterStitchId ?? "stitch-1",
      hand: "hand-1",
      signature: input.signature,
      penName: "marrow",
      isMine: true,
      text: input.text,
      createdAt: NOW,
    }),
    knot: async () => undefined,
    invite: async () => undefined,
    toggleKeep: async () => undefined,
    toggleFollow: async () => undefined,
    block: async () => undefined,
    report: async () => undefined,
    markNotificationsRead: async () => undefined,
    markThreadRead: async () => undefined,
    setReadLanguages: async () => undefined,
    setHandMark: async () => undefined,
    claimPenName: async () => undefined,
    checkPenNameAvailability: async () => ({ available: true }),
    requestMagicLink: async () => undefined,
    signOut: async () => undefined,
    signOutEverywhere: async () => {
      calls.push("signOutEverywhere");
    },
    pollOnce: async () => state.poll,
  };
  return Object.assign(transport, { calls });
}

const clients: HttpStitchedClient[] = [];

function makeClient(
  state: FakeState,
  draftStore?: DraftStore,
): { client: HttpStitchedClient; transport: HttpTransport & { calls: string[] }; store: DraftStore } {
  const transport = makeTransport(state);
  const store = draftStore ?? createMemoryDraftStore();
  const client = makeHttpClient({ transport, draftStore: store, autoStart: false, gateUntilStart: true });
  clients.push(client);
  return { client, transport, store };
}

function collectKeys(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    for (const entry of value) collectKeys(entry, out);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, entry] of Object.entries(value)) {
      out.add(key);
      collectKeys(entry, out);
    }
  }
  return out;
}

beforeEach(() => {
  globalThis.localStorage?.clear();
});

afterEach(() => {
  for (const client of clients.splice(0)) client.dispose();
  vi.restoreAllMocks();
});

describe("http client", () => {
  it("poll patch notifies notification subscribers only", async () => {
    const state: FakeState = { me: makeMe(), poll: emptyPoll(), thread: null, stats: null };
    const { client, transport } = makeClient(state);
    await client.start();
    const counts = { notifications: 0, feed: 0, me: 0, threads: 0 };
    client.subscribeSurface("notifications", () => { counts.notifications += 1; });
    client.subscribeSurface("feed", () => { counts.feed += 1; });
    client.subscribeSurface("me", () => { counts.me += 1; });
    client.subscribeSurface("threads", () => { counts.threads += 1; });

    state.poll = emptyPoll({ notifications: [bellRow()], unreadCount: 1 });
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => {
      expect(client.getSnapshot().notifications).toHaveLength(1);
    });
    expect(counts.notifications).toBeGreaterThan(0);
    expect(counts.feed).toBe(0);
    expect(counts.me).toBe(0);
    expect(counts.threads).toBe(0);
    expect(transport.calls).not.toContain("fetchFeedPage");
    expect(client.getSnapshot().notifications[0]).toMatchObject({
      id: "notif-1",
      penName: "sabel",
      stitchLead: "second hands answer",
    });
    expect(client.getUnreadCount()).toBe(1);
  });

  it("fetchProfilePage patches exactly one publicStatsByPenName entry", async () => {
    const state: FakeState = {
      me: makeMe(),
      poll: emptyPoll(),
      thread: null,
      stats: { threadsStitched: 3, keptCount: 4, asOf: "2026-06-10" },
    };
    const { client } = makeClient(state);
    await client.start();
    await client.fetchProfilePage("sabel");
    expect([...client.publicStatsByPenName.entries()]).toEqual([
      ["sabel", { threadsStitched: 3, keptCount: 4, asOf: "2026-06-10" }],
    ]);
    state.stats = { threadsStitched: 5, keptCount: 4, asOf: "2026-06-11" };
    await client.fetchProfilePage("sabel");
    expect(client.publicStatsByPenName.size).toBe(1);
    expect(client.publicStatsByPenName.get("sabel")?.threadsStitched).toBe(5);
    expect(await client.getPublicStats("sabel")).toEqual({
      threadsStitched: 5,
      keptCount: 4,
      asOf: "2026-06-11",
    });
  });

  it("fetchFeedPage primes visible hand marks in one batched lookup (D-51)", async () => {
    const state: FakeState = { me: makeMe(), poll: emptyPoll(), thread: null, stats: null };
    const { client, transport } = makeClient(state);
    await client.start();
    const lookups: string[][] = [];
    transport.fetchFeedPage = async () => ({ cards: [cardWithMark()], nextCursor: null });
    transport.fetchHandMarksByIds = async (ids) => {
      lookups.push([...ids]);
      return [MARK];
    };
    const page = await client.fetchFeedPage("knotted");
    expect(page.cards).toHaveLength(1);
    // One batched call, the repeated pin deduped, anonymous excluded.
    expect(lookups).toEqual([["mark-1"]]);
    await expect(client.fetchHandMarksByIds!(["mark-1"])).resolves.toEqual([MARK]);
    expect(lookups).toHaveLength(1);
  });

  it("fetchProfilePage primes hand marks for the profile cards (D-51)", async () => {
    const state: FakeState = { me: makeMe(), poll: emptyPoll(), thread: null, stats: null };
    const { client, transport } = makeClient(state);
    await client.start();
    const lookups: string[][] = [];
    transport.fetchProfilePage = async (penName) => ({
      profile: {
        penName,
        isMe: false,
        isFollowing: false,
        threads: [cardWithMark()],
        namedStitchCount: 2,
        handMark: MARK,
        publicStats: null,
      },
      nextCursor: null,
    });
    transport.fetchHandMarksByIds = async (ids) => {
      lookups.push([...ids]);
      return [MARK];
    };
    await client.fetchProfilePage("marrow");
    expect(lookups).toEqual([["mark-1"]]);
    await expect(client.fetchHandMarksByIds!(["mark-1"])).resolves.toEqual([MARK]);
    expect(lookups).toHaveLength(1);
  });

  it("fetchHandMarksByIds fetches only missing ids and dedupes its input", async () => {
    const state: FakeState = { me: makeMe(), poll: emptyPoll(), thread: null, stats: null };
    const { client, transport } = makeClient(state);
    await client.start();
    const other: HandMark = { ...MARK, id: "mark-2" };
    const lookups: string[][] = [];
    transport.fetchHandMarksByIds = async (ids) => {
      lookups.push([...ids]);
      return ids.flatMap((id) => (id === "mark-1" ? [MARK] : id === "mark-2" ? [other] : []));
    };
    await expect(client.fetchHandMarksByIds!(["mark-1", "mark-1"])).resolves.toEqual([MARK]);
    await expect(client.fetchHandMarksByIds!(["mark-1", "mark-2", "mark-unknown"])).resolves.toEqual([MARK, other]);
    expect(lookups).toEqual([["mark-1"], ["mark-2", "mark-unknown"]]);
  });

  it("a failed hand-mark prime never fails the feed page (D-51)", async () => {
    const state: FakeState = { me: makeMe(), poll: emptyPoll(), thread: null, stats: null };
    const { client, transport } = makeClient(state);
    await client.start();
    transport.fetchFeedPage = async () => ({ cards: [cardWithMark()], nextCursor: null });
    transport.fetchHandMarksByIds = async () => {
      throw new TypeError("failed to fetch");
    };
    const page = await client.fetchFeedPage("open");
    expect(page.cards).toHaveLength(1);
    await expect(client.fetchHandMarksByIds!(["mark-1"])).rejects.toMatchObject({ code: "offline" });
  });

  it("identity change wipes feed/thread/profile/notification caches", async () => {
    const state: FakeState = {
      me: makeMe(),
      poll: emptyPoll({ notifications: [bellRow()], unreadCount: 1 }),
      thread: makeThread(),
      stats: { threadsStitched: 1, keptCount: 2, asOf: "2026-06-10" },
    };
    const { client } = makeClient(state);
    await client.start();
    await client.fetchThread("thread-1");
    await client.fetchProfilePage("sabel");
    await client.fetchFeedPage("open");
    expect(client.getSnapshot().threads).toHaveLength(1);
    expect(client.getSnapshot().notifications).toHaveLength(1);
    expect(client.publicStatsByPenName.size).toBe(1);

    state.me = makeMe({ id: "writer-b", penName: "sabel" });
    state.thread = null;
    await client.toggleFollow("sabel");
    const snapshot = client.getSnapshot();
    expect(snapshot.me?.id).toBe("writer-b");
    expect(snapshot.threads).toEqual([]);
    expect(snapshot.notifications).toEqual([]);
    expect(client.publicStatsByPenName.size).toBe(0);
    expect(client.getUnreadCount()).toBe(0);
  });

  it("caches search by exact query and probes synchronously (perf item 2)", async () => {
    const state: FakeState = { me: makeMe(), poll: emptyPoll(), thread: null, stats: null };
    const { client, transport } = makeClient(state);
    await client.start();
    const found = { writers: [{ penName: "marrow", handMark: null }], tags: [], threads: [] };
    let calls = 0;
    transport.search = async () => {
      calls += 1;
      return found;
    };
    expect(client.cachedSearch?.({ q: "harbour" })).toBeNull();
    await expect(client.search({ q: "harbour" })).resolves.toEqual(found);
    await expect(client.search({ q: "harbour" })).resolves.toEqual(found);
    expect(calls).toBe(1);
    expect(client.cachedSearch?.({ q: "harbour" })).toEqual(found);
    // A different language scope is a different cache key.
    await client.search({ q: "harbour", allLanguages: true });
    expect(calls).toBe(2);
    expect(client.cachedSearch?.({ q: "harbour", allLanguages: true })).toEqual(found);
    expect(client.cachedSearch?.({ q: "harbour" })).toEqual(found);
  });

  it("shares one suggestTags call across concurrent and repeat prefixes (item 2)", async () => {
    const state: FakeState = { me: makeMe(), poll: emptyPoll(), thread: null, stats: null };
    const { client, transport } = makeClient(state);
    await client.start();
    let calls = 0;
    transport.suggestTags = async (prefix) => {
      calls += 1;
      return [`${prefix}-tag`];
    };
    const [first, second] = await Promise.all([client.suggestTags(""), client.suggestTags("")]);
    expect(first).toEqual(["-tag"]);
    expect(second).toEqual(["-tag"]);
    expect(calls).toBe(1);
    await client.suggestTags("");
    expect(calls).toBe(1);
    await client.suggestTags("har");
    expect(calls).toBe(2);
  });

  it("never caches a failed search (item 2)", async () => {
    const state: FakeState = { me: null, poll: emptyPoll(), thread: null, stats: null };
    const { client, transport } = makeClient(state);
    await client.start();
    let calls = 0;
    transport.search = async () => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error("too many"), { status: 429 });
      return { writers: [], tags: [], threads: [] };
    };
    await expect(client.search({ q: "x" })).rejects.toMatchObject({ code: "rate-limited" });
    await expect(client.search({ q: "x" })).resolves.toEqual({ writers: [], tags: [], threads: [] });
    expect(calls).toBe(2);
    expect(client.cachedSearch?.({ q: "x" })).toEqual({ writers: [], tags: [], threads: [] });
  });

  it("wipes search caches on identity change and on reader-filter change (item 2)", async () => {
    const state: FakeState = { me: makeMe(), poll: emptyPoll(), thread: null, stats: null };
    const { client, transport } = makeClient(state);
    await client.start();
    let calls = 0;
    transport.search = async () => {
      calls += 1;
      return { writers: [], tags: [], threads: [] };
    };
    await client.search({ q: "harbour" });
    expect(calls).toBe(1);
    // Same identity, same reader filters: the cached answer stands.
    await client.toggleFollow("sabel");
    await client.search({ q: "harbour" });
    expect(calls).toBe(1);
    // Same identity, new read languages: reader-filtered rows must
    // not survive — the cache wipes even though the account did not
    // change.
    state.me = makeMe({ readLanguages: ["es"] });
    await client.toggleFollow("sabel");
    await client.search({ q: "harbour" });
    expect(calls).toBe(2);
    // Identity change wipes through the private-cache wipe.
    state.me = makeMe({ id: "writer-b", penName: "sabel", readLanguages: ["es"] });
    await client.toggleFollow("sabel");
    await client.search({ q: "harbour" });
    expect(calls).toBe(3);
  });

  it("bounds the search cache to the most recent queries (LRU, item 2)", async () => {
    const state: FakeState = { me: makeMe(), poll: emptyPoll(), thread: null, stats: null };
    const { client, transport } = makeClient(state);
    await client.start();
    let calls = 0;
    transport.search = async () => {
      calls += 1;
      return { writers: [], tags: [], threads: [] };
    };
    for (let i = 0; i <= 50; i += 1) {
      await client.search({ q: `q${i}` });
    }
    expect(calls).toBe(51);
    await client.search({ q: "q50" }); // most recent: still resident
    expect(calls).toBe(51);
    await client.search({ q: "q0" }); // evicted: fetched again
    expect(calls).toBe(52);
  });

  it("snapshot recursive scan finds no ownerPenName/keepsBy/rank/keepCount keys", async () => {
    const state: FakeState = {
      me: makeMe(),
      poll: emptyPoll({ notifications: [bellRow()] }),
      thread: makeThread(),
      stats: { threadsStitched: 1, keptCount: 2, asOf: "2026-06-10" },
    };
    const { client } = makeClient(state);
    await client.start();
    await client.fetchThread("thread-1");
    await client.fetchProfilePage("sabel");
    const keys = collectKeys(JSON.parse(JSON.stringify(client.getSnapshot())) as unknown);
    for (const forbidden of ["ownerPenName", "keepsBy", "rank", "keepCount"]) {
      expect(keys.has(forbidden), `forbidden ${forbidden}`).toBe(false);
    }
    expect(client.getSnapshot().threads[0]?.stitches[0]?.penName).toBe("marrow");
  });

  it("429 maps rate-limited and network throw maps offline", async () => {
    const state: FakeState = { me: null, poll: emptyPoll(), thread: null, stats: null };
    const { client, transport } = makeClient(state);
    await client.start();
    transport.search = async () => {
      throw Object.assign(new Error("too many"), { status: 429 });
    };
    await expect(client.search({ q: "x" })).rejects.toMatchObject({ code: "rate-limited" });
    transport.suggestTags = async () => {
      throw new TypeError("failed to fetch");
    };
    await expect(client.suggestTags("x")).rejects.toMatchObject({ code: "offline" });
    transport.search = async () => {
      throw new StitchedError("invalid-hand-mark");
    };
    await expect(client.search({ q: "x" })).rejects.toMatchObject({ code: "invalid-hand-mark" });
    expect(mapTransportError(new Error("boom")).code).toBe("unknown");
  });

  it("passes the plan-20 moderation codes by code and by message (D-53)", () => {
    for (const code of ["not-a-stitch", "second-read"] as const) {
      expect(mapTransportError(Object.assign(new Error("x"), { code })).code).toBe(code);
      expect(mapTransportError(new Error(code)).code).toBe(code);
      expect(mapTransportError(new StitchedError(code)).code).toBe(code);
    }
  });
  it("thread-moved keeps its unseen stitches across the transport (ST0)", async () => {
    const unseen = [
      {
        id: "stitch-2",
        threadId: "thread-1",
        parentStitchId: "stitch-1",
        hand: "hand-1",
        signature: "named" as const,
        penName: "marrow",
        isMine: false,
        text: "the quiet ferry holds another sentence",
        createdAt: NOW,
      },
    ];
    const mapped = mapTransportError(
      Object.assign(new Error("moved"), { code: "thread-moved", newStitches: unseen }),
    );
    expect(mapped.code).toBe("thread-moved");
    expect(mapped.newStitches?.map((stitch) => stitch.id)).toEqual(["stitch-2"]);
    const state: FakeState = { me: makeMe(), poll: emptyPoll(), thread: makeThread(), stats: null };
    const { client, transport } = makeClient(state);
    await client.start();
    transport.addStitch = async () => {
      throw new StitchedError("thread-moved", "someone stitched while you wrote", {
        newStitches: unseen,
      });
    };
    const error: unknown = await client
      .addStitch({
        threadId: "thread-1",
        text: "my kept draft words stay",
        signature: "named",
        clientMutationId: "mutation-moved",
        afterStitchId: "stitch-1",
      })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StitchedError);
    expect((error as StitchedError).newStitches?.[0]?.parentStitchId).toBe("stitch-1");
  });

  it("retry reuses the same clientMutationId", async () => {
    const state: FakeState = { me: makeMe(), poll: emptyPoll(), thread: makeThread(), stats: null };
    const { client, transport } = makeClient(state);
    await client.start();
    const seen: string[] = [];
    let attempts = 0;
    transport.addStitch = async (input) => {
      seen.push(input.clientMutationId);
      attempts += 1;
      if (attempts === 1) throw new TypeError("failed to fetch");
      return {
        id: "stitch-retry",
        threadId: input.threadId,
        parentStitchId: input.afterStitchId ?? "stitch-1",
        hand: "hand-1",
        signature: input.signature,
        penName: "marrow",
        isMine: true,
        text: input.text,
        createdAt: NOW,
      };
    };
    const input = {
      threadId: "thread-1",
      text: "retry me gently",
      signature: "named" as const,
      clientMutationId: "mutation-42",
    };
    await expect(client.addStitch(input)).rejects.toMatchObject({ code: "offline" });
    const stitch = await client.addStitch(input);
    expect(stitch.id).toBe("stitch-retry");
    expect(seen).toEqual(["mutation-42", "mutation-42"]);
  });

  it("signed-out draft visible only in signed-out partition until transferSignedOutDraft", async () => {
    const state: FakeState = { me: null, poll: emptyPoll(), thread: null, stats: null };
    const store = createMemoryDraftStore();
    const { client } = makeClient(state, store);
    await client.start();
    await client.saveDraft!({
      kind: "stitch",
      threadId: "thread-9",
      text: "trial words rest here",
      signature: null,
      updatedAt: NOW,
    });
    expect(client.getSnapshot().drafts).toHaveLength(1);
    expect([...store.records.keys()]).toEqual([
      `signed-out:stitch:thread-9`,
    ]);

    const hashB = await accountHashFor("writer-b");
    await store.transferSignedOutDraft({ kind: "stitch", threadId: "thread-9" }, hashB);
    expect([...store.records.keys()]).toEqual([`${hashB}:stitch:thread-9`]);

    state.me = makeMe({ id: "writer-b", penName: "sabel" });
    await client.claimPenName({
      penName: "sabel",
      timezone: "UTC",
      readLanguages: [],
      acceptTerms: true,
      ageAttestation: true,
      turnstileToken: "token",
    });
    expect(client.getSnapshot().drafts).toEqual([
      expect.objectContaining({ text: "trial words rest here" }),
    ]);
    expect(client.accountHash()).toBe(hashB);
  });

  it("signOutEverywhere wipes stores on the response before the next me fetch", async () => {
    const state: FakeState = {
      me: makeMe(),
      poll: emptyPoll({ notifications: [bellRow()] }),
      thread: makeThread(),
      stats: null,
    };
    const { client, transport } = makeClient(state);
    await client.start();
    await client.fetchThread("thread-1");
    await client.saveDraft!({
      kind: "stitch",
      threadId: "thread-1",
      text: "private words",
      signature: null,
      updatedAt: NOW,
    });
    expect(client.getSnapshot().notifications).toHaveLength(1);

    let wipedBeforeRefetch = false;
    const originalGetMeState = transport.getMeState.bind(transport);
    transport.getMeState = async () => {
      wipedBeforeRefetch =
        client.getSnapshot().notifications.length === 0 &&
        client.getSnapshot().me === null;
      state.me = null;
      return originalGetMeState();
    };
    state.me = null;
    await client.signOutEverywhere();
    expect(wipedBeforeRefetch).toBe(true);
    expect(client.getSnapshot().me).toBeNull();
    expect(client.getSnapshot().threads).toEqual([]);
    expect(client.getSnapshot().notifications).toEqual([]);
  });

  it("signIn never exists in the HTTP client", async () => {
    const state: FakeState = { me: null, poll: emptyPoll(), thread: null, stats: null };
    const { client } = makeClient(state);
    await client.start();
    await expect(client.signIn({ penName: "marrow" })).rejects.toMatchObject({
      code: "not-allowed",
    });
  });
});

describe("http client start gate (ui1 bug 4b)", () => {
  it("reads fired before start never reach the transport once disposed (the sim shell)", async () => {
    const state: FakeState = { me: null, poll: emptyPoll(), thread: null, stats: null };
    const { client, transport } = makeClient(state);
    transport.calls.length = 0;

    /* The shell is mounted inert (autoStart: false); screens fire their
       first reads straight away. Dispose settles them as empty pages
       without a single transport call — no HTTP 500s in sim mode. */
    const feed = client.fetchFeedPage("open");
    const thread = client.fetchThread("thread-1");
    const profile = client.fetchProfilePage("marrow");
    const search = client.search({ q: "harbour" });
    client.dispose();

    await expect(feed).resolves.toEqual({ cards: [], nextCursor: null });
    await expect(thread).resolves.toBeNull();
    await expect(profile).resolves.toEqual({ profile: null, nextCursor: null });
    await expect(search).resolves.toEqual({ writers: [], tags: [], threads: [] });
    expect(transport.calls).toEqual([]);
  });

  it("reads fired before start proceed once start runs (http mode)", async () => {
    const state: FakeState = { me: makeMe(), poll: emptyPoll(), thread: makeThread(), stats: null };
    const { client, transport } = makeClient(state);
    transport.calls.length = 0;

    const feed = client.fetchFeedPage("open");
    await client.start();
    await feed;
    expect(transport.calls).toContain("fetchFeedPage");
  });

  it("mutations fired before start reject offline without the transport", async () => {
    const state: FakeState = { me: makeMe(), poll: emptyPoll(), thread: null, stats: null };
    const { client, transport } = makeClient(state);
    transport.calls.length = 0;

    const knots = client.knot("thread-1");
    client.dispose();
    await expect(knots).rejects.toMatchObject({ code: "offline" });
    expect(transport.calls).toEqual([]);
  });
});

describe("http client profile note contract (wave 8)", () => {
  it("saves a note through the transport and refreshes me", async () => {
    const state: FakeState = { me: makeMe(), poll: emptyPoll(), thread: null, stats: null };
    const { client, transport } = makeClient(state);
    await client.start();
    const saved: (string | null)[] = [];
    transport.setProfileNote = async (note) => {
      saved.push(note);
      state.me = makeMe({ profileNote: note });
    };

    await client.setProfileNote?.("a note for readers.");
    expect(saved).toEqual(["a note for readers."]);
    expect(client.getSnapshot().me?.profileNote).toBe("a note for readers.");
  });

  it("clears a note with null", async () => {
    const state: FakeState = {
      me: makeMe({ profileNote: "a note for readers." }),
      poll: emptyPoll(),
      thread: null,
      stats: null,
    };
    const { client, transport } = makeClient(state);
    await client.start();
    transport.setProfileNote = async (note) => {
      state.me = makeMe({ profileNote: note });
    };

    await client.setProfileNote?.(null);
    expect(client.getSnapshot().me?.profileNote ?? null).toBeNull();
  });

  it("passes a too-long refusal through by code and keeps my note", async () => {
    const state: FakeState = {
      me: makeMe({ profileNote: "kept." }),
      poll: emptyPoll(),
      thread: null,
      stats: null,
    };
    const { client, transport } = makeClient(state);
    await client.start();
    transport.setProfileNote = async () => {
      throw new StitchedError("too-long");
    };

    await expect(client.setProfileNote?.("a".repeat(281))).rejects.toMatchObject({
      code: "too-long",
    });
    expect(client.getSnapshot().me?.profileNote).toBe("kept.");
  });

  it("rejects unknown when the transport predates the note", async () => {
    const state: FakeState = { me: makeMe(), poll: emptyPoll(), thread: null, stats: null };
    const { client, transport } = makeClient(state);
    await client.start();
    delete transport.setProfileNote;

    await expect(client.setProfileNote?.("a note.")).rejects.toMatchObject({
      code: "unknown",
    });
  });
});
