import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canAddStitch, localDate, validatePenName, wordsLeftToday } from "@/domain/rules";
import type { Thread } from "@/domain/types";
import {
  SIM_STORAGE_KEY,
  TESTER_PEN_NAMES,
  createSimClient,
  randomPenName,
  type SimClient,
} from "./client";
import { SEED_THREADS } from "./seed/threads";
import { SEED_WORDS } from "./seed/seeds";
import { WRITERS } from "./seed/writers";

const clients: SimClient[] = [];

function makeClient(): SimClient {
  const client = createSimClient();
  clients.push(client);
  return client;
}

function words(n: number): string {
  return Array.from({ length: n }, () => "word").join(" ");
}

function threadById(client: SimClient, threadId: string): Thread {
  const thread = client.getSnapshot().threads.find((entry) => entry.id === threadId);
  if (!thread) throw new Error(`thread ${threadId} not in snapshot`);
  return thread;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 5, 10, 12, 0, 0));
  globalThis.localStorage?.clear();
});

afterEach(() => {
  for (const client of clients.splice(0)) client.dispose();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("server snapshot", () => {
  it("is deterministic, signed out, and matches the first client snapshot", () => {
    const a = makeClient();
    const b = makeClient();
    expect(a.getServerSnapshot()).toBe(b.getServerSnapshot());
    expect(a.getSnapshot()).toBe(a.getServerSnapshot());
    const snapshot = a.getServerSnapshot();
    expect(snapshot.ready).toBe(false);
    expect(a.getSnapshot().ready).toBe(false);
    expect(snapshot.me).toBeNull();
    expect(snapshot.notifications).toEqual([]);
    expect(snapshot.threads).toHaveLength(SEED_THREADS.length);
    expect(SEED_WORDS).toContain(snapshot.seed);
    expect(localDate(snapshot.now)).toBe("2026-01-15");
  });

  it("builds seed threads with per-thread hands and null pen names for anonymous", () => {
    const client = makeClient();
    client.hydrate();
    const snapshot = client.getSnapshot();
    expect(snapshot.ready).toBe(true);
    const knottedSeeds = SEED_THREADS.filter((thread) => thread.knotted).length;
    expect(snapshot.threads.filter((thread) => thread.knottedAt !== null)).toHaveLength(
      knottedSeeds,
    );
    snapshot.threads.forEach((thread, threadIndex) => {
      const seedThread = SEED_THREADS[threadIndex];
      expect(thread.form).toBe(seedThread?.form);
      expect(thread.title).toBe(seedThread?.title);
      expect(thread.stitches).toHaveLength(seedThread?.stitches.length ?? -1);
      const handByWriter = new Map<string, string>();
      thread.stitches.forEach((stitch, stitchIndex) => {
        const seedStitch = seedThread?.stitches[stitchIndex];
        expect(stitch.text).toBe(seedStitch?.text);
        expect(stitch.isMine).toBe(false);
        if (seedStitch?.anonymous) {
          expect(stitch.signature).toBe("anonymous");
          expect(stitch.penName).toBeNull();
        } else {
          expect(stitch.signature).toBe("named");
          expect(stitch.penName).toBe(seedStitch?.by);
        }
        const knownHand = handByWriter.get(seedStitch?.by ?? "");
        if (knownHand !== undefined) {
          expect(stitch.hand).toBe(knownHand);
        } else {
          handByWriter.set(seedStitch?.by ?? "", stitch.hand);
        }
      });
    });
  });
});

describe("sign in and out", () => {
  it("rejects bad pen names with invalid-pen-name and starts empty", async () => {
    const client = makeClient();
    client.hydrate();
    await expect(client.signIn({ penName: "ab" })).rejects.toMatchObject({
      code: "invalid-pen-name",
    });
    await expect(client.signIn({ penName: "x".repeat(21) })).rejects.toMatchObject({
      code: "invalid-pen-name",
    });
    await expect(client.signIn({ penName: "..." })).rejects.toMatchObject({
      code: "invalid-pen-name",
    });
    await expect(client.signIn({ penName: "a!!" })).rejects.toMatchObject({
      code: "invalid-pen-name",
    });
    await client.signIn({ penName: "tester_one" });
    const me = client.getSnapshot().me;
    expect(me?.penName).toBe("tester_one");
    expect(me?.wordsUsedToday).toBe(0);
    expect(me?.lastSignature).toBeNull();
    expect(me?.keptDates).toEqual([]);
    expect(me?.following).toEqual([]);
    expect(me?.keeps).toEqual([]);
    expect(me?.blockedHands).toEqual([]);
    await expect(client.signIn({ penName: "another_one" })).rejects.toMatchObject({
      code: "not-allowed",
    });
  });

  it("signOut clears me but keeps threads, and same-name sign-in restores", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({
      form: "fragment",
      title: null,
      text: words(5),
      signature: "named",
    });
    await client.signOut();
    expect(client.getSnapshot().me).toBeNull();
    expect(threadById(client, thread.id).stitches).toHaveLength(1);
    // Signed out, nobody's stitches are mine.
    expect(threadById(client, thread.id).stitches[0]?.isMine).toBe(false);
    await client.signIn({ penName: "tester_one" });
    // The same pen name back in restores the identity and its stitches.
    expect(threadById(client, thread.id).stitches[0]?.isMine).toBe(true);
    expect(client.getSnapshot().me?.wordsUsedToday).toBe(5);
    expect(client.getSnapshot().me?.keptDates).toContain(
      localDate(client.getSnapshot().now),
    );
  });
});

describe("random tester pen names", () => {
  it("stay disjoint from seed writers and seed authors, and are valid pen names", () => {
    expect(TESTER_PEN_NAMES.length).toBeGreaterThanOrEqual(20);
    expect(new Set(TESTER_PEN_NAMES).size).toBe(TESTER_PEN_NAMES.length);
    const writerNames = new Set(WRITERS.map((writer) => writer.penName));
    const seedAuthors = new Set(
      SEED_THREADS.flatMap((thread) => thread.stitches.map((stitch) => stitch.by)),
    );
    for (const name of TESTER_PEN_NAMES) {
      expect(writerNames.has(name)).toBe(false);
      expect(seedAuthors.has(name)).toBe(false);
      expect(validatePenName(name)).toBeNull();
    }
  });

  it("randomPenName always picks a tester name and honours except", () => {
    const except = TESTER_PEN_NAMES[0] ?? "";
    for (let i = 0; i < 500; i += 1) {
      const picked = randomPenName(except);
      expect(TESTER_PEN_NAMES).toContain(picked);
      expect(picked).not.toBe(except);
    }
    for (let i = 0; i < 100; i += 1) {
      expect(TESTER_PEN_NAMES).toContain(randomPenName(null));
    }
    expect(TESTER_PEN_NAMES).toContain(randomPenName("not a tester"));
  });

  it("signInRandom signs in a tester who owns no seed stitches", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signInRandom();
    const snapshot = client.getSnapshot();
    expect(snapshot.me).not.toBeNull();
    expect(TESTER_PEN_NAMES).toContain(snapshot.me?.penName);
    expect(snapshot.threads.some((thread) => thread.stitches.some((s) => s.isMine))).toBe(
      false,
    );
  });
});

