process.env.TZ = "America/New_York";

// Contract conformance matrix (plan 04, E29): one suite per client arm.
// Plan 14a registers the HTTP arm (`makeHttpClient()`) beside the sim
// arm. The HTTP arm's transport is sim-backed (a fake transport over
// a sim instance) so the client mapping — error codes, mutation-id
// retry, snapshot synthesis, draft partitions, poll cursors — runs
// in this unit suite with no database; the real Server Actions are
// exercised by the per-plan integration suites and e2e/14a. Every row
// is either must-match or a named divergence asserted as such below.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StitchedClient } from "@/data/client";
import { errorCode } from "@/data/errors";
import {
  countWords,
  deriveStrands,
  feedCardForThread,
  localDate,
  openFeed,
  unseenStitches,
  visibleStitches,
} from "@/domain/rules";
import type { ClientState, Me, Stitch, Thread } from "@/domain/types";
// eslint-disable-next-line no-restricted-imports -- plan 04: this suite is the sim arm of the conformance matrix by design; plan 14a adds the HTTP arm beside it.
import { createSimClient, type SimClient } from "@/sim/client";
// eslint-disable-next-line no-restricted-imports -- plan 04: perf guard runs the sim search over a crafted corpus.
import { runSearch } from "@/sim/search";
import {
  makeHttpClient,
  type HttpStitchedClient,
  type HttpTransport,
} from "@/data/http-client";
import { createMemoryDraftStore, type DraftStore } from "@/data/draft-store";
import type { PollResponse } from "@/lib/notifications/poll-service";
import goldenJson from "../golden-feeds.json";

type Arm = {
  name: string;
  make: () => StitchedClient;
  /** The sim instance behind a client (backdoor activity helpers). */
  backdoor: (client: StitchedClient) => SimClient;
  /** A client whose draft writes fail, plus the notices it fires. */
  makeFailingDrafts: () => Promise<{ client: StitchedClient; notices: string[] }>;
};

function makeSimClient(): SimClient {
  const client = createSimClient();
  client.hydrate();
  client.setAutoActivity(false);
  return client;
}

const backdoorByClient = new WeakMap<StitchedClient, SimClient>();

function simTransport(sim: SimClient): HttpTransport {
  return {
    fetchFeedPage: (_kind, cursor) => sim.fetchFeedPage(_kind, cursor),
    fetchThread: (id) => sim.fetchThread(id),
    fetchProfilePage: (penName, cursor) => sim.fetchProfilePage(penName, cursor),
    fetchHandMarksByIds: (ids) => sim.fetchHandMarksByIds?.(ids) ?? Promise.resolve([]),
    getInviteCandidates: (threadId) => sim.getInviteCandidates(threadId),
    fetchSeed: (lang) => sim.fetchSeed(lang),
    fetchSentInvites: () => sim.fetchSentInvites(),
    getMyStats: () => sim.getMyStats(),
    getPrivateStats: () =>
      sim.getPrivateStats?.() ??
      Promise.resolve({ days: [], includesAnonymous: false, keptByReaders: 0 }),
    getMeState: async () => {
      const state = sim.getSnapshot();
      return state.me === null
        ? null
        : { me: state.me, sentInvites: state.sentInvites ?? [] };
    },
    search: (query) => sim.search(query),
    suggestTags: (prefix) => sim.suggestTags(prefix),
    openThread: (input) => sim.openThread(input),
    addStitch: (input) => sim.addStitch(input),
    knot: (threadId, endStitchId) => sim.knot(threadId, endStitchId),
    invite: (input) => sim.invite(input),
    toggleKeep: (threadId) => sim.toggleKeep(threadId),
    toggleFollow: (penName) => sim.toggleFollow(penName),
    block: (input) => sim.block(input),
    report: (stitchId) => sim.report(stitchId),
    markNotificationsRead: () => sim.markNotificationsRead(),
    markThreadRead: (threadId) => sim.markThreadRead?.(threadId) ?? Promise.resolve(),
    setReadLanguages: (langs) => sim.setReadLanguages(langs),
    setHandMark: (mark) => sim.setHandMark(mark),
    claimPenName: (input) => sim.claimPenName(input),
    checkPenNameAvailability: (penName, token) => sim.checkPenNameAvailability(penName, token),
    requestMagicLink: (input) => sim.requestMagicLink(input),
    signOut: () => sim.signOut(),
    signOutEverywhere: () => sim.signOutEverywhere(),
    pollOnce: async (cursor) => {
      const page = await sim.fetchNotificationsPage(cursor ?? undefined);
      const notifications: PollResponse["notifications"] = page.notifications.map((n) => ({
        id: n.id,
        kind: n.kind,
        threadId: n.threadId,
        actorPenName: n.penName,
        stitchId:
          n.kind === "stitched" ? (n.stitchId ?? null) : null,
        stitchLead: n.stitchLead ?? null,
        threadLabel: "",
        colorSeq: n.colorSeq ?? null,
        createdAt: n.createdAt,
        read: n.read,
      }));
      return {
        cursor: page.nextCursor,
        nextCursor: page.nextCursor,
        notifications,
        yourMove: [],
        unreadCount: notifications.filter((n) => !n.read).length,
      };
    },
  };
}

function makeHttpArmClient(opts: { failDrafts?: boolean } = {}): Promise<{
  client: HttpStitchedClient;
  sim: SimClient;
  notices: string[];
}> {
  const sim = makeSimClient();
  const notices: string[] = [];
  let draftStore: DraftStore = createMemoryDraftStore();
  if (opts.failDrafts) {
    const inner = createMemoryDraftStore();
    draftStore = {
      getDrafts: (hash) => inner.getDrafts(hash),
      saveDraft: async () => {
        notices.push("save-failed");
        throw new Error("QuotaExceededError");
      },
      discardDraft: (hash, key) => inner.discardDraft(hash, key),
      transferSignedOutDraft: (key, hash) => inner.transferSignedOutDraft(key, hash),
      wipeExcept: (hash, preserve) => inner.wipeExcept(hash, preserve),
    };
  }
  const client = makeHttpClient({
    transport: simTransport(sim),
    draftStore,
    autoStart: false,
  });
  backdoorByClient.set(client, sim);
  return Promise.resolve({ client, sim, notices });
}

const arms: Arm[] = [
  {
    name: "sim",
    make: makeSimClient,
    backdoor: (client) => client as SimClient,
    makeFailingDrafts: async () => {
      const sim = makeSimClient();
      const notices: string[] = [];
      sim.setPersistenceHandler((notice) => notices.push(notice));
      await sim.signIn({ penName: "conf_tester" });
      return { client: sim, notices };
    },
  },
  {
    name: "http",
    make: () => {
      // Deferred start: signedIn() signs the backdoor sim in first,
      // then starts the client (see armSignIn below).
      const sim = makeSimClient();
      const client = makeHttpClient({
        transport: simTransport(sim),
        draftStore: createMemoryDraftStore(),
        autoStart: false,
      });
      backdoorByClient.set(client, sim);
      return client;
    },
    backdoor: (client) => {
      const sim = backdoorByClient.get(client);
      if (!sim) throw new Error("http arm client has no backdoor sim");
      return sim;
    },
    makeFailingDrafts: async () => {
      const { client, notices } = await makeHttpArmClient({ failDrafts: true });
      const sim = backdoorByClient.get(client) as SimClient;
      await sim.signIn({ penName: "conf_tester" });
      await client.start();
      return { client, notices };
    },
  },
];

const clients: Array<{ dispose?: () => void } | StitchedClient> = [];

async function armSignIn(arm: Arm, client: StitchedClient, penName: string): Promise<void> {
  if (arm.name === "sim") {
    await (client as SimClient).signIn({ penName });
    return;
  }
  await arm.backdoor(client).signIn({ penName });
  await (client as HttpStitchedClient).start();
}
let mutationSeq = 0;
const nextMutationId = (): string => `mutation-${(mutationSeq += 1)}`;

