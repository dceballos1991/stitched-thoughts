import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import postgres, { type Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { countForText, penNameSkeleton } from "@/domain/rules";
import { StitchedError } from "@/data/errors";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import type { Mailer } from "@/lib/auth/mailer-contract";
import { truncateToMinute } from "@/lib/time";
import {
  banWriter,
  dismissReports,
  getReportReporters,
  hideHandMark,
  hideStitch,
  hideThread,
  setWriterRole,
  unbanWriter,
  unhideStitch,
  unhideThread,
  type ModerationDeps,
  type ModerationWriter,
} from "./actions";
import { loadQueue } from "./queue";
import { revealWriter } from "./reveal-client";

// Plan 10 integration suite (local Postgres via the plan 01 harness,
// port assigned by TEST_DB_PORT): queue DTO privacy, steward hides
// (stitch/thread/mark) with notification + moderation_actions +
// audit + invalidation, owner unhide/ban/unban/role, owner-only
// reporter identities, and the reveal gauntlet (steward refusal,
// stale-auth denial, daily cap, forged GUC, HMAC audit, exactly one
// founder alert). Seeds are written as the owner; hides run as
// app_moderator via SET LOCAL ROLE inside the transaction (the
// production moderator login shape) and queue reads as app_runtime.
// Shared-DB rules (waves 2a/2b notes): unique ids everywhere, no
// "user" row deletes, seeded threads sit past the golden bucket
// start in last_stitch_at so the golden feed never sees them
// (plan 19: per-strand fullness replaced the stitch_count = 8
// fake-full exclusion).
const describeDb = process.env.DATABASE_URL?.trim() ? describe : describe.skip;

function runtimeUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is required");
  return url;
}
function ownerUrl(): string {
  return (
    process.env.DATABASE_MIGRATION_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    ""
  );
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
/** Production-shaped moderator client: a real transaction rolled
 * into the app_moderator role, on an owner connection (tests cannot
 * hold the LOGIN credential; 02b created the role NOLOGIN). */
function moderatorSql(): Sql {
  if (moderator === null) {
    const client = postgres(ownerUrl(), { prepare: false, max: 1 });
    const originalBegin = client.begin.bind(client) as unknown as (
      cb: (tx: never) => Promise<unknown>,
    ) => Promise<unknown>;
    (client as unknown as { begin: unknown }).begin = (
      cb: (tx: never) => Promise<unknown>,
    ) =>
      originalBegin(async (tx: never) => {
        await (tx as unknown as Sql)`set local role app_moderator`;
        return cb(tx);
      });
    moderator = client;
  }
  return moderator;
}

const seededThreadIds: string[] = [];
const seededMarkIds: string[] = [];
let revealKeyHex = "";

beforeAll(async () => {
  const sql = owner().sql;
  const rows = (await sql`
    select encode(key, 'hex') as key_hex from restricted.reveal_hmac_key
    where id = 1
  `) as unknown as { key_hex: string }[];
  if (rows[0]) {
    revealKeyHex = rows[0].key_hex;
  } else {
    revealKeyHex = randomBytes(32).toString("hex");
    await sql`
      insert into restricted.reveal_hmac_key (id, key)
      values (1, ${"\\x" + revealKeyHex}::bytea)
      on conflict (id) do nothing`;
    const reread = (await sql`
      select encode(key, 'hex') as key_hex from restricted.reveal_hmac_key
      where id = 1
    `) as unknown as { key_hex: string }[];
    if (reread[0]) revealKeyHex = reread[0].key_hex;
  }
});

afterAll(async () => {
  // Scoped cleanup (owner). "user"/writer_profiles/session rows stay:
  // other suites' global jobs read them within the same run, and
  // audit_log is append-only by trigger.
  try {
    const sql = owner().sql;
    if (seededThreadIds.length > 0) {
      await sql`
        delete from reports where stitch_id in (
          select id from stitches where thread_id = any(${seededThreadIds}))`;
      await sql`
        delete from notifications where thread_id = any(${seededThreadIds})`;
      await sql`
        delete from moderation_actions
        where thread_id = any(${seededThreadIds})
           or stitch_id in (select id from stitches
                            where thread_id = any(${seededThreadIds}))
           or hand_mark_id = any(${seededMarkIds})`;
      await sql`delete from stitches where thread_id = any(${seededThreadIds})`;
      await sql`delete from threads where id = any(${seededThreadIds})`;
    }
    if (seededMarkIds.length > 0) {
      await sql`delete from hand_marks where id = any(${seededMarkIds})`;
    }
    await sql`
      update restricted.reveal_limits set daily_cap = 5 where id = 1`;
  } catch {
    // Best-effort: the throwaway cluster dies with the run anyway.
  }
  await runtimeClient?.sql.end({ timeout: 2 }).catch(() => undefined);
  await ownerClient?.sql.end({ timeout: 2 }).catch(() => undefined);
  await moderator?.end({ timeout: 2 }).catch(() => undefined);
});

function uniq(): string {
  return randomUUID().replace(/-/g, "").slice(0, 10);
}

function minuteIso(d: Date): string {
  return truncateToMinute(d).toISOString();
}

type SeededWriter = {
  userId: string;
  penName: string;
  email: string;
  sessionHash: string;
  role: string;
  status: string;
};

async function seedWriter(opts: {
  role?: string;
  status?: string;
  accountAgeDays?: number;
  sessionAgeMin?: number;
  penSuffix?: string;
}): Promise<SeededWriter> {
  const sql = owner().sql;
  const userId = `u-${randomUUID()}`;
  const penName = `Mod${opts.penSuffix ?? uniq()}`;
  const email = `w-${randomUUID()}@example.test`;
  const sessionHash = createHash("sha256").update(randomUUID()).digest("hex");
  const now = Date.now();
  const createdAt = minuteIso(
    new Date(now - (opts.accountAgeDays ?? 100) * 24 * 60 * 60 * 1000),
  );
  const sessionCreated = minuteIso(
    new Date(now - (opts.sessionAgeMin ?? 1) * 60 * 1000),
  );
  await sql`
    insert into "user" (id, name, email, created_at, updated_at)
    values (${userId}, ${"Writer"}, ${email},
      ${createdAt}::timestamptz, ${createdAt}::timestamptz)`;
  await sql`
    insert into "session" (id, user_id, token, expires_at, created_at)
    values (${`s-${randomUUID()}`}, ${userId}, ${sessionHash},
      ${minuteIso(new Date(now + 30 * 24 * 60 * 60 * 1000))}::timestamptz,
      ${sessionCreated}::timestamptz)`;
  await sql`
    insert into writer_profiles
      (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
       timezone, status, role, terms_version, age_attested_at)
    values (${userId}, ${penName}, ${penNameSkeleton(penName)},
      ${["en"]}, null, 'UTC', ${opts.status ?? "active"},
      ${opts.role ?? "writer"}, 'v1', ${createdAt}::timestamptz)`;
  return {
    userId,
    penName,
    email,
    sessionHash,
    role: opts.role ?? "writer",
    status: opts.status ?? "active",
  };
}

function asWriter(seeded: SeededWriter): ModerationWriter {
  return {
    userId: seeded.userId,
    sessionTokenHash: seeded.sessionHash,
    role: seeded.role,
    status: seeded.status,
  };
}

type Spies = {
  threads: string[][];
  writers: string[][];
  captured: { err: unknown; route?: string; code?: string }[];
};

function depsFor(
  seeded: SeededWriter,
  spies?: Spies,
  roleOverride?: string,
): ModerationDeps {
  const writer = asWriter(seeded);
  if (roleOverride !== undefined) writer.role = roleOverride;
  const deps: ModerationDeps = {
    writer,
    moderatorSql: moderatorSql(),
    runtimeSql: runtime().sql,
  };
  if (spies) {
    deps.invalidateThreads = (ids) => {
      spies.threads.push([...ids]);
    };
    deps.invalidateWriter = (penName) => {
      spies.writers.push([penName]);
    };
    deps.captureError = (err, ctx) => {
      spies.captured.push({ err, route: ctx.route, code: ctx.code });
    };
  }
  return deps;
}

function newSpies(): Spies {
  return { threads: [], writers: [], captured: [] };
}

type StitchSeed = {
  handKey: string;
  signature: "named" | "anonymous";
  authorId: string;
  penName?: string | null;
  text: string;
  handMarkId?: string | null;
};

async function seedThread(opts: {
  title?: string | null;
  stitches: StitchSeed[];
}): Promise<{ threadId: string; stitchIds: string[] }> {
  const sql = owner().sql;
  const threadId = randomUUID();
  seededThreadIds.push(threadId);
  const hands = new Map<string, string>();
  for (const stitch of opts.stitches) {
    if (!hands.has(stitch.handKey)) hands.set(stitch.handKey, randomUUID());
  }
  const openerHand = hands.get(opts.stitches[0]?.handKey ?? "opener") ?? randomUUID();
  await sql`
    insert into threads (id, form, title, lang, seed_word, opener_hand_id)
    values (${threadId}, ${"fragment"}, ${opts.title ?? null}, ${"en"}, null, ${openerHand})`;
  const stitchIds: string[] = [];
  let wordTotal = 0;
  for (const [index, stitch] of opts.stitches.entries()) {
    const counted = countForText(stitch.text);
    if (counted.unit === "word") wordTotal += counted.units;
    const stitchId = randomUUID();
    stitchIds.push(stitchId);
    await sql`
      insert into stitches
        (id, thread_id, hand_id, parent_stitch_id, seq, signature,
         display_pen_name, hand_mark_id, text, word_count, grapheme_count,
         count_unit, created_at)
      values (${stitchId}, ${threadId}, ${hands.get(stitch.handKey) ?? openerHand},
        ${index === 0 ? null : stitchIds[index - 1]}, ${index + 1}, ${stitch.signature},
        ${stitch.signature === "named" ? (stitch.penName ?? null) : null},
        ${stitch.signature === "named" ? (stitch.handMarkId ?? null) : null},
        ${stitch.text},
        ${counted.unit === "word" ? counted.units : 0},
        ${counted.graphemes}, ${counted.unit},
        ${"2026-01-05T10:00:00.000Z"})`;
    await sql`
      insert into restricted.author_links (stitch_id, writer_id, client_mutation_id)
      values (${stitchId}::uuid, ${stitch.authorId}, ${`seed-${stitchId}`})
      on conflict do nothing`;
  }
  await sql`
    update threads set stitch_count = 8, word_count = ${wordTotal},
      last_stitch_at = ${"2026-06-21T09:00:00.000Z"},
      created_at = ${"2026-01-05T10:00:00.000Z"}
    where id = ${threadId}`;
  return { threadId, stitchIds };
}

async function seedHandMark(userId: string): Promise<string> {
  const sql = owner().sql;
  const id = randomUUID();
  seededMarkIds.push(id);
  await sql`
    insert into hand_marks (id, user_id, version, width, height, strokes, deleted_at)
    values (${id}, ${userId},
      (select coalesce(max(version), 0) + 1 from hand_marks where user_id = ${userId}),
      10, 10,
      ${JSON.stringify([[0, 0, 10, 0, 10, 10, 0, 10]])}::jsonb, null)`;
  return id;
}

async function seedReport(
  reporterId: string,
  stitchId: string,
  minutesAgo: number,
): Promise<void> {
  const createdAt = minuteIso(new Date(Date.now() - minutesAgo * 60 * 1000));
  await owner().sql`
    insert into reports (reporter_id, stitch_id, reason_code, note, status, created_at)
    values (${reporterId}, ${stitchId}, 'unspecified', null, 'open',
      ${createdAt}::timestamptz)`;
}

async function revealAuditCount(): Promise<number> {
  const rows = (await owner().sql`
    select count(*)::int as n from restricted.reveal_audit
  `) as unknown as { n: number }[];
  return rows[0]?.n ?? 0;
}

type RevealAlert = { to: string; stitchId: string; moderatorId: string; at: Date };

function fakeMailer(alerts: RevealAlert[], fail = false): Mailer {
  return {
    async sendMagicLink() {
      return { sent: true };
    },
    async sendPasskeyNotice() {
      return undefined;
    },
    async sendOwnerRevealAlert(input: RevealAlert) {
      if (fail) throw new Error("provider down");
      alerts.push(input);
    },
  };
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
  await promise.catch((err: unknown) => {
    expect(err).toBeInstanceOf(StitchedError);
    expect((err as StitchedError).code).toBe(code);
  });
}

describeDb("moderation queue (plan 10)", () => {
  it("groups by stitch with tiers/buckets and no identity in the steward DTO", async () => {
    const steward = await seedWriter({ role: "steward" });
    const author = await seedWriter({});
    const fresh1 = await seedWriter({ accountAgeDays: 2 });
    const fresh2 = await seedWriter({ accountAgeDays: 3 });
    const fresh3 = await seedWriter({ accountAgeDays: 1 });
    const established = await seedWriter({ accountAgeDays: 100 });
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `queue ${token}`,
      stitches: [
        {
          handKey: "a1",
          signature: "anonymous",
          authorId: author.userId,
          text: `first words ${token}`,
        },
        {
          handKey: "a2",
          signature: "named",
          authorId: author.userId,
          penName: author.penName,
          text: `second words ${token}`,
        },
      ],
    });
    const [stitchA, stitchB] = stitchIds as [string, string];
    await seedReport(fresh1.userId, stitchA, 30);
    await seedReport(fresh2.userId, stitchA, 20);
    await seedReport(fresh3.userId, stitchA, 10);
    await seedReport(established.userId, stitchA, 5);
    await seedReport(fresh1.userId, stitchB, 4);

    const rows = await loadQueue({
      sql: runtime().sql,
      role: "steward",
    });
    const rowA = rows.find((r) => r.stitchId === stitchA);
    const rowB = rows.find((r) => r.stitchId === stitchB);
    expect(rowA?.weightTier).toBe("established");
    expect(rowA?.reporterAgeBucket).toBe("31-365d");
    expect(rowA?.reportCount).toBe(4);
    expect(rowB?.weightTier).toBe("new");
    expect(rowB?.reporterAgeBucket).toBe("0-7d");
    expect(rows.indexOf(rowA as never)).toBeLessThan(rows.indexOf(rowB as never));
    expect(Object.keys(rowA ?? {}).sort()).toEqual(
      [
        "stitchId",
        "stitchText",
        "threadTitle",
        "signature",
        "reportCount",
        "weightTier",
        "reporterAgeBucket",
        "oldestAt",
        "tier1",
        "tier2",
        "reviewState",
        "reversed",
        "aiHidden",
        "mode",
      ].sort(),
    );
    const json = JSON.stringify([rowA, rowB]);
    for (const needle of [
      author.userId,
      author.email,
      fresh1.userId,
      established.userId,
      fresh1.penName,
      established.penName,
    ]) {
      expect(json).not.toContain(needle);
    }
    await expectCode(
      loadQueue({ sql: runtime().sql, role: "writer" }),
      "not-allowed",
    );
    void steward;
  });
});

