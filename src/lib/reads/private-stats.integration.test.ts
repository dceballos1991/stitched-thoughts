import { createHash, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { countForText, penNameSkeleton } from "@/domain/rules";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { getPrivateStats } from "./private-stats";
import { signedOutViewer, type Viewer } from "./serialize";

// Wave 2 (W11) owner-only per-day record against local Postgres
// (plan 01 harness): named work by pen name, anonymous work only
// through the recent-auth definer, writer-local day bucketing via
// my_timezone(), and another writer's stitches never in the record.
// Seeds are written as the owner; the loader under test runs as
// app_runtime (harness DATABASE_URL), so definer grants and the
// GUC rule are exercised.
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

type SeededWriter = { userId: string; penName: string; viewer: Viewer };

async function seedWriter(
  opts: { timezone?: string; sessionAgeMinutes?: number } = {},
): Promise<SeededWriter> {
  const sql = owner().sql;
  const userId = `u-${randomUUID()}`;
  const sessionHash = createHash("sha256").update(randomUUID()).digest("hex");
  const penName = `pen ${randomUUID().slice(0, 8)}`;
  await sql`
    insert into "user" (id, name, email)
    values (${userId}, ${"Writer"}, ${`w-${randomUUID()}@example.test`})`;
  await sql`
    insert into "session" (id, user_id, token, expires_at, created_at)
    values (${`s-${randomUUID()}`}, ${userId}, ${sessionHash},
      now() + interval '30 days',
      date_trunc('minute', now() - (${opts.sessionAgeMinutes ?? 0}::int * interval '1 minute')))`;
  await sql`
    insert into writer_profiles
      (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
       timezone, status, role, terms_version, age_attested_at)
    values (${userId}, ${penName}, ${penNameSkeleton(penName)}, ${["en"]}, null,
      ${opts.timezone ?? "UTC"}, 'active', 'writer', 'v1',
      date_trunc('minute', now()))`;
  return {
    userId,
    penName,
    viewer: {
      kind: "signed-in",
      userId,
      sessionTokenHash: sessionHash,
      penName,
      claimed: true,
      readLanguages: ["en"],
    },
  };
}

type StitchSeed = {
  signature: "named" | "anonymous";
  penName?: string | null;
  text: string;
  createdAt: string;
};

async function seedThread(stitches: StitchSeed[]): Promise<string[]> {
  const sql = owner().sql;
  const threadId = randomUUID();
  const openerHand = randomUUID();
  await sql`
    insert into threads (id, form, title, lang, seed_word, opener_hand_id)
    values (${threadId}, 'fragment', null, 'en', null, ${openerHand})`;
  const stitchIds: string[] = [];
  let wordTotal = 0;
  let lastAt = stitches[0]?.createdAt ?? "2026-06-09T09:00:00.000Z";
  for (const [index, stitch] of stitches.entries()) {
    const counted = countForText(stitch.text);
    if (counted.unit === "word") wordTotal += counted.units;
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
      values (${stitchId}, ${threadId}, ${index === 0 ? openerHand : randomUUID()},
        ${index === 0 ? null : stitchIds[index - 1]}, ${index + 1},
        ${stitch.signature},
        ${stitch.signature === "named" ? (stitch.penName ?? null) : null},
        null, ${stitch.text},
        ${counted.unit === "word" ? counted.units : 0},
        ${counted.graphemes}, ${counted.unit},
        ${stitch.createdAt}, null)`;
  }
  await sql`
    update threads set stitch_count = ${stitches.length},
      word_count = ${wordTotal}, char_count = 0,
      last_stitch_at = ${lastAt},
      created_at = ${stitches[0]?.createdAt ?? lastAt}
    where id = ${threadId}`;
  return stitchIds;
}

async function seedAuthorLink(stitchId: string, writerId: string): Promise<void> {
  await owner().sql`
    insert into restricted.author_links (stitch_id, writer_id)
    values (${stitchId}, ${writerId})`;
}

async function seedKeep(userId: string, threadId: string): Promise<void> {
  await owner().sql`
    insert into keeps (user_id, thread_id) values (${userId}, ${threadId})
    on conflict do nothing`;
}

async function threadIdOfStitch(stitchId: string): Promise<string> {
  const rows = (await owner().sql`
    select thread_id from stitches where id = ${stitchId}`) as unknown as {
    thread_id: string;
  }[];
  const threadId = rows[0]?.thread_id;
  if (threadId === undefined) throw new Error("seeded stitch has no thread");
  return threadId;
}

describeDb("private stats read (integration, W11)", () => {
  it("aggregates my named and (recent-auth) anonymous days; signed out is empty", async () => {
    const now = minute(new Date());
    const me = await seedWriter({});
    const named = await seedThread([
      { signature: "named", penName: me.penName, text: "one two three", createdAt: "2026-06-01T09:00:00.000Z" },
      { signature: "named", penName: me.penName, text: "four five", createdAt: "2026-06-02T09:00:00.000Z" },
    ]);
    const anon = await seedThread([
      { signature: "anonymous", text: "six seven eight nine", createdAt: "2026-06-02T10:00:00.000Z" },
    ]);
    await seedAuthorLink(anon[0] as string, me.userId);
    // Wave 6: one reader keeps both my threads (counts once), a
    // second keeps the named one, my own keep never counts, and a
    // keeper of an unrelated thread never counts.
    const readerOne = await seedWriter({});
    const readerTwo = await seedWriter({});
    const namedThread = await threadIdOfStitch(named[0] as string);
    const anonThread = await threadIdOfStitch(anon[0] as string);
    await seedKeep(readerOne.userId, namedThread);
    await seedKeep(readerOne.userId, anonThread);
    await seedKeep(readerTwo.userId, namedThread);
    await seedKeep(me.userId, namedThread);
    const unrelated = await seedThread([
      { signature: "named", penName: readerOne.penName, text: "not my writing at all", createdAt: "2026-06-02T11:00:00.000Z" },
    ]);
    await seedKeep(readerTwo.userId, await threadIdOfStitch(unrelated[0] as string));

    expect(await getPrivateStats(me.viewer, deps(now))).toEqual({
      includesAnonymous: true,
      keptByReaders: 2,
      days: [
        { date: "2026-06-01", words: 3, stitches: 1, threadsOpened: 1 },
        { date: "2026-06-02", words: 6, stitches: 2, threadsOpened: 1 },
      ],
    });
    expect(await getPrivateStats(signedOutViewer(), deps(now))).toEqual({
      days: [],
      includesAnonymous: false,
      keptByReaders: 0,
    });
  });

  it("without recent auth the days count named work only", async () => {
    const now = minute(new Date());
    const me = await seedWriter({ sessionAgeMinutes: 11 });
    const named = await seedThread([
      { signature: "named", penName: me.penName, text: "named words here", createdAt: "2026-06-03T09:00:00.000Z" },
    ]);
    const anon = await seedThread([
      { signature: "anonymous", text: "hidden from this record", createdAt: "2026-06-03T10:00:00.000Z" },
    ]);
    await seedAuthorLink(anon[0] as string, me.userId);
    // The reader count follows the same basis: the keeper of my
    // anonymous thread is not counted without recent auth.
    const reader = await seedWriter({});
    const anonOnly = await seedWriter({});
    await seedKeep(reader.userId, await threadIdOfStitch(named[0] as string));
    await seedKeep(anonOnly.userId, await threadIdOfStitch(anon[0] as string));

    expect(await getPrivateStats(me.viewer, deps(now))).toEqual({
      includesAnonymous: false,
      keptByReaders: 1,
      days: [{ date: "2026-06-03", words: 3, stitches: 1, threadsOpened: 1 }],
    });
  });

  it("buckets by the writer's local day and never includes another writer", async () => {
    const now = minute(new Date());
    const me = await seedWriter({ timezone: "America/New_York" });
    const other = await seedWriter({});
    // 2026-06-02T02:30Z is still 2026-06-01 in New York.
    await seedThread([
      { signature: "named", penName: me.penName, text: "late night words", createdAt: "2026-06-02T02:30:00.000Z" },
      { signature: "named", penName: other.penName, text: "someone else entirely", createdAt: "2026-06-02T03:00:00.000Z" },
    ]);

    expect(await getPrivateStats(me.viewer, deps(now))).toEqual({
      includesAnonymous: true,
      keptByReaders: 0,
      days: [{ date: "2026-06-01", words: 3, stitches: 1, threadsOpened: 1 }],
    });
    // The other writer (UTC) buckets the same thread's reply on June 2,
    // and it opened no thread.
    expect(await getPrivateStats(other.viewer, deps(now))).toEqual({
      includesAnonymous: true,
      keptByReaders: 0,
      days: [{ date: "2026-06-02", words: 3, stitches: 1, threadsOpened: 0 }],
    });
  });
});