function words(n: number): string {
  return Array.from({ length: n }, () => "word").join(" ");
}

async function signedIn(
  arm: Arm,
  penName = "conf_tester",
): Promise<{ client: StitchedClient; me: Me }> {
  const client = arm.make();
  clients.push(client);
  await armSignIn(arm, client, penName);
  const me = client.getSnapshot().me;
  if (!me) throw new Error("sign-in produced no identity");
  return { client, me };
}

async function openMine(
  client: StitchedClient,
  text: string,
  signature: "named" | "anonymous" = "named",
  tags: string[] = [],
): Promise<Thread> {
  return client.openThread({
    form: "fragment",
    title: null,
    text,
    signature,
    useSeed: false,
    tags,
    clientMutationId: nextMutationId(),
  });
}

const FORBIDDEN_KEYS = new Set([
  "rank",
  "keepCount",
  "publicStatsSnapshot",
  "ownerPenName",
  "userId",
  "writerId",
  "timezone",
  "markHides",
]);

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
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 5, 10, 12, 0, 0));
  globalThis.localStorage?.clear();
});

afterEach(() => {
  for (const client of clients.splice(0)) (client as { dispose?: () => void }).dispose?.();
  vi.clearAllTimers();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

for (const arm of arms) {
  describe(`contract arm: ${arm.name}`, () => {
    it("openThread retry with the same clientMutationId returns the existing thread, one debit", async () => {
      const { client } = await signedIn(arm);
      const id = nextMutationId();
      const first = await client.openThread({
        form: "fragment",
        title: null,
        text: words(5),
        signature: "named",
        useSeed: false,
        tags: [],
        clientMutationId: id,
      });
      const retry = await client.openThread({
        form: "fragment",
        title: null,
        text: words(5),
        signature: "named",
        useSeed: false,
        tags: [],
        clientMutationId: id,
      });
      expect(retry.id).toBe(first.id);
      const me = client.getSnapshot().me;
      expect(me?.wordsUsedToday).toBe(5);
      expect(me?.spoolByUnit.word).toBe(5);
      expect(me?.spoolByUnit.char).toBe(0);
      expect(
        client.getSnapshot().threads.filter((thread) => thread.id === first.id),
      ).toHaveLength(1);
    });

    it("addStitch retry returns the existing stitch with no double debit; char publishes debit only the char pool", async () => {
      const { client } = await signedIn(arm);
      const thread = await openMine(client, words(3));
      const reply = arm.backdoor(client).stitchLatestMineNow();
      expect(reply).toBe(true);
      const id = nextMutationId();
      const stitch = await client.addStitch({
        threadId: thread.id,
        text: words(4),
        signature: "named",
        clientMutationId: id,
      });
      const retry = await client.addStitch({
        threadId: thread.id,
        text: words(4),
        signature: "named",
        clientMutationId: id,
      });
      expect(retry.id).toBe(stitch.id);
      let me = client.getSnapshot().me;
      expect(me?.wordsUsedToday).toBe(7);
      expect(me?.spoolByUnit).toEqual({ word: 7, char: 0 });
      const jaText = "\u6D77\u306F\u6E2F\u306E\u5916\u3067\u5F85\u3061\u7D9A\u3051\u305F";
      // A second thread (the first hand already has two stitches):
      // three word units to open, a fake reply, then the char stitch.
      const second = await openMine(client, words(3));
      arm.backdoor(client).stitchLatestMineNow();
      await client.addStitch({
        threadId: second.id,
        text: jaText,
        signature: "named",
        clientMutationId: nextMutationId(),
      });
      me = client.getSnapshot().me;
      expect(me?.spoolByUnit.word).toBe(10);
      expect(me?.wordsUsedToday).toBe(10);
      expect(me?.spoolByUnit.char).toBe(11);
    });

    it("knot stamps a minute-truncated knottedAt", async () => {
      const { client } = await signedIn(arm);
      const thread = await openMine(client, words(3));
      expect(arm.backdoor(client).stitchLatestMineNow()).toBe(true);
      expect(arm.backdoor(client).stitchLatestMineNow()).toBe(true);
      await client.knot(thread.id);
      const knotted = client.getSnapshot().threads.find((entry) => entry.id === thread.id);
      expect(knotted?.knottedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/);
    });

    it("strands: parent links record the continued stitch and Thread.strands projects unsplit then split", async () => {
      const { client } = await signedIn(arm);
      const backdoor = arm.backdoor(client);
      const thread = await openMine(client, words(3));
      const opening = thread.stitches[0];
      expect(opening?.parentStitchId).toBeNull();
      expect(thread.strands).toEqual([{ endStitchId: opening?.id, length: 1, knotted: false }]);
      expect(backdoor.stitchLatestMineNow()).toBe(true);
      const afterFake = await client.fetchThread(thread.id);
      const fake = afterFake?.stitches[1];
      expect(fake?.parentStitchId).toBe(opening?.id);
      expect(afterFake?.strands).toEqual([{ endStitchId: fake?.id, length: 2, knotted: false }]);
      const mine = await client.addStitch({
        threadId: thread.id,
        text: words(4),
        signature: "named",
        clientMutationId: nextMutationId(),
        afterStitchId: fake?.id ?? "",
      });
      expect(mine.parentStitchId).toBe(fake?.id);
      // A second writer deliberately splits from the fake stitch.
      await backdoor.signOut();
      await backdoor.signIn({ penName: "conf_other" });
      const split = await backdoor.addStitch({
        threadId: thread.id,
        text: words(4),
        signature: "named",
        clientMutationId: nextMutationId(),
        afterStitchId: fake?.id ?? "",
        startStrand: true,
      });
      expect(split.parentStitchId).toBe(fake?.id);
      const splitThread = await client.fetchThread(thread.id);
      expect(splitThread?.strands).toEqual([
        { endStitchId: mine.id, length: 3, knotted: false },
        { endStitchId: split.id, length: 3, knotted: false },
      ]);
    });

    it("strands: thread-moved carries the unseen stitches, spends nothing, and the retargeted retry publishes after them", async () => {
      const { client } = await signedIn(arm);
      const backdoor = arm.backdoor(client);
      const thread = await openMine(client, words(3));
      const openingId = thread.stitches[0]?.id ?? "";
      expect(backdoor.stitchLatestMineNow()).toBe(true);
      expect(backdoor.stitchLatestMineNow()).toBe(true);
      const grown = await client.fetchThread(thread.id);
      const unseen = grown?.stitches.slice(1) ?? [];
      const wordsBefore = client.getSnapshot().me?.wordsUsedToday;
      const mutationId = nextMutationId();
      const error: unknown = await client
        .addStitch({
          threadId: thread.id,
          text: words(4),
          signature: "named",
          clientMutationId: mutationId,
          afterStitchId: openingId,
        })
        .catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: "thread-moved" });
      expect((error as { newStitches?: { id: string }[] }).newStitches?.map((stitch) => stitch.id)).toEqual(
        unseen.map((stitch) => stitch.id),
      );
      expect(client.getSnapshot().me?.wordsUsedToday).toBe(wordsBefore);
      expect((await client.fetchThread(thread.id))?.stitches).toHaveLength(3);
      const lastUnseen = unseen[unseen.length - 1];
      const mine = await client.addStitch({
        threadId: thread.id,
        text: words(4),
        signature: "named",
        clientMutationId: mutationId,
        afterStitchId: lastUnseen?.id ?? "",
      });
      expect(mine.parentStitchId).toBe(lastUnseen?.id);
    });

    it("strands: continuation-limit and strand-limit refuse a third continuation and a fourth strand", async () => {
      const { client } = await signedIn(arm);
      const backdoor = arm.backdoor(client);
      const thread = await openMine(client, words(3));
      const opening = thread.stitches[0]?.id ?? "";
      const asWriter = async (penName: string, afterStitchId: string, startStrand = false) => {
        await backdoor.signOut();
        await backdoor.signIn({ penName });
        return backdoor.addStitch({
          threadId: thread.id,
          text: words(4),
          signature: "named",
          clientMutationId: nextMutationId(),
          afterStitchId,
          startStrand,
        });
      };
      const a = await asWriter("conf_w1", opening);
      await asWriter("conf_w2", opening, true);
      const c = await asWriter("conf_w3", a.id);
      await asWriter("conf_w4", a.id, true);
      await expect(asWriter("conf_w5", opening, true)).rejects.toMatchObject({
        code: "continuation-limit",
      });
      const cont = await asWriter("conf_w6", c.id);
      await expect(asWriter("conf_w7", c.id, true)).rejects.toMatchObject({
        code: "strand-limit",
      });
      const fetched = await client.fetchThread(thread.id);
      expect(fetched?.strands).toHaveLength(3);
      expect(fetched?.stitches).toHaveLength(6);
      expect(cont.parentStitchId).toBe(c.id);
    });

    it("strands: a capped strand knots alone and knotting the last open strand knots the thread", async () => {
      const { client } = await signedIn(arm);
      const backdoor = arm.backdoor(client);
      const thread = await openMine(client, words(3));
      const opening = thread.stitches[0]?.id ?? "";
      const viaBackdoor = async (penName: string, afterStitchId: string, startStrand = false) => {
        await backdoor.signOut();
        await backdoor.signIn({ penName });
        return backdoor.addStitch({
          threadId: thread.id,
          text: words(4),
          signature: "named",
          clientMutationId: nextMutationId(),
          afterStitchId,
          startStrand,
        });
      };
      const a = await viaBackdoor("conf_w1", opening);
      await backdoor.signOut();
      await backdoor.signIn({ penName: "conf_tester" });
      const b = await client.addStitch({
        threadId: thread.id,
        text: words(4),
        signature: "named",
        clientMutationId: nextMutationId(),
        afterStitchId: a.id,
      });
      const c = await viaBackdoor("conf_w2", b.id);
      const d = await viaBackdoor("conf_w1", c.id);
      const x = await viaBackdoor("conf_w3", c.id, true);
      const e = await viaBackdoor("conf_w2", d.id);
      const f = await viaBackdoor("conf_w3", e.id);
      const g = await viaBackdoor("conf_w4", f.id);
      const capped = await client.fetchThread(thread.id);
      expect(capped?.knottedAt).toBeNull();
      expect(capped?.strands).toEqual([
        { endStitchId: g.id, length: 8, knotted: true },
        { endStitchId: x.id, length: 5, knotted: false },
      ]);
      // The opener knots the last open strand (restore my hand first:
      // the setup writers signed the backdoor sim in and out).
      await backdoor.signOut();
      await backdoor.signIn({ penName: "conf_tester" });
      await client.knot(thread.id, x.id);
      const whole = await client.fetchThread(thread.id);
      expect(whole?.knottedAt).not.toBeNull();
      expect(whole?.strands.every((strand) => strand.knotted)).toBe(true);
    });

    it("strands: the feed card shows the default strand and counts strands, hands per thread", async () => {
      const { client } = await signedIn(arm);
      const backdoor = arm.backdoor(client);
      const thread = await openMine(client, words(3));
      const opening = thread.stitches[0]?.id ?? "";
      expect(backdoor.stitchLatestMineNow()).toBe(true);
      const grown = await client.fetchThread(thread.id);
      const fake = grown?.stitches[1];
      await client.addStitch({
        threadId: thread.id,
        text: words(4),
        signature: "named",
        clientMutationId: nextMutationId(),
        afterStitchId: fake?.id ?? "",
      });
      await backdoor.signOut();
      await backdoor.signIn({ penName: "conf_other" });
      const split = await backdoor.addStitch({
        threadId: thread.id,
        text: words(4),
        signature: "named",
        clientMutationId: nextMutationId(),
        afterStitchId: fake?.id ?? "",
        startStrand: true,
      });
      let cursor: string | undefined;
      let card: Awaited<ReturnType<typeof client.fetchFeedPage>>["cards"][number] | undefined;
      for (let page = 0; page < 12 && !card; page += 1) {
        const result = await client.fetchFeedPage("open", cursor);
        card = result.cards.find((entry) => entry.id === thread.id);
        if (result.nextCursor === null) break;
        cursor = result.nextCursor;
      }
      expect(card, "the split thread reaches a feed card").toBeDefined();
      expect(card?.strandCount).toBe(2);
      expect(card?.defaultStrandEndId).toBe(split.id);
      expect(card?.stitchCount).toBe(3);
      expect(card?.visibleStitches.map((stitch) => stitch.id)).toEqual([
        opening,
        fake?.id,
        split.id,
      ]);
      expect(card?.visibleStitches.map((stitch) => stitch.parentStitchId)).toEqual([
        null,
        opening,
        fake?.id,
      ]);
    });

    it("setHandMark pins on future named stitches, clears with null, and rejects invalid marks as invalid-hand-mark", async () => {
      const { client } = await signedIn(arm);
      const mark = { width: 200, height: 70, strokes: [[10, 10, 60, 10, 60, 30, 10, 30]] };
      await client.setHandMark(mark);
      const myMarkId = client.getSnapshot().me?.handMark?.id;
      expect(myMarkId).toBeTruthy();
      const thread = await openMine(client, words(3), "named");
      expect(thread.stitches[0]?.handMark?.id).toBe(myMarkId);
      await expect(
        client.setHandMark({ width: 0, height: 70, strokes: mark.strokes }),
      ).rejects.toMatchObject({ code: "invalid-hand-mark" });
      await client.setHandMark(null);
      expect(client.getSnapshot().me?.handMark ?? null).toBeNull();
      const after = await client.fetchThread(thread.id);
      expect(after?.stitches[0]?.handMark ?? null).toBeNull();
    });

    it("draft writes apply in call order under unawaited calls", async () => {
      const { client } = await signedIn(arm);
      const threadId = "draft-thread";
      const save1 = client.saveDraft?.({
        kind: "stitch",
        threadId,
        text: "first words",
        signature: null,
        updatedAt: "",
      });
      const discard = client.discardDraft?.({ kind: "stitch", threadId });
      const save2 = client.saveDraft?.({
        kind: "stitch",
        threadId,
        text: "second words",
        signature: null,
        updatedAt: "",
      });
      await Promise.all([save1, discard, save2]);
      const drafts = client.getSnapshot().drafts ?? [];
      expect(drafts).toHaveLength(1);
      expect(drafts[0]).toMatchObject({ kind: "stitch", threadId, text: "second words" });
      await client.discardDraft?.({ kind: "stitch", threadId });
      expect(client.getSnapshot().drafts ?? []).toEqual([]);
    });

    it("a failed draft persistence surfaces through the persistence notice, never silently", async () => {
      // Sim arm: localStorage quota -> "save-failed" notice. HTTP arm:
      // the draft store rejects and the save-failure callback fires
      // (the in-app toast copy rides the composer's rejection path).
      const { client, notices } = await arm.makeFailingDrafts();
      clients.push(client);
      // Sim arm persists via localStorage: force its quota failure.
      const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("quota");
      });
      try {
        await client.saveDraft?.({
          kind: "stitch",
          threadId: "draft-thread",
          text: "resting words",
          signature: null,
          updatedAt: "",
        });
      } catch {
        // HTTP arm rejects; the sim arm resolves after its notice.
      } finally {
        spy.mockRestore();
      }
      expect(notices).toContain("save-failed");
    });

    it("invite answers uniformly for unknown, self, duplicate and ineligible names", async () => {
      const { client } = await signedIn(arm);
      const thread = await openMine(client, words(3));
      await expect(
        client.invite({ threadId: thread.id, penName: "zelda nobody" }),
      ).resolves.toBeUndefined();
      await expect(
        client.invite({ threadId: thread.id, penName: "conf_tester" }),
      ).resolves.toBeUndefined();
      expect(await client.fetchSentInvites()).toEqual([]);
      await client.invite({ threadId: thread.id, penName: "sabel" });
      await expect(
        client.invite({ threadId: thread.id, penName: "sabel" }),
      ).resolves.toBeUndefined();
      expect(await client.fetchSentInvites()).toEqual([
        { threadId: thread.id, penName: "sabel" },
      ]);
      expect(client.getSnapshot().sentInvites).toEqual([
        { threadId: thread.id, penName: "sabel" },
      ]);
      await expect(
        client.invite({ threadId: "missing-thread", penName: "sabel" }),
      ).rejects.toMatchObject({ code: "not-found" });
    });

    it("toggleKeep overlays keptByMe; block keeps the whole thread client-filterable; report is stitch-only", async () => {
      const { client } = await signedIn(arm);
      const thread = await openMine(client, words(3));
      arm.backdoor(client).stitchLatestMineNow();
      const withReply = await client.fetchThread(thread.id);
      const other = withReply?.stitches.find((stitch) => !stitch.isMine);
      expect(other).toBeDefined();
      await client.toggleKeep(thread.id);
      expect((await client.fetchThread(thread.id))?.keptByMe).toBe(true);
      await client.toggleKeep(thread.id);
      expect((await client.fetchThread(thread.id))?.keptByMe).toBe(false);
      if (!other) throw new Error("no reply stitch");
      await client.block({ threadId: thread.id, hand: other.hand });
      const fetched = await client.fetchThread(thread.id);
      // D-10: the whole thread still ships; blocking filters display.
      expect(fetched?.stitches.some((stitch) => stitch.id === other.id)).toBe(true);
      const me = client.getSnapshot().me;
      expect(visibleStitches(fetched as Thread, me).some((s) => s.id === other.id)).toBe(false);
      await client.report(other.id);
      await expect(client.report("missing-stitch")).rejects.toMatchObject({
        code: "not-found",
      });
    });

    it("toggleFollow refuses an invisible name with generic not-allowed and no oracle text", async () => {
      const { client } = await signedIn(arm);
      const failure = await client.toggleFollow("zelda nobody").catch((e: unknown) => e);
      expect(errorCode(failure)).toBe("not-allowed");
      await client.toggleFollow("marrow");
      expect(client.getSnapshot().me?.following).toContain("marrow");
      await client.toggleFollow("marrow");
      expect(client.getSnapshot().me?.following).not.toContain("marrow");
    });

    it("markThreadRead is advance-only and clears the unseen set", async () => {
      const { client } = await signedIn(arm);
      const thread = await openMine(client, words(3));
      arm.backdoor(client).stitchLatestMineNow();
      // HTTP arm: the backdoor stitch bypasses the client cache, so
      // refetch before reading the facade thread.
      await client.fetchThread(thread.id);
      let snap = client.getSnapshot();
      let current = snap.threads.find((entry) => entry.id === thread.id) as Thread;
      expect(unseenStitches(current, snap.me)).toHaveLength(1);
      await client.markThreadRead?.(thread.id);
      snap = client.getSnapshot();
      current = snap.threads.find((entry) => entry.id === thread.id) as Thread;
      expect(unseenStitches(current, snap.me)).toEqual([]);
      const marker = snap.me?.lastReadStitchIds?.[thread.id];
      await client.markThreadRead?.(thread.id);
      expect(client.getSnapshot().me?.lastReadStitchIds?.[thread.id]).toBe(marker);
    });

    it("notifications page walks the poll history without repeats; markNotificationsRead marks all", async () => {
      const { client } = await signedIn(arm);
      for (let i = 0; i < 25; i += 1) expect(arm.backdoor(client).inviteMeNow()).toBe(true);
      const seen: string[] = [];
      let cursor: string | undefined;
      for (;;) {
        const page = await client.fetchNotificationsPage(cursor);
        for (const entry of page.notifications) {
          expect(entry.kind).not.toBe("moderation");
          seen.push(entry.id);
        }
        if (page.nextCursor === null) break;
        cursor = page.nextCursor;
      }
      expect(seen).toHaveLength(25);
      expect(new Set(seen).size).toBe(25);
      await client.markNotificationsRead();
      expect(client.getSnapshot().notifications.every((entry) => entry.read)).toBe(true);
    });

    it("setReadLanguages applies signed-out to snapshot and feed pages", async () => {
      const client = arm.make();
      clients.push(client);
      await client.setReadLanguages(["es"]);
      expect(client.getSnapshot().readLanguages).toEqual(["es"]);
      // HTTP arm filters signed-out languages client-side over
      // unfiltered server pages, so walk until a matching card lands
      // (the sim filters before paging).
      let page = await client.fetchFeedPage("open");
      if (arm.name === "http") {
        // The sim transport defaults to the browser ["en"] filter,
        // which hides the es card; the real signed-out server viewer
        // is all-languages, so unfilter the backdoor first.
        await arm.backdoor(client).setReadLanguages([]);
        page = await client.fetchFeedPage("open");
        let cursor = page.nextCursor;
        for (let i = 0; i < 20 && page.cards.length === 0 && cursor !== null; i += 1) {
          page = await client.fetchFeedPage("open", cursor);
          cursor = page.nextCursor;
        }
      }
      expect(page.cards.length).toBeGreaterThan(0);
      for (const card of page.cards) {
        expect(["es", "und"]).toContain(card.lang);
      }
    });

    it("getMyStats: null anonymous signed out; live count signed in (sim divergence)", async () => {
      const client = arm.make();
      clients.push(client);
      expect(await client.getMyStats()).toEqual({
        threadsStitched: 0,
        keptCount: 0,
        anonymousStitches: null,
        namedStitches: 0,
      });
      await armSignIn(arm, client, "conf_tester");
      await openMine(client, words(3), "anonymous");
      const stats = await client.getMyStats();
      // Divergence: the sim has no recent-auth concept and returns the
      // live count; the HTTP arm returns null without recent auth.
      expect(stats.anonymousStitches).toBe(1);
      expect(stats.namedStitches).toBe(0);
    });

    it("getPrivateStats: keptByReaders counts distinct other keepers, never myself (wave 6)", async () => {
      const { client } = await signedIn(arm);
      const load = client.getPrivateStats;
      if (load === undefined) throw new Error("client has no private stats");
      const signedOut = arm.make();
      clients.push(signedOut);
      expect((await signedOut.getPrivateStats?.())?.keptByReaders).toBe(0);

      const first = await openMine(client, words(3));
      const second = await openMine(client, words(3));
      expect((await load.call(client)).keptByReaders).toBe(0);

      const backdoor = arm.backdoor(client);
      // One reader keeps both of my threads (counts once), a second
      // reader keeps the first, and my own keep never counts.
      await backdoor.signOut();
      await backdoor.signIn({ penName: "conf_other" });
      await backdoor.toggleKeep(first.id);
      await backdoor.toggleKeep(second.id);
      await backdoor.signOut();
      await backdoor.signIn({ penName: "conf_other_two" });
      await backdoor.toggleKeep(first.id);
      await backdoor.signOut();
      await backdoor.signIn({ penName: "conf_tester" });
      await backdoor.toggleKeep(first.id);

      const stats = await load.call(client);
      expect(stats.keptByReaders).toBe(2);
      // The payload carries the count only: no keeper pen names.
      expect(JSON.stringify(stats)).not.toContain("conf_other");
    });

    it("fetchThread and fetchProfilePage answer not-found identically; profile pages carry cards", async () => {
      const { client } = await signedIn(arm);
      expect(await client.fetchThread("no-such-thread")).toBeNull();
      expect(await client.fetchProfilePage("never named pen")).toEqual({
        profile: null,
        nextCursor: null,
      });
      const page = await client.fetchProfilePage("marrow");
      expect(page.profile?.penName).toBe("marrow");
      expect((page.profile?.threads.length ?? 0)).toBeGreaterThan(0);
      for (const card of page.profile?.threads ?? []) {
        expect(card.visibleStitches.length).toBeGreaterThanOrEqual(0);
        expect(typeof card.bucket).toBe("string");
      }
    });

    it("fetchFeedPage walks the open feed by cursor with cards over the visible set", async () => {
      const { client } = await signedIn(arm);
      await openMine(client, words(3));
      // HTTP arm: snapshot.threads holds only fetchThread-cached
      // threads (D-09), so the expected order comes from the
      // transport's corpus (the backdoor sim snapshot).
      const expectedSource =
        arm.name === "http" ? arm.backdoor(client).getSnapshot() : client.getSnapshot();
      const expected = openFeed(expectedSource).map((thread) => thread.id);
      const seen: string[] = [];
      let cursor: string | undefined;
      for (;;) {
        const page = await client.fetchFeedPage("open", cursor);
        for (const card of page.cards) {
          seen.push(card.id);
          expect(card.visibleStitches.length).toBeLessThanOrEqual(Math.max(1, card.stitchCount));
        }
        if (page.nextCursor === null) break;
        cursor = page.nextCursor;
      }
      expect(seen).toEqual(expected);
    });

    it("getInviteCandidates excludes me and gives followed non-writers a null recent line", async () => {
      const { client } = await signedIn(arm);
      await client.toggleFollow("marrow");
      const thread = await openMine(client, words(3));
      const candidates = await client.getInviteCandidates(thread.id);
      for (const candidate of candidates) {
        expect(typeof candidate.penName).toBe("string");
        expect(candidate.recentLine === null || typeof candidate.recentLine === "string").toBe(true);
        expect(candidate.penName).not.toBe("conf_tester");
      }
      expect(candidates.find((c) => c.penName === "marrow")?.recentLine).toBeNull();
      await expect(client.getInviteCandidates("missing-thread")).rejects.toMatchObject({
        code: "not-found",
      });
    });

    it("fetchSeed returns the snapshot seed word and gloss", async () => {
      const { client } = await signedIn(arm);
      const seed = await client.fetchSeed("en");
      expect(seed.word).toBe(client.getSnapshot().seed);
      expect(seed.word.length).toBeGreaterThan(0);
      expect(seed.gloss === null || typeof seed.gloss === "string").toBe(true);
    });

    it("search v2: anonymous matches omit matchedStitchId, named matches carry it; suggestTags scopes to visible tags", async () => {
      const { client } = await signedIn(arm);
      const anon = await openMine(client, "a quixoticconf glows softly", "anonymous", ["otterlane"]);
      const named = await openMine(client, "the lanternconf glows softly", "named");
      const byAnon = await client.search({ q: "quixoticconf" });
      const anonRow = byAnon.threads.find((row) => row.card.id === anon.id);
      expect(anonRow).toBeDefined();
      expect(anonRow && "matchedStitchId" in anonRow).toBe(false);
      expect(anonRow?.card.visibleStitches[0]?.penName).toBeNull();
      const byNamed = await client.search({ q: "lanternconf" });
      const namedRow = byNamed.threads.find((row) => row.card.id === named.id);
      expect(namedRow?.matchedStitchId).toBe(named.stitches[0]?.id);
      expect(
        namedRow?.card.visibleStitches.find((s) => s.id === namedRow.matchedStitchId)?.penName,
      ).toBe("conf_tester");
      expect(await client.suggestTags("otter")).toContain("otterlane");
    });

    it("claim seam (sim-local divergence): availability, attestation refusal, then claim", async () => {
      const client = arm.make();
      clients.push(client);
      expect(await client.checkPenNameAvailability("brand new pen", "token")).toEqual({
        available: true,
      });
      expect(await client.checkPenNameAvailability("marrow", "token")).toEqual({
        available: false,
      });
      await expect(
        client.claimPenName({
          penName: "brand new pen",
          timezone: "Europe/Madrid",
          readLanguages: ["es"],
          acceptTerms: false,
          ageAttestation: true,
          turnstileToken: "token",
        } as never),
      ).rejects.toMatchObject({ code: "not-allowed" });
      await expect(client.requestMagicLink({ email: "a@b.example", turnstileToken: "t" })).resolves.toBeUndefined();
      await client.claimPenName({
        penName: "brand new pen",
        timezone: "Europe/Madrid",
        readLanguages: ["es"],
        acceptTerms: true,
        ageAttestation: true,
        turnstileToken: "token",
      });
      const me = client.getSnapshot().me;
      expect(me?.penName).toBe("brand new pen");
      expect(me?.claimed).toBe(true);
      expect(me?.readLanguages).toEqual(["es"]);
      expect(me && "timezone" in me).toBe(false);
    });

    it("payload scans: no rank, keepCount, bulk stats, owner or timezone keys anywhere", async () => {
      const { client } = await signedIn(arm);
      const thread = await openMine(client, "a quixoticconf glows softly", "named");
      await client.toggleKeep(thread.id);
      const payloads: unknown[] = [
        client.getSnapshot(),
        await client.search({ q: "quixoticconf" }),
        await client.fetchProfilePage("conf_tester"),
        await client.fetchFeedPage("open"),
        await client.fetchThread(thread.id),
      ];
      for (const payload of payloads) {
        const keys = collectKeys(JSON.parse(JSON.stringify(payload)) as unknown);
        for (const forbidden of FORBIDDEN_KEYS) {
          expect(keys.has(forbidden), `forbidden key ${forbidden}`).toBe(false);
        }
        expect(JSON.stringify(payload)).not.toContain("\"rank\"");
      }
    });

    /* Daily line (D-50, plan 18 backend support): the snapshot carries
       today's line for the reader's shard, openThread accepts only
       today's id for that shard, and the seam serves the head on every
       projection (thread, feed card, search card) without ever
       counting it. The HTTP arm (14a) matches these rows once the
       backend serves the line (plan 18); until then its rows assert
       the D-50 degradation instead: no line, headless opens, no wall. */

    it("daily line: snapshot carries today; only today's id opens on the head, and head words spend no spool", async () => {
      const { client } = await signedIn(arm);
      const snapshot = client.getSnapshot();
      const line = snapshot.dailyLine;
      if (!line) {
        /* HTTP arm until plan 18 (D-50 degradation): no line is served
           and any id opens headless, spending nothing on a head. The
           full rows below run again once the backend serves the line. */
        expect(arm.name).toBe("http");
        const headless = await client.openThread({
          form: "fragment",
          title: null,
          text: words(5),
          signature: "named",
          useSeed: false,
          tags: [],
          dailyLineId: "en-000",
          clientMutationId: nextMutationId(),
        });
        expect(headless.dailyLineId).toBeNull();
        expect(headless.dailyLineHead).toBeNull();
        return;
      }
      expect(line.date).toBe(localDate(snapshot.now));
      expect(line.text.trim().length).toBeGreaterThan(0);
      const mutationId = nextMutationId();
      const opened = await client.openThread({
        form: "fragment",
        title: null,
        text: words(5),
        signature: "named",
        useSeed: false,
        tags: [],
        dailyLineId: line.id,
        clientMutationId: mutationId,
      });
      expect(opened.dailyLineId).toBe(line.id);
      expect(opened.dailyLineHead).toBe(line.text);
      /* One debit, for the opening's own five words only: the head
         words never spend spool, retry included. */
      const retried = await client.openThread({
        form: "fragment",
        title: null,
        text: words(5),
        signature: "named",
        useSeed: false,
        tags: [],
        dailyLineId: line.id,
        clientMutationId: mutationId,
      });
      expect(retried.id).toBe(opened.id);
      expect(client.getSnapshot().me?.wordsUsedToday).toBe(5);
      expect(client.getSnapshot().me?.spoolByUnit.word).toBe(5);
      /* Stale, wrong-shard, unknown and empty ids all open headless
         and never block publishing. */
      for (const stale of ["en-999", "bogus", "", "es-000"]) {
        if (stale === line.id) continue;
        const headless = await client.openThread({
          form: "fragment",
          title: null,
          text: words(3),
          signature: "named",
          useSeed: false,
          tags: [],
          dailyLineId: stale,
          clientMutationId: nextMutationId(),
        });
        expect(headless.dailyLineId, `id "${stale}" opens headless`).toBeNull();
        expect(headless.dailyLineHead).toBeNull();
      }
      const plain = await client.openThread({
        form: "fragment",
        title: null,
        text: words(3),
        signature: "named",
        useSeed: false,
        tags: [],
        clientMutationId: nextMutationId(),
      });
      expect(plain.dailyLineId).toBeNull();
      expect(plain.dailyLineHead).toBeNull();
    });

    it("daily wall: words-only cards, stable within the day, mine excluded, unknown line empty", async () => {
      const { client } = await signedIn(arm);
      const line = client.getSnapshot().dailyLine;
      if (!line) {
        /* HTTP arm until plan 18: no wall crosses this seam — the
           method is absent (or serves nothing), so the wall hides. */
        expect(arm.name).toBe("http");
        const wall = client.getDailyWall;
        if (wall !== undefined) {
          await expect(wall.call(client, "en-000")).resolves.toEqual([]);
        }
        return;
      }
      const mine = await client.openThread({
        form: "fragment",
        title: null,
        text: "zephyrquill wallmine continuation words",
        signature: "named",
        useSeed: false,
        tags: [],
        dailyLineId: line.id,
        clientMutationId: nextMutationId(),
      });
      const getDailyWall = client.getDailyWall;
      expect(typeof getDailyWall).toBe("function");
      if (getDailyWall === undefined) throw new Error("client carries no daily wall (D-50)");
      const wall = await getDailyWall(line.id);
      expect(wall.length).toBeLessThanOrEqual(6);
      const others = client
        .getSnapshot()
        .threads.filter(
          (thread) =>
            thread.dailyLineId === line.id && thread.stitches[0]?.isMine !== true,
        );
      if (others.length > 0) expect(wall.length).toBeGreaterThan(0);
      for (const card of wall) {
        /* Words only (WP0 gate): no owner, hand, time, or count keys. */
        expect(Object.keys(card).sort()).toEqual(["text", "threadId"]);
        expect(card.threadId).not.toBe(mine.id);
        expect(others.some((thread) => thread.id === card.threadId)).toBe(true);
        const source = others.find((thread) => thread.id === card.threadId);
        expect(card.text).toBe(source?.stitches[0]?.text);
      }
      expect(JSON.stringify(wall)).not.toContain("conf_tester");
      /* Stable per-viewer-per-day order (ruling T3). */
      expect(await getDailyWall(line.id)).toEqual(wall);
      expect(await getDailyWall("en-999")).toEqual([]);
      expect(await getDailyWall("bogus")).toEqual([]);
    });

    it("daily projections: fetchThread and feed/search cards carry the head; a head-only search match stays anonymous", async () => {
      const { client } = await signedIn(arm);
      const line = client.getSnapshot().dailyLine;
      if (!line) {
        /* HTTP arm until plan 18: threads serve headless (null fields,
           keys present) and a head never stands without its id. */
        expect(arm.name).toBe("http");
        const plain = await client.openThread({
          form: "fragment",
          title: null,
          text: "zzzqqq plugh xyzzy frobnicate wobble",
          signature: "anonymous",
          useSeed: false,
          tags: [],
          clientMutationId: nextMutationId(),
        });
        const served = await client.fetchThread(plain.id);
        expect(served?.dailyLineId).toBeNull();
        expect(served?.dailyLineHead).toBeNull();
        const page = await client.fetchFeedPage("open");
        for (const card of page.cards) {
          expect("dailyLineId" in card).toBe(true);
          expect("dailyLineHead" in card).toBe(true);
          if (card.dailyLineId === null) expect(card.dailyLineHead).toBeNull();
        }
        return;
      }
      const mine = await client.openThread({
        form: "fragment",
        title: null,
        text: "zzzqqq plugh xyzzy frobnicate wobble",
        signature: "anonymous",
        useSeed: false,
        tags: [],
        dailyLineId: line.id,
        clientMutationId: nextMutationId(),
      });
      const served = await client.fetchThread(mine.id);
      expect(served?.dailyLineId).toBe(line.id);
      expect(served?.dailyLineHead).toBe(line.text);
      /* Feed pages: walk until the card appears; every card carries
         both daily keys (null for ordinary threads). */
      let cursor: string | undefined;
      let found: Awaited<ReturnType<typeof client.fetchFeedPage>>["cards"][number] | undefined;
      for (let page = 0; page < 12 && !found; page += 1) {
        const result = await client.fetchFeedPage("open", cursor);
        for (const card of result.cards) {
          expect("dailyLineId" in card).toBe(true);
          expect("dailyLineHead" in card).toBe(true);
        }
        found = result.cards.find((card) => card.id === mine.id);
        if (result.nextCursor === null) break;
        cursor = result.nextCursor;
      }
      expect(found, "the line thread reaches a feed card").toBeDefined();
      expect(found?.dailyLineId).toBe(line.id);
      expect(found?.dailyLineHead).toBe(line.text);
      /* The head is never counted: one stitch, its own words only. */
      expect(found?.stitchCount).toBe(1);
      expect(found?.wordCount).toBe(countWords("zzzqqq plugh xyzzy frobnicate wobble"));
      /* Search: the head scores like a title — snippet null, the
         matched-stitch key absent (never null), no byline source. */
      const queryTokens = line.text
        .split(/\s+/u)
        .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ""))
        .filter((word) => word.length >= 4)
        .slice(0, 2);
      expect(queryTokens.length).toBeGreaterThanOrEqual(2);
      const results = await client.search({ q: queryTokens.join(" ") });
      const row = results.threads.find((entry) => entry.card.id === mine.id);
      expect(row, "the head match surfaces the thread").toBeDefined();
      expect(row?.snippet).toBeNull();
      expect(row && "matchedStitchId" in row).toBe(false);
      expect(row?.card.dailyLineHead).toBe(line.text);
    });
  });
}

