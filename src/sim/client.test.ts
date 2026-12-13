import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canAddStitch,
  dailyDoors,
  firstUnseenStitchIndex,
  isAgeingPromoted,
  localDate,
  openFeed,
  penNameSkeleton,
  seedFeed,
  unseenStitches,
  validatePenName,
  wordsLeftToday,
  writerProfile,
  DEFAULT_EMAIL_PREFERENCES,
} from "@/domain/rules";
import type { Thread } from "@/domain/types";
import { StitchedError } from "@/data/errors";
import {
  MAX_NOTIFICATIONS,
  MAX_SENT_INVITES,
  MAX_THREADS,
  SIM_BACKUP_KEY,
  SIM_QUARANTINE_KEY,
  SIM_STORAGE_KEY,
  TESTER_PEN_NAMES,
  createSimClient,
  randomPenName,
  type SimClient,
  type SimPersistenceNotice,
} from "./client";
import { fakeHandMarkFor } from "./fake-marks";
import { SEED_THREADS } from "./seed/threads";
import { SEED_WORDS } from "./seed/seeds";
import { WRITERS } from "./seed/writers";
import { SEED_GLOSSES } from "./seed/glosses";
import { dailyLineForDate, resolveDailyLine } from "./seed/daily-lines";

const clients: SimClient[] = [];

function makeClient(): SimClient {
  const client = createSimClient();
  clients.push(client);
  return client;
}

function words(n: number): string {
  return Array.from({ length: n }, () => "word").join(" ");
}

describe("fetchFeedPage first-page exclusion (U6)", () => {
  async function allIds(client: SimClient, exclude?: string[]): Promise<string[]> {
    const ids: string[] = [];
    let page = await client.fetchFeedPage("open", undefined, { excludeThreadIds: exclude });
    ids.push(...page.cards.map((card) => card.id));
    for (let guard = 0; page.nextCursor !== null && guard < 10; guard += 1) {
      page = await client.fetchFeedPage("open", page.nextCursor);
      ids.push(...page.cards.map((card) => card.id));
    }
    return ids;
  }

  it("defers excluded picks to the end of the ordering without dropping them", async () => {
    const client = makeClient();
    client.hydrate();
    const plain = await allIds(client);
    expect(plain.length).toBeGreaterThan(3);
    const firstId = plain[0]!;
    const deferred = await allIds(client, [firstId]);
    // Same set, no drops or duplicates...
    expect(new Set(deferred).size).toBe(deferred.length);
    expect([...deferred].sort()).toEqual([...plain].sort());
    // ...with the excluded pick moved to the very end.
    expect(deferred.indexOf(firstId)).toBeGreaterThan(plain.indexOf(firstId));
    expect(deferred.at(-1)).toBe(firstId);
  });
});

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

let mutationSeq = 0;
const nextMutationId = (): string => `mutation-${(mutationSeq += 1)}`;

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
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(5),
      signature: "named",
      useSeed: false,
      tags: [],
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

  it("rejects reserved, profane and lookalike pen names", async () => {
    const client = makeClient();
    client.hydrate();
    for (const penName of ["admin", "Anonymous", "you", "stitched thoughts", "fuckyou99"]) {
      await expect(client.signIn({ penName })).rejects.toMatchObject({
        code: "invalid-pen-name",
      });
    }
    // Seeded writers keep their names: case variants and a cyrillic
    // lookalike of "marrow" are taken.
    for (const penName of ["MARROW", "Otto Brunn", "m\u0430rrow"]) {
      await expect(client.signIn({ penName })).rejects.toMatchObject({
        code: "invalid-pen-name",
      });
    }
    expect(client.getSnapshot().me).toBeNull();
  });

  it("stores a decomposed-accent pen name in NFC form", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "rene\u0301e" });
    expect(client.getSnapshot().me?.penName).toBe("ren\u00E9e");
  });

  it("restores a returning writer who signs in with different casing", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "quiet harbor" });
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    await client.signOut();
    await client.signIn({ penName: "QUIET HARBOR" });
    const snapshot = client.getSnapshot();
    expect(snapshot.me?.penName).toBe("quiet harbor");
    expect(snapshot.me?.wordsUsedToday).toBe(4);
    expect(
      snapshot.threads.some((thread) => thread.stitches.some((stitch) => stitch.isMine)),
    ).toBe(true);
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
    const writerSkeletons = new Set([...writerNames].map(penNameSkeleton));
    const authorSkeletons = new Set([...seedAuthors].map(penNameSkeleton));
    for (const name of TESTER_PEN_NAMES) {
      expect(writerNames.has(name)).toBe(false);
      expect(seedAuthors.has(name)).toBe(false);
      expect(writerSkeletons.has(penNameSkeleton(name))).toBe(false);
      expect(authorSkeletons.has(penNameSkeleton(name))).toBe(false);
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
      client.openThread({ clientMutationId: nextMutationId(),
        form: "fragment",
        title: null,
        text: words(3),
        signature: "anonymous",
        useSeed: false,
        tags: [],
      }),
    ).rejects.toThrow(/signed out/);
    const open = client
      .getSnapshot()
      .threads.find((thread) => thread.knottedAt === null);
    await expect(
      client.addStitch({ clientMutationId: nextMutationId(),
        threadId: open?.id ?? "",
        text: words(3),
        signature: "anonymous",
      }),
    ).rejects.toThrow(/signed out/);
  });

  it("refuses words fused into one token by zero-width or hyphen chains", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    const fused = (sep: string) => Array.from({ length: 60 }, () => "word").join(sep);
    for (const text of [fused("\u200B"), fused("-"), fused("_")]) {
      await expect(
        client.openThread({ clientMutationId: nextMutationId(), form: "fragment", title: null, text, signature: "anonymous", useSeed: false, tags: [] }),
      ).rejects.toMatchObject({ code: "too-long" });
    }
    // One huge token is not one word either, and a zero-width title is not short.
    await expect(
      client.openThread({ clientMutationId: nextMutationId(),
        form: "fragment",
        title: null,
        text: "x".repeat(5000),
        signature: "anonymous",
        useSeed: false,
        tags: [],
      }),
    ).rejects.toMatchObject({ code: "too-long" });
    await expect(
      client.openThread({ clientMutationId: nextMutationId(),
        form: "fragment",
        title: Array.from({ length: 20 }, () => "word").join("\u200B"),
        text: words(3),
        signature: "anonymous",
        useSeed: false,
        tags: [],
      }),
    ).rejects.toMatchObject({ code: "title-too-long" });
  });

  it("caps a stitch at 400 graphemes however the words are counted", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    // 403 graphemes over 46 counted words: over the grapheme cap.
    // (WP-E: the old "y".repeat(400) probe is keyboard mash to the fake
    // moderator now, so the counting probe uses varied words instead.)
    const graphemeWall = (tokenCount: number): string =>
      Array.from({ length: tokenCount }, (_, index) => `t${index}xyzab`).join(" ");
    await expect(
      client.openThread({ clientMutationId: nextMutationId(),
        form: "fragment",
        title: null,
        text: graphemeWall(46),
        signature: "anonymous",
        useSeed: false,
        tags: [],
      }),
    ).rejects.toMatchObject({ code: "too-long" });
    const wallText = graphemeWall(45);
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: wallText,
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    expect(thread.stitches[0]?.text).toBe(wallText);
  });

  it("counts emoji against the word limit", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    const wall = Array.from({ length: 60 }, () => "\u{1F608}").join(" ");
    await expect(
      client.openThread({ clientMutationId: nextMutationId(), form: "fragment", title: null, text: wall, signature: "anonymous", useSeed: false, tags: [] }),
    ).rejects.toMatchObject({ code: "too-long" });
    // Emoji-only stitches are words now, not the old empty refusal.
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: "\u{1F608} \u{1F608} \u{1F608}",
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    expect(client.getSnapshot().me?.wordsUsedToday).toBe(3);
    expect(thread.stitches[0]?.text).toContain("\u{1F608}");
  });

  it("updates spool, kept days and last signature on openThread", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "story",
      title: "A small start",
      text: words(10),
      signature: "named",
      useSeed: false,
      tags: [],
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
      client.openThread({ clientMutationId: nextMutationId(), form: "fragment", title: null, text: "", signature: "anonymous", useSeed: false, tags: [] }),
    ).rejects.toThrow();
    await expect(
      client.openThread({ clientMutationId: nextMutationId(),
        form: "fragment",
        title: null,
        text: "— —",
        signature: "anonymous",
        useSeed: false,
        tags: [],
      }),
    ).rejects.toThrow();
    await expect(
      client.openThread({ clientMutationId: nextMutationId(),
        form: "fragment",
        title: null,
        text: words(51),
        signature: "anonymous",
        useSeed: false,
        tags: [],
      }),
    ).rejects.toThrow(/50/);
    await expect(
      client.openThread({ clientMutationId: nextMutationId(),
        form: "fragment",
        title: "one two three four five six seven",
        text: words(3),
        signature: "anonymous",
        useSeed: false,
        tags: [],
      }),
    ).rejects.toThrow(/title/);
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(50),
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(50),
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    expect(client.getSnapshot().me?.wordsUsedToday).toBe(100);
    await expect(
      client.openThread({ clientMutationId: nextMutationId(),
        form: "fragment",
        title: null,
        text: words(1),
        signature: "anonymous",
        useSeed: false,
        tags: [],
      }),
    ).rejects.toThrow(/words left/);
  });

  it("enforces twice-in-row, signature lock and max per hand", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    await expect(
      client.addStitch({ clientMutationId: nextMutationId(), threadId: thread.id, text: words(3), signature: "named" }),
    ).rejects.toThrow(/twice in a row/);
    expect(client.stitchLatestMineNow()).toBe(true);
    await expect(
      client.addStitch({ clientMutationId: nextMutationId(),
        threadId: thread.id,
        text: words(3),
        signature: "anonymous",
      }),
    ).rejects.toThrow(/locked/);
    await client.addStitch({ clientMutationId: nextMutationId(),
      threadId: thread.id,
      text: words(3),
      signature: "named",
    });
    expect(client.stitchLatestMineNow()).toBe(true);
    await expect(
      client.addStitch({ clientMutationId: nextMutationId(), threadId: thread.id, text: words(3), signature: "named" }),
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
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "anonymous",
      useSeed: false,
      tags: [],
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
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    for (let i = 0; i < 20; i += 1) {
      const current = threadById(client, thread.id);
      if (current.knottedAt !== null || current.stitches.length >= 8) break;
      expect(client.stitchLatestMineNow()).toBe(true);
    }
    const filled = threadById(client, thread.id);
    expect(filled.stitches).toHaveLength(8);
    expect(filled.knottedAt).not.toBeNull();
    expect(
      client
        .getSnapshot()
        .notifications.some(
          (entry) => entry.kind === "knotted" && entry.threadId === thread.id,
        ),
    ).toBe(true);
    await expect(
      client.addStitch({ clientMutationId: nextMutationId(), threadId: thread.id, text: words(2), signature: "anonymous" }),
    ).rejects.toThrow(/knotted/);
  });

  it("keeps snapshots immutable across changes", async () => {
    const client = makeClient();
    client.hydrate();
    const before = client.getSnapshot();
    const threadCount = before.threads.length;
    await client.signIn({ penName: "tester_one" });
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(3),
      signature: "anonymous",
      useSeed: false,
      tags: [],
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
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "anonymous",
      useSeed: false,
      tags: [],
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
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "anonymous",
      useSeed: false,
      tags: [],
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
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "story",
      title: null,
      text: words(4),
      signature: "anonymous",
      useSeed: false,
      tags: [],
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
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(3),
      signature: "anonymous",
      useSeed: false,
      tags: [],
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
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(30),
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    expect(client.getSnapshot().me?.wordsUsedToday).toBe(30);
    client.refillSpool();
    expect(client.getSnapshot().me?.wordsUsedToday).toBe(0);
  });

  it("reset clears me, threads and stored data back to the seed", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(3),
      signature: "anonymous",
      useSeed: false,
      tags: [],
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
    const thread = await first.openThread({ clientMutationId: nextMutationId(),
      form: "poem",
      title: null,
      text: "one two three\nfour five",
      signature: "named",
      useSeed: false,
      tags: [],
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
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(10),
      signature: "anonymous",
      useSeed: false,
      tags: [],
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
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(10),
      signature: "anonymous",
      useSeed: false,
      tags: [],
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

  it("refuses a second report on the same stitch, and allows the next one", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    const thread = client.getSnapshot().threads[0];
    if (!thread) throw new Error("no seed thread");
    const first = thread.stitches[0]?.id ?? "";
    const second = thread.stitches[1]?.id ?? "";
    await client.report(first);
    await expect(client.report(first)).rejects.toMatchObject({ code: "not-allowed" });
    await expect(client.report(second)).resolves.toBeUndefined();
    await expect(client.report(second)).rejects.toMatchObject({ code: "not-allowed" });
  });
});

