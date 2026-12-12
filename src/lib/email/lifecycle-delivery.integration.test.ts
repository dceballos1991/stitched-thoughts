import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { DEFAULT_EMAIL_PREFERENCES } from "@/domain/rules";
import type { EmailPreferences } from "@/domain/types";
import { seedEntryForDate } from "@/jobs/seed-words";
import { dailyLineForSpoolDay } from "@/lib/daily-line";
import { parseEnv, type Env } from "@/lib/env";
import { truncateToMinute } from "@/lib/time";
import { setPreferences } from "./consent";
import {
  createLifecycleDelivery,
} from "./lifecycle-delivery";
import { createLifecycleMailer, type MailTransport } from "./mailer";
import {
  drainLifecycleMail,
  enqueueLifecycleMail,
} from "./send-jobs";
import { emailHmacFor } from "./suppression";

// Plan 21 integrator seam: WP-C drain through WP-B's mailer via the
// delivery adapter, owner-connection fallback for dormant writers,
// empty-digest suppression, and WP-H pause brakes. Local Postgres
// (plan 01 harness); transport is always a fake — no real mail.

const describeDb = process.env.DATABASE_URL?.trim()
  ? describe
  : describe.skip;

const TEST_KEY = "test-email-hmac-key-not-a-real-secret-0123456789ab";
const TOKEN_SECRET = "test-lifecycle-token-secret-not-a-real-secret-0123456789";
const NOW = new Date("2026-06-01T05:00:00Z");

function envOf(patch: Record<string, string> = {}): Env {
  return parseEnv({
    LIFECYCLE_EMAIL_ENABLED: "1",
    LIFECYCLE_REPLY_TO: "letters-desk@example.test",
    LIFECYCLE_POSTAL_ADDRESS: "1 Example Street, Testville",
    LIFECYCLE_TOKEN_SECRET: TOKEN_SECRET,
    EMAIL_HMAC_KEY: TEST_KEY,
    ...patch,
  });
}