describe("publishing rules", () => {
  it("rejects publishing while signed out", async () => {
    const client = makeClient();
    client.hydrate();
    await expect(
      client.openThread({
        form: "fragment",
        title: null,
        text: words(3),
        signature: "anonymous",
      }),
    ).rejects.toThrow(/signed out/);
    const open = client
      .getSnapshot()
      .threads.find((thread) => thread.knottedAt === null);
    await expect(
      client.addStitch({
        threadId: open?.id ?? "",
        text: words(3),
        signature: "anonymous",
      }),
    ).rejects.toThrow(/signed out/);
  });

  it("updates spool, kept days and last signature on openThread", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    await client.openThread({
      form: "story",
      title: "A small start",
      text: words(10),
      signature: "named",
    });
    const state = client.getSnapshot();
    expect(state.me?.wordsUsedToday).toBe(10);
    expect(wordsLeftToday(state.me)).toBe(90);
    expect(state.me?.keptDates).toContain(localDate(state.now));
    expect(state.me?.lastSignature).toBe("named");
    const mine = state.threads.find((thread) =>
      thread.stitches.some((stitch) => stitch.isMine),
    );
    expect(mine?.stitches[0]?.penName).toBe("tester_one");
    expect(mine?.title).toBe("A small start");
  });

  it("enforces stitch word limits, title limit and the spool", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    await expect(
      client.openThread({ form: "fragment", title: null, text: "", signature: "anonymous" }),
    ).rejects.toThrow();
    await expect(
      client.openThread({
        form: "fragment",
        title: null,
        text: "— —",
        signature: "anonymous",
      }),
    ).rejects.toThrow();
    await expect(
      client.openThread({
        form: "fragment",
        title: null,
        text: words(51),
        signature: "anonymous",
      }),
    ).rejects.toThrow(/50/);
    await expect(
      client.openThread({
        form: "fragment",
        title: "one two three four five six seven",
        text: words(3),
        signature: "anonymous",
      }),
    ).rejects.toThrow(/title/);
    await client.openThread({
      form: "fragment",
      title: null,
      text: words(50),
      signature: "anonymous",
    });
    await client.openThread({
      form: "fragment",
      title: null,
      text: words(50),
      signature: "anonymous",
    });
    expect(client.getSnapshot().me?.wordsUsedToday).toBe(100);
    await expect(
      client.openThread({
        form: "fragment",
        title: null,
        text: words(1),
        signature: "anonymous",
      }),
    ).rejects.toThrow(/words left/);
  });

  it("enforces twice-in-row, signature lock and max per hand", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({
      form: "fragment",
      title: null,
      text: words(4),
      signature: "named",
    });
    await expect(
      client.addStitch({ threadId: thread.id, text: words(3), signature: "named" }),
    ).rejects.toThrow(/twice in a row/);
    expect(client.stitchLatestMineNow()).toBe(true);
    await expect(
      client.addStitch({
        threadId: thread.id,
        text: words(3),
        signature: "anonymous",
      }),
    ).rejects.toThrow(/locked/);
    await client.addStitch({
      threadId: thread.id,
      text: words(3),
      signature: "named",
    });
    expect(client.stitchLatestMineNow()).toBe(true);
    await expect(
      client.addStitch({ threadId: thread.id, text: words(3), signature: "named" }),
    ).rejects.toThrow(/two stitches/);
    const mine = threadById(client, thread.id).stitches.filter(
      (stitch) => stitch.isMine,
    );
    expect(mine).toHaveLength(2);
    expect(new Set(mine.map((stitch) => stitch.hand)).size).toBe(1);
  });

  it("knots only for the opener at three or more stitches", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({
      form: "fragment",
      title: null,
      text: words(4),
      signature: "anonymous",
    });
    await expect(client.knot(thread.id)).rejects.toThrow();
    client.stitchLatestMineNow();
    await expect(client.knot(thread.id)).rejects.toThrow();
    client.stitchLatestMineNow();
    await client.knot(thread.id);
    expect(threadById(client, thread.id).knottedAt).not.toBeNull();
    await expect(client.knot(thread.id)).rejects.toThrow();
    // No knotted notification for a knot I caused myself.
    expect(
      client
        .getSnapshot()
        .notifications.some(
          (entry) => entry.kind === "knotted" && entry.threadId === thread.id,
        ),
    ).toBe(false);
  });

  it("auto-knots a full thread with a knotted notification", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({
      form: "fragment",
      title: null,
      text: words(4),
      signature: "anonymous",
    });
    for (let i = 0; i < 20; i += 1) {
      const current = threadById(client, thread.id);
      if (current.knottedAt !== null || current.stitches.length >= 10) break;
      expect(client.stitchLatestMineNow()).toBe(true);
    }
    const filled = threadById(client, thread.id);
    expect(filled.stitches).toHaveLength(10);
    expect(filled.knottedAt).not.toBeNull();
    expect(
      client
        .getSnapshot()
        .notifications.some(
          (entry) => entry.kind === "knotted" && entry.threadId === thread.id,
        ),
    ).toBe(true);
    await expect(
      client.addStitch({ threadId: thread.id, text: words(2), signature: "anonymous" }),
    ).rejects.toThrow(/knotted/);
  });

  it("keeps snapshots immutable across changes", async () => {
    const client = makeClient();
    client.hydrate();
    const before = client.getSnapshot();
    const threadCount = before.threads.length;
    await client.signIn({ penName: "tester_one" });
    await client.openThread({
      form: "fragment",
      title: null,
      text: words(3),
      signature: "anonymous",
    });
    expect(before.me).toBeNull();
    expect(before.threads).toHaveLength(threadCount);
    expect(client.getSnapshot()).not.toBe(before);
  });
});