// --- golden vectors (plan 04 step 6, D-33) ---
// Fixed fixture state -> openFeed order JSON (fixed viewerKey
// "golden-viewer", fixture timestamps before the current bucket) plus
// one FeedCard slice case. Plan 06's server test consumes
// golden-feeds.json unchanged.
type GoldenFile = {
  now: string;
  feedRotationKey: string;
  viewerKey: string;
  me: Me;
  threads: Thread[];
  openFeedOrder: string[];
  cardSlice: {
    threadId: string;
    visibleStitchIds: string[];
    colorSeqs: number[];
    handCount: number;
    stitchCount: number;
    wordCount: number;
    charCount: number;
    bucket: string;
    openingSnippet: string | null;
    lastSnippet: string | null;
    dailyLineId: string | null;
    dailyLineHead: string | null;
    // Strands round (ST0): the default-strand projection of the card.
    strands: Thread["strands"];
    strandCount: number;
    defaultStrandEndId: string | null;
  };
  strandCard: {
    threadId: string;
    visibleStitchIds: string[];
    visibleParentIds: (string | null)[];
    colorSeqs: number[];
    handCount: number;
    stitchCount: number;
    wordCount: number;
    charCount: number;
    bucket: string;
    openingSnippet: string | null;
    lastSnippet: string | null;
    strands: Thread["strands"];
    strandCount: number;
    defaultStrandEndId: string | null;
  };
  dailyCard: {
    threadId: string;
    dailyLineId: string | null;
    dailyLineHead: string | null;
    stitchCount: number;
    wordCount: number;
    charCount: number;
  };
};
const golden = goldenJson as unknown as GoldenFile;

