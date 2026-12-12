import { createHash, randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { countForText, penNameSkeleton } from "@/domain/rules";
import type { Thread } from "@/domain/types";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import goldenJson from "@/test/golden-feeds.json";
import {
  getFollowingPage,
  getKnottedPage,
  getOpenFeedPage,
} from "./feed";
import { getMeData } from "./me";
import { getInviteCandidates, getSeed, getWriterProfilePage } from "./profile";
import { assembleFeedCards, signedOutViewer, type Viewer } from "./serialize";
import {
  getPublicThreadBody,
  loadPublicThreadBodyUncached,
  type PublicThreadBody,
} from "./thread-body";
import { getThreadOverlay } from "./overlay";
import { invalidateThreads } from "./invalidate";

// Plan 06 integration suite (local Postgres via the plan 01 harness):
// golden parity vs the sim rotation, the visibility predicate on
// every loader, profile identity, invite candidates, seed, /me
// spool + stats (recent-auth), payload scans, cache/overlay split,
// read-your-own-writes, and pool contamination. Seeds are written as
// the owner; loaders under test run as app_runtime (harness
// DATABASE_URL), so definer grants and the GUC rule are exercised.
const describeDb = process.env.DATABASE_URL?.trim() ? describe : describe.skip;

function runtimeUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is required");
  return url;
}
function ownerUrl(): string {
  return (
    process.env.DATABASE_MIGRATION_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    ""
  );
}

let runtimeClient: StitchedDbClient | null = null;
let ownerClient: StitchedDbClient | null = null;
function runtime(): StitchedDbClient {
  runtimeClient ??= createDbClient(runtimeUrl());
  return runtimeClient;
}
function owner(): StitchedDbClient {
  ownerClient ??= createDbClient(ownerUrl());
  return ownerClient;
}
function deps(now?: Date) {
  return { sql: runtime().sql, ...(now ? { now } : {}) };
}

afterAll(async () => {
  await runtimeClient?.sql.end({ timeout: 2 }).catch(() => undefined);
  await ownerClient?.sql.end({ timeout: 2 }).catch(() => undefined);
});

function minute(d: Date): Date {
  return new Date(Math.floor(d.getTime() / 60_000) * 60_000);
}
function fixedNow(iso: string): Date {
  return new Date(iso);
}
/** A "now" safely after every June fixture stitch (bucket closed). */
const LATER = fixedNow("2026-06-20T12:00:00.000Z");

type SeededWriter = {
  userId: string;
  penName: string | null;
  sessionHash: string;
  viewer: Viewer;
};

async function seedWriter(
  opts: {
    penName?: string | null;
    claimed?: boolean;
    status?: string;
    timezone?: string;
    readLanguages?: string[];
    lastSignature?: string | null;
    sessionAgeMinutes?: number;
    deletedPenName?: string;
  } = {},
): Promise<SeededWriter> {
  const sql = owner().sql;
  const userId = `u-${randomUUID()}`;
  const rawToken = randomUUID();
  const sessionHash = createHash("sha256").update(rawToken).digest("hex");
  const age = opts.sessionAgeMinutes ?? 0;
  await sql`
    insert into "user" (id, name, email)
    values (${userId}, ${"Writer"}, ${`w-${randomUUID()}@example.test`})`;
  await sql`
    insert into "session" (id, user_id, token, expires_at, created_at)
    values (${`s-${randomUUID()}`}, ${userId}, ${sessionHash},
      now() + interval '30 days',
      date_trunc('minute', now() - (${age}::int * interval '1 minute')))`;
  const claimed = opts.claimed ?? true;
  const penName = opts.penName ?? (claimed ? `pen ${randomUUID().slice(0, 8)}` : null);
  if (claimed && penName !== null) {
    await sql`
      insert into writer_profiles
        (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
         timezone, status, role, terms_version, age_attested_at)
      values (${userId}, ${penName}, ${penNameSkeleton(penName)},
        ${opts.readLanguages ?? ["en"]}, ${opts.lastSignature ?? null},
        ${opts.timezone ?? "UTC"}, ${opts.status ?? "active"}, 'writer', 'v1',
        date_trunc('minute', now()))`;
  } else if (opts.status === "deleted") {
    const oldPen = opts.deletedPenName ?? `gone ${randomUUID().slice(0, 8)}`;
    await sql`
      insert into writer_profiles
        (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
         timezone, status, role, terms_version, age_attested_at)
      values (${userId}, null, ${penNameSkeleton(oldPen)}, '{}', null,
        null, 'deleted', 'writer', null, null)`;
  }
  return {
    userId,
    penName: claimed ? penName : null,
    sessionHash,
    viewer: {
      kind: "signed-in",
      userId,
      sessionTokenHash: sessionHash,
      penName: claimed ? penName : null,
      claimed,
      readLanguages: opts.readLanguages ?? ["en"],
    },
  };
}

function signedInViewer(w: SeededWriter): Viewer {
  return w.viewer;
}

async function seedHandMark(
  userId: string,
  opts: { deleted?: boolean } = {},
): Promise<string> {
  const sql = owner().sql;
  const id = randomUUID();
  await sql`
    insert into hand_marks (id, user_id, version, width, height, strokes, deleted_at)
    values (${id}, ${userId},
      (select coalesce(max(version), 0) + 1 from hand_marks where user_id = ${userId}),
      10, 10,
      ${JSON.stringify([[0, 0, 10, 0, 10, 10, 0, 10]])}::jsonb,
      ${opts.deleted ? minute(new Date()).toISOString() : null})`;
  return id;
}

type StitchSeed = {
  handKey: string;
  signature: "named" | "anonymous";
  penName?: string | null;
  text: string;
  createdAt: string;
  handMarkId?: string | null;
  hiddenAt?: string | null;
};