describe("fake world events", () => {
  it("schedules a reply stitch with a notification after publishing", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({
      form: "fragment",
      title: null,
      text: words(4),
      signature: "anonymous",
    });
    vi.advanceTimersByTime(19_000);
    expect(threadById(client, thread.id).stitches).toHaveLength(1);
    vi.advanceTimersByTime(42_000);
    const after = threadById(client, thread.id);
    expect(after.stitches.length).toBeGreaterThanOrEqual(2);
    expect(after.stitches[0]?.isMine).toBe(true);
    expect(after.stitches[1]?.isMine).toBe(false);
    expect(
      client
        .getSnapshot()
        .notifications.some(
          (entry) => entry.kind === "stitched" && entry.threadId === thread.id,
        ),
    ).toBe(true);
    await client.markNotificationsRead();
    expect(
      client.getSnapshot().notifications.every((entry) => entry.read),
    ).toBe(true);
  });

  it("schedules nothing when auto activity is off", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({
      form: "fragment",
      title: null,
      text: words(4),
      signature: "anonymous",
    });
    vi.advanceTimersByTime(180_000);
    expect(threadById(client, thread.id).stitches).toHaveLength(1);
    expect(client.getSnapshot().notifications).toEqual([]);
  });

  it("ambient activity adds a thread or a stitch every 60 to 120 seconds", () => {
    const client = makeClient();
    client.hydrate();
    const total = () =>
      client
        .getSnapshot()
        .threads.reduce((sum, thread) => sum + thread.stitches.length, 0) +
      client.getSnapshot().threads.length;
    const before = total();
    vi.advanceTimersByTime(121_000);
    expect(total()).toBeGreaterThan(before);
  });

  it("never gives a fake hand two in a row or more than two per thread", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({
      form: "story",
      title: null,
      text: words(4),
      signature: "anonymous",
    });
    for (let i = 0; i < 9; i += 1) client.stitchLatestMineNow();
    const filled = threadById(client, thread.id);
    for (let i = 1; i < filled.stitches.length; i += 1) {
      expect(filled.stitches[i]?.hand).not.toBe(filled.stitches[i - 1]?.hand);
    }
    const perHand = new Map<string, number>();
    for (const stitch of filled.stitches) {
      perHand.set(stitch.hand, (perHand.get(stitch.hand) ?? 0) + 1);
    }
    for (const count of perHand.values()) expect(count).toBeLessThanOrEqual(2);
  });
});