function goldenWords(n: number): string {
  return Array.from({ length: n }, (_, k) => `w${k}`).join(" ");
}

let goldenSeq = 0;
function goldenStitch(
  threadId: string,
  hand: string,
  text: string,
  createdAt: string,
  overrides: Partial<Stitch> = {},
): Stitch {
  goldenSeq += 1;
  return {
    id: `${threadId}-s${goldenSeq}`,
    threadId,
    parentStitchId: null,
    hand,
    signature: "anonymous",
    penName: null,
    isMine: false,
    text,
    createdAt,
    ...overrides,
  };
}

function goldenThread(id: string, input: Stitch[], overrides: Partial<Thread> = {}): Thread {
  // Strands (ST0): an unparented fixture stitch continues the previous
  // one (the linear chain the fixture means); explicit parents stand.
  const stitches = input.map((stitch, index) =>
    index === 0 || stitch.parentStitchId !== null
      ? stitch
      : { ...stitch, parentStitchId: input[index - 1]?.id ?? null },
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
    createdAt: stitches[0]?.createdAt ?? "2026-06-01T09:00:00.000Z",
    knottedAt: null,
    keptByMe: false,
    stitches,
    ...overrides,
    strands: overrides.strands ?? deriveStrands({ stitches, knottedAt }),
  };
}

