import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { createResendMailer, type MailTransport } from "./mailer";
import {
  emailHmacFor,
  isSuppressed,
  suppressEmailHmac,
} from "./suppression";

// Plan 12 integration: local Postgres (plan 01 harness, app_runtime URL)
// plus a fake Resend transport injected into createResendMailer. No real
// provider, no real secrets — TEST_KEY is a throwaway test value.

const describeDb = process.env.DATABASE_URL?.trim()
  ? describe
  : describe.skip;

const TEST_KEY = "test-email-hmac-key-not-a-real-secret-0123456789ab";

type SentInput = Parameters<MailTransport["send"]>[0];

function fakeTransport(options: { fail?: boolean } = {}) {
  const calls: SentInput[] = [];
  const transport: MailTransport = {
    async send(input) {
      calls.push(input);
      if (options.fail) {
        throw new Error("provider down (test)");
      }
      // Unique per test-file instance: provider ids join webhook events to
      // log rows, so collisions across tests would cross-wire lookups.
      return { id: `test-provider-${suffix()}-${calls.length}` };
    },
  };
  return { calls, transport };
}

/** postgres.js on this stack returns timestamptz values as strings. */
function asDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

function suffix(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

describeDb("plan 12 mailer against local Postgres", () => {
  let app: StitchedDbClient;
  const trackedHmacs: string[] = [];

  function track(email: string): string {
    const hmac = emailHmacFor(email, TEST_KEY);
    trackedHmacs.push(hmac);
    return hmac;
  }

  function makeMailer(
    fake: ReturnType<typeof fakeTransport>,
    extra: Parameters<typeof createResendMailer>[0] = {},
  ) {
    return createResendMailer({
      sql: app.sql,
      transport: fake.transport,
      hmacKey: TEST_KEY,
      ...extra,
    });
  }

  async function rowByDedupe(dedupeKey: string) {
    const rows = await app.sql<Record<string, unknown>[]>`
      SELECT * FROM email_log WHERE dedupe_key = ${dedupeKey}
    `;
    return rows[0];
  }

  beforeAll(() => {
    const url = process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("DATABASE_URL is required for db tests");
    app = createDbClient(url);
  });

  afterAll(async () => {
    try {
      const ownerUrl =
        process.env.DATABASE_MIGRATION_URL?.trim() ||
        process.env.DATABASE_URL?.trim();
      if (ownerUrl && trackedHmacs.length > 0) {
        const owner = createDbClient(ownerUrl);
        try {
          await owner.sql`
            DELETE FROM email_log WHERE email_hmac = ANY(${trackedHmacs})
          `;
          await owner.sql`
            DELETE FROM email_suppressions WHERE email_hmac = ANY(${trackedHmacs})
          `;
        } finally {
          await owner.sql.end();
        }
      }
    } catch {
      // Best-effort cleanup only; the throwaway cluster is destroyed anyway.
    }
    await app.sql.end();
  });

  it("sendMagicLink sends once and logs a sent row with provider id", async () => {
    const fake = fakeTransport();
    const mailer = makeMailer(fake);
    const email = `writer-${suffix()}@example.com`;
    const hmac = track(email);
    const token = `tok-${suffix()}`;
    const url = `https://stitchedthoughts.com/sign-in/continue?token=${token}`;
    const expectedDedupe = `magic:${hmac}:${createHash("sha256").update(token).digest("hex")}`;

    const result = await mailer.sendMagicLink({ to: email, url });

    expect(result).toEqual({ sent: true });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]?.idempotencyKey).toBe(expectedDedupe);
    expect(fake.calls[0]?.to).toBe(email);
    expect(fake.calls[0]?.subject).toBe("your link to stitched thoughts.");
    expect(fake.calls[0]?.from).toContain("@");

    const row = await rowByDedupe(expectedDedupe);
    expect(row?.status).toBe("sent");
    expect(String(row?.provider_id)).toContain("test-provider-");
    expect(row?.attempts).toBe(1);
    expect(row?.template_key).toBe("magic-link");
    expect(asDate(row?.sent_at).getUTCSeconds()).toBe(0);
    expect(asDate(row?.created_at).getUTCSeconds()).toBe(0);
    const serialised = JSON.stringify(row ?? {});
    expect(serialised).not.toContain(email);
    expect(serialised).not.toContain(token);
  });

  it("duplicate dedupe key sends only once", async () => {
    const fake = fakeTransport();
    const mailer = makeMailer(fake);
    const email = `dup-${suffix()}@example.com`;
    track(email);
    const url = `https://stitchedthoughts.com/sign-in/continue?token=tok-dup-${suffix()}`;

    expect(await mailer.sendMagicLink({ to: email, url })).toEqual({
      sent: true,
    });
    expect(await mailer.sendMagicLink({ to: email, url })).toEqual({
      sent: false,
    });
    expect(fake.calls).toHaveLength(1);
  });

  it("suppressed address takes the silent path: no provider call, suppressed row", async () => {
    const fake = fakeTransport();
    const mailer = makeMailer(fake);
    const email = `blocked-${suffix()}@example.com`;
    const hmac = track(email);
    await suppressEmailHmac(app.sql, hmac, "bounce");
    expect(await isSuppressed(hmac, app.sql)).toBe(true);

    const token = `tok-${suffix()}`;
    const result = await mailer.sendMagicLink({
      to: email,
      url: `https://stitchedthoughts.com/sign-in/continue?token=${token}`,
    });

    expect(result).toEqual({ sent: false });
    expect(fake.calls).toHaveLength(0);
    const dedupe = `magic:${hmac}:${createHash("sha256").update(token).digest("hex")}`;
    const row = await rowByDedupe(dedupe);
    expect(row?.status).toBe("suppressed");
    expect(row?.attempts).toBe(1);
    expect(row?.provider_id).toBeNull();
  });

  it("disposable-domain address takes the identical suppressed path", async () => {
    const fake = fakeTransport();
    const mailer = makeMailer(fake);
    const email = `throw-${suffix()}@mailinator.com`;
    const hmac = track(email);
    const token = `tok-${suffix()}`;

    const result = await mailer.sendMagicLink({
      to: email,
      url: `https://stitchedthoughts.com/sign-in/continue?token=${token}`,
    });

    expect(result).toEqual({ sent: false });
    expect(fake.calls).toHaveLength(0);
    const dedupe = `magic:${hmac}:${createHash("sha256").update(token).digest("hex")}`;
    const row = await rowByDedupe(dedupe);
    expect(row?.status).toBe("suppressed");
    expect(row?.attempts).toBe(1);
    expect(row?.provider_id).toBeNull();
  });

  it("failed provider send logs failed and returns sent:false", async () => {
    const fake = fakeTransport({ fail: true });
    const mailer = makeMailer(fake);
    const email = `fail-${suffix()}@example.com`;
    const hmac = track(email);
    const token = `tok-${suffix()}`;

    const result = await mailer.sendMagicLink({
      to: email,
      url: `https://stitchedthoughts.com/sign-in/continue?token=${token}`,
    });

    expect(result).toEqual({ sent: false });
    expect(fake.calls).toHaveLength(1);
    const dedupe = `magic:${hmac}:${createHash("sha256").update(token).digest("hex")}`;
    const row = await rowByDedupe(dedupe);
    expect(row?.status).toBe("failed");
    expect(row?.attempts).toBe(1);
    expect(row?.provider_id).toBeNull();
  });

  it("gmail canonical forms dedupe to one HMAC across sends", async () => {
    const fake = fakeTransport();
    const mailer = makeMailer(fake);
    const stamp = suffix();
    const dotted = `First.${stamp}@googlemail.com`;
    const plain = `first${stamp}@gmail.com`;
    // Both canonicalise to first<stamp>@gmail.com.
    expect(track(dotted)).toBe(track(plain));

    await mailer.sendMagicLink({
      to: dotted,
      url: `https://stitchedthoughts.com/sign-in/continue?token=a-${stamp}`,
    });
    await mailer.sendMagicLink({
      to: plain,
      url: `https://stitchedthoughts.com/sign-in/continue?token=b-${stamp}`,
    });

    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[0]?.to).toBe(`first${stamp}@gmail.com`);
    expect(fake.calls[1]?.to).toBe(`first${stamp}@gmail.com`);
    const hmac = emailHmacFor(plain, TEST_KEY);
    const rows = await app.sql<{ email_hmac: string }[]>`
      SELECT email_hmac FROM email_log WHERE email_hmac = ${hmac}
    `;
    expect(rows).toHaveLength(2);
  });

  it("passkey notices send through the same log/dedupe path", async () => {
    const fixedNow = new Date("2026-01-02T03:04:05.000Z");
    const fake = fakeTransport();
    const mailer = makeMailer(fake, { now: () => fixedNow });
    const email = `keys-${suffix()}@example.com`;
    const hmac = track(email);

    await mailer.sendPasskeyNotice({ to: email, kind: "added" });
    await mailer.sendPasskeyNotice({ to: email, kind: "added" });
    await mailer.sendPasskeyNotice({ to: email, kind: "removed" });

    // Same-minute duplicate "added" dedupes; "removed" is its own event.
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[0]?.subject).toBe("a passkey was added.");
    expect(fake.calls[1]?.subject).toBe("a passkey was removed.");
    const rows = await app.sql<{ template_key: string; status: string }[]>`
      SELECT template_key, status FROM email_log WHERE email_hmac = ${hmac}
    `;
    expect(rows.map((r) => r.template_key).sort()).toEqual([
      "passkey-added",
      "passkey-removed",
    ]);
    expect(rows.every((r) => r.status === "sent")).toBe(true);
  });

  it("owner reveal alert sends stitch and moderator ids only", async () => {
    const fake = fakeTransport();
    const mailer = makeMailer(fake);
    const email = `founder-${suffix()}@example.com`;
    const hmac = track(email);
    const stitchId = `11111111-2222-3333-4444-${suffix().padEnd(12, "0").slice(0, 12)}`;

    await mailer.sendOwnerRevealAlert({
      to: email,
      stitchId,
      moderatorId: "moderator-writer-sentinel",
      at: new Date("2026-01-02T03:04:45.000Z"),
    });

    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]?.text).toContain(stitchId);
    expect(fake.calls[0]?.text).toContain("moderator-writer-sentinel");
    expect(fake.calls[0]?.text).toContain("2026-01-02T03:04:00.000Z");
    const rows = await app.sql<{ template_key: string; status: string }[]>`
      SELECT template_key, status FROM email_log WHERE email_hmac = ${hmac}
    `;
    expect(rows).toEqual([
      { template_key: "owner-reveal-alert", status: "sent" },
    ]);
  });

  it("email_log has no user_id or raw email column; suppressions are HMAC-only", async () => {
    const logCols = await app.sql<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'email_log'
    `;
    const names = logCols.map((c) => c.column_name);
    expect(names).not.toContain("user_id");
    expect(names).not.toContain("email");
    expect(names).toContain("email_hmac");
    expect(names).toContain("dedupe_key");

    const supCols = await app.sql<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'email_suppressions'
    `;
    expect(supCols.map((c) => c.column_name).sort()).toEqual([
      "created_at",
      "email_hmac",
      "reason",
    ]);
  });
});
