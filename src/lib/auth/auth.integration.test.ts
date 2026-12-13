import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { StitchedError } from "@/data/errors";
import { RATE_LIMITS, hashSubject, rateLimitAllow, rateLimitRecord } from "@/lib/rate-limit";

// Plan 03 integration over local Postgres (test:db harness, port
// 54003 for this plan): magic-link lifecycle, canonical email,
// claim/availability actions, banned suppression, cohort caps,
// GUC isolation, timezone monthly guard, sessions + passkey
// revocation. The harness connects tests as app_runtime;
// DATABASE_MIGRATION_URL (owner) is used only to stage banned /
// stale-session fixtures the runtime grants deliberately forbid.

process.env.BETTER_AUTH_SECRET ??=
  "test-better-auth-secret-with-32-plus-chars";
process.env.BETTER_AUTH_URL = "http://127.0.0.1:3200";
process.env.MAIL_TRANSPORT = "fake";
process.env.TURNSTILE_SECRET_KEY = "test-turnstile-secret";
process.env.EMAIL_HMAC_KEY = "test-email-hmac-key-with-32-plus-chars";

const describeDb = process.env.DATABASE_URL?.trim() ? describe : describe.skip;

let turnstileSucceeds = true;
let ipCounter = 0;

type AuthModule = typeof import("./core");
type ClaimModule = typeof import("./claim-action");
type SessionsModule = typeof import("./sessions");
type TimezoneModule = typeof import("./set-timezone");
type RequireWriterModule = typeof import("./require-writer");
type FakeMailerModule = typeof import("./fake-mailer");
type RecentAuthModule = typeof import("./recent-auth");

let core: AuthModule;
let claimActions: ClaimModule;
let sessionActions: SessionsModule;
let timezoneActions: TimezoneModule;
let requireWriterModule: RequireWriterModule;
let fakeMailer: FakeMailerModule;
let recentAuth: RecentAuthModule;
let sql: StitchedDbClient["sql"];
let ownerSql: StitchedDbClient["sql"];

function freshIp(): string {
  ipCounter += 1;
  return `203.0.113.${(ipCounter % 200) + 1}`;
}

function freshEmail(tag: string): string {
  return `${tag}-${randomUUID().slice(0, 8)}@${tag}.test`;
}

function requestHeaders(ip: string, cookieToken?: string): Headers {
  const headers = new Headers({
    "x-forwarded-for": ip,
    origin: "http://127.0.0.1:3200",
    host: "127.0.0.1:3200",
  });
  if (cookieToken) {
    headers.set("cookie", `better-auth.session_token=${cookieToken}`);
  }
  return headers;
}

async function requestMagicLink(
  email: string,
  ip: string,
): Promise<{ outboxBefore: number }> {
  const outboxBefore = fakeMailer.fakeOutbox.length;
  await core.auth.api.signInMagicLink({
    body: {
      email,
      callbackURL: "/",
      metadata: { turnstileToken: "test-token" },
    },
    headers: requestHeaders(ip),
  });
  return { outboxBefore };
}

function lastMagicUrl(afterIndex: number): string {
  const message = fakeMailer.fakeOutbox
    .slice(afterIndex)
    .find((entry) => entry.kind === "magic-link");
  if (!message || message.kind !== "magic-link") {
    throw new Error("no magic link captured");
  }
  return message.url;
}

function tokenFromContinueUrl(url: string): string {
  const token = new URL(url).searchParams.get("token");
  if (!token) throw new Error(`no token in ${url}`);
  return token;
}

type SignedIn = {
  email: string;
  ip: string;
  cookieToken: string;
  userId: string;
  headers: Headers;
};

async function signInFresh(
  email: string,
  ip: string = freshIp(),
): Promise<SignedIn> {
  const { outboxBefore } = await requestMagicLink(email, ip);
  const token = tokenFromContinueUrl(lastMagicUrl(outboxBefore));
  const verified = (await core.auth.api.magicLinkVerify({
    query: { token },
    headers: requestHeaders(ip),
    returnHeaders: true,
  } as never)) as unknown as {
    headers: Headers;
    response: { token: string; user: { id: string } };
  };
  // The session cookie is signed; replay the exact Set-Cookie pair
  // the endpoint issued (name included) in later requests.
  const cookiePair = verified.headers
    .getSetCookie()
    .map((value) => value.split(";")[0] ?? "")
    .find((pair) => pair.startsWith("better-auth.session_token=") ||
      pair.startsWith("__Secure-better-auth.session_token="));
  if (!cookiePair) throw new Error("no session cookie issued");
  const headers = requestHeaders(ip);
  headers.set("cookie", cookiePair);
  return {
    email,
    ip,
    cookieToken: verified.response.token,
    userId: verified.response.user.id,
    headers,
  };
}