/**
 * The strand golden case (ST0): a two-strand thread kept out of the
 * shared fixture (and its cross-client order) so plan 06's server
 * parity over `golden.threads` is untouched. Publish order: s1 s2 s3
 * trunk, s4 first child of s3, s5 second child of s3, s6 under s4.
 */
function goldenStrandThread(): Thread {
  const at = (minute: number): string =>
    `2026-06-01T09:${String(minute).padStart(2, "0")}:00.000Z`;
  const text = (prefix: string, n: number): string =>
    Array.from({ length: n }, (_, k) => `${prefix}${k}`).join(" ");
  return goldenThread("g-split", [
    goldenStitch("g-split", "hand-a", text("a", 10), at(0), { id: "g-split-s1", parentStitchId: null }),
    goldenStitch("g-split", "hand-b", text("b", 10), at(1), { id: "g-split-s2", parentStitchId: "g-split-s1" }),
    goldenStitch("g-split", "hand-c", text("c", 10), at(2), { id: "g-split-s3", parentStitchId: "g-split-s2" }),
    goldenStitch("g-split", "hand-d", text("d", 10), at(3), { id: "g-split-s4", parentStitchId: "g-split-s3" }),
    goldenStitch("g-split", "hand-e", text("e", 5), at(4), { id: "g-split-s5", parentStitchId: "g-split-s3" }),
    goldenStitch("g-split", "hand-f", text("f", 10), at(5), { id: "g-split-s6", parentStitchId: "g-split-s4" }),
  ]);
}

