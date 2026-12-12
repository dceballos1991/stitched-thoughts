import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { afterAll, describe, expect, it, vi } from "vitest";
import { countForText, penNameSkeleton } from "@/domain/rules";
import { StitchedError } from "@/data/errors";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { signedOutViewer, assembleFeedCards, type Viewer } from "@/lib/reads/serialize";
import {
  loadPublicThreadBodyUncached,
} from "@/lib/reads/thread-body";
import { getThreadOverlay } from "@/lib/reads/overlay";
import { getWriterProfilePage } from "@/lib/reads/profile";
import { clearHandMarkForWriter, insertHandMarkVersion, HANDMARK_SETS_PER_DAY } from "@/lib/handmarks/service";
import { handlePoll } from "@/app/api/poll/route";
import { GET as healthGet } from "@/app/api/health/route";
import { GET as statsCronGet } from "@/app/api/cron/stats/route";
import { openThreadCore } from "@/lib/writes/open-thread";
import { addStitchCore, type WriteDeps } from "@/lib/writes/stitch";
import { knotCore } from "@/lib/writes/knot";
import nextConfig from "../../next.config";

// Plan 17 case 4 (cache cross-viewer, E33/S16/R10) + case 9 transport
// arms (S18/S29/S36): the shared body carries no viewer fields, the
// per-request overlay never leaks across viewers, read-your-own-writes
// holds, R10 blocked-text presence is ACCEPTED by decision (asserted
// as the spec, never filed as a regression), clear-mark nulls strokes,
// hidden threads read not-found at the loader, no OG route exists in
// v1 (R4), and public colour parity holds (S32).
const recentAuthStub = vi.hoisted(() => ({
  current: null as { userId: string; sessionTokenHash: string } | StitchedError | null,
}));
vi.mock("@/lib/auth/recent-auth", () => ({
  requireRecentAuth: async () => {
    const current = recentAuthStub.current;
    if (current instanceof StitchedError) throw current;
    if (current === null) throw new StitchedError("signed-out");
    return {
      userId: current.userId,
      sessionTokenHash: current.sessionTokenHash,
      sessionCreatedAt: new Date(),
      sessionExpiresAt: new Date(Date.now() + 86_400_000),
    };
  },
}));
import { GET as exportGet } from "@/app/api/me/export/route";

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
const LATER = new Date("2026-06-20T12:00:00.000Z");
function readDeps(now: Date = LATER) {
  return { sql: runtime().sql, now };
}
afterAll(async () => {
  await runtimeClient?.sql.end({ timeout: 2 }).catch(() => undefined);
  await ownerClient?.sql.end({ timeout: 2 }).catch(() => undefined);
});
function uniq(): string {
  return randomUUID().replace(/-/g, "").slice(0, 10);
}
function minuteIso(d: Date): string {
  return new Date(Math.floor(d.getTime() / 60_000) * 60_000).toISOString();
}

type SeededWriter = {
  userId: string; penName: string; sessionHash: string;
  viewer: Viewer; writeDeps: WriteDeps;
};
async function seedWriter(opts: { penName?: string } = {}): Promise<SeededWriter> {
  const sql = owner().sql;
  const userId = `u-${randomUUID()}`;
  const penName = opts.penName ?? `pen${uniq()}`;
  const sessionHash = createHash("sha256").update(randomUUID()).digest("hex");
  await sql`
    insert into "user" (id, name, email)
    values (${userId}, ${"Writer"}, ${`w-${randomUUID()}@example.test`})`;
  await sql`
    insert into "session" (id, user_id, token, expires_at, created_at)
    values (${`s-${randomUUID()}`}, ${userId}, ${sessionHash},
      now() + interval '30 days', date_trunc('minute', now()))`;
  await sql`
    insert into writer_profiles
      (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
       timezone, status, role, terms_version, age_attested_at)
    values (${userId}, ${penName}, ${penNameSkeleton(penName)},
      ${["en"]}, null, 'UTC', 'active', 'writer', 'v1',
      date_trunc('minute', now()))`;
  return {
    userId, penName, sessionHash,
    viewer: {
      kind: "signed-in", userId, sessionTokenHash: sessionHash,
      penName, claimed: true, readLanguages: ["en"],
    },
    writeDeps: {
      sql: runtime().sql,
      writer: { userId, sessionTokenHash: sessionHash },
      invalidateThreads: () => undefined,
      invalidateWriter: () => undefined,
      trackAggregate: async () => undefined,
    },
  };
}