describe("identity switching", () => {
  it("does not leak the previous identity's stitches to a new pen name", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "first writer" });
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "named",
      useSeed: false,
      tags: [],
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
    /* UXME-09: the live counts agree with the fabricated dates. */
    const stats = await client.getMyStats();
    expect(stats.threadsStitched).toBeGreaterThan(0);
    expect(stats.namedStitches).toBeGreaterThan(0);
    expect(stats.anonymousStitches).toBeGreaterThan(0);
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
      client.openThread({ clientMutationId: nextMutationId(),
        form: "fragment",
        title: "!!! ??? ...",
        text: words(3),
        signature: "anonymous",
        useSeed: false,
        tags: [],
      }),
    ).rejects.toMatchObject({ code: "title-too-long" });
    await expect(
      client.openThread({ clientMutationId: nextMutationId(),
        form: "fragment",
        title: "one two three four five six seven",
        text: words(3),
        signature: "anonymous",
        useSeed: false,
        tags: [],
      }),
    ).rejects.toMatchObject({ code: "title-too-long" });
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "anonymous",
      useSeed: false,
      tags: [],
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
      client.addStitch({ clientMutationId: nextMutationId(), threadId: thread.id, text: "— —", signature: "anonymous" }),
    ).rejects.toMatchObject({ code: "empty" });
    await expect(
      client.addStitch({ clientMutationId: nextMutationId(), threadId: thread.id, text: words(51), signature: "anonymous" }),
    ).rejects.toMatchObject({ code: "too-long" });
  });

  it("rejects a stitch that would push the thread past 500 words as thread-full", async () => {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    await first.signIn({ penName: "tester_one" });
    const thread = await first.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(3),
      signature: "anonymous",
      useSeed: false,
      tags: [],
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
      second.addStitch({ clientMutationId: nextMutationId(), threadId: thread.id, text: words(10), signature: "anonymous" }),
    ).rejects.toMatchObject({ code: "thread-full" });
    await second.addStitch({ clientMutationId: nextMutationId(), threadId: thread.id, text: words(9), signature: "anonymous" });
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

describe("daily seed threads", () => {
  it("builds fresh state with three open seed threads and one knotted on today's seed", () => {
    const client = makeClient();
    client.hydrate();
    const snapshot = client.getSnapshot();
    expect(SEED_WORDS).toContain(snapshot.seed);
    const seeded = snapshot.threads.filter((thread) => thread.seed === snapshot.seed);
    expect(seeded).toHaveLength(4);
    expect(seeded.filter((thread) => thread.knottedAt === null)).toHaveLength(3);
    expect(seeded.filter((thread) => thread.knottedAt !== null)).toHaveLength(1);
    const feed = seedFeed(snapshot);
    expect(feed.map((thread) => thread.id).sort()).toEqual(
      seeded.map((thread) => thread.id).sort(),
    );
    expect(feed.slice(0, 3).every((thread) => thread.knottedAt === null)).toBe(true);
    expect(feed[3]?.knottedAt).not.toBeNull();
    // Every other seed thread carries no seed.
    expect(
      snapshot.threads.filter((thread) => thread.seed !== snapshot.seed),
    ).toHaveLength(SEED_THREADS.length - 4);
    expect(snapshot.threads.every((thread) => thread.seed === null || thread.seed === snapshot.seed)).toBe(
      true,
    );
  });

  it("gives the server snapshot its own seeded strip", () => {
    const client = makeClient();
    const server = client.getServerSnapshot();
    expect(seedFeed(server)).toHaveLength(4);
    expect(seedFeed(server).every((thread) => thread.seed === server.seed)).toBe(true);
  });

  it("records today's seed on openThread only when useSeed is true", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const withSeed = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(3),
      signature: "anonymous",
      useSeed: true,
      tags: [],
    });
    expect(withSeed.seed).toBe(client.getSnapshot().seed);
    expect(threadById(client, withSeed.id).seed).toBe(withSeed.seed);
    const withoutSeed = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(3),
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    expect(withoutSeed.seed).toBeNull();
    expect(seedFeed(client.getSnapshot()).map((thread) => thread.id)).toContain(withSeed.id);
    expect(seedFeed(client.getSnapshot()).map((thread) => thread.id)).not.toContain(withoutSeed.id);
  });
});

describe("invites", () => {
  async function clientInOwnThread(): Promise<{ client: SimClient; threadId: string }> {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    return { client, threadId: thread.id };
  }

  it("records an invite to a known writer and to a followed writer", async () => {
    const { client, threadId } = await clientInOwnThread();
    await client.invite({ threadId, penName: "sabel" });
    await client.toggleFollow("marrow");
    await client.invite({ threadId, penName: "marrow" });
    const raw = globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "";
    const stored = JSON.parse(raw) as {
      invites: { threadId: string; penName: string; invitedBy: string }[];
    };
    expect(stored.invites).toContainEqual({ threadId, penName: "sabel", invitedBy: "tester_one", at: expect.any(String) });
    expect(stored.invites.map((entry) => entry.penName)).toContain("marrow");
    // The record survives into a fresh client on the same storage.
    const reloaded = makeClient();
    reloaded.hydrate();
    const rawAfter = globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "";
    expect(JSON.parse(rawAfter).invites.map((e: { penName: string }) => e.penName)).toContain("sabel");
    expect(reloaded.getSnapshot().me?.penName).toBe("tester_one");
  });

  it("silently drops a second invite to the same writer, and reports sent invites", async () => {
    const { client, threadId } = await clientInOwnThread();
    await client.invite({ threadId, penName: "sabel" });
    expect(client.getSnapshot().sentInvites).toEqual([{ threadId, penName: "sabel" }]);
    // Uniform response (plan 04): a duplicate resolves exactly like a
    // sent invite and records nothing new.
    await expect(client.invite({ threadId, penName: "sabel" })).resolves.toBeUndefined();
    expect(client.getSnapshot().sentInvites).toEqual([{ threadId, penName: "sabel" }]);
    // A different writer in the same thread is still fine.
    await client.invite({ threadId, penName: "marrow" });
    expect(client.getSnapshot().sentInvites).toEqual([
      { threadId, penName: "sabel" },
      { threadId, penName: "marrow" },
    ]);
  });

  it("rejects invites to a missing thread with not-found", async () => {
    const { client } = await clientInOwnThread();
    await expect(client.invite({ threadId: "no-such-thread", penName: "sabel" })).rejects.toMatchObject({
      code: "not-found",
    });
  });

  it("resolves inviting myself or an unknown pen name uniformly, recording nothing", async () => {
    const { client, threadId } = await clientInOwnThread();
    await expect(client.invite({ threadId, penName: "tester_one" })).resolves.toBeUndefined();
    await expect(
      client.invite({ threadId, penName: "zelda nobody" }),
    ).resolves.toBeUndefined();
    await expect(client.invite({ threadId, penName: "   " })).resolves.toBeUndefined();
    expect(client.getSnapshot().sentInvites).toEqual([]);
  });

  it("resolves invites uniformly when not a participant, when knotted, and when signed out", async () => {
    const { client, threadId } = await clientInOwnThread();
    // A seed thread I have never stitched in, even though it is open.
    const seedThread = client
      .getSnapshot()
      .threads.find((thread) => thread.id !== threadId && thread.knottedAt === null);
    if (!seedThread) throw new Error("no open seed thread");
    await expect(
      client.invite({ threadId: seedThread.id, penName: "sabel" }),
    ).resolves.toBeUndefined();
    expect(client.getSnapshot().sentInvites).toEqual([]);
    // Knot my own thread (needs three stitches), then inviting drops.
    expect(client.stitchLatestMineNow()).toBe(true);
    expect(client.stitchLatestMineNow()).toBe(true);
    await client.knot(threadId);
    await expect(client.invite({ threadId, penName: "sabel" })).resolves.toBeUndefined();
    expect(client.getSnapshot().sentInvites).toEqual([]);
    // Signed out: canInvite is false everywhere, but a missing thread is still not-found.
    const signedOut = makeClient();
    signedOut.hydrate();
    signedOut.setAutoActivity(false);
    await expect(
      signedOut.invite({ threadId: seedThread.id, penName: "sabel" }),
    ).resolves.toBeUndefined();
    await expect(signedOut.invite({ threadId: "missing", penName: "sabel" })).rejects.toMatchObject({
      code: "not-found",
    });
  });

  it("an invited fake writer who accepts adds a stitch 15-45s later with a stitched notification", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.1);
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    await client.invite({ threadId: thread.id, penName: "sabel" });
    // The invite itself adds nothing yet.
    expect(threadById(client, thread.id).stitches).toHaveLength(1);
    vi.advanceTimersByTime(17_000);
    expect(threadById(client, thread.id).stitches).toHaveLength(1);
    vi.advanceTimersByTime(2_000);
    const after = threadById(client, thread.id);
    expect(after.stitches).toHaveLength(2);
    expect(after.stitches[1]?.penName).toBe("sabel");
    expect(after.stitches[1]?.isMine).toBe(false);
    expect(
      client
        .getSnapshot()
        .notifications.some(
          (entry) =>
            entry.kind === "stitched" && entry.threadId === thread.id && entry.penName === "sabel",
        ),
    ).toBe(true);
  });

  it("an invited fake writer who declines adds nothing", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.9);
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    await client.invite({ threadId: thread.id, penName: "sabel" });
    vi.advanceTimersByTime(45_000);
    expect(threadById(client, thread.id).stitches).toHaveLength(1);
    expect(
      client.getSnapshot().notifications.some((entry) => entry.threadId === thread.id),
    ).toBe(false);
  });

  it("never lets an invited writer stitch twice in a row", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.1);
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    await client.invite({ threadId: thread.id, penName: "sabel" });
    // A repeat invite to the same writer in the same thread resolves
    // uniformly and schedules nothing new.
    await expect(
      client.invite({ threadId: thread.id, penName: "sabel" }),
    ).resolves.toBeUndefined();
    vi.advanceTimersByTime(19_000);
    const after = threadById(client, thread.id);
    expect(after.stitches).toHaveLength(2);
    expect(
      after.stitches.filter((stitch) => stitch.penName === "sabel"),
    ).toHaveLength(1);
  });

  it("inviteMeNow invites me to an open thread a fake writer is in, and is false signed out", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    expect(client.inviteMeNow()).toBe(false);
    await client.signIn({ penName: "tester_one" });
    expect(client.inviteMeNow()).toBe(true);
    const invited = client.getSnapshot().notifications.filter((entry) => entry.kind === "invited");
    expect(invited).toHaveLength(1);
    // Privacy F12: an anonymous inviter (random in the sim) arrives as null.
    const inviter = invited[0]?.penName ?? null;
    const thread = threadById(client, invited[0]?.threadId ?? "");
    // Privacy F12: an inviter whose stitches in the thread are all
    // anonymous stays unnamed (null); a named inviter is a writer in it.
    if (inviter !== null) {
      expect(WRITERS.map((writer) => writer.penName)).toContain(inviter);
      expect(thread.stitches.some((stitch) => stitch.penName === inviter)).toBe(true);
    }
    expect(thread.knottedAt).toBeNull();
    expect(thread.stitches.some((stitch) => stitch.isMine)).toBe(false);
    expect(client.inviteMeNow()).toBe(true);
    expect(
      client.getSnapshot().notifications.filter((entry) => entry.kind === "invited"),
    ).toHaveLength(2);
  });

  it("with auto activity on, a fake writer invites me within about four minutes", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    vi.advanceTimersByTime(241_000);
    const invited = client
      .getSnapshot()
      .notifications.filter((entry) => entry.kind === "invited");
    expect(invited.length).toBeGreaterThanOrEqual(1);
    // Privacy F12: the inviter may stay anonymous (null pen name).
    const inviter = invited[0]?.penName ?? null;
    if (inviter !== null) expect(WRITERS.map((writer) => writer.penName)).toContain(inviter);
  });
});