describe("simulator controls", () => {
  it("adds a new thread and knots a thread the tester is in", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    const before = client.getSnapshot().threads.length;
    expect(client.newThreadArrivesNow()).toBe(true);
    expect(client.getSnapshot().threads).toHaveLength(before + 1);
    const arrived = client.getSnapshot().threads[client.getSnapshot().threads.length - 1];
    expect(arrived?.stitches).toHaveLength(1);
    expect(arrived?.stitches[0]?.isMine).toBe(false);

    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({
      form: "fragment",
      title: null,
      text: words(3),
      signature: "anonymous",
    });
    expect(client.knotRandomOpenThreadImIn()).toBe(true);
    expect(threadById(client, thread.id).knottedAt).not.toBeNull();
  });

  it("refills the spool and reports false when nothing applies", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    expect(client.stitchLatestMineNow()).toBe(false);
    expect(client.knotRandomOpenThreadImIn()).toBe(false);
    await client.openThread({
      form: "fragment",
      title: null,
      text: words(30),
      signature: "anonymous",
    });
    expect(client.getSnapshot().me?.wordsUsedToday).toBe(30);
    client.refillSpool();
    expect(client.getSnapshot().me?.wordsUsedToday).toBe(0);
  });

  it("reset clears me, threads and stored data back to the seed", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    await client.openThread({
      form: "fragment",
      title: null,
      text: words(3),
      signature: "anonymous",
    });
    client.reset();
    const snapshot = client.getSnapshot();
    expect(snapshot.me).toBeNull();
    expect(snapshot.threads).toHaveLength(SEED_THREADS.length);
    expect(snapshot.notifications).toEqual([]);
    const reloaded = makeClient();
    reloaded.hydrate();
    expect(reloaded.getSnapshot().me).toBeNull();
    expect(reloaded.getSnapshot().threads).toHaveLength(SEED_THREADS.length);
  });
});