type StitchSeed = {
  handKey: string; signature: "named" | "anonymous";
  penName?: string | null; text: string; createdAt: string;
  handMarkId?: string | null; hiddenAt?: string | null;
};
async function seedThread(opts: {
  stitches: StitchSeed[];
}): Promise<{ threadId: string; stitchIds: string[]; hands: Map<string, string> }> {
  const sql = owner().sql;
  const threadId = randomUUID();
  const hands = new Map<string, string>();
  for (const s of opts.stitches) if (!hands.has(s.handKey)) hands.set(s.handKey, randomUUID());
  const openerHand = hands.get(opts.stitches[0]?.handKey ?? "opener") ?? randomUUID();
  await sql`
    insert into threads (id, form, title, lang, seed_word, opener_hand_id)
    values (${threadId}, 'fragment', null, 'en', null, ${openerHand})`;
  const stitchIds: string[] = [];
  let wordTotal = 0; let charTotal = 0;
  let lastAt = opts.stitches[0]?.createdAt ?? "2026-06-09T09:00:00.000Z";
  for (const [index, stitch] of opts.stitches.entries()) {
    const counted = countForText(stitch.text);
    if (counted.unit === "word") wordTotal += counted.units; else charTotal += counted.units;
    if (new Date(stitch.createdAt).getTime() > new Date(lastAt).getTime()) lastAt = stitch.createdAt;
    const stitchId = randomUUID();
    stitchIds.push(stitchId);
    await sql`
      insert into stitches
        (id, thread_id, hand_id, parent_stitch_id, seq, signature,
         display_pen_name, hand_mark_id, text, word_count, grapheme_count,
         count_unit, created_at, hidden_at)
      values (${stitchId}, ${threadId}, ${hands.get(stitch.handKey) ?? openerHand},
        ${index === 0 ? null : stitchIds[index - 1]}, ${index + 1},
        ${stitch.signature},
        ${stitch.signature === "named" ? (stitch.penName ?? null) : null},
        ${stitch.signature === "named" ? (stitch.handMarkId ?? null) : null},
        ${stitch.text},
        ${counted.unit === "word" ? counted.units : 0},
        ${counted.graphemes}, ${counted.unit}, ${stitch.createdAt}, ${stitch.hiddenAt ?? null})`;
  }
  await sql`
    update threads set stitch_count = 8, rank_dirty = false, word_count = ${wordTotal},
      char_count = ${charTotal}, last_stitch_at = greatest(${lastAt}::timestamptz, '2026-06-21T09:00:00Z'::timestamptz),
      created_at = ${opts.stitches[0]?.createdAt ?? lastAt}
    where id = ${threadId}`;
  return { threadId, stitchIds, hands };
}

async function seedMark(userId: string): Promise<string> {
  const sql = owner().sql;
  const id = randomUUID();
  await sql`
    insert into hand_marks (id, user_id, version, width, height, strokes, deleted_at)
    values (${id}, ${userId},
      (select coalesce(max(version), 0) + 1 from hand_marks where user_id = ${userId}),
      10, 10, ${JSON.stringify([[0, 0, 10, 0, 10, 10, 0, 10]])}::jsonb, null)`;
  await sql`
    update writer_profiles set current_hand_mark_id = ${id} where user_id = ${userId}`;
  return id;
}