async function claimFor(
  signedIn: SignedIn,
  penName: string,
  timezone = "Europe/London",
  letters?: { weekly: boolean; daily: boolean },
  region?: {
    defaultChecked: boolean;
    regionBasis: "ip" | "timezone" | "unknown";
  },
  country?: string,
): Promise<void> {
  // W13: `country` rides the request headers exactly as
  // Vercel's x-vercel-ip-country would; the claim action reads
  // it there and its verdict overrides the client's region copy.
  const headers = new Headers(signedIn.headers);
  if (country !== undefined) {
    headers.set("x-vercel-ip-country", country);
  }
  await claimActions.claimPenName(
    {
      penName,
      timezone,
      readLanguages: ["en"],
      acceptTerms: true,
      ageAttestation: true,
      turnstileToken: "test-token",
      ...(letters !== undefined ? { letters } : {}),
      ...(region !== undefined ? { region } : {}),
    },
    headers,
  );
}

async function signupMetadataFor(userId: string): Promise<Record<string, unknown> | null> {
  const rows = (await sql`
    select metadata from email_consents where user_id = ${userId}
  `) as { metadata: Record<string, unknown> | null }[];
  return rows[0]?.metadata ?? null;
}

async function expectCode(
  promise: Promise<unknown>,
  code: string,
): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