describe("hand marks", () => {
  function handMarkInput(overrides: {
    width?: number;
    height?: number;
    strokes?: number[][];
  } = {}): { width: number; height: number; strokes: number[][] } {
    return {
      width: overrides.width ?? 200,
      height: overrides.height ?? 70,
      strokes: overrides.strokes ?? [[10, 10, 60, 10, 60, 30, 10, 30]],
    };
  }

  async function signedInClient(): Promise<SimClient> {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    return client;
  }

  it("rejects setting or clearing a hand mark while signed out", async () => {
    const client = makeClient();
    client.hydrate();
    await expect(client.setHandMark(handMarkInput())).rejects.toMatchObject({
      code: "signed-out",
    });
    await expect(client.setHandMark(null)).rejects.toMatchObject({ code: "signed-out" });
  });

  it("rejects setting or clearing a profile note while signed out", async () => {
    const client = makeClient();
    client.hydrate();
    await expect(client.setProfileNote?.("a quiet note.")).rejects.toMatchObject({
      code: "signed-out",
    });
    await expect(client.setProfileNote?.(null)).rejects.toMatchObject({
      code: "signed-out",
    });
  });

  it("keeps a trimmed profile note on me and on my profile page", async () => {
    const client = await signedInClient();
    expect(client.getSnapshot().me?.profileNote ?? null).toBeNull();
    await client.setProfileNote?.("  Quiet pieces, mostly.\nSecond line stays.  ");
    expect(client.getSnapshot().me?.profileNote).toBe("Quiet pieces, mostly.\nSecond line stays.");
    const page = await client.fetchProfilePage("tester_one");
    expect(page.profile?.isMe).toBe(true);
    expect(page.profile?.profileNote).toBe("Quiet pieces, mostly.\nSecond line stays.");
  });

  it("clears a profile note with null or an empty draft", async () => {
    const client = await signedInClient();
    await client.setProfileNote?.("a note for readers.");
    expect(client.getSnapshot().me?.profileNote).toBe("a note for readers.");
    await client.setProfileNote?.(null);
    expect(client.getSnapshot().me?.profileNote ?? null).toBeNull();
    await client.setProfileNote?.("another note.");
    await client.setProfileNote?.("   ");
    expect(client.getSnapshot().me?.profileNote ?? null).toBeNull();
  });

  it("rejects an over-long profile note with too-long and stores nothing", async () => {
    const client = await signedInClient();
    await expect(client.setProfileNote?.("a".repeat(281))).rejects.toMatchObject({
      code: "too-long",
    });
    await expect(
      client.setProfileNote?.("one.\ntwo.\nthree.\nfour.\nfive."),
    ).rejects.toMatchObject({ code: "too-long" });
    expect(client.getSnapshot().me?.profileNote ?? null).toBeNull();
    const atLimit = "quiet pieces, mostly. ".repeat(12).trim();
    await client.setProfileNote?.(atLimit);
    expect(client.getSnapshot().me?.profileNote).toBe(atLimit);
  });

  it("serves seeded writers' notes on their profiles and none for the noteless", async () => {
    const client = makeClient();
    client.hydrate();
    const noted = await client.fetchProfilePage("marrow");
    expect(noted.profile?.profileNote).toContain("plainspoken stories");
    const plain = await client.fetchProfilePage("j. okafor");
    expect(plain.profile?.profileNote ?? null).toBeNull();
  });

  it("rejects marks outside the limits with invalid-hand-mark and stores nothing", async () => {
    const client = await signedInClient();
    const good = handMarkInput();
    const stroke = good.strokes[0] as number[];
    const oversized: number[] = [];
    for (let i = 0; i < 1600; i += 1) oversized.push(100.5, 35.5);
    expect(JSON.stringify(handMarkInput({ strokes: [oversized] })).length).toBeGreaterThan(
      12 * 1024,
    );
    const invalid: { width: number; height: number; strokes: number[][] }[] = [
      // too many strokes, and none at all
      handMarkInput({ strokes: [stroke, stroke, stroke, stroke, stroke, stroke, stroke] }),
      handMarkInput({ strokes: [] }),
      // box too small, negative, non-finite, huge, or absurdly shaped
      handMarkInput({ width: 0 }),
      handMarkInput({ width: -10 }),
      handMarkInput({ width: Number.NaN }),
      handMarkInput({ width: 5000 }),
      handMarkInput({ height: 0 }),
      handMarkInput({ height: 2 }),
      handMarkInput({ width: 2000, height: 10 }),
      // malformed strokes
      handMarkInput({ strokes: [[1, 2]] }),
      handMarkInput({ strokes: [[10, 10, 20]] }),
      handMarkInput({ strokes: [[10, 10, Number.POSITIVE_INFINITY, 10, 20, 20]] }),
      // points outside the box
      handMarkInput({ strokes: [[10, 10, 201, 10, 20, 20]] }),
      handMarkInput({ strokes: [[10, -1, 20, 10, 20, 20]] }),
      handMarkInput({ strokes: [[10, 10, 20, 71, 20, 20]] }),
      // serialised size over 12 KB
      handMarkInput({ strokes: [oversized] }),
    ];
    for (const mark of invalid) {
      await expect(client.setHandMark(mark)).rejects.toMatchObject({
        code: "invalid-hand-mark",
      });
      expect(client.getSnapshot().me?.handMark ?? null).toBeNull();
    }
  });

  it("stores a valid mark on me with a fresh id and timestamp, cloned from the input", async () => {
    const client = await signedInClient();
    expect(client.getSnapshot().me?.handMark ?? null).toBeNull();
    const input = handMarkInput();
    await client.setHandMark(input);
    const stored = client.getSnapshot().me?.handMark;
    expect(stored?.width).toBe(200);
    expect(stored?.height).toBe(70);
    expect(stored?.strokes).toEqual(input.strokes);
    expect(stored?.id).toBeTruthy();
    expect(stored?.createdAt).toBe(client.getSnapshot().now);
    // Later mutation of the caller's copy must not reach the stored mark.
    (input.strokes[0] as number[]).push(999);
    expect(client.getSnapshot().me?.handMark?.strokes[0]).toHaveLength(8);
  });

  it("pins the current mark on future named stitches, and redo never changes old ones", async () => {
    const client = await signedInClient();
    // Before any mark exists a named stitch pins nothing.
    const unmarked = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(3),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    expect(threadById(client, unmarked.id).stitches[0]?.handMark).toBeNull();

    await client.setHandMark(handMarkInput());
    const firstMarkId = client.getSnapshot().me?.handMark?.id;
    const first = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(3),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    expect(threadById(client, first.id).stitches[0]?.handMark?.id).toBe(firstMarkId);

    // Redo: a new version for future stitches only.
    await client.setHandMark(handMarkInput({ strokes: [[5, 5, 90, 5, 90, 40, 5, 40]] }));
    const secondMarkId = client.getSnapshot().me?.handMark?.id;
    expect(secondMarkId).not.toBe(firstMarkId);
    expect(threadById(client, first.id).stitches[0]?.handMark?.id).toBe(firstMarkId);

    const second = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(3),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    expect(threadById(client, second.id).stitches[0]?.handMark?.id).toBe(secondMarkId);

    // addStitch pins the version current when it is written, too.
    expect(client.stitchLatestMineNow()).toBe(true);
    await client.addStitch({ clientMutationId: nextMutationId(),
      threadId: second.id,
      text: words(3),
      signature: "named",
    });
    const mine = threadById(client, second.id).stitches.filter((s) => s.isMine);
    expect(mine.map((s) => s.handMark?.id)).toEqual([secondMarkId, secondMarkId]);
  });

  it("never puts a hand mark on an anonymous stitch of mine", async () => {
    const client = await signedInClient();
    await client.setHandMark(handMarkInput());
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(3),
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    const opening = threadById(client, thread.id).stitches[0];
    expect(opening?.signature).toBe("anonymous");
    expect(opening).not.toHaveProperty("handMark");
    expect(client.stitchLatestMineNow()).toBe(true);
    await client.addStitch({ clientMutationId: nextMutationId(),
      threadId: thread.id,
      text: words(3),
      signature: "anonymous",
    });
    const mine = threadById(client, thread.id).stitches.filter((s) => s.isMine);
    expect(mine).toHaveLength(2);
    for (const stitch of mine) {
      expect(stitch).not.toHaveProperty("handMark");
    }
  });

  it("clearing my mark removes it from my profile and from my past stitches", async () => {
    const client = await signedInClient();
    await client.setHandMark(handMarkInput());
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(3),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    expect(threadById(client, thread.id).stitches[0]?.handMark).not.toBeNull();
    await client.setHandMark(null);
    expect(client.getSnapshot().me?.handMark ?? null).toBeNull();
    // Deletion is the one retroactive act: the pinned copy goes too.
    expect(threadById(client, thread.id).stitches[0]?.handMark ?? null).toBeNull();
    const later = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(3),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    expect(threadById(client, later.id).stitches[0]?.handMark ?? null).toBeNull();
  });

  it("persists my hand mark across clients and keeps pinning it", async () => {
    const first = await signedInClient();
    await first.setHandMark(handMarkInput());
    const markId = first.getSnapshot().me?.handMark?.id;
    const second = makeClient();
    second.hydrate();
    second.setAutoActivity(false);
    expect(second.getSnapshot().me?.handMark?.id).toBe(markId);
    const thread = await second.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(3),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    expect(threadById(second, thread.id).stitches[0]?.handMark?.id).toBe(markId);
  });

  it("fetchHandMarksByIds resolves pinned marks only (D-51 sim arm)", async () => {
    const client = await signedInClient();
    await client.setHandMark(handMarkInput());
    const markId = client.getSnapshot().me?.handMark?.id;
    expect(markId).toBeTruthy();
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(3),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    const pinnedId = threadById(client, thread.id).stitches[0]?.handMark?.id;
    expect(pinnedId).toBe(markId);
    const resolved = await client.fetchHandMarksByIds?.([pinnedId!, "no-such-mark"]);
    expect(resolved).toHaveLength(1);
    expect(resolved?.[0]?.id).toBe(markId);
    expect(resolved?.[0]?.strokes).toEqual(
      client.getSnapshot().me?.handMark?.strokes,
    );
    // A cleared mark no longer resolves: its pins are nulled in snap.
    await client.setHandMark(null);
    await expect(
      client.fetchHandMarksByIds?.([pinnedId!]),
    ).resolves.toEqual([]);
  });

  it("strips hand marks from anonymous stitches in snapshots, even from crafted storage", async () => {
    const client = await signedInClient();
    await client.setHandMark(handMarkInput());
    const storedMark = client.getSnapshot().me?.handMark;
    expect(storedMark).toBeTruthy();
    const raw = globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "";
    const stored = JSON.parse(raw) as {
      state: {
        threads: {
          stitches: { signature: string; by?: string; handMark?: unknown }[];
        }[];
      };
    };
    let crafted = false;
    for (const thread of stored.state.threads) {
      for (const stitch of thread.stitches) {
        if (stitch.signature === "anonymous" && !crafted) {
          stitch.handMark = storedMark;
          crafted = true;
        }
      }
    }
    expect(crafted).toBe(true);
    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, JSON.stringify(stored));
    const reloaded = makeClient();
    reloaded.hydrate();
    for (const thread of reloaded.getSnapshot().threads) {
      for (const stitch of thread.stitches) {
        if (stitch.signature === "anonymous") {
          expect(stitch).not.toHaveProperty("handMark");
        }
      }
    }
  });

  it("pins each fake writer's mark on their named seed stitches only", () => {
    const client = makeClient();
    client.hydrate();
    const writersWithMarks = new Set<string>();
    client.getSnapshot().threads.forEach((thread, threadIndex) => {
      const seedThread = SEED_THREADS[threadIndex];
      thread.stitches.forEach((stitch, stitchIndex) => {
        const seedStitch = seedThread?.stitches[stitchIndex];
        if (seedStitch?.anonymous) {
          expect(stitch).not.toHaveProperty("handMark");
          return;
        }
        const expected = fakeHandMarkFor(seedStitch?.by ?? "");
        if (expected === null) {
          expect(stitch.handMark ?? null).toBeNull();
        } else {
          expect(stitch.handMark).toEqual(expected);
          writersWithMarks.add(seedStitch?.by ?? "");
        }
      });
    });
    const share = writersWithMarks.size / WRITERS.length;
    expect(share).toBeGreaterThanOrEqual(0.6);
    expect(share).toBeLessThanOrEqual(0.8);
  });
});

describe("persistence safety (perf#2, perf#3, perf#7, perf#14, perf#15)", () => {
  function storedPayload(): {
    version: number;
    state: {
      handMarks: Record<string, unknown>;
      me: { handMarkRef?: string | null } | null;
      threads: Array<{ stitches: Array<Record<string, unknown>> }>;
    };
    invites: unknown[];
  } {
    return JSON.parse(globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "{}");
  }

  it("stores each hand mark once and pins it by reference (perf#7)", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    await client.setHandMark({ width: 200, height: 70, strokes: [[10, 10, 60, 10, 60, 30, 10, 30]] });
    const markId = client.getSnapshot().me?.handMark?.id ?? "";
    expect(markId).toBeTruthy();
    await client.openThread({ clientMutationId: nextMutationId(), form: "fragment", title: null, text: words(3), signature: "named", useSeed: false, tags: [] });
    await client.openThread({ clientMutationId: nextMutationId(), form: "fragment", title: null, text: words(3), signature: "named", useSeed: false, tags: [] });

    const raw = globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "";
    const payload = storedPayload();
    expect(payload.version).toBe(8);
    expect(Object.keys(payload.state.handMarks)).toContain(markId);
    expect(payload.state.me?.handMarkRef).toBe(markId);
    const mine = payload.state.threads.flatMap((thread) =>
      thread.stitches.filter((stitch) => stitch.handMarkRef === markId),
    );
    expect(mine).toHaveLength(2);
    for (const stitch of mine) {
      expect(stitch).not.toHaveProperty("handMark");
    }
    // the outline points themselves are serialised exactly once
    const strokesJson = JSON.stringify([[10, 10, 60, 10, 60, 30, 10, 30]]);
    expect(raw.split(strokesJson).length - 1).toBe(1);
  });

  it("migrates a v4 payload with embedded marks into by-reference storage", async () => {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    await first.signIn({ penName: "tester_one" });
    await first.setHandMark({ width: 200, height: 70, strokes: [[10, 10, 60, 10, 60, 30, 10, 30]] });
    const thread = await first.openThread({ clientMutationId: nextMutationId(),
      form: "fragment", title: null, text: words(3), signature: "named", useSeed: false, tags: [],
    });
    const expected = thread.stitches[0]?.handMark;
    expect(expected).toBeTruthy();

    const payload = storedPayload() as unknown as {
      version: number;
      state: { handMarks?: unknown; threads: Array<{ stitches: Array<Record<string, unknown>> }> };
    };
    delete payload.state.handMarks;
    for (const t of payload.state.threads) {
      for (const stitch of t.stitches) {
        delete stitch.handMarkRef;
        if (stitch.signature === "named" && stitch.ownerPenName === "tester_one") {
          stitch.handMark = expected;
        }
      }
    }
    payload.version = 4;
    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, JSON.stringify(payload));

    const second = makeClient();
    second.hydrate();
    expect(threadById(second, thread.id).stitches[0]?.handMark).toEqual(expected);
    expect(storedPayload().version).toBe(8);
  });

  it("reports a refused save once instead of failing silently (perf#2)", async () => {
    const notices: SimPersistenceNotice[] = [];
    const client = makeClient();
    const storage = globalThis.localStorage;
    const originalSet = Storage.prototype.setItem.bind(storage);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation((key: string, value: string) => {
      if (key === SIM_STORAGE_KEY) {
        throw new Error("QuotaExceededError");
      }
      originalSet(key, value);
    });
    client.setPersistenceHandler((notice) => notices.push(notice));
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    await client.openThread({ clientMutationId: nextMutationId(), form: "fragment", title: null, text: words(3), signature: "named", useSeed: false, tags: [] });
    expect(client.getSnapshot().me?.penName).toBe("tester_one");
    expect(notices).toEqual(["save-failed"]);
  });

  it("quarantines an unreadable main payload and recovers the backup (perf#3)", async () => {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    await first.signIn({ penName: "tester_one" });
    first.dispose();
    expect(globalThis.localStorage?.getItem(SIM_BACKUP_KEY)).toBeTruthy();

    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, "{not json");
    const notices: SimPersistenceNotice[] = [];
    const second = makeClient();
    second.setPersistenceHandler((notice) => notices.push(notice));
    second.hydrate();
    expect(notices).toEqual(["recovered-backup"]);
    expect(second.getSnapshot().me?.penName).toBe("tester_one");
    expect(globalThis.localStorage?.getItem(SIM_QUARANTINE_KEY)).toBe("{not json");
  });

  it("never reseeds silently when main and backup are both unreadable (perf#3)", () => {
    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, "{not json");
    globalThis.localStorage?.setItem(SIM_BACKUP_KEY, "{also not json");
    const notices: SimPersistenceNotice[] = [];
    const client = makeClient();
    client.setPersistenceHandler((notice) => notices.push(notice));
    client.hydrate();
    expect(notices).toEqual(["reseeded"]);
    expect(client.getSnapshot().ready).toBe(true);
    expect(client.getSnapshot().threads).toHaveLength(SEED_THREADS.length);
    expect(globalThis.localStorage?.getItem(SIM_QUARANTINE_KEY)).toBe("{not json");
  });

  it("caps notifications at MAX_NOTIFICATIONS (perf#14)", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    await client.openThread({ clientMutationId: nextMutationId(), form: "fragment", title: null, text: words(3), signature: "named", useSeed: false, tags: [] });
    for (let i = 0; i < MAX_NOTIFICATIONS + 30; i++) {
      client.inviteMeNow();
    }
    expect(client.getSnapshot().notifications.length).toBeLessThanOrEqual(MAX_NOTIFICATIONS);
    /* 130 commits each persist the full state; the work measures ~5s on
       a loaded machine (identical on unmerged main), over the 5s default. */
  }, 20_000);

  it("caps sent invites at MAX_SENT_INVITES (perf#14)", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    for (let i = 0; i < MAX_SENT_INVITES + 20; i++) {
      const thread = await client.openThread({ clientMutationId: nextMutationId(),
        form: "fragment", title: null, text: words(1), signature: "named", useSeed: false, tags: [],
      });
      await client.invite({ threadId: thread.id, penName: "sabel" });
      client.refillSpool();
    }
    expect(storedPayload().invites.length).toBeLessThanOrEqual(MAX_SENT_INVITES);
  }, 20_000);

  it("caps the ambient world at MAX_THREADS, pruning oldest knotted first (perf#15)", async () => {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    const payload = storedPayload() as unknown as {
      state: { threads: Array<Record<string, unknown> & { knottedAt: string | null }> };
    };
    const knotted = payload.state.threads.find((thread) => thread.knottedAt !== null);
    if (!knotted) throw new Error("seed has a knotted thread");
    while (payload.state.threads.length < MAX_THREADS + 25) {
      const copy = JSON.parse(JSON.stringify(knotted)) as Record<string, unknown> & {
        id: string;
        knottedAt: string | null;
      };
      copy.id = `${copy.id}-copy-${payload.state.threads.length}`;
      payload.state.threads.push(copy);
    }
    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, JSON.stringify(payload));

    const second = makeClient();
    second.hydrate();
    expect(second.newThreadArrivesNow()).toBe(true);
    expect(second.getSnapshot().threads.length).toBeLessThanOrEqual(MAX_THREADS);
  });
});

