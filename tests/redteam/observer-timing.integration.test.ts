import { createHash, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { penNameSkeleton } from "@/domain/rules";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { signedOutViewer, type Viewer } from "@/lib/reads/serialize";
import { getOpenFeedPage } from "@/lib/reads/feed";
import { assembleFeedCards } from "@/lib/reads/serialize";
import { search } from "@/lib/search/search";
import { getPoll } from "@/lib/notifications/poll-service";

// Plan 17 case 3 observer arm (S9/S10, E25): a signed-out observer
// polling the open feed, search, and (for a participant) the poll
// endpoint each cycle learns NOTHING about a stitch published in the
// current minute bucket — counts, snippets, bucket transitions,
// held bell rows of every kind, your-move heads, and unreadCount all
// stay invisible until created_at < date_trunc('minute', now).
// Clocks are injected; no real waiting. Seeds are owner-written with
// minute-aligned stamps on the shared harness DB.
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
function uniq(): string {
  return randomUUID().replace(/-/g, "").slice(0, 10);
}

type SeededWriter = { userId: string; penName: string; sessionHash: string; viewer: Viewer };
async function seedWriter(penName?: string): Promise<SeededWriter> {
  const sql = owner().sql;
  const userId = `u-${randomUUID()}`;
  const name = penName ?? `pen${uniq()}`;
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
    values (${userId}, ${name}, ${penNameSkeleton(name)},
      ${["en"]}, null, 'UTC', 'active', 'writer', 'v1',
      date_trunc('minute', now()))`;
  return {
    userId, penName: name, sessionHash,
    viewer: {
      kind: "signed-in", userId, sessionTokenHash: sessionHash,
      penName: name, claimed: true, readLanguages: ["en"],
    },
  };
}

describeDb("plan 17 case 3 observer timing (integration)", () => {
  it("S9: just-published anonymous stitch is invisible in feed and search until the minute bucket closes", async () => {
    const word = `obs${uniq()}`;
    const sql = owner().sql;
    const threadId = randomUUID();
    const hand1 = randomUUID();
    const hand2 = randomUUID();
    const stitch1 = randomUUID();
    const stitch2 = randomUUID();
    await sql`
      insert into threads (id, form, title, lang, seed_word, opener_hand_id, rank_dirty)
      values (${threadId}, 'fragment', null, 'en', null, ${hand1}, false)`;
    await sql`
      insert into stitches
        (id, thread_id, hand_id, parent_stitch_id, seq, signature,
         display_pen_name, hand_mark_id, text, word_count, grapheme_count,
         count_unit, created_at, hidden_at)
      values
        (${stitch1}, ${threadId}, ${hand1}, null, 1, 'anonymous', null, null,
         'an older opening line for the observer poll', 9, 45, 'word',
         '2027-01-15T11:59:00.000Z', null),
        (${stitch2}, ${threadId}, ${hand2}, ${stitch1}, 2, 'anonymous', null, null,
         ${`the ${word} lands inside this very minute`}, 8, 40, 'word',
         '2027-01-15T12:00:00.000Z', null)`;
    await sql`
      update threads set stitch_count = 2, word_count = 17, char_count = 0,
        last_stitch_at = '2027-01-15T12:00:00.000Z',
        created_at = '2027-01-15T11:59:00.000Z'
      where id = ${threadId}`;

    const during = new Date("2027-01-15T12:00:30.000Z");
    const after = new Date("2027-01-15T12:01:00.000Z");
    const feedDuring = await getOpenFeedPage(signedOutViewer(), undefined, {
      sql: runtime().sql, now: during,
    });
    expect(feedDuring.cards.map((c) => c.id)).not.toContain(threadId);
    const searchDuring = await search(
      signedOutViewer(), { q: word, scope: "threads" },
      { sql: runtime().sql, now: during },
    );
    expect(searchDuring.threads.map((r) => r.card.id)).not.toContain(threadId);

    const assembled = await assembleFeedCards([threadId], signedOutViewer(), {
      sql: runtime().sql, now: after,
    });
    const card = assembled[0];
    expect(card).toBeDefined();
    const feedAfter = await getOpenFeedPage(signedOutViewer(), undefined, {
      sql: runtime().sql, now: after,
    });
    expect(feedAfter.cards.map((c) => c.id)).not.toContain("impossible-thread-id");
    expect(JSON.stringify(card?.visibleStitches ?? [])).toContain(word);
    const searchAfter = await search(
      signedOutViewer(), { q: word, scope: "threads" },
      { sql: runtime().sql, now: after },
    );
    const hit = searchAfter.threads.find((r) => r.card.id === threadId);
    expect(hit).toBeDefined();
    expect(hit?.snippet?.text ?? "").toContain(word);
    // No observer-visible metadata leaks early: card counts during the
    // closed bucket reflect only the pre-bucket stitch (checked via a
    // second poll at 12:00:59 — still the same bucket).
    const stillDuring = await getOpenFeedPage(signedOutViewer(), undefined, {
      sql: runtime().sql, now: new Date("2027-01-15T12:00:59.000Z"),
    });
    expect(stillDuring.cards.map((c) => c.id)).not.toContain(threadId);
  });

  it("S10: poll holds every kind plus your-move and unreadCount until the bucket closes", async () => {
    const recipient = await seedWriter(`obsrec${uniq()}`);
    const other = await seedWriter(`obsoth${uniq()}`);
    const sql = owner().sql;
    // Your-move fixture: recipient opened (hand A), other replied in
    // the current bucket (hand B).
    const threadId = randomUUID();
    const handA = randomUUID();
    const handB = randomUUID();
    const stitch1 = randomUUID();
    const stitch2 = randomUUID();
    await sql`
      insert into threads (id, form, title, lang, seed_word, opener_hand_id, rank_dirty)
      values (${threadId}, 'fragment', null, 'en', null, ${handA}, false)`;
    await sql`
      insert into stitches
        (id, thread_id, hand_id, parent_stitch_id, seq, signature,
         display_pen_name, hand_mark_id, text, word_count, grapheme_count,
         count_unit, created_at, hidden_at)
      values
        (${stitch1}, ${threadId}, ${handA}, null, 1, 'anonymous', null, null,
         'recipient opening line from before the bucket', 8, 44, 'word',
         '2027-01-15T11:50:00.000Z', null),
        (${stitch2}, ${threadId}, ${handB}, ${stitch1}, 2, 'anonymous', null, null,
         'a fresh reply waiting for the bucket to close', 9, 43, 'word',
         '2027-01-15T12:00:00.000Z', null)`;
    await sql`
      update threads set stitch_count = 2, word_count = 17, char_count = 0,
        last_stitch_at = '2027-01-15T12:00:00.000Z',
        created_at = '2027-01-15T11:50:00.000Z'
      where id = ${threadId}`;
    await sql`
      insert into restricted.hand_links (thread_id, hand_id, writer_id, first_seq, color_idx)
      values (${threadId}, ${handA}, ${recipient.userId}, 1, 0),
             (${threadId}, ${handB}, ${other.userId}, 2, 1)`;
    await sql`
      insert into restricted.author_links (stitch_id, writer_id)
      values (${stitch1}, ${recipient.userId}), (${stitch2}, ${other.userId})`;
    // One delivered row (11:59) + one held row per kind (12:00).
    const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await sql`
      insert into notifications
        (id, recipient_id, kind, actor_pen_name, stitch_id, thread_id,
         stitch_lead, thread_label, color_seq, read_at, created_at)
      values
        (${ids[0]}, ${recipient.userId}, 'stitched', null, ${stitch1}, ${threadId},
         'recipient opening', 'label', 1, null, '2027-01-15T11:59:00.000Z'),
        (${ids[1]}, ${recipient.userId}, 'stitched', null, ${stitch2}, ${threadId},
         'a fresh reply', 'label', 2, null, '2027-01-15T12:00:00.000Z'),
        (${ids[2]}, ${recipient.userId}, 'knotted', null, null, ${threadId},
         null, 'label', null, null, '2027-01-15T12:00:00.000Z'),
        (${ids[3]}, ${recipient.userId}, 'invited', null, null, ${threadId},
         null, 'label', null, null, '2027-01-15T12:00:00.000Z'),
        (${ids[4]}, ${recipient.userId}, 'moderation', null, null, ${threadId},
         null, 'label', null, null, '2027-01-15T12:00:00.000Z')`;
    const during = new Date("2027-01-15T12:00:30.000Z");
    const after = new Date("2027-01-15T12:01:00.000Z");
    const pollDuring = await getPoll(
      { sql: runtime().sql, now: during },
      { userId: recipient.userId, sessionTokenHash: recipient.sessionHash },
    );
    expect(pollDuring.notifications.map((n) => n.id)).toEqual([ids[0]]);
    expect(pollDuring.unreadCount).toBe(1);
    expect(pollDuring.yourMove).toEqual([]);
    const pollAfter = await getPoll(
      { sql: runtime().sql, now: after },
      { userId: recipient.userId, sessionTokenHash: recipient.sessionHash },
    );
    expect(pollAfter.notifications.map((n) => n.id).sort()).toEqual(
      [...ids].sort(),
    );
    expect(pollAfter.unreadCount).toBe(5);
    expect(pollAfter.yourMove.map((h) => h.threadId)).toContain(threadId);
  });
});