describe("persistence and day rollover", () => {
  it("round-trips through localStorage into a new client", async () => {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    await first.signIn({ penName: "tester_one" });
    const thread = await first.openThread({
      form: "poem",
      title: null,
      text: "one two three\nfour five",
      signature: "named",
    });
    expect(globalThis.localStorage?.getItem(SIM_STORAGE_KEY)).toContain("tester_one");

    const second = makeClient();
    expect(second.getSnapshot().me).toBeNull();
    second.hydrate();
    const restored = second.getSnapshot();
    expect(restored.me?.penName).toBe("tester_one");
    expect(restored.me?.wordsUsedToday).toBe(first.getSnapshot().me?.wordsUsedToday);
    expect(threadById(second, thread.id).stitches[0]?.isMine).toBe(true);
  });

  it("resets the spool and changes the seed when the local date changes", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    await client.openThread({
      form: "fragment",
      title: null,
      text: words(10),
      signature: "anonymous",
    });
    const seedBefore = client.getSnapshot().seed;
    expect(client.getSnapshot().me?.wordsUsedToday).toBe(10);
    vi.setSystemTime(new Date(2026, 5, 11, 12, 0, 0));
    vi.advanceTimersByTime(30_000);
    const state = client.getSnapshot();
    expect(localDate(state.now)).toBe("2026-06-11");
    expect(state.me?.wordsUsedToday).toBe(0);
    expect(state.seed).not.toBe(seedBefore);
    expect(SEED_WORDS).toContain(state.seed);
  });

  it("skip to tomorrow refills the spool, skip a day adds no kept day", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    await client.openThread({
      form: "fragment",
      title: null,
      text: words(10),
      signature: "anonymous",
    });
    const keptBefore = client.getSnapshot().me?.keptDates.length ?? 0;
    client.skipToTomorrow();
    let state = client.getSnapshot();
    expect(localDate(state.now)).toBe("2026-06-11");
    expect(state.me?.wordsUsedToday).toBe(0);
    client.skipDayWithoutWriting();
    state = client.getSnapshot();
    expect(localDate(state.now)).toBe("2026-06-13");
    expect(state.me?.wordsUsedToday).toBe(0);
    expect(state.me?.keptDates).toHaveLength(keptBefore);
    expect(state.me?.keptDates).not.toContain("2026-06-12");
    expect(state.me?.keptDates).not.toContain("2026-06-13");
  });

  it("toggles keeps, follows and blocks", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    const thread = client.getSnapshot().threads[0];
    if (!thread) throw new Error("no seed thread");
    await client.toggleKeep(thread.id);
    expect(client.getSnapshot().me?.keeps).toContain(thread.id);
    await client.toggleKeep(thread.id);
    expect(client.getSnapshot().me?.keeps).not.toContain(thread.id);
    await client.toggleFollow("sabel");
    expect(client.getSnapshot().me?.following).toContain("sabel");
    await client.toggleFollow("sabel");
    expect(client.getSnapshot().me?.following).not.toContain("sabel");
    const hand = thread.stitches[0]?.hand ?? "";
    await client.block({ threadId: thread.id, hand });
    await client.block({ threadId: thread.id, hand });
    expect(client.getSnapshot().me?.blockedHands).toHaveLength(1);
    await client.report(thread.stitches[0]?.id ?? "");
    await expect(client.report("missing-stitch")).rejects.toThrow();
    // a seed thread is stitchable unless rules say otherwise
    const openThread = client
      .getSnapshot()
      .threads.find(
        (entry) =>
          entry.knottedAt === null &&
          canAddStitch(entry, client.getSnapshot().me).ok,
      );
    expect(openThread).toBeDefined();
  });
});

