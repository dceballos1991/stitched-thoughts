import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { parseEnv } from "@/lib/env";
import { mintUnsubscribeToken } from "./consent";
import { findLifecycleQueueRow } from "./log";
import {
  ResendSendError,
  createLifecycleMailer,
  lifecycleDedupeKey,
  type MailTransport,
} from "./mailer";
import { emailHmacFor, suppressEmailHmac } from "./suppression";

// Plan 21 WP-B integration: local Postgres (plan 01 harness,
// app_runtime URL) plus a stubbed transport. No real email is ever
// sent; the master switch is on only inside these injected envs.

const describeDb = process.env.DATABASE_URL?.trim()
  ? describe
  : describe.skip;

const TEST_KEY = "test-email-hmac-key-not-a-real-secret-0123456789ab";
const TOKEN_SECRET = "test-lifecycle-token-secret-not-a-real-secret-0123456789";
const BASE = "https://stitchedthoughts.com";

function suffix(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

const ENABLED_ENV = parseEnv({
  LIFECYCLE_EMAIL_ENABLED: "1",
  LIFECYCLE_REPLY_TO: "steward desk <desk@mail.example.test>",
  LIFECYCLE_POSTAL_ADDRESS: "Stitched Thoughts, 1 Test Street, Testville",
  LIFECYCLE_TOKEN_SECRET: TOKEN_SECRET,
});

describeDb("plan 21 lifecycle mailer against local Postgres", () => {
  let app: StitchedDbClient;
  const MY_USERS = new Set<string>();
  const MY_HMACS = new Set<string>();

  function owner(): StitchedDbClient {
    const url =
      process.env.DATABASE_MIGRATION_URL?.trim() ||
      process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("a database URL is required for db tests");
    return createDbClient(url);
  }

  async function makeUser(): Promise<string> {
    const id = `life-${suffix()}`;
    MY_USERS.add(id);
    await owner().sql`
      INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
      VALUES (${id}, ${id}, ${`${id}@example.test`}, true,
              date_trunc('minute', now()), date_trunc('minute', now()))
    `;
    return id;
  }

  function track(email: string): string {
    const hmac = emailHmacFor(email, TEST_KEY);
    MY_HMACS.add(hmac);
    return hmac;
  }

  async function makeQueueRow(
    userId: string,
    stream: string,
    templateKey: string,
    dedupeKey: string,
  ): Promise<string> {
    const rows = await owner().sql<{ id: string }[]>`
      INSERT INTO email_send_queue (user_id, stream, template_key, dedupe_key, scheduled_for)
      VALUES (${userId}, ${stream}, ${templateKey}, ${dedupeKey},
              date_trunc('minute', now()))
      RETURNING id
    `;
    return rows[0]!.id;
  }

  function fakeTransport(options: { failWith?: unknown } = {}) {
    const calls: Parameters<MailTransport["send"]>[0][] = [];
    const transport: MailTransport = {
      async send(input) {
        calls.push(input);
        if (options.failWith) throw options.failWith;
        return { id: `provider-${suffix()}` };
      },
    };
    return { calls, transport };
  }

  function makeMailer(
    fake: ReturnType<typeof fakeTransport>,
    env = ENABLED_ENV,
  ) {
    return createLifecycleMailer({
      sql: app.sql,
      transport: fake.transport,
      hmacKey: TEST_KEY,
      env,
      appBaseUrl: BASE,
      now: () => new Date("2026-01-02T08:03:45.000Z"),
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
        const ids = [...MY_USERS];
        const hmacs = [...MY_HMACS];
        if (hmacs.length > 0) {
          await own.sql`DELETE FROM email_log WHERE email_hmac = ANY(${hmacs})`;
          await own.sql`DELETE FROM email_suppressions WHERE email_hmac = ANY(${hmacs})`;
        }
        if (ids.length > 0) {
          await own.sql`DELETE FROM email_send_queue WHERE user_id = ANY(${ids})`;
          await own.sql`DELETE FROM "user" WHERE id = ANY(${ids})`;
        }
      } finally {
        await own.sql.end();
      }
    } catch {
      // Best-effort cleanup only; the throwaway cluster is destroyed anyway.
    }
    await app.sql.end();
  });

  it("sends a line letter from the lifecycle identity and hands queue → log off", async () => {
    const userId = await makeUser();
    const email = `${userId}@example.test`;
    const hmac = track(email);
    const dedupeKey = lifecycleDedupeKey("line-letter", hmac, `slot-${suffix()}`);
    const queueRowId = await makeQueueRow(userId, "line", "line-letter", dedupeKey);
    const fake = fakeTransport();
    const mailer = makeMailer(fake);

    const outcome = await mailer.sendLifecycle({
      to: email,
      userId,
      stream: "line",
      templateKey: "line-letter",
      dedupeKey,
      queueRowId,
      content: {
        template: "line-letter",
        cadence: "daily",
        lineText: "the ferry was late again, and nobody on the quay minded.",
        dailyLineId: "line-2026-01-02",
      },
    });

    expect(outcome.status).toBe("sent");
    expect(fake.calls).toHaveLength(1);
    const call = fake.calls[0]!;
    expect(call.from).toBe("Stitched Thoughts <letters@mail.stitchedthoughts.com>");
    expect(call.from).not.toContain("sign-in@");
    expect(call.replyTo).toContain("desk@mail.example.test");
    const token = mintUnsubscribeToken(userId, "line", TOKEN_SECRET);
    expect(call.headers?.["List-Unsubscribe"]).toBe(
      `<${BASE}/api/email/unsubscribe?u=${userId}&s=line&t=${token}>`,
    );
    expect(call.headers?.["List-Unsubscribe-Post"]).toBe(
      "List-Unsubscribe=One-Click",
    );
    expect(call.subject).toBe("today's line.");
    expect(call.text).toContain("the ferry was late again");
    expect(call.text).toContain("1 Test Street");
    expect(call.text).toContain(`${BASE}/me`);
    expect(call.idempotencyKey).toBe(dedupeKey);

    const logRows = await app.sql`
      SELECT status, template_key, provider_id, attempts FROM email_log
      WHERE dedupe_key = ${dedupeKey}
    `;
    expect(logRows).toHaveLength(1);
    expect(logRows[0]?.status).toBe("sent");
    expect(logRows[0]?.template_key).toBe("line-letter");
    expect(logRows[0]?.provider_id).toBe(
      outcome.status === "sent" ? outcome.providerId : null,
    );

    const queueRow = await findLifecycleQueueRow(app.sql, queueRowId);
    expect(queueRow?.status).toBe("sent");
    expect(queueRow?.attempts).toBe(1);
    expect(queueRow?.providerId).toBe(logRows[0]?.provider_id);

    // Dedupe: the same key never sends twice, and the queue row is untouched.
    const again = await mailer.sendLifecycle({
      to: email,
      userId,
      stream: "line",
      templateKey: "line-letter",
      dedupeKey,
      queueRowId,
      content: {
        template: "line-letter",
        cadence: "daily",
        lineText: "the ferry was late again, and nobody on the quay minded.",
        dailyLineId: "line-2026-01-02",
      },
    });
    expect(again).toEqual({ status: "duplicate" });
    expect(fake.calls).toHaveLength(1);
  });

  it("digest send is text-free: no lead, title, or actor can ride along", async () => {
    const userId = await makeUser();
    const email = `${userId}@example.test`;
    const hmac = track(email);
    const dedupeKey = lifecycleDedupeKey("thread-digest", hmac, `slot-${suffix()}`);
    const queueRowId = await makeQueueRow(userId, "digest", "thread-digest", dedupeKey);
    const fake = fakeTransport();

    const outcome = await makeMailer(fake).sendLifecycle({
      to: email,
      userId,
      stream: "digest",
      templateKey: "thread-digest",
      dedupeKey,
      queueRowId,
      content: {
        template: "thread-digest",
        lines: [{ kind: "knotted", threadId: "thread-xyz" }],
      },
    });

    expect(outcome.status).toBe("sent");
    const text = fake.calls[0]?.text ?? "";
    expect(fake.calls[0]?.subject).toBe("a thread you are in moved.");
    expect(text).toContain("was knotted");
    expect(text).not.toContain("!");
    expect(text).not.toContain("<img");
    const queueRow = await findLifecycleQueueRow(app.sql, queueRowId);
    expect(queueRow?.status).toBe("sent");
  });

  it("suppressed address takes the silent path and marks the queue row suppressed", async () => {
    const userId = await makeUser();
    const email = `${userId}@example.test`;
    const hmac = track(email);
    await suppressEmailHmac(app.sql, hmac, "bounce");
    const dedupeKey = lifecycleDedupeKey("thread-digest", hmac, `slot-${suffix()}`);
    const queueRowId = await makeQueueRow(userId, "digest", "thread-digest", dedupeKey);
    const fake = fakeTransport();

    const outcome = await makeMailer(fake).sendLifecycle({
      to: email,
      userId,
      stream: "digest",
      templateKey: "thread-digest",
      dedupeKey,
      queueRowId,
      content: {
        template: "thread-digest",
        lines: [{ kind: "moved", threadId: "t1" }],
      },
    });

    expect(outcome).toEqual({ status: "suppressed" });
    expect(fake.calls).toHaveLength(0);
    const logRows = await app.sql`
      SELECT status, provider_id FROM email_log WHERE dedupe_key = ${dedupeKey}
    `;
    expect(logRows[0]?.status).toBe("suppressed");
    expect(logRows[0]?.provider_id).toBeNull();
    const queueRow = await findLifecycleQueueRow(app.sql, queueRowId);
    expect(queueRow?.status).toBe("suppressed");
  });

  it("permanent provider failure logs failed with its bounce class and fails the queue row", async () => {
    const userId = await makeUser();
    const email = `${userId}@example.test`;
    const hmac = track(email);
    const dedupeKey = lifecycleDedupeKey("bound-month", hmac, `slot-${suffix()}`);
    const queueRowId = await makeQueueRow(userId, "bound-month", "bound-month", dedupeKey);
    const fake = fakeTransport({
      failWith: new ResendSendError("validation_error", 422),
    });

    const outcome = await makeMailer(fake).sendLifecycle({
      to: email,
      userId,
      stream: "bound-month",
      templateKey: "bound-month",
      dedupeKey,
      queueRowId,
      content: { template: "bound-month" },
    });

    expect(outcome).toEqual({ status: "failed", bounceClass: "permanent" });
    const logRows = await app.sql`
      SELECT status FROM email_log WHERE dedupe_key = ${dedupeKey}
    `;
    expect(logRows[0]?.status).toBe("failed");
    const queueRow = await findLifecycleQueueRow(app.sql, queueRowId);
    expect(queueRow?.status).toBe("failed");
    expect(queueRow?.attempts).toBe(1);
  });

  it("master switch off sends nothing and leaves the queue row queued (G2)", async () => {
    const userId = await makeUser();
    const email = `${userId}@example.test`;
    const hmac = track(email);
    const dedupeKey = lifecycleDedupeKey("thread-digest", hmac, `slot-${suffix()}`);
    const queueRowId = await makeQueueRow(userId, "digest", "thread-digest", dedupeKey);
    const fake = fakeTransport();
    const offEnv = parseEnv({
      LIFECYCLE_REPLY_TO: "desk@mail.example.test",
      LIFECYCLE_POSTAL_ADDRESS: "Stitched Thoughts, 1 Test Street, Testville",
      LIFECYCLE_TOKEN_SECRET: TOKEN_SECRET,
    });

    const outcome = await makeMailer(fake, offEnv).sendLifecycle({
      to: email,
      userId,
      stream: "digest",
      templateKey: "thread-digest",
      dedupeKey,
      queueRowId,
      content: {
        template: "thread-digest",
        lines: [{ kind: "moved", threadId: "t1" }],
      },
    });

    expect(outcome).toEqual({ status: "refused", reason: "master-off" });
    expect(fake.calls).toHaveLength(0);
    const logRows = await app.sql`
      SELECT count(*)::int AS n FROM email_log WHERE dedupe_key = ${dedupeKey}
    `;
    expect(logRows[0]?.n).toBe(0);
    const queueRow = await findLifecycleQueueRow(app.sql, queueRowId);
    expect(queueRow?.status).toBe("queued");
  });
});
