import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import {
  countForText,
  penNameSkeleton,
  unseenStitches,
} from "@/domain/rules";
import type {
  Me as DomainMe,
  Stitch as DomainStitch,
  Thread as DomainThread,
} from "@/domain/types";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { setWriterGuc } from "@/lib/auth/require-writer";
import { handlePoll } from "@/app/api/poll/route";
import {
  colorSeqForHand,
  openingWords,
  quoteLead,
  threadLabel,
} from "./bell-payload";
import { getPoll, type PollResponse } from "./poll-service";
import { openThreadCore } from "@/lib/writes/open-thread";
import { addStitchCore } from "@/lib/writes/stitch";

// Plan 08 integration (local Postgres via the plan 01 harness, port
// 54108): bucket quantisation per kind, cursor-never-past-held, paging,
// your-move derivation, bell re-validation, and 05-style fan-out dedupe.
// Seeds are written as the owner; polls run as app_runtime (harness
// DATABASE_URL) so definer grants + GUC rule are exercised. The poll
// clock is injected; definers see the real session expiry (seeded live).
const describeDb = process.env.DATABASE_URL?.trim() ? describe : describe.skip;

function runtimeUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is required");
  return url;
}
function ownerUrl(): string {
  return process.env.DATABASE_MIGRATION_URL?.trim() || runtimeUrl();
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

afterAll(async () => {
  await runtimeClient?.sql.end({ timeout: 2 }).catch(() => undefined);
  await ownerClient?.sql.end({ timeout: 2 }).catch(() => undefined);
});

// Fixture cleanup: the harness DB is shared with plan 06's golden feed
// suite, whose open-feed order must never see this file's threads.
const createdThreadIds: string[] = [];
const createdUserIds: string[] = [];

afterEach(async () => {
  if (createdThreadIds.length === 0 && createdUserIds.length === 0) return;
  const threadIds = [...createdThreadIds];
  const userIds = [...createdUserIds];
  createdThreadIds.length = 0;
  createdUserIds.length = 0;
  const sql = owner().sql;
  if (threadIds.length > 0) {
    await sql`delete from notifications where thread_id = any(${threadIds}) or recipient_id = any(${userIds})`;
    await sql`delete from read_markers where thread_id = any(${threadIds})`;
    await sql`delete from thread_blocks where thread_id = any(${threadIds})`;
    await sql`delete from thread_tags where thread_id = any(${threadIds})`;
    await sql`delete from restricted.author_links where stitch_id in (select id from stitches where thread_id = any(${threadIds}))`;
    await sql`delete from restricted.hand_links where thread_id = any(${threadIds})`;
    await sql`delete from stitches where thread_id = any(${threadIds})`;
    await sql`delete from threads where id = any(${threadIds})`;
  }
  if (userIds.length > 0) {
    await sql`delete from writer_profiles where user_id = any(${userIds})`;
    // Wave-2b integration: "user" rows stay. Plan 09's stats job is a
    // global operator over writer_profiles sharing this DB; deleting
    // the user row after a profile was read races its snapshot
    // INSERT into an FK violation. Orphan users are harmless here.
  }
});

type Writer = { userId: string; penName: string; sessionHash: string };

async function seedWriter(penName?: string): Promise<Writer> {
  const sql = owner().sql;
  const userId = `u-${randomUUID()}`;
  // Suffix keeps skeletons unique on the shared harness DB (other
  // suites claim fixed names like "Marrow"). Assertions key on the
  // seeded stitch/notification literals, never the profile name.
  const name = `${penName ?? "pen"} ${randomUUID().slice(0, 8)}`;
  const sessionHash = createHash("sha256")
    .update(randomUUID())
    .digest("hex");
  await sql`
    insert into "user" (id, name, email)
    values (${userId}, ${"Writer"}, ${`w-${randomUUID()}@example.test`})`;
  createdUserIds.push(userId);
  await sql`
    insert into "session" (id, user_id, token, expires_at, created_at)
    values (${`s-${randomUUID()}`}, ${userId}, ${sessionHash},
      now() + interval '30 days', date_trunc('minute', now()))`;
  await sql`
    insert into writer_profiles
      (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
       timezone, status, role, terms_version, age_attested_at)
    values (${userId}, ${name}, ${penNameSkeleton(name)}, ${["en"]}, null,
      'UTC', 'active', 'writer', 'v1', date_trunc('minute', now()))`;
  return { userId, penName: name, sessionHash };
}

type StitchSeed = {
  handKey: string;
  signature: "named" | "anonymous";
  penName?: string | null;
  text: string;
  createdAt: string;
  hiddenAt?: string | null;
};

async function seedThread(opts: {
  title?: string | null;
  knottedAt?: string | null;
  stitches: StitchSeed[];
}): Promise<{
  threadId: string;
  stitchIds: string[];
  hands: Map<string, string>;
}> {
  const sql = owner().sql;
  const threadId = randomUUID();
  const hands = new Map<string, string>();
  const handFor = (key: string) => {
    const existing = hands.get(key);
    if (existing !== undefined) return existing;
    const id = randomUUID();
    hands.set(key, id);
    return id;
  };
  for (const stitch of opts.stitches) handFor(stitch.handKey);
  await sql`
    insert into threads (id, form, title, lang, seed_word, opener_hand_id)
    values (${threadId}, 'fragment', ${opts.title ?? null}, 'en', null,
      ${handFor(opts.stitches[0]?.handKey ?? "opener")})`;
  createdThreadIds.push(threadId);
  const stitchIds: string[] = [];
  let wordTotal = 0;
  let charTotal = 0;
  let lastAt = opts.stitches[0]?.createdAt ?? "2026-06-10T08:00:00.000Z";
  for (const [index, stitch] of opts.stitches.entries()) {
    const counted = countForText(stitch.text);
    if (counted.unit === "word") wordTotal += counted.units;
    else charTotal += counted.units;
    if (new Date(stitch.createdAt).getTime() > new Date(lastAt).getTime()) {
      lastAt = stitch.createdAt;
    }
    const stitchId = randomUUID();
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
        null, ${stitch.text},
        ${counted.unit === "word" ? counted.units : 0},
        ${counted.graphemes}, ${counted.unit},
        ${stitch.createdAt}, ${stitch.hiddenAt ?? null})`;
  }
  // Isolation (plan 19 revision of the wave-2b pattern): per-strand
  // fullness replaced the stitch_count = 8 fake-full exclusion, so
  // seeded threads now sit past plan 06's golden bucket start
  // (LATER 2026-06-20) in last_stitch_at — knotting them would hide
  // them from your-move, which needs open threads. Poll logic
  // counts real stitch rows, never this column.
  await sql`
    update threads set stitch_count = 8,
      word_count = ${wordTotal}, char_count = ${charTotal},
      last_stitch_at = greatest(${lastAt}::timestamptz, '2026-06-21T09:00:00Z'::timestamptz),
      knotted_at = ${opts.knottedAt ?? null},
      created_at = ${opts.stitches[0]?.createdAt ?? lastAt}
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

async function seedBlock(
  blockerId: string,
  threadId: string,
  handId: string,
): Promise<void> {
  await owner().sql`
    insert into thread_blocks (blocker_id, thread_id, hand_id)
    values (${blockerId}, ${threadId}, ${handId})`;
}

async function seedMarker(
  userId: string,
  threadId: string,
  stitchId: string,
  seq: number,
): Promise<void> {
  await owner().sql`
    insert into read_markers (user_id, thread_id, last_stitch_id, seq)
    values (${userId}, ${threadId}, ${stitchId}, ${seq})`;
}

async function seedNotification(opts: {
  recipientId: string;
  kind: string;
  threadId: string;
  createdAt: string;
  actorPenName?: string | null;
  stitchId?: string | null;
  stitchLead?: string | null;
  threadLabel?: string | null;
  colorSeq?: number | null;
  readAt?: string | null;
}): Promise<string> {
  const id = randomUUID();
  await owner().sql`
    insert into notifications
      (id, recipient_id, kind, actor_pen_name, stitch_id, thread_id,
       stitch_lead, thread_label, color_seq, read_at, created_at)
    values (${id}, ${opts.recipientId}, ${opts.kind},
      ${opts.actorPenName ?? null}, ${opts.stitchId ?? null}, ${opts.threadId},
      ${opts.stitchLead ?? null}, ${opts.threadLabel ?? null},
      ${opts.colorSeq ?? null}, ${opts.readAt ?? null}, ${opts.createdAt})`;
  return id;
}

async function poll(
  viewer: Writer,
  nowIso: string,
  opts: { cursor?: string | null; limit?: number | string } = {},
): Promise<PollResponse> {
  return getPoll(
    { sql: runtime().sql, now: new Date(nowIso) },
    {
      userId: viewer.userId,
      sessionTokenHash: viewer.sessionHash,
      cursor: opts.cursor ?? null,
      limit: opts.limit,
    },
  );
}

const HELD = "2026-06-10T10:00:30.000Z";
const RELEASED = "2026-06-10T10:01:00.000Z";

describeDb("plan 08 poll (integration)", () => {
  it("bucket boundary per kind: all four kinds held in minute 10:00, delivered at 10:01", async () => {
    const viewer = await seedWriter("viewer pen");
    const other = await seedWriter("other pen");
    const { threadId, stitchIds, hands } = await seedThread({
      title: "a thread",
      stitches: [
        { handKey: "viewer", signature: "anonymous", text: "opening words stand here", createdAt: "2026-06-10T09:00:00.000Z" },
        { handKey: "other", signature: "named", penName: "other pen", text: "a fresh stitch lands here", createdAt: "2026-06-10T10:00:00.000Z" },
      ],
    });
    await seedHandLink(threadId, hands.get("viewer") as string, viewer.userId, 1);
    await seedHandLink(threadId, hands.get("other") as string, other.userId, 2);

    const olderId = await seedNotification({
      recipientId: viewer.userId, kind: "stitched", threadId,
      stitchId: stitchIds[0] as string, actorPenName: "other pen",
      stitchLead: "opening words stand here", threadLabel: "a thread",
      colorSeq: 2, readAt: "2026-06-10T09:30:00.000Z",
      createdAt: "2026-06-10T09:00:00.000Z",
    });
    const ids: Record<string, string> = {};
    ids.stitched = await seedNotification({
      recipientId: viewer.userId, kind: "stitched", threadId,
      stitchId: stitchIds[1] as string, actorPenName: "other pen",
      stitchLead: "a fresh stitch lands here", threadLabel: "a thread",
      colorSeq: 2, createdAt: "2026-06-10T10:00:00.000Z",
    });
    ids.knotted = await seedNotification({
      recipientId: viewer.userId, kind: "knotted", threadId,
      threadLabel: "a thread", createdAt: "2026-06-10T10:00:00.000Z",
    });
    ids.invited = await seedNotification({
      recipientId: viewer.userId, kind: "invited", threadId,
      actorPenName: "other pen", threadLabel: "a thread", colorSeq: 3,
      createdAt: "2026-06-10T10:00:00.000Z",
    });
    ids.moderation = await seedNotification({
      recipientId: viewer.userId, kind: "moderation", threadId,
      stitchId: stitchIds[1] as string, threadLabel: "a thread",
      createdAt: "2026-06-10T10:00:00.000Z",
    });

    const heldPoll = await poll(viewer, HELD);
    expect(heldPoll.notifications.map((n) => n.id)).toEqual([olderId]);
    expect(heldPoll.unreadCount).toBe(0);

    const released = await poll(viewer, RELEASED);
    expect(released.notifications.map((n) => n.id).sort()).toEqual(
      [olderId, ...Object.values(ids)].sort(),
    );
    expect(released.unreadCount).toBe(4);
    const byKind = new Map(released.notifications.map((n) => [n.kind, n]));
    expect(
      released.notifications.find((n) => n.id === ids.stitched),
    ).toMatchObject({
      kind: "stitched", actorPenName: "other pen",
      stitchLead: "a fresh stitch lands here", colorSeq: 2, read: false,
    });
    expect(byKind.get("knotted")).toMatchObject({
      actorPenName: null, stitchLead: null, colorSeq: null,
    });
    // Stored colour on an invited row is forcing-null at poll.
    expect(byKind.get("invited")).toMatchObject({
      actorPenName: "other pen", stitchLead: null, colorSeq: null,
    });
    expect(byKind.get("moderation")).toMatchObject({
      id: ids.moderation, actorPenName: null, stitchLead: null, colorSeq: null,
    });
    expect(
      released.notifications.find((n) => n.id === olderId)?.read,
    ).toBe(true);
  });

  it("cursor never skips a held row; delivered set is monotonic; tamper restarts", async () => {
    const viewer = await seedWriter();
    const { threadId, stitchIds } = await seedThread({
      stitches: [
        { handKey: "o1", signature: "named", penName: "pen o", text: "first row text here", createdAt: "2026-06-10T09:00:00.000Z" },
        { handKey: "o2", signature: "named", penName: "pen o", text: "second row text here", createdAt: "2026-06-10T09:30:00.000Z" },
        { handKey: "o1", signature: "named", penName: "pen o", text: "held row text here now", createdAt: "2026-06-10T10:00:00.000Z" },
      ],
    });
    const rowIds: string[] = [];
    for (const [i, createdAt] of [
      "2026-06-10T09:00:00.000Z",
      "2026-06-10T09:30:00.000Z",
      "2026-06-10T10:00:00.000Z",
    ].entries()) {
      rowIds.push(
        await seedNotification({
          recipientId: viewer.userId, kind: "stitched", threadId,
          stitchId: stitchIds[i] as string, actorPenName: "pen o",
          stitchLead: "lead", threadLabel: "label", colorSeq: 1,
          createdAt,
        }),
      );
    }
    const heldPoll = await poll(viewer, HELD);
    expect(heldPoll.notifications.map((n) => n.id)).toEqual([
      rowIds[1], rowIds[0],
    ]);
    const released = await poll(viewer, RELEASED);
    expect(released.notifications.map((n) => n.id)).toEqual([
      rowIds[2], rowIds[1], rowIds[0],
    ]);
    expect(released.notifications[0]?.id).toBe(rowIds[2]);
    for (const id of heldPoll.notifications.map((n) => n.id)) {
      expect(released.notifications.map((n) => n.id)).toContain(id);
    }
    const tampered = await poll(viewer, RELEASED, { cursor: "garbage!!" });
    expect(tampered.notifications.map((n) => n.id)).toEqual(
      released.notifications.map((n) => n.id),
    );
  });

  it("bell history pages through the cursor without repeats", async () => {
    const viewer = await seedWriter();
    const minutes = [
      "2026-06-10T09:00:00.000Z",
      "2026-06-10T09:01:00.000Z",
      "2026-06-10T09:01:00.000Z",
      "2026-06-10T09:02:00.000Z",
      "2026-06-10T09:03:00.000Z",
    ];
    const { threadId, stitchIds } = await seedThread({
      stitches: minutes.map((createdAt, i) => ({
        // Distinct hand per stitch: the insert guard caps a hand at
        // two stitches per thread (and never twice in a row).
        handKey: `o-${i}`,
        signature: "named" as const,
        penName: "pen o",
        text: `row stitch number ${i} text`,
        createdAt,
      })),
    });
    const rowIds: string[] = [];
    for (const [i, createdAt] of minutes.entries()) {
      rowIds.push(
        await seedNotification({
          recipientId: viewer.userId, kind: "stitched", threadId,
          stitchId: stitchIds[i] as string, actorPenName: "pen o",
          stitchLead: "lead", threadLabel: "label", colorSeq: 1,
          createdAt,
        }),
      );
    }
    const walked: string[] = [];
    let cursor: string | null = null;
    let pageCount = 0;
    for (;;) {
      const page = await poll(viewer, RELEASED, { cursor, limit: 2 });
      pageCount += 1;
      walked.push(...page.notifications.map((n) => n.id));
      if (page.nextCursor === null) {
        expect(page.cursor).not.toBeNull();
        break;
      }
      expect(page.cursor).toBe(page.nextCursor);
      cursor = page.nextCursor;
      if (pageCount > 6) throw new Error("paging did not terminate");
    }
    expect(pageCount).toBe(3);
    expect(new Set(walked).size).toBe(5);
    expect([...walked].sort()).toEqual([...rowIds].sort());
    // Newest minutes first; the shared 09:01 minute walks by id desc.
    expect(walked[0]).toBe(rowIds[4]);
    expect(walked[walked.length - 1]).toBe(rowIds[0]);
  });

  it("your-move: current-minute head falls back, then releases; matches domain unseenStitches", async () => {
    const viewer = await seedWriter("move viewer");
    const named = await seedWriter("marrow");
    const anon = await seedWriter("anon pen");
    const openingText =
      "a quiet opening line with several more words after it";
    const { threadId, stitchIds, hands } = await seedThread({
      stitches: [
        { handKey: "viewer", signature: "anonymous", text: openingText, createdAt: "2026-06-10T08:00:00.000Z" },
        { handKey: "named", signature: "named", penName: "marrow", text: "marrow two words follow now friend", createdAt: "2026-06-10T09:59:00.000Z" },
        { handKey: "anon", signature: "anonymous", text: "quiet anonymous words arrive here", createdAt: "2026-06-10T10:00:00.000Z" },
      ],
    });
    await seedHandLink(threadId, hands.get("viewer") as string, viewer.userId, 1);
    await seedHandLink(threadId, hands.get("named") as string, named.userId, 2);
    await seedHandLink(threadId, hands.get("anon") as string, anon.userId, 3);
    await seedAuthorLink(stitchIds[1] as string, named.userId);
    await seedMarker(viewer.userId, threadId, stitchIds[0] as string, 1);

    const heldPoll = await poll(viewer, HELD);
    const heldHead = heldPoll.yourMove.find((h) => h.threadId === threadId);
    expect(heldHead).toMatchObject({
      stitchId: stitchIds[1],
      actorPenName: "marrow",
      stitchLead: "marrow two words follow now friend",
      threadLabel: openingWords(openingText),
      colorSeq: 2,
      createdAt: "2026-06-10T09:59:00.000Z",
    });

    const released = await poll(viewer, RELEASED);
    const head = released.yourMove.find((h) => h.threadId === threadId);
    expect(head).toMatchObject({
      stitchId: stitchIds[2],
      actorPenName: null,
      stitchLead: "quiet anonymous words arrive here",
      colorSeq: 3,
    });

    // Domain parity on the same fixture (all bucket-closed at RELEASED).
    const domainStitches: DomainStitch[] = [
      { id: stitchIds[0] as string, threadId, parentStitchId: null, hand: hands.get("viewer") as string, signature: "anonymous", penName: null, isMine: true, text: openingText, createdAt: "2026-06-10T08:00:00.000Z" },
      { id: stitchIds[1] as string, threadId, parentStitchId: stitchIds[0] as string, hand: hands.get("named") as string, signature: "named", penName: "marrow", isMine: false, text: "marrow two words follow now friend", createdAt: "2026-06-10T09:59:00.000Z" },
      { id: stitchIds[2] as string, threadId, parentStitchId: stitchIds[1] as string, hand: hands.get("anon") as string, signature: "anonymous", penName: null, isMine: false, text: "quiet anonymous words arrive here", createdAt: "2026-06-10T10:00:00.000Z" },
    ];
    const domainThread: DomainThread = {
      id: threadId, form: "fragment", title: null, seed: null, tags: [],
      lang: "en", dailyLineId: null, dailyLineHead: null,
      createdAt: "2026-06-10T08:00:00.000Z", knottedAt: null,
      keptByMe: false, stitches: domainStitches,
      strands: [{ endStitchId: stitchIds[2] as string, length: 3, knotted: false }],
    };
    const domainMe: DomainMe = {
      id: viewer.userId, penName: "move viewer", claimed: true,
      keptDates: [], spoolByUnit: { word: 0, char: 0 }, wordsUsedToday: 0,
      lastSignature: null, following: [], keeps: [], readLanguages: [],
      blockedHands: [],
      lastReadStitchIds: { [threadId]: stitchIds[0] as string },
    };
    const unseen = unseenStitches(domainThread, domainMe);
    expect(unseen[unseen.length - 1]?.id).toBe(head?.stitchId);
  });

  it("your-move: thread drops out while sole unseen stitch is held; blocked hands never count", async () => {
    const viewer = await seedWriter("drop viewer");
    const other = await seedWriter("drop other");
    const heldOnly = await seedThread({
      stitches: [
        { handKey: "viewer", signature: "anonymous", text: "my opening here now", createdAt: "2026-06-10T08:00:00.000Z" },
        { handKey: "other", signature: "named", penName: "drop other", text: "only fresh words arrive", createdAt: "2026-06-10T10:00:00.000Z" },
      ],
    });
    await seedHandLink(heldOnly.threadId, heldOnly.hands.get("viewer") as string, viewer.userId, 1);
    await seedHandLink(heldOnly.threadId, heldOnly.hands.get("other") as string, other.userId, 2);
    await seedMarker(viewer.userId, heldOnly.threadId, heldOnly.stitchIds[0] as string, 1);

    const blockedThread = await seedThread({
      stitches: [
        { handKey: "viewer", signature: "anonymous", text: "my other opening here", createdAt: "2026-06-10T08:00:00.000Z" },
        { handKey: "other", signature: "named", penName: "drop other", text: "blocked hand words here", createdAt: "2026-06-10T09:00:00.000Z" },
      ],
    });
    await seedHandLink(blockedThread.threadId, blockedThread.hands.get("viewer") as string, viewer.userId, 1);
    await seedHandLink(blockedThread.threadId, blockedThread.hands.get("other") as string, other.userId, 2);
    await seedMarker(viewer.userId, blockedThread.threadId, blockedThread.stitchIds[0] as string, 1);
    await seedBlock(viewer.userId, blockedThread.threadId, blockedThread.hands.get("other") as string);

    const heldPoll = await poll(viewer, HELD);
    expect(heldPoll.yourMove.map((h) => h.threadId)).not.toContain(heldOnly.threadId);
    expect(heldPoll.yourMove.map((h) => h.threadId)).not.toContain(blockedThread.threadId);

    const released = await poll(viewer, RELEASED);
    expect(released.yourMove.map((h) => h.threadId)).toContain(heldOnly.threadId);
    expect(released.yourMove.map((h) => h.threadId)).not.toContain(blockedThread.threadId);
  });

  it("stitched rows for hidden or viewer-blocked stitches lose actor and lead (no fallback quote)", async () => {
    const viewer = await seedWriter("bell viewer");
    const blockedPen = await seedWriter("blocked pen");
    const hiddenPen = await seedWriter("hidden pen");
    const { threadId, stitchIds, hands } = await seedThread({
      title: "bell thread",
      stitches: [
        { handKey: "viewer", signature: "anonymous", text: "my opening bell words", createdAt: "2026-06-10T08:00:00.000Z" },
        { handKey: "blocked", signature: "named", penName: "blocked pen", text: "secret blocked words here now friend", createdAt: "2026-06-10T09:00:00.000Z" },
        { handKey: "hidden", signature: "named", penName: "hidden pen", text: "hidden stitch words follow here now", createdAt: "2026-06-10T09:30:00.000Z", hiddenAt: "2026-06-10T09:45:00.000Z" },
      ],
    });
    await seedHandLink(threadId, hands.get("viewer") as string, viewer.userId, 1);
    await seedHandLink(threadId, hands.get("blocked") as string, blockedPen.userId, 2);
    await seedHandLink(threadId, hands.get("hidden") as string, hiddenPen.userId, 3);
    await seedBlock(viewer.userId, threadId, hands.get("blocked") as string);

    await seedNotification({
      recipientId: viewer.userId, kind: "stitched", threadId,
      stitchId: stitchIds[1] as string, actorPenName: "blocked pen",
      stitchLead: "secret blocked words here now friend",
      threadLabel: "bell thread", colorSeq: 2,
      createdAt: "2026-06-10T09:00:00.000Z",
    });
    await seedNotification({
      recipientId: viewer.userId, kind: "stitched", threadId,
      stitchId: stitchIds[2] as string, actorPenName: "hidden pen",
      stitchLead: "hidden stitch words follow here now",
      threadLabel: "bell thread", colorSeq: 3,
      createdAt: "2026-06-10T09:30:00.000Z",
    });

    const result = await poll(viewer, RELEASED);
    expect(result.notifications).toHaveLength(2);
    for (const row of result.notifications) {
      expect(row.actorPenName).toBeNull();
      expect(row.stitchLead).toBeNull();
      expect(row.colorSeq).toBeNull();
    }
  });

  it("invited pass-through: stamped null stays null, stamped name stays named (F12)", async () => {
    const viewer = await seedWriter("invite viewer");
    const anonThread = await seedThread({
      stitches: [
        { handKey: "o", signature: "anonymous", text: "anon invite thread opening", createdAt: "2026-06-10T08:00:00.000Z" },
      ],
    });
    const namedThread = await seedThread({
      title: "named invite thread",
      stitches: [
        { handKey: "o", signature: "named", penName: "inviter pen", text: "named invite thread opening words", createdAt: "2026-06-10T08:00:00.000Z" },
      ],
    });
    await seedNotification({
      recipientId: viewer.userId, kind: "invited", threadId: anonThread.threadId,
      actorPenName: null, threadLabel: "anon invite thread",
      createdAt: "2026-06-10T09:00:00.000Z",
    });
    await seedNotification({
      recipientId: viewer.userId, kind: "invited", threadId: namedThread.threadId,
      actorPenName: "inviter pen", threadLabel: "named invite thread",
      createdAt: "2026-06-10T09:00:00.000Z",
    });
    const result = await poll(viewer, RELEASED);
    const byThread = new Map(result.notifications.map((n) => [n.threadId, n]));
    expect(byThread.get(anonThread.threadId)?.actorPenName).toBeNull();
    expect(byThread.get(namedThread.threadId)?.actorPenName).toBe("inviter pen");
  });

  it("unstamped thread_label falls back to title ?? opening words at poll", async () => {
    const viewer = await seedWriter("label viewer");
    const titled = await seedThread({
      title: "titled thread",
      stitches: [
        { handKey: "o", signature: "named", penName: "label pen", text: "opening words of titled thread here", createdAt: "2026-06-10T08:00:00.000Z" },
      ],
    });
    const untitled = await seedThread({
      stitches: [
        { handKey: "o", signature: "named", penName: "label pen", text: "opening words without a title follow on", createdAt: "2026-06-10T08:00:00.000Z" },
      ],
    });
    await seedNotification({
      recipientId: viewer.userId, kind: "knotted", threadId: titled.threadId,
      threadLabel: null, createdAt: "2026-06-10T09:00:00.000Z",
    });
    await seedNotification({
      recipientId: viewer.userId, kind: "knotted", threadId: untitled.threadId,
      threadLabel: null, createdAt: "2026-06-10T09:00:00.000Z",
    });
    const result = await poll(viewer, RELEASED);
    const byThread = new Map(result.notifications.map((n) => [n.threadId, n]));
    expect(byThread.get(titled.threadId)?.threadLabel).toBe("titled thread");
    expect(byThread.get(untitled.threadId)?.threadLabel).toBe(
      openingWords("opening words without a title follow on"),
    );
  });

  it("05-style fan-out in-tx: double fan-out inserts one row per kind; poll returns each once", async () => {
    const author = await seedWriter("fanout author");
    const viewer = await seedWriter("fanout viewer");
    const openingText = "fanout opening words for the thread here";
    const stitchText = "fanout stitch words from the author now";
    const { threadId, stitchIds, hands } = await seedThread({
      stitches: [
        { handKey: "viewer", signature: "anonymous", text: openingText, createdAt: "2026-06-10T08:00:00.000Z" },
        { handKey: "author", signature: "named", penName: "fanout author", text: stitchText, createdAt: "2026-06-10T08:30:00.000Z" },
      ],
    });
    const viewerHand = hands.get("viewer") as string;
    const authorHand = hands.get("author") as string;
    await seedHandLink(threadId, viewerHand, viewer.userId, 1);
    await seedHandLink(threadId, authorHand, author.userId, 2);
    await seedAuthorLink(stitchIds[1] as string, author.userId);
    const colorSeq = colorSeqForHand([viewerHand, authorHand], authorHand);
    expect(colorSeq).toBe(2);
    const lead = quoteLead(stitchText, 6).text;
    const label = threadLabel(null, openingText);

    const fanout = async (kind: "stitched" | "knotted"): Promise<number> => {
      return runtime().sql.begin(async (tx) => {
        await setWriterGuc(tx, author.sessionHash);
        const rows = (await tx`
          select restricted.fanout_stitch_notifications(
            ${threadId}, ${kind},
            ${kind === "stitched" ? (stitchIds[1] as string) : null},
            ${kind === "stitched" ? authorHand : null},
            ${kind === "stitched" ? colorSeq : null}) as inserted`) as unknown as {
          inserted: number;
        }[];
        if (kind === "stitched") {
          await tx`
            update notifications
            set stitch_lead = ${lead}, thread_label = ${label}
            where stitch_id = ${stitchIds[1] as string} and kind = 'stitched'`;
        } else {
          await tx`
            update notifications set thread_label = ${label}
            where thread_id = ${threadId} and kind = 'knotted'`;
        }
        return Number(rows[0]?.inserted ?? 0);
      }) as unknown as Promise<number>;
    };

    expect(await fanout("stitched")).toBe(1);
    expect(await fanout("stitched")).toBe(0);
    expect(await fanout("knotted")).toBe(1);
    expect(await fanout("knotted")).toBe(0);

    // Fan-out rows carry the real wall-clock minute; poll one minute on.
    const soon = new Date(Date.now() + 120_000).toISOString();
    const result = await poll(viewer, soon);
    const mine = result.notifications.filter((n) => n.threadId === threadId);
    expect(mine.map((n) => n.kind).sort()).toEqual(["knotted", "stitched"]);
    expect(mine.find((n) => n.kind === "stitched")).toMatchObject({
      actorPenName: "fanout author",
      stitchLead: lead,
      threadLabel: label,
      colorSeq: 2,
    });
    expect(mine.find((n) => n.kind === "knotted")).toMatchObject({
      actorPenName: null,
      stitchLead: null,
      colorSeq: null,
      threadLabel: label,
    });
    // The author themself receives nothing for their own stitch.
    const authorPoll = await poll(author, soon);
    expect(
      authorPoll.notifications.filter((n) => n.threadId === threadId),
    ).toEqual([]);
  });

  it("real 05 publish fan-out: stamped rows poll quote-ready once, replay adds none", async () => {
    // Wave-2b integration: plan 05's publish transaction (not seeded
    // rows) stamps the fan-out; poll must return those exact stamps
    // after the minute bucket releases, and a mutation replay must
    // not fan out twice.
    const opener = await seedWriter("fanout opener");
    const replier = await seedWriter("fanout replier");
    const sql = runtime().sql;
    const asWriter = (w: Writer, nowIso: string) => ({
      sql,
      writer: { userId: w.userId, sessionTokenHash: w.sessionHash },
      now: new Date(nowIso),
    });
    const openingText = "alpha  bravo charlie delta echo foxtrot. golf hotel";
    const thread = await openThreadCore(
      {
        form: "fragment",
        title: null,
        text: openingText,
        signature: "named",
        useSeed: false,
        tags: [],
        clientMutationId: randomUUID(),
      },
      asWriter(opener, "2026-06-10T13:00:00.000Z"),
    );
    createdThreadIds.push(thread.id);

    const replyText = "quiet reply follows the opening words here now";
    const mutationId = randomUUID();
    const stitch = await addStitchCore(
      {
        threadId: thread.id,
        text: replyText,
        signature: "named",
        clientMutationId: mutationId,
      },
      asWriter(replier, "2026-06-10T13:00:00.000Z"),
    );
    const replay = await addStitchCore(
      {
        threadId: thread.id,
        text: replyText,
        signature: "named",
        clientMutationId: mutationId,
      },
      asWriter(replier, "2026-06-10T13:00:00.000Z"),
    );
    expect(replay.id).toBe(stitch.id);

    // One hand keeps one signature per thread (plan 05), so the
    // anonymous reply comes from a third writer's hand.
    const signer = await seedWriter("fanout signer");
    const anonText = "an unsigned follow from a quiet hand";
    const anonStitch = await addStitchCore(
      {
        threadId: thread.id,
        text: anonText,
        signature: "anonymous",
        clientMutationId: randomUUID(),
      },
      asWriter(signer, "2026-06-10T13:00:00.000Z"),
    );
    // Shared-DB isolation: publishes sit after plan 06's golden
    // bucket start (2026-06-10T12:00Z); last_stitch_at past the
    // golden LATER (2026-06-20) keeps this thread out of golden
    // open-feed candidates (plan 19 isolation revision); poll
    // counts real stitch rows, never the column.
    await owner().sql`
      update threads set last_stitch_at = '2026-06-21T09:00:00Z' where id = ${thread.id}`;

    // Fan-out rows carry the DB wall-clock minute (the definer stamps
    // them inside SQL), so poll two minutes of real time on, exactly
    // like the 05-style seeded test above. Bucket holding itself is
    // proven by the seeded per-kind boundary cases.
    const soon = new Date(Date.now() + 120_000).toISOString();
    const openerPoll = await poll(opener, soon);
    const openerRows = openerPoll.notifications.filter(
      (n) => n.threadId === thread.id,
    );
    // One row per prior participant per stitch: the named reply and
    // the anonymous reply (replay added none).
    expect(openerRows).toHaveLength(2);
    expect(openerRows.find((n) => n.stitchId === stitch.id)).toMatchObject({
      kind: "stitched",
      actorPenName: replier.penName,
      stitchLead: "quiet reply follows the opening words",
      threadLabel: threadLabel(null, openingText),
      colorSeq: 2,
    });
    expect(openerRows.find((n) => n.stitchId === anonStitch.id)).toMatchObject({
      kind: "stitched",
      actorPenName: null,
      stitchLead: quoteLead(anonText, 6).text,
      threadLabel: threadLabel(null, openingText),
      colorSeq: 3,
    });

    const replierPoll = await poll(replier, soon);
    const replierRows = replierPoll.notifications.filter(
      (n) => n.threadId === thread.id,
    );
    expect(replierRows).toHaveLength(1);
    expect(replierRows[0]).toMatchObject({
      kind: "stitched",
      actorPenName: null,
      stitchId: anonStitch.id,
      stitchLead: quoteLead(anonText, 6).text,
      threadLabel: threadLabel(null, openingText),
      colorSeq: 3,
    });
  });

  it("route core against the real poll: 200 shape + exact headers, signed-out 401", async () => {
    const viewer = await seedWriter("route viewer");
    const { threadId, stitchIds } = await seedThread({
      title: "route thread",
      stitches: [
        { handKey: "o", signature: "named", penName: "route pen", text: "route thread stitch words", createdAt: "2026-06-10T09:00:00.000Z" },
      ],
    });
    await seedNotification({
      recipientId: viewer.userId, kind: "stitched", threadId,
      stitchId: stitchIds[0] as string, actorPenName: "route pen",
      stitchLead: "route thread stitch words", threadLabel: "route thread",
      colorSeq: 1, createdAt: "2026-06-10T09:00:00.000Z",
    });
    const loadPoll = (input: {
      userId: string;
      sessionTokenHash: string;
      cursor: string | null;
      limit: number;
    }) =>
      getPoll(
        { sql: runtime().sql, now: new Date(RELEASED) },
        input,
      );

    const ok = await handlePoll(
      new Request("http://localhost/api/poll?limit=10"),
      {
        resolveSession: async () => ({
          userId: viewer.userId,
          sessionTokenHash: viewer.sessionHash,
        }),
        loadPoll,
      },
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe(
      "private, no-cache, no-store",
    );
    expect(ok.headers.get("vary")).toBe("Cookie");
    const body = (await ok.json()) as PollResponse;
    expect(body.notifications).toHaveLength(1);
    expect(body.unreadCount).toBe(1);
    expect(Object.keys(body).sort()).toEqual(
      ["cursor", "nextCursor", "notifications", "unreadCount", "yourMove"].sort(),
    );

    const denied = await handlePoll(new Request("http://localhost/api/poll"), {
      resolveSession: async () => null,
      loadPoll,
    });
    expect(denied.status).toBe(401);
    expect(denied.headers.get("cache-control")).toBe(
      "private, no-cache, no-store",
    );
    expect(denied.headers.get("vary")).toBe("Cookie");
  });
});