describe("identity switching", () => {
  it("does not leak the previous identity's stitches to a new pen name", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "first writer" });
    const thread = await client.openThread({
      form: "fragment",
      title: null,
      text: words(4),
      signature: "named",
    });
    await client.toggleFollow("sabel");
    await client.signOut();
    await client.signIn({ penName: "second writer" });
    const snapshot = client.getSnapshot();
    expect(snapshot.me?.penName).toBe("second writer");
    expect(snapshot.me?.keptDates).toEqual([]);
    expect(snapshot.me?.following).toEqual([]);
    const inherited = snapshot.threads.find((entry) => entry.id === thread.id);
    expect(JSON.stringify(snapshot)).not.toContain("ownerPenName");
    expect(inherited?.stitches.every((stitch) => !stitch.isMine)).toBe(true);
    expect(inherited?.stitches[0]?.penName).toBe("first writer");
    // No knot rights on the previous writer's thread.
    expect(client.knotRandomOpenThreadImIn()).toBe(false);
    // Signing back in as the first writer restores identity and stitches.
    await client.signOut();
    await client.signIn({ penName: "first writer" });
    const restored = client.getSnapshot();
    expect(restored.me?.following).toEqual(["sabel"]);
    expect(restored.me?.keptDates).toContain(localDate(restored.now));
    expect(
      restored.threads
        .find((entry) => entry.id === thread.id)
        ?.stitches.every((stitch) => stitch.isMine),
    ).toBe(true);
  });

  it("give me a writing history fabricates about three weeks of kept days", async () => {
    const client = makeClient();
    client.hydrate();
    client.giveWritingHistory();
    expect(client.getSnapshot().me).toBeNull();
    await client.signIn({ penName: "tester_one" });
    expect(client.getSnapshot().me?.keptDates).toEqual([]);
    client.giveWritingHistory();
    const kept = client.getSnapshot().me?.keptDates ?? [];
    expect(kept.length).toBeGreaterThanOrEqual(15);
    expect(kept.length).toBeLessThanOrEqual(21);
    expect(kept).not.toContain(localDate(client.getSnapshot().now));
  });
});