async function seedThread(opts: {
  threadId?: string;
  stitchIds?: string[];
  form?: string;
  title?: string | null;
  lang?: string;
  seedWord?: string | null;
  createdAt?: string;
  knottedAt?: string | null;
  hiddenAt?: string | null;
  tags?: string[];
  stitches: StitchSeed[];
  hands?: Map<string, string>;
}): Promise<{ threadId: string; stitchIds: string[]; hands: Map<string, string> }> {
  const sql = owner().sql;
  const threadId = opts.threadId ?? randomUUID();
  const hands = opts.hands ?? new Map<string, string>();
  const handFor = (key: string) => {
    const existing = hands.get(key);
    if (existing !== undefined) return existing;
    const id = randomUUID();
    hands.set(key, id);
    return id;
  };
  for (const stitch of opts.stitches) {
    handFor(stitch.handKey);
  }
  await sql`
    insert into threads (id, form, title, lang, seed_word, opener_hand_id)
    values (${threadId}, ${opts.form ?? "fragment"}, ${opts.title ?? null},
      ${opts.lang ?? "en"}, ${opts.seedWord ?? null},
      ${handFor(opts.stitches[0]?.handKey ?? "opener")})`;
  const tags = opts.tags ?? [];
  for (const [index, tag] of tags.entries()) {
    await sql`insert into tags (name) values (${tag}) on conflict do nothing`;
    await sql`
      insert into thread_tags (thread_id, tag_id, position)
      values (${threadId}, ${tag}, ${index})`;
  }
  const stitchIds: string[] = [];
  let wordTotal = 0;
  let charTotal = 0;
  let lastAt = opts.createdAt ?? opts.stitches[0]?.createdAt ?? "2026-06-09T09:00:00.000Z";
  for (const [index, stitch] of opts.stitches.entries()) {
    const counted = countForText(stitch.text);
    if (counted.unit === "word") {
      wordTotal += counted.units;
    } else {
      charTotal += counted.units;
    }
    if (new Date(stitch.createdAt).getTime() > new Date(lastAt).getTime()) {
      lastAt = stitch.createdAt;
    }
    const stitchId = opts.stitchIds?.[index] ?? randomUUID();
    stitchIds.push(stitchId);
    await sql`
      insert into stitches
        (id, thread_id, hand_id, parent_stitch_id, seq, signature,
         display_pen_name, hand_mark_id, text, word_count, grapheme_count,
         count_unit, created_at, hidden_at)
      values (${stitchId}, ${threadId}, ${handFor(stitch.handKey)},
        ${index === 0 ? null : stitchIds[index - 1]}, ${index + 1},
        ${stitch.signature},
        ${stitch.signature === "named" ? (stitch.penName ?? null) : null},
        ${stitch.signature === "named" ? (stitch.handMarkId ?? null) : null},
        ${stitch.text},
        ${counted.unit === "word" ? counted.units : 0},
        ${counted.graphemes}, ${counted.unit},
        ${stitch.createdAt}, ${stitch.hiddenAt ?? null})`;
  }
  await sql`
    update threads set stitch_count = ${opts.stitches.length},
      word_count = ${wordTotal}, char_count = ${charTotal},
      last_stitch_at = ${lastAt},
      knotted_at = ${opts.knottedAt ?? null},
      hidden_at = ${opts.hiddenAt ?? null},
      created_at = ${opts.createdAt ?? opts.stitches[0]?.createdAt ?? lastAt}
    where id = ${threadId}`;
  return { threadId, stitchIds, hands };
}

async function seedHandLink(
  threadId: string,
  handId: string,
  writerId: string,
  firstSeq = 1,
): Promise<void> {
  await owner().sql`
    insert into restricted.hand_links (thread_id, hand_id, writer_id, first_seq, color_idx)
    values (${threadId}, ${handId}, ${writerId}, ${firstSeq}, 0)`;
}

async function seedAuthorLink(stitchId: string, writerId: string): Promise<void> {
  await owner().sql`
    insert into restricted.author_links (stitch_id, writer_id)
    values (${stitchId}, ${writerId})`;
}

async function seedBlock(blockerId: string, threadId: string, handId: string): Promise<void> {
  await owner().sql`
    insert into thread_blocks (blocker_id, thread_id, hand_id)
    values (${blockerId}, ${threadId}, ${handId})`;
}

async function seedKeep(userId: string, threadId: string): Promise<void> {
  await owner().sql`
    insert into keeps (user_id, thread_id) values (${userId}, ${threadId})
    on conflict do nothing`;
}

async function seedFollow(followerId: string, followingId: string): Promise<void> {
  await owner().sql`
    insert into follows (follower_id, following_id)
    values (${followerId}, ${followingId}) on conflict do nothing`;
}

function collectKeys(value: unknown, path = "", out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, path, out);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, entry] of Object.entries(value)) {
      out.add(key);
      // keptCount is lawful only inside publicStats (D-34 per-profile fetch).
      if (!(key === "keptCount" && path.endsWith("publicStats"))) {
        collectKeys(entry, `${path}.${key}`, out);
      }
    }
  }
  return out;
}

type GoldenFile = {
  now: string;
  viewerKey: string;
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
  };
};
const golden = goldenJson as unknown as GoldenFile;

