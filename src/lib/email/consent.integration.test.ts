import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { DEFAULT_EMAIL_PREFERENCES } from "@/domain/rules";
import type { EmailPreferences } from "@/domain/types";
import {
  getPreferences,
  grantConsent,
  readConsent,
  setPreferences,
  signupConsentMetadata,
  withdrawConsent,
} from "./consent";
import { emailHmacFor } from "./suppression";

// Plan 21 WP-A integration: local Postgres (plan 01 harness,
// app_runtime URL). Consent functions run as app_runtime — the
// grant shape (no DELETE on the ledger) is itself under test.

const describeDb = process.env.DATABASE_URL?.trim()
  ? describe
  : describe.skip;

const TEST_KEY = "test-email-hmac-key-not-a-real-secret-0123456789ab";

function suffix(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

const MY_USERS = new Set<string>();

describeDb("plan 21 consent ledger against local Postgres", () => {
  let app: StitchedDbClient;

  function owner(): StitchedDbClient {
    const url =
      process.env.DATABASE_MIGRATION_URL?.trim() ||
      process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("a database URL is required for db tests");
    return createDbClient(url);
  }

  async function makeUser(): Promise<string> {
    const id = `consent-${suffix()}`;
    MY_USERS.add(id);
    await owner().sql`
      INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
      VALUES (${id}, ${id}, ${`${id}@example.test`}, true,
              date_trunc('minute', now()), date_trunc('minute', now()))
    `;
    return id;
  }

  function hmacFor(userId: string): string {
    return emailHmacFor(`${userId}@example.test`, TEST_KEY);
  }

  function prefs(patch: Partial<EmailPreferences> = {}): EmailPreferences {
    return { ...DEFAULT_EMAIL_PREFERENCES, ...patch };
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
        if (ids.length > 0) {
          await own.sql`DELETE FROM email_send_queue WHERE user_id = ANY(${ids})`;
          await own.sql`DELETE FROM email_consents WHERE user_id = ANY(${ids})`;
          await own.sql`DELETE FROM email_preferences WHERE user_id = ANY(${ids})`;
          await own.sql`DELETE FROM "session" WHERE user_id = ANY(${ids})`;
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

  it("defaults to all-off preferences and no consent", async () => {
    const userId = await makeUser();
    expect(await getPreferences({ sql: app.sql }, userId)).toEqual(
      DEFAULT_EMAIL_PREFERENCES,
    );
    expect(await readConsent({ sql: app.sql }, userId, "digest")).toBe(false);
  });

  it("grant is idempotent and reads back open", async () => {
    const userId = await makeUser();
    const deps = { sql: app.sql };
    const first = await grantConsent(deps, {
      userId,
      emailHmac: hmacFor(userId),
      stream: "line",
      source: "claim",
      locale: "en",
      window: "morning",
    });
    const second = await grantConsent(deps, {
      userId,
      emailHmac: hmacFor(userId),
      stream: "line",
      source: "claim",
      locale: "en",
      window: "evening",
    });
    expect(first.granted).toBe(true);
    expect(first.window).toBe("morning");
    expect(second.window).toBe("morning");
    expect(second.at).toBe(first.at);
    expect(await readConsent(deps, userId, "line")).toBe(true);
    const rows = await app.sql`
      SELECT count(*)::int AS n FROM email_consents WHERE user_id = ${userId}
    `;
    expect(rows[0]?.n).toBe(1);
  });

  it("withdraw stamps the open row once and replays as false", async () => {
    const userId = await makeUser();
    const deps = { sql: app.sql };
    await grantConsent(deps, {
      userId,
      emailHmac: hmacFor(userId),
      stream: "digest",
      source: "preference-centre",
      locale: "en",
    });
    expect(
      await withdrawConsent(deps, {
        userId,
        stream: "digest",
        source: "one-click",
      }),
    ).toBe(true);
    expect(await readConsent(deps, userId, "digest")).toBe(false);
    expect(
      await withdrawConsent(deps, {
        userId,
        stream: "digest",
        source: "one-click",
      }),
    ).toBe(false);
    // History is kept: the withdrawn row remains in the ledger.
    const rows = await app.sql`
      SELECT withdrawn_at FROM email_consents WHERE user_id = ${userId}
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.withdrawn_at).not.toBeNull();
  });

  it("setPreferences diffs streams through the ledger", async () => {
    const userId = await makeUser();
    const deps = { sql: app.sql };
    const meta = {
      source: "preference-centre" as const,
      locale: "en",
      emailHmac: hmacFor(userId),
    };

    const granted = await setPreferences(
      deps,
      userId,
      prefs({ lineCadence: "weekly", lineWindow: "evening", digest: true }),
      meta,
    );
    expect(granted.lineCadence).toBe("weekly");
    expect(await readConsent(deps, userId, "line")).toBe(true);
    expect(await readConsent(deps, userId, "digest")).toBe(true);
    expect(await readConsent(deps, userId, "invites")).toBe(false);

    // Pause-only change: no ledger rows move.
    const paused = await setPreferences(
      deps,
      userId,
      prefs({
        lineCadence: "weekly",
        lineWindow: "evening",
        digest: true,
        pausedUntil: "2027-01-31",
      }),
      meta,
    );
    expect(paused.pausedUntil).toBe("2027-01-31");
    const afterPause = await app.sql`
      SELECT count(*)::int AS n FROM email_consents WHERE user_id = ${userId}
    `;
    expect(afterPause[0]?.n).toBe(2);

    // Window change while granted: old line row closes, new one opens.
    await setPreferences(
      deps,
      userId,
      prefs({ lineCadence: "weekly", lineWindow: "morning", digest: false }),
      meta,
    );
    expect(await readConsent(deps, userId, "digest")).toBe(false);
    const lineRows = (await app.sql`
      SELECT "window", withdrawn_at FROM email_consents
      WHERE user_id = ${userId} AND stream = 'line'
      ORDER BY granted_at, "window"
    `) as { window: string | null; withdrawn_at: unknown }[];
    expect(lineRows).toHaveLength(2);
    expect(lineRows.filter((r) => r.withdrawn_at !== null)).toHaveLength(1);
    expect(lineRows.filter((r) => r.withdrawn_at === null)[0]?.window).toBe("morning");

    // Cadence off forces the window null and withdraws line consent.
    const off = await setPreferences(deps, userId, prefs({ lineWindow: "evening" }), meta);
    expect(off.lineWindow).toBeNull();
    expect(await readConsent(deps, userId, "line")).toBe(false);
    expect(await getPreferences(deps, userId)).toEqual(DEFAULT_EMAIL_PREFERENCES);
  });

  it("signup writes source signup with default-checked metadata, windowless", async () => {
    const userId = await makeUser();
    const deps = { sql: app.sql };
    const letters = { weekly: true, daily: false };
    // W13: the presented-default verdict stamps alongside the
    // boxes (ip basis carries the country code, never an IP).
    const region = {
      defaultChecked: true,
      regionBasis: "ip" as const,
      country: "US",
    };
    const saved = await setPreferences(
      deps,
      userId,
      prefs({ lineCadence: "weekly" }),
      {
        source: "signup",
        locale: "en",
        emailHmac: hmacFor(userId),
        metadata: signupConsentMetadata(letters, region),
      },
    );
    expect(saved.lineCadence).toBe("weekly");
    expect(saved.lineWindow).toBeNull();
    expect(await readConsent(deps, userId, "line")).toBe(true);
    expect(await getPreferences(deps, userId)).toEqual(
      prefs({ lineCadence: "weekly" }),
    );
    const rows = (await app.sql`
      SELECT source, "window", metadata FROM email_consents
      WHERE user_id = ${userId} AND stream = 'line'
    `) as {
      source: string;
      window: string | null;
      metadata: Record<string, unknown> | null;
    }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.source).toBe("signup");
    expect(rows[0]?.window).toBeNull();
    expect(rows[0]?.metadata).toEqual({
      signup: true,
      defaultChecked: true,
      regionBasis: "ip",
      country: "US",
      weekly: true,
      daily: false,
    });
    // The grant event itself carries the metadata back out.
    const event = await grantConsent(deps, {
      userId,
      emailHmac: hmacFor(userId),
      stream: "line",
      source: "signup",
      locale: "en",
      metadata: signupConsentMetadata(letters, region),
    });
    expect(event.source).toBe("signup");
    expect(event.metadata).toEqual({
      signup: true,
      defaultChecked: true,
      regionBasis: "ip",
      country: "US",
      weekly: true,
      daily: false,
    });
  });

  it("the ledger refuses DELETE for app_runtime (append-only grant)", async () => {
    const userId = await makeUser();
    await grantConsent({ sql: app.sql }, {
      userId,
      emailHmac: hmacFor(userId),
      stream: "invites",
      source: "claim",
      locale: "en",
    });
    await expect(
      app.sql`DELETE FROM email_consents WHERE user_id = ${userId}`,
    ).rejects.toThrow(/permission denied/);
  });

  it("the partial unique index refuses a second open row", async () => {
    const userId = await makeUser();
    const hmac = hmacFor(userId);
    await app.sql`
      INSERT INTO email_consents (user_id, stream, email_hmac, source, copy_version, locale, granted_at)
      VALUES (${userId}, 'digest', ${hmac}, 'claim', 'lifecycle-v1', 'en', date_trunc('minute', now()))
    `;
    await expect(
      app.sql`
        INSERT INTO email_consents (user_id, stream, email_hmac, source, copy_version, locale, granted_at)
        VALUES (${userId}, 'digest', ${hmac}, 'claim', 'lifecycle-v1', 'en', date_trunc('minute', now()))
      `,
    ).rejects.toThrow(/duplicate key|unique/);
  });

  it("tombstone_self deletes consent, preferences, and queued sends", async () => {
    const userId = await makeUser();
    const deps = { sql: app.sql };
    await setPreferences(
      deps,
      userId,
      prefs({ digest: true }),
      {
        source: "preference-centre",
        locale: "en",
        emailHmac: hmacFor(userId),
      },
    );
    await app.sql`
      INSERT INTO email_send_queue (user_id, stream, template_key, dedupe_key, scheduled_for)
      VALUES (${userId}, 'digest', 'thread-digest', ${`dedupe-${suffix()}`},
              date_trunc('minute', now()))
    `;
    const token = `tok-${suffix()}`;
    await owner().sql`
      INSERT INTO "session" (id, user_id, token, expires_at, created_at, updated_at)
      VALUES (${`sess-${suffix()}`}, ${userId}, ${token},
              now() + interval '1 day', date_trunc('minute', now()), date_trunc('minute', now()))
    `;
    await app.sql.begin(async (tx) => {
      await tx`SELECT set_config('app.session_token_hash', ${token}, true)`;
      await tx`SELECT restricted.tombstone_self()`;
    });
    const consents = await app.sql`
      SELECT count(*)::int AS n FROM email_consents WHERE user_id = ${userId}
    `;
    const prefsRows = await app.sql`
      SELECT count(*)::int AS n FROM email_preferences WHERE user_id = ${userId}
    `;
    const queued = await app.sql`
      SELECT count(*)::int AS n FROM email_send_queue WHERE user_id = ${userId}
    `;
    expect(consents[0]?.n).toBe(0);
    expect(prefsRows[0]?.n).toBe(0);
    expect(queued[0]?.n).toBe(0);
  });
});