describe("validation codes", () => {
  it("rejects self-follow, blocking own or missing hands, bad titles and empty stitches", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    await expect(client.toggleFollow("tester_one")).rejects.toMatchObject({
      code: "not-allowed",
    });
    await expect(
      client.openThread({
        form: "fragment",
        title: "!!! ??? ...",
        text: words(3),
        signature: "anonymous",
      }),
    ).rejects.toMatchObject({ code: "title-too-long" });
    await expect(
      client.openThread({
        form: "fragment",
        title: "one two three four five six seven",
        text: words(3),
        signature: "anonymous",
      }),
    ).rejects.toMatchObject({ code: "title-too-long" });
    const thread = await client.openThread({
      form: "fragment",
      title: null,
      text: words(4),
      signature: "anonymous",
    });
    const myHandId = thread.stitches[0]?.hand ?? "";
    await expect(client.block({ threadId: thread.id, hand: myHandId })).rejects.toMatchObject({
      code: "not-allowed",
    });
    await expect(
      client.block({ threadId: thread.id, hand: "no-such-hand" }),
    ).rejects.toMatchObject({ code: "not-allowed" });
    await expect(
      client.block({ threadId: "no-such-thread", hand: myHandId }),
    ).rejects.toMatchObject({ code: "not-found" });
    // Empty (punctuation-only) stitch after a fake reply makes it my turn.
    expect(client.stitchLatestMineNow()).toBe(true);
    await expect(
      client.addStitch({ threadId: thread.id, text: "— —", signature: "anonymous" }),
    ).rejects.toMatchObject({ code: "empty" });
    await expect(
      client.addStitch({ threadId: thread.id, text: words(51), signature: "anonymous" }),
    ).rejects.toMatchObject({ code: "too-long" });
  });

  it("rejects a stitch that would push the thread past 500 words as thread-full", async () => {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    await first.signIn({ penName: "tester_one" });
    const thread = await first.openThread({
      form: "fragment",
      title: null,
      text: words(3),
      signature: "anonymous",
    });
    // Craft a near-full thread in storage, then reload into a fresh client.
    const raw = globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "";
    const stored = JSON.parse(raw) as {
      state: {
        me: { wordsUsedToday: number };
        threads: {
          id: string;
          stitches: Record<string, unknown>[];
        }[];
      };
    };
    stored.state.me.wordsUsedToday = 0;
    const target = stored.state.threads.find((entry) => entry.id === thread.id);
    if (!target) throw new Error("crafted thread missing");
    const mine = target.stitches[0] as Record<string, unknown>;
    mine["text"] = words(490);
    target.stitches.push({
      id: "stitch-crafted",
      threadId: thread.id,
      hand: "hand-crafted",
      signature: "named",
      penName: "sabel",
      isMine: false,
      ownerPenName: "sabel",
      text: words(1),
      createdAt: mine["createdAt"],
    });
    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, JSON.stringify(stored));
    const second = makeClient();
    second.hydrate();
    await expect(
      second.addStitch({ threadId: thread.id, text: words(10), signature: "anonymous" }),
    ).rejects.toMatchObject({ code: "thread-full" });
    await second.addStitch({ threadId: thread.id, text: words(9), signature: "anonymous" });
    expect(threadById(second, thread.id).knottedAt).not.toBeNull();
    // My own stitch auto-knotted it: no knotted notification for myself.
    expect(
      second
        .getSnapshot()
        .notifications.some(
          (entry) => entry.kind === "knotted" && entry.threadId === thread.id,
        ),
    ).toBe(false);
  });

  it("rebuilds fresh when persisted state is corrupt", async () => {
    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, "{not json");
    const client = makeClient();
    client.hydrate();
    expect(client.getSnapshot().ready).toBe(true);
    expect(client.getSnapshot().me).toBeNull();
    expect(client.getSnapshot().threads).toHaveLength(SEED_THREADS.length);
  });

  it("does not commit on an idle tick within the same minute", async () => {
    vi.setSystemTime(new Date(2026, 5, 10, 12, 0, 10));
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const before = client.getSnapshot();
    vi.advanceTimersByTime(30_000);
    expect(client.getSnapshot()).toBe(before);
    vi.advanceTimersByTime(30_000);
    expect(client.getSnapshot()).not.toBe(before);
    expect(localDate(client.getSnapshot().now)).toBe("2026-06-10");
  });
});