describe("last-read markers (your move)", () => {
  it("marks my opening and my stitches read, then a fake reply is unseen with its notice stamped", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    const openingId = thread.stitches[0]?.id ?? "";
    expect(client.getSnapshot().me?.lastReadStitchIds?.[thread.id]).toBe(openingId);

    expect(client.stitchLatestMineNow()).toBe(true);
    const after = threadById(client, thread.id);
    const reply = after.stitches[after.stitches.length - 1];
    expect(reply?.isMine).toBe(false);
    const me = client.getSnapshot().me;
    expect(unseenStitches(after, me).map((stitch) => stitch.id)).toEqual([reply?.id]);
    expect(firstUnseenStitchIndex(after, me)).toBe(after.stitches.length - 1);

    const notice = client
      .getSnapshot()
      .notifications.find((entry) => entry.kind === "stitched" && entry.threadId === thread.id);
    expect(notice?.stitchId).toBe(reply?.id);

    // Opening the thread now clears the unseen stitch for the next look.
    await client.markThreadRead?.(thread.id);
    expect(unseenStitches(threadById(client, thread.id), client.getSnapshot().me)).toEqual([]);
  });

  it("tracks a thread I only opened, and the panel control stitches it", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const target = client
      .getSnapshot()
      .threads.find(
        (thread) =>
          thread.knottedAt === null &&
          thread.stitches.length >= 1 &&
          !thread.stitches.some((stitch) => stitch.isMine),
      );
    if (!target) throw new Error("no untouched open seed thread");
    const before = threadById(client, target.id).stitches.length;
    await client.markThreadRead?.(target.id);
    expect(client.stitchOpenedThreadNow()).toBe(true);
    const afterThread = threadById(client, target.id);
    expect(afterThread.stitches.length).toBe(before + 1);
    const reply = afterThread.stitches[afterThread.stitches.length - 1];
    expect(unseenStitches(afterThread, client.getSnapshot().me).map((stitch) => stitch.id)).toEqual([
      reply?.id,
    ]);
    // A thread with no marker and no stitch of mine claims nothing.
    const untouched = client
      .getSnapshot()
      .threads.find(
        (thread) =>
          thread.id !== target.id &&
          thread.knottedAt === null &&
          !thread.stitches.some((stitch) => stitch.isMine) &&
          client.getSnapshot().me?.lastReadStitchIds?.[thread.id] === undefined,
      );
    if (untouched) {
      expect(unseenStitches(untouched, client.getSnapshot().me)).toEqual([]);
    }
  });

  it("keeps the marker across sign-out and sign-in", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(3),
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    await client.signOut();
    await client.signIn({ penName: "tester_one" });
    expect(client.getSnapshot().me?.lastReadStitchIds?.[thread.id]).toBe(thread.stitches[0]?.id);
  });
});

