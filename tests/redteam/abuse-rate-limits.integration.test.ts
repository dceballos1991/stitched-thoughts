import { createHash, randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { penNameSkeleton } from "@/domain/rules";
import { StitchedError } from "@/data/errors";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { canonicalEmail } from "@/lib/auth/canonical-email";
import {
  RATE_LIMITS,
  bucketWindow,
  hashSubject,
  rateLimitAllow,
  rateLimitRecord,
} from "@/lib/rate-limit";
import { parsePollLimit, getPoll } from "@/lib/notifications/poll-service";
import { clampSearchLimit } from "@/lib/search/escape";
import { search } from "@/lib/search/search";
import { signedOutViewer } from "@/lib/reads/serialize";
import { openThreadCore } from "@/lib/writes/open-thread";
import {
  addStitchCore,
  recordBurstAttempt,
  type WriteDeps,
} from "@/lib/writes/stitch";
import { reportCore } from "@/lib/writes/block-report";
import { createResendMailer } from "@/lib/email/mailer";
import { computeEmailHmac, isDisposableDomain } from "@/lib/email/suppression";
import { DISPOSABLE_DOMAINS } from "@/lib/email/disposable-domains";

// Plan 17 case 6 (S4/S19/S20/S26, P9/F14): every bucket in plan 03's
// config table asserted at its number, enumeration probes from one
// session start failing inside the bucket, pre-transaction burst
// refusal, poll/search clamps with one search budget, magic-link
// success-only counting, gmail canonicalisation to one spool, and
// fail-closed limiting. The disposable-domain arm asserts plan 12's
// landed suppression path (named list in disposable-domains.ts).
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
const HMAC_KEY = "test-email-hmac-key-with-32-plus-chars";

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
const LATER = new Date("2026-06-20T12:00:00.000Z");
afterAll(async () => {
  await runtimeClient?.sql.end({ timeout: 2 }).catch(() => undefined);
  await ownerClient?.sql.end({ timeout: 2 }).catch(() => undefined);
});
function uniq(): string {
  return randomUUID().replace(/-/g, "").slice(0, 10);
}
function codeOf(error: unknown): string {
  return error instanceof StitchedError ? error.code : "non-stitched";
}

type SeededWriter = {
  userId: string; penName: string; sessionHash: string; writeDeps: WriteDeps;
};
async function seedWriter(): Promise<SeededWriter> {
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
      ${["en"]}, null, 'UTC', 'active', 'writer', 'v1',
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
type ClaimActions = typeof import("@/lib/auth/claim-action");
type FakeMailer = typeof import("@/lib/auth/fake-mailer");
let authCore: AuthCore;
let claimActions: ClaimActions;
let fakeMailer: FakeMailer;
let turnstileSucceeds = true;
let ipCounter = Math.floor(Math.random() * 200_000);
function freshIp(): string {
  ipCounter += 1;
  return `198.18.${(ipCounter * 37) % 250}.${(ipCounter * 91) % 250}`;
}
function requestHeaders(ip: string, cookiePair?: string): Headers {
  const headers = new Headers({
    "x-forwarded-for": ip,
    origin: "http://127.0.0.1:3200",
    host: "127.0.0.1:3200",
  });
  if (cookiePair) headers.set("cookie", cookiePair);
  return headers;
}
async function signInFresh(email: string, ip: string): Promise<{ cookiePair: string; userId: string }> {
  const before = fakeMailer.fakeOutbox.length;
  await authCore.auth.api.signInMagicLink({
    body: { email, callbackURL: "/", metadata: { turnstileToken: "test-token" } },
    headers: requestHeaders(ip),
  } as never);
  const message = fakeMailer.fakeOutbox.slice(before).find((m) => m.kind === "magic-link");
  if (!message || message.kind !== "magic-link") throw new Error("no magic link captured");
  const token = new URL(message.url).searchParams.get("token");
  if (!token) throw new Error("no token in magic link");
  const verified = (await authCore.auth.api.magicLinkVerify({
    query: { token },
    headers: requestHeaders(ip),
    returnHeaders: true,
  } as never)) as unknown as {
    headers: Headers;
    response: { token: string; user: { id: string } };
  };
  const cookiePair = verified.headers
    .getSetCookie()
    .map((value) => value.split(";")[0] ?? "")
    .find((pair) => pair.startsWith("better-auth.session_token=") || pair.startsWith("__Secure-"));
  if (!cookiePair) throw new Error("no session cookie issued");
  return { cookiePair, userId: verified.response.user.id };
}

describeDb("plan 17 case 6 abuse/rate limits (integration)", () => {
  beforeAll(async () => {
    vi.stubGlobal("fetch", async () => ({
      status: 200,
      json: async () => ({ success: turnstileSucceeds }),
    }));
    authCore = await import("@/lib/auth/core");
    claimActions = await import("@/lib/auth/claim-action");
    fakeMailer = await import("@/lib/auth/fake-mailer");
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("every bucket number in plan 03's table holds at its configured value", () => {
    expect(RATE_LIMITS["magic-link-email"]).toEqual({ limit: 5, windowSeconds: 900 });
    expect(RATE_LIMITS["cohort-signup-ip"].limit).toBe(5);
    expect(RATE_LIMITS["cohort-signup-domain"].limit).toBe(20);
    expect(RATE_LIMITS["availability-session"].limit).toBe(10);
    expect(RATE_LIMITS["availability-ip"].limit).toBe(10);
    expect(RATE_LIMITS["claim-session"].limit).toBe(10);
    expect(RATE_LIMITS["publish-burst"]).toEqual({ limit: 20, windowSeconds: 60 });
    expect(RATE_LIMITS["publish-writer"].limit).toBe(30);
    expect(RATE_LIMITS["thread-open-writer"].limit).toBe(10);
    expect(RATE_LIMITS["report-writer"].limit).toBe(20);
    expect(RATE_LIMITS["search-ip"].limit).toBe(60);
  });

  it("limiter admits up to the number then refuses; fail-closed when the DB is unreachable", async () => {
    const subject = `rt17-${randomUUID()}`;
    const sql = runtime().sql;
    for (let i = 0; i < RATE_LIMITS["publish-writer"].limit; i += 1) {
      expect(await rateLimitAllow("publish-writer", subject, sql)).toBe(true);
      await rateLimitRecord("publish-writer", subject, sql);
    }
    expect(await rateLimitAllow("publish-writer", subject, sql)).toBe(false);
    const dead = postgres("postgres://app_runtime@127.0.0.1:1/stitched_thoughts_test", {
      prepare: false, max: 1, connect_timeout: 2, idle_timeout: 1,
    });
    try {
      await expect(rateLimitAllow("publish-writer", subject, dead)).rejects.toThrow();
    } finally {
      await dead.end({ timeout: 1 }).catch(() => undefined);
    }
  });

  it("S19: burst bucket refuses before the thread lock — a full bucket adds no stitch", async () => {
    const writer = await seedWriter();
    const other = await seedWriter();
    const thread = await openThreadCore(
      {
        form: "fragment", title: null, text: `burst fixture opening ${uniq()} here`,
        signature: "named", useSeed: false, tags: [],
        clientMutationId: `rt17-${randomUUID()}`,
      },
      other.writeDeps,
    );
    for (let i = 0; i < RATE_LIMITS["publish-burst"].limit; i += 1) {
      await recordBurstAttempt(writer.writeDeps, "publish-burst");
    }
    await expect(
      addStitchCore(
        {
          threadId: thread.id, text: "this burst stitch must never land here",
          signature: "named", clientMutationId: `rt17-${randomUUID()}`,
        },
        writer.writeDeps,
      ),
    ).rejects.toMatchObject({ code: "rate-limited" });
    const rows = (await owner().sql`
      select count(*)::int as n from stitches where thread_id = ${thread.id}`) as unknown as {
      n: number;
    }[];
    expect(rows[0]?.n).toBe(1);
  });

  it("S19: reports burst at 10/min and daily cap at 20/day both refuse with rate-limited", async () => {
    // Distinct visible stitches (open reports are unique per
    // reporter+stitch): owner-seeded threads, one stitch each.
    const stitchIds: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      const tid = randomUUID();
      const sid = randomUUID();
      await owner().sql`
        insert into threads (id, form, title, lang, seed_word, opener_hand_id, rank_dirty)
        values (${tid}, 'fragment', null, 'en', null, ${randomUUID()}, false)`;
      await owner().sql`
        insert into stitches
          (id, thread_id, hand_id, seq, signature, display_pen_name, hand_mark_id,
           text, word_count, grapheme_count, count_unit, created_at, hidden_at)
        values (${sid}, ${tid}, ${randomUUID()}, 1, 'anonymous', null, null,
          'a reportable opening stitch stands here', 7, 42, 'word',
          date_trunc('minute', now()), null)`;
      stitchIds.push(sid);
    }
    const stitchId = stitchIds[0] ?? "";
    const reporter = await seedWriter();
    for (let i = 0; i < 10; i += 1) {
      await reportCore(stitchIds[i] ?? stitchId, reporter.writeDeps);
    }
    await expect(reportCore(stitchIds[10] ?? stitchId, reporter.writeDeps)).rejects.toMatchObject({
      code: "rate-limited",
    });
    // Daily arm: pre-recorded full day bucket refuses a fresh writer.
    const daily = await seedWriter();
    for (let i = 0; i < RATE_LIMITS["report-writer"].limit; i += 1) {
      await rateLimitRecord("report-writer", daily.userId, runtime().sql);
    }
    await expect(reportCore(stitchId, daily.writeDeps)).rejects.toMatchObject({
      code: "rate-limited",
    });
  });

  it("S19/S26: poll limit clamps to 100, search limit clamps to 50, pathological query stays in one budget", async () => {
    expect(parsePollLimit(100000)).toBe(100);
    expect(parsePollLimit("100000")).toBe(100);
    expect(clampSearchLimit(100000)).toBe(50);
    const recipient = await seedWriter();
    const thread = await owner().sql`
      insert into threads (id, form, title, lang, seed_word, opener_hand_id, rank_dirty)
      values (${randomUUID()}, 'fragment', null, 'en', null, ${randomUUID()}, false)
      returning id` as unknown as { id: string }[];
    const threadId = thread[0]?.id ?? "";
    const past = new Date(Math.floor((Date.now() - 2 * 3600_000) / 60_000) * 60_000).toISOString();
    await owner().sql.unsafe(`
      insert into notifications
        (recipient_id, kind, actor_pen_name, stitch_id, thread_id,
         stitch_lead, thread_label, color_seq, read_at, created_at)
      select '${recipient.userId}', 'stitched', null, null, '${threadId}',
             null, 'label', null, null, '${past}'::timestamptz
      from generate_series(1, 105)`);
    const poll = await getPoll(
      { sql: runtime().sql },
      { userId: recipient.userId, sessionTokenHash: recipient.sessionHash, limit: 100000 },
    );
    expect(poll.notifications).toHaveLength(100);
    expect(poll.nextCursor).not.toBeNull();
    const started = Date.now();
    const pathological = await search(
      signedOutViewer(),
      { q: `x${uniq()}%_\\`, scope: "threads" },
      { sql: runtime().sql, now: LATER },
    );
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(pathological.threads).toEqual([]);
    const oneChar = await search(
      signedOutViewer(), { q: "x" },
      { sql: runtime().sql, now: LATER },
    );
    expect(oneChar.threads).toEqual([]);
  });

  it("S4: availability probes need a session + Turnstile; N probes from one session fail inside the bucket", async () => {
    const ip = freshIp();
    const email = `avail-${uniq()}@avail-${uniq()}.test`;
    const signedIn = await signInFresh(email, ip);
    const headers = requestHeaders(ip, signedIn.cookiePair);
    // Signed-out probe: refused before any oracle answer.
    let signedOutCode = "";
    try {
      await claimActions.checkPenNameAvailability(
        `probe${uniq()}`, "test-token", requestHeaders(freshIp()),
      );
    } catch (error) {
      signedOutCode = codeOf(error);
    }
    expect(signedOutCode).toBe("signed-out");
    // Turnstile failure takes the suppressed (rate-limited) shape.
    turnstileSucceeds = false;
    await expect(
      claimActions.checkPenNameAvailability(`probe${uniq()}`, "bad-token", headers),
    ).rejects.toMatchObject({ code: "rate-limited" });
    turnstileSucceeds = true;
    // Enumeration rate: probes resolve until the bucket fills, then fail.
    let failures = 0;
    let lastCode = "";
    for (let i = 0; i < 14; i += 1) {
      try {
        const result = await claimActions.checkPenNameAvailability(
          `enum${uniq()}`, "test-token", headers,
        );
        expect(typeof result.available).toBe("boolean");
      } catch (error) {
        failures += 1;
        lastCode = codeOf(error);
      }
    }
    expect(lastCode).toBe("rate-limited");
    expect(failures).toBeGreaterThanOrEqual(1);
    expect(failures).toBeLessThanOrEqual(6);
  });

  it("S20/D-23: magic-link success bucket counts successes only; gmail aliases canonicalise to one account and spool subject", async () => {
    const domain = `mgc-${uniq()}.test`;
    const email = `victim@${domain}`;
    const canonical = canonicalEmail(email);
    for (let i = 0; i < 5; i += 1) {
      await authCore.auth.api.signInMagicLink({
        body: { email, callbackURL: "/", metadata: { turnstileToken: "test-token" } },
        headers: requestHeaders(freshIp()),
      } as never);
    }
    expect(await rateLimitAllow("magic-link-email", canonical, runtime().sql)).toBe(false);
    await authCore.auth.api.signInMagicLink({
      body: { email, callbackURL: "/", metadata: { turnstileToken: "test-token" } },
      headers: requestHeaders(freshIp()),
    } as never);
    const { start } = bucketWindow("magic-link-email");
    const hits = (await runtime().sql`
      select hits from rate_limit_windows
      where limiter = 'magic-link-email'
        and bucket_key = ${hashSubject(canonical)}
        and window_start = ${start.toISOString()}::timestamptz`) as unknown as { hits: number }[];
    expect(hits[0]?.hits).toBe(5);
    // Gmail dot/plus/googlemail variants are one canonical account
    // (run-unique local part: the shared DB keeps prior runs' rows).
    const local = `rt17${uniq()}user`;
    const canonicalGmail = `${local}@gmail.com`;
    expect(canonicalEmail(`${local.slice(0, 2).toUpperCase()}${local.slice(2)}+tag@googlemail.com`)).toBe(canonicalGmail);
    expect(canonicalEmail(`${local}+other@gmail.com`)).toBe(canonicalGmail);
    expect(canonicalEmail(`${local.slice(0, 2)}.${local.slice(2)}@googlemail.com`)).toBe(canonicalGmail);
    const seeded = await seedWriter();
    await owner().sql`
      update "user" set email = ${canonicalGmail} where id = ${seeded.userId}`;
    for (const variant of [`${local.slice(0, 3)}.${local.slice(3)}+promo@googlemail.com`, canonicalGmail.toUpperCase()]) {
      const found = (await runtime().sql`
        select id from restricted.user_by_email(${canonicalEmail(variant)}) limit 1`) as unknown as {
        id: string | null;
      }[];
      expect(found[0]?.id).toBe(seeded.userId);
    }
    // One spool subject: canonical form is the bucket/counting key.
    expect(hashSubject(canonicalEmail(`${local.slice(0, 4)}.${local.slice(4)}+x@googlemail.com`))).toBe(
      hashSubject(canonicalEmail(canonicalGmail)),
    );
  });

  it("S19: a disposable domain from plan 12's named list is suppressed at the mailer with no provider call", async () => {
    const domain = (DISPOSABLE_DOMAINS[0] ?? "").toLowerCase();
    expect(domain.length).toBeGreaterThan(0);
    expect(isDisposableDomain(domain)).toBe(true);
    let transportCalls = 0;
    const mailer = createResendMailer({
      sql: runtime().sql,
      hmacKey: HMAC_KEY,
      transport: {
        send: async () => {
          transportCalls += 1;
          return { id: "should-not-send" };
        },
      },
    });
    const email = `user-${uniq()}@${domain}`;
    const result = await mailer.sendMagicLink({
      to: email,
      url: `http://127.0.0.1:3200/sign-in/continue?token=rt17-${uniq()}`,
    });
    expect(result).toEqual({ sent: false });
    expect(transportCalls).toBe(0);
    const hmac = computeEmailHmac(canonicalEmail(email), HMAC_KEY);
    const rows = (await owner().sql`
      select status from email_log where email_hmac = ${hmac}`) as unknown as {
      status: string;
    }[];
    expect(rows.map((r) => r.status)).toContain("suppressed");
  });
});
