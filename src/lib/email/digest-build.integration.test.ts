import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { grantConsent, withdrawConsent } from "./consent";
import { buildDigestRows } from "./digest-build";

// Plan 21 WP-E integration: local Postgres (plan 01 harness,
// app_runtime URL). The builder runs its loader + consent-HMAC read
// + queue insert as app_runtime, exactly as WP-C's per-writer job
// transaction will call it. Seeds are written as the owner.

const describeDb = process.env.DATABASE_URL?.trim()
  ? describe
  : describe.skip;

function suffix(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

const MY_USERS = new Set<string>();
const MY_THREADS = new Set<string>();

describeDb("plan 21 WP-E digest builder against local Postgres", () => {
  let app: StitchedDbClient;

  function owner(): StitchedDbClient {
    const url =
      process.env.DATABASE_MIGRATION_URL?.trim() ||
      process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("a database URL is required for db tests");
    return createDbClient(url);
  }

  async function makeUser(): Promise<string> {
    const id = `digest-${suffix()}`;
    MY_USERS.add(id);
    await owner().sql`
      INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
      VALUES (${id}, ${id}, ${`${id}@example.test`}, true,
              date_trunc('minute', now()), date_trunc('minute', now()))
    `;
    return id;
  }

  async function makeThread(stitchCount = 2): Promise<{
    threadId: string;
    stitchIds: string[];
    handIds: string[];
  }> {
    const sql = owner().sql;
    const threadId = randomUUID();
    MY_THREADS.add(threadId);
    const handIds = [randomUUID(), randomUUID()];
    await sql`
      INSERT INTO threads (id, form, title, lang, seed_word, opener_hand_id)
      VALUES (${threadId}, 'fragment', null, 'en', null, ${handIds[0]})
    `;
    const stitchIds: string[] = [];
    for (let index = 0; index < stitchCount; index += 1) {
      const stitchId = randomUUID();
      stitchIds.push(stitchId);
      await sql`
        INSERT INTO stitches
          (id, thread_id, hand_id, parent_stitch_id, seq, signature,
           display_pen_name, hand_mark_id, text, word_count,
           grapheme_count, count_unit, created_at, hidden_at)
        VALUES (${stitchId}, ${threadId}, ${handIds[index % 2]},
          ${index === 0 ? null : stitchIds[index - 1]}, ${index + 1},
          ${index === 0 ? "anonymous" : "named"},
          ${index === 0 ? null : "some pen"},
          null, ${`seed words ${index} here`},
          ${index === 0 ? 3 : 3}, 20, 'word',
          ${`2026-06-10T08:0${index}:00.000Z`}, null)
      `;
    }
    return { threadId, stitchIds, handIds };
  }

  async function notify(input: {
    recipientId: string;
    kind: "stitched" | "knotted" | "invited" | "moderation";
    threadId: string;
    stitchId?: string | null;
    readAt?: string | null;
  }): Promise<void> {
    await owner().sql`
      INSERT INTO notifications
        (id, recipient_id, kind, actor_pen_name, stitch_id, thread_id,
         stitch_lead, thread_label, color_seq, read_at, created_at)
      VALUES (${randomUUID()}, ${input.recipientId}, ${input.kind},
        ${input.kind === "stitched" ? "some pen" : null},
        ${input.stitchId ?? null}, ${input.threadId},
        ${input.kind === "stitched" ? "seed words lead here" : null},
        ${"a thread label"}, ${input.kind === "stitched" ? 2 : null},
        ${input.readAt ?? null}, '2026-06-10T09:00:00.000Z')
    `;
  }

  async function grantDigest(userId: string, hmac: string): Promise<void> {
    await grantConsent(
      { sql: app.sql },
      {
        userId,
        emailHmac: hmac,
        stream: "digest",
        source: "preference-centre",
        locale: "en",
      },
    );
  }

  function build(userId: string, spoolDay = "2026-06-14") {
    return buildDigestRows({
      sql: app.sql,
      userId,
      spoolDay,
      scheduledFor: new Date("2026-06-14T20:11:45.678Z"),
      readLanguages: ["en"],
    });
  }

  beforeAll(() => {
    const url = process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("DATABASE_URL is required for db tests");
    app = createDbClient(url);
  });

  afterAll(async () => {
    try {
      const own = owner();
      try {
        const userIds = [...MY_USERS];
        const threadIds = [...MY_THREADS];
        if (threadIds.length > 0) {
          await own.sql`DELETE FROM notifications WHERE thread_id = ANY(${threadIds})`;
          await own.sql`DELETE FROM thread_blocks WHERE thread_id = ANY(${threadIds})`;
          await own.sql`DELETE FROM stitches WHERE thread_id = ANY(${threadIds})`;
          await own.sql`DELETE FROM threads WHERE id = ANY(${threadIds})`;
        }
        if (userIds.length > 0) {
          await own.sql`DELETE FROM notifications WHERE recipient_id = ANY(${userIds})`;
          await own.sql`DELETE FROM email_send_queue WHERE user_id = ANY(${userIds})`;
          await own.sql`DELETE FROM email_consents WHERE user_id = ANY(${userIds})`;
          await own.sql`DELETE FROM email_preferences WHERE user_id = ANY(${userIds})`;
          await own.sql`DELETE FROM "session" WHERE user_id = ANY(${userIds})`;
          await own.sql`DELETE FROM "user" WHERE id = ANY(${userIds})`;
        }
      } finally {
        await own.sql.end();
      }
    } catch {
      // Best-effort cleanup only; the throwaway cluster is destroyed anyway.
    }
    await app.sql.end();
  });

  it("enqueues one thread-digest row for an open consent with unseen moves", async () => {
    const userId = await makeUser();
    const hmac = `hmac-${suffix()}`;
    await grantDigest(userId, hmac);
    const moved = await makeThread();
    const knotted = await makeThread();
    await notify({
      recipientId: userId,
      kind: "stitched",
      threadId: moved.threadId,
      stitchId: moved.stitchIds[1],
    });
    await notify({
      recipientId: userId,
      kind: "knotted",
      threadId: knotted.threadId,
      stitchId: knotted.stitchIds[1],
    });
    await notify({
      recipientId: userId,
      kind: "moderation",
      threadId: moved.threadId,
      stitchId: moved.stitchIds[1],
    });
    await notify({
      recipientId: userId,
      kind: "invited",
      threadId: knotted.threadId,
    });

    expect(await build(userId)).toBe(1);
    const rows = await app.sql`
      SELECT stream, template_key, dedupe_key, scheduled_for, status, attempts
      FROM email_send_queue WHERE user_id = ${userId}
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.stream).toBe("digest");
    expect(rows[0]?.template_key).toBe("thread-digest");
    expect(rows[0]?.dedupe_key).toBe(
      `lifecycle:thread-digest:${hmac}:2026-06-14`,
    );
    expect(new Date(rows[0]?.scheduled_for as string).toISOString()).toBe(
      "2026-06-14T20:11:00.000Z",
    );
    expect(rows[0]?.status).toBe("queued");
    expect(rows[0]?.attempts).toBe(0);
  });

  it("replaying the same spool day inserts nothing (dedupe)", async () => {
    const userId = await makeUser();
    await grantDigest(userId, `hmac-${suffix()}`);
    const moved = await makeThread();
    await notify({
      recipientId: userId,
      kind: "stitched",
      threadId: moved.threadId,
      stitchId: moved.stitchIds[1],
    });
    expect(await build(userId)).toBe(1);
    expect(await build(userId)).toBe(0);
    const rows = await app.sql`
      SELECT count(*)::int AS n FROM email_send_queue WHERE user_id = ${userId}
    `;
    expect(rows[0]?.n).toBe(1);
  });

  it("queues nothing without an open digest consent", async () => {
    const userId = await makeUser();
    const moved = await makeThread();
    await notify({
      recipientId: userId,
      kind: "stitched",
      threadId: moved.threadId,
      stitchId: moved.stitchIds[1],
    });
    expect(await build(userId)).toBe(0);

    const withdrawn = await makeUser();
    await grantDigest(withdrawn, `hmac-${suffix()}`);
    await withdrawConsent(
      { sql: app.sql },
      { userId: withdrawn, stream: "digest", source: "one-click" },
    );
    const other = await makeThread();
    await notify({
      recipientId: withdrawn,
      kind: "stitched",
      threadId: other.threadId,
      stitchId: other.stitchIds[1],
    });
    expect(await build(withdrawn)).toBe(0);
  });

  it("queues nothing when the only move's stitch is hidden", async () => {
    const userId = await makeUser();
    await grantDigest(userId, `hmac-${suffix()}`);
    const moved = await makeThread();
    await owner().sql`
      UPDATE stitches SET hidden_at = '2026-06-10T10:00:00.000Z'
      WHERE id = ${moved.stitchIds[1]}
    `;
    await notify({
      recipientId: userId,
      kind: "stitched",
      threadId: moved.threadId,
      stitchId: moved.stitchIds[1],
    });
    expect(await build(userId)).toBe(0);
  });

  it("queues nothing when the only move is by a blocked hand", async () => {
    const userId = await makeUser();
    await grantDigest(userId, `hmac-${suffix()}`);
    const moved = await makeThread();
    // stitchIds[1] sits on handIds[1]; block that hand in this thread.
    await owner().sql`
      INSERT INTO thread_blocks (blocker_id, thread_id, hand_id)
      VALUES (${userId}, ${moved.threadId}, ${moved.handIds[1]})
    `;
    await notify({
      recipientId: userId,
      kind: "stitched",
      threadId: moved.threadId,
      stitchId: moved.stitchIds[1],
    });
    expect(await build(userId)).toBe(0);
  });

  it("queues nothing for read bell rows or an empty bell", async () => {
    const userId = await makeUser();
    await grantDigest(userId, `hmac-${suffix()}`);
    expect(await build(userId)).toBe(0);
    const moved = await makeThread();
    await notify({
      recipientId: userId,
      kind: "stitched",
      threadId: moved.threadId,
      stitchId: moved.stitchIds[1],
      readAt: "2026-06-10T11:00:00.000Z",
    });
    expect(await build(userId)).toBe(0);
  });
});