describeDb("moderation actions (plan 10)", () => {
  it("steward hides a stitch: hidden_at, moderation notification, action+audit rows, reports actioned, invalidation", async () => {
    const steward = await seedWriter({ role: "steward" });
    const author = await seedWriter({});
    const reporter = await seedWriter({ accountAgeDays: 40 });
    const { threadId, stitchIds } = await seedThread({
      title: `hide ${uniq()}`,
      stitches: [
        {
          handKey: "h1",
          signature: "named",
          authorId: author.userId,
          penName: author.penName,
          text: "opening words stay",
        },
        {
          handKey: "h2",
          signature: "named",
          authorId: author.userId,
          penName: author.penName,
          text: "the stitch to hide",
        },
      ],
    });
    const target = stitchIds[1] as string;
    await seedReport(reporter.userId, target, 3);
    const spies = newSpies();

    const result = await hideStitch(
      depsFor(steward, spies),
      target,
      "abuse in this stitch",
    );
    expect(result.threadId).toBe(threadId);

    const sql = owner().sql;
    const stitchRows = (await sql`
      select hidden_at from stitches where id = ${target}
    `) as unknown as { hidden_at: string | null }[];
    expect(stitchRows[0]?.hidden_at).not.toBeNull();
    // Opening untouched: thread still visible.
    const threadRows = (await sql`
      select hidden_at from threads where id = ${threadId}
    `) as unknown as { hidden_at: string | null }[];
    expect(threadRows[0]?.hidden_at).toBeNull();

    const notes = (await sql`
      select recipient_id, kind, actor_pen_name, stitch_lead
      from notifications where stitch_id = ${target} and kind = 'moderation'
    `) as unknown as {
      recipient_id: string;
      kind: string;
      actor_pen_name: string | null;
      stitch_lead: string | null;
    }[];
    expect(notes).toHaveLength(1);
    expect(notes[0]?.recipient_id).toBe(author.userId);
    expect(notes[0]?.actor_pen_name).toBeNull();
    expect(notes[0]?.stitch_lead).toBeNull();

    const actions = (await sql`
      select action, reason_internal, stitch_id, thread_id, hand_mark_id
      from moderation_actions where stitch_id = ${target}
    `) as unknown as {
      action: string;
      reason_internal: string;
      thread_id: string | null;
      hand_mark_id: string | null;
    }[];
    expect(actions).toHaveLength(1);
    expect(actions[0]?.action).toBe("hide_stitch");
    expect(actions[0]?.reason_internal).toBe("abuse in this stitch");
    expect(actions[0]?.thread_id).toBeNull();
    expect(actions[0]?.hand_mark_id).toBeNull();

    const audits = (await sql`
      select action from audit_log
      where actor_user_id = ${steward.userId} and action = 'hide_stitch'
        and entity_id = ${target}
    `) as unknown as { action: string }[];
    expect(audits).toHaveLength(1);

    const reports = (await sql`
      select status, decided_at from reports where stitch_id = ${target}
    `) as unknown as { status: string; decided_at: Date | string | null }[];
    expect(reports[0]?.status).toBe("actioned");
    expect(reports[0]?.decided_at).not.toBeNull();

    expect(spies.threads).toEqual([[threadId]]);
    expect(spies.writers).toEqual([[author.penName]]);
  });

  it("hiding the opening stitch sets both hidden_at columns; owner unhideStitch restores both", async () => {
    const steward = await seedWriter({ role: "steward" });
    const ownerWriter = await seedWriter({ role: "owner" });
    const author = await seedWriter({});
    const { threadId, stitchIds } = await seedThread({
      title: `opening ${uniq()}`,
      stitches: [
        {
          handKey: "o1",
          signature: "anonymous",
          authorId: author.userId,
          text: "opening to hide",
        },
      ],
    });
    const opening = stitchIds[0] as string;
    await hideStitch(depsFor(steward), opening, "opening abuse");
    const sql = owner().sql;
    const both = (await sql`
      select (select hidden_at is not null from stitches where id = ${opening}) as s,
             (select hidden_at is not null from threads where id = ${threadId}) as t
    `) as unknown as { s: boolean; t: boolean }[];
    expect(both[0]).toEqual({ s: true, t: true });

    // Steward cannot unhide (owner-only), checked before any write.
    await expectCode(
      unhideStitch(depsFor(steward), opening, "undo"),
      "not-allowed",
    );

    await unhideStitch(depsFor(ownerWriter), opening, "reviewed clear");
    const cleared = (await sql`
      select (select hidden_at is not null from stitches where id = ${opening}) as s,
             (select hidden_at is not null from threads where id = ${threadId}) as t
    `) as unknown as { s: boolean; t: boolean }[];
    expect(cleared[0]).toEqual({ s: false, t: false });
    const actions = (await sql`
      select action from moderation_actions where stitch_id = ${opening}
    `) as unknown as { action: string }[];
    expect(actions.map((a) => a.action)).toContain("unhide_stitch");
  });

  it("hideThread hides thread + opening and actions the thread's reports; owner unhideThread restores", async () => {
    const steward = await seedWriter({ role: "steward" });
    const ownerWriter = await seedWriter({ role: "owner" });
    const author = await seedWriter({});
    const reporter = await seedWriter({ accountAgeDays: 60 });
    const { threadId, stitchIds } = await seedThread({
      title: `threadhide ${uniq()}`,
      stitches: [
        {
          handKey: "t1",
          signature: "anonymous",
          authorId: author.userId,
          text: "thread opening",
        },
        {
          handKey: "t2",
          signature: "anonymous",
          authorId: author.userId,
          text: "thread reply",
        },
      ],
    });
    await seedReport(reporter.userId, stitchIds[1] as string, 2);
    await hideThread(depsFor(steward), threadId, "whole thread abuse");
    const sql = owner().sql;
    const state = (await sql`
      select (select hidden_at is not null from threads where id = ${threadId}) as t,
             (select hidden_at is not null from stitches
              where thread_id = ${threadId} and seq = 1) as o,
             (select status from reports where stitch_id = ${stitchIds[1] as string}) as rs
    `) as unknown as { t: boolean; o: boolean; rs: string }[];
    expect(state[0]).toEqual({ t: true, o: true, rs: "actioned" });

    await unhideThread(depsFor(ownerWriter), threadId, "restored");
    const restored = (await sql`
      select (select hidden_at is not null from threads where id = ${threadId}) as t,
             (select hidden_at is not null from stitches
              where thread_id = ${threadId} and seq = 1) as o
    `) as unknown as { t: boolean; o: boolean }[];
    expect(restored[0]).toEqual({ t: false, o: false });
  });

  it("F-15: unhideThread also clears the opening's quarantined_at", async () => {
    const ownerWriter = await seedWriter({ role: "owner" });
    const author = await seedWriter({});
    const { threadId, stitchIds } = await seedThread({
      title: `unhideq ${uniq()}`,
      stitches: [
        {
          handKey: "q1",
          signature: "anonymous",
          authorId: author.userId,
          text: "quarantined opening words",
        },
      ],
    });
    const sql = owner().sql;
    const stamp = minuteIso(new Date());
    await sql`
      update threads set hidden_at = ${stamp}::timestamptz where id = ${threadId}`;
    await sql`
      update stitches set hidden_at = ${stamp}::timestamptz,
             quarantined_at = ${stamp}::timestamptz
      where id = ${stitchIds[0] as string}`;
    await unhideThread(depsFor(ownerWriter), threadId, "restored by owner");
    const rows = (await sql`
      select hidden_at, quarantined_at from stitches
      where id = ${stitchIds[0] as string}`) as unknown as {
      hidden_at: string | null;
      quarantined_at: string | null;
    }[];
    expect(rows[0]).toEqual({ hidden_at: null, quarantined_at: null });
  });

  it("dismissReports dismisses open reports with minute decided_at and a dismiss action row", async () => {
    const steward = await seedWriter({ role: "steward" });
    const author = await seedWriter({});
    const reporter = await seedWriter({ accountAgeDays: 90 });
    const { stitchIds } = await seedThread({
      title: `dismiss ${uniq()}`,
      stitches: [
        {
          handKey: "d1",
          signature: "anonymous",
          authorId: author.userId,
          text: "report me maybe",
        },
      ],
    });
    const target = stitchIds[0] as string;
    await seedReport(reporter.userId, target, 1);
    const result = await dismissReports(
      depsFor(steward),
      target,
      "reads fine in context",
    );
    expect(result.dismissed).toBe(1);
    const reports = (await owner().sql`
      select status, decided_at from reports where stitch_id = ${target}
    `) as unknown as { status: string; decided_at: Date | string }[];
    expect(reports[0]?.status).toBe("dismissed");
    expect(new Date(reports[0]?.decided_at ?? "").getUTCSeconds()).toBe(0);
    const actions = (await owner().sql`
      select action, stitch_id, thread_id, hand_mark_id
      from moderation_actions where actor_id = ${steward.userId}
        and action = 'dismiss'
    `) as unknown as {
      stitch_id: string | null;
      thread_id: string | null;
      hand_mark_id: string | null;
    }[];
    expect(actions).toHaveLength(1);
    expect(actions[0]).toEqual({
      action: "dismiss",
      stitch_id: null,
      thread_id: null,
      hand_mark_id: null,
    });
  });

  it("hideHandMark sets deleted_at, nulls pins via clearMarkPins, invalidates affected threads", async () => {
    const steward = await seedWriter({ role: "steward" });
    const markOwner = await seedWriter({});
    const markId = await seedHandMark(markOwner.userId);
    const { threadId } = await seedThread({
      title: `markhide ${uniq()}`,
      stitches: [
        {
          handKey: "m1",
          signature: "named",
          authorId: markOwner.userId,
          penName: markOwner.penName,
          text: "pinned words",
          handMarkId: markId,
        },
      ],
    });
    const spies = newSpies();
    const result = await hideHandMark(
      depsFor(steward, spies),
      markId,
      "mark is abuse",
    );
    expect(result.affectedThreadIds).toEqual([threadId]);
    const sql = owner().sql;
    const marks = (await sql`
      select deleted_at from hand_marks where id = ${markId}
    `) as unknown as { deleted_at: string | null }[];
    expect(marks[0]?.deleted_at).not.toBeNull();
    const stitches = (await sql`
      select hand_mark_id from stitches where thread_id = ${threadId}
    `) as unknown as { hand_mark_id: string | null }[];
    expect(stitches[0]?.hand_mark_id).toBeNull();
    const actions = (await sql`
      select action from moderation_actions where hand_mark_id = ${markId}
    `) as unknown as { action: string }[];
    expect(actions.map((a) => a.action)).toEqual(["hide_mark"]);
    expect(spies.threads).toEqual([[threadId]]);
  });

  it("writer-role hide attempt is rejected before any write; empty reason rejected", async () => {
    const writer = await seedWriter({ role: "writer" });
    const steward = await seedWriter({ role: "steward" });
    const author = await seedWriter({});
    const { stitchIds } = await seedThread({
      title: `writerhide ${uniq()}`,
      stitches: [
        {
          handKey: "w1",
          signature: "anonymous",
          authorId: author.userId,
          text: "cannot hide me",
        },
      ],
    });
    const target = stitchIds[0] as string;
    await expectCode(
      hideStitch(depsFor(writer), target, "trying"),
      "not-allowed",
    );
    await expectCode(
      hideStitch(depsFor(steward), target, "   "),
      "not-allowed",
    );
    const rows = (await owner().sql`
      select hidden_at from stitches where id = ${target}
    `) as unknown as { hidden_at: string | null }[];
    expect(rows[0]?.hidden_at).toBeNull();
    const actions = (await owner().sql`
      select count(*)::int as n from moderation_actions where stitch_id = ${target}
    `) as unknown as { n: number }[];
    expect(actions[0]?.n).toBe(0);
  });

  it("owner ban/unban go through set_writer_status with the writer: reason prefix; steward ban refused", async () => {
    const steward = await seedWriter({ role: "steward" });
    const ownerWriter = await seedWriter({ role: "owner" });
    const target = await seedWriter({});
    await expectCode(
      banWriter(depsFor(steward), target.userId, "spam ring"),
      "not-allowed",
    );
    let rows = (await owner().sql`
      select status from writer_profiles where user_id = ${target.userId}
    `) as unknown as { status: string }[];
    expect(rows[0]?.status).toBe("active");

    await banWriter(depsFor(ownerWriter), target.userId, "spam ring");
    rows = (await owner().sql`
      select status from writer_profiles where user_id = ${target.userId}
    `) as unknown as { status: string }[];
    expect(rows[0]?.status).toBe("banned");
    const actions = (await owner().sql`
      select action, reason_internal, stitch_id, thread_id, hand_mark_id
      from moderation_actions where actor_id = ${ownerWriter.userId}
        and action = 'ban'
    `) as unknown as {
      reason_internal: string;
      stitch_id: string | null;
      thread_id: string | null;
      hand_mark_id: string | null;
    }[];
    expect(actions).toHaveLength(1);
    expect(actions[0]?.reason_internal).toBe(
      `writer:${target.userId}:spam ring`,
    );
    expect(actions[0]?.stitch_id).toBeNull();
    expect(actions[0]?.thread_id).toBeNull();
    expect(actions[0]?.hand_mark_id).toBeNull();

    await unbanWriter(depsFor(ownerWriter), target.userId, "appeal granted");
    rows = (await owner().sql`
      select status from writer_profiles where user_id = ${target.userId}
    `) as unknown as { status: string }[];
    expect(rows[0]?.status).toBe("active");
  });

  it("setWriterRole is owner-only, flips the role via the definer, and writes audit_log", async () => {
    const steward = await seedWriter({ role: "steward" });
    const ownerWriter = await seedWriter({ role: "owner" });
    const target = await seedWriter({});
    await expectCode(
      setWriterRole(depsFor(steward), target.userId, "steward"),
      "not-allowed",
    );
    await setWriterRole(depsFor(ownerWriter), target.userId, "steward");
    const rows = (await owner().sql`
      select role from writer_profiles where user_id = ${target.userId}
    `) as unknown as { role: string }[];
    expect(rows[0]?.role).toBe("steward");
    const audits = (await owner().sql`
      select action, entity_type, entity_id from audit_log
      where actor_user_id = ${ownerWriter.userId}
        and action = 'set_writer_role' and entity_id = ${target.userId}
    `) as unknown as { entity_type: string }[];
    expect(audits).toHaveLength(1);
    expect(audits[0]?.entity_type).toBe("writer_profile");
  });

  it("getReportReporters is owner-only and returns reporter identity without email", async () => {
    const steward = await seedWriter({ role: "steward" });
    const ownerWriter = await seedWriter({ role: "owner" });
    const author = await seedWriter({});
    const reporter = await seedWriter({ accountAgeDays: 200 });
    const { stitchIds } = await seedThread({
      title: `reporters ${uniq()}`,
      stitches: [
        {
          handKey: "r1",
          signature: "anonymous",
          authorId: author.userId,
          text: "reported words",
        },
      ],
    });
    const target = stitchIds[0] as string;
    await seedReport(reporter.userId, target, 2);
    await expectCode(
      getReportReporters(depsFor(steward), target),
      "not-allowed",
    );
    const list = await getReportReporters(depsFor(ownerWriter), target);
    expect(list).toHaveLength(1);
    expect(list[0]?.reporterId).toBe(reporter.userId);
    expect(list[0]?.penName).toBe(reporter.penName);
    expect(JSON.stringify(list)).not.toContain(reporter.email);
    expect(JSON.stringify(list)).not.toContain("@");
  });
});