describe("drafts that rest and the seed gloss", () => {
  it("carries a one-line gloss for today's seed in every snapshot", () => {
    const client = makeClient();
    client.hydrate();
    const snapshot = client.getSnapshot();
    expect(SEED_GLOSSES[snapshot.seed]).toBeTruthy();
    expect(snapshot.seedGloss).toBe(SEED_GLOSSES[snapshot.seed]);
    expect(client.getServerSnapshot().seedGloss).toBe(SEED_GLOSSES[client.getServerSnapshot().seed]);
  });

  it("rests a stitch draft per thread, replaces it in place, and discards it", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const thread = client.getSnapshot().threads.find((entry) => entry.knottedAt === null);
    if (!thread) throw new Error("seed has an open thread");

    await client.saveDraft({
      kind: "stitch",
      threadId: thread.id,
      text: "kept words",
      signature: "named",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(client.getSnapshot().drafts).toEqual([
      expect.objectContaining({ kind: "stitch", threadId: thread.id, text: "kept words", signature: "named" }),
    ]);
    // The client stamps the rest with its own now, not the caller's clock.
    expect(client.getSnapshot().drafts?.[0]?.updatedAt).toBe(client.getSnapshot().now);

    await client.saveDraft({
      kind: "stitch",
      threadId: thread.id,
      text: "kept words, continued",
      signature: "named",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(client.getSnapshot().drafts).toHaveLength(1);
    expect(client.getSnapshot().drafts?.[0]?.kind === "stitch" ? client.getSnapshot().drafts?.[0]?.text : "").toBe(
      "kept words, continued",
    );

    // Saving the same words again is a no-op: the snapshot does not change.
    const before = client.getSnapshot();
    await client.saveDraft({
      kind: "stitch",
      threadId: thread.id,
      text: "kept words, continued",
      signature: "named",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(client.getSnapshot()).toBe(before);

    await client.discardDraft({ kind: "stitch", threadId: thread.id });
    expect(client.getSnapshot().drafts).toEqual([]);
  });

  it("rests one new-thread draft, and saving blank words rests nothing", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });

    await client.saveDraft({
      kind: "new-thread",
      form: "poem",
      title: "kept title",
      text: "kept opening",
      signature: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(client.getSnapshot().drafts).toEqual([
      expect.objectContaining({ kind: "new-thread", form: "poem", title: "kept title", text: "kept opening" }),
    ]);

    // Blank words with nothing else chosen let the draft go.
    await client.saveDraft({
      kind: "new-thread",
      form: "fragment",
      title: "",
      text: "",
      signature: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(client.getSnapshot().drafts).toEqual([]);
  });

  it("code#1: tags-only, language-only and pending-tag-text drafts rest with no words", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });

    await client.saveDraft({
      kind: "new-thread",
      form: "fragment",
      title: "",
      text: "",
      signature: null,
      tags: ["casa"],
      lang: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(client.getSnapshot().drafts).toEqual([
      expect.objectContaining({ kind: "new-thread", text: "", tags: ["casa"] }),
    ]);

    await client.saveDraft({
      kind: "new-thread",
      form: "fragment",
      title: "",
      text: "",
      signature: null,
      tags: [],
      lang: "es",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(client.getSnapshot().drafts).toEqual([
      expect.objectContaining({ kind: "new-thread", text: "", tags: [], lang: "es" }),
    ]);

    await client.saveDraft({
      kind: "new-thread",
      form: "fragment",
      title: "",
      text: "",
      signature: null,
      tags: [],
      lang: null,
      tagInput: "harb",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(client.getSnapshot().drafts).toEqual([
      expect.objectContaining({ kind: "new-thread", text: "", tagInput: "harb" }),
    ]);
  });

  it("code#1: tag-only and language-only changes persist, and clearing words keeps a tagged draft", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });

    await client.saveDraft({
      kind: "new-thread",
      form: "fragment",
      title: "",
      text: "kept opening",
      signature: null,
      tags: [],
      lang: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(client.getSnapshot().drafts).toEqual([
      expect.objectContaining({ kind: "new-thread", text: "kept opening", tags: [] }),
    ]);

    /* Only the tags change: the resting draft must take the new tags. */
    await client.saveDraft({
      kind: "new-thread",
      form: "fragment",
      title: "",
      text: "kept opening",
      signature: null,
      tags: ["casa"],
      lang: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(client.getSnapshot().drafts).toEqual([
      expect.objectContaining({ kind: "new-thread", text: "kept opening", tags: ["casa"] }),
    ]);

    /* Only the language pick changes. */
    await client.saveDraft({
      kind: "new-thread",
      form: "fragment",
      title: "",
      text: "kept opening",
      signature: null,
      tags: ["casa"],
      lang: "es",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(client.getSnapshot().drafts).toEqual([
      expect.objectContaining({ kind: "new-thread", text: "kept opening", tags: ["casa"], lang: "es" }),
    ]);

    /* Clearing the words while tags and language remain keeps the draft. */
    await client.saveDraft({
      kind: "new-thread",
      form: "fragment",
      title: "",
      text: "",
      signature: null,
      tags: ["casa"],
      lang: "es",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(client.getSnapshot().drafts).toEqual([
      expect.objectContaining({ kind: "new-thread", text: "", tags: ["casa"], lang: "es" }),
    ]);
  });

  it("round-trips resting drafts through localStorage into a new client", async () => {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    await first.signIn({ penName: "tester_one" });
    const thread = first.getSnapshot().threads.find((entry) => entry.knottedAt === null);
    if (!thread) throw new Error("seed has an open thread");
    await first.saveDraft({
      kind: "stitch",
      threadId: thread.id,
      text: "resting words",
      signature: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    await first.saveDraft({
      kind: "new-thread",
      form: "fragment",
      title: "",
      text: "an opening rests too",
      signature: "named",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });

    const second = makeClient();
    second.hydrate();
    const drafts = second.getSnapshot().drafts ?? [];
    expect(drafts).toHaveLength(2);
    expect(drafts.some((draft) => draft.kind === "stitch" && draft.text === "resting words")).toBe(true);
    expect(drafts.some((draft) => draft.kind === "new-thread" && draft.text === "an opening rests too")).toBe(true);
  });

  it("lets an older stored payload without drafts load with none resting", async () => {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    await first.signIn({ penName: "tester_one" });
    const payload = JSON.parse(
      globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "{}",
    ) as { state: Record<string, unknown> };
    delete payload.state.drafts;
    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, JSON.stringify(payload));

    const second = makeClient();
    second.hydrate();
    expect(second.getSnapshot().ready).toBe(true);
    expect(second.getSnapshot().drafts).toEqual([]);
  });

  it("code#10: writes for one draft key apply in call order even when fired without awaiting", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const thread = client.getSnapshot().threads.find((entry) => entry.knottedAt === null);
    if (!thread) throw new Error("seed has an open thread");
    const key = { kind: "stitch" as const, threadId: thread.id };

    /* The discard-then-type race: the discard is issued first, the new
       save right behind it. Call order must win — the new words rest. */
    const firstSave = client.saveDraft({
      kind: "stitch",
      threadId: thread.id,
      text: "first resting words",
      signature: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const discard = client.discardDraft(key);
    const secondSave = client.saveDraft({
      kind: "stitch",
      threadId: thread.id,
      text: "second resting words",
      signature: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    await Promise.all([firstSave, discard, secondSave]);
    expect(client.getSnapshot().drafts).toEqual([
      expect.objectContaining({ kind: "stitch", threadId: thread.id, text: "second resting words" }),
    ]);

    /* And a discard issued last still discards. */
    const thirdSave = client.saveDraft({
      kind: "stitch",
      threadId: thread.id,
      text: "third resting words",
      signature: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const finalDiscard = client.discardDraft(key);
    await Promise.all([thirdSave, finalDiscard]);
    expect(client.getSnapshot().drafts).toEqual([]);
  });

  it("code#3: knotting a thread keeps its resting words in the store for the read-only discard", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const opened = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: "a thread of my own to knot",
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    let guard = 0;
    while (
      (client.getSnapshot().threads.find((entry) => entry.id === opened.id)?.stitches.length ?? 0) < 3 &&
      guard < 12
    ) {
      client.stitchLatestMineNow();
      guard += 1;
    }
    const grown = client.getSnapshot().threads.find((entry) => entry.id === opened.id);
    if (!grown || grown.stitches.length < 3) throw new Error("could not grow the thread to knot");

    await client.saveDraft({
      kind: "stitch",
      threadId: opened.id,
      text: "words resting when the knot comes",
      signature: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    await client.knot(opened.id);

    expect(client.getSnapshot().threads.find((entry) => entry.id === opened.id)?.knottedAt).not.toBeNull();
    expect(client.getSnapshot().drafts).toEqual([
      expect.objectContaining({
        kind: "stitch",
        threadId: opened.id,
        text: "words resting when the knot comes",
      }),
    ]);
    /* The one explicit way to let them go still works on the knotted thread. */
    await client.discardDraft({ kind: "stitch", threadId: opened.id });
    expect(client.getSnapshot().drafts).toEqual([]);
  });
});

// --- round 3: tags, language, quiet counts, search ---

const SPANISH_OPENING =
  "La casa de mi abuela huele a pan recién hecho y café cuando llegamos con las maletas mojadas por la lluvia de la noche; ella pone la mesa sin decir nada y nos mira";

describe("thread tags and language", () => {
  it("normalises opener tags onto the thread and detects the language", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "story",
      title: null,
      text: SPANISH_OPENING,
      signature: "named",
      useSeed: false,
      tags: ["  Casa ", "#Pan-Caliente"],
    });
    expect(thread.tags).toEqual(["casa", "pan-caliente"]);
    expect(thread.lang).toBe("es");
    // Nobody can change them afterwards: stitching never touches them.
    client.stitchLatestMineNow();
    expect(threadById(client, thread.id).tags).toEqual(["casa", "pan-caliente"]);
  });

  it("honours an explicit language override, reduced to its primary subtag", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    const thread = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(6),
      signature: "anonymous",
      useSeed: false,
      tags: [],
      lang: "fr-CA",
    });
    expect(thread.lang).toBe("fr");
    const fallback = await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(6),
      signature: "anonymous",
      useSeed: false,
      tags: [],
      lang: "!!",
    });
    expect(["en", "und"]).toContain(fallback.lang);
  });

  it("rejects invalid, duplicate and over-many tags with invalid-tags", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const attempt = (tags: string[]) =>
      client.openThread({ clientMutationId: nextMutationId(),
        form: "fragment",
        title: null,
        text: words(4),
        signature: "named",
        useSeed: false,
        tags,
      });
    await expect(attempt(["bad!"])).rejects.toMatchObject({ code: "invalid-tags" });
    await expect(attempt(["a".repeat(25)])).rejects.toMatchObject({ code: "invalid-tags" });
    await expect(attempt(["one", "ONE"])).rejects.toMatchObject({ code: "invalid-tags" });
    await expect(attempt(["a", "b", "c", "d"])).rejects.toMatchObject({ code: "invalid-tags" });
    const ok = await attempt(["sea", "night bus", "harbour"]);
    expect(ok.tags).toEqual(["sea", "night bus", "harbour"]);
  });

  it("suggests existing tags by prefix, then fuzzy, alphabetical among ties (no counts)", async () => {
    const client = makeClient();
    client.hydrate();
    await client.signIn({ penName: "tester_one" });
    const suggestions = await client.suggestTags("nig");
    // Whole-tag prefix matches first; ties are alphabetical and usage
    // counts never order them (privacy F9/F17).
    expect(suggestions[0]).toBe("night");
    expect(suggestions).toContain("night bus");
    expect(suggestions).toContain("night shift");
    expect(await client.suggestTags("harber")).toContain("harbour");
    expect(await client.suggestTags("#har")).toContain("harbour");
  });

  it("carries tags and language on seed threads in the snapshot", () => {
    const client = makeClient();
    client.hydrate();
    const snapshot = client.getSnapshot();
    const spanish = snapshot.threads.find((thread) => thread.lang === "es");
    expect(spanish?.tags).toEqual(expect.arrayContaining(["faros", "marea"]));
    const japanese = snapshot.threads.find((thread) => thread.lang === "ja");
    expect(japanese?.tags).toEqual(expect.arrayContaining(["灯台"]));
    for (const thread of snapshot.threads) {
      expect(thread.lang, `${thread.id} lang`).not.toBe("");
      expect(Array.isArray(thread.tags)).toBe(true);
      // Rank is server-internal (privacy F4): snapshots carry no rank field at all.
      expect("rank" in thread).toBe(false);
    }
    const nonEnglish = snapshot.threads.filter((thread) => thread.lang !== "en");
    expect(nonEnglish.length).toBeGreaterThanOrEqual(8);
    expect(new Set(nonEnglish.map((thread) => thread.lang))).toEqual(
      new Set(["es", "fr", "pt", "ja", "de", "ko"]),
    );
  });
});

describe("read languages", () => {
  it("sets the effective list signed in or out and filters the feeds", async () => {
    const client = makeClient();
    client.hydrate();
    await client.setReadLanguages(["ES-es", "en-US", "fr"]);
    expect(client.getSnapshot().readLanguages).toEqual(["es", "en", "fr"]);
    await client.signIn({ penName: "tester_one" });
    expect(client.getSnapshot().me?.readLanguages).toEqual(["es", "en", "fr"]);
    const feed = openFeed(client.getSnapshot());
    expect(feed.length).toBeGreaterThan(0);
    expect(feed.every((thread) => ["es", "en", "fr"].includes(thread.lang))).toBe(true);
    expect(feed.some((thread) => thread.lang === "ja")).toBe(false);
    await client.setReadLanguages([]);
    expect(client.getSnapshot().readLanguages).toEqual([]);
    expect(client.getSnapshot().me?.readLanguages).toEqual([]);
    expect(openFeed(client.getSnapshot()).some((thread) => thread.lang === "ja")).toBe(true);
  });

  it("defaults a fresh reader to the browser languages at hydrate", async () => {
    const client = makeClient();
    // The server snapshot carries no preference...
    expect(client.getServerSnapshot().readLanguages).toEqual([]);
    client.hydrate();
    const expected = [...new Set((globalThis.navigator?.languages ?? []).map((lang) => lang.split("-")[0]?.toLowerCase() ?? ""))].filter(Boolean);
    expect(client.getSnapshot().readLanguages).toEqual(expected);
  });
});

describe("quiet counts", () => {
  it("reports my live counts including anonymous work, null anonymous signed out", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    expect(await client.getMyStats()).toEqual({
      threadsStitched: 0,
      keptCount: 0,
      anonymousStitches: null,
      namedStitches: 0,
    });
    await client.signIn({ penName: "tester_one" });
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(5),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(5),
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    // Stitch named into a seeded open thread that fellow writers kept
    // (seed index 11 carries two seeded keeps).
    const seeded = client
      .getSnapshot()
      .threads.find((thread) => thread.title === null && thread.stitches[0]?.text.startsWith("Brother, the phone"));
    expect(seeded).toBeDefined();
    await client.addStitch({ clientMutationId: nextMutationId(), threadId: seeded?.id ?? "", text: words(4), signature: "named" });
    const stats = await client.getMyStats();
    expect(stats.namedStitches).toBe(2);
    expect(stats.anonymousStitches).toBe(1);
    expect(stats.threadsStitched).toBe(3);
    expect(stats.keptCount).toBe(2);
  });

  it("freezes public numbers at the daily snapshot boundary, ignoring anonymous work", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const utc = (iso: string) => new Date(iso).toISOString().slice(0, 10);
    const dayOne = utc(client.getSnapshot().now);
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(5),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    // Live named work exists, but today's public numbers are yesterday's snapshot.
    expect(writerProfile(client.getSnapshot(), "tester_one")?.threads).toHaveLength(1);
    expect(await client.getPublicStats("tester_one")).toBeNull();
    client.skipToTomorrow();
    // Fetched per profile (privacy F7), frozen at the UTC boundary (F5).
    const afterBoundary = await client.getPublicStats("tester_one");
    expect(afterBoundary?.threadsStitched).toBe(1);
    expect(afterBoundary?.asOf).toBe(utc(client.getSnapshot().now));
    expect(afterBoundary?.asOf).not.toBe(dayOne);
    // Anonymous work today is mine privately, and never moves the public numbers.
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(5),
      signature: "anonymous",
      useSeed: false,
      tags: [],
    });
    expect((await client.getMyStats()).anonymousStitches).toBe(1);
    expect((await client.getPublicStats("tester_one"))?.threadsStitched).toBe(1);
    client.skipToTomorrow();
    expect((await client.getPublicStats("tester_one"))?.threadsStitched).toBe(1);
  });

  it("snapshot counts for seed writers ignore their anonymous stitches", async () => {
    const client = makeClient();
    client.hydrate();
    const stats = await client.getPublicStats("marrow");
    expect(stats?.threadsStitched).toBeGreaterThan(0);
    expect(stats?.asOf).toBe(new Date(client.getSnapshot().now).toISOString().slice(0, 10));
    // Frozen at the UTC boundary (privacy F5): only marrow's named
    // stitches created before today's boundary count — recent seed
    // threads opened today are not in today's numbers yet.
    const boundary = `${stats?.asOf}T00:00:00.000Z`;
    const expected = client
      .getSnapshot()
      .threads.filter((thread) =>
        thread.stitches.some(
          (stitch) =>
            stitch.signature === "named" &&
            stitch.penName === "marrow" &&
            stitch.createdAt < boundary,
        ),
      ).length;
    expect(stats?.threadsStitched).toBe(expected);
    // And never more than marrow's total named seed threads.
    const total = SEED_THREADS.filter((thread) =>
      thread.stitches.some((stitch) => !stitch.anonymous && stitch.by === "marrow"),
    ).length;
    expect(stats?.threadsStitched).toBeLessThanOrEqual(total);
  });
});

describe("search through the client", () => {
  it("enforces anonymity: a pen-name search surfaces no anonymous stitch or author", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: "a quokka glows under the pier at midnight",
      signature: "anonymous",
      useSeed: false,
      tags: ["pier"],
    });
    const byWord = await client.search({ q: "quokka" });
    expect(byWord.writers).toEqual([]);
    expect(byWord.threads).toHaveLength(1);
    const snippet = byWord.threads[0]?.snippet;
    expect(Object.keys(snippet ?? {}).sort()).toEqual(["ranges", "text"]);
    expect(snippet?.text.slice(snippet.ranges[0]?.[0] ?? -1, snippet.ranges[0]?.[1] ?? -1)).toBe("quokka");
    const atQuery = await client.search({ q: "@tester_one" });
    expect(atQuery.writers).toEqual([]);
    expect(atQuery.threads).toEqual([]);
    const tagged = await client.search({ q: "#pier" });
    expect(tagged.tags).toEqual([{ tag: "pier" }]);
    // A # search lands on the threads carrying the tag (flows#4).
    expect(tagged.threads).toHaveLength(1);
    expect(tagged.threads[0]?.snippet).toBeNull();
    expect(tagged.threads[0]?.matchedStitchId).toBeUndefined();
  });

  it("includes undetermined-language threads in default search for any reader (code#4)", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    await client.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: "harbour",
      signature: "named",
      useSeed: false,
      tags: [],
    });
    await client.setReadLanguages(["es"]);
    const found = await client.search({ q: "harbour" });
    expect(found.threads.map((entry) => entry.card.lang)).toContain("und");
  });

  it("filters thread results by the reader languages unless asked for all", async () => {
    const client = makeClient();
    client.hydrate();
    await client.setReadLanguages(["en"]);
    const filtered = await client.search({ q: "faro" });
    expect(filtered.threads).toEqual([]);
    const all = await client.search({ q: "faro", allLanguages: true });
    expect(all.threads.map((entry) => entry.card.lang)).toContain("es");
  });
});

describe("v6 migration", () => {
  const readPayload = (): { version: number } =>
    JSON.parse(globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "{}") as { version: number };

  it("migrates a v5 payload: tags [], language detected from the opening, readLanguages []", async () => {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    await first.signIn({ penName: "tester_one" });
    const payload = readPayload() as unknown as {
      version: number;
      state: Record<string, unknown> & {
        threads: Array<Record<string, unknown> & { stitches: Array<Record<string, unknown>> }>;
        me: Record<string, unknown> | null;
      };
    };
    payload.version = 5;
    const opening = payload.state.threads[0]?.stitches?.[0];
    expect(opening).toBeDefined();
    if (opening !== undefined) opening.text = SPANISH_OPENING;
    for (const thread of payload.state.threads) {
      delete thread.tags;
      delete thread.lang;
    }
    delete payload.state.readLanguages;
    delete payload.state.keepsBy;
    delete payload.state.publicStatsSnapshot;
    delete payload.state.publicStatsAsOf;
    if (payload.state.me !== null) delete payload.state.me.readLanguages;
    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, JSON.stringify(payload));

    const second = makeClient();
    second.hydrate();
    const snapshot = second.getSnapshot();
    const migrated = snapshot.threads[0];
    expect(migrated?.tags).toEqual([]);
    expect(migrated?.lang).toBe("es");
    expect(snapshot.readLanguages).toEqual([]);
    expect(snapshot.me?.readLanguages).toEqual([]);
    expect(readPayload().version).toBe(8);
  });

  type Payload = {
    version: number;
    state: Record<string, unknown> & {
      threads: Array<Record<string, unknown> & { stitches: Array<Record<string, unknown>> }>;
      me: Record<string, unknown> | null;
    };
  };

  /** A real stored payload from a hydrated client, stripped to its v5 shape. */
  async function capturedV5(): Promise<Payload> {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    await first.signIn({ penName: "tester_one" });
    await first.openThread({ clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: "a quokka glows under the pier at midnight",
      signature: "named",
      useSeed: false,
      tags: ["pier"],
    });
    const payload = JSON.parse(
      globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "{}",
    ) as Payload;
    payload.version = 5;
    for (const thread of payload.state.threads) {
      delete thread.tags;
      delete thread.lang;
    }
    delete payload.state.readLanguages;
    delete payload.state.keepsBy;
    delete payload.state.publicStatsSnapshot;
    delete payload.state.publicStatsAsOf;
    if (payload.state.me !== null) delete payload.state.me.readLanguages;
    return payload;
  }

  it("upgrades a payload held under the real v5 keys, then clears them (code#3)", async () => {
    const payload = await capturedV5();
    // Exactly as a pre-upgrade browser holds it: v5 keys only, no v6 keys.
    globalThis.localStorage?.removeItem(SIM_STORAGE_KEY);
    globalThis.localStorage?.removeItem(SIM_BACKUP_KEY);
    globalThis.localStorage?.setItem("st-sim-v5", JSON.stringify(payload));
    globalThis.localStorage?.setItem("st-sim-v5-backup", JSON.stringify(payload));

    const notices: SimPersistenceNotice[] = [];
    const upgraded = makeClient();
    upgraded.setPersistenceHandler((notice) => notices.push(notice));
    upgraded.hydrate();
    const snapshot = upgraded.getSnapshot();
    expect(snapshot.me?.penName).toBe("tester_one");
    expect(
      snapshot.threads.some((thread) =>
        thread.stitches.some((stitch) => stitch.text.includes("quokka")),
      ),
    ).toBe(true);
    expect(notices).toEqual([]);
    expect(readPayload().version).toBe(8);
    expect(globalThis.localStorage?.getItem("st-sim-v5")).toBeNull();
    expect(globalThis.localStorage?.getItem("st-sim-v5-backup")).toBeNull();
  });

  it("recovers the v5 payload when the v6 main is unreadable, quarantining it (code#3)", async () => {
    const payload = await capturedV5();
    globalThis.localStorage?.removeItem(SIM_STORAGE_KEY);
    globalThis.localStorage?.removeItem(SIM_BACKUP_KEY);
    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, "{not json");
    globalThis.localStorage?.setItem("st-sim-v5", JSON.stringify(payload));

    const notices: SimPersistenceNotice[] = [];
    const recovered = makeClient();
    recovered.setPersistenceHandler((notice) => notices.push(notice));
    recovered.hydrate();
    expect(recovered.getSnapshot().me?.penName).toBe("tester_one");
    expect(notices).toEqual(["recovered-backup"]);
    expect(globalThis.localStorage?.getItem(SIM_QUARANTINE_KEY)).toBe("{not json");
    expect(globalThis.localStorage?.getItem("st-sim-v5")).toBeNull();
  });

  it("upgrades a payload held under the real v4 keys (code#3)", async () => {
    const payload = await capturedV5();
    payload.version = 4;
    globalThis.localStorage?.removeItem(SIM_STORAGE_KEY);
    globalThis.localStorage?.removeItem(SIM_BACKUP_KEY);
    globalThis.localStorage?.setItem("st-sim-v4", JSON.stringify(payload));

    const upgraded = makeClient();
    upgraded.hydrate();
    expect(upgraded.getSnapshot().me?.penName).toBe("tester_one");
    expect(readPayload().version).toBe(8);
    expect(globalThis.localStorage?.getItem("st-sim-v4")).toBeNull();
  });

  it("reconstructs my keeps into keepsBy when a v5 payload has none (code#11)", async () => {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    await first.signIn({ penName: "tester_one" });
    // Seed ids are random now (privacy F15): take the first thread's id.
    const firstThreadId = first.getSnapshot().threads[0]?.id ?? "";
    expect(firstThreadId).not.toBe("");
    await first.toggleKeep(firstThreadId);
    const payload = JSON.parse(
      globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "{}",
    ) as Payload;
    payload.version = 5;
    delete payload.state.keepsBy;
    delete payload.state.publicStatsSnapshot;
    delete payload.state.publicStatsAsOf;
    globalThis.localStorage?.removeItem(SIM_STORAGE_KEY);
    globalThis.localStorage?.removeItem(SIM_BACKUP_KEY);
    globalThis.localStorage?.setItem("st-sim-v5", JSON.stringify(payload));

    const migrated = makeClient();
    migrated.hydrate();
    const stored = JSON.parse(
      globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "{}",
    ) as { state: { keepsBy: Record<string, string[]> } };
    expect(stored.state.keepsBy).toEqual({ [firstThreadId]: ["tester_one"] });
    // late_ferry holds named stitches on the first seed thread, so my
    // reconstructed keep is the one keeper in their frozen public count
    // (fetched per profile, privacy F7).
    expect((await migrated.getPublicStats("late_ferry"))?.keptCount).toBe(1);
  });

  it("normalises hostile migrated tags and languages instead of trusting them (code#12)", async () => {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    await first.signIn({ penName: "tester_one" });
    const payload = JSON.parse(
      globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "{}",
    ) as Payload;
    const [t0, t1, t2] = payload.state.threads;
    if (t0 === undefined || t1 === undefined || t2 === undefined) {
      throw new Error("seed threads missing");
    }
    t0.tags = ["CASA", "bad!", "a", "b", "c", "d", "Casa", " noche "];
    t0.lang = "en-US";
    t1.lang = "ES";
    t2.lang = "";
    t2.tags = ["Bad!"];
    const opening = t2.stitches[0];
    if (opening !== undefined) opening.text = SPANISH_OPENING;
    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, JSON.stringify(payload));

    const migrated = makeClient();
    migrated.hydrate();
    const threads = migrated.getSnapshot().threads;
    expect(threads[0]?.tags).toEqual(["casa", "a", "b"]);
    expect(threads[0]?.lang).toBe("en");
    expect(threads[1]?.lang).toBe("es");
    expect(threads[2]?.tags).toEqual([]);
    expect(threads[2]?.lang).toBe("es");
  });
});

