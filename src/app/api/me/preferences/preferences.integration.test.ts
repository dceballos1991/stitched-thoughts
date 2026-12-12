import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { DEFAULT_EMAIL_PREFERENCES } from "@/domain/rules";
import type { EmailPreferences } from "@/domain/types";
import { readConsent } from "@/lib/email/consent";
import { emailHmacFor } from "@/lib/email/suppression";
import {
  PreferenceValidationError,
  readPreferences,
  writePreferences,
  type PreferenceChangeKind,
} from "./core";

// Plan 21 WP-D integration: local Postgres (plan 01 harness,
// app_runtime URL). The core runs with an injected grant-HMAC
// resolver and analytics capture; session resolution itself is
// plan 03's requireWriter, covered by the auth suite.

const describeDb = process.env.DATABASE_URL?.trim()
  ? describe
  : describe.skip;

const TEST_KEY = "test-email-hmac-key-not-a-real-secret-0123456789ab";
const NOW = new Date("2026-12-12T10:00:00Z");

function suffix(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

const MY_USERS = new Set<string>();

describeDb("plan 21 WP-D preference core against local Postgres", () => {
  let app: StitchedDbClient;

  function owner(): StitchedDbClient {
    const url =
      process.env.DATABASE_MIGRATION_URL?.trim() ||
      process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("a database URL is required for db tests");
    return createDbClient(url);
  }

  async function makeUser(): Promise<string> {
    const id = `prefs-${suffix()}`;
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

  function harness(userId: string, kinds: PreferenceChangeKind[]) {
    return {
      sql: app.sql,
      now: () => NOW,
      resolveEmailHmac: async () => hmacFor(userId),
      track: async (kind: PreferenceChangeKind) => {
        kinds.push(kind);
      },
    };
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

  it("reads the all-off defaults before any save", async () => {
    const userId = await makeUser();
    expect(await readPreferences({ sql: app.sql }, userId)).toEqual(
      DEFAULT_EMAIL_PREFERENCES,
    );
  });

  it("grants through the ledger with the centre source and emits kinds", async () => {
    const userId = await makeUser();
    const kinds: PreferenceChangeKind[] = [];
    const writer = { userId, sessionTokenHash: "unused-by-injected-resolver" };
    const saved = await writePreferences(
      harness(userId, kinds),
      writer,
      prefs({
        lineCadence: "weekly",
        lineWindow: "morning",
        digest: true,
      }),
      { source: "preference-centre", locale: "en" },
    );
    expect(saved).toEqual(
      prefs({ lineCadence: "weekly", lineWindow: "morning", digest: true }),
    );
    expect(kinds).toEqual(["line", "digest"]);
    expect(await readConsent({ sql: app.sql }, userId, "line")).toBe(true);
    expect(await readConsent({ sql: app.sql }, userId, "digest")).toBe(true);
    const rows = await app.sql`
      SELECT stream, source, "window" FROM email_consents
      WHERE user_id = ${userId} AND withdrawn_at IS NULL
    `;
    expect(rows.map((r) => r.stream).sort()).toEqual(["digest", "line"]);
    expect(rows.every((r) => r.source === "preference-centre")).toBe(true);
    expect(rows.find((r) => r.stream === "line")?.window).toBe("morning");
  });

  it("stamps claim grants from the claim source, then withdraws from the centre", async () => {
    const userId = await makeUser();
    const kinds: PreferenceChangeKind[] = [];
    const writer = { userId, sessionTokenHash: "unused-by-injected-resolver" };
    await writePreferences(
      harness(userId, kinds),
      writer,
      prefs({ invites: true }),
      { source: "claim", locale: "es" },
    );
    const granted = await app.sql`
      SELECT source, locale FROM email_consents
      WHERE user_id = ${userId} AND stream = 'invites' AND withdrawn_at IS NULL
    `;
    expect(granted[0]?.source).toBe("claim");
    expect(granted[0]?.locale).toBe("es");
    expect(kinds).toEqual(["invites"]);

    kinds.length = 0;
    await writePreferences(
      harness(userId, kinds),
      writer,
      prefs(),
      { source: "preference-centre", locale: "en" },
    );
    expect(await readConsent({ sql: app.sql }, userId, "invites")).toBe(false);
    expect(kinds).toEqual(["invites"]);
    const withdrawn = await app.sql`
      SELECT withdrawn_at FROM email_consents
      WHERE user_id = ${userId} AND stream = 'invites'
    `;
    expect(withdrawn[0]?.withdrawn_at).not.toBeNull();
  });

  it("refuses a windowless line cadence and writes nothing", async () => {
    const userId = await makeUser();
    const writer = { userId, sessionTokenHash: "unused-by-injected-resolver" };
    await expect(
      writePreferences(
        harness(userId, []),
        writer,
        { ...prefs(), lineCadence: "weekly", lineWindow: null },
        { source: "preference-centre", locale: "en" },
      ),
    ).rejects.toBeInstanceOf(PreferenceValidationError);
    expect(await readPreferences({ sql: app.sql }, userId)).toEqual(
      DEFAULT_EMAIL_PREFERENCES,
    );
    expect(await readConsent({ sql: app.sql }, userId, "line")).toBe(false);
  });

  it("a pause-only save defers without touching the ledger", async () => {
    const userId = await makeUser();
    const kinds: PreferenceChangeKind[] = [];
    const writer = { userId, sessionTokenHash: "unused-by-injected-resolver" };
    await writePreferences(
      harness(userId, kinds),
      writer,
      prefs({ digest: true }),
      { source: "preference-centre", locale: "en" },
    );
    const before = await app.sql`
      SELECT count(*)::int AS n FROM email_consents WHERE user_id = ${userId}
    `;
    kinds.length = 0;
    const saved = await writePreferences(
      harness(userId, kinds),
      writer,
      prefs({ digest: true, pausedUntil: "2027-01-11" }),
      { source: "preference-centre", locale: "en" },
    );
    expect(saved.pausedUntil).toBe("2027-01-11");
    expect(kinds).toEqual(["paused"]);
    expect(await readConsent({ sql: app.sql }, userId, "digest")).toBe(true);
    const after = await app.sql`
      SELECT count(*)::int AS n FROM email_consents WHERE user_id = ${userId}
    `;
    expect(after[0]?.n).toBe(before[0]?.n);
  });
});
