import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { DEFAULT_EMAIL_PREFERENCES } from "@/domain/rules";
import type { EmailPreferences } from "@/domain/types";
import {
  getPreferences,
  mintUnsubscribeToken,
  readConsent,
  setPreferences,
} from "@/lib/email/consent";
import { emailHmacFor } from "@/lib/email/suppression";
import { GET, POST } from "./route";

// Plan 21 WP-F integration: local Postgres (plan 01 harness,
// app_runtime URL). Handlers run for real — token verification,
// rate limiting, ledger withdrawal and the preferences sync are
// all exercised against the database. Test-only secret values.

const describeDb = process.env.DATABASE_URL?.trim()
  ? describe
  : describe.skip;

const TEST_TOKEN_SECRET = "test-lifecycle-token-secret-not-a-real-secret-0123456789";
const TEST_HMAC_KEY = "test-email-hmac-key-not-a-real-secret-0123456789ab";

function suffix(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

const MY_USERS = new Set<string>();

describeDb("plan 21 WP-F unsubscribe endpoints", () => {
  let app: StitchedDbClient;
  let ipCounter = 0;

  function owner(): StitchedDbClient {
    const url =
      process.env.DATABASE_MIGRATION_URL?.trim() ||
      process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("a database URL is required for db tests");
    return createDbClient(url);
  }

  /** A fresh source IP per scenario so rate-limit windows never bleed between tests. */
  function freshIp(): string {
    ipCounter += 1;
    return `198.51.100.${(ipCounter % 250) + 1}`;
  }

  async function makeUser(): Promise<string> {
    const id = `unsub-${suffix()}`;
    MY_USERS.add(id);
    await owner().sql`
      INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
      VALUES (${id}, ${id}, ${`${id}@example.test`}, true,
              date_trunc('minute', now()), date_trunc('minute', now()))
    `;
    return id;
  }

  function prefs(patch: Partial<EmailPreferences> = {}): EmailPreferences {
    return { ...DEFAULT_EMAIL_PREFERENCES, ...patch };
  }

  async function grantDigestAndLine(userId: string): Promise<void> {
    await setPreferences(
      { sql: app.sql },
      userId,
      prefs({ lineCadence: "weekly", lineWindow: "morning", digest: true }),
      {
        source: "preference-centre",
        locale: "en",
        emailHmac: emailHmacFor(`${userId}@example.test`, TEST_HMAC_KEY),
      },
    );
  }

  function link(userId: string, stream: string, token: string): string {
    return `http://localhost/api/email/unsubscribe?u=${encodeURIComponent(userId)}&s=${encodeURIComponent(stream)}&t=${encodeURIComponent(token)}`;
  }

  function tokenFor(userId: string, stream: Parameters<typeof mintUnsubscribeToken>[1]): string {
    return mintUnsubscribeToken(userId, stream, TEST_TOKEN_SECRET);
  }

  async function ledgerCount(userId: string): Promise<number> {
    const rows = await app.sql`
      SELECT count(*)::int AS n FROM email_consents WHERE user_id = ${userId}
    `;
    return rows[0]?.n ?? -1;
  }

  beforeAll(() => {
    const url = process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("DATABASE_URL is required for db tests");
    process.env.LIFECYCLE_TOKEN_SECRET = TEST_TOKEN_SECRET;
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
        await own.sql`DELETE FROM rate_limit_windows WHERE limiter = 'unsubscribe-ip'`;
      } finally {
        await own.sql.end();
      }
    } catch {
      // Best-effort cleanup only; the throwaway cluster is destroyed anyway.
    }
    await app.sql.end();
  });

  it("GET with a valid token shows the confirm page and writes nothing", async () => {
    const userId = await makeUser();
    await grantDigestAndLine(userId);
    const before = await ledgerCount(userId);

    const response = await GET(
      new Request(link(userId, "digest", tokenFor(userId, "digest")), {
        headers: { "x-forwarded-for": freshIp() },
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("thread digest letters");
    expect(body).toContain('<form method="post"');
    expect(response.headers.get("cache-control")).toContain("no-store");

    // Prefetch safety: the confirm page alone withdraws nothing.
    expect(await readConsent({ sql: app.sql }, userId, "digest")).toBe(true);
    expect(await ledgerCount(userId)).toBe(before);
    expect((await getPreferences({ sql: app.sql }, userId)).digest).toBe(true);
  });

  it("one-click POST withdraws exactly one stream and syncs preferences", async () => {
    const userId = await makeUser();
    await grantDigestAndLine(userId);

    const response = await POST(
      new Request(link(userId, "digest", tokenFor(userId, "digest")), {
        method: "POST",
        headers: {
          "x-forwarded-for": freshIp(),
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
        body: "",
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(
      "you will not receive thread digest letters any more.\n",
    );

    expect(await readConsent({ sql: app.sql }, userId, "digest")).toBe(false);
    expect(await readConsent({ sql: app.sql }, userId, "line")).toBe(true);
    const after = await getPreferences({ sql: app.sql }, userId);
    expect(after.digest).toBe(false);
    expect(after.lineCadence).toBe("weekly");

    // The withdrawn ledger row is history, kept with withdrawn_at set.
    const rows = await app.sql`
      SELECT withdrawn_at FROM email_consents
      WHERE user_id = ${userId} AND stream = 'digest'
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.withdrawn_at).not.toBeNull();
  });

  it("a replayed one-click is a no-op success with the same shape", async () => {
    const userId = await makeUser();
    await grantDigestAndLine(userId);
    const url = link(userId, "digest", tokenFor(userId, "digest"));
    const ip = freshIp();
    const headers = {
      "x-forwarded-for": ip,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    };

    const first = await POST(new Request(url, { method: "POST", headers, body: "" }));
    const firstBody = await first.text();
    const countAfterFirst = await ledgerCount(userId);

    const second = await POST(new Request(url, { method: "POST", headers, body: "" }));
    expect(second.status).toBe(200);
    expect(await second.text()).toBe(firstBody);
    expect(await ledgerCount(userId)).toBe(countAfterFirst);
    expect(await readConsent({ sql: app.sql }, userId, "digest")).toBe(false);
  });

  it("the confirm form POST withdraws with the done page", async () => {
    const userId = await makeUser();
    await grantDigestAndLine(userId);

    const response = await POST(
      new Request(link(userId, "line", tokenFor(userId, "line")), {
        method: "POST",
        headers: {
          "x-forwarded-for": freshIp(),
          "content-type": "application/x-www-form-urlencoded",
        },
        body: "confirm=1",
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("done.");
    expect(body).toContain("today's line letters");

    expect(await readConsent({ sql: app.sql }, userId, "line")).toBe(false);
    expect(await readConsent({ sql: app.sql }, userId, "digest")).toBe(true);
    const after = await getPreferences({ sql: app.sql }, userId);
    expect(after.lineCadence).toBe("off");
    expect(after.lineWindow).toBeNull();
    expect(after.digest).toBe(true);
  });

  it("a bad token is 400 with no write, and every failure reads the same", async () => {
    const userId = await makeUser();
    await grantDigestAndLine(userId);
    const ip = freshIp();
    const headers = { "x-forwarded-for": ip };

    const badToken = await GET(
      new Request(link(userId, "digest", "0".repeat(64)), { headers }),
    );
    expect(badToken.status).toBe(400);
    const badBody = await badToken.text();

    // Wrong stream for a genuine token, a forged user id, and a
    // missing-parameter link all answer identically: no oracle.
    const wrongStream = await GET(
      new Request(link(userId, "line", tokenFor(userId, "digest")), { headers }),
    );
    expect(wrongStream.status).toBe(400);
    expect(await wrongStream.text()).toBe(badBody);

    const forgedUser = await GET(
      new Request(link(`unsub-${suffix()}`, "digest", "f".repeat(64)), { headers }),
    );
    expect(forgedUser.status).toBe(400);
    expect(await forgedUser.text()).toBe(badBody);

    const missing = await GET(
      new Request("http://localhost/api/email/unsubscribe", { headers }),
    );
    expect(missing.status).toBe(400);
    expect(await missing.text()).toBe(badBody);

    // One-click POST with a bad token: 400, plain shape, no write.
    const badPost = await POST(
      new Request(link(userId, "digest", "0".repeat(64)), {
        method: "POST",
        headers: { ...headers, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
        body: "",
      }),
    );
    expect(badPost.status).toBe(400);
    expect(await badPost.text()).toBe("this link is not valid.\n");

    expect(await readConsent({ sql: app.sql }, userId, "digest")).toBe(true);
    expect(await readConsent({ sql: app.sql }, userId, "line")).toBe(true);
    expect((await getPreferences({ sql: app.sql }, userId)).digest).toBe(true);
  });

  it("rate limit denies the 31st hit in a minute from one IP", async () => {
    const userId = await makeUser();
    await grantDigestAndLine(userId);
    const ip = freshIp();
    const url = link(userId, "digest", tokenFor(userId, "digest"));

    let lastStatus = 0;
    for (let i = 0; i < 31; i += 1) {
      const response = await GET(
        new Request(url, { headers: { "x-forwarded-for": ip } }),
      );
      lastStatus = response.status;
      if (i === 29) expect(lastStatus).toBe(200);
      await response.text();
    }
    expect(lastStatus).toBe(429);
    // Rate-limited GETs never reach the token, let alone a write.
    expect(await readConsent({ sql: app.sql }, userId, "digest")).toBe(true);
  });
});
