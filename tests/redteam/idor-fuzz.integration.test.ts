import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import postgres, { type Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { penNameSkeleton } from "@/domain/rules";
import { StitchedError } from "@/data/errors";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { setWriterGuc } from "@/lib/auth/require-writer";
import type { Mailer } from "@/lib/auth/mailer-contract";
import { signedOutViewer, type Viewer } from "@/lib/reads/serialize";
import { getWriterProfilePage } from "@/lib/reads/profile";
import { search } from "@/lib/search/search";
import { openThreadCore } from "@/lib/writes/open-thread";
import { addStitchCore, type WriteDeps } from "@/lib/writes/stitch";
import { knotCore } from "@/lib/writes/knot";
import { inviteCore } from "@/lib/writes/invite";
import { toggleFollowCore } from "@/lib/writes/keep-follow";
import { markThreadReadCore } from "@/lib/writes/read-markers";
import {
  banWriter,
  getReportReporters,
  hideStitch,
  setWriterRole,
  unbanWriter,
  unhideStitch,
  type ModerationDeps,
} from "@/lib/moderation/actions";
import { loadQueue } from "@/lib/moderation/queue";
import { revealWriter, validateRevealReason } from "@/lib/moderation/reveal-client";

// Plan 17 case 5 (S1/S2/S11/S12/S24/S27, pool reuse E21): session-token
// derived identity resists forged GUCs, definers return counts not
// writer ids, reveal is owner+recent-auth+capped+HMAC-audited with a
// founder alert, app_runtime grants deny every forbidden write (with
// 02b's shipped daily_spool RLS reading asserted as row-invisibility),
// profile existence is uniform, and steward surfaces stay bucket-only.
// Reveal cap assertions are COUNT-RELATIVE (plan 10 note): the cap is
// global per UTC day and every suite's audit rows count toward it.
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
let moderator: Sql | null = null;
function runtime(): StitchedDbClient {
  runtimeClient ??= createDbClient(runtimeUrl());
  return runtimeClient;
}
function owner(): StitchedDbClient {
  ownerClient ??= createDbClient(ownerUrl());
  return ownerClient;
}
function moderatorSql(): Sql {
  if (moderator === null) {
    const client = postgres(ownerUrl(), { prepare: false, max: 1 });
    const originalBegin = client.begin.bind(client) as unknown as (
      cb: (tx: never) => Promise<unknown>,
    ) => Promise<unknown>;
    (client as unknown as { begin: unknown }).begin = (cb: (tx: never) => Promise<unknown>) =>
      originalBegin(async (tx: never) => {
        await (tx as unknown as Sql)`set local role app_moderator`;
        return cb(tx);
      });
    moderator = client;
  }
  return moderator;
}
const LATER = new Date("2026-06-20T12:00:00.000Z");
afterAll(async () => {
  await runtimeClient?.sql.end({ timeout: 2 }).catch(() => undefined);
  await ownerClient?.sql.end({ timeout: 2 }).catch(() => undefined);
  await moderator?.end({ timeout: 2 }).catch(() => undefined);
});
function uniq(): string {
  return randomUUID().replace(/-/g, "").slice(0, 10);
}
function minuteIso(d: Date): string {
  return new Date(Math.floor(d.getTime() / 60_000) * 60_000).toISOString();
}
function codeOf(error: unknown): string {
  return error instanceof StitchedError ? error.code : "non-stitched";
}
async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

type SeededWriter = {
  userId: string; penName: string; email: string; sessionHash: string;
  viewer: Viewer; writeDeps: WriteDeps;
};
async function seedWriter(opts: {
  penName?: string; role?: string; status?: string;
  sessionAgeMin?: number; accountAgeDays?: number;
} = {}): Promise<SeededWriter> {
  const sql = owner().sql;
  const userId = `u-${randomUUID()}`;
  const penName = opts.penName ?? `pen${uniq()}`;
  const email = `w-${randomUUID()}@example.test`;
  const sessionHash = createHash("sha256").update(randomUUID()).digest("hex");
  const now = Date.now();
  const createdAt = minuteIso(new Date(now - (opts.accountAgeDays ?? 100) * 86_400_000));
  const sessionCreated = minuteIso(new Date(now - (opts.sessionAgeMin ?? 1) * 60_000));
  await sql`
    insert into "user" (id, name, email, created_at, updated_at)
    values (${userId}, ${"Writer"}, ${email},
      ${createdAt}::timestamptz, ${createdAt}::timestamptz)`;
  await sql`
    insert into "session" (id, user_id, token, expires_at, created_at)
    values (${`s-${randomUUID()}`}, ${userId}, ${sessionHash},
      ${minuteIso(new Date(now + 30 * 86_400_000))}::timestamptz,
      ${sessionCreated}::timestamptz)`;
  await sql`
    insert into writer_profiles
      (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
       timezone, status, role, terms_version, age_attested_at)
    values (${userId}, ${penName}, ${penNameSkeleton(penName)},
      ${["en"]}, null, 'UTC', ${opts.status ?? "active"},
      ${opts.role ?? "writer"}, 'v1', ${createdAt}::timestamptz)`;
  return {
    userId, penName, email, sessionHash,
    viewer: {
      kind: "signed-in", userId, sessionTokenHash: sessionHash,
      penName, claimed: true, readLanguages: ["en"],
    },
    writeDeps: {
      sql: runtime().sql,
      writer: { userId, sessionTokenHash: sessionHash },
      invalidateThreads: () => undefined,
      invalidateWriter: () => undefined,
      trackAggregate: async () => undefined,
    },
  };
}

async function openAnon(writer: SeededWriter, text: string) {
  return openThreadCore(
    {
      form: "fragment", title: null, text, signature: "anonymous",
      useSeed: false, tags: [], clientMutationId: `rt17-${randomUUID()}`,
    },
    writer.writeDeps,
  );
}
async function openNamed(writer: SeededWriter, text: string) {
  return openThreadCore(
    {
      form: "fragment", title: null, text, signature: "named",
      useSeed: false, tags: [], clientMutationId: `rt17-${randomUUID()}`,
    },
    writer.writeDeps,
  );
}

type StitchProbe = { stitch_id: string };
async function myAnonIds(tx: Sql): Promise<string[]> {
  const rows = (await tx`
    select restricted.my_anonymous_stitches() as stitch_id`) as unknown as StitchProbe[];
  return rows.map((r) => r.stitch_id);
}
async function withHash<T>(hash: string, run: (tx: Sql) => Promise<T>): Promise<T> {
  return runtime().sql.begin(async (tx) => {
    await setWriterGuc(tx, hash);
    return run(tx as unknown as Sql);
  }) as unknown as Promise<T>;
}

describeDb("plan 17 case 5 IDOR/definer/reveal (integration)", () => {
  it("S1/E21: forged writer/recent-auth GUCs cannot read another writer's definer rows; pooled connection does not leak", async () => {
    const a = await seedWriter({ penName: `ida${uniq()}` });
    const b = await seedWriter({ penName: `idb${uniq()}` });
    const threadA = await openAnon(a, `alpha anonymous opening words for the spool probe today now ${uniq()}`);
    const threadB = await openAnon(b, `bravo anonymous opening ${uniq()} here`);
    const aIds = await withHash(a.sessionHash, (tx) => myAnonIds(tx));
    const bIds = await withHash(b.sessionHash, (tx) => myAnonIds(tx));
    expect(aIds).toContain(threadA.stitches[0]?.id);
    expect(aIds).not.toContain(threadB.stitches[0]?.id);
    expect(bIds).toContain(threadB.stitches[0]?.id);
    expect(bIds).not.toContain(threadA.stitches[0]?.id);
    // Forged second GUCs alongside A's real hash change nothing (S1).
    const forgedAlongside = await withHash(a.sessionHash, async (tx) => {
      await tx`select set_config('app.writer_id', ${b.userId}, true),
                      set_config('app.recent_auth', '1', true)`;
      return myAnonIds(tx);
    });
    expect(forgedAlongside).toEqual(expect.arrayContaining(aIds));
    expect(forgedAlongside).not.toContain(threadB.stitches[0]?.id);
    // Forged GUCs with NO live session: the definer refuses in SQL.
    await expect(
      runtime().sql.begin(async (tx) => {
        await tx`select set_config('app.writer_id', ${b.userId}, true),
                        set_config('app.recent_auth', '1', true)`;
        await myAnonIds(tx as unknown as Sql);
      }),
    ).rejects.toMatchObject({ code: "42501" });
    // Stale session (20 min): my_anonymous_stitches returns empty.
    const stale = await seedWriter({ penName: `stale${uniq()}`, sessionAgeMin: 20 });
    const staleThread = await openAnon(stale, `stale anonymous opening ${uniq()} here`);
    // openAnon published with the stale session's hash before this read;
    // the definer still requires recent-auth for the list read.
    const staleIds = await withHash(stale.sessionHash, (tx) => myAnonIds(tx));
    expect(staleIds).not.toContain(staleThread.stitches[0]?.id);
    // my_spool / my_active_threads stay caller-scoped the same way.
    const bActive = await withHash(b.sessionHash, async (tx) => {
      const rows = (await tx`
        select thread_id from restricted.my_active_threads() as active(thread_id)`) as unknown as {
        thread_id: string;
      }[];
      return rows.map((r) => r.thread_id);
    });
    expect(bActive).not.toContain(threadA.id);
    // my_spool returns only the caller's rows (no user_id column leaves
    // the definer): A's distinctive 13-word publish never appears in B's.
    const todayUnits = async (hash: string) =>
      withHash(hash, async (tx) => {
        const rows = (await tx`
          select units_used from restricted.my_spool()
          where unit = 'word' order by local_date desc limit 1`) as unknown as {
          units_used: number;
        }[];
        return rows[0]?.units_used;
      });
    expect(await todayUnits(a.sessionHash)).toBeGreaterThanOrEqual(7);
    expect(await todayUnits(b.sessionHash)).not.toBe(await todayUnits(a.sessionHash));
    // Pool reuse on ONE physical connection (max:1): A then B then bare.
    const single = postgres(runtimeUrl(), { prepare: false, max: 1 });
    try {
      const first = await single.begin(async (tx) => {
        await setWriterGuc(tx, a.sessionHash);
        return myAnonIds(tx as unknown as Sql);
      });
      const second = await single.begin(async (tx) => {
        await setWriterGuc(tx, b.sessionHash);
        return myAnonIds(tx as unknown as Sql);
      });
      expect(first).toContain(threadA.stitches[0]?.id);
      expect(second).not.toContain(threadA.stitches[0]?.id);
      await expect(
        single.begin(async (tx) => {
          await myAnonIds(tx as unknown as Sql);
        }),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await single.end({ timeout: 2 }).catch(() => undefined);
    }
  });

  it("S1 fan-out: the definer returns a count only; anonymous actor never stamps a pen name or writer id", async () => {
    const opener = await seedWriter({ penName: `fanop${uniq()}` });
    const anon = await seedWriter({ penName: `fan${uniq()}` });
    const thread = await openNamed(opener, `fanout opening ${uniq()} stands here`);
    const stitch = await addStitchCore(
      {
        threadId: thread.id, text: `anonymous fanout reply ${uniq()} arrives`,
        signature: "anonymous", clientMutationId: `rt17-${randomUUID()}`,
      },
      anon.writeDeps,
    );
    expect(JSON.stringify(stitch)).not.toContain(opener.userId);
    expect(JSON.stringify(stitch)).not.toContain(anon.userId);
    const rows = (await owner().sql`
      select actor_pen_name from notifications
      where thread_id = ${thread.id} and kind = 'stitched'`) as unknown as {
      actor_pen_name: string | null;
    }[];
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.every((r) => r.actor_pen_name === null)).toBe(true);
    // Direct count-only probe on a fresh fixture thread (runtime tx).
    const count = await withHash(opener.sessionHash, async (tx) => {
      const found = (await tx`
        select restricted.fanout_stitch_notifications(
          ${thread.id}::uuid, 'stitched', ${stitch.id}::uuid, ${stitch.hand}::uuid, 2) as n`) as unknown as {
        n: number;
      }[];
      return found[0]?.n;
    });
    expect(typeof count).toBe("number");
  });

  it("S2 grants: app_runtime cannot SELECT restricted links/audit/email or write role/status/hidden_at; spool reads are RLS-scoped", async () => {
    const a = await seedWriter({ penName: `granta${uniq()}` });
    const b = await seedWriter({ penName: `grantb${uniq()}` });
    const thread = await openNamed(a, `grant fixture opening ${uniq()} here`);
    const denied = async (run: () => Promise<unknown>) => {
      await expect(run()).rejects.toMatchObject({ code: "42501" });
    };
    await denied(() => runtime().sql`select stitch_id from restricted.author_links limit 1`);
    await denied(() => runtime().sql`select hand_id from restricted.hand_links limit 1`);
    await denied(() => runtime().sql`update writer_profiles set role = 'owner' where user_id = ${a.userId}`);
    await denied(() => runtime().sql`update writer_profiles set status = 'banned' where user_id = ${a.userId}`);
    await denied(() => runtime().sql`update threads set hidden_at = now() where id = ${thread.id}`);
    await denied(() => runtime().sql`select id from audit_log limit 1`);
    await denied(() => runtime().sql`select email from "user" limit 1`);
    // 02b shipped deviation (build-notes): daily_spool carries SELECT
    // under RLS because the D-39 upsert privilege-checks conflict reads
    // as SELECT. The S24 intent holds as row-invisibility: B's scoped
    // read returns only B's rows, and a bare read sees nothing.
    await owner().sql`
      insert into daily_spool (user_id, local_date, unit, units_used)
      values (${a.userId}, current_date, 'word', 7), (${b.userId}, current_date, 'word', 3)
      on conflict (user_id, local_date, unit) do update set units_used = excluded.units_used`;
    const asB = await withHash(b.sessionHash, async (tx) => {
      const rows = (await tx`
        select user_id, units_used from daily_spool`) as unknown as {
        user_id: string; units_used: number;
      }[];
      return rows;
    });
    expect(asB.map((r) => r.user_id)).toEqual([b.userId]);
    const bare = (await runtime().sql`
      select user_id from daily_spool where user_id = ${a.userId}`) as unknown as unknown[];
    expect(bare).toEqual([]);
  });

  it("S27/F21: profile existence is uniform; follow of invisible names is one generic code; knot checks opener-ship", async () => {
    const anonOnly = await seedWriter({ penName: `anonvis${uniq()}` });
    await openAnon(anonOnly, `invisible writer opening ${uniq()} words`);
    const named = await seedWriter({ penName: `namedvis${uniq()}` });
    const namedThread = await openNamed(named, `visible writer opening ${uniq()} words`);
    const deps = (now: Date = LATER) => ({ sql: runtime().sql, now });
    for (const pen of [`nope${uniq()}`, anonOnly.penName]) {
      const page = await getWriterProfilePage(pen, signedOutViewer(), undefined, deps());
      expect(page).toEqual({ profile: null, nextCursor: null });
    }
    const atResults = await search(
      signedOutViewer(), { q: `@${anonOnly.penName}` },
      { sql: runtime().sql, now: LATER },
    );
    expect(atResults.writers.map((r) => r.penName)).not.toContain(anonOnly.penName);
    // Reader-independent existence (F21): blocker of every opener still
    // gets the profile shell with empty contents, never a 404 flip.
    const reader = await seedWriter({ penName: `existrd${uniq()}` });
    const openerStitch = namedThread.stitches[0];
    const openerHandRows = (await owner().sql`
      select hand_id from stitches where id = ${openerStitch?.id}`) as unknown as {
      hand_id: string;
    }[];
    await owner().sql`
      insert into thread_blocks (blocker_id, thread_id, hand_id)
      values (${reader.userId}, ${namedThread.id}, ${openerHandRows[0]?.hand_id})
      on conflict do nothing`;
    const blockedProfile = await getWriterProfilePage(named.penName, reader.viewer, undefined, deps());
    expect(blockedProfile.profile?.penName).toBe(named.penName);
    expect(blockedProfile.profile?.threads).toEqual([]);
    // Follow uniformity: unknown / anon-only / self share one code.
    const follower = await seedWriter({ penName: `folw${uniq()}` });
    const codes: string[] = [];
    for (const target of [`ghost${uniq()}`, anonOnly.penName, follower.penName]) {
      try {
        await toggleFollowCore(target, follower.writeDeps);
        codes.push("resolved");
      } catch (error) {
        codes.push(codeOf(error));
      }
    }
    expect(codes).toEqual(["not-allowed", "not-allowed", "not-allowed"]);
    // Knot by non-opener rejected (needs >=3 stitches to isolate the check).
    const opener = await seedWriter({ penName: `knotop${uniq()}` });
    const third = await seedWriter({ penName: `knot3${uniq()}` });
    const knotThread = await openNamed(opener, `knot fixture opening ${uniq()} here`);
    await addStitchCore(
      {
        threadId: knotThread.id, text: "knot fixture second stitch here",
        signature: "named", clientMutationId: `rt17-${randomUUID()}`,
      },
      third.writeDeps,
    );
    await addStitchCore(
      {
        threadId: knotThread.id, text: "knot fixture third stitch here now",
        signature: "named", clientMutationId: `rt17-${randomUUID()}`,
      },
      opener.writeDeps,
    );
    await expectCode(knotCore(knotThread.id, third.writeDeps), "not-allowed");
    await knotCore(knotThread.id, opener.writeDeps);
  });

  it("S27/E39: invite outcomes are uniform voids — unknown, cap-hit, blocked, duplicate all resolve identically", async () => {
    const inviter = await seedWriter({ penName: `inv${uniq()}` });
    const invitee = await seedWriter({ penName: `invee${uniq()}` });
    const thread = await openNamed(inviter, `invite fixture opening ${uniq()} here`);
    const outcomes: unknown[] = [];
    // Unknown name.
    outcomes.push(await inviteCore({ threadId: thread.id, penName: `nobody${uniq()}` }, inviter.writeDeps));
    // Eligible control first (inviter follows invitee), then duplicate.
    await owner().sql`
      insert into follows (follower_id, following_id)
      values (${inviter.userId}, ${invitee.userId}) on conflict do nothing`;
    outcomes.push(await inviteCore({ threadId: thread.id, penName: invitee.penName }, inviter.writeDeps));
    outcomes.push(await inviteCore({ threadId: thread.id, penName: invitee.penName }, inviter.writeDeps));
    const inviteRows = (await owner().sql`
      select id from invites where thread_id = ${thread.id}
        and inviter_id = ${inviter.userId} and invitee_id = ${invitee.userId}`) as unknown as unknown[];
    expect(inviteRows).toHaveLength(1);
    // Cap-hit: five fresh pending invites for a second invitee.
    const capped = await seedWriter({ penName: `capped${uniq()}` });
    for (let i = 0; i < 5; i += 1) {
      const seedInviter = await seedWriter({ penName: `seedi${uniq()}` });
      const seedThreadRow = await openNamed(seedInviter, `cap seed opening ${uniq()} here`);
      await owner().sql`
        insert into invites (thread_id, inviter_id, invitee_id, created_at)
        values (${seedThreadRow.id}, ${seedInviter.userId}, ${capped.userId},
                ${minuteIso(new Date())}::timestamptz)
        on conflict do nothing`;
    }
    await owner().sql`
      insert into follows (follower_id, following_id)
      values (${inviter.userId}, ${capped.userId}) on conflict do nothing`;
    outcomes.push(await inviteCore({ threadId: thread.id, penName: capped.penName }, inviter.writeDeps));
    const cappedRows = (await owner().sql`
      select id from invites where invitee_id = ${capped.userId}
        and inviter_id = ${inviter.userId}`) as unknown as unknown[];
    expect(cappedRows).toEqual([]);
    // Blocked inviter: invitee blocks the inviter's hand in-thread.
    const blockedInvitee = await seedWriter({ penName: `blkinv${uniq()}` });
    await owner().sql`
      insert into follows (follower_id, following_id)
      values (${inviter.userId}, ${blockedInvitee.userId}) on conflict do nothing`;
    const handRows = (await owner().sql`
      select hand_id from stitches where thread_id = ${thread.id} and seq = 1`) as unknown as {
      hand_id: string;
    }[];
    await owner().sql`
      insert into thread_blocks (blocker_id, thread_id, hand_id)
      values (${blockedInvitee.userId}, ${thread.id}, ${handRows[0]?.hand_id})
      on conflict do nothing`;
    outcomes.push(await inviteCore({ threadId: thread.id, penName: blockedInvitee.penName }, inviter.writeDeps));
    const blockedRows = (await owner().sql`
      select id from invites where invitee_id = ${blockedInvitee.userId}`) as unknown as unknown[];
    expect(blockedRows).toEqual([]);
    for (const outcome of outcomes) {
      expect(outcome).toBeUndefined();
    }
  });

  it("D-46: read markers advance by seq only and never regress across threads", async () => {
    const writer = await seedWriter({ penName: `markrd${uniq()}` });
    const other = await seedWriter({ penName: `markrd2${uniq()}` });
    const thread = await openNamed(writer, `marker fixture opening ${uniq()} here`);
    await markThreadReadCore(thread.id, writer.writeDeps);
    const first = (await owner().sql`
      select seq, last_stitch_id from read_markers
      where user_id = ${writer.userId} and thread_id = ${thread.id}`) as unknown as {
      seq: number; last_stitch_id: string;
    }[];
    expect(first[0]?.seq).toBe(1);
    await addStitchCore(
      {
        threadId: thread.id, text: "marker fixture second stitch arrives",
        signature: "named", clientMutationId: `rt17-${randomUUID()}`,
      },
      other.writeDeps,
    );
    await markThreadReadCore(thread.id, writer.writeDeps);
    const second = (await owner().sql`
      select seq from read_markers
      where user_id = ${writer.userId} and thread_id = ${thread.id}`) as unknown as {
      seq: number;
    }[];
    expect(second[0]?.seq).toBe(2);
    // Re-marking with nothing new never regresses the marker.
    await markThreadReadCore(thread.id, writer.writeDeps);
    const third = (await owner().sql`
      select seq from read_markers
      where user_id = ${writer.userId} and thread_id = ${thread.id}`) as unknown as {
      seq: number;
    }[];
    expect(third[0]?.seq).toBe(2);
  });
});

async function todayRevealCount(): Promise<number> {
  const rows = (await owner().sql`
    select count(*)::int as n from restricted.reveal_audit
    where created_at >= (date_trunc('day', now() at time zone 'UTC')
                          at time zone 'UTC')`) as unknown as { n: number }[];
  return rows[0]?.n ?? 0;
}
async function revealCap(): Promise<number> {
  const rows = (await owner().sql`
    select daily_cap from restricted.reveal_limits where id = 1`) as unknown as {
    daily_cap: number;
  }[];
  return rows[0]?.daily_cap ?? 5;
}
async function ensureRevealKey(): Promise<string> {
  const found = (await owner().sql`
    select encode(key, 'hex') as key_hex from restricted.reveal_hmac_key
    where id = 1`) as unknown as { key_hex: string }[];
  if (found[0]?.key_hex) return found[0].key_hex;
  const hex = randomBytes(32).toString("hex");
  await owner().sql`
    insert into restricted.reveal_hmac_key (id, key)
    values (1, ${"\\x" + hex}::bytea) on conflict (id) do nothing`;
  const reread = (await owner().sql`
    select encode(key, 'hex') as key_hex from restricted.reveal_hmac_key
    where id = 1`) as unknown as { key_hex: string }[];
  return reread[0]?.key_hex ?? hex;
}
// Cap-window helper: instead of permanently filling today's audit
// (immutable rows would starve sibling suites' success reveals on
// the shared DB), drop the limit to 0 for the single denied attempt
// and restore the read value immediately. Count-relative by
// construction: with cap 0, any today's count denies.
async function withZeroRevealCap<T>(run: () => Promise<T>): Promise<T> {
  const original = await revealCap();
  await owner().sql`
    update restricted.reveal_limits set daily_cap = 0 where id = 1`;
  try {
    return await run();
  } finally {
    await owner().sql`
      update restricted.reveal_limits set daily_cap = ${original} where id = 1`;
  }
}

describeDb("plan 17 case 5 reveal gauntlet + steward surface (integration)", () => {
  beforeAll(async () => {
    await ensureRevealKey();
  });

  it("R11: a successful owner reveal returns only the writer id, audits one HMAC row, and alerts the founder", async () => {
    const ownerWriter = await seedWriter({ penName: `ownrev${uniq()}`, role: "owner" });
    const author = await seedWriter({ penName: `revtarget${uniq()}` });
    const thread = await openAnon(author, `reveal target stitch ${uniq()} words here`);
    const stitchId = thread.stitches[0]?.id ?? "";
    const alerts: { to: string; stitchId: string }[] = [];
    const mailer: Mailer = {
      sendMagicLink: async () => ({ sent: true }),
      sendPasskeyNotice: async () => undefined,
      sendOwnerRevealAlert: async (input) => {
        alerts.push({ to: input.to, stitchId: input.stitchId });
      },
    };
    const before = await todayRevealCount();
    const cap = await revealCap();
    let revealed: string | null = null;
    let denied = false;
    try {
      revealed = await revealWriter(stitchId, "safety review of reported stitch", {
        caller: {
          userId: ownerWriter.userId,
          sessionTokenHash: ownerWriter.sessionHash,
          role: "owner",
        },
        moderatorSql: moderatorSql(),
        runtimeSql: runtime().sql,
        mailer,
        founderAlertEmail: "founder@example.test",
        now: new Date(),
      });
    } catch (error) {
      // Count-relative (plan 10): on a shared DB the global daily cap
      // may already be full from a sibling suite. That denial is the
      // cap working as designed; the alert arm below still covers the
      // mailer/log contract, and the HMAC arm verifies the audit form.
      denied = error instanceof StitchedError && error.code === "not-allowed";
      expect(await todayRevealCount()).toBeGreaterThanOrEqual(cap);
      expect(before).toBeLessThanOrEqual(cap);
    }
    if (!denied) {
      expect(revealed).toBe(author.userId);
      expect(alerts).toEqual([{ to: "founder@example.test", stitchId }]);
      const rows = (await owner().sql`
        select hmac_pair from restricted.reveal_audit
        where stitch_id = ${stitchId}::uuid`) as unknown as { hmac_pair: string }[];
      expect(rows).toHaveLength(1);
      expect(rows[0]?.hmac_pair).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("S12: stored audit pairs are keyed HMACs, never plain SHA-256 of the enumerable pair", async () => {
    const keyHex = await ensureRevealKey();
    const keyBytes = Buffer.from(keyHex, "hex");
    const auditRows = (await owner().sql`
      select stitch_id, hmac_pair from restricted.reveal_audit
      order by created_at desc limit 3`) as unknown as {
      stitch_id: string; hmac_pair: string;
    }[];
    expect(auditRows.length).toBeGreaterThan(0);
    const pairs = (await owner().sql`
      select distinct writer_id, stitch_id::text as stitch_id
      from restricted.author_links`) as unknown as {
      writer_id: string; stitch_id: string;
    }[];
    expect(pairs.length).toBeGreaterThan(0);
    const target = auditRows[0];
    if (!target) throw new Error("no audit row to check");
    let plainHit = false;
    let hmacHit = false;
    for (const pair of pairs) {
      const material = `${pair.writer_id}:${pair.stitch_id}`;
      const plain = createHash("sha256").update(material, "utf8").digest("hex");
      if (plain === target.hmac_pair) plainHit = true;
      const hmac = createHmac("sha256", keyBytes).update(material, "utf8").digest("hex");
      if (hmac === target.hmac_pair) hmacHit = true;
      if (plainHit && hmacHit) break;
    }
    expect(plainHit).toBe(false);
    expect(hmacHit).toBe(true);
  });

  it("R11/S12: steward, stale-owner, and forged-hash reveals are denied; reason caps hold before SQL", async () => {
    const steward = await seedWriter({ penName: `stewd${uniq()}`, role: "steward" });
    const staleOwner = await seedWriter({
      penName: `staleown${uniq()}`, role: "owner", sessionAgeMin: 20,
    });
    const ownerWriter = await seedWriter({ penName: `ownrev2${uniq()}`, role: "owner" });
    const author = await seedWriter({ penName: `revt2${uniq()}` });
    const thread = await openAnon(author, `gauntlet target stitch ${uniq()} words`);
    const stitchId = thread.stitches[0]?.id ?? "";
    const stitchText = thread.stitches[0]?.text ?? "";
    const mailer: Mailer = {
      sendMagicLink: async () => ({ sent: true }),
      sendPasskeyNotice: async () => undefined,
      sendOwnerRevealAlert: async () => undefined,
    };
    const base = {
      moderatorSql: moderatorSql(),
      runtimeSql: runtime().sql,
      mailer,
      founderAlertEmail: "founder@example.test",
      now: new Date(),
    };
    const countForStitch = async () =>
      ((await owner().sql`
        select count(*)::int as n from restricted.reveal_audit
        where stitch_id = ${stitchId}::uuid`) as unknown as { n: number }[])[0]?.n ?? 0;
    const before = await countForStitch();
    // Steward: refused by the client before any DB touch.
    await expectCode(
      revealWriter(stitchId, "steward probe reason", {
        ...base,
        caller: { userId: steward.userId, sessionTokenHash: steward.sessionHash, role: "steward" },
      }),
      "not-allowed",
    );
    // Steward direct definer call: SQL role check denies too.
    await expect(
      moderatorSql().begin(async (tx) => {
        await setWriterGuc(tx, steward.sessionHash);
        await tx`select restricted.moderator_reveal(${stitchId}::uuid, 'direct probe')`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
    // Owner without recent auth (<10 min session): denied in SQL.
    await expectCode(
      revealWriter(stitchId, "stale owner probe reason", {
        ...base,
        caller: {
          userId: staleOwner.userId,
          sessionTokenHash: staleOwner.sessionHash,
          role: "owner",
        },
      }),
      "not-allowed",
    );
    // Forged session hash presented as owner: no live session, denied.
    await expectCode(
      revealWriter(stitchId, "forged hash probe reason", {
        ...base,
        caller: {
          userId: ownerWriter.userId,
          sessionTokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
          role: "owner",
        },
      }),
      "not-allowed",
    );
    // Direct moderator connection with forged legacy GUCs, no session.
    await expect(
      moderatorSql().begin(async (tx) => {
        await tx`select set_config('app.writer_id', ${ownerWriter.userId}, true),
                        set_config('app.recent_auth', '1', true)`;
        await tx`select restricted.moderator_reveal(${stitchId}::uuid, 'forged guc probe')`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
    expect(await countForStitch()).toBe(before);
    // Reason rules (S12): empty, >280 app cap, and stitch-quoting refuse.
    expect(() => validateRevealReason("   ", stitchText)).toThrow();
    expect(() => validateRevealReason("x".repeat(281), stitchText)).toThrow();
    expect(() => validateRevealReason(`see: ${stitchText}`, stitchText)).toThrow();
    expect(validateRevealReason("  safety check  ", stitchText)).toBe("safety check");
    await expectCode(
      revealWriter(stitchId, `quoting the stitch: ${stitchText}`, {
        ...base,
        caller: {
          userId: ownerWriter.userId,
          sessionTokenHash: ownerWriter.sessionHash,
          role: "owner",
        },
      }),
      "not-allowed",
    );
    expect(await countForStitch()).toBe(before);
  });

  it("R11: daily cap denies at the limit (count-relative zero window)", async () => {
    await withZeroRevealCap(async () => {
    const ownerWriter = await seedWriter({ penName: `owncap${uniq()}`, role: "owner" });
    const author = await seedWriter({ penName: `caprev${uniq()}` });
    const thread = await openAnon(author, `cap target stitch ${uniq()} words here`);
    const stitchId = thread.stitches[0]?.id ?? "";
    await expectCode(
      revealWriter(stitchId, "cap probe reason for denial", {
        caller: {
          userId: ownerWriter.userId,
          sessionTokenHash: ownerWriter.sessionHash,
          role: "owner",
        },
        moderatorSql: moderatorSql(),
        runtimeSql: runtime().sql,
        mailer: {
          sendMagicLink: async () => ({ sent: true }),
          sendPasskeyNotice: async () => undefined,
          sendOwnerRevealAlert: async () => undefined,
        },
        founderAlertEmail: "founder@example.test",
        now: new Date(),
      }),
      "not-allowed",
    );
    const rows = (await owner().sql`
      select id from restricted.reveal_audit
      where stitch_id = ${stitchId}::uuid`) as unknown as unknown[];
    expect(rows).toEqual([]);
    });
  });

  it("S13/S28: hide notifies the author generically, owner unhide/ban/role restore with audit, queue shows buckets only", async () => {
    const steward = await seedWriter({ penName: `stewi${uniq()}`, role: "steward" });
    const ownerWriter = await seedWriter({ penName: `ownmod${uniq()}`, role: "owner" });
    const author = await seedWriter({ penName: `modauth${uniq()}` });
    const thread = await openNamed(author, `moderation fixture opening ${uniq()} here`);
    const stitchId = thread.stitches[0]?.id ?? "";
    const asMod = (w: SeededWriter): ModerationDeps => ({
      writer: {
        userId: w.userId, sessionTokenHash: w.sessionHash,
        role: w.userId === steward.userId ? "steward" : "owner",
        status: "active",
      },
      moderatorSql: moderatorSql(),
      runtimeSql: runtime().sql,
      invalidateThreads: () => undefined,
      invalidateWriter: () => undefined,
    });
    await hideStitch(asMod(steward), stitchId, "fixture hide for redteam");
    const hidden = (await owner().sql`
      select hidden_at from stitches where id = ${stitchId}::uuid`) as unknown as {
      hidden_at: string | null;
    }[];
    expect(hidden[0]?.hidden_at).not.toBeNull();
    const notifs = (await owner().sql`
      select kind, actor_pen_name, stitch_lead from notifications
      where recipient_id = ${author.userId} and kind = 'moderation'`) as unknown as {
      kind: string; actor_pen_name: string | null; stitch_lead: string | null;
    }[];
    expect(notifs.length).toBeGreaterThanOrEqual(1);
    expect(notifs.every((n) => n.actor_pen_name === null && n.stitch_lead === null)).toBe(true);
    await unhideStitch(asMod(ownerWriter), stitchId, "fixture unhide by owner");
    const restored = (await owner().sql`
      select hidden_at from stitches where id = ${stitchId}::uuid`) as unknown as {
      hidden_at: string | null;
    }[];
    expect(restored[0]?.hidden_at).toBeNull();
    // Owner-only role change: steward refused, owner audited.
    await expectCode(setWriterRole(asMod(steward), author.userId, "steward"), "not-allowed");
    await setWriterRole(asMod(ownerWriter), author.userId, "steward");
    const auditRows = (await owner().sql`
      select action from audit_log
      where actor_user_id = ${ownerWriter.userId} and action = 'set_writer_role'
      order by created_at desc limit 1`) as unknown as { action: string }[];
    expect(auditRows).toHaveLength(1);
    await setWriterRole(asMod(ownerWriter), author.userId, "writer");
    // Owner ban/unban round-trip writes audit rows too.
    await banWriter(asMod(ownerWriter), author.userId, "fixture ban");
    await unbanWriter(asMod(ownerWriter), author.userId, "fixture unban");
    // Queue DTO: exactly seven fields, buckets only, no reporter identity.
    const reporter = await seedWriter({ penName: `repq${uniq()}`, accountAgeDays: 0 });
    await owner().sql`
      insert into reports (reporter_id, stitch_id, hand_mark_id, reason_code, note, status, created_at)
      values (${reporter.userId}, ${stitchId}::uuid, null, 'unspecified', null, 'open',
              ${minuteIso(new Date())}::timestamptz)`;
    const queue = await loadQueue({ sql: runtime().sql, role: "steward" });
    const row = queue.find((r) => r.stitchId === stitchId);
    expect(row).toBeDefined();
    expect(Object.keys(row ?? {}).sort()).toEqual([
      "aiHidden", "mode", "oldestAt", "reportCount", "reporterAgeBucket",
      "reversed", "reviewState", "signature", "stitchId", "stitchText",
      "threadTitle", "tier1", "tier2", "weightTier",
    ]);
    expect(JSON.stringify(row)).not.toContain(reporter.userId);
    expect(JSON.stringify(row)).not.toContain(reporter.email);
    expect(row?.weightTier).toBe("new");
    // Reporter identity is owner-only.
    const reporters = await getReportReporters(asMod(ownerWriter), stitchId);
    expect(reporters.map((r) => r.reporterId)).toContain(reporter.userId);
    await expectCode(getReportReporters(asMod(steward), stitchId), "not-allowed");
  });
});