describe("daily line contract (daily line round, WP0)", () => {
  function shiftedLocalDate(iso: string, days: number): string {
    const date = new Date(iso);
    date.setDate(date.getDate() + days);
    return localDate(date.toISOString());
  }

  function todayLineId(client: SimClient): string {
    const line = client.getSnapshot().dailyLine;
    if (line === null || line === undefined) throw new Error("snapshot carries no daily line");
    return line.id;
  }

  it("carries today's line for the reader's shard in every snapshot", () => {
    const client = makeClient();
    client.hydrate();
    const snapshot = client.getSnapshot();
    const line = snapshot.dailyLine;
    expect(line).not.toBeNull();
    expect(line?.date).toBe(localDate(snapshot.now));
    expect(line?.lang).toBe("en");
    expect(resolveDailyLine(line?.id)).toEqual({
      id: line?.id,
      text: line?.text,
      lang: line?.lang,
    });
    // The seed threads standing as continuations carry the same id.
    const lineThreads = snapshot.threads.filter(
      (thread) => thread.dailyLineId === line?.id,
    );
    expect(lineThreads.length).toBeGreaterThanOrEqual(1);
  });

  it("accepts today's line id on opening and treats every other id as headless", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const snapshot = client.getSnapshot();
    const today = dailyLineForDate(localDate(snapshot.now), "en");
    const yesterday = dailyLineForDate(shiftedLocalDate(snapshot.now, -1), "en");
    const spanishToday = dailyLineForDate(localDate(snapshot.now), "es");
    if (today === null || yesterday === null || spanishToday === null) {
      throw new Error("daily lines missing");
    }
    const base = {
      form: "fragment" as const,
      title: null,
      signature: "anonymous" as const,
      useSeed: false,
      tags: [],
    };
    const opened = await client.openThread({
      ...base,
      text: "a quiet continuation written here",
      dailyLineId: today.id,
      clientMutationId: "dl-open-today",
    });
    expect(opened.dailyLineId).toBe(today.id);
    expect(threadById(client, opened.id).dailyLineId).toBe(today.id);
    /* Integration round: the served thread derives its head words from
       the id at serve time, and the snapshot agrees with the return. */
    expect(opened.dailyLineHead).toBe(today.text);
    expect(threadById(client, opened.id).dailyLineHead).toBe(today.text);

    for (const stale of [yesterday.id, spanishToday.id, "en-999", "bogus", ""]) {
      const thread = await client.openThread({
        ...base,
        text: "another quiet continuation here",
        dailyLineId: stale,
        clientMutationId: `dl-open-stale-${stale || "empty"}`,
      });
      expect(thread.dailyLineId, `id "${stale}" opens headless`).toBeNull();
    }
    const headless = await client.openThread({
      ...base,
      text: "a continuation with no line at all",
      clientMutationId: "dl-open-headless",
    });
    expect(headless.dailyLineId).toBeNull();
    expect(headless.dailyLineHead).toBeNull();
  });

  it("resolves every served thread's head from its line id, and never stores head words", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const snapshot = client.getSnapshot();
    for (const thread of snapshot.threads) {
      expect(thread.dailyLineHead).toBe(
        resolveDailyLine(thread.dailyLineId)?.text ?? null,
      );
    }
    // The persisted state carries ids only: no stored thread holds head
    // words, so a past day's head resolves from the table, never a copy.
    const payload = JSON.parse(
      globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "{}",
    ) as { state: { threads: Array<Record<string, unknown>> } };
    for (const stored of payload.state.threads) {
      expect("dailyLineHead" in stored).toBe(false);
    }
  });

  it("serves the wall as words-only cards, stable within the day, never mine", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    const lineId = todayLineId(client);
    const wall = await client.getDailyWall(lineId);
    expect(wall.length).toBeGreaterThanOrEqual(1);
    expect(wall.length).toBeLessThanOrEqual(6);
    const snapshot = client.getSnapshot();
    for (const card of wall) {
      // Words only (WP0 gate): no owner, hand, time, or count fields.
      expect(Object.keys(card).sort()).toEqual(["text", "threadId"]);
      const thread = snapshot.threads.find((entry) => entry.id === card.threadId);
      expect(thread?.dailyLineId).toBe(lineId);
      expect(card.text).toBe(thread?.stitches[0]?.text);
    }
    // Reopening the sheet does not reshuffle (ruling T3).
    expect(await client.getDailyWall(lineId)).toEqual(wall);
    expect(await client.getDailyWall("en-999")).toEqual([]);
    expect(await client.getDailyWall("bogus")).toEqual([]);

    await client.signIn({ penName: "tester_one" });
    const mine = await client.openThread({
      form: "fragment",
      title: null,
      text: "my own continuation of the line",
      signature: "anonymous",
      useSeed: false,
      tags: [],
      dailyLineId: lineId,
      clientMutationId: "dl-wall-mine",
    });
    const wallAfter = await client.getDailyWall(lineId);
    expect(wallAfter.some((card) => card.threadId === mine.id)).toBe(false);
    expect(JSON.stringify(wallAfter)).not.toContain("tester_one");
    expect(wallAfter.length).toBeLessThanOrEqual(6);
  });

  it("finds a line thread by its head with no byline and no snippet", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const head = client.getSnapshot().dailyLine?.text ?? "";
    const queryTokens = head
      .split(/\s+/u)
      .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ""))
      .filter((word) => word.length >= 4)
      .slice(0, 2);
    expect(queryTokens.length).toBeGreaterThanOrEqual(2);
    const mine = await client.openThread({
      form: "fragment",
      title: null,
      text: "zzzqqq plugh xyzzy frobnicate wobble",
      signature: "anonymous",
      useSeed: false,
      tags: [],
      dailyLineId: todayLineId(client),
      clientMutationId: "dl-head-match-mine",
    });
    const results = await client.search({ q: queryTokens.join(" ") });
    const row = results.threads.find((entry) => entry.card.id === mine.id);
    expect(row, "the head match surfaces the thread").toBeDefined();
    /* V2 projection (D-36/D-50): the card carries the head; a head-only
       match has no snippet and no matched stitch id — the head is a
       given of the day with no hand to name. */
    expect(row?.snippet).toBeNull();
    expect(row?.matchedStitchId).toBeUndefined();
    expect(row?.card.dailyLineId).toBe(todayLineId(client));
    expect(row?.card.dailyLineHead).toBe(head);

    // Signed out, the same head match still names nobody.
    await client.signOut();
    const signedOut = await client.search({ q: queryTokens.join(" ") });
    const signedOutRow = signedOut.threads.find((entry) => entry.card.id === mine.id);
    expect(signedOutRow?.matchedStitchId).toBeUndefined();
    expect(signedOutRow?.snippet ?? null).toBeNull();
  });

  it("drops a stitched door from the next pick, stably within the day", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const doors = dailyDoors(client.getSnapshot());
    expect(doors.length).toBeGreaterThanOrEqual(1);
    expect(doors.length).toBeLessThanOrEqual(3);
    for (const door of doors) {
      expect(door.knottedAt).toBeNull();
      const last = door.stitches[door.stitches.length - 1];
      expect(last?.isMine).toBe(false);
    }
    expect(dailyDoors(client.getSnapshot()).map((thread) => thread.id)).toEqual(
      doors.map((thread) => thread.id),
    );
    const first = doors[0];
    if (first === undefined) throw new Error("no door picked");
    await client.addStitch({
      threadId: first.id,
      text: "continuing from the doorstep quietly",
      signature: "anonymous",
      clientMutationId: "dl-door-stitch",
    });
    const after = dailyDoors(client.getSnapshot());
    expect(after.map((thread) => thread.id)).not.toContain(first.id);
  });

  it("runs ambient stitchers that continue the day's line through the day", async () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName: "tester_one" });
    const initialIds = new Set(client.getSnapshot().threads.map((thread) => thread.id));
    for (let attempt = 0; attempt < 40; attempt += 1) {
      client.newThreadArrivesNow();
    }
    const snapshot = client.getSnapshot();
    const arrived = snapshot.threads.filter((thread) => !initialIds.has(thread.id));
    expect(arrived.length).toBeGreaterThan(0);
    const lineArrivals = arrived.filter(
      (thread) =>
        thread.dailyLineId !== null &&
        thread.dailyLineId ===
          dailyLineForDate(localDate(snapshot.now), thread.lang)?.id,
    );
    expect(lineArrivals.length).toBeGreaterThanOrEqual(1);
    const wall = await client.getDailyWall(todayLineId(client));
    expect(wall.length).toBeLessThanOrEqual(6);
    for (const card of wall) {
      expect(Object.keys(card).sort()).toEqual(["text", "threadId"]);
    }
  });
});

