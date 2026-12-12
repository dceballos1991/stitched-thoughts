import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi, type Mock } from "vitest";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { DEFAULT_EMAIL_PREFERENCES } from "@/domain/rules";
import type { EmailPreferences } from "@/domain/types";
import { parseEnv, type Env } from "@/lib/env";
import { truncateToMinute } from "@/lib/time";
import { setPreferences } from "./consent";
import {
  drainLifecycleMail,
  enqueueLifecycleMail,
  wallPartsAt,
  type LifecycleDelivery,
} from "./send-jobs";
import { emailHmacFor, suppressEmailHmac } from "./suppression";

// Plan 21 WP-C integration: local Postgres (plan 01 harness,
// app_runtime URL) on TEST_DB_PORT. Enqueue/drain run as app_runtime
// (no timezone/email column grants — the per-writer session-tx shape
// is itself under test). Delivery is always a stub: no real mail.

const describeDb = process.env.DATABASE_URL?.trim()
  ? describe
  : describe.skip;

const TEST_KEY = "test-email-hmac-key-not-a-real-secret-0123456789ab";
// Monday 2026-06-01 05:00 UTC = 07:00 in Europe/Paris (CEST).
const NOW = new Date("2026-06-01T05:00:00Z");

function envOf(patch: Record<string, string> = {}): Env {
  return parseEnv({
    LIFECYCLE_EMAIL_ENABLED: "1",
    LIFECYCLE_REPLY_TO: "letters-desk@example.test",
    LIFECYCLE_POSTAL_ADDRESS: "1 Example Street, Testville",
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

type SeededWriter = {
  userId: string;
  email: string;
  token: string;
  skeleton: string;
};

describeDb("plan 21 WP-C send jobs against local Postgres", () => {
  let app: StitchedDbClient;

  function owner(): StitchedDbClient {
    const url =
      process.env.DATABASE_MIGRATION_URL?.trim() ||
      process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("a database URL is required for db tests");
    return createDbClient(url);
  }

  async function makeWriter(opts: {
    timezone?: string;
    createdAtIso?: string;
    sessionAgeMinutes?: number;
    sessionExpired?: boolean;
    spoolDates?: string[];
    prefs?: Partial<EmailPreferences>;
  } = {}): Promise<SeededWriter> {
    const own = owner();
    try {
      const id = `wpc-${suffix()}`;
      const email = `${id}@example.test`;
      MY_USERS.add(id);
      await own.sql`
        INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
        VALUES (${id}, ${id}, ${email}, true,
                date_trunc('minute', now()), date_trunc('minute', now()))
      `;
      const pen = `pen-${id}`;
      const skeleton = pen.replace(/[^a-z0-9]/gi, "").toLowerCase();
      const createdAt = opts.createdAtIso
        ? truncateToMinute(new Date(opts.createdAtIso)).toISOString()
        : minuteOf(new Date("2026-05-01T05:00:00Z"));
      await own.sql`
        INSERT INTO writer_profiles
          (user_id, pen_name, pen_name_skeleton, read_languages, timezone,
           status, role, terms_version, age_attested_at, created_at, updated_at)
        VALUES (${id}, ${pen}, ${skeleton}, ${["en"]},
                ${opts.timezone ?? "Europe/Paris"}, 'active', 'writer', 'v1',
                ${createdAt}::timestamptz, ${createdAt}::timestamptz,
                ${createdAt}::timestamptz)
      `;
      const token = `tok-${randomUUID()}`;
      const created = new Date(
        NOW.getTime() - (opts.sessionAgeMinutes ?? 0) * 60_000,
      );
      // Expiry is judged by the DB clock (real now) inside
      // session_writer_id(), while the jobs run at frozen test time —
      // seed expiry against the later of the two clocks.
      const expires = opts.sessionExpired
        ? new Date(Date.now() - 3_600_000)
        : new Date(Math.max(NOW.getTime(), Date.now()) + 30 * 86_400_000);
      await own.sql`
        INSERT INTO "session" (id, user_id, token, expires_at, created_at)
        VALUES (${`s-${randomUUID()}`}, ${id}, ${token},
                ${minuteOf(expires)}::timestamptz, ${minuteOf(created)}::timestamptz)
      `;
      for (const localDate of opts.spoolDates ?? []) {
        await own.sql`
          INSERT INTO daily_spool (user_id, local_date, unit, units_used)
          VALUES (${id}, ${localDate}::date, 'word', 10)
        `;
      }
      const hmac = emailHmacFor(email, TEST_KEY);
      MY_HMACS.add(hmac);
      await setPreferences(
        { sql: app.sql, now: () => NOW },
        id,
        { ...DEFAULT_EMAIL_PREFERENCES, ...opts.prefs },
        {
          source: "preference-centre",
          locale: "en",
          emailHmac: hmac,
          at: NOW,
        },
      );
      return { userId: id, email, token, skeleton };
    } finally {
      await own.sql.end();
    }
  }

  function minuteOf(at: Date): string {
    return truncateToMinute(at).toISOString();
  }

  async function makeThread(): Promise<string> {
    const own = owner();
    try {
      const rows = await own.sql<{ id: string }[]>`
        INSERT INTO threads (form, title, lang, seed_word, opener_hand_id,
                             stitch_count, knotted_at, hidden_at)
        VALUES ('story', 'a thread', 'en', 'seed', ${randomUUID()},
                0, NULL, NULL)
        RETURNING id
      `;
      const id = rows[0]?.id ?? "";
      MY_THREADS.add(id);
      return id;
    } finally {
      await own.sql.end();
    }
  }

  async function queueRows(userId: string) {
    return app.sql`
      SELECT template_key, dedupe_key, scheduled_for, status
      FROM email_send_queue WHERE user_id = ${userId}
      ORDER BY template_key, dedupe_key
    ` as unknown as Promise<
      {
        template_key: string;
        dedupe_key: string;
        scheduled_for: Date | string;
        status: string;
      }[]
    >;
  }

  beforeAll(() => {
    const url = process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("DATABASE_URL is required for db tests");
    app = createDbClient(url);
  });

  afterAll(async () => {
    const own = owner();
    try {
      const ids = [...MY_USERS];
      if (ids.length > 0) {
        await own.sql`DELETE FROM email_send_queue WHERE user_id = ANY(${ids})`;
        await own.sql`DELETE FROM email_consents WHERE user_id = ANY(${ids})`;
        await own.sql`DELETE FROM email_preferences WHERE user_id = ANY(${ids})`;
        await own.sql`DELETE FROM daily_spool WHERE user_id = ANY(${ids})`;
        await own.sql`DELETE FROM notifications WHERE recipient_id = ANY(${ids})`;
        await own.sql`DELETE FROM "session" WHERE user_id = ANY(${ids})`;
        await own.sql`DELETE FROM writer_profiles WHERE user_id = ANY(${ids})`;
        await own.sql`DELETE FROM "user" WHERE id = ANY(${ids})`;
      }
      if (MY_THREADS.size > 0) {
        await own.sql`DELETE FROM notifications WHERE thread_id = ANY(${[...MY_THREADS]})`;
        await own.sql`DELETE FROM threads WHERE id = ANY(${[...MY_THREADS]})`;
      }
      if (MY_HMACS.size > 0) {
        await own.sql`DELETE FROM email_suppressions WHERE email_hmac = ANY(${[...MY_HMACS]})`;
        await own.sql`DELETE FROM email_log WHERE email_hmac = ANY(${[...MY_HMACS]})`;
      }
    } finally {
      await own.sql.end();
      await app.sql.end();
    }
  });

  it("enqueues the weekly Monday line letter in the claimed timezone, idempotently", async () => {
    const writer = await makeWriter({
      prefs: { lineCadence: "weekly", lineWindow: "morning" },
      spoolDates: ["2026-05-30"],
    });
    const stats = await enqueueLifecycleMail({
      sql: app.sql,
      env: envOf(),
      now: () => NOW,
    });
    expect(stats.lineQueued ?? 0).toBeGreaterThanOrEqual(1);
    const rows = await queueRows(writer.userId);
    const line = rows.filter((r) => r.template_key === "line-letter");
    // Weekly cadence: only today's Monday slot is due (the tomorrow
    // lookahead enqueues Tue only when Tue itself is due).
    expect(line.length).toBe(1);
    const today = line.find((r) => r.dedupe_key.endsWith(":2026-06-01"));
    expect(today).toBeDefined();
    const parts = wallPartsAt(
      "Europe/Paris",
      new Date(today?.scheduled_for as string),
    );
    expect(parts.day).toBe(1);
    expect(parts.hour === 7 || parts.hour === 8).toBe(true);

    const again = await enqueueLifecycleMail({
      sql: app.sql,
      env: envOf(),
      now: () => NOW,
    });
    expect(again.lineQueued ?? 0).toBe(0);
    expect((await queueRows(writer.userId)).length).toBe(rows.length);
  });

  it("skips the line letter for a kept-today writer", async () => {
    const writer = await makeWriter({
      prefs: { lineCadence: "daily", lineWindow: "morning" },
      spoolDates: ["2026-06-01"],
    });
    await enqueueLifecycleMail({ sql: app.sql, env: envOf(), now: () => NOW });
    const rows = await queueRows(writer.userId);
    expect(
      rows.some(
        (r) =>
          r.template_key === "line-letter" &&
          r.dedupe_key.endsWith(":2026-06-01"),
      ),
    ).toBe(false);
  });

  it("stops at the 180-day sunset and downgrades daily past 90", async () => {
    const stopped = await makeWriter({
      prefs: { lineCadence: "daily", lineWindow: "morning", digest: true },
      spoolDates: ["2025-11-01"],
    });
    const downgraded = await makeWriter({
      prefs: { lineCadence: "daily", lineWindow: "morning" },
      spoolDates: ["2026-02-15"],
    });
    const stats = await enqueueLifecycleMail({
      sql: app.sql,
      env: envOf(),
      now: () => NOW,
    });
    expect(stats.sunsetStop ?? 0).toBeGreaterThanOrEqual(1);
    expect(stats.sunsetWeekly ?? 0).toBeGreaterThanOrEqual(1);
    expect(await queueRows(stopped.userId)).toEqual([]);
    const downRows = await queueRows(downgraded.userId);
    // Weekly after downgrade: Monday (today) due, Tuesday not.
    expect(
      downRows.some((r) => r.dedupe_key.endsWith(":2026-06-01")),
    ).toBe(true);
    expect(
      downRows.some((r) => r.dedupe_key.endsWith(":2026-06-02")),
    ).toBe(false);
  });

  it("defers paused writers without touching consent", async () => {
    const writer = await makeWriter({
      prefs: {
        lineCadence: "daily",
        lineWindow: "morning",
        pausedUntil: "2026-06-20",
      },
      spoolDates: ["2026-05-30"],
    });
    await enqueueLifecycleMail({ sql: app.sql, env: envOf(), now: () => NOW });
    expect(await queueRows(writer.userId)).toEqual([]);
    const consents = await app.sql`
      SELECT stream FROM email_consents
      WHERE user_id = ${writer.userId} AND withdrawn_at IS NULL
    `;
    expect(consents.length).toBe(1);
  });

  it("counts writers without a live session and enqueues nothing for them", async () => {
    const writer = await makeWriter({
      prefs: { lineCadence: "daily", lineWindow: "morning" },
      spoolDates: ["2026-05-30"],
      sessionExpired: true,
    });
    const stats = await enqueueLifecycleMail({
      sql: app.sql,
      env: envOf(),
      now: () => NOW,
    });
    expect(stats.noSession ?? 0).toBeGreaterThanOrEqual(1);
    expect(await queueRows(writer.userId)).toEqual([]);
  });

  it("enqueues onboarding-door 48h after claim, unpublished only", async () => {
    const fresh = await makeWriter({
      prefs: { lineCadence: "weekly", lineWindow: "evening" },
      createdAtIso: "2026-05-30T05:00:00Z",
    });
    const published = await makeWriter({
      prefs: { lineCadence: "weekly", lineWindow: "evening" },
      createdAtIso: "2026-05-30T05:00:00Z",
      spoolDates: ["2026-05-31"],
    });
    await enqueueLifecycleMail({ sql: app.sql, env: envOf(), now: () => NOW });
    const freshRows = await queueRows(fresh.userId);
    expect(
      freshRows.some((r) => r.template_key === "onboarding-door"),
    ).toBe(true);
    const publishedRows = await queueRows(published.userId);
    expect(
      publishedRows.some((r) => r.template_key === "onboarding-door"),
    ).toBe(false);
  });

  it("enqueues bound-month on day 1 after a kept previous month", async () => {
    const writer = await makeWriter({
      prefs: { boundMonth: true },
      spoolDates: ["2026-05-12"],
    });
    await enqueueLifecycleMail({ sql: app.sql, env: envOf(), now: () => NOW });
    const rows = await queueRows(writer.userId);
    const bound = rows.filter((r) => r.template_key === "bound-month");
    expect(bound.length).toBe(1);
    expect(bound[0]?.dedupe_key).toContain(":2026-05");
  });

  it("enqueues one invite prompt per thread 48h after the invite", async () => {
    const writer = await makeWriter({
      prefs: { invites: true },
      spoolDates: ["2026-05-30"],
    });
    const threadId = await makeThread();
    const own = owner();
    try {
      await own.sql`
        INSERT INTO notifications (recipient_id, kind, thread_id, created_at)
        VALUES (${writer.userId}, 'invited', ${threadId},
                ${minuteOf(new Date(NOW.getTime() - 72 * 3_600_000))}::timestamptz)
      `;
    } finally {
      await own.sql.end();
    }
    await enqueueLifecycleMail({ sql: app.sql, env: envOf(), now: () => NOW });
    await enqueueLifecycleMail({ sql: app.sql, env: envOf(), now: () => NOW });
    const rows = await queueRows(writer.userId);
    const invites = rows.filter((r) => r.template_key === "invite-prompt");
    expect(invites.length).toBe(1);
    expect(invites[0]?.dedupe_key).toContain(threadId);
    await dropRowsByDedupe(invites[0]?.dedupe_key ?? "");
    // Remove the bell row too, or the next test's enqueue run
    // re-enqueues the prompt (its dedupe row is gone).
    const own2 = owner();
    try {
      await own2.sql`DELETE FROM notifications WHERE recipient_id = ${writer.userId} AND kind = 'invited'`;
    } finally {
      await own2.sql.end();
    }
  });

  it("calls the WP-E digest seam and counts its rows", async () => {
    const writer = await makeWriter({
      prefs: { digest: true, lineCadence: "daily", lineWindow: "morning" },
      spoolDates: ["2026-05-30"],
    });
    const inputs: { userId: string; spoolDay: string }[] = [];
    const built = vi.fn(
      async (input: { userId: string; spoolDay: string }) => {
        inputs.push(input);
        return 1;
      },
    );
    const stats = await enqueueLifecycleMail({
      sql: app.sql,
      env: envOf(),
      now: () => NOW,
      buildDigestRows: built,
    });
    expect(built).toHaveBeenCalled();
    expect(stats.digestRows ?? 0).toBeGreaterThanOrEqual(1);
    expect(inputs[0]?.userId).toBe(writer.userId);
    expect(inputs[0]?.spoolDay).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("per-stream kill switch blocks enqueue for that stream only", async () => {
    const writer = await makeWriter({
      prefs: { lineCadence: "daily", lineWindow: "morning", invites: true },
      spoolDates: ["2026-05-30"],
    });
    await enqueueLifecycleMail({
      sql: app.sql,
      env: envOf({ LIFECYCLE_LINE_ENABLED: "0" }),
      now: () => NOW,
    });
    const rows = await queueRows(writer.userId);
    expect(rows.some((r) => r.template_key === "line-letter")).toBe(false);
  });

  async function insertDueRow(
    userId: string,
    stream: string,
    templateKey: string,
    dedupeKey: string,
  ): Promise<void> {
    await app.sql`
      INSERT INTO email_send_queue
        (user_id, stream, template_key, dedupe_key, scheduled_for, status, attempts, created_at)
      VALUES (${userId}, ${stream}, ${templateKey}, ${dedupeKey},
              ${minuteOf(new Date(NOW.getTime() - 3_600_000))}::timestamptz,
              'queued', 0, ${minuteOf(NOW)}::timestamptz)
    `;
  }

  function stubDeliver(): Mock<LifecycleDelivery> {
    return vi.fn(async () => ({
      outcome: "sent" as const,
      providerId: "stub-provider-1",
    })) as unknown as Mock<LifecycleDelivery>;
  }

  async function dropRowsByDedupe(dedupeKey: string): Promise<void> {
    await app.sql`DELETE FROM email_send_queue WHERE dedupe_key = ${dedupeKey}`;
  }

  it("drain: line wins the day slot; the digest row rolls to the next slot", async () => {
    const writer = await makeWriter({
      prefs: { lineCadence: "daily", lineWindow: "morning", digest: true },
      spoolDates: ["2026-05-30"],
    });
    const hmac = emailHmacFor(writer.email, TEST_KEY);
    await insertDueRow(writer.userId, "digest", "thread-digest", `test-digest:${hmac}`);
    await insertDueRow(writer.userId, "line", "line-letter", `test-line:${hmac}`);
    const deliver = stubDeliver();
    const stats = await drainLifecycleMail({
      sql: app.sql,
      env: envOf(),
      now: () => NOW,
      deliver,
      hmacKey: TEST_KEY,
      resolveRecipientEmail: async () => writer.email,
    });
    expect(stats.sent).toBe(1);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0]?.[0]?.templateKey).toBe("line-letter");
    const rows = await queueRows(writer.userId);
    const digest = rows.find((r) => r.template_key === "thread-digest");
    expect(digest?.status).toBe("queued");
    expect(new Date(digest?.scheduled_for as string).getTime()).toBeGreaterThan(
      NOW.getTime(),
    );
  });

  it("drain: suppressed recipients never reach the provider", async () => {
    const writer = await makeWriter({
      prefs: { lineCadence: "daily", lineWindow: "morning" },
      spoolDates: ["2026-05-30"],
    });
    const hmac = emailHmacFor(writer.email, TEST_KEY);
    await suppressEmailHmac(app.sql, hmac, "bounce", NOW);
    await insertDueRow(writer.userId, "line", "line-letter", `test-supp:${hmac}`);
    const deliver = stubDeliver();
    const stats = await drainLifecycleMail({
      sql: app.sql,
      env: envOf(),
      now: () => NOW,
      deliver,
      hmacKey: TEST_KEY,
      resolveRecipientEmail: async () => writer.email,
    });
    expect(stats.suppressed).toBeGreaterThanOrEqual(1);
    expect(deliver).not.toHaveBeenCalled();
    const rows = await queueRows(writer.userId);
    expect(rows[0]?.status).toBe("suppressed");
    const log = await app.sql`
      SELECT status FROM email_log WHERE dedupe_key = ${`test-supp:${hmac}`}
    `;
    expect(log[0]?.status).toBe("suppressed");
  });

  it("drain: missing postal address refuses every send and logs it (G3)", async () => {
    const writer = await makeWriter({
      prefs: { lineCadence: "daily", lineWindow: "morning" },
      spoolDates: ["2026-05-30"],
    });
    const hmac = emailHmacFor(writer.email, TEST_KEY);
    await insertDueRow(writer.userId, "line", "line-letter", `test-g3:${hmac}`);
    const deliver = stubDeliver();
    const captured: string[] = [];
    const stats = await drainLifecycleMail({
      sql: app.sql,
      env: envOf({ LIFECYCLE_POSTAL_ADDRESS: "" }),
      now: () => NOW,
      deliver,
      hmacKey: TEST_KEY,
      captureError: (_thrown, code) => captured.push(code),
      resolveRecipientEmail: async () => writer.email,
    });
    expect(stats.refusedIdentity).toBeGreaterThanOrEqual(1);
    expect(captured).toContain("lifecycle-identity-missing");
    expect(deliver).not.toHaveBeenCalled();
    const rows = await queueRows(writer.userId);
    expect(rows[0]?.status).toBe("queued");
    await dropRowsByDedupe(`test-g3:${hmac}`);
  });

  it("drain: withdrawn consent skips the row without a provider call", async () => {
    const writer = await makeWriter({
      prefs: { digest: true },
      spoolDates: ["2026-05-30"],
    });
    const hmac = emailHmacFor(writer.email, TEST_KEY);
    await insertDueRow(writer.userId, "digest", "thread-digest", `test-wd:${hmac}`);
    const { withdrawConsent } = await import("./consent");
    await withdrawConsent(
      { sql: app.sql, now: () => NOW },
      { userId: writer.userId, stream: "digest", source: "one-click" },
    );
    const deliver = stubDeliver();
    await drainLifecycleMail({
      sql: app.sql,
      env: envOf(),
      now: () => NOW,
      deliver,
      hmacKey: TEST_KEY,
      resolveRecipientEmail: async () => writer.email,
    });
    expect(deliver).not.toHaveBeenCalled();
    const rows = await queueRows(writer.userId);
    expect(rows[0]?.status).toBe("skipped");
  });

  it("drain: a soft failure retries in one hour, attempts counted", async () => {
    const writer = await makeWriter({
      prefs: { lineCadence: "daily", lineWindow: "morning" },
      spoolDates: ["2026-05-30"],
    });
    const hmac = emailHmacFor(writer.email, TEST_KEY);
    await insertDueRow(writer.userId, "line", "line-letter", `test-retry:${hmac}`);
    const deliver: LifecycleDelivery = vi.fn(async () => ({
      outcome: "failed" as const,
    }));
    await drainLifecycleMail({
      sql: app.sql,
      env: envOf(),
      now: () => NOW,
      deliver,
      hmacKey: TEST_KEY,
      resolveRecipientEmail: async () => writer.email,
    });
    const rows = await app.sql`
      SELECT status, attempts, scheduled_for FROM email_send_queue
      WHERE dedupe_key = ${`test-retry:${hmac}`}
    `;
    expect(rows[0]?.status).toBe("queued");
    expect(rows[0]?.attempts).toBe(1);
    expect(
      new Date(rows[0]?.scheduled_for as unknown as string).getTime(),
    ).toBeGreaterThan(NOW.getTime() + 30 * 60_000);
  });

  it("drain: master switch off sends nothing and touches no rows", async () => {
    const writer = await makeWriter({
      prefs: { lineCadence: "daily", lineWindow: "morning" },
      spoolDates: ["2026-05-30"],
    });
    const hmac = emailHmacFor(writer.email, TEST_KEY);
    await insertDueRow(writer.userId, "line", "line-letter", `test-off:${hmac}`);
    const deliver = stubDeliver();
    const stats = await drainLifecycleMail({
      sql: app.sql,
      env: envOf({ LIFECYCLE_EMAIL_ENABLED: "" }),
      now: () => NOW,
      deliver,
      hmacKey: TEST_KEY,
      resolveRecipientEmail: async () => writer.email,
    });
    expect(stats).toEqual({});
    expect(deliver).not.toHaveBeenCalled();
    const rows = await queueRows(writer.userId);
    expect(rows[0]?.status).toBe("queued");
  });
});