function goldenFixture(): { me: Me; threads: Thread[]; now: string } {
  goldenSeq = 0;
  const me: Me = {
    id: "golden-me",
    penName: "golden me",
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
  const threads: Thread[] = [
    goldenThread(
      "g-just-1",
      [
        goldenStitch("g-just-1", "hand-a", "the harbour at dawn", "2026-06-09T09:00:00.000Z", {
          signature: "named",
          penName: "golden a",
        }),
      ],
      /* D-50 golden case: one ordinary open thread carries the day's
         head; ordering and counts are untouched by it. */
      {
        dailyLineId: "en-017",
        dailyLineHead: "the receipt in her pocket listed the total before",
      },
    ),
    goldenThread("g-just-2", [
      goldenStitch("g-just-2", "hand-a", "first light over the pier", "2026-06-09T09:00:00.000Z", {
        signature: "named",
        penName: "golden a",
      }),
      goldenStitch("g-just-2", "hand-b", "second hands answer quietly", "2026-06-09T10:00:00.000Z"),
    ]),
    goldenThread("g-move-1", [
      goldenStitch("g-move-1", "hand-a", "morning ferry crosses slowly", "2026-06-08T09:00:00.000Z", {
        signature: "named",
        penName: "golden a",
      }),
      goldenStitch("g-move-1", "hand-b", "gulls follow the wake home", "2026-06-08T10:00:00.000Z"),
      goldenStitch("g-move-1", "hand-a", "the pier lights blink twice", "2026-06-08T11:00:00.000Z", {
        signature: "named",
        penName: "golden a",
      }),
    ]),
    goldenThread(
      "g-move-2",
      [
        goldenStitch("g-move-2", "hand-a", "quiet water under the bridge", "2026-06-08T09:00:00.000Z", {
          signature: "named",
          penName: "golden a",
        }),
        goldenStitch(
          "g-move-2",
          "hand-c",
          "\u6D77\u306F\u6E2F\u306E\u5916\u3067\u5F85\u3061\u7D9A\u3051\u305F",
          "2026-06-08T10:00:00.000Z",
          { signature: "named", penName: "golden c" },
        ),
        goldenStitch("g-move-2", "hand-b", "a slow bell counts the hour", "2026-06-08T11:00:00.000Z"),
        goldenStitch("g-move-2", "hand-a", "the tide turns at midnight", "2026-06-08T12:00:00.000Z", {
          signature: "named",
          penName: "golden a",
        }),
      ],
      { lang: "ja" },
    ),
    goldenThread("g-near-1", [
      goldenStitch("g-near-1", "hand-a", goldenWords(25), "2026-06-09T09:00:00.000Z", {
        signature: "named",
        penName: "golden a",
      }),
      goldenStitch("g-near-1", "hand-b", goldenWords(25), "2026-06-09T10:00:00.000Z"),
      goldenStitch("g-near-1", "hand-c", goldenWords(20), "2026-06-09T11:00:00.000Z", {
        signature: "named",
        penName: "golden c",
      }),
      goldenStitch("g-near-1", "hand-a", goldenWords(20), "2026-06-09T12:00:00.000Z", {
        signature: "named",
        penName: "golden a",
      }),
      goldenStitch("g-near-1", "hand-b", goldenWords(15), "2026-06-09T13:00:00.000Z"),
      goldenStitch("g-near-1", "hand-d", goldenWords(10), "2026-06-09T14:00:00.000Z"),
    ]),
    goldenThread("g-near-2", [
      goldenStitch("g-near-2", "hand-a", "old harbour songs at dusk", "2026-06-05T09:00:00.000Z", {
        signature: "named",
        penName: "golden a",
      }),
      goldenStitch("g-near-2", "hand-b", "salt on the rope ladder", "2026-06-05T10:00:00.000Z"),
      goldenStitch("g-near-2", "hand-a", "the ferry horn answers", "2026-06-06T09:00:00.000Z", {
        signature: "named",
        penName: "golden a",
      }),
      goldenStitch("g-near-2", "hand-c", "nets dry on the harbour wall", "2026-06-06T10:00:00.000Z", {
        signature: "named",
        penName: "golden c",
      }),
      goldenStitch("g-near-2", "hand-b", "last light on still water", "2026-06-07T12:00:00.000Z"),
    ]),
    goldenThread(
      "g-knotted",
      [
        goldenStitch("g-knotted", "hand-a", "a finished little story", "2026-06-09T09:00:00.000Z", {
          signature: "named",
          penName: "golden a",
        }),
        goldenStitch("g-knotted", "hand-b", "it ends where it began", "2026-06-09T10:00:00.000Z"),
        goldenStitch("g-knotted", "hand-a", "the knot holds fast", "2026-06-09T11:00:00.000Z", {
          signature: "named",
          penName: "golden a",
        }),
      ],
      { knottedAt: "2026-06-09T15:00:00.000Z" },
    ),
    goldenThread(
      "g-full",
      Array.from({ length: 8 }, (_, i) =>
        goldenStitch(
          "g-full",
          i % 2 === 0 ? "hand-a" : "hand-b",
          `full thread stitch ${i}`,
          `2026-06-09T${String(9 + i).padStart(2, "0")}:00:00.000Z`,
        ),
      ),
    ),
  ];
  return { me, threads, now: "2026-06-10T12:00:00.000Z" };
}

describe("golden vectors", () => {
  it("openFeed order matches golden-feeds.json for the fixed fixture", () => {
    const { me, threads, now } = goldenFixture();
    // The committed JSON embeds the same fixture for plan 06.
    expect(JSON.parse(JSON.stringify(threads)) as Thread[]).toEqual(golden.threads);
    expect(me).toEqual(golden.me);
    const state: ClientState = {
      ready: true,
      me,
      threads,
      notifications: [],
      seed: "golden",
      now,
      readLanguages: [],
      feedRotationKey: "golden-viewer",
    };
    expect(openFeed(state).map((thread) => thread.id)).toEqual(golden.openFeedOrder);
  });

  it("FeedCard slice golden case: visible ids, colour ranks and counts", () => {
    const { me, threads } = goldenFixture();
    const thread = threads.find((entry) => entry.id === golden.cardSlice.threadId) as Thread;
    const card = feedCardForThread(thread, visibleStitches(thread, me));
    expect(card.visibleStitches.map((stitch) => stitch.id)).toEqual(
      golden.cardSlice.visibleStitchIds,
    );
    expect(card.visibleStitches.map((stitch) => stitch.colorSeq)).toEqual(
      golden.cardSlice.colorSeqs,
    );
    expect({
      handCount: card.handCount,
      stitchCount: card.stitchCount,
      wordCount: card.wordCount,
      charCount: card.charCount,
      bucket: card.bucket,
      openingSnippet: card.openingSnippet,
      lastSnippet: card.lastSnippet,
      dailyLineId: card.dailyLineId,
      dailyLineHead: card.dailyLineHead,
      strands: card.strands,
      strandCount: card.strandCount,
      defaultStrandEndId: card.defaultStrandEndId,
    }).toEqual({
      handCount: golden.cardSlice.handCount,
      stitchCount: golden.cardSlice.stitchCount,
      wordCount: golden.cardSlice.wordCount,
      charCount: golden.cardSlice.charCount,
      bucket: golden.cardSlice.bucket,
      openingSnippet: golden.cardSlice.openingSnippet,
      lastSnippet: golden.cardSlice.lastSnippet,
      dailyLineId: golden.cardSlice.dailyLineId,
      dailyLineHead: golden.cardSlice.dailyLineHead,
      strands: golden.cardSlice.strands,
      strandCount: golden.cardSlice.strandCount,
      defaultStrandEndId: golden.cardSlice.defaultStrandEndId,
    });
  });

  it("FeedCard strand golden case: default strand slice, whole-thread hands (ST0)", () => {
    const thread = goldenStrandThread();
    expect(thread.id).toBe(golden.strandCard.threadId);
    const card = feedCardForThread(thread, thread.stitches);
    expect(card.visibleStitches.map((stitch) => stitch.id)).toEqual(
      golden.strandCard.visibleStitchIds,
    );
    expect(card.visibleStitches.map((stitch) => stitch.parentStitchId)).toEqual(
      golden.strandCard.visibleParentIds,
    );
    expect(card.visibleStitches.map((stitch) => stitch.colorSeq)).toEqual(
      golden.strandCard.colorSeqs,
    );
    expect({
      handCount: card.handCount,
      stitchCount: card.stitchCount,
      wordCount: card.wordCount,
      charCount: card.charCount,
      bucket: card.bucket,
      openingSnippet: card.openingSnippet,
      lastSnippet: card.lastSnippet,
      strands: card.strands,
      strandCount: card.strandCount,
      defaultStrandEndId: card.defaultStrandEndId,
    }).toEqual({
      handCount: golden.strandCard.handCount,
      stitchCount: golden.strandCard.stitchCount,
      wordCount: golden.strandCard.wordCount,
      charCount: golden.strandCard.charCount,
      bucket: golden.strandCard.bucket,
      openingSnippet: golden.strandCard.openingSnippet,
      lastSnippet: golden.strandCard.lastSnippet,
      strands: golden.strandCard.strands,
      strandCount: golden.strandCard.strandCount,
      defaultStrandEndId: golden.strandCard.defaultStrandEndId,
    });
  });

  it("FeedCard daily-line golden case: head carried, never counted (D-50)", () => {
    const { me, threads } = goldenFixture();
    const thread = threads.find((entry) => entry.id === golden.dailyCard.threadId) as Thread;
    const card = feedCardForThread(thread, visibleStitches(thread, me));
    expect({
      dailyLineId: card.dailyLineId,
      dailyLineHead: card.dailyLineHead,
      stitchCount: card.stitchCount,
      wordCount: card.wordCount,
      charCount: card.charCount,
    }).toEqual({
      dailyLineId: golden.dailyCard.dailyLineId,
      dailyLineHead: golden.dailyCard.dailyLineHead,
      stitchCount: golden.dailyCard.stitchCount,
      wordCount: golden.dailyCard.wordCount,
      charCount: golden.dailyCard.charCount,
    });
    /* The head is a given, not a stitch: the slice holds the opening
       alone and counts only its words. */
    expect(card.visibleStitches.map((stitch) => stitch.id)).toHaveLength(1);
    expect(card.wordCount).toBe(countWords("the harbour at dawn"));
  });
});

describe("search perf guard", () => {
  it("searches a 2,000-thread corpus in under a second", () => {
    const threads: Thread[] = [];
    for (let i = 0; i < 2000; i += 1) {
      threads.push({
        id: `perf-${i}`,
        form: "fragment",
        title: null,
        seed: null,
        tags: ["ferry"],
        lang: "en",
        dailyLineId: null,
        dailyLineHead: null,
        createdAt: "2026-06-01T12:00:00.000Z",
        knottedAt: null,
        keptByMe: false,
        stitches: [0, 1, 2].map((s) => ({
          id: `perf-${i}-s${s}`,
          threadId: `perf-${i}`,
          parentStitchId: s === 0 ? null : `perf-${i}-s${s - 1}`,
          hand: `hand-${i}-${s}`,
          signature: "anonymous" as const,
          penName: null,
          isMine: false,
          text: `the quiet ferry ${s} holds another ordinary sentence number ${i}`,
          createdAt: "2026-06-01T12:00:00.000Z",
        })),
        strands: [{ endStitchId: `perf-${i}-s2`, length: 3, knotted: false }],
      });
    }
    threads.push({
      id: "needle",
      form: "fragment",
      title: null,
      seed: null,
      tags: ["harbourmaster"],
      lang: "en",
      dailyLineId: null,
      dailyLineHead: null,
      createdAt: "2026-06-01T12:00:00.000Z",
      knottedAt: null,
      keptByMe: false,
      stitches: [
        {
          id: "needle-s1",
          threadId: "needle",
          parentStitchId: null,
          hand: "hand-needle",
          signature: "anonymous",
          penName: null,
          isMine: false,
          text: "the harbourmaster counts the crates at dawn",
          createdAt: "2026-06-01T12:00:00.000Z",
        },
      ],
      strands: [{ endStitchId: "needle-s1", length: 1, knotted: false }],
    });
    const started = performance.now();
    const results = runSearch(threads, { q: "harbourmst" }, []);
    const elapsedMs = performance.now() - started;
    expect(results.threads[0]?.card.id).toBe("needle");
    expect(elapsedMs).toBeLessThan(1000);
  });
});