describe("v7 migration (daily line round, WP0)", () => {
  it("keeps a stored line id only when it still resolves, under the v8 keys", async () => {
    expect(SIM_STORAGE_KEY).toBe("st-sim-v8");
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    await first.signIn({ penName: "tester_one" });
    const payload = JSON.parse(
      globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "{}",
    ) as {
      version: number;
      state: {
        now: string;
        threads: Array<Record<string, unknown> & { id: string }>;
      };
    };
    const todayId = dailyLineForDate(localDate(payload.state.now), "en")?.id;
    expect(todayId).toBeDefined();
    const [t0, t1, t2] = payload.state.threads;
    if (t0 === undefined || t1 === undefined || t2 === undefined || todayId === undefined) {
      throw new Error("seed threads missing");
    }
    payload.version = 6;
    t0.dailyLineId = "en-999";
    t1.dailyLineId = todayId;
    delete t2.dailyLineId;
    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, JSON.stringify(payload));

    const migrated = makeClient();
    migrated.hydrate();
    expect(threadById(migrated, t0.id).dailyLineId).toBeNull();
    expect(threadById(migrated, t1.id).dailyLineId).toBe(todayId);
    expect(threadById(migrated, t2.id).dailyLineId).toBeNull();
    const stored = JSON.parse(
      globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "{}",
    ) as { version: number };
    expect(stored.version).toBe(8);
    expect(globalThis.localStorage?.getItem("st-sim-v6")).toBeNull();
  });

  it("serves a past day's head resolved by id, dropping any stored copy", async () => {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    await first.signIn({ penName: "tester_one" });
    const payload = JSON.parse(
      globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "{}",
    ) as {
      state: { threads: Array<Record<string, unknown> & { id: string }> };
    };
    const [t0, t1] = payload.state.threads;
    if (t0 === undefined || t1 === undefined) {
      throw new Error("seed threads missing");
    }
    /* A stored head is never trusted: the serve path derives the words
       from the id alone, for past lines exactly as for today's. */
    t0.dailyLineId = "en-001";
    t0.dailyLineHead = "forged words that must not serve";
    t1.dailyLineId = "en-999";
    t1.dailyLineHead = "forged as well";
    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, JSON.stringify(payload));

    const migrated = makeClient();
    migrated.hydrate();
    expect(threadById(migrated, t0.id).dailyLineHead).toBe(
      resolveDailyLine("en-001")?.text,
    );
    expect(threadById(migrated, t1.id).dailyLineHead).toBeNull();
    expect(threadById(migrated, t1.id).dailyLineId).toBeNull();
  });
});

/*
 * Strands (ST0, D-52; binding rules docs/plans/strands-rules.md):
 * parent links, collision, split limits, per-strand caps and knots,
 * path-only notifications, the panel action, and the v8 migration.
 */
