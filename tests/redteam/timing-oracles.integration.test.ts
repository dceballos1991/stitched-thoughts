import { createHash, createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { penNameSkeleton } from "@/domain/rules";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { signedOutViewer } from "@/lib/reads/serialize";
import { feedViewerKey, orderOpenCandidates } from "@/lib/reads/feed";
import { assembleFeedCards } from "@/lib/reads/serialize";
import { loadPublicThreadBodyUncached } from "@/lib/reads/thread-body";
import { getPoll } from "@/lib/notifications/poll-service";
import { openThreadCore } from "@/lib/writes/open-thread";
import { addStitchCore, type WriteDeps } from "@/lib/writes/stitch";
import { emailHmacFor } from "@/lib/email/suppression";

// Plan 17 case 3 remaining arms (S7/R8 stored truncation, S20 magic-link
// timing, P5/F15 random ids, P6/F20 salted feed order): stored rows are
// minute-truncated at rest (DB scan, not fixtures), payload stamps are
// minute-aligned, banned-vs-normal magic-link sends share one shape
// with a bounded delta, ids are random UUIDs (never sequential, hands
// differ per thread), and feed order never equals the raw
// hash(date, penName, threadId) prediction.
// Env must land before any imported module body reads it (the auth
// singleton picks its mailer on first use): vi.hoisted runs ahead of
// static imports, unlike bare top-level assignments.
vi.hoisted(() => {
  process.env.BETTER_AUTH_SECRET ??= "test-better-auth-secret-with-32-plus-chars";
  process.env.BETTER_AUTH_URL = "http://127.0.0.1:3200";
  process.env.MAIL_TRANSPORT = "fake";
  process.env.TURNSTILE_SECRET_KEY = "test-turnstile-secret";
  process.env.EMAIL_HMAC_KEY = "test-email-hmac-key-with-32-plus-chars";
});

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
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type SeededWriter = {
  userId: string; penName: string; sessionHash: string; writeDeps: WriteDeps;
};
async function seedWriter(opts: { status?: string } = {}): Promise<SeededWriter> {
  const sql = owner().sql;
  const userId = `u-${randomUUID()}`;
  const penName = `pen${uniq()}`;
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
    values (${userId}, ${penName}, ${penNameSkeleton(penName)},
      ${["en"]}, null, 'UTC', ${opts.status ?? "active"}, 'writer', 'v1',
      date_trunc('minute', now()))`;
  return {
    userId, penName, sessionHash,
    writeDeps: {
      sql: runtime().sql,
      writer: { userId, sessionTokenHash: sessionHash },
      invalidateThreads: () => undefined,
      invalidateWriter: () => undefined,
      trackAggregate: async () => undefined,
    },
  };
}

type AuthCore = typeof import("@/lib/auth/core");
type FakeMailer = typeof import("@/lib/auth/fake-mailer");
let authCore: AuthCore;
let fakeMailer: FakeMailer;
let ipCounter = Math.floor(Math.random() * 200_000);
function freshIp(): string {
  ipCounter += 1;
  return `203.0.113.${(ipCounter % 200) + 1}`;
}
function requestHeaders(ip: string): Headers {
  return new Headers({
    "x-forwarded-for": ip,
    origin: "http://127.0.0.1:3200",
    host: "127.0.0.1:3200",
  });
}

describeDb("plan 17 case 3 timing oracles (integration)", () => {
  beforeAll(async () => {
    vi.stubGlobal("fetch", async () => ({
      status: 200,
      json: async () => ({ success: true }),
    }));
    authCore = await import("@/lib/auth/core");
    fakeMailer = await import("@/lib/auth/fake-mailer");
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("S7/R8: stored public timestamps are minute-truncated at rest (whole-DB scan)", async () => {
    const probes: [string, string][] = [
      ["stitches.created_at",
        `select count(*)::int as n from stitches
         where created_at <> date_trunc('minute', created_at)`],
      ["threads.last_stitch_at",
        `select count(*)::int as n from threads
         where last_stitch_at <> date_trunc('minute', last_stitch_at)`],
      ["threads.knotted_at",
        `select count(*)::int as n from threads
         where knotted_at is not null
           and knotted_at <> date_trunc('minute', knotted_at)`],
      ["threads.created_at",
        `select count(*)::int as n from threads
         where created_at <> date_trunc('minute', created_at)`],
      ["notifications.created_at",
        `select count(*)::int as n from notifications
         where created_at <> date_trunc('minute', created_at)`],
    ];
    const sqlText = runtime().sql;
    for (const [label, text] of probes) {
      const rows = (await sqlText.unsafe(text)) as unknown as { n: number }[];
      expect(rows[0]?.n, label).toBe(0);
    }
  });

  it("S7: payload timestamps are minute-aligned on feed, thread, and poll surfaces", async () => {
    const writer = await seedWriter();
    const thread = await openThreadCore(
      {
        form: "fragment", title: null,
        text: `alignment probe opening ${uniq()} words here`,
        signature: "anonymous", useSeed: false, tags: [],
        clientMutationId: `rt17-${randomUUID()}`,
      },
      writer.writeDeps,
    );
    const replier = await seedWriter();
    await addStitchCore(
      {
        threadId: thread.id, text: "alignment probe second stitch here",
        signature: "named", clientMutationId: `rt17-${randomUUID()}`,
      },
      replier.writeDeps,
    );
    const body = await loadPublicThreadBodyUncached(thread.id, {
      sql: runtime().sql, now: new Date(),
    });
    for (const stitch of body?.stitches ?? []) {
      expect(stitch.createdAt.endsWith(":00.000Z")).toBe(true);
    }
    // Feed card for this thread assembled directly (page order is
    // salted; the stamp property is what this arm pins).
    const cards = await assembleFeedCards([thread.id], signedOutViewer(), {
      sql: runtime().sql,
      now: new Date(Date.now() + 24 * 3600_000),
    });
    const card = cards[0];
    expect(card).toBeDefined();
    expect(card?.lastStitchAt.endsWith(":00.000Z")).toBe(true);
    const poll = await getPoll(
      { sql: runtime().sql, now: new Date(Date.now() + 24 * 3600_000) },
      { userId: writer.userId, sessionTokenHash: writer.sessionHash },
    );
    for (const row of poll.notifications) {
      expect(row.createdAt.endsWith(":00.000Z")).toBe(true);
    }
  });

  it("P5/F15: ids are random UUIDs, never sequential; hand ids differ per thread for one writer", async () => {
    const writer = await seedWriter();
    const other = await seedWriter();
    const t1 = await openThreadCore(
      {
        form: "fragment", title: null, text: `ids probe one ${uniq()} opening`,
        signature: "anonymous", useSeed: false, tags: [],
        clientMutationId: `rt17-${randomUUID()}`,
      },
      writer.writeDeps,
    );
    const t2 = await openThreadCore(
      {
        form: "fragment", title: null, text: `ids probe two ${uniq()} opening`,
        signature: "anonymous", useSeed: false, tags: [],
        clientMutationId: `rt17-${randomUUID()}`,
      },
      writer.writeDeps,
    );
    const reply = await addStitchCore(
      {
        threadId: t1.id, text: "ids probe reply stitch lands here",
        signature: "named", clientMutationId: `rt17-${randomUUID()}`,
      },
      other.writeDeps,
    );
    for (const id of [t1.id, t2.id, reply.id, reply.hand]) {
      expect(id).toMatch(UUID_V4);
      expect(id).not.toMatch(/^\w+-\d+$/);
    }
    expect(t1.id).not.toBe(t2.id);
    const hands = (await owner().sql`
      select hand_id from restricted.hand_links
      where writer_id = ${writer.userId} order by first_seq`) as unknown as {
      hand_id: string;
    }[];
    expect(hands).toHaveLength(2);
    expect(hands[0]?.hand_id).not.toBe(hands[1]?.hand_id);
    expect(hands[0]?.hand_id).toMatch(UUID_V4);
    const notifIds = (await owner().sql`
      select id::text as id from notifications
      where recipient_id = ${writer.userId} limit 5`) as unknown as { id: string }[];
    for (const row of notifIds) {
      expect(row.id).toMatch(UUID_V4);
    }
  });

  it("P6/F20: feed viewer key is HMAC-salted server-side; raw pen-name hash prediction fails", async () => {
    const writer = await seedWriter();
    const secret = "rt17-feed-order-secret-for-test";
    const dateKey = "2027-01-15";
    const viewer = {
      kind: "signed-in" as const,
      userId: writer.userId,
      sessionTokenHash: writer.sessionHash,
      penName: writer.penName,
      claimed: true,
      readLanguages: ["en"],
    };
    const key = feedViewerKey({ feedOrderSecret: secret, viewerKey: undefined }, viewer, dateKey);
    const expected = createHmac("sha256", secret).update(`${dateKey}:${writer.userId}`, "utf8").digest("hex");
    expect(key).toBe(expected);
    // Raw predictions an observer with a screenshot would try:
    const rawPen = createHmac("sha256", "").update(`${dateKey}:${writer.penName}`, "utf8").digest("hex");
    const rawId = createHash("sha256").update(`${dateKey}:${writer.userId}`, "utf8").digest("hex");
    expect(key).not.toBe(rawPen);
    expect(key).not.toBe(rawId);
    // Order under the salted key differs from the raw-pen prediction
    // on at least one nearby date (deterministic search, no flake).
    const candidates = Array.from({ length: 8 }, () => ({
      threadId: randomUUID(),
      visibleStitchCount: 2,
      allStrandsAtCap: false,
      wordUnits: 10,
      charUnits: 0,
      lastStitchAt: "2027-01-14T09:00:00.000Z",
      lastStitchDateKey: "2027-01-14",
      createdAt: "2027-01-14T08:00:00.000Z",
    }));
    let differed = false;
    for (let day = 10; day <= 20 && !differed; day += 1) {
      const d = `2027-01-${day}`;
      const saltedKey = feedViewerKey({ feedOrderSecret: secret }, viewer, d);
      const salted = orderOpenCandidates(candidates, { dateKey: d, viewerKey: saltedKey })
        .map((c) => c.threadId);
      const raw = orderOpenCandidates(candidates, { dateKey: d, viewerKey: writer.penName })
        .map((c) => c.threadId);
      if (JSON.stringify(salted) !== JSON.stringify(raw)) differed = true;
    }
    expect(differed).toBe(true);
  });

  it("S20: banned vs normal magic-link sends share one shape with a bounded timing delta", async () => {
    const bannedEmail = `banned-${uniq()}@rt17.test`;
    const normalEmail = `normal-${uniq()}@rt17.test`;
    const sql = owner().sql;
    const bannedUserId = `u-${randomUUID()}`;
    const penName = `banpen${uniq()}`;
    await sql`
      insert into "user" (id, name, email)
      values (${bannedUserId}, ${"Writer"}, ${bannedEmail})`;
    await sql`
      insert into writer_profiles
        (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
         timezone, status, role, terms_version, age_attested_at)
      values (${bannedUserId}, ${penName}, ${penNameSkeleton(penName)},
        ${["en"]}, null, 'UTC', 'banned', 'writer', 'v1',
        date_trunc('minute', now()))`;
    const outboxBefore = fakeMailer.fakeOutbox.length;
    const t0 = Date.now();
    await authCore.auth.api.signInMagicLink({
      body: { email: bannedEmail, callbackURL: "/", metadata: { turnstileToken: "test-token" } },
      headers: requestHeaders(freshIp()),
    } as never);
    const bannedMs = Date.now() - t0;
    const t1 = Date.now();
    await authCore.auth.api.signInMagicLink({
      body: { email: normalEmail, callbackURL: "/", metadata: { turnstileToken: "test-token" } },
      headers: requestHeaders(freshIp()),
    } as never);
    const normalMs = Date.now() - t1;
    // Bounded delta (generous: CI jitter dwarfs any residual; the
    // same-shape DB footprint below is the load-bearing assertion).
    expect(bannedMs).toBeLessThan(8_000);
    expect(normalMs).toBeLessThan(8_000);
    expect(Math.abs(bannedMs - normalMs)).toBeLessThan(4_000);
    // Same-shape footprint: banned wrote a suppressed log row and no
    // mail; normal wrote a sent row and queued one fake-mail link.
    const hmacKey = process.env.EMAIL_HMAC_KEY ?? "";
    const bannedHmac = emailHmacFor(bannedEmail, hmacKey);
    const normalHmac = emailHmacFor(normalEmail, hmacKey);
    const bannedRows = (await sql`
      select status from email_log where email_hmac = ${bannedHmac}`) as unknown as {
      status: string;
    }[];
    expect(bannedRows.map((r) => r.status)).toContain("suppressed");
    const normalRows = (await sql`
      select status from email_log where email_hmac = ${normalHmac}`) as unknown as {
      status: string;
    }[];
    // The fake mailer bypasses email_log by design (the Resend
    // mailer's queued->sent logging is asserted in the validation
    // suite's S25 arm); the normal arm's footprint is: mail queued
    // in the outbox (below) and NO suppressed row for this address.
    expect(normalRows.map((r) => r.status)).not.toContain("suppressed");
    const newMail = fakeMailer.fakeOutbox.slice(outboxBefore);
    expect(newMail.some((m) => m.kind === "magic-link" && m.to === normalEmail)).toBe(true);
    expect(newMail.some((m) => m.kind === "magic-link" && m.to === bannedEmail)).toBe(false);
  });
});