describeDb("plan 17 case 4 cache/overlay + case 9 transport (integration)", () => {
  it("case 4: warm body as A serves B only B's overlay; body carries no viewer fields", async () => {
    const a = await seedWriter({ penName: `vwa${uniq()}` });
    const b = await seedWriter({ penName: `vwb${uniq()}` });
    const seeded = await seedThread({
      stitches: [
        {
          handKey: "ahand", signature: "named", penName: a.penName,
          text: "alpha opening stitch words for overlay checks",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
        {
          handKey: "bhand", signature: "anonymous",
          text: "bravo anonymous reply words for overlay checks",
          createdAt: "2026-06-11T09:00:00.000Z",
        },
      ],
    });
    const handA = seeded.hands.get("ahand");
    const handB = seeded.hands.get("bhand");
    if (!handA || !handB) throw new Error("seed hands missing");
    await owner().sql`
      insert into restricted.hand_links (thread_id, hand_id, writer_id, first_seq, color_idx)
      values (${seeded.threadId}, ${handA}, ${a.userId}, 1, 0),
             (${seeded.threadId}, ${handB}, ${b.userId}, 2, 1)
      on conflict do nothing`;
    await owner().sql`
      insert into keeps (user_id, thread_id) values (${a.userId}, ${seeded.threadId})
      on conflict do nothing`;
    const body = await loadPublicThreadBodyUncached(seeded.threadId, readDeps());
    expect(body).not.toBeNull();
    if (!body) throw new Error("body missing");
    // The shared body is viewer-independent by construction (D-35).
    expect(JSON.stringify(body)).not.toContain("isMine");
    expect(JSON.stringify(body)).not.toContain("keptByMe");
    const asA = await getThreadOverlay(a.viewer, body, readDeps());
    const asB = await getThreadOverlay(b.viewer, body, readDeps());
    expect(asA.stitches.map((s) => s.isMine)).toEqual([true, false]);
    expect(asB.stitches.map((s) => s.isMine)).toEqual([false, true]);
    expect(asA.keptByMe).toBe(true);
    expect(asB.keptByMe).toBe(false);
    const signedOut = await getThreadOverlay(signedOutViewer(), body, readDeps());
    expect(signedOut.stitches.every((s) => !s.isMine)).toBe(true);
    expect(signedOut.keptByMe).toBe(false);
  });

  it("case 4/E33: publish then immediate re-read shows own stitch; knot shows knotted at once", async () => {
    const writer = await seedWriter({ penName: `ryw${uniq()}` });
    const other = await seedWriter({ penName: `ryw2${uniq()}` });
    const opened = await openThreadCore(
      {
        form: "fragment", title: null,
        text: `read your own writes opening ${uniq()}`,
        signature: "anonymous", useSeed: false, tags: [],
        clientMutationId: `rt17-${randomUUID()}`,
      },
      writer.writeDeps,
    );
    const afterOpen = await loadPublicThreadBodyUncached(opened.id, readDeps(new Date()));
    expect(afterOpen?.stitches).toHaveLength(1);
    expect(afterOpen?.knottedAt).toBeNull();
    await addStitchCore(
      {
        threadId: opened.id, text: "second stitch arrives right away here",
        signature: "named", clientMutationId: `rt17-${randomUUID()}`,
      },
      other.writeDeps,
    );
    await addStitchCore(
      {
        threadId: opened.id, text: "third stitch ties the count up now",
        signature: "anonymous", clientMutationId: `rt17-${randomUUID()}`,
      },
      writer.writeDeps,
    );
    const afterStitches = await loadPublicThreadBodyUncached(opened.id, readDeps(new Date()));
    expect(afterStitches?.stitches).toHaveLength(3);
    await knotCore(opened.id, writer.writeDeps);
    const afterKnot = await loadPublicThreadBodyUncached(opened.id, readDeps(new Date()));
    expect(afterKnot?.knottedAt).not.toBeNull();
  });

  it("case 4/R10 ACCEPTED: raw body contains blocked text by decision; feed projection excludes it", async () => {
    const blocker = await seedWriter({ penName: `r10blk${uniq()}` });
    const blockedText = `blocked words ${uniq()} must stay in payload`;
    const seeded = await seedThread({
      stitches: [
        {
          handKey: "opener", signature: "anonymous",
          text: "a neutral opening above the blocked reply",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
        {
          handKey: "blockedhand", signature: "anonymous", text: blockedText,
          createdAt: "2026-06-11T09:00:00.000Z",
        },
      ],
    });
    const blockedHand = seeded.hands.get("blockedhand");
    if (!blockedHand) throw new Error("seed hand missing");
    await owner().sql`
      insert into thread_blocks (blocker_id, thread_id, hand_id)
      values (${blocker.userId}, ${seeded.threadId}, ${blockedHand})`;
    // Accepted per R10/D-10: the thread payload ships blocked text by
    // design ("hidden in your reading", not withheld). Asserted here
    // as the recorded decision — never a regression (case 16 register).
    const body = await loadPublicThreadBodyUncached(seeded.threadId, readDeps());
    expect(body?.stitches.map((s) => s.text)).toContain(blockedText);
    // The per-viewer feed projection DOES exclude blocked stitches.
    const cards = await assembleFeedCards([seeded.threadId], blocker.viewer, readDeps());
    expect(cards).toHaveLength(1);
    expect(JSON.stringify(cards[0]?.visibleStitches ?? [])).not.toContain(blockedText);
    expect(cards[0]?.visibleStitches).toHaveLength(1);
  });

  it("case 4/S16: clear-mark nulls pins and strokes; re-reads show no mark", async () => {
    const writer = await seedWriter({ penName: `clearmk${uniq()}` });
    const markId = await seedMark(writer.userId);
    const seeded = await seedThread({
      stitches: [{
        handKey: "opener", signature: "named", penName: writer.penName,
        text: "a pinned opening stitch for clear checks today",
        createdAt: "2026-06-10T09:00:00.000Z", handMarkId: markId,
      }],
    });
    const before = await loadPublicThreadBodyUncached(seeded.threadId, readDeps());
    expect(before?.stitches[0]?.handMarkId).toBe(markId);
    await runtime().sql.begin(async (tx) => {
      await clearHandMarkForWriter(tx, { userId: writer.userId, now: new Date() });
    });
    const markRows = (await owner().sql`
      select strokes, deleted_at from hand_marks where id = ${markId}`) as unknown as {
      strokes: unknown; deleted_at: unknown;
    }[];
    expect(markRows[0]?.strokes).toBeNull();
    expect(markRows[0]?.deleted_at).not.toBeNull();
    const after = await loadPublicThreadBodyUncached(seeded.threadId, readDeps());
    expect(after?.stitches[0]?.handMarkId).toBeNull();
    const pinRows = (await owner().sql`
      select hand_mark_id from stitches where id = ${seeded.stitchIds[0]}`) as unknown as {
      hand_mark_id: string | null;
    }[];
    expect(pinRows[0]?.hand_mark_id).toBeNull();
    const profile = await getWriterProfilePage(writer.penName, signedOutViewer(), undefined, readDeps());
    expect(profile.profile?.handMark).toBeNull();
  });

  it("case 4/E5: hidden opening reads not-found at the loader; hidden reply leaves body and lastSnippet", async () => {
    const hiddenStamp = minuteIso(new Date());
    const threadA = await seedThread({
      stitches: [
        {
          handKey: "opener", signature: "anonymous",
          text: "secret opening that gets hidden entirely now",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
        {
          handKey: "other", signature: "anonymous",
          text: "a reply that must never serve either here",
          createdAt: "2026-06-11T09:00:00.000Z",
        },
      ],
    });
    // Mirror plan 10's opening hide: both hidden_at columns in one act.
    await owner().sql`
      update stitches set hidden_at = ${hiddenStamp}::timestamptz
      where id = ${threadA.stitchIds[0]}`;
    await owner().sql`
      update threads set hidden_at = ${hiddenStamp}::timestamptz
      where id = ${threadA.threadId}`;
    expect(await loadPublicThreadBodyUncached(threadA.threadId, readDeps())).toBeNull();
    const threadB = await seedThread({
      stitches: [
        {
          handKey: "opener", signature: "anonymous",
          text: "visible opening line for snippet checks here",
          createdAt: "2026-06-10T09:00:00.000Z",
        },
        {
          handKey: "mid", signature: "anonymous",
          text: "middle stitch that will be hidden away now",
          createdAt: "2026-06-11T09:00:00.000Z",
        },
        {
          handKey: "last", signature: "anonymous",
          text: "final visible stitch words for the snippet",
          createdAt: "2026-06-12T09:00:00.000Z",
        },
      ],
    });
    await owner().sql`
      update stitches set hidden_at = ${hiddenStamp}::timestamptz
      where id = ${threadB.stitchIds[1]}`;
    const bodyB = await loadPublicThreadBodyUncached(threadB.threadId, readDeps());
    expect(bodyB?.stitches.map((s) => s.text)).toEqual([
      "visible opening line for snippet checks here",
      "final visible stitch words for the snippet",
    ]);
    const cards = await assembleFeedCards([threadB.threadId], signedOutViewer(), readDeps());
    expect(cards[0]?.lastSnippet).toContain("final visible stitch");
    expect(cards[0]?.lastSnippet).not.toContain("middle stitch");
  });

  it("case 4/R4: no OG image route is registered in v1; colour parity and mark cap hold (S32/S33)", async () => {
    expect(existsSync("src/app/api/share")).toBe(false);
    const apiDirs = readdirSync("src/app/api");
    expect(apiDirs).not.toContain("share");
    // S32: publish-created hands store color_idx by first appearance;
    // the public derivation (rank of min seq mod 6) must agree.
    const w1 = await seedWriter({ penName: `col1${uniq()}` });
    const w2 = await seedWriter({ penName: `col2${uniq()}` });
    const w3 = await seedWriter({ penName: `col3${uniq()}` });
    const opened = await openThreadCore(
      {
        form: "fragment", title: null, text: "colour parity opening stitch here",
        signature: "anonymous", useSeed: false, tags: [],
        clientMutationId: `rt17-${randomUUID()}`,
      },
      w1.writeDeps,
    );
    await addStitchCore(
      {
        threadId: opened.id, text: "colour parity second stitch here",
        signature: "anonymous", clientMutationId: `rt17-${randomUUID()}`,
      },
      w2.writeDeps,
    );
    await addStitchCore(
      {
        threadId: opened.id, text: "colour parity third stitch here now",
        signature: "named", clientMutationId: `rt17-${randomUUID()}`,
      },
      w3.writeDeps,
    );
    const body = await loadPublicThreadBodyUncached(opened.id, readDeps(new Date()));
    const firstSeqByHand = new Map<string, number>();
    body?.stitches.forEach((s, i) => {
      if (!firstSeqByHand.has(s.hand)) firstSeqByHand.set(s.hand, i);
    });
    const publicRank = [...firstSeqByHand.entries()]
      .sort((a, b) => a[1] - b[1])
      .map(([hand], rank) => [hand, rank % 6] as const);
    const stored = (await owner().sql`
      select hand_id, color_idx from restricted.hand_links
      where thread_id = ${opened.id}`) as unknown as { hand_id: string; color_idx: number }[];
    expect(stored).toHaveLength(3);
    for (const [hand, rank] of publicRank) {
      expect(stored.find((r) => r.hand_id === hand)?.color_idx).toBe(rank);
    }
    // S33: versions/day cap asserted at plan 11's config number.
    expect(HANDMARK_SETS_PER_DAY).toBe(10);
    const capped = await seedWriter({ penName: `capmk${uniq()}` });
    const mark = { width: 10, height: 10, strokes: [[0, 0, 10, 0, 10, 10, 0, 10]] };
    await runtime().sql.begin(async (tx) => {
      for (let i = 0; i < HANDMARK_SETS_PER_DAY; i += 1) {
        await insertHandMarkVersion(tx, { userId: capped.userId, mark, now: new Date() });
      }
    });
    await expect(
      runtime().sql.begin(async (tx) => {
        await insertHandMarkVersion(tx, { userId: capped.userId, mark, now: new Date() });
      }),
    ).rejects.toMatchObject({ code: "rate-limited" });
  });

  it("case 9: export route is recent-auth GET with no-store; poll/health/cron transport shapes hold", async () => {
    process.env.CRON_SECRET = "rt17-cron-secret-for-transport-checks";
    const writer = await seedWriter({ penName: `export${uniq()}` });
    // Stale recent-auth: denied, no body, still no-store.
    recentAuthStub.current = new StitchedError("not-allowed");
    const denied = await exportGet(new Request("http://127.0.0.1/api/me/export"));
    expect(denied.status).toBe(403);
    expect(denied.headers.get("cache-control")).toContain("no-store");
    expect((await denied.text())).not.toContain(writer.penName);
    // Signed-out: 401.
    recentAuthStub.current = null;
    const signedOut = await exportGet(new Request("http://127.0.0.1/api/me/export"));
    expect(signedOut.status).toBe(401);
    // Poll transport: no CORS wildcard, private cache headers (S35).
    const pollRes = await handlePoll(new Request("http://127.0.0.1/api/poll"), {
      resolveSession: async () => null,
      loadPoll: async () => {
        throw new Error("unreachable");
      },
    });
    expect(pollRes.status).toBe(401);
    expect(pollRes.headers.get("access-control-allow-origin")).toBeNull();
    expect(pollRes.headers.get("cache-control")).toBe("private, no-cache, no-store");
    expect(pollRes.headers.get("vary")).toContain("Cookie");
    // Health: public shape is exactly {ok, db}; detail needs the bearer.
    const pub = await healthGet(new Request("http://127.0.0.1/api/health"));
    expect(Object.keys(await pub.json()).sort()).toEqual(["db", "ok"]);
    const detailNoBearer = await healthGet(
      new Request("http://127.0.0.1/api/health?detail=jobs"),
    );
    expect(Object.keys(await detailNoBearer.json()).sort()).toEqual(["db", "ok"]);
    const detail = await healthGet(new Request("http://127.0.0.1/api/health?detail=jobs", {
      headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
    }));
    const detailBody = (await detail.json()) as { jobs?: { lastOkByJob: unknown } };
    expect(detailBody.jobs?.lastOkByJob).toBeTypeOf("object");
    // Cron: query-string secrets rejected; header bearer accepted shape.
    const querySecret = await statsCronGet(
      new Request(`http://127.0.0.1/api/cron/stats?secret=${process.env.CRON_SECRET}`, {
        headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
      }),
    );
    expect(querySecret.status).toBe(401);
    const noSecret = await statsCronGet(new Request("http://127.0.0.1/api/cron/stats"));
    expect(noSecret.status).toBe(401);
  });

  it("case 9/S36: next.config stamps /me private no-store, /search no-store+no-referrer, continue no-referrer", async () => {
    const routes = await nextConfig.headers?.();
    const bySource = new Map((routes ?? []).map((r) => [r.source, r.headers]));
    const has = (source: string, key: string, sub: string) =>
      bySource.get(source)?.some((h) => h.key === key && h.value.includes(sub)) ?? false;
    expect(has("/me", "Cache-Control", "no-store")).toBe(true);
    expect(has("/me", "Cache-Control", "private")).toBe(true);
    expect(has("/search", "Cache-Control", "no-store")).toBe(true);
    expect(has("/search", "Referrer-Policy", "no-referrer")).toBe(true);
    expect(has("/sign-in/continue", "Referrer-Policy", "no-referrer")).toBe(true);
  });
});