describe("strands (ST0)", () => {
  async function signedIn(penName: string): Promise<SimClient> {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    await client.signIn({ penName });
    return client;
  }

  async function asWriter(client: SimClient, penName: string): Promise<void> {
    await client.signOut();
    await client.signIn({ penName });
  }

  function loomThread(client: SimClient): Thread {
    const thread = client.getSnapshot().threads.find((entry) => entry.title === "What the Loom Kept");
    if (!thread) throw new Error("loom seed missing");
    return thread;
  }

  it("seeds a maximal 3-strand thread and a 2-strand thread with parent links", () => {
    const client = makeClient();
    client.hydrate();
    const loom = loomThread(client);
    expect(loom.knottedAt).toBeNull();
    expect(loom.stitches).toHaveLength(13);
    expect(loom.strands.map((strand) => strand.length)).toEqual([8, 6, 6]);
    expect(loom.strands.map((strand) => strand.knotted)).toEqual([true, false, false]);
    expect(loom.stitches.some((stitch) => stitch.signature === "anonymous")).toBe(true);
    expect(loom.stitches[0]?.parentStitchId).toBeNull();
    const seen = new Set<string>();
    loom.stitches.forEach((stitch, index) => {
      if (index === 0) {
        seen.add(stitch.id);
        return;
      }
      expect(stitch.parentStitchId).not.toBeNull();
      expect(seen.has(stitch.parentStitchId ?? "")).toBe(true);
      const parent = loom.stitches.find((entry) => entry.id === stitch.parentStitchId);
      expect(parent?.hand).not.toBe(stitch.hand);
      seen.add(stitch.id);
    });
    const letterBox = client
      .getSnapshot()
      .threads.find((entry) => entry.title === "The Letter Box on Mill Lane");
    expect(letterBox?.strands.map((strand) => strand.length)).toEqual([4, 4]);
    expect(letterBox?.knottedAt).toBeNull();
  });

  it("records the continued stitch as parent on open, add, and the omitted-after fallback", async () => {
    const client = await signedIn("strand opener");
    const thread = await client.openThread({
      clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    expect(thread.stitches[0]?.parentStitchId).toBeNull();
    expect(thread.strands).toEqual([
      { endStitchId: thread.stitches[0]?.id, length: 1, knotted: false },
    ]);
    const openingId = thread.stitches[0]?.id ?? "";
    await asWriter(client, "strand alpha");
    const second = await client.addStitch({
      threadId: thread.id,
      text: words(5),
      signature: "named",
      clientMutationId: nextMutationId(),
      afterStitchId: openingId,
    });
    expect(second.parentStitchId).toBe(openingId);
    await asWriter(client, "strand bravo");
    const third = await client.addStitch({
      threadId: thread.id,
      text: words(6),
      signature: "named",
      clientMutationId: nextMutationId(),
    });
    expect(third.parentStitchId).toBe(second.id);
    expect(threadById(client, thread.id).strands).toEqual([
      { endStitchId: third.id, length: 3, knotted: false },
    ]);
  });

  it("answers a superseded continuation with thread-moved and no debit, then accepts the resolved retry", async () => {
    const client = await signedIn("strand opener");
    const thread = await client.openThread({
      clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    const openingId = thread.stitches[0]?.id ?? "";
    await asWriter(client, "strand alpha");
    const theirs = await client.addStitch({
      threadId: thread.id,
      text: words(5),
      signature: "named",
      clientMutationId: nextMutationId(),
      afterStitchId: openingId,
    });
    await asWriter(client, "strand opener");
    const wordsBefore = client.getSnapshot().me?.wordsUsedToday;
    const mutationId = nextMutationId();
    const error: unknown = await client
      .addStitch({
        threadId: thread.id,
        text: words(7),
        signature: "named",
        clientMutationId: mutationId,
        afterStitchId: openingId,
      })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StitchedError);
    expect(error).toMatchObject({ code: "thread-moved" });
    expect((error as StitchedError).newStitches?.map((stitch) => stitch.id)).toEqual([theirs.id]);
    expect((error as StitchedError).newStitches?.[0]?.text).toBe(theirs.text);
    // Nothing published, nothing spent.
    expect(threadById(client, thread.id).stitches).toHaveLength(2);
    expect(client.getSnapshot().me?.wordsUsedToday).toBe(wordsBefore);
    // "add mine after theirs." — same mutation key, retargeted.
    const mine = await client.addStitch({
      threadId: thread.id,
      text: words(7),
      signature: "named",
      clientMutationId: mutationId,
      afterStitchId: theirs.id,
    });
    expect(mine.parentStitchId).toBe(theirs.id);
    expect(threadById(client, thread.id).stitches).toHaveLength(3);
  });

  it("starts strands deliberately and refuses the strand and continuation limits", async () => {
    const client = await signedIn("strand opener");
    const thread = await client.openThread({
      clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    const opening = thread.stitches[0]?.id ?? "";
    const stitchAs = async (penName: string, afterStitchId: string, startStrand = false) => {
      await asWriter(client, penName);
      return client.addStitch({
        threadId: thread.id,
        text: words(5),
        signature: "named",
        clientMutationId: nextMutationId(),
        afterStitchId,
        startStrand,
      });
    };
    const a = await stitchAs("strand alpha", opening);
    const b = await stitchAs("strand bravo", a.id);
    const x = await stitchAs("strand charlie", a.id, true);
    expect(x.parentStitchId).toBe(a.id);
    expect(threadById(client, thread.id).strands).toHaveLength(2);
    await expect(stitchAs("strand delta", a.id, true)).rejects.toMatchObject({
      code: "continuation-limit",
    });
    const b2 = await stitchAs("strand delta", b.id);
    const z = await stitchAs("strand echo", b.id, true);
    expect(z.parentStitchId).toBe(b.id);
    expect(threadById(client, thread.id).strands).toHaveLength(3);
    await expect(stitchAs("strand foxtrot", opening, true)).rejects.toMatchObject({
      code: "strand-limit",
    });
    expect(threadById(client, thread.id).strands).toHaveLength(3);
    expect(threadById(client, thread.id).stitches).toHaveLength(6);
    void b2;
  });

  it("knots a strand at its cap alone, and the thread when the opener knots the last open strand", async () => {
    const client = await signedIn("strand opener");
    const thread = await client.openThread({
      clientMutationId: nextMutationId(),
      form: "fragment",
      title: null,
      text: words(4),
      signature: "named",
      useSeed: false,
      tags: [],
    });
    const opening = thread.stitches[0]?.id ?? "";
    const stitchAs = async (penName: string, afterStitchId: string, startStrand = false) => {
      await asWriter(client, penName);
      return client.addStitch({
        threadId: thread.id,
        text: words(5),
        signature: "named",
        clientMutationId: nextMutationId(),
        afterStitchId,
        startStrand,
      });
    };
    const a = await stitchAs("strand alpha", opening);
    const b = await stitchAs("strand opener", a.id);
    const c = await stitchAs("strand bravo", b.id);
    const d = await stitchAs("strand alpha", c.id);
    const x = await stitchAs("strand charlie", c.id, true);
    const e = await stitchAs("strand bravo", d.id);
    const f = await stitchAs("strand charlie", e.id);
    const g = await stitchAs("strand delta", f.id);
    const capped = threadById(client, thread.id);
    expect(capped.knottedAt).toBeNull();
    expect(capped.strands).toEqual([
      { endStitchId: g.id, length: 8, knotted: true },
      { endStitchId: x.id, length: 5, knotted: false },
    ]);
    await expect(stitchAs("strand delta", g.id)).rejects.toMatchObject({ code: "knotted" });
    await asWriter(client, "strand opener");
    await client.knot(thread.id, x.id);
    const whole = threadById(client, thread.id);
    expect(whole.knottedAt).not.toBeNull();
    expect(whole.strands.every((strand) => strand.knotted)).toBe(true);
  });

  it("stitches someone in while i write, and notifies only writers on that path", async () => {
    const client = await signedIn("strand watcher");
    const loom = loomThread(client);
    const sideEnd = loom.strands[1]?.endStitchId ?? "";
    const newestEnd = loom.strands[2]?.endStitchId ?? "";
    expect(client.stitchWhileIWriteNow()).toBe(true);
    const afterPanel = loomThread(client);
    const panelStitch = afterPanel.stitches[afterPanel.stitches.length - 1];
    expect(panelStitch?.parentStitchId).toBe(newestEnd);
    // Joost's loom hand signs anonymously there (seeded so), and the
    // signature lock keeps the panel stitch anonymous too.
    const joostSeed = loom.stitches.find((stitch) => stitch.text.startsWith("I unmade it instead"));
    expect(panelStitch?.hand).toBe(joostSeed?.hand);
    expect(panelStitch?.signature).toBe("anonymous");
    expect(panelStitch?.penName).toBeNull();
    // I have written nowhere on the loom yet: no bell row.
    expect(
      client.getSnapshot().notifications.some((entry) => entry.stitchId === panelStitch?.id),
    ).toBe(false);
    // My stitch lands on the sister strand and becomes the newest end,
    // so the next panel stitch continues my path — and notifies me.
    const mine = await client.addStitch({
      threadId: loom.id,
      text: words(6),
      signature: "named",
      clientMutationId: nextMutationId(),
      afterStitchId: sideEnd,
    });
    expect(mine.parentStitchId).toBe(sideEnd);
    expect(client.stitchWhileIWriteNow()).toBe(true);
    const afterSecond = loomThread(client);
    const panelStitch2 = afterSecond.stitches[afterSecond.stitches.length - 1];
    expect(panelStitch2?.parentStitchId).toBe(mine.id);
    expect(panelStitch2?.penName).toBe("marrow");
    expect(
      client.getSnapshot().notifications.some((entry) => entry.stitchId === panelStitch2?.id),
    ).toBe(true);
    // A stitch on the other strand never notifies me (rules §7): in the
    // sim the bell belongs to whoever is signed in when it lands, and
    // my strand is never theirs — after signing back in there is no row.
    await asWriter(client, "strand alpha");
    const otherStrand = await client.addStitch({
      threadId: loom.id,
      text: words(6),
      signature: "named",
      clientMutationId: nextMutationId(),
      afterStitchId: panelStitch?.id ?? "",
    });
    await asWriter(client, "strand watcher");
    expect(
      client.getSnapshot().notifications.some((entry) => entry.stitchId === otherStrand.id),
    ).toBe(false);
  });

  it("migrates a v7 payload under the v7 keys: parents backfilled, strands derived, keys cleared", async () => {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    await first.signIn({ penName: "tester_one" });
    const payload = JSON.parse(
      globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "{}",
    ) as {
      version: number;
      state: {
        threads: Array<{
          id: string;
          stitches: Array<Record<string, unknown> & { id: string; parentStitchId?: unknown }>;
          strands?: unknown;
          knottedStrandEndIds?: unknown;
        }>;
      };
    };
    const target = payload.state.threads[0];
    if (target === undefined || target.stitches.length < 3) throw new Error("seed threads missing");
    for (const stitch of target.stitches) delete stitch.parentStitchId;
    // A recorded parent naming an earlier stitch survives migration.
    const third = target.stitches[2];
    if (third) third.parentStitchId = target.stitches[0]?.id;
    target.strands = [{ endStitchId: "forged", length: 99, knotted: true }];
    target.knottedStrandEndIds = [target.stitches[0]?.id, "bogus-id"];
    payload.version = 7;
    globalThis.localStorage?.setItem("st-sim-v7", JSON.stringify(payload));
    globalThis.localStorage?.removeItem(SIM_STORAGE_KEY);
    globalThis.localStorage?.removeItem(SIM_BACKUP_KEY);

    const migrated = makeClient();
    migrated.hydrate();
    const thread = threadById(migrated, target.id);
    expect(thread.stitches[0]?.parentStitchId).toBeNull();
    expect(thread.stitches[1]?.parentStitchId).toBe(thread.stitches[0]?.id);
    expect(thread.stitches[2]?.parentStitchId).toBe(thread.stitches[0]?.id);
    expect(thread.stitches[3]?.parentStitchId).toBe(thread.stitches[2]?.id);
    // The surviving recorded parent forks the opening: two strands,
    // the short one ending at the second stitch.
    expect(thread.strands).toHaveLength(2);
    expect(thread.strands[0]?.length).toBe(2);
    expect(thread.strands[1]?.length).toBe(thread.stitches.length - 1);
    expect(thread.strands.every((strand) => strand.knotted === (thread.knottedAt !== null))).toBe(
      true,
    );
    expect(globalThis.localStorage?.getItem("st-sim-v7")).toBeNull();
    const stored = JSON.parse(
      globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "{}",
    ) as { version: number };
    expect(stored.version).toBe(8);
  });
});

/**
 * Seed-merge (seedmerge): a returning browser holds a stored world from
 * before a seed existed. Migration upgrades the threads it has but must
 * also merge in the missing seeds — once, without touching the
 * visitor's own threads or edits, and without resurrecting a hidden seed.
 */
describe("seed merge on hydrate", () => {
  type StoredThread = Record<string, unknown> & {
    id: string;
    title: string | null;
    seedKey?: string;
    hiddenAt?: string;
    stitches: Array<Record<string, unknown> & { id: string; text: string }>;
  };
  type StoredPayload = {
    version: number;
    state: Record<string, unknown> & { threads: StoredThread[] };
  };

  const readStored = (): StoredPayload =>
    JSON.parse(globalThis.localStorage?.getItem(SIM_STORAGE_KEY) ?? "{}") as StoredPayload;

  const pick = (thread: Thread) => ({
    id: thread.id,
    title: thread.title,
    knottedAt: thread.knottedAt,
    stitches: thread.stitches.map((stitch) => ({
      id: stitch.id,
      text: stitch.text,
      parentStitchId: stitch.parentStitchId,
    })),
  });

  it("gains both strands seeds from a legacy v7 payload, leaving existing threads untouched", async () => {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    await first.signIn({ penName: "tester_one" });
    const rentId =
      first.getSnapshot().threads.find((thread) => thread.title === "Rent Due on the Ninth")?.id ??
      "";
    await first.addStitch({
      threadId: rentId,
      text: words(5),
      signature: "named",
      clientMutationId: nextMutationId(),
    });
    const own = await first.openThread({
      clientMutationId: nextMutationId(),
      form: "fragment",
      title: "A Visitor Thread",
      text: "a visitor opening under the pier",
      signature: "named",
      useSeed: false,
      tags: ["pier"],
    });
    const beforeRent = pick(threadById(first, rentId));
    const beforeOwn = pick(threadById(first, own.id));
    const totalBefore = first.getSnapshot().threads.length;

    // As a pre-strands, pre-seedKey browser held it: v7 keys, no keys on
    // the threads it does hold, and neither strands seed at all.
    const payload = readStored();
    payload.version = 7;
    payload.state.threads = payload.state.threads.filter(
      (thread) =>
        thread.title !== "What the Loom Kept" &&
        thread.title !== "The Letter Box on Mill Lane",
    );
    for (const thread of payload.state.threads) delete thread.seedKey;
    globalThis.localStorage?.setItem("st-sim-v7", JSON.stringify(payload));
    globalThis.localStorage?.removeItem(SIM_STORAGE_KEY);
    globalThis.localStorage?.removeItem(SIM_BACKUP_KEY);

    const migrated = makeClient();
    migrated.hydrate();
    const snapshot = migrated.getSnapshot();
    expect(snapshot.threads).toHaveLength(totalBefore);

    const loom = snapshot.threads.filter((thread) => thread.title === "What the Loom Kept");
    expect(loom).toHaveLength(1);
    expect(loom[0]?.stitches).toHaveLength(13);
    expect(loom[0]?.strands.map((strand) => strand.length)).toEqual([8, 6, 6]);
    const letterBox = snapshot.threads.filter(
      (thread) => thread.title === "The Letter Box on Mill Lane",
    );
    expect(letterBox).toHaveLength(1);
    expect(letterBox[0]?.stitches).toHaveLength(5);
    expect(letterBox[0]?.strands.map((strand) => strand.length)).toEqual([4, 4]);

    // The visitor's stitch and their own thread survive byte-for-byte
    // (in snapshot terms); nothing they held was rewritten or dropped.
    expect(pick(threadById(migrated, rentId))).toEqual(beforeRent);
    expect(pick(threadById(migrated, own.id))).toEqual(beforeOwn);

    // Merged seeds are timestamped relative to now, as a fresh world
    // builds them: nothing in the future, the opening a full runway back.
    const nowMs = Date.parse(snapshot.now);
    for (const thread of [loom[0], letterBox[0]]) {
      if (thread === undefined) throw new Error("merged seed missing");
      for (const stitch of thread.stitches) {
        expect(Date.parse(stitch.createdAt)).toBeLessThanOrEqual(nowMs);
      }
    }
    if (loom[0] === undefined) throw new Error("loom seed missing");
    const loomOpening = Date.parse(loom[0].stitches[0]?.createdAt ?? "");
    expect(Math.abs(loomOpening - (nowMs - 240 * 3_600_000))).toBeLessThan(120_000);

    // Persisted back as v8, merged seeds carrying their stable keys, and
    // the legacy v7 keys cleared.
    const stored = readStored();
    expect(stored.version).toBe(8);
    const storedLoom = stored.state.threads.filter(
      (thread) => thread.title === "What the Loom Kept",
    );
    expect(storedLoom).toHaveLength(1);
    expect(storedLoom[0]?.seedKey).toBe("what-the-loom-kept");
    expect(globalThis.localStorage?.getItem("st-sim-v7")).toBeNull();

    // A second hydrate of the merged world adds nothing.
    const again = makeClient();
    again.hydrate();
    expect(again.getSnapshot().threads).toHaveLength(totalBefore);
    expect(
      again.getSnapshot().threads.filter((thread) => thread.title === "What the Loom Kept"),
    ).toHaveLength(1);
  });

  it("gains a missing seed from an existing v8 payload, keeping the rest", () => {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    const loomId =
      first.getSnapshot().threads.find((thread) => thread.title === "What the Loom Kept")?.id ??
      "";
    const payload = readStored();
    payload.state.threads = payload.state.threads.filter(
      (thread) => thread.title !== "The Letter Box on Mill Lane",
    );
    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, JSON.stringify(payload));

    const merged = makeClient();
    merged.hydrate();
    const snapshot = merged.getSnapshot();
    expect(snapshot.threads).toHaveLength(SEED_THREADS.length);
    expect(
      snapshot.threads.filter((thread) => thread.title === "The Letter Box on Mill Lane"),
    ).toHaveLength(1);
    // The seed that was already there kept its identity and content.
    expect(threadById(merged, loomId).title).toBe("What the Loom Kept");
    expect(
      snapshot.threads.filter((thread) => thread.title === "What the Loom Kept"),
    ).toHaveLength(1);
  });

  it("never resurrects a seed the stored state hides", () => {
    const first = makeClient();
    first.hydrate();
    first.setAutoActivity(false);
    const payload = readStored();
    const loom = payload.state.threads.find(
      (thread) => thread.title === "What the Loom Kept",
    );
    if (loom === undefined) throw new Error("loom seed missing from payload");
    loom.hiddenAt = "2026-06-10T12:00:00.000Z";
    globalThis.localStorage?.setItem(SIM_STORAGE_KEY, JSON.stringify(payload));

    const loaded = makeClient();
    loaded.hydrate();
    const snapshot = loaded.getSnapshot();
    expect(
      snapshot.threads.filter((thread) => thread.title === "What the Loom Kept"),
    ).toHaveLength(0);
    expect(snapshot.threads).toHaveLength(SEED_THREADS.length - 1);
    // The hidden copy is still the only one stored, still hidden.
    const stored = readStored();
    const storedLoom = stored.state.threads.filter(
      (thread) => thread.title === "What the Loom Kept",
    );
    expect(storedLoom).toHaveLength(1);
    expect(storedLoom[0]?.hiddenAt).toBeTruthy();
  });

  it("leaves a fresh world at the seed count and puts both strands near the top of the Open feed", () => {
    const client = makeClient();
    client.hydrate();
    client.setAutoActivity(false);
    const snapshot = client.getSnapshot();
    expect(snapshot.threads).toHaveLength(SEED_THREADS.length);

    // Both strand seeds rest 3+ whole days past their last stitch, so
    // ageing promotion heads the nearly-knotted queue with exactly them:
    // the first two nearly-knotted slots of the rotation (cards 3 and 6).
    const feed = openFeed(snapshot);
    const loomAt = feed.findIndex((thread) => thread.title === "What the Loom Kept");
    const letterAt = feed.findIndex(
      (thread) => thread.title === "The Letter Box on Mill Lane",
    );
    expect(loomAt).toBeGreaterThanOrEqual(0);
    expect(loomAt).toBeLessThan(6);
    expect(letterAt).toBeGreaterThanOrEqual(0);
    expect(letterAt).toBeLessThan(10);
    for (const title of ["What the Loom Kept", "The Letter Box on Mill Lane"]) {
      const thread = snapshot.threads.find((entry) => entry.title === title);
      expect(thread, `${title} present`).toBeDefined();
      if (thread !== undefined) {
        expect(isAgeingPromoted(thread, snapshot.now), `${title} promoted`).toBe(true);
      }
    }
    const ferry = snapshot.threads.find((thread) => thread.title === "Kept in the Ferry Shed");
    if (ferry !== undefined) {
      expect(isAgeingPromoted(ferry, snapshot.now)).toBe(false);
    }

    // Rehydrating the persisted fresh world merges nothing in.
    const again = makeClient();
    again.hydrate();
    expect(again.getSnapshot().threads).toHaveLength(SEED_THREADS.length);
  });
});

// --- lifecycle email preferences stub (plan 21 WP-A; WP-S replaces) ---

describe("sim lifecycle preferences stub", () => {
  it("reads all-off defaults signed out and refuses writes", async () => {
    const client = makeClient();
    expect(await client.getEmailPreferences()).toEqual(DEFAULT_EMAIL_PREFERENCES);
    expect(client.getSnapshot().emailPreferences ?? null).toBeNull();
    await expect(client.setEmailPreferences({ ...DEFAULT_EMAIL_PREFERENCES, digest: true })).rejects.toMatchObject({
      code: "not-allowed",
    });
  });

  // G1 amended 2026-12-12: the claim-screen boxes ride the sim
  // sign-in; a first claim records the mapped cadence.
  it("records the default weekly box at first sign-in", async () => {
    const client = makeClient();
    await client.signIn({
      penName: "weekly writer",
      letters: { weekly: true, daily: false },
    });
    expect(await client.getEmailPreferences()).toEqual({
      ...DEFAULT_EMAIL_PREFERENCES,
      lineCadence: "weekly",
    });
    expect(client.getSnapshot().emailPreferences).toMatchObject({
      lineCadence: "weekly",
      lineWindow: null,
    });
  });

  it("records nothing when both boxes are unticked at sign-in", async () => {
    const client = makeClient();
    await client.signIn({
      penName: "quiet writer",
      letters: { weekly: false, daily: false },
    });
    expect(await client.getEmailPreferences()).toEqual(DEFAULT_EMAIL_PREFERENCES);
  });

  it("records daily when the daily box is ticked at claim", async () => {
    const client = makeClient();
    await client.claimPenName({
      penName: "daily writer",
      timezone: "Europe/London",
      readLanguages: [],
      acceptTerms: true,
      ageAttestation: true,
      turnstileToken: "",
      letters: { weekly: true, daily: true },
    });
    expect(await client.getEmailPreferences()).toMatchObject({
      lineCadence: "daily",
    });
  });

  it("round-trips preferences signed in and mirrors them in the snapshot", async () => {
    const client = makeClient();
    await client.signIn({ penName: "letter writer" });
    const next = {
      ...DEFAULT_EMAIL_PREFERENCES,
      lineCadence: "weekly" as const,
      lineWindow: "morning" as const,
      digest: true,
    };
    await client.setEmailPreferences(next);
    expect(await client.getEmailPreferences()).toEqual(next);
    expect(client.getSnapshot().emailPreferences).toEqual(next);
  });
});