describeDb("plan 06 read paths (integration)", () => {
  it("golden parity: page-1 open order and card slice match the sim vectors", async () => {
    const me = await seedWriter({
      penName: `golden me ${randomUUID().slice(0, 6)}`,
      readLanguages: [],
    });
    const threadUuid = new Map<string, string>();
    const stitchUuid = new Map<string, string>();
    let seq = 0;
    const uuidFor = (key: string, map: Map<string, string>) => {
      const existing = map.get(key);
      if (existing !== undefined) return existing;
      seq += 1;
      const id = `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
      map.set(key, id);
      return id;
    };
    for (const thread of golden.threads) {
      threadUuid.set(thread.id, uuidFor(`t:${thread.id}`, threadUuid));
      for (const stitch of thread.stitches) {
        stitchUuid.set(stitch.id, uuidFor(`s:${stitch.id}`, stitchUuid));
      }
    }
    for (const thread of golden.threads) {
      // g-full repeats two hands past the server insert guard's
      // two-per-hand cap; distinct hands keep the count parity that
      // matters here (full threads leave the open feed by count).
      const useDistinctHands = thread.id === "g-full";
      await seedThread({
        threadId: threadUuid.get(thread.id),
        stitchIds: thread.stitches.map((stitch) => stitchUuid.get(stitch.id) as string),
        lang: thread.lang,
        createdAt: thread.createdAt,
        knottedAt: thread.knottedAt,
        stitches: thread.stitches.map((stitch, index) => ({
          handKey: useDistinctHands ? `${stitch.hand}-${index}` : stitch.hand,
          signature: stitch.signature,
          penName: stitch.penName,
          text: stitch.text,
          createdAt: stitch.createdAt,
        })),
      });
    }
    const now = fixedNow(golden.now);
    const page = await getOpenFeedPage(signedInViewer(me), undefined, {
      ...deps(now),
      viewerKey: golden.viewerKey,
    });
    const goldenIds = new Set(threadUuid.values());
    expect(page.cards.map((card) => card.id).filter((id) => goldenIds.has(id))).toEqual(
      golden.openFeedOrder.map((id) => threadUuid.get(id)),
    );
    const sliceUuid = stitchUuid;
    const nearId = threadUuid.get(golden.cardSlice.threadId) as string;
    const cards = await assembleFeedCards([nearId], signedInViewer(me), deps(now));
    expect(cards).toHaveLength(1);
    expect(cards[0]?.visibleStitches.map((s) => s.id)).toEqual(
      golden.cardSlice.visibleStitchIds.map((id) => sliceUuid.get(id)),
    );
    expect(cards[0]?.visibleStitches.map((s) => s.colorSeq)).toEqual(
      golden.cardSlice.colorSeqs,
    );
    expect({
      handCount: cards[0]?.handCount,
      stitchCount: cards[0]?.stitchCount,
      wordCount: cards[0]?.wordCount,
      charCount: cards[0]?.charCount,
      bucket: cards[0]?.bucket,
      openingSnippet: cards[0]?.openingSnippet,
      lastSnippet: cards[0]?.lastSnippet,
    }).toEqual({
      handCount: golden.cardSlice.handCount,
      stitchCount: golden.cardSlice.stitchCount,
      wordCount: golden.cardSlice.wordCount,
      charCount: golden.cardSlice.charCount,
      bucket: golden.cardSlice.bucket,
      openingSnippet: golden.cardSlice.openingSnippet,
      lastSnippet: golden.cardSlice.lastSnippet,
    });
  });

  it("knotted walk: 25 threads, no duplicates, knotted_at descending", async () => {
    const viewer = await seedWriter({});
    const mine: { id: string; knottedAt: string }[] = [];
    for (let i = 0; i < 25; i += 1) {
      const knottedAt = new Date(
        Date.UTC(2026, 5, 10, 0, 0, 0) + i * 3_600_000,
      ).toISOString();
      const { threadId } = await seedThread({
        knottedAt,
        stitches: [
          { handKey: "a", signature: "named", penName: "knotted pen", text: "an opening line here", createdAt: "2026-06-01T09:00:00.000Z" },
          { handKey: "b", signature: "anonymous", text: "a reply follows now", createdAt: "2026-06-01T10:00:00.000Z" },
        ],
      });
      mine.push({ id: threadId, knottedAt });
    }
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 10; guard += 1) {
      const page = await getKnottedPage(signedInViewer(viewer), cursor, deps(LATER));
      seen.push(...page.cards.map((card) => card.id));
      if (page.nextCursor === null) break;
      cursor = page.nextCursor;
    }
    const mineSeen = seen.filter((id) => mine.some((m) => m.id === id));
    expect(new Set(mineSeen).size).toBe(25);
    const expected = [...mine]
      .sort((a, b) => (a.knottedAt < b.knottedAt ? 1 : -1))
      .map((m) => m.id);
    expect(mineSeen).toEqual(expected);
  });

  it("following walk: distinct threads by followed writers, keyset pages", async () => {
    const viewer = await seedWriter({});
    const followed = await seedWriter({ penName: `followed ${randomUUID().slice(0, 6)}` });
    await seedFollow(viewer.userId, followed.userId);
    const mine: string[] = [];
    for (let i = 0; i < 22; i += 1) {
      const day = i < 12 ? "08" : "09";
      const { threadId } = await seedThread({
        stitches: [
          { handKey: "a", signature: "anonymous", text: "someone opens quietly", createdAt: `2026-06-${day}T09:00:00.000Z` },
          { handKey: "b", signature: "named", penName: followed.penName, text: "the followed writer answers", createdAt: `2026-06-${day}T${String(i).padStart(2, "0")}:00:00.000Z` },
        ],
      });
      mine.push(threadId);
    }
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 6; guard += 1) {
      const page = await getFollowingPage(signedInViewer(viewer), cursor, deps(LATER));
      seen.push(...page.cards.map((card) => card.id));
      if (page.nextCursor === null) break;
      cursor = page.nextCursor;
    }
    const mineSeen = seen.filter((id) => mine.includes(id));
    expect(mineSeen).toHaveLength(22);
    expect(new Set(mineSeen).size).toBe(22);
  });

  it("opening-block excludes the thread from all three feed pages", async () => {
    const viewer = await seedWriter({});
    const followed = await seedWriter({});
    await seedFollow(viewer.userId, followed.userId);
    const mk = async (knottedAt: string | null, withFollowed: boolean) =>
      seedThread({
        knottedAt,
        stitches: [
          { handKey: "opener", signature: "anonymous", text: "blocked opener words", createdAt: "2026-06-08T09:00:00.000Z" },
          withFollowed
            ? { handKey: "f", signature: "named" as const, penName: followed.penName, text: "followed reply words", createdAt: "2026-06-08T10:00:00.000Z" }
            : { handKey: "other", signature: "anonymous" as const, text: "another reply words", createdAt: "2026-06-08T10:00:00.000Z" },
        ],
      });
    const openBlocked = await mk(null, true);
    const knottedBlocked = await mk("2026-06-09T12:00:00.000Z", false);
    await seedBlock(viewer.userId, openBlocked.threadId, openBlocked.hands.get("opener") as string);
    await seedBlock(viewer.userId, knottedBlocked.threadId, knottedBlocked.hands.get("opener") as string);
    const open = await getOpenFeedPage(signedInViewer(viewer), undefined, deps(LATER));
    const knotted = await getKnottedPage(signedInViewer(viewer), undefined, deps(LATER));
    const following = await getFollowingPage(signedInViewer(viewer), undefined, deps(LATER));
    expect(open.cards.map((c) => c.id)).not.toContain(openBlocked.threadId);
    expect(knotted.cards.map((c) => c.id)).not.toContain(knottedBlocked.threadId);
    expect(following.cards.map((c) => c.id)).not.toContain(openBlocked.threadId);
  });

  it("current-minute withholding: absent from feeds now, present after the bucket closes", async () => {
    const { threadId } = await seedThread({
      stitches: [
        { handKey: "a", signature: "named", penName: "bucket pen", text: "older opening words", createdAt: "2026-06-10T11:00:00.000Z" },
        { handKey: "b", signature: "anonymous", text: "fresh reply words", createdAt: "2026-06-10T12:34:00.000Z" },
      ],
    });
    const during = fixedNow("2026-06-10T12:34:45.000Z");
    const after = fixedNow("2026-06-10T12:35:00.000Z");
    const collectOpen = async (now: Date) => {
      const ids: string[] = [];
      let cursor: string | undefined;
      for (let guard = 0; guard < 10; guard += 1) {
        const page = await getOpenFeedPage(signedOutViewer(), cursor, deps(now));
        ids.push(...page.cards.map((c) => c.id));
        if (page.nextCursor === null) break;
        cursor = page.nextCursor;
      }
      return ids;
    };
    expect(await collectOpen(during)).not.toContain(threadId);
    expect(await collectOpen(after)).toContain(threadId);
    const cardsAfter = await assembleFeedCards([threadId], signedOutViewer(), deps(after));
    expect(cardsAfter[0]?.stitchCount).toBe(2);
    // Direct body reads are not bucket-withheld (read-your-own-writes).
    const body = await loadPublicThreadBodyUncached(threadId, deps(during));
    expect(body?.stitches).toHaveLength(2);
  });

  it("hidden opening: absent from feeds and the body loader returns null", async () => {
    const { threadId } = await seedThread({
      stitches: [
        { handKey: "a", signature: "named", penName: "hidden pen", text: "hidden opening words", createdAt: "2026-06-08T09:00:00.000Z", hiddenAt: "2026-06-09T09:00:00.000Z" },
        { handKey: "b", signature: "anonymous", text: "visible reply words", createdAt: "2026-06-08T10:00:00.000Z" },
      ],
    });
    const page = await getOpenFeedPage(signedOutViewer(), undefined, deps(LATER));
    expect(page.cards.map((c) => c.id)).not.toContain(threadId);
    expect(await assembleFeedCards([threadId], signedOutViewer(), deps(LATER))).toEqual([]);
    const body = await loadPublicThreadBodyUncached(threadId, deps(LATER));
    expect(body).toBeNull();
  });

  it("non-opening hidden stitch: absent from body, card and profile; snippets come from visible work", async () => {
    const writerB = await seedWriter({});
    const { threadId, stitchIds } = await seedThread({
      stitches: [
        { handKey: "a", signature: "named", penName: "alpha pen", text: "opening visible words", createdAt: "2026-06-08T09:00:00.000Z" },
        { handKey: "b", signature: "anonymous", text: "secret hidden words", createdAt: "2026-06-08T10:00:00.000Z", hiddenAt: "2026-06-09T09:00:00.000Z" },
        { handKey: "c", signature: "named", penName: writerB.penName, text: "latest visible words", createdAt: "2026-06-08T11:00:00.000Z" },
      ],
    });
    const body = await loadPublicThreadBodyUncached(threadId, deps(LATER));
    expect(body?.stitches.map((s) => s.id)).toEqual([stitchIds[0], stitchIds[2]]);
    const cards = await assembleFeedCards([threadId], signedOutViewer(), deps(LATER));
    expect(cards[0]?.lastSnippet).toBe("latest visible words");
    expect(JSON.stringify(cards)).not.toContain("secret hidden");
    const profile = await getWriterProfilePage(writerB.penName as string, signedOutViewer(), undefined, deps(LATER));
    expect(JSON.stringify(profile)).not.toContain("secret hidden");
    expect(profile.profile?.threads.map((c) => c.id)).toContain(threadId);
  });

  it("profile pages order distinct threads by latest named stitch", async () => {
    const writer = await seedWriter({});
    const older = await seedThread({
      stitches: [
        { handKey: "a", signature: "anonymous", text: "older opening words", createdAt: "2026-06-01T09:00:00.000Z" },
        { handKey: "b", signature: "named", penName: writer.penName, text: "older named reply", createdAt: "2026-06-02T09:00:00.000Z" },
      ],
    });
    const newer = await seedThread({
      stitches: [
        { handKey: "a", signature: "anonymous", text: "newer opening words", createdAt: "2026-06-03T09:00:00.000Z" },
        { handKey: "b", signature: "named", penName: writer.penName, text: "newer named reply", createdAt: "2026-06-04T09:00:00.000Z" },
      ],
    });
    const page = await getWriterProfilePage(writer.penName as string, signedOutViewer(), undefined, deps(LATER));
    expect(page.profile?.threads.map((c) => c.id)).toEqual([newer.threadId, older.threadId]);
    expect(page.profile?.namedStitchCount).toBe(2);
  });

  it("profile existence is reader-independent; deleted and never-named writers 404 identically", async () => {
    const writer = await seedWriter({});
    const reader = await seedWriter({});
    const t1 = await seedThread({
      stitches: [
        { handKey: "opener", signature: "anonymous", text: "first opening words", createdAt: "2026-06-05T09:00:00.000Z" },
        { handKey: "b", signature: "named", penName: writer.penName, text: "named reply words", createdAt: "2026-06-05T10:00:00.000Z" },
      ],
    });
    await seedBlock(reader.userId, t1.threadId, t1.hands.get("opener") as string);
    const blockedReaderPage = await getWriterProfilePage(
      writer.penName as string,
      signedInViewer(reader),
      undefined,
      deps(LATER),
    );
    expect(blockedReaderPage.profile).not.toBeNull();
    expect(blockedReaderPage.profile?.threads).toEqual([]);

    const neverNamed = await seedWriter({});
    const ghostPage = await getWriterProfilePage(neverNamed.penName as string, signedOutViewer(), undefined, deps(LATER));
    const missingPage = await getWriterProfilePage("no such writer zz", signedOutViewer(), undefined, deps(LATER));
    expect(ghostPage).toEqual({ profile: null, nextCursor: null });
    expect(missingPage).toEqual(ghostPage);

    const deletedPen = `deleted ${randomUUID().slice(0, 8)}`;
    await seedWriter({ claimed: false, status: "deleted", deletedPenName: deletedPen });
    const deletedPage = await getWriterProfilePage(deletedPen, signedOutViewer(), undefined, deps(LATER));
    expect(deletedPage).toEqual({ profile: null, nextCursor: null });
  });

  it("newest-pin falls back past a deleted pin to the next live pin", async () => {
    const writer = await seedWriter({});
    const liveMark = await seedHandMark(writer.userId);
    const deletedMark = await seedHandMark(writer.userId, { deleted: true });
    const { threadId } = await seedThread({
      stitches: [
        { handKey: "a", signature: "named", penName: writer.penName, text: "first named words", createdAt: "2026-06-06T09:00:00.000Z", handMarkId: liveMark },
        { handKey: "b", signature: "anonymous", text: "middle reply words", createdAt: "2026-06-06T10:00:00.000Z" },
        { handKey: "a", signature: "named", penName: writer.penName, text: "newest named words", createdAt: "2026-06-06T11:00:00.000Z", handMarkId: deletedMark },
      ],
    });
    const page = await getWriterProfilePage(writer.penName as string, signedOutViewer(), undefined, deps(LATER));
    expect(page.profile?.handMark?.id).toBe(liveMark);
    const cards = await assembleFeedCards([threadId], signedOutViewer(), deps(LATER));
    expect(cards[0]?.visibleStitches[2]?.handMarkId).toBeNull();
    expect(cards[0]?.visibleStitches[0]?.handMarkId).toBe(liveMark);
  });

  it("invite candidates exclude self, blocked hands, and never-named writers", async () => {
    const viewer = await seedWriter({ penName: `viewer ${randomUUID().slice(0, 6)}` });
    const followed = await seedWriter({ penName: "alpha followed" });
    const ghost = await seedWriter({ penName: "ghost never named" });
    const { threadId, hands } = await seedThread({
      stitches: [
        { handKey: "opener", signature: "anonymous", text: "the opening words here", createdAt: "2026-06-07T09:00:00.000Z" },
        { handKey: "zeta", signature: "named", penName: "zeta thread", text: "one two three four five six seven eight", createdAt: "2026-06-07T10:00:00.000Z" },
        { handKey: "blocked", signature: "named", penName: "blocked writer", text: "blocked writer words", createdAt: "2026-06-07T11:00:00.000Z" },
      ],
    });
    await seedThread({
      stitches: [
        { handKey: "a", signature: "named", penName: followed.penName, text: "followed elsewhere words", createdAt: "2026-06-01T09:00:00.000Z" },
      ],
    });
    await seedFollow(viewer.userId, followed.userId);
    await seedFollow(viewer.userId, ghost.userId);
    await seedBlock(viewer.userId, threadId, hands.get("blocked") as string);
    const candidates = await getInviteCandidates(threadId, signedInViewer(viewer), deps(LATER));
    expect(candidates).toEqual([
      { penName: "alpha followed", recentLine: null },
      { penName: "zeta thread", recentLine: "one two three four five six..." },
    ]);
    const signedOut = await getInviteCandidates(threadId, signedOutViewer(), deps(LATER));
    expect(signedOut).toEqual([]);
  });

  it("seed loader picks the latest row at or before today (UTC)", async () => {
    const sql = owner().sql;
    const stamp = randomUUID().slice(0, 8);
    await sql`insert into seeds (date, lang, word, gloss) values ('2026-06-09', 'en', ${`past-${stamp}`}, 'a gloss')`;
    await sql`insert into seeds (date, lang, word, gloss) values ('2026-06-10', 'en', ${`today-${stamp}`}, null)`;
    await sql`insert into seeds (date, lang, word, gloss) values ('2026-06-11', 'en', ${`future-${stamp}`}, null)`;
    const now = fixedNow("2026-06-10T12:00:00.000Z");
    expect(await getSeed("en", deps(now))).toEqual({ word: `today-${stamp}`, gloss: null });
    expect(await getSeed("zz", deps(now))).toEqual({ word: "", gloss: null });
  });

  it("/me: spool via my_spool, own lists, live stats; anonymous null without recent-auth", async () => {
    const sql = owner().sql;
    const now = minute(new Date());
    const today = now.toISOString().slice(0, 10);
    const yesterday = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
    const me = await seedWriter({ readLanguages: ["en", "fr"] });
    await sql`insert into daily_spool (user_id, local_date, unit, units_used) values (${me.userId}, ${today}, 'word', 30)`;
    await sql`insert into daily_spool (user_id, local_date, unit, units_used) values (${me.userId}, ${today}, 'char', 12)`;
    await sql`insert into daily_spool (user_id, local_date, unit, units_used) values (${me.userId}, ${yesterday}, 'word', 10)`;
    const mark = await seedHandMark(me.userId);
    await sql`update writer_profiles set current_hand_mark_id = ${mark}, last_signature = 'named' where user_id = ${me.userId}`;

    const mine1 = await seedThread({
      stitches: [
        { handKey: "a", signature: "named", penName: me.penName, text: "my named opening", createdAt: "2026-06-01T09:00:00.000Z" },
        { handKey: "b", signature: "anonymous", text: "a reply lands here", createdAt: "2026-06-01T10:00:00.000Z" },
      ],
    });
    const mine2 = await seedThread({
      stitches: [
        { handKey: "a", signature: "anonymous", text: "anonymous opening words", createdAt: "2026-06-02T09:00:00.000Z" },
        { handKey: "b", signature: "named", penName: me.penName, text: "my named reply words", createdAt: "2026-06-02T10:00:00.000Z" },
      ],
    });
    const mine3 = await seedThread({
      stitches: [
        { handKey: "a", signature: "anonymous", text: "my anonymous opening", createdAt: "2026-06-03T09:00:00.000Z" },
      ],
    });
    await seedAuthorLink(mine3.stitchIds[0] as string, me.userId);
    const other = await seedWriter({});
    await seedKeep(other.userId, mine1.threadId);
    await seedKeep(other.userId, mine3.threadId);
    await seedKeep(me.userId, mine2.threadId);
    await seedFollow(me.userId, other.userId);
    await seedBlock(me.userId, mine1.threadId, mine1.hands.get("b") as string);
    await sql`
      insert into read_markers (user_id, thread_id, last_stitch_id, seq)
      values (${me.userId}, ${mine1.threadId}, ${mine1.stitchIds[0]}, 1)`;
    const invitee = await seedWriter({});
    await sql`
      insert into invites (thread_id, inviter_id, invitee_id)
      values (${mine1.threadId}, ${me.userId}, ${invitee.userId})`;

    const data = await getMeData(signedInViewer(me), deps(now));
    expect(data).not.toBeNull();
    expect(data?.me.penName).toBe(me.penName);
    expect(data?.me.claimed).toBe(true);
    expect(data?.me.spoolByUnit).toEqual({ word: 30, char: 12 });
    expect(data?.me.wordsUsedToday).toBe(30);
    expect(data?.me.keptDates).toEqual([yesterday, today].sort());
    expect(data?.me.handMark?.id).toBe(mark);
    expect(data?.me.lastSignature).toBe("named");
    expect(data?.me.readLanguages).toEqual(["en", "fr"]);
    expect(data?.me.following).toEqual([other.penName]);
    expect(data?.me.keeps).toContain(mine2.threadId);
    expect(data?.me.blockedHands).toEqual([
      { threadId: mine1.threadId, hand: mine1.hands.get("b") },
    ]);
    expect(data?.me.lastReadStitchIds?.[mine1.threadId]).toBe(mine1.stitchIds[0]);
    expect(data?.sentInvites).toEqual([{ threadId: mine1.threadId, penName: invitee.penName }]);
    expect(data?.myStats).toEqual({
      threadsStitched: 3,
      keptCount: 2,
      anonymousStitches: 1,
      namedStitches: 2,
    });

    const aged = await seedWriter({ sessionAgeMinutes: 11 });
    const agedThread = await seedThread({
      stitches: [
        { handKey: "a", signature: "anonymous", text: "aged anonymous words", createdAt: "2026-06-04T09:00:00.000Z" },
      ],
    });
    await seedAuthorLink(agedThread.stitchIds[0] as string, aged.userId);
    const agedData = await getMeData(signedInViewer(aged), deps(now));
    expect(agedData?.myStats.anonymousStitches).toBeNull();
    expect(agedData?.myStats.namedStitches).toBe(0);

    expect(await getMeData(signedOutViewer(), deps(now))).toBeNull();
  });

  it("payload scan: no timezone, rank, or live keep count anywhere (snapshot keptCount excepted)", async () => {
    const writer = await seedWriter({});
    const sql = owner().sql;
    await sql`
      insert into public_stats_snapshots (user_id, as_of, threads_stitched, kept_count)
      values (${writer.userId}, '2026-06-10', 4, 9)`;
    const { threadId } = await seedThread({
      stitches: [
        { handKey: "a", signature: "named", penName: writer.penName, text: "scan opening words", createdAt: "2026-06-09T09:00:00.000Z" },
        { handKey: "b", signature: "anonymous", text: "scan reply words", createdAt: "2026-06-09T10:00:00.000Z" },
      ],
    });
    await seedKeep(writer.userId, threadId);
    const forbidden = new Set(["timezone", "rank", "rankScore", "rankBand", "keepCount"]);
    const feedCards = await assembleFeedCards([threadId], signedInViewer(writer), deps(LATER));
    const card = feedCards[0];
    expect(card).toBeDefined();
    for (const key of collectKeys(card)) {
      expect(forbidden.has(key), `feed card key ${key}`).toBe(false);
    }
    const body = await loadPublicThreadBodyUncached(threadId, deps(LATER));
    for (const key of collectKeys(body)) {
      expect(forbidden.has(key), `body key ${key}`).toBe(false);
    }
    const profile = await getWriterProfilePage(writer.penName as string, signedInViewer(writer), undefined, deps(LATER));
    expect(profile.profile?.publicStats).toEqual({
      threadsStitched: 4,
      keptCount: 9,
      asOf: "2026-06-10",
    });
    for (const key of collectKeys(profile)) {
      expect(forbidden.has(key), `profile key ${key}`).toBe(false);
    }
    const me = await getMeData(signedInViewer(writer), deps(LATER));
    for (const key of collectKeys(me)) {
      expect(forbidden.has(key), `me key ${key}`).toBe(false);
    }
  });

  it("cache/overlay: body carries no viewer fields; each viewer sees only their own overlay", async () => {
    const a = await seedWriter({});
    const b = await seedWriter({});
    const { threadId, hands } = await seedThread({
      stitches: [
        { handKey: "a", signature: "named", penName: a.penName, text: "alpha opening words", createdAt: "2026-06-08T09:00:00.000Z" },
        { handKey: "b", signature: "named", penName: b.penName, text: "beta reply words", createdAt: "2026-06-08T10:00:00.000Z" },
      ],
    });
    await seedHandLink(threadId, hands.get("a") as string, a.userId);
    await seedHandLink(threadId, hands.get("b") as string, b.userId, 2);
    await seedKeep(b.userId, threadId);

    const body = await loadPublicThreadBodyUncached(threadId, deps(LATER));
    expect(body).not.toBeNull();
    const bodyKeys = collectKeys(body);
    expect(bodyKeys.has("isMine")).toBe(false);
    expect(bodyKeys.has("keptByMe")).toBe(false);

    const cached = await getPublicThreadBody(threadId);
    expect(cached?.stitches.map((s) => s.id)).toEqual(body?.stitches.map((s) => s.id));

    const overlayA = await getThreadOverlay(signedInViewer(a), body as NonNullable<typeof body>, deps(LATER));
    expect(overlayA.stitches.map((s) => s.isMine)).toEqual([true, false]);
    expect(overlayA.keptByMe).toBe(false);

    const overlayB = await getThreadOverlay(signedInViewer(b), body as NonNullable<typeof body>, deps(LATER));
    expect(overlayB.stitches.map((s) => s.isMine)).toEqual([false, true]);
    expect(overlayB.keptByMe).toBe(true);

    const overlayOut = await getThreadOverlay(signedOutViewer(), body as NonNullable<typeof body>, deps(LATER));
    expect(overlayOut.stitches.every((s) => !s.isMine)).toBe(true);
    expect(overlayOut.keptByMe).toBe(false);
  });

  it("read-your-own-writes: publish + invalidate is visible at once; knot leaves the open feed", async () => {
    const { threadId, stitchIds } = await seedThread({
      stitches: [
        { handKey: "a", signature: "named", penName: "ryow pen", text: "first two words", createdAt: "2026-06-08T09:00:00.000Z" },
        { handKey: "b", signature: "anonymous", text: "second two words", createdAt: "2026-06-08T10:00:00.000Z" },
      ],
    });
    const before = await loadPublicThreadBodyUncached(threadId, deps(LATER));
    expect(before?.stitches).toHaveLength(2);
    // 05-style publish transaction, then invalidation before responding.
    const sql = owner().sql;
    const newStitchId = randomUUID();
    await sql`
      insert into stitches
        (id, thread_id, hand_id, parent_stitch_id, seq, signature,
         display_pen_name, text, word_count, grapheme_count, count_unit,
         created_at)
      select ${newStitchId}, ${threadId}, hand_id, ${stitchIds[1] as string},
             3, 'named', 'ryow pen',
             'third stitch words', 3, 18, 'word', '2026-06-08T11:00:00.000Z'
      from stitches where id = ${stitchIds[0]}`;
    await sql`
      update threads set stitch_count = 3, last_stitch_at = '2026-06-08T11:00:00.000Z'
      where id = ${threadId}`;
    invalidateThreads([threadId]);
    const after = await loadPublicThreadBodyUncached(threadId, deps(LATER));
    expect(after?.stitches.map((s) => s.id)).toEqual([...(stitchIds as string[]), newStitchId]);

    await sql`
      update threads set knotted_at = '2026-06-08T12:00:00.000Z' where id = ${threadId}`;
    invalidateThreads([threadId]);
    const page = await getOpenFeedPage(signedOutViewer(), undefined, deps(LATER));
    expect(page.cards.map((c) => c.id)).not.toContain(threadId);
  });

  it("pool contamination: sequential transactions on one connection never leak the GUC identity", async () => {
    const a = await seedWriter({});
    const b = await seedWriter({});
    const { threadId, hands } = await seedThread({
      stitches: [
        { handKey: "a", signature: "named", penName: a.penName, text: "pool opening words", createdAt: "2026-06-08T09:00:00.000Z" },
      ],
    });
    await seedHandLink(threadId, hands.get("a") as string, a.userId);
    const sqlOwner = owner().sql;
    const now = minute(new Date());
    const today = now.toISOString().slice(0, 10);
    await sqlOwner`insert into daily_spool (user_id, local_date, unit, units_used) values (${a.userId}, ${today}, 'word', 41)`;
    await sqlOwner`insert into daily_spool (user_id, local_date, unit, units_used) values (${b.userId}, ${today}, 'word', 7)`;

    // One-connection pool: every transaction reuses the same backend.
    const single = postgres(runtimeUrl(), { max: 1, prepare: false });
    try {
      const singleDeps = { sql: single, now };
      const body = await loadPublicThreadBodyUncached(threadId, {
        sql: single,
        now: LATER,
      });
      const overlayA = await getThreadOverlay(signedInViewer(a), body as NonNullable<typeof body>, singleDeps);
      const overlayB = await getThreadOverlay(signedInViewer(b), body as NonNullable<typeof body>, singleDeps);
      const overlayA2 = await getThreadOverlay(signedInViewer(a), body as NonNullable<typeof body>, singleDeps);
      expect(overlayA.stitches[0]?.isMine).toBe(true);
      expect(overlayB.stitches[0]?.isMine).toBe(false);
      expect(overlayA2.stitches[0]?.isMine).toBe(true);

      const meA = await getMeData(signedInViewer(a), singleDeps);
      const meB = await getMeData(signedInViewer(b), singleDeps);
      expect(meA?.me.spoolByUnit.word).toBe(41);
      expect(meB?.me.spoolByUnit.word).toBe(7);
    } finally {
      await single.end({ timeout: 2 }).catch(() => undefined);
    }
  });

  it("read actions (signed-out path): fetchThread, fetchSeed and getMyStats shapes", async () => {
    const actions = await import("@/data/read-actions");
    const { threadId } = await seedThread({
      stitches: [
        { handKey: "a", signature: "named", penName: "action pen", text: "action opening words", createdAt: "2026-06-08T09:00:00.000Z" },
      ],
    });
    const thread = await actions.fetchThread(threadId);
    expect(thread?.id).toBe(threadId);
    expect(thread?.stitches[0]?.isMine).toBe(false);
    const stats = await actions.getMyStats();
    expect(stats).toEqual({
      threadsStitched: 0,
      keptCount: 0,
      anonymousStitches: null,
      namedStitches: 0,
    });
    const sql = owner().sql;
    await sql`insert into seeds (date, lang, word, gloss) values ('2026-06-01', 'zz', 'actionseed', 'a gloss') on conflict do nothing`;
    expect(await actions.fetchSeed("zz")).toEqual({ word: "actionseed", gloss: "a gloss" });
  });
});

// --- plan 19 strands reads: real parents, knot rows, card defaults ---

type StrandRowSeed = {
  handId: string;
  parentStitchId: string | null;
  text: string;
  createdAt: string;
};

async function seedStrandThread(opts: {
  stitches: StrandRowSeed[];
  knottedEnds?: string[];
  lastStitchAt?: string;
}): Promise<{ threadId: string; stitchIds: string[] }> {
  const sql = owner().sql;
  const threadId = randomUUID();
  const opener = opts.stitches[0]?.handId ?? randomUUID();
  await sql`
    insert into threads (id, form, title, lang, seed_word, opener_hand_id)
    values (${threadId}, 'fragment', null, 'en', null, ${opener})`;
  const stitchIds: string[] = [];
  let wordTotal = 0;
  for (const [index, stitch] of opts.stitches.entries()) {
    const counted = countForText(stitch.text);
    if (counted.unit === "word") wordTotal += counted.units;
    const stitchId = randomUUID();
    stitchIds.push(stitchId);
    await sql`
      insert into stitches
        (id, thread_id, hand_id, parent_stitch_id, seq, signature,
         display_pen_name, hand_mark_id, text, word_count, grapheme_count,
         count_unit, created_at, hidden_at)
      values (${stitchId}, ${threadId}, ${stitch.handId},
        ${stitch.parentStitchId === null
          ? null
          : stitchIds[Number(stitch.parentStitchId)]},
        ${index + 1}, 'anonymous', null, null, ${stitch.text},
        ${counted.unit === "word" ? counted.units : 0},
        ${counted.graphemes}, ${counted.unit}, ${stitch.createdAt}, null)`;
  }
  for (const endIndex of opts.knottedEnds ?? []) {
    await sql`
      insert into strand_knots (thread_id, end_stitch_id, knotted_at)
      values (${threadId}, ${stitchIds[Number(endIndex)]}, '2026-06-09T12:00:00Z')`;
  }
  await sql`
    update threads set stitch_count = ${opts.stitches.length},
      word_count = ${wordTotal}, char_count = 0,
      last_stitch_at = ${opts.lastStitchAt ?? "2026-06-09T09:00:00Z"},
      created_at = ${opts.stitches[0]?.createdAt ?? "2026-06-09T09:00:00Z"}
    where id = ${threadId}`;
  return { threadId, stitchIds };
}

describeDb("19 strands read paths (integration)", () => {
  it("serves real parents and per-strand knots in body, overlay, and card", async () => {
    const [ha, hb, hc, hd] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    // Parent references below are stitch indexes as strings, resolved
    // by seedStrandThread ("0" = first stitch inserted).
    const { threadId, stitchIds } = await seedStrandThread({
      stitches: [
        { handId: ha, parentStitchId: null, text: "strand opening words", createdAt: "2026-06-09T09:00:00Z" },
        { handId: hb, parentStitchId: "0", text: "trunk second words", createdAt: "2026-06-09T09:01:00Z" },
        { handId: hc, parentStitchId: "1", text: "first strand third", createdAt: "2026-06-09T09:02:00Z" },
        { handId: hd, parentStitchId: "2", text: "first strand fourth", createdAt: "2026-06-09T09:03:00Z" },
        { handId: ha, parentStitchId: "1", text: "divergent strand third", createdAt: "2026-06-09T09:04:00Z" },
      ],
      knottedEnds: ["3"],
    });
    const [s1, s2, s3, s4, s5] = stitchIds as string[];
    const body = await loadPublicThreadBodyUncached(threadId, deps(LATER));
    expect(body).not.toBeNull();
    expect(body?.stitches.map((s) => s.parentStitchId)).toEqual([null, s1, s2, s3, s2]);
    expect(body?.knottedEndIds).toEqual([s4]);
    const overlay = await getThreadOverlay(
      signedOutViewer(),
      body as PublicThreadBody,
      deps(LATER),
    );
    expect(overlay.strands).toEqual([
      { endStitchId: s4, length: 4, knotted: true },
      { endStitchId: s5, length: 3, knotted: false },
    ]);
    const cards = await assembleFeedCards([threadId], signedOutViewer(), deps(LATER));
    const card = cards[0];
    expect(card?.strandCount).toBe(2);
    expect(card?.defaultStrandEndId).toBe(s5);
    expect(card?.stitchCount).toBe(3);
    expect(card?.handCount).toBe(4);
    expect(card?.visibleStitches.map((s) => s.id)).toEqual([s1, s2, s5]);
    expect(card?.visibleStitches.map((s) => s.parentStitchId)).toEqual([null, s1, s2]);
  });

  it("reproduces the strandCard golden through rows (plan 06 parity)", async () => {
    const words = (prefix: string, n: number): string =>
      Array.from({ length: n }, (_, k) => `${prefix}${k}`).join(" ");
    const hands = Array.from({ length: 6 }, () => randomUUID());
    const { threadId, stitchIds } = await seedStrandThread({
      stitches: [
        { handId: hands[0] as string, parentStitchId: null, text: words("a", 10), createdAt: "2026-06-01T09:00:00Z" },
        { handId: hands[1] as string, parentStitchId: "0", text: words("b", 10), createdAt: "2026-06-01T09:01:00Z" },
        { handId: hands[2] as string, parentStitchId: "1", text: words("c", 10), createdAt: "2026-06-01T09:02:00Z" },
        { handId: hands[3] as string, parentStitchId: "2", text: words("d", 10), createdAt: "2026-06-01T09:03:00Z" },
        { handId: hands[4] as string, parentStitchId: "2", text: words("e", 5), createdAt: "2026-06-01T09:04:00Z" },
        { handId: hands[5] as string, parentStitchId: "3", text: words("f", 10), createdAt: "2026-06-01T09:05:00Z" },
      ],
      lastStitchAt: "2026-06-21T09:00:00Z",
    });
    const byGoldenId = new Map(
      ["g-split-s1", "g-split-s2", "g-split-s3", "g-split-s4", "g-split-s5", "g-split-s6"].map(
        (goldenId, index) => [goldenId, stitchIds[index] as string],
      ),
    );
    const goldenCard = (
      goldenJson as unknown as {
        strandCard: {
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
          strands: { endStitchId: string; length: number; knotted: boolean }[];
          strandCount: number;
          defaultStrandEndId: string | null;
        };
      }
    ).strandCard;
    const cards = await assembleFeedCards([threadId], signedOutViewer(), deps(LATER));
    const card = cards[0];
    expect(card?.visibleStitches.map((s) => s.id)).toEqual(
      goldenCard.visibleStitchIds.map((id) => byGoldenId.get(id)),
    );
    expect(card?.visibleStitches.map((s) => s.parentStitchId)).toEqual(
      goldenCard.visibleParentIds.map((id) => (id === null ? null : byGoldenId.get(id))),
    );
    expect(card?.visibleStitches.map((s) => s.colorSeq)).toEqual(goldenCard.colorSeqs);
    expect({
      handCount: card?.handCount,
      stitchCount: card?.stitchCount,
      wordCount: card?.wordCount,
      charCount: card?.charCount,
      bucket: card?.bucket,
      openingSnippet: card?.openingSnippet,
      lastSnippet: card?.lastSnippet,
      strandCount: card?.strandCount,
    }).toEqual({
      handCount: goldenCard.handCount,
      stitchCount: goldenCard.stitchCount,
      wordCount: goldenCard.wordCount,
      charCount: goldenCard.charCount,
      bucket: goldenCard.bucket,
      openingSnippet: goldenCard.openingSnippet,
      lastSnippet: goldenCard.lastSnippet,
      strandCount: goldenCard.strandCount,
    });
    expect(card?.strands).toEqual(
      goldenCard.strands.map((s) => ({ ...s, endStitchId: byGoldenId.get(s.endStitchId) })),
    );
    expect(card?.defaultStrandEndId).toBe(byGoldenId.get(goldenCard.defaultStrandEndId ?? ""));
  });

  it("keeps a thread with one capped and one open strand in the open feed", async () => {
    const pool = Array.from({ length: 8 }, () => randomUUID());
    const at = (minute: number): string =>
      `2026-06-09T09:${String(minute).padStart(2, "0")}:00Z`;
    const chain = [0, 1, 2, 3, 0, 1, 2, 3].map((handIndex, index) => ({
      handId: pool[handIndex] as string,
      parentStitchId: index === 0 ? null : String(index - 1),
      text: `capped chain words ${index}`,
      createdAt: at(index),
    }));
    const open = await seedStrandThread({
      stitches: [
        ...chain,
        { handId: pool[4] as string, parentStitchId: "1", text: "open branch words", createdAt: at(8) },
        { handId: pool[5] as string, parentStitchId: "8", text: "open branch continues", createdAt: at(9) },
      ],
      knottedEnds: ["7"],
      lastStitchAt: "2026-06-19T09:00:00Z",
    });
    const full = await seedStrandThread({
      stitches: [
        ...chain,
        { handId: pool[4] as string, parentStitchId: "1", text: "second capped branch", createdAt: at(8) },
        { handId: pool[5] as string, parentStitchId: "8", text: "branch words continue", createdAt: at(9) },
        { handId: pool[6] as string, parentStitchId: "9", text: "branch words deepen", createdAt: at(10) },
        { handId: pool[7] as string, parentStitchId: "10", text: "branch words lengthen", createdAt: at(11) },
        { handId: pool[4] as string, parentStitchId: "11", text: "branch nearing its cap", createdAt: at(12) },
        { handId: pool[5] as string, parentStitchId: "12", text: "branch reaches its cap", createdAt: at(13) },
      ],
      lastStitchAt: "2026-06-19T09:00:00Z",
    });
    const page = await getOpenFeedPage(signedOutViewer(), undefined, deps(LATER));
    const ids = page.cards.map((c) => c.id);
    expect(ids).toContain(open.threadId);
    expect(ids).not.toContain(full.threadId);
  });
});