function suffix(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

const MY_USERS = new Set<string>();
const MY_THREADS = new Set<string>();
const MY_HMACS = new Set<string>();
const MY_DEDUPES: string[] = [];

type FakeCall = Parameters<MailTransport["send"]>[0];

describeDb("plan 21 lifecycle delivery seams against local Postgres", () => {
  let app: StitchedDbClient;
  let own: StitchedDbClient;

  function ownerUrl(): string {
    const url =
      process.env.DATABASE_MIGRATION_URL?.trim() ||
      process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("a database URL is required for db tests");
    return url;
  }

  async function makeWriter(opts: {
    expiredSession?: boolean;
    prefs?: Partial<EmailPreferences>;
  } = {}): Promise<{ userId: string; email: string; hmac: string }> {
    const id = `lifeint-${suffix()}`;
    const email = `${id}@example.test`;
    MY_USERS.add(id);
    await own.sql`
      INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
      VALUES (${id}, ${id}, ${email}, true,
              date_trunc('minute', now()), date_trunc('minute', now()))
    `;
    const pen = `pen-${id}`;
    await own.sql`
      INSERT INTO writer_profiles
        (user_id, pen_name, pen_name_skeleton, read_languages, timezone,
         status, role, terms_version, age_attested_at, created_at, updated_at)
      VALUES (${id}, ${pen}, ${pen.replace(/[^a-z0-9]/gi, "").toLowerCase()},
              ${["en"]}, 'Europe/Paris', 'active', 'writer', 'v1',
              '2026-05-01T05:00:00.000Z'::timestamptz, '2026-05-01T05:00:00.000Z'::timestamptz,
              '2026-05-01T05:00:00.000Z'::timestamptz)
    `;
    const expires = opts.expiredSession
      ? new Date(Date.now() - 3_600_000)
      : new Date(Date.now() + 30 * 86_400_000);
    await own.sql`
      INSERT INTO "session" (id, user_id, token, expires_at, created_at)
      VALUES (${`s-${randomUUID()}`}, ${id}, ${`tok-${randomUUID()}`},
              ${truncateToMinute(expires).toISOString()}::timestamptz,
              ${truncateToMinute(new Date()).toISOString()}::timestamptz)
    `;
    const hmac = emailHmacFor(email, TEST_KEY);
    MY_HMACS.add(hmac);
    await setPreferences(
      { sql: app.sql, now: () => NOW },
      id,
      { ...DEFAULT_EMAIL_PREFERENCES, ...opts.prefs },
      { source: "preference-centre", locale: "en", emailHmac: hmac, at: NOW },
    );
    return { userId: id, email, hmac };
  }

  async function makeMove(userId: string): Promise<string> {
    const threadId = randomUUID();
    const stitchId = randomUUID();
    const handId = randomUUID();
    MY_THREADS.add(threadId);
    await own.sql`
      INSERT INTO threads (id, form, title, lang, seed_word, opener_hand_id)
      VALUES (${threadId}, 'fragment', null, 'en', null, ${handId})
    `;
    await own.sql`
      INSERT INTO stitches
        (id, thread_id, hand_id, parent_stitch_id, seq, signature,
         display_pen_name, hand_mark_id, text, word_count,
         grapheme_count, count_unit, created_at, hidden_at)
      VALUES (${stitchId}, ${threadId}, ${handId}, null, 1, 'anonymous',
              null, null, 'seed words here now', 4, 20, 'word',
              '2026-05-20T08:00:00.000Z', null)
    `;
    await own.sql`
      INSERT INTO notifications
        (id, recipient_id, kind, actor_pen_name, stitch_id, thread_id,
         stitch_lead, thread_label, color_seq, read_at, created_at)
      VALUES (${randomUUID()}, ${userId}, 'stitched', null, ${stitchId}, ${threadId},
              'seed lead words here', 'a thread label', 2, null,
              '2026-05-30T09:00:00.000Z')
    `;
    return threadId;
  }

  // An open thread with `hands` distinct hands and sentinel stitch
  // text that must never reach a letter. last_stitch_at is set very
  // old so the fixture wins its stretch against other suites' rows.
  async function makeDoorThread(opts: {
    form: string;
    bucket: string;
    hands: number;
  }): Promise<string> {
    const threadId = randomUUID();
    const openerHandId = randomUUID();
    MY_THREADS.add(threadId);
    await own.sql`
      INSERT INTO threads
        (id, form, title, lang, seed_word, opener_hand_id,
         stitch_count, bucket, last_stitch_at)
      VALUES (${threadId}, ${opts.form}, null, 'en', null, ${openerHandId},
              ${opts.hands}, ${opts.bucket},
              '2026-01-05T08:00:00.000Z'::timestamptz)
    `;
    for (let i = 0; i < opts.hands; i += 1) {
      await own.sql`
        INSERT INTO stitches
          (id, thread_id, hand_id, parent_stitch_id, seq, signature,
           display_pen_name, hand_mark_id, text, word_count,
           grapheme_count, count_unit, created_at, hidden_at)
        VALUES (${randomUUID()}, ${threadId},
                ${i === 0 ? openerHandId : randomUUID()}, null, ${i + 1},
                'anonymous', null, null, 'door sentinel stitch words',
                4, 26, 'word', '2026-01-05T08:00:00.000Z', null)
      `;
    }
    return threadId;
  }

  function fakeTransport(calls: FakeCall[]): MailTransport {
    return {
      send: async (input) => {
        calls.push(input);
        return { id: `provider-${calls.length}` };
      },
    };
  }

  function delivery(calls: FakeCall[]) {
    return createLifecycleDelivery({
      sql: app.sql,
      env: envOf(),
      appBaseUrl: "https://stitchedthoughts.com",
      mailer: createLifecycleMailer({
        sql: app.sql,
        env: envOf(),
        transport: fakeTransport(calls),
        appBaseUrl: "https://stitchedthoughts.com",
        tokenSecret: TOKEN_SECRET,
        hmacKey: TEST_KEY,
      }),
      now: () => new Date("2026-06-01T07:00:00Z"),
    });
  }

  beforeAll(() => {
    const url = process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("DATABASE_URL is required for db tests");
    app = createDbClient(url);
    own = createDbClient(ownerUrl());
  });

  afterAll(async () => {
    try {
      const userIds = [...MY_USERS];
      const threadIds = [...MY_THREADS];
      if (MY_DEDUPES.length > 0) {
        await own.sql`DELETE FROM email_log WHERE dedupe_key = ANY(${MY_DEDUPES})`;
        await own.sql`DELETE FROM email_send_queue WHERE dedupe_key = ANY(${MY_DEDUPES})`;
      }
      if (MY_HMACS.size > 0) {
        await own.sql`DELETE FROM email_webhook_events WHERE email_hmac = ANY(${[...MY_HMACS]})`;
        await own.sql`DELETE FROM email_log WHERE email_hmac = ANY(${[...MY_HMACS]})`;
        await own.sql`DELETE FROM email_suppressions WHERE email_hmac = ANY(${[...MY_HMACS]})`;
      }
      if (threadIds.length > 0) {
        await own.sql`DELETE FROM notifications WHERE thread_id = ANY(${threadIds})`;
        await own.sql`DELETE FROM stitches WHERE thread_id = ANY(${threadIds})`;
        await own.sql`DELETE FROM threads WHERE id = ANY(${threadIds})`;
      }
      if (userIds.length > 0) {
        await own.sql`DELETE FROM notifications WHERE recipient_id = ANY(${userIds})`;
        await own.sql`DELETE FROM email_send_queue WHERE user_id = ANY(${userIds})`;
        await own.sql`DELETE FROM email_consents WHERE user_id = ANY(${userIds})`;
        await own.sql`DELETE FROM email_preferences WHERE user_id = ANY(${userIds})`;
        await own.sql`DELETE FROM "session" WHERE user_id = ANY(${userIds})`;
        await own.sql`DELETE FROM writer_profiles WHERE user_id = ANY(${userIds})`;
        await own.sql`DELETE FROM "user" WHERE id = ANY(${userIds})`;
      }
    } catch {
      // Best-effort only; the throwaway cluster is destroyed anyway.
    }
    await app.sql.end();
    await own.sql.end();
  });

  it("enqueues and drains a dormant writer through the owner fallback", async () => {
    const calls: FakeCall[] = [];
    const writer = await makeWriter({
      expiredSession: true,
      prefs: { lineCadence: "daily", lineWindow: "morning" },
    });
    const enqueued = await enqueueLifecycleMail({
      sql: app.sql,
      ownerSql: own.sql,
      env: envOf(),
      now: () => NOW,
    });
    expect(enqueued.noSession ?? 0).toBe(0);
    expect(enqueued.lineQueued ?? 0).toBeGreaterThan(0);

    const drained = await drainLifecycleMail({
      sql: app.sql,
      ownerSql: own.sql,
      env: envOf(),
      now: () => new Date("2026-06-01T07:00:00Z"),
      deliver: delivery(calls),
      hmacKey: TEST_KEY,
    });
    expect(drained.sent ?? 0).toBeGreaterThan(0);
    expect(calls.length).toBeGreaterThan(0);
    const call = calls[0]!;
    expect(call.subject).toBe("today's line.");
    const line = dailyLineForSpoolDay("2026-06-01", ["en"]);
    expect(call.text).toContain(line?.text ?? "");
    expect(call.headers?.["List-Unsubscribe-Post"]).toBe(
      "List-Unsubscribe=One-Click",
    );
    expect(call.headers?.["List-Unsubscribe"]).toContain(
      `/api/email/unsubscribe?u=${writer.userId}&s=line&t=`,
    );
    MY_DEDUPES.push(call.idempotencyKey);
    const queue = await app.sql`
      SELECT status FROM email_send_queue
      WHERE user_id = ${writer.userId} AND template_key = 'line-letter'
    ` as unknown as { status: string }[];
    expect(queue.some((r) => r.status === "sent")).toBe(true);
  });

  it("suppresses an empty fresh digest at drain instead of failing it", async () => {
    const calls: FakeCall[] = [];
    const writer = await makeWriter({ prefs: { digest: true } });
    const dedupeKey = `lifecycle:thread-digest:${writer.hmac}:2026-06-01`;
    MY_DEDUPES.push(dedupeKey);
    await own.sql`
      INSERT INTO email_send_queue
        (id, user_id, stream, template_key, dedupe_key, scheduled_for,
         status, attempts, created_at)
      VALUES (${randomUUID()}, ${writer.userId}, 'digest', 'thread-digest',
              ${dedupeKey}, '2026-06-01T05:00:00.000Z'::timestamptz,
              'queued', 0, '2026-06-01T05:00:00.000Z'::timestamptz)
    `;
    const drained = await drainLifecycleMail({
      sql: app.sql,
      ownerSql: own.sql,
      env: envOf(),
      now: () => new Date("2026-06-01T07:00:00Z"),
      deliver: delivery(calls),
      hmacKey: TEST_KEY,
    });
    expect(drained.suppressed ?? 0).toBeGreaterThan(0);
    expect(calls).toHaveLength(0);
    const rows = await app.sql`
      SELECT status, attempts FROM email_send_queue WHERE dedupe_key = ${dedupeKey}
    ` as unknown as { status: string; attempts: number }[];
    expect(rows[0]?.status).toBe("suppressed");
    const log = await app.sql`
      SELECT count(*)::int AS n FROM email_log WHERE dedupe_key = ${dedupeKey}
    ` as unknown as { n: number }[];
    expect(log[0]?.n).toBe(0);
  });

  it("sends a digest with a fresh move and the WP-F unsubscribe shape", async () => {
    const calls: FakeCall[] = [];
    const writer = await makeWriter({ prefs: { digest: true } });
    const threadId = await makeMove(writer.userId);
    const dedupeKey = `lifecycle:thread-digest:${writer.hmac}:2026-06-01`;
    MY_DEDUPES.push(dedupeKey);
    await own.sql`
      INSERT INTO email_send_queue
        (id, user_id, stream, template_key, dedupe_key, scheduled_for,
         status, attempts, created_at)
      VALUES (${randomUUID()}, ${writer.userId}, 'digest', 'thread-digest',
              ${dedupeKey}, '2026-06-01T05:00:00.000Z'::timestamptz,
              'queued', 0, '2026-06-01T05:00:00.000Z'::timestamptz)
    `;
    await drainLifecycleMail({
      sql: app.sql,
      ownerSql: own.sql,
      env: envOf(),
      now: () => new Date("2026-06-01T07:00:00Z"),
      deliver: delivery(calls),
      hmacKey: TEST_KEY,
    });
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.subject).toBe("a thread you are in moved.");
    expect(call.text).toContain(`/t/${threadId}`);
    expect(call.headers?.["List-Unsubscribe"]).toContain(
      `/api/email/unsubscribe?u=${writer.userId}&s=digest&t=`,
    );
    expect(call.text).not.toContain("seed lead words here");
    MY_DEDUPES.push(call.idempotencyKey);
  });

  it("skips a paused stream and leaves its rows queued", async () => {
    const calls: FakeCall[] = [];
    const writer = await makeWriter({ prefs: { digest: true } });
    const dedupeKey = `lifecycle:thread-digest:${writer.hmac}:2026-06-01`;
    MY_DEDUPES.push(dedupeKey);
    await own.sql`
      INSERT INTO email_send_queue
        (id, user_id, stream, template_key, dedupe_key, scheduled_for,
         status, attempts, created_at)
      VALUES (${randomUUID()}, ${writer.userId}, 'digest', 'thread-digest',
              ${dedupeKey}, '2026-06-01T05:00:00.000Z'::timestamptz,
              'queued', 0, '2026-06-01T05:00:00.000Z'::timestamptz)
    `;
    // 20 recent digest sends + 1 complaint = 5% > 0.1% brake.
    for (let i = 0; i < 20; i += 1) {
      const key = `lifecycle:thread-digest:${writer.hmac}:seed-${i}`;
      MY_DEDUPES.push(key);
      await own.sql`
        INSERT INTO email_log
          (template_key, dedupe_key, email_hmac, status, provider_id,
           attempts, sent_at, created_at)
        VALUES ('thread-digest', ${key}, ${writer.hmac}, 'sent',
                ${`provider-seed-${i}`}, 1,
                '2026-05-31T10:00:00.000Z'::timestamptz,
                '2026-05-31T10:00:00.000Z'::timestamptz)
      `;
    }
    await own.sql`
      INSERT INTO email_webhook_events
        (id, provider_event_id, kind, email_hmac, template_key, stream,
         bounce_subtype, created_at)
      VALUES (${randomUUID()}, ${`evt-seed-${suffix()}`}, 'complaint',
              ${writer.hmac}, 'thread-digest', 'digest', null,
              '2026-05-31T11:00:00.000Z'::timestamptz)
    `;
    const drained = await drainLifecycleMail({
      sql: app.sql,
      ownerSql: own.sql,
      env: envOf(),
      now: () => new Date("2026-06-01T07:00:00Z"),
      deliver: delivery(calls),
      hmacKey: TEST_KEY,
    });
    expect(drained.streamPaused ?? 0).toBeGreaterThan(0);
    expect(calls).toHaveLength(0);
    const rows = await app.sql`
      SELECT status FROM email_send_queue WHERE dedupe_key = ${dedupeKey}
    ` as unknown as { status: string }[];
    expect(rows[0]?.status).toBe("queued");
  });

  it("weekly line letter carries the seed entry and described doors, text-free", async () => {
    const calls: FakeCall[] = [];
    const writer = await makeWriter({
      prefs: { lineCadence: "weekly", lineWindow: "morning" },
    });
    const storyDoor = await makeDoorThread({
      form: "story",
      bucket: "just-opened",
      hands: 3,
    });
    const poemDoor = await makeDoorThread({
      form: "poem",
      bucket: "moving",
      hands: 1,
    });
    const lyricDoor = await makeDoorThread({
      form: "lyric",
      bucket: "nearly-knotted",
      hands: 5,
    });

    const enqueued = await enqueueLifecycleMail({
      sql: app.sql,
      ownerSql: own.sql,
      env: envOf(),
      now: () => NOW,
    });
    expect(enqueued.lineQueued ?? 0).toBeGreaterThan(0);
    await drainLifecycleMail({
      sql: app.sql,
      ownerSql: own.sql,
      env: envOf(),
      now: () => new Date("2026-06-01T07:00:00Z"),
      deliver: delivery(calls),
      hmacKey: TEST_KEY,
    });
    const call = calls.find((c) => c.subject === "today's line.");
    expect(call).toBeDefined();
    // The spool day's seed entry rides the letter (word + gloss).
    const seed = seedEntryForDate("en", new Date(Date.UTC(2026, 5, 1)));
    expect(seed).not.toBeNull();
    expect(call!.text).toContain(seed!.word);
    expect(call!.text).toContain(seed!.gloss);
    // Three described doors: form + hand count + still open, deep
    // links carrying thread ids only — never stitch text or names.
    expect(call!.text).toContain(`/t/${storyDoor}`);
    expect(call!.text).toContain(`/t/${poemDoor}`);
    expect(call!.text).toContain(`/t/${lyricDoor}`);
    expect(call!.text).toContain("a story, 3 hands, still open.");
    expect(call!.text).toContain("a poem, 1 hand, still open.");
    expect(call!.text).toContain("a lyric, 5 hands, still open.");
    expect(call!.text).not.toContain("door sentinel stitch words");
    // The recipient's pen name never rides the letter (their own id
    // appears only inside their footer unsubscribe/preference links).
    expect(call!.text).not.toContain(`pen-${writer.userId}`);
    MY_DEDUPES.push(call!.idempotencyKey);
  });

  it("daily line letter carries the seed entry and no doors", async () => {
    const calls: FakeCall[] = [];
    const writer = await makeWriter({
      prefs: { lineCadence: "daily", lineWindow: "morning" },
    });
    const door = await makeDoorThread({
      form: "story",
      bucket: "just-opened",
      hands: 2,
    });
    const dedupeKey = `lifecycle:line-letter:${writer.hmac}:2026-06-02`;
    MY_DEDUPES.push(dedupeKey);
    await own.sql`
      INSERT INTO email_send_queue
        (id, user_id, stream, template_key, dedupe_key, scheduled_for,
         status, attempts, created_at)
      VALUES (${randomUUID()}, ${writer.userId}, 'line', 'line-letter',
              ${dedupeKey}, '2026-06-02T05:00:00.000Z'::timestamptz,
              'queued', 0, '2026-06-02T05:00:00.000Z'::timestamptz)
    `;
    await drainLifecycleMail({
      sql: app.sql,
      ownerSql: own.sql,
      env: envOf(),
      now: () => new Date("2026-06-02T07:00:00Z"),
      deliver: delivery(calls),
      hmacKey: TEST_KEY,
    });
    const call = calls.find((c) => c.subject === "today's line.");
    expect(call).toBeDefined();
    const seed = seedEntryForDate("en", new Date(Date.UTC(2026, 5, 2)));
    expect(seed).not.toBeNull();
    expect(call!.text).toContain(seed!.word);
    expect(call!.text).toContain(seed!.gloss);
    expect(call!.text).not.toContain("still open");
    expect(call!.text).not.toContain(door);
    MY_DEDUPES.push(call!.idempotencyKey);
  });
});