describeDb("owner reveal (plan 10)", () => {
  async function seedRevealTarget(stitchText: string) {
    const author = await seedWriter({});
    const { stitchIds } = await seedThread({
      title: `reveal ${uniq()}`,
      stitches: [
        {
          handKey: "v1",
          signature: "anonymous",
          authorId: author.userId,
          text: stitchText,
        },
      ],
    });
    return { author, stitchId: stitchIds[0] as string };
  }

  function revealDepsFor(
    caller: SeededWriter,
    mailer: Mailer,
    captured?: { err: unknown; route?: string; code?: string }[],
  ) {
    return {
      caller: {
        userId: caller.userId,
        sessionTokenHash: caller.sessionHash,
        role: caller.role,
      },
      moderatorSql: moderatorSql(),
      runtimeSql: runtime().sql,
      mailer,
      founderAlertEmail: "founder@example.test",
      captureError: (err: unknown, ctx: { route?: string; code?: string }) => {
        captured?.push({ err, route: ctx.route, code: ctx.code });
      },
    };
  }

  it("steward reveal attempt is not-allowed with zero new audit rows", async () => {
    const steward = await seedWriter({ role: "steward" });
    const { stitchId } = await seedRevealTarget("reveal me not");
    const before = await revealAuditCount();
    const alerts: RevealAlert[] = [];
    await expectCode(
      revealWriter(
        stitchId,
        "court order reference",
        revealDepsFor(steward, fakeMailer(alerts)),
      ),
      "not-allowed",
    );
    expect(await revealAuditCount()).toBe(before);
    expect(alerts).toHaveLength(0);
  });

  it("reveal without recent auth is denied by SQL", async () => {
    const staleOwner = await seedWriter({ role: "owner", sessionAgeMin: 20 });
    const { stitchId } = await seedRevealTarget("stale session stitch");
    const before = await revealAuditCount();
    const alerts: RevealAlert[] = [];
    await expectCode(
      revealWriter(
        stitchId,
        "court order reference",
        revealDepsFor(staleOwner, fakeMailer(alerts)),
      ),
      "not-allowed",
    );
    expect(await revealAuditCount()).toBe(before);
    expect(alerts).toHaveLength(0);
  });

  it("successful reveal returns the id only, writes the SQL HMAC pair, sends exactly one founder alert", async () => {
    const ownerWriter = await seedWriter({ role: "owner" });
    const { author, stitchId } = await seedRevealTarget(
      "the secret stitch words",
    );
    const alerts: RevealAlert[] = [];
    const writerId = await revealWriter(
      stitchId,
      "court order reference",
      revealDepsFor(ownerWriter, fakeMailer(alerts)),
    );
    expect(writerId).toBe(author.userId);
    expect(writerId).not.toContain("@");

    const rows = (await owner().sql`
      select stitch_id, moderator_id, hmac_pair, reason, created_at
      from restricted.reveal_audit where stitch_id = ${stitchId}
    `) as unknown as {
      moderator_id: string;
      hmac_pair: string;
      reason: string;
    }[];
    expect(rows).toHaveLength(1);
    const expected = createHmac(
      "sha256",
      Buffer.from(revealKeyHex, "hex"),
    )
      .update(`${author.userId}:${stitchId}`)
      .digest("hex");
    expect(rows[0]?.hmac_pair).toBe(expected);
    expect(rows[0]?.moderator_id).toBe(ownerWriter.userId);
    expect(rows[0]?.reason).toBe("court order reference");
    // No plaintext pair, no unsalted hash of the pair.
    const unsalted = createHash("sha256")
      .update(`${author.userId}:${stitchId}`)
      .digest("hex");
    expect(rows[0]?.hmac_pair).not.toBe(unsalted);
    expect(JSON.stringify(rows[0])).not.toContain(author.userId);

    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.to).toBe("founder@example.test");
    expect(alerts[0]?.stitchId).toBe(stitchId);
    expect(alerts[0]?.moderatorId).toBe(ownerWriter.userId);
    expect(JSON.stringify(alerts[0])).not.toContain(author.userId);
    expect(JSON.stringify(alerts[0])).not.toContain("secret stitch");
  });

  it("alert failure is reported and never undoes a successful reveal", async () => {
    const ownerWriter = await seedWriter({ role: "owner" });
    const { author, stitchId } = await seedRevealTarget("alert fail stitch");
    const captured: { err: unknown; route?: string; code?: string }[] = [];
    const writerId = await revealWriter(
      stitchId,
      "warrant reference",
      revealDepsFor(ownerWriter, fakeMailer([], true), captured),
    );
    expect(writerId).toBe(author.userId);
    expect(captured).toHaveLength(1);
    expect(captured[0]?.route).toBe("moderation-reveal");
    expect(captured[0]?.code).toBe("alert-failed");
  });

  it("reason gates reject before the definer: over 280 chars and stitch-text-bearing", async () => {
    const ownerWriter = await seedWriter({ role: "owner" });
    const { stitchId } = await seedRevealTarget("precise stitch words here");
    const before = await revealAuditCount();
    const alerts: RevealAlert[] = [];
    await expectCode(
      revealWriter(
        stitchId,
        "x".repeat(281),
        revealDepsFor(ownerWriter, fakeMailer(alerts)),
      ),
      "not-allowed",
    );
    await expectCode(
      revealWriter(
        stitchId,
        "because it says precise stitch words here plainly",
        revealDepsFor(ownerWriter, fakeMailer(alerts)),
      ),
      "not-allowed",
    );
    expect(await revealAuditCount()).toBe(before);
    expect(alerts).toHaveLength(0);
  });

  it("daily cap: the next reveal past 5 today is denied in SQL (seeded cap 5)", async () => {
    const ownerWriter = await seedWriter({ role: "owner" });
    const { stitchId } = await seedRevealTarget("capped stitch words");
    const sql = owner().sql;
    // The cap is global and the audit table is immutable, and the
    // invariants suite shares this database: top today up to the
    // seeded cap with owner-seeded rows (if other suites already
    // reached it, the attempt below is still past the cap).
    await sql`update restricted.reveal_limits set daily_cap = 5 where id = 1`;
    const todayRows = (await sql`
      select count(*)::int as n from restricted.reveal_audit
      where created_at >= (date_trunc('day', now() at time zone 'UTC')
                           at time zone 'UTC')
    `) as unknown as { n: number }[];
    const today = todayRows[0]?.n ?? 0;
    for (let i = today; i < 5; i += 1) {
      await sql`
        insert into restricted.reveal_audit
          (stitch_id, moderator_id, hmac_pair, reason, created_at)
        values (${randomUUID()}::uuid, ${"cap-seed"}, ${"a".repeat(64)},
          'cap fixture', date_trunc('minute', now()))`;
    }
    await expectCode(
      revealWriter(
        stitchId,
        "court order reference",
        revealDepsFor(ownerWriter, fakeMailer([])),
      ),
      "not-allowed",
    );
  });

  it("forged-GUC direct moderator connection is denied by the definer", async () => {
    const { stitchId } = await seedRevealTarget("forged stitch words");
    const before = await revealAuditCount();
    const attempt = moderatorSql().begin(async (tx) => {
      await tx`
        select set_config('app.session_token_hash', ${"f".repeat(64)}, true)`;
      const rows = (await tx`
        select restricted.moderator_reveal(${stitchId}::uuid, 'forged attempt')
      `) as unknown as unknown[];
      return rows;
    });
    await expect(attempt).rejects.toMatchObject({ code: "42501" });
    expect(await revealAuditCount()).toBe(before);
  });
});