describeDb("plan 03 auth integration", () => {
  beforeAll(async () => {
    vi.stubGlobal("fetch", async () => ({
      status: 200,
      json: async () => ({ success: turnstileSucceeds }),
    }));
    core = await import("./core");
    claimActions = await import("./claim-action");
    sessionActions = await import("./sessions");
    timezoneActions = await import("./set-timezone");
    requireWriterModule = await import("./require-writer");
    fakeMailer = await import("./fake-mailer");
    recentAuth = await import("./recent-auth");
    sql = core.authSql;
    const ownerUrl = process.env.DATABASE_MIGRATION_URL?.trim();
    if (!ownerUrl) throw new Error("DATABASE_MIGRATION_URL is required");
    ownerSql = createDbClient(ownerUrl).sql;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await ownerSql?.end();
    await sql?.end();
  });

  it("stores a hashed 5-minute token, verifies once, and rejects replay", async () => {
    const email = freshEmail("life");
    const ip = freshIp();
    const { outboxBefore } = await requestMagicLink(email, ip);
    const url = lastMagicUrl(outboxBefore);
    // The emailed URL points at the continue page, not the
    // consuming verify endpoint.
    expect(url).toContain("/sign-in/continue?token=");
    const token = tokenFromContinueUrl(url);

    // Loading the continue page consumes nothing: the verification
    // row still exists before any verify call.
    const pending = await sql<{ identifier: string; expires_at: Date }[]>`
      select identifier, expires_at from verification
      where identifier like 'magic-link:%' order by created_at desc limit 1
    `;
    expect(pending[0]).toBeDefined();
    expect(pending[0]?.identifier).not.toContain(token);
    const ttlMs =
      (new Date(pending[0]?.expires_at ?? 0).getTime()) - Date.now();
    expect(ttlMs).toBeGreaterThan(240_000);
    expect(ttlMs).toBeLessThan(360_000);

    const verified = (await core.auth.api.magicLinkVerify({
      query: { token },
      headers: requestHeaders(ip),
    })) as unknown as {
      token: string;
      user: { id: string };
      session: { token: string };
    };
    const signedIn = {
      cookieToken: verified.token,
      userId: verified.user.id,
    };
    expect(signedIn.cookieToken).toMatch(/^[a-f0-9]{64}$/);
    const sessionRows = await sql<{ token: string }[]>`
      select token from session where user_id = ${signedIn.userId}
    `;
    expect(sessionRows.map((row) => row.token)).toContain(
      signedIn.cookieToken,
    );

    // Replay: the same token never verifies twice.
    await expect(
      core.auth.api.magicLinkVerify({
        query: { token },
        headers: requestHeaders(ip),
      }),
    ).rejects.toThrow();
  });

  it("canonicalises gmail storage and lookup to one account", async () => {
    const first = await signInFresh("First.Last+tag@googlemail.com");
    const stored = await sql<{ email: string }[]>`
      select email from restricted.user_by_email(${"firstlast@gmail.com"})
    `;
    expect(stored[0]?.email).toBe("firstlast@gmail.com");
    const second = await signInFresh("firstlast@GMAIL.COM");
    expect(second.userId).toBe(first.userId);
  });

  it("adapter-written auth timestamps are minute-truncated", async () => {
    const signedIn = await signInFresh(freshEmail("stamps"));
    const rows = await sql<
      { created_at: Date; updated_at: Date }[]
    >`
      select created_at, updated_at from "user" where id = ${signedIn.userId}
    `;
    expect(new Date(rows[0]?.created_at ?? 0).getUTCSeconds()).toBe(0);
    expect(new Date(rows[0]?.created_at ?? 0).getUTCMilliseconds()).toBe(0);
    expect(new Date(rows[0]?.updated_at ?? 0).getUTCSeconds()).toBe(0);
    const sessions = await sql<
      { created_at: Date; updated_at: Date }[]
    >`
      select created_at, updated_at from session
      where user_id = ${signedIn.userId}
    `;
    expect(new Date(sessions[0]?.created_at ?? 0).getUTCSeconds()).toBe(0);
    expect(new Date(sessions[0]?.updated_at ?? 0).getUTCSeconds()).toBe(0);
  });

  it("claims a pen name through the definer with the frozen row shape", async () => {
    const signedIn = await signInFresh(freshEmail("claim"));
    await claimFor(signedIn, "MarrowClaim");
    const rows = await sql<
      {
        status: string;
        role: string;
        age_attested_at: Date | null;
        tz_changed_at: Date | null;
        pen_name_skeleton: string;
      }[]
    >`
      select status, role, age_attested_at, tz_changed_at, pen_name_skeleton
      from writer_profiles where user_id = ${signedIn.userId}
    `;
    expect(rows[0]?.status).toBe("active");
    expect(rows[0]?.role).toBe("writer");
    expect(rows[0]?.pen_name_skeleton).toBe("marrowciaim"); // l folds to i
    expect(rows[0]?.tz_changed_at).toBeNull();
    expect(new Date(rows[0]?.age_attested_at ?? 0).getUTCSeconds()).toBe(0);

    const writer = await requireWriterModule.getSessionWriter(
      signedIn.headers,
      sql,
    );
    expect(writer).toMatchObject({
      userId: signedIn.userId,
      claimed: true,
      status: "active",
      role: "writer",
    });
    expect(Object.keys(writer ?? {}).sort()).toEqual([
      "claimed",
      "role",
      "status",
      "userId",
    ]);
    const required = await requireWriterModule.requireWriter(
      signedIn.headers,
      sql,
    );
    expect(required.userId).toBe(signedIn.userId);
  });

  // G1 amended 2026-12-12, W13 same day: the claim-screen
  // letters boxes ride the claim and record through the consent
  // ledger as source signup, stamped with the region verdict
  // re-derived server-side from x-vercel-ip-country.
  it("claim with the default weekly box records a signup weekly grant", async () => {
    const signedIn = await signInFresh(freshEmail("signupweekly"));
    await claimFor(
      signedIn,
      "SignupWeekly",
      "Europe/London",
      { weekly: true, daily: false },
      // A stale client copy: the server header (US) must win.
      { defaultChecked: false, regionBasis: "unknown" },
      "US",
    );
    const consents = (await sql`
      select source, "window", metadata from email_consents
      where user_id = ${signedIn.userId}
    `) as {
      source: string;
      window: string | null;
      metadata: Record<string, unknown> | null;
    }[];
    expect(consents).toHaveLength(1);
    expect(consents[0]?.source).toBe("signup");
    expect(consents[0]?.window).toBeNull();
    expect(consents[0]?.metadata).toEqual({
      signup: true,
      defaultChecked: true,
      regionBasis: "ip",
      country: "US",
      weekly: true,
      daily: false,
    });
    const prefsRows = (await sql`
      select line_cadence, line_window from email_preferences
      where user_id = ${signedIn.userId}
    `) as { line_cadence: string; line_window: string | null }[];
    expect(prefsRows).toHaveLength(1);
    expect(prefsRows[0]?.line_cadence).toBe("weekly");
    expect(prefsRows[0]?.line_window).toBeNull();
  });

  // W13: an EU visitor starts unchecked, so ticking the box is
  // active consent — the grant stamps defaultChecked:false on
  // the ip basis even though weekly was submitted.
  it("EU claim with weekly ticked stamps defaultChecked false on the ip basis", async () => {
    const signedIn = await signInFresh(freshEmail("signupde"));
    await claimFor(
      signedIn,
      "SignupDe",
      "Europe/Berlin",
      { weekly: true, daily: false },
      { defaultChecked: false, regionBasis: "ip" },
      "DE",
    );
    expect(await signupMetadataFor(signedIn.userId)).toEqual({
      signup: true,
      defaultChecked: false,
      regionBasis: "ip",
      country: "DE",
      weekly: true,
      daily: false,
    });
  });

  // W13 fallback: no country header (local), so the client's
  // timezone verdict stamps as sent.
  it("headerless claim stamps the client's timezone verdict", async () => {
    const signedIn = await signInFresh(freshEmail("signuptz"));
    await claimFor(
      signedIn,
      "SignupTz",
      "America/New_York",
      { weekly: true, daily: false },
      { defaultChecked: true, regionBasis: "timezone" },
    );
    expect(await signupMetadataFor(signedIn.userId)).toEqual({
      signup: true,
      defaultChecked: true,
      regionBasis: "timezone",
      weekly: true,
      daily: false,
    });
  });

  it("claim with both boxes unticked records no consent", async () => {
    const signedIn = await signInFresh(freshEmail("signupnone"));
    await claimFor(signedIn, "SignupNone", "Europe/London", {
      weekly: false,
      daily: false,
    });
    const consents = await sql`
      select id from email_consents where user_id = ${signedIn.userId}
    `;
    expect(consents).toHaveLength(0);
    const prefsRows = await sql`
      select user_id from email_preferences where user_id = ${signedIn.userId}
    `;
    expect(prefsRows).toHaveLength(0);
  });

  it("claim with daily ticked records the daily cadence", async () => {
    const signedIn = await signInFresh(freshEmail("signupdaily"));
    await claimFor(signedIn, "SignupDaily", "Europe/London", {
      weekly: true,
      daily: true,
    });
    const prefsRows = (await sql`
      select line_cadence from email_preferences
      where user_id = ${signedIn.userId}
    `) as { line_cadence: string }[];
    expect(prefsRows[0]?.line_cadence).toBe("daily");
    const consents = (await sql`
      select source, metadata from email_consents
      where user_id = ${signedIn.userId}
    `) as {
      source: string;
      metadata: Record<string, unknown> | null;
    }[];
    expect(consents).toHaveLength(1);
    expect(consents[0]?.source).toBe("signup");
    // No country header and no region copy on this claim: the
    // unknown safe default stamps (W13).
    expect(consents[0]?.metadata).toMatchObject({
      defaultChecked: false,
      regionBasis: "unknown",
      weekly: true,
      daily: true,
    });
  });

  it("refuses claim without the literal-true attestation and writes no row", async () => {
    const signedIn = await signInFresh(freshEmail("noattest"));
    await expectCode(
      claimActions.claimPenName(
        {
          penName: "NoAttestName",
          timezone: "Europe/London",
          readLanguages: ["en"],
          acceptTerms: true,
          ageAttestation: false,
          turnstileToken: "test-token",
        },
        signedIn.headers,
      ),
      "not-allowed",
    );
    const rows = await sql`
      select user_id from writer_profiles where user_id = ${signedIn.userId}
    `;
    expect(rows).toHaveLength(0);
  });

  it("rejects reserved and confusable pen names as invalid-pen-name", async () => {
    const owner = await signInFresh(freshEmail("owner"));
    await claimFor(owner, "MarrowTwo");
    const reserved = await signInFresh(freshEmail("reserved"));
    await expectCode(
      claimActions.claimPenName(
        {
          penName: "anonymous",
          timezone: "Europe/London",
          readLanguages: ["en"],
          acceptTerms: true,
          ageAttestation: true,
          turnstileToken: "test-token",
        },
        reserved.headers,
      ),
      "invalid-pen-name",
    );
    const confusable = await signInFresh(freshEmail("confuse"));
    // Cyrillic а (U+0430) folds to the same skeleton as "marrowtwo".
    await expectCode(
      claimActions.claimPenName(
        {
          penName: "m\u0430rrowtwo",
          timezone: "Europe/London",
          readLanguages: ["en"],
          acceptTerms: true,
          ageAttestation: true,
          turnstileToken: "test-token",
        },
        confusable.headers,
      ),
      "invalid-pen-name",
    );
  });

  it("claim race: one winner, loser gets invalid-pen-name", async () => {
    const a = await signInFresh(freshEmail("racea"));
    const b = await signInFresh(freshEmail("raceb"));
    const attempt = (s: SignedIn) =>
      claimActions.claimPenName(
        {
          penName: "RaceName",
          timezone: "Europe/London",
          readLanguages: ["en"],
          acceptTerms: true,
          ageAttestation: true,
          turnstileToken: "test-token",
        },
        s.headers,
      );
    const results = await Promise.allSettled([attempt(a), attempt(b)]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const reason = (rejected[0] as PromiseRejectedResult).reason;
    expect(reason).toBeInstanceOf(StitchedError);
    expect((reason as StitchedError).code).toBe("invalid-pen-name");
    const rows = await sql`
      select user_id from writer_profiles
      where pen_name_skeleton = ${"racename"}
    `;
    expect(rows).toHaveLength(1);
  });

  it("claim with failing Turnstile is rate-limited and writes no row", async () => {
    const signedIn = await signInFresh(freshEmail("noturn"));
    turnstileSucceeds = false;
    try {
      await expectCode(
        claimActions.claimPenName(
          {
            penName: "NoTurnName",
            timezone: "Europe/London",
            readLanguages: ["en"],
            acceptTerms: true,
            ageAttestation: true,
            turnstileToken: "bad-token",
          },
          signedIn.headers,
        ),
        "rate-limited",
      );
    } finally {
      turnstileSucceeds = true;
    }
    const rows = await sql`
      select user_id from writer_profiles where user_id = ${signedIn.userId}
    `;
    expect(rows).toHaveLength(0);
  });

  it("unclaimed sessions read but requireWriter rejects writes", async () => {
    const signedIn = await signInFresh(freshEmail("unclaimed"));
    const writer = await requireWriterModule.getSessionWriter(
      signedIn.headers,
      sql,
    );
    expect(writer).toMatchObject({ claimed: false, status: null, role: null });
    await expectCode(
      requireWriterModule.requireWriter(signedIn.headers, sql),
      "not-allowed",
    );
    await expectCode(
      requireWriterModule.requireWriter(new Headers(), sql),
      "signed-out",
    );
  });

  it("availability gates on session, Turnstile, and the daily bucket; answers are padded", async () => {
    await expectCode(
      claimActions.checkPenNameAvailability("FreeName", "tok", new Headers()),
      "signed-out",
    );
    const claimed = await signInFresh(freshEmail("availclaimed"));
    await claimFor(claimed, "AvailOwner");
    await expectCode(
      claimActions.checkPenNameAvailability(
        "FreeName",
        "tok",
        claimed.headers,
      ),
      "not-allowed",
    );

    const probe = await signInFresh(freshEmail("avail"));
    turnstileSucceeds = false;
    try {
      await expectCode(
        claimActions.checkPenNameAvailability(
          "FreeName",
          "bad",
          probe.headers,
        ),
        "rate-limited",
      );
    } finally {
      turnstileSucceeds = true;
    }

    const freeStart = Date.now();
    await expect(
      claimActions.checkPenNameAvailability("FreeName", "tok", probe.headers),
    ).resolves.toEqual({ available: true });
    expect(Date.now() - freeStart).toBeGreaterThanOrEqual(300);

    const takenStart = Date.now();
    await expect(
      claimActions.checkPenNameAvailability(
        "AvailOwner",
        "tok",
        probe.headers,
      ),
    ).resolves.toEqual({ available: false });
    expect(Date.now() - takenStart).toBeGreaterThanOrEqual(300);

    // 11th probe in a day (session bucket) is rate-limited: three
    // probes used above, seven more reach the cap of 10 recorded.
    for (let i = 0; i < 7; i += 1) {
      await claimActions.checkPenNameAvailability(
        "FreeName",
        "tok",
        probe.headers,
      );
    }
    await expectCode(
      claimActions.checkPenNameAvailability("FreeName", "tok", probe.headers),
      "rate-limited",
    );
  });

  it("banned writers get an identical response, no send, and a suppressed log row", async () => {
    const banned = await signInFresh(freshEmail("banned"));
    await claimFor(banned, "BannedName");
    await ownerSql`
      update writer_profiles set status = 'banned'
      where user_id = ${banned.userId}
    `;
    await expectCode(
      requireWriterModule.requireWriter(banned.headers, sql),
      "not-allowed",
    );

    const outboxBefore = fakeMailer.fakeOutbox.length;
    const response = (await core.auth.api.signInMagicLink({
      body: { email: banned.email, callbackURL: "/", metadata: { turnstileToken: "test-token" } },
      headers: requestHeaders(freshIp()),
    })) as { status: boolean };
    expect(response.status).toBe(true);
    expect(fakeMailer.fakeOutbox.length).toBe(outboxBefore);

    const hmac = core.emailHmac(banned.email);
    const logs = await sql<{ status: string }[]>`
      select status from email_log
      where email_hmac = ${hmac} and template_key = 'magic-link'
      order by created_at desc limit 1
    `;
    expect(logs[0]?.status).toBe("suppressed");

    const bucket = await sql<{ hits: number }[]>`
      select hits from rate_limit_windows
      where limiter = 'magic-link-email'
        and bucket_key = ${hashSubject(banned.email)}
    `;
    // The original sign-in recorded one success; the banned
    // request must not have added another.
    expect(bucket[0]?.hits).toBe(1);
  });

  it("banned-vs-normal response times stay within 100ms p95 (S20)", async () => {
    const banned = await signInFresh(freshEmail("timingbanned"));
    await claimFor(banned, "TimingBanned");
    await ownerSql`
      update writer_profiles set status = 'banned'
      where user_id = ${banned.userId}
    `;
    const measure = async (email: string): Promise<number> => {
      const start = Date.now();
      await core.auth.api.signInMagicLink({
        body: { email, callbackURL: "/", metadata: { turnstileToken: "test-token" } },
        headers: requestHeaders(freshIp()),
      });
      return Date.now() - start;
    };
    // Warmups excluded.
    await measure(banned.email);
    await measure(freshEmail("timingwarm"));
    const bannedTimes: number[] = [];
    const normalTimes: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      bannedTimes.push(await measure(banned.email));
      normalTimes.push(await measure(freshEmail("timing")));
    }
    const p95 = (xs: number[]): number => {
      const sorted = [...xs].sort((a, b) => a - b);
      return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
    };
    expect(p95(bannedTimes) - p95(normalTimes)).toBeLessThan(100);
  }, 120_000);

  it("cohort cap: the 6th send from one /64 in a day is suppressed identically", async () => {
    const network = "2001:db8:abcd:99";
    const send = async (n: number): Promise<number> => {
      const before = fakeMailer.fakeOutbox.length;
      await core.auth.api.signInMagicLink({
        body: { email: freshEmail(`cohort${n}`), callbackURL: "/", metadata: { turnstileToken: "test-token" } },
        headers: requestHeaders(`${network}::${n}`),
      });
      return fakeMailer.fakeOutbox.length - before;
    };
    for (let n = 1; n <= 5; n += 1) {
      expect(await send(n)).toBe(1);
    }
    const sixthEmail = freshEmail("cohort6");
    const beforeSixth = fakeMailer.fakeOutbox.length;
    const response = (await core.auth.api.signInMagicLink({
      body: { email: sixthEmail, callbackURL: "/", metadata: { turnstileToken: "test-token" } },
      headers: requestHeaders(`${network}::6`),
    })) as { status: boolean };
    expect(response.status).toBe(true);
    expect(fakeMailer.fakeOutbox.length).toBe(beforeSixth);
    const logs = await sql<{ status: string }[]>`
      select status from email_log
      where email_hmac = ${core.emailHmac(sixthEmail)}
        and template_key = 'magic-link'
      order by created_at desc limit 1
    `;
    expect(logs[0]?.status).toBe("suppressed");
  });

  it("setTimezone: first change wins, second within 30 days refused, audit carries no timezone", async () => {
    const signedIn = await signInFresh(freshEmail("tz"));
    await claimFor(signedIn, "TzWriter", "Europe/London");
    await timezoneActions.setTimezone(
      { timezone: "Asia/Tokyo" },
      signedIn.headers,
    );
    // app_runtime holds no SELECT on timezone (S24); read it back
    // through the owner pool.
    const ownerRows = await ownerSql<{ timezone: string }[]>`
      select timezone from writer_profiles where user_id = ${signedIn.userId}
    `;
    expect(ownerRows[0]?.timezone).toBe("Asia/Tokyo");
    await expectCode(
      timezoneActions.setTimezone(
        { timezone: "Europe/Paris" },
        signedIn.headers,
      ),
      "not-allowed",
    );
    const audit = await ownerSql<{ action: string; data: unknown }[]>`
      select action, data from audit_log
      where actor_user_id = ${signedIn.userId} and action = 'set_timezone'
      order by id desc limit 1
    `;
    expect(audit[0]?.action).toBe("set_timezone");
    const dataText = JSON.stringify(audit[0]?.data ?? {});
    expect(dataText).not.toContain("Asia/Tokyo");
    expect(dataText).not.toContain(signedIn.email);
  });

  it("GUC pool isolation: definer identity follows only the session-token hash", async () => {
    const a = await signInFresh(freshEmail("guca"));
    await claimFor(a, "WriterA", "Europe/London");
    const b = await signInFresh(freshEmail("gucb"));
    await claimFor(b, "WriterB", "Asia/Tokyo");

    const tzFor = async (hash: string): Promise<string | null> =>
      sql.begin(async (tx) => {
        await requireWriterModule.setWriterGuc(tx, hash);
        const rows = await tx<{ my_timezone: string | null }[]>`
          select restricted.my_timezone() as my_timezone
        `;
        return rows[0]?.my_timezone ?? null;
      });

    // One pooled client, sequential transactions: each definer call
    // sees only its own writer (identity comes only from the
    // session-token hash GUC; there is no writer-id GUC to forge).
    expect(await tzFor(a.cookieToken)).toBe("Europe/London");
    expect(await tzFor(b.cookieToken)).toBe("Asia/Tokyo");
    expect(await tzFor(a.cookieToken)).toBe("Europe/London");
  });

  it("listMySessions flags the current session; signOutEverywhere revokes sessions and passkeys", async () => {
    const signedIn = await signInFresh(freshEmail("revoke"));
    await signInFresh(signedIn.email);
    await sql`
      insert into passkey (id, public_key, user_id, credential_id, counter, device_type, backed_up)
      values (${`pk-${randomUUID()}`}, 'pk-test', ${signedIn.userId},
              ${`cred-${randomUUID()}`}, 0, 'singleDevice', false)
    `;
    const listed = await sessionActions.listMySessions(signedIn.headers);
    expect(listed.length).toBeGreaterThanOrEqual(2);
    expect(listed.filter((row) => row.current)).toHaveLength(1);
    expect(listed[0]).not.toHaveProperty("token");

    const result = await sessionActions.signOutEverywhere(signedIn.headers);
    expect(result.passkeysRevoked).toBe(1);
    expect(result.sessionsRevoked).toBeGreaterThanOrEqual(2);
    const passkeys = await sql`
      select id from passkey where user_id = ${signedIn.userId}
    `;
    expect(passkeys).toHaveLength(0);
    await expectCode(sessionActions.listMySessions(signedIn.headers), "signed-out");
  });

  it("signOutEverywhere refuses a stale session (recent auth required)", async () => {
    const signedIn = await signInFresh(freshEmail("stale"));
    await ownerSql`
      update session
      set created_at = date_trunc('minute', now() - interval '11 minutes')
      where user_id = ${signedIn.userId}
    `;
    await expectCode(recentAuth.requireRecentAuth(signedIn.headers), "not-allowed");
    await expectCode(
      sessionActions.signOutEverywhere(signedIn.headers),
      "not-allowed",
    );
    const rows = await sql`
      select id from session where user_id = ${signedIn.userId}
    `;
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });

  it("rate buckets enforce the frozen limits against Postgres", async () => {
    const subject = `rl-${randomUUID()}@rl.test`;
    const limit = RATE_LIMITS["magic-link-email"].limit;
    for (let i = 0; i < limit; i += 1) {
      expect(await rateLimitAllow("magic-link-email", subject, sql)).toBe(true);
      await rateLimitRecord("magic-link-email", subject, sql);
    }
    expect(await rateLimitAllow("magic-link-email", subject, sql)).toBe(false);
    expect(
      await rateLimitAllow("magic-link-email", `${subject}-other`, sql),
    ).toBe(true);
  });
});
