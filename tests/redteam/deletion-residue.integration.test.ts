import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { penNameSkeleton } from "@/domain/rules";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { openThreadCore } from "@/lib/writes/open-thread";
import { toggleKeepCore } from "@/lib/writes/keep-follow";
import { inviteCore } from "@/lib/writes/invite";
import { reportCore } from "@/lib/writes/block-report";
import { markThreadReadCore } from "@/lib/writes/read-markers";
import { deleteAccountCore } from "@/lib/writes/account";
import type { WriteDeps } from "@/lib/writes/stitch";

// Plan 17 case 7 (S6/R7): after deleteAccount, ONE assertion per
// table — the kept scrubbed user row, deleted auth rows, the fully
// nulled tombstone (shipped shape: read_languages emptied, counters
// zeroed by tombstone_self), anonymised stitches, purged restricted
// links, recounts, nulled reporters, both-side invites — plus
// re-registration under the same email with the old pen name retired
// forever. The deleted-email magic-link arm asserts plan 12's landed
// text (pf-svc S6: no suppression entry for deletions; the address
// re-registers as a brand-new writer).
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
function minuteIso(d: Date): string {
  return new Date(Math.floor(d.getTime() / 60_000) * 60_000).toISOString();
}

type SeededWriter = {
  userId: string; penName: string; email: string; sessionHash: string;
  writeDeps: WriteDeps;
};
async function seedWriter(opts: {
  penName?: string; email?: string; timezone?: string;
  readLanguages?: string[]; lastSignature?: string | null;
} = {}): Promise<SeededWriter> {
  const sql = owner().sql;
  const userId = `u-${randomUUID()}`;
  const penName = opts.penName ?? `pen${uniq()}`;
  const email = opts.email ?? `w-${randomUUID()}@example.test`;
  const sessionHash = createHash("sha256").update(randomUUID()).digest("hex");
  await sql`
    insert into "user" (id, name, email)
    values (${userId}, ${"Writer"}, ${email})`;
  await sql`
    insert into "session" (id, user_id, token, expires_at, created_at)
    values (${`s-${randomUUID()}`}, ${userId}, ${sessionHash},
      now() + interval '30 days', date_trunc('minute', now()))`;
  await sql`
    insert into writer_profiles
      (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
       timezone, status, role, terms_version, age_attested_at)
    values (${userId}, ${penName}, ${penNameSkeleton(penName)},
      ${opts.readLanguages ?? ["en", "fr"]}, ${opts.lastSignature ?? "named"},
      ${opts.timezone ?? "Europe/London"}, 'active', 'writer', 'v1',
      date_trunc('minute', now()))`;
  return {
    userId, penName, email, sessionHash,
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
  return `198.18.${(ipCounter * 53) % 250}.${(ipCounter * 77) % 250}`;
}

describeDb("plan 17 case 7 deletion residue (integration)", () => {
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

  it("S6/R7: one assertion per table after deleteAccount, then re-registration rules", async () => {
    const sql = owner().sql;
    const victim = await seedWriter({
      penName: `gone${uniq()}`,
      email: `gone-${randomUUID()}@example.test`,
    });
    const other = await seedWriter({ penName: `stay${uniq()}` });
    // Auth footprint the deletion must erase.
    await sql`
      insert into "account" (id, account_id, provider_id, user_id)
      values (${`a-${randomUUID()}`}, ${victim.userId}, 'credential', ${victim.userId})`;
    await sql`
      insert into verification (id, identifier, value, expires_at)
      values (${`v-${randomUUID()}`}, ${victim.email}, 'tok',
              now() + interval '1 day')`;
    await sql`
      insert into passkey (id, public_key, user_id, credential_id, counter, device_type, backed_up)
      values (${`p-${randomUUID()}`}, ${"pk-" + uniq()}, ${victim.userId},
              ${'cred-' + uniq()}, 1, 'single_platform', false)`;
    await sql`
      insert into "session" (id, user_id, token, expires_at, created_at)
      values (${`s2-${randomUUID()}`}, ${victim.userId},
              ${createHash("sha256").update(randomUUID()).digest("hex")},
              now() + interval '30 days', date_trunc('minute', now()))`;
    // Hand mark (current + pinned by the named publish below).
    const markId = randomUUID();
    await sql`
      insert into hand_marks (id, user_id, version, width, height, strokes, deleted_at)
      values (${markId}, ${victim.userId}, 1, 10, 10,
              ${JSON.stringify([[0, 0, 10, 0, 10, 10, 0, 10]])}::jsonb, null)`;
    await sql`
      update writer_profiles set current_hand_mark_id = ${markId}
      where user_id = ${victim.userId}`;
    // Content footprint via the real publish path.
    const namedThread = await openThreadCore(
      {
        form: "fragment", title: null,
        text: `victim named opening ${uniq()} stands here`,
        signature: "named", useSeed: false, tags: [],
        clientMutationId: `rt17-${randomUUID()}`,
      },
      victim.writeDeps,
    );
    const anonThread = await openThreadCore(
      {
        form: "fragment", title: null,
        text: `victim anonymous opening ${uniq()} rests here`,
        signature: "anonymous", useSeed: false, tags: [],
        clientMutationId: `rt17-${randomUUID()}`,
      },
      victim.writeDeps,
    );
    const otherThread = await openThreadCore(
      {
        form: "fragment", title: null,
        text: `other writer opening ${uniq()} for keeps`,
        signature: "named", useSeed: false, tags: [],
        clientMutationId: `rt17-${randomUUID()}`,
      },
      other.writeDeps,
    );
    await toggleKeepCore(otherThread.id, victim.writeDeps);
    await sql`
      insert into follows (follower_id, following_id)
      values (${victim.userId}, ${other.userId}), (${other.userId}, ${victim.userId})
      on conflict do nothing`;
    const otherStitchId = otherThread.stitches[0]?.id ?? "";
    const otherHandRows = (await sql`
      select hand_id from stitches where id = ${otherStitchId}`) as unknown as {
      hand_id: string;
    }[];
    await sql`
      insert into thread_blocks (blocker_id, thread_id, hand_id)
      values (${victim.userId}, ${otherThread.id}, ${otherHandRows[0]?.hand_id})
      on conflict do nothing`;
    await markThreadReadCore(otherThread.id, victim.writeDeps);
    await reportCore(otherStitchId, victim.writeDeps);
    // Invites both directions (victim -> other via core; other -> victim seeded).
    await sql`
      insert into follows (follower_id, following_id)
      values (${other.userId}, ${victim.userId}) on conflict do nothing`;
    await inviteCore(
      { threadId: otherThread.id, penName: victim.penName },
      other.writeDeps,
    );
    await inviteCore(
      { threadId: namedThread.id, penName: other.penName },
      victim.writeDeps,
    );
    await sql`
      insert into invites (thread_id, inviter_id, invitee_id, created_at)
      values (${otherThread.id}, ${other.userId}, ${victim.userId},
              ${minuteIso(new Date())}::timestamptz)
      on conflict do nothing`;
    const past = minuteIso(new Date(Date.now() - 3600_000));
    await sql`
      insert into notifications
        (recipient_id, kind, actor_pen_name, stitch_id, thread_id,
         stitch_lead, thread_label, color_seq, read_at, created_at)
      values (${victim.userId}, 'stitched', ${other.penName}, null, ${otherThread.id},
              'lead', 'label', 1, null, ${past}::timestamptz)`;
    await sql`
      insert into notifications
        (recipient_id, kind, actor_pen_name, stitch_id, thread_id,
         stitch_lead, thread_label, color_seq, read_at, created_at)
      values (${other.userId}, 'stitched', ${victim.penName}, null, ${namedThread.id},
              'lead', 'label', 1, null, ${past}::timestamptz)`;
    await sql`
      insert into daily_spool (user_id, local_date, unit, units_used)
      values (${victim.userId}, current_date, 'char', 12)
      on conflict (user_id, local_date, unit) do update set units_used = excluded.units_used`;
    const beforeIds = {
      namedStitch: namedThread.stitches[0]?.id ?? "",
      anonStitch: anonThread.stitches[0]?.id ?? "",
      skeleton: penNameSkeleton(victim.penName),
    };
    const count = async (text: string, ...params: unknown[]) => {
      const rows = (await sql.unsafe(text, params as never[])) as unknown as { n: number }[];
      return rows[0]?.n ?? 0;
    };

    await deleteAccountCore(victim.writeDeps);

    // user row kept, email scrubbed to the 02b exact format, name nulled.
    const userRows = (await sql`
      select email, name from "user" where id = ${victim.userId}`) as unknown as {
      email: string; name: string | null;
    }[];
    const sanitised = victim.userId.replace(/[^A-Za-z0-9_-]/g, "-");
    expect(userRows).toHaveLength(1);
    expect(userRows[0]?.email).toBe(`deleted-${sanitised}@deleted.invalid`);
    expect(userRows[0]?.name).toBeNull();
    // Auth rows deleted; spool/follows/blocks/reads/notifications gone.
    expect(await count(`select count(*)::int as n from account where user_id = $1`, victim.userId)).toBe(0);
    expect(await count(`select count(*)::int as n from passkey where user_id = $1`, victim.userId)).toBe(0);
    expect(await count(`select count(*)::int as n from session where user_id = $1`, victim.userId)).toBe(0);
    expect(await count(
      `select count(*)::int as n from verification where identifier in ($1)`,
      victim.email,
    )).toBe(0);
    expect(await count(`select count(*)::int as n from daily_spool where user_id = $1`, victim.userId)).toBe(0);
    expect(await count(`select count(*)::int as n from hand_marks where user_id = $1`, victim.userId)).toBe(0);
    expect(await count(
      `select count(*)::int as n from follows where follower_id = $1 or following_id = $1`,
      victim.userId,
    )).toBe(0);
    expect(await count(`select count(*)::int as n from thread_blocks where blocker_id = $1`, victim.userId)).toBe(0);
    expect(await count(`select count(*)::int as n from read_markers where user_id = $1`, victim.userId)).toBe(0);
    expect(await count(`select count(*)::int as n from notifications where recipient_id = $1`, victim.userId)).toBe(0);
    expect(await count(
      `select count(*)::int as n from invites where inviter_id = $1 or invitee_id = $1`,
      victim.userId,
    )).toBe(0);
    expect(await count(`select count(*)::int as n from keeps where user_id = $1`, victim.userId)).toBe(0);
    // Tombstone: every personal column nulled/emptied, skeleton reserved.
    const profile = (await sql`
      select status, pen_name, pen_name_skeleton, timezone, last_signature,
             current_hand_mark_id, terms_version, age_attested_at,
             read_languages, threads_stitched, kept_count
      from writer_profiles where user_id = ${victim.userId}`) as unknown as {
      status: string; pen_name: string | null; pen_name_skeleton: string;
      timezone: string | null; last_signature: string | null;
      current_hand_mark_id: string | null; terms_version: string | null;
      age_attested_at: unknown; read_languages: string[];
      threads_stitched: number; kept_count: number;
    }[];
    expect(profile[0]?.status).toBe("deleted");
    expect(profile[0]?.pen_name).toBeNull();
    expect(profile[0]?.pen_name_skeleton).toBe(beforeIds.skeleton);
    expect(profile[0]?.timezone).toBeNull();
    expect(profile[0]?.last_signature).toBeNull();
    expect(profile[0]?.current_hand_mark_id).toBeNull();
    expect(profile[0]?.terms_version).toBeNull();
    expect(profile[0]?.age_attested_at).toBeNull();
    expect(profile[0]?.read_languages).toEqual([]);
    expect(profile[0]?.threads_stitched).toBe(0);
    expect(profile[0]?.kept_count).toBe(0);
    // Stitches anonymised (named flip + pins null), text kept.
    const namedRows = (await sql`
      select signature, display_pen_name, hand_mark_id, text
      from stitches where id = ${beforeIds.namedStitch}`) as unknown as {
      signature: string; display_pen_name: string | null;
      hand_mark_id: string | null; text: string;
    }[];
    expect(namedRows[0]?.signature).toBe("anonymous");
    expect(namedRows[0]?.display_pen_name).toBeNull();
    expect(namedRows[0]?.hand_mark_id).toBeNull();
    expect(namedRows[0]?.text).toContain("victim named opening");
    const anonRows = (await sql`
      select signature from stitches where id = ${beforeIds.anonStitch}`) as unknown as {
      signature: string;
    }[];
    expect(anonRows[0]?.signature).toBe("anonymous");
    // Restricted links purged.
    expect(await count(
      `select count(*)::int as n from restricted.author_links where writer_id = $1`,
      victim.userId,
    )).toBe(0);
    expect(await count(
      `select count(*)::int as n from restricted.hand_links where writer_id = $1`,
      victim.userId,
    )).toBe(0);
    // keep_count recount excludes the deleted writer's keeps.
    const threadRows = (await sql`
      select keep_count from threads where id = ${otherThread.id}`) as unknown as {
      keep_count: number;
    }[];
    expect(threadRows[0]?.keep_count).toBe(0);
    // Reports retained with reporter nulled; actor pen names nulled.
    const reportRows = (await sql`
      select reporter_id, status from reports
      where stitch_id = ${otherStitchId}`) as unknown as {
      reporter_id: string | null; status: string;
    }[];
    expect(reportRows.length).toBeGreaterThanOrEqual(1);
    expect(reportRows.every((r) => r.reporter_id === null)).toBe(true);
    const actorRows = (await sql`
      select actor_pen_name from notifications
      where recipient_id = ${other.userId} and thread_id = ${namedThread.id}`) as unknown as {
      actor_pen_name: string | null;
    }[];
    expect(actorRows.every((r) => r.actor_pen_name === null)).toBe(true);
    // Re-registration: same email is a brand-new writer id (scrubbed
    // row no longer carries it); the old skeleton stays taken forever.
    const newUserId = `u-${randomUUID()}`;
    await sql`
      insert into "user" (id, name, email)
      values (${newUserId}, ${"New Writer"}, ${victim.email})`;
    expect(newUserId).not.toBe(victim.userId);
    await expect(
      sql`
        insert into writer_profiles
          (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
           timezone, status, role, terms_version, age_attested_at)
        values (${newUserId}, ${"Fresh Name"}, ${beforeIds.skeleton},
          ${["en"]}, null, 'UTC', 'active', 'writer', 'v1',
          date_trunc('minute', now()))`,
    ).rejects.toMatchObject({ code: "23505" });
    // Deleted-email magic link takes the fresh sign-up path (plan 12
    // landed text): a link is sent, no suppression blocks the address.
    const outboxBefore = fakeMailer.fakeOutbox.length;
    await authCore.auth.api.signInMagicLink({
      body: {
        email: victim.email, callbackURL: "/",
        metadata: { turnstileToken: "test-token" },
      },
      headers: new Headers({
        "x-forwarded-for": freshIp(),
        origin: "http://127.0.0.1:3200",
        host: "127.0.0.1:3200",
      }),
    } as never);
    const sent = fakeMailer.fakeOutbox.slice(outboxBefore)
      .some((m) => m.kind === "magic-link" && m.to === victim.email);
    expect(sent).toBe(true);
  });
});
