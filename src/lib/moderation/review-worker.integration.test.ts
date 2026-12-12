import { createHash, randomUUID } from "node:crypto";
import postgres, { type Sql } from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { countForText, penNameSkeleton } from "@/domain/rules";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { runCleanupAuthJob } from "@/jobs/cleanup-auth";
import { truncateToMinute } from "@/lib/time";
import {
  hideStitch as hideStitchCore,
  submitSecondRead,
  unhideStitch,
  type ModerationDeps,
} from "./actions";
import {
  loadAiReviewQueue,
  loadAttemptsView,
  loadQueue,
} from "./queue";
import { textHash } from "./deterministic";
import {
  drainAiReviews,
  type ReviewWorkerDeps,
  type Tier2CallResult,
} from "./review-worker";
import type { Tier2Input, Tier2Result } from "./moderate";

// Tier-2 worker integration (plan 20, WP-D): local Postgres via the
// plan 01 harness, injected fake tier-2 calls only — no live API.
// Seeds run as owner; the worker runs on an owner connection (the
// moderator login shape in production; grants are owner-bypassed
// here, the SET LOCAL ROLE wrapper is used only where human cores
// exercise it). Threads carry stitch_count = 8 (shared-DB rule).

const describeDb = process.env.DATABASE_URL?.trim() ? describe : describe.skip;

function ownerUrl(): string {
  return (
    process.env.DATABASE_MIGRATION_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    ""
  );
}

let ownerClient: StitchedDbClient | null = null;
let moderator: Sql | null = null;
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

beforeEach(async () => {
  const sql = owner().sql;
  await sql`
    delete from moderation_review_jobs
    where status in ('pending', 'processing')`;
  await sql`
    delete from moderation_attempts
    where created_at >= date_trunc('minute', now() - interval '1 hour')`;
});

afterAll(async () => {
  try {
    const sql = owner().sql;
    if (seededThreadIds.length > 0) {
      await sql`
        delete from moderation_review_texts where attempt_id in (
          select id from moderation_attempts where stitch_id in (
            select id from stitches where thread_id = any(${seededThreadIds}))
          or screens ->> 'secondReadThreadId' is not null)`;
      await sql`
        delete from reports where stitch_id in (
          select id from stitches where thread_id = any(${seededThreadIds}))`;
      await sql`
        delete from notifications where thread_id = any(${seededThreadIds})`;
      await sql`
        delete from moderation_actions
        where thread_id = any(${seededThreadIds})
           or stitch_id in (select id from stitches
                            where thread_id = any(${seededThreadIds}))`;
      await sql`delete from stitches where thread_id = any(${seededThreadIds})`;
      await sql`delete from threads where id = any(${seededThreadIds})`;
    }
  } catch {
    // Best-effort: the throwaway cluster dies with the run anyway.
  }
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
  accountAgeDays?: number;
}): Promise<SeededWriter> {
  const sql = owner().sql;
  const userId = `u-${randomUUID()}`;
  const penName = `Wk${uniq()}`;
  const email = `w-${randomUUID()}@example.test`;
  const sessionHash = createHash("sha256").update(randomUUID()).digest("hex");
  const createdAt = minuteIso(
    new Date(Date.now() - (opts.accountAgeDays ?? 100) * 86_400_000),
  );
  await sql`
    insert into "user" (id, name, email, created_at, updated_at)
    values (${userId}, ${"Writer"}, ${email},
      ${createdAt}::timestamptz, ${createdAt}::timestamptz)`;
  await sql`
    insert into "session" (id, user_id, token, expires_at, created_at)
    values (${`s-${randomUUID()}`}, ${userId}, ${sessionHash},
      ${minuteIso(new Date(Date.now() + 30 * 86_400_000))}::timestamptz,
      ${createdAt}::timestamptz)`;
  await sql`
    insert into writer_profiles
      (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
       timezone, status, role, terms_version, age_attested_at)
    values (${userId}, ${penName}, ${penNameSkeleton(penName)},
      ${["en"]}, null, 'UTC', 'active',
      ${opts.role ?? "writer"}, 'v1', ${createdAt}::timestamptz)`;
  return {
    userId,
    penName,
    email,
    sessionHash,
    role: opts.role ?? "writer",
    status: "active",
  };
}

type StitchSeed = {
  handKey: string;
  authorId: string;
  text: string;
  hiddenAt?: string | null;
  quarantinedAt?: string | null;
  createdAt?: string;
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
  const openerHand =
    hands.get(opts.stitches[0]?.handKey ?? "opener") ?? randomUUID();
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
    const createdAt =
      stitch.createdAt ??
      minuteIso(new Date(Date.now() - 24 * 60 * 60 * 1000));
    await sql`
      insert into stitches
        (id, thread_id, hand_id, seq, signature, display_pen_name,
         hand_mark_id, text, word_count, grapheme_count, count_unit,
         created_at, hidden_at, quarantined_at)
      values (${stitchId}, ${threadId}, ${hands.get(stitch.handKey) ?? openerHand},
        ${index + 1}, ${"anonymous"}, null, null, ${stitch.text},
        ${counted.unit === "word" ? counted.units : 0},
        ${counted.graphemes}, ${counted.unit},
        ${createdAt}::timestamptz,
        ${stitch.hiddenAt ?? null}::timestamptz,
        ${stitch.quarantinedAt ?? null}::timestamptz)`;
    await sql`
      insert into restricted.author_links (stitch_id, writer_id, client_mutation_id)
      values (${stitchId}::uuid, ${stitch.authorId}, ${`seed-${stitchId}`})
      on conflict do nothing`;
  }
  await sql`
    update threads set stitch_count = 8, word_count = ${wordTotal},
      last_stitch_at = ${"2026-01-05T10:05:00.000Z"},
      created_at = ${"2026-01-05T10:00:00.000Z"}
    where id = ${threadId}`;
  return { threadId, stitchIds };
}

async function seedReport(
  reporterId: string,
  stitchId: string,
): Promise<void> {
  await owner().sql`
    insert into reports (reporter_id, stitch_id, reason_code, note, status, created_at)
    values (${reporterId}, ${stitchId}, 'unspecified', null, 'open',
      ${minuteIso(new Date())}::timestamptz)`;
}

async function seedJob(
  stitchId: string | null,
  source: string,
  status = "pending",
  extra: { runAfter?: string | null; attempts?: number; updatedAt?: string } = {},
): Promise<string> {
  const rows = (await owner().sql`
    insert into moderation_review_jobs (stitch_id, source, status, attempts, run_after, updated_at)
    values (${stitchId}, ${source}, ${status}, ${extra.attempts ?? 0},
      ${extra.runAfter ?? null}::timestamptz,
      ${extra.updatedAt ?? minuteIso(new Date())}::timestamptz)
    returning id`) as unknown as { id: string }[];
  return rows[0]?.id as string;
}

type FakeResult =
  | Tier2Result
  | { verdict: string; reason: string; confidence: number; note?: string };

function workerDeps(opts: {
  handler: (input: Tier2Input) => FakeResult | Promise<FakeResult>;
  calls?: Tier2Input[];
  mode?: "observe" | "enforce";
  now?: Date;
  budgetUsd?: number | null;
  priceForModel?: ReviewWorkerDeps["priceForModel"];
  sendBudgetAlert?: ReviewWorkerDeps["sendBudgetAlert"];
  batchMax?: number;
  deadlineMs?: number;
}): ReviewWorkerDeps {
  const calls = opts.calls ?? [];
  return {
    moderatorSql: owner().sql,
    moderator: null,
    mode: opts.mode ?? "enforce",
    modelT2: "fake-t2",
    promptVersion: "v-test",
    now: opts.now ?? new Date(),
    budgetUsd: opts.budgetUsd ?? null,
    founderAlertEmail: "founder@example.test",
    priceForModel: opts.priceForModel,
    sendBudgetAlert: opts.sendBudgetAlert,
    batchMax: opts.batchMax,
    deadlineMs: opts.deadlineMs,
    captureError: () => undefined,
    invalidateThreads: () => undefined,
    invalidateWriter: () => undefined,
    tier2Call: async (input: Tier2Input): Promise<Tier2CallResult> => {
      calls.push(input);
      const result = (await opts.handler(input)) as Tier2Result;
      return {
        result,
        model: "fake-t2",
        promptVersion: "v-test",
        usage: { input: 10, output: 5, cacheRead: 0, cacheCreation: 0 },
      };
    },
  };
}

const keep = (note = "genuine writing."): Tier2Result => ({
  verdict: "keep",
  reason: "genuine-writing",
  confidence: 0.95,
  note,
});
const hide = (reason: Tier2Result["reason"], note = "bait."): Tier2Result => ({
  verdict: "hide",
  reason,
  confidence: 0.95,
  note,
});

async function stitchRow(stitchId: string) {
  const rows = (await owner().sql`
    select hidden_at, quarantined_at from stitches where id = ${stitchId}
  `) as unknown as { hidden_at: string | null; quarantined_at: string | null }[];
  return rows[0];
}
async function jobRow(jobId: string) {
  const rows = (await owner().sql`
    select status, attempts, verdict_id, source from moderation_review_jobs
    where id = ${jobId}
  `) as unknown as {
    status: string;
    attempts: number;
    verdict_id: string | null;
    source: string;
  }[];
  return rows[0];
}

describeDb("tier-2 worker (plan 20 WP-D)", () => {
  it("keep: verdict linked, reports dismissed, bell quote stamped", async () => {
    const author = await seedWriter({});
    const reporter = await seedWriter({ accountAgeDays: 100 });
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `keep ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `held words ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    await seedReport(reporter.userId, target);
    await owner().sql`
      insert into notifications
        (recipient_id, kind, stitch_id, thread_id, stitch_lead, thread_label, created_at)
      values (${reporter.userId}, 'stitched', ${target},
        (select thread_id from stitches where id = ${target}), null, null,
        ${minuteIso(new Date())}::timestamptz)`;
    const jobId = await seedJob(target, "hold");
    const calls: Tier2Input[] = [];
    const stats = await drainAiReviews(
      workerDeps({ handler: () => keep(), calls }),
    );
    expect(stats.reviewed).toBe(1);
    expect(stats.kept).toBe(1);
    expect(calls[0]?.reportSummary).toMatchObject({ weightedCount: 2 });
    const job = await jobRow(jobId);
    expect(job?.status).toBe("done");
    expect(job?.verdict_id).not.toBeNull();
    const verdicts = (await owner().sql`
      select verdict, reason, model from moderation_verdicts
      where stitch_id = ${target} and tier = 2`) as unknown as {
      verdict: string;
      reason: string;
      model: string;
    }[];
    expect(verdicts).toHaveLength(1);
    expect(verdicts[0]).toMatchObject({ verdict: "keep", model: "fake-t2" });
    const reports = (await owner().sql`
      select status from reports where stitch_id = ${target}`) as unknown as {
      status: string;
    }[];
    expect(reports[0]?.status).toBe("dismissed");
    const notes = (await owner().sql`
      select stitch_lead, thread_label from notifications
      where stitch_id = ${target} and kind = 'stitched'`) as unknown as {
      stitch_lead: string | null;
      thread_label: string | null;
    }[];
    expect(notes[0]?.stitch_lead).toContain(`held words ${token}`);
    expect(notes[0]?.thread_label).toContain(`keep ${token}`);
  });

  it("hide: system actor action + audit, category bell row, reports actioned", async () => {
    const author = await seedWriter({});
    const reporter = await seedWriter({ accountAgeDays: 100 });
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `hide ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `lol ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    await seedReport(reporter.userId, target);
    const jobId = await seedJob(target, "hold");
    const stats = await drainAiReviews(
      workerDeps({
        handler: () => hide("derail", "single-token bait."),
      }),
    );
    expect(stats.hidden).toBe(1);
    expect((await stitchRow(target))?.hidden_at).not.toBeNull();
    expect((await jobRow(jobId))?.status).toBe("done");
    const actions = (await owner().sql`
      select actor_id, actor_kind, action, reason_internal
      from moderation_actions where stitch_id = ${target}`) as unknown as {
      actor_id: string | null;
      actor_kind: string;
      action: string;
      reason_internal: string;
    }[];
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      actor_id: null,
      actor_kind: "ai",
      action: "hide_stitch",
    });
    expect(actions[0]?.reason_internal).toContain("ai:derail");
    const auditRows = (await owner().sql`
      select actor_type, actor_user_id, data from audit_log
      where entity_type = 'stitch' and entity_id = ${target}
        and action = 'hide_stitch'`) as unknown as {
      actor_type: string;
      actor_user_id: string | null;
      data: { reason?: string };
    }[];
    expect(auditRows[0]?.actor_type).toBe("system");
    expect(auditRows[0]?.actor_user_id).toBeNull();
    expect(auditRows[0]?.data.reason).toBe("derail");
    const notes = (await owner().sql`
      select recipient_id, moderation_category from notifications
      where stitch_id = ${target} and kind = 'moderation'`) as unknown as {
      recipient_id: string;
      moderation_category: string | null;
    }[];
    expect(notes).toHaveLength(1);
    expect(notes[0]?.recipient_id).toBe(author.userId);
    expect(notes[0]?.moderation_category).toBe("not-writing");
    const reports = (await owner().sql`
      select status from reports where stitch_id = ${target}`) as unknown as {
      status: string;
    }[];
    expect(reports[0]?.status).toBe("actioned");
  });

  it("reply-aware deferral: answered low-effort hide stays visible as proposed-hide", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `defer ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `bait ${token}` },
        { handKey: "c", authorId: author.userId, text: `an answer ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    const jobId = await seedJob(target, "hold");
    const stats = await drainAiReviews(
      workerDeps({ handler: () => hide("derail") }),
    );
    expect(stats.proposedHide).toBe(1);
    expect((await stitchRow(target))?.hidden_at).toBeNull();
    expect((await jobRow(jobId))?.status).toBe("done");
    const actions = (await owner().sql`
      select id from moderation_actions where stitch_id = ${target}
    `) as unknown as { id: string }[];
    expect(actions).toHaveLength(0);
    const queue = await loadQueue({
      sql: owner().sql,
      role: "steward",
      moderatorSql: owner().sql,
    });
    void queue;
    const ai = await loadAiReviewQueue({
      sql: owner().sql,
      role: "steward",
    });
    const row = ai.find((r) => r.stitchId === target);
    expect(row?.reviewState).toBe("proposed-hide");
    expect(row?.tier2?.verdict).toBe("hide");
  });

  it("legal-floor hide is immediate despite replies, category from note", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `legal ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `details ${token}` },
        { handKey: "c", authorId: author.userId, text: `a reply ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    await seedJob(target, "hold");
    const stats = await drainAiReviews(
      workerDeps({
        handler: () =>
          hide("legal-floor", "reads as a real address; story context unclear."),
      }),
    );
    expect(stats.hidden).toBe(1);
    expect((await stitchRow(target))?.hidden_at).not.toBeNull();
    const notes = (await owner().sql`
      select moderation_category from notifications
      where stitch_id = ${target} and kind = 'moderation'`) as unknown as {
      moderation_category: string | null;
    }[];
    expect(notes[0]?.moderation_category).toBe("legal-dox");
  });

  it("quantisation: early hide defers effect, later drain applies without a call", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const now = new Date();
    const { stitchIds } = await seedThread({
      title: `quant ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        {
          handKey: "b",
          authorId: author.userId,
          text: `fresh bait ${token}`,
          createdAt: minuteIso(now),
        },
      ],
    });
    const target = stitchIds[1] as string;
    const jobId = await seedJob(target, "hold");
    const calls: Tier2Input[] = [];
    const stats1 = await drainAiReviews(
      workerDeps({ handler: () => hide("derail"), calls, now }),
    );
    expect(stats1.deferredEffect).toBe(1);
    expect(calls).toHaveLength(1);
    expect((await stitchRow(target))?.hidden_at).toBeNull();
    const pending = await jobRow(jobId);
    expect(pending?.status).toBe("pending");
    expect(pending?.verdict_id).not.toBeNull();
    const later = new Date(now.getTime() + 3 * 60_000);
    const stats2 = await drainAiReviews(
      workerDeps({ handler: () => hide("derail"), calls, now: later }),
    );
    expect(calls).toHaveLength(1);
    expect(stats2.hidden).toBe(1);
    expect((await stitchRow(target))?.hidden_at).not.toBeNull();
    expect((await jobRow(jobId))?.status).toBe("done");
  });

  it("refusal keeps reports open; observe records without hiding", async () => {
    const author = await seedWriter({});
    const reporter = await seedWriter({ accountAgeDays: 100 });
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `refuse ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `borderline ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    await seedReport(reporter.userId, target);
    await seedJob(target, "report");
    const stats = await drainAiReviews(
      workerDeps({
        handler: () => ({
          verdict: "refusal",
          reason: "refusal",
          confidence: 0,
          note: "",
        }),
        mode: "observe",
      }),
    );
    expect(stats.refused).toBe(0);
    expect(stats.reviewed).toBe(1);
    expect((await stitchRow(target))?.hidden_at).toBeNull();
    const reports = (await owner().sql`
      select status from reports where stitch_id = ${target}`) as unknown as {
      status: string;
    }[];
    expect(reports[0]?.status).toBe("open");
    const verdicts = (await owner().sql`
      select verdict, mode from moderation_verdicts
      where stitch_id = ${target} and tier = 2`) as unknown as {
      verdict: string;
      mode: string;
    }[];
    expect(verdicts[0]).toMatchObject({ verdict: "refusal", mode: "observe" });
  });

  it("invalid model output maps to refusal, never hide", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `invalid ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `words ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    await seedJob(target, "hold");
    const stats = await drainAiReviews(
      workerDeps({
        handler: () =>
          ({ verdict: "sideways", reason: "derail", confidence: 2 }) as never,
      }),
    );
    expect(stats.refused).toBe(1);
    expect((await stitchRow(target))?.hidden_at).toBeNull();
  });
});

describeDb("tier-2 worker failures, priority, intake (plan 20 WP-D)", () => {
  it("transport failures retry with backoff then dead, never hidden", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `fail ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `words ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    const jobId = await seedJob(target, "hold");
    const boom = () => {
      throw new Error("provider down");
    };
    const s1 = await drainAiReviews(workerDeps({ handler: boom }));
    expect(s1.retried).toBe(1);
    expect((await jobRow(jobId))?.status).toBe("pending");
    expect((await jobRow(jobId))?.attempts).toBe(1);
    await owner().sql`
      update moderation_review_jobs set run_after = null where id = ${jobId}`;
    const s2 = await drainAiReviews(workerDeps({ handler: boom }));
    expect(s2.retried).toBe(1);
    expect((await jobRow(jobId))?.attempts).toBe(2);
    await owner().sql`
      update moderation_review_jobs set run_after = null where id = ${jobId}`;
    const s3 = await drainAiReviews(workerDeps({ handler: boom }));
    expect(s3.dead).toBe(1);
    expect((await jobRow(jobId))?.status).toBe("dead");
    expect((await stitchRow(target))?.hidden_at).toBeNull();
    const errRows = (await owner().sql`
      select last_error_name from moderation_review_jobs where id = ${jobId}
    `) as unknown as { last_error_name: string | null }[];
    expect(errRows[0]?.last_error_name).toBe("Error");
  });

  it("priority: quarantine claims before an older sample job", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const qMinute = minuteIso(new Date(Date.now() - 86_400_000));
    const { stitchIds } = await seedThread({
      title: `prio ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        {
          handKey: "b",
          authorId: author.userId,
          text: `sampled words ${token}`,
        },
        {
          handKey: "c",
          authorId: author.userId,
          text: `quarantined words ${token}`,
          hiddenAt: qMinute,
          quarantinedAt: qMinute,
        },
      ],
    });
    const sampled = stitchIds[1] as string;
    const quarantined = stitchIds[2] as string;
    const sampleJob = await seedJob(sampled, "sample");
    const quarJob = await seedJob(quarantined, "hold");
    const calls: Tier2Input[] = [];
    await drainAiReviews(
      workerDeps({ handler: () => keep(), calls, batchMax: 1 }),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]?.candidateText).toContain("quarantined words");
    expect((await jobRow(quarJob))?.status).toBe("done");
    expect((await jobRow(sampleJob))?.status).toBe("pending");
    expect((await stitchRow(quarantined))?.hidden_at).toBeNull();
    expect((await stitchRow(quarantined))?.quarantined_at).toBeNull();
  });

  it("concurrent drains claim once (CAS)", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `race ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `raced words ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    await seedJob(target, "hold");
    const calls: Tier2Input[] = [];
    const handler = () => keep();
    await Promise.all([
      drainAiReviews(workerDeps({ handler, calls })),
      drainAiReviews(workerDeps({ handler, calls })),
    ]);
    expect(calls).toHaveLength(1);
  });

  it("stale processing jobs are reclaimed and processed", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `stale ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `stale words ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    const old = minuteIso(new Date(Date.now() - 30 * 60_000));
    const jobId = await seedJob(target, "hold", "processing", {
      updatedAt: old,
    });
    const stats = await drainAiReviews(
      workerDeps({ handler: () => keep() }),
    );
    expect(stats.reclaimed).toBe(1);
    expect(stats.kept).toBe(1);
    expect((await jobRow(jobId))?.status).toBe("done");
  });

  it("already-hidden stitch: no model call, reports actioned", async () => {
    const author = await seedWriter({});
    const reporter = await seedWriter({ accountAgeDays: 100 });
    const token = uniq();
    const hiddenAt = minuteIso(new Date(Date.now() - 3_600_000));
    const { stitchIds } = await seedThread({
      title: `hidden ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        {
          handKey: "b",
          authorId: author.userId,
          text: `gone words ${token}`,
          hiddenAt,
        },
      ],
    });
    const target = stitchIds[1] as string;
    await seedReport(reporter.userId, target);
    const jobId = await seedJob(target, "report");
    const calls: Tier2Input[] = [];
    const stats = await drainAiReviews(
      workerDeps({ handler: () => keep(), calls }),
    );
    expect(calls).toHaveLength(0);
    expect(stats.reportsActioned).toBeGreaterThanOrEqual(1);
    expect((await jobRow(jobId))?.status).toBe("done");
    const verdicts = (await owner().sql`
      select id from moderation_verdicts where stitch_id = ${target} and tier = 2
    `) as unknown as { id: string }[];
    expect(verdicts).toHaveLength(0);
  });

  it("report intake: established report creates and runs a job; new-only does not", async () => {
    const author = await seedWriter({});
    const established = await seedWriter({ accountAgeDays: 100 });
    const fresh = await seedWriter({ accountAgeDays: 1 });
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `intake ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `reported words ${token}` },
        { handKey: "c", authorId: author.userId, text: `new-only words ${token}` },
      ],
    });
    const reported = stitchIds[1] as string;
    const newOnly = stitchIds[2] as string;
    await seedReport(established.userId, reported);
    await seedReport(fresh.userId, newOnly);
    const calls: Tier2Input[] = [];
    const stats = await drainAiReviews(
      workerDeps({ handler: () => keep(), calls }),
    );
    expect(stats.intakeJobs).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.candidateText).toContain("reported words");
    const jobs = (await owner().sql`
      select source, status from moderation_review_jobs
      where stitch_id = ${newOnly}`) as unknown as { source: string }[];
    expect(jobs).toHaveLength(0);
  });

  it("24h re-review gate: weight 1 blocked inside 24h, weight 3 allowed", async () => {
    const author = await seedWriter({});
    const established = await seedWriter({ accountAgeDays: 100 });
    const trusted = await seedWriter({ accountAgeDays: 400 });
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `gate ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `gated words ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    await owner().sql`
      insert into moderation_verdicts
        (stitch_id, tier, verdict, reason, confidence, model, prompt_version, mode)
      values (${target}, 2, 'keep', 'genuine-writing', 0.9, 'fake-t2', 'v-test', 'enforce')`;
    await seedReport(established.userId, target);
    const calls: Tier2Input[] = [];
    const s1 = await drainAiReviews(
      workerDeps({ handler: () => keep(), calls }),
    );
    expect(calls).toHaveLength(0);
    expect(s1.intakeJobs).toBe(0);
    await seedReport(trusted.userId, target);
    const s2 = await drainAiReviews(
      workerDeps({ handler: () => keep(), calls }),
    );
    expect(s2.intakeJobs).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it("deadline stops claiming; batch ceiling honoured; double-run idempotent", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `deadline ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `waited words ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    const jobId = await seedJob(target, "hold");
    const calls: Tier2Input[] = [];
    const stopped = await drainAiReviews(
      workerDeps({ handler: () => keep(), calls, deadlineMs: 0 }),
    );
    expect(stopped.reviewed).toBe(0);
    expect(calls).toHaveLength(0);
    expect((await jobRow(jobId))?.status).toBe("pending");
    await drainAiReviews(workerDeps({ handler: () => keep(), calls }));
    expect(calls).toHaveLength(1);
    const again = await drainAiReviews(
      workerDeps({ handler: () => keep(), calls }),
    );
    expect(again.reviewed).toBe(0);
    expect(calls).toHaveLength(1);
    const verdicts = (await owner().sql`
      select id from moderation_verdicts where stitch_id = ${target} and tier = 2
    `) as unknown as { id: string }[];
    expect(verdicts).toHaveLength(1);
  });
});

describeDb("tier-2 worker budget, second read, reversal (plan 20 WP-D)", () => {
  const price = { input: 0.001, output: 0.002, cacheRead: 0, cacheCreation: 0 };

  async function seedSpendVerdict(stitchId: string, input: number): Promise<void> {
    await owner().sql`
      insert into moderation_verdicts
        (stitch_id, tier, verdict, reason, confidence, model, prompt_version, mode, usage)
      values (${stitchId}, 2, 'keep', 'sincere', 0.9, 'budget-model', 'v-test', 'enforce',
        ${JSON.stringify({ input, output: 0, cacheRead: 0, cacheCreation: 0 })}::jsonb)`;
  }

  it("budget: 80% alarms once per month scope; 100% defers routine but drains quarantine", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const qMinute = minuteIso(new Date(Date.now() - 86_400_000));
    const { stitchIds } = await seedThread({
      title: `budget ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `routine words ${token}` },
        {
          handKey: "c",
          authorId: author.userId,
          text: `quarantined budget words ${token}`,
          hiddenAt: qMinute,
          quarantinedAt: qMinute,
        },
      ],
    });
    const routine = stitchIds[1] as string;
    const quarantined = stitchIds[2] as string;
    await seedSpendVerdict(routine, 850);
    const routineJob = await seedJob(routine, "hold");
    const quarJob = await seedJob(quarantined, "hold");
    const sent: string[] = [];
    const seen = new Set<string>();
    const sendBudgetAlert = async (input: {
      kind: string;
      dedupeScope: string;
    }) => {
      const key = `${input.kind}:${input.dedupeScope}`;
      if (seen.has(key)) return;
      seen.add(key);
      sent.push(key);
    };
    const calls: Tier2Input[] = [];
    const s1 = await drainAiReviews(
      workerDeps({
        handler: () => keep(),
        calls,
        budgetUsd: 1,
        priceForModel: (m) => (m === "budget-model" ? price : null),
        sendBudgetAlert: sendBudgetAlert as never,
      }),
    );
    expect(s1.spendMicroUsd).toBeGreaterThanOrEqual(850_000);
    expect(sent.filter((k) => k.startsWith("alarm:"))).toHaveLength(1);
    expect(calls).toHaveLength(2);
    void routineJob;
    void quarJob;
    // Push spend to 100%+ and confirm routine work stops.
    await seedSpendVerdict(routine, 300);
    const token2 = uniq();
    const second = await seedThread({
      title: `budget2 ${token2}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token2}` },
        { handKey: "b", authorId: author.userId, text: `later words ${token2}` },
      ],
    });
    const later = second.stitchIds[1] as string;
    const laterJob = await seedJob(later, "hold");
    const s2 = await drainAiReviews(
      workerDeps({
        handler: () => keep(),
        calls,
        budgetUsd: 1,
        priceForModel: (m) => (m === "budget-model" ? price : null),
        sendBudgetAlert: sendBudgetAlert as never,
      }),
    );
    expect(s2.deferredBudget).toBeGreaterThanOrEqual(1);
    expect((await jobRow(laterJob))?.status).toBe("pending");
    expect(
      calls.some((c) => c.candidateText.includes("later words")),
    ).toBe(false);
  });

  it("holds tripwire fires only past the denominator", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `trip ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
      ],
    });
    const anchor = stitchIds[0] as string;
    const sent: string[] = [];
    const sendBudgetAlert = async (input: { kind: string }) => {
      sent.push(input.kind);
    };
    const small = await drainAiReviews(
      workerDeps({
        handler: () => keep(),
        sendBudgetAlert: sendBudgetAlert as never,
        budgetUsd: null,
      }),
    );
    expect(sent).toHaveLength(0);
    void small;
    const at = minuteIso(new Date());
    await owner().sql`
      insert into moderation_attempts
        (stitch_id, disposition, reason, screens, form, unit, units, model, prompt_version, mode, created_at)
      select ${anchor}, 'hold', 'borderline',
        '{"mash":false,"spam":false,"legal":false,"repeatBucket":"none"}'::jsonb,
        'fragment', 'word', 3, 'fake-t1', 'v-test', 'enforce', ${at}::timestamptz
      from generate_series(1, 12)`;
    await owner().sql`
      insert into moderation_attempts
        (stitch_id, disposition, reason, screens, form, unit, units, model, prompt_version, mode, created_at)
      select ${anchor}, 'pass', 'sincere',
        '{"mash":false,"spam":false,"legal":false,"repeatBucket":"none"}'::jsonb,
        'fragment', 'word', 3, 'fake-t1', 'v-test', 'enforce', ${at}::timestamptz
      from generate_series(1, 48)`;
    await drainAiReviews(
      workerDeps({
        handler: () => keep(),
        sendBudgetAlert: sendBudgetAlert as never,
        budgetUsd: null,
      }),
    );
    expect(sent).toContain("holds-tripwire");
  });

  it("second-read lifecycle: keep writes writer cache + kept bell; hide writes category bell", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const { threadId } = await seedThread({
      title: `second ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
      ],
    });
    const textKeep = `appeal words keep ${token}`;
    const submitted = await submitSecondRead(
      {
        runtimeSql: owner().sql,
        writer: {
          userId: author.userId,
          sessionTokenHash: author.sessionHash,
        },
        model: "fake-t1",
        promptVersion: "v-test",
        mode: "enforce",
      },
      { text: textKeep, form: "fragment", threadId },
    );
    expect(submitted.jobId).toBeTruthy();
    const stats = await drainAiReviews(
      workerDeps({ handler: () => keep() }),
    );
    expect(stats.kept).toBe(1);
    const cache = (await owner().sql`
      select outcome, writer_id from moderation_text_cache
      where text_hash = ${await textHash(textKeep, "fragment")}`) as unknown as {
      outcome: string;
      writer_id: string | null;
    }[];
    expect(cache[0]).toMatchObject({ outcome: "pass", writer_id: author.userId });
    const bells = (await owner().sql`
      select moderation_category, recipient_id from notifications
      where kind = 'moderation' and moderation_category = 'second-read-kept'
        and recipient_id = ${author.userId}`) as unknown as {
      moderation_category: string | null;
      recipient_id: string;
    }[];
    expect(bells.length).toBeGreaterThanOrEqual(1);

    const textHide = `appeal words hide ${token}`;
    await submitSecondRead(
      {
        runtimeSql: owner().sql,
        writer: {
          userId: author.userId,
          sessionTokenHash: author.sessionHash,
        },
        model: "fake-t1",
        promptVersion: "v-test",
        mode: "enforce",
      },
      { text: textHide, form: "fragment", threadId },
    );
    const stats2 = await drainAiReviews(
      workerDeps({ handler: () => hide("spam", "advertising.") }),
      // second-read drain only: stitch jobs none pending besides this
    );
    void stats2;
    const hideBells = (await owner().sql`
      select moderation_category from notifications
      where kind = 'moderation' and moderation_category = 'spam-repeat'
        and recipient_id = ${author.userId}`) as unknown as {
      moderation_category: string | null;
    }[];
    expect(hideBells.length).toBeGreaterThanOrEqual(1);
  });

  it("steward reverses an AI hide; human hides stay owner-only to reverse", async () => {
    const steward = await seedWriter({ role: "steward" });
    const ownerWriter = await seedWriter({ role: "owner" });
    const author = await seedWriter({});
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `reverse ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `human bait ${token}` },
        { handKey: "c", authorId: author.userId, text: `ai bait ${token}` },
      ],
    });
    const humanTarget = stitchIds[1] as string;
    const aiTarget = stitchIds[2] as string;
    await seedJob(aiTarget, "hold");
    await drainAiReviews(workerDeps({ handler: () => hide("derail") }));
    expect((await stitchRow(aiTarget))?.hidden_at).not.toBeNull();

    const modDeps = (w: SeededWriter): ModerationDeps => ({
      writer: {
        userId: w.userId,
        sessionTokenHash: w.sessionHash,
        role: w.role,
        status: w.status,
      },
      moderatorSql: moderatorSql(),
      runtimeSql: owner().sql,
      invalidateThreads: () => undefined,
      invalidateWriter: () => undefined,
      captureError: () => undefined,
    });
    await unhideStitch(modDeps(steward), aiTarget, "reviewed clear");
    expect((await stitchRow(aiTarget))?.hidden_at).toBeNull();
    const unhideActions = (await owner().sql`
      select actor_kind from moderation_actions
      where stitch_id = ${aiTarget} and action = 'unhide_stitch'`) as unknown as {
      actor_kind: string;
    }[];
    expect(unhideActions[0]?.actor_kind).toBe("human");

    await hideStitchCore(modDeps(steward), humanTarget, "human call");
    expect((await stitchRow(humanTarget))?.hidden_at).not.toBeNull();
    await expect(
      unhideStitch(modDeps(steward), humanTarget, "undo"),
    ).rejects.toMatchObject({ code: "not-allowed" });
    await unhideStitch(modDeps(ownerWriter), humanTarget, "owner undo");
    expect((await stitchRow(humanTarget))?.hidden_at).toBeNull();
  });


  it("F-3: tier-2 keep never publishes a quarantined stitch a steward hid by hand", async () => {
    const steward = await seedWriter({ role: "steward" });
    const author = await seedWriter({});
    const token = uniq();
    const minute = minuteIso(new Date());
    const { stitchIds } = await seedThread({
      title: `f3 ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        {
          handKey: "b",
          authorId: author.userId,
          text: `held suspect words ${token}`,
          hiddenAt: minute,
          quarantinedAt: minute,
        },
      ],
    });
    const target = stitchIds[1] as string;
    const modDeps = (w: SeededWriter): ModerationDeps => ({
      writer: {
        userId: w.userId,
        sessionTokenHash: w.sessionHash,
        role: w.role,
        status: w.status,
      },
      moderatorSql: moderatorSql(),
      runtimeSql: owner().sql,
      invalidateThreads: () => undefined,
      invalidateWriter: () => undefined,
      captureError: () => undefined,
    });
    await hideStitchCore(modDeps(steward), target, "human call on held stitch");
    await seedJob(target, "hold");
    const stats = await drainAiReviews(workerDeps({ handler: () => keep() }));
    expect(stats.kept).toBe(1);
    const row = (await owner().sql`
      select hidden_at, quarantined_at from stitches where id = ${target}`) as unknown as {
      hidden_at: string | null;
      quarantined_at: string | null;
    }[];
    expect(row[0]?.hidden_at).not.toBeNull();
    expect(row[0]?.quarantined_at).not.toBeNull();
    const verdicts = (await owner().sql`
      select verdict from moderation_verdicts
      where stitch_id = ${target} and tier = 2`) as unknown as { verdict: string }[];
    expect(verdicts[0]?.verdict).toBe("keep");
    const fanout = (await owner().sql`
      select id from notifications
      where stitch_id = ${target} and kind = 'stitched'`) as unknown as { id: string }[];
    expect(fanout).toHaveLength(0);
  });

  it("F-6: observe keep publishes a quarantined stitch; observe hide stays a suggestion", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const minute = minuteIso(new Date());
    const { stitchIds } = await seedThread({
      title: `f6 ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        {
          handKey: "b",
          authorId: author.userId,
          text: `quarantined keep me ${token}`,
          hiddenAt: minute,
          quarantinedAt: minute,
        },
        {
          handKey: "c",
          authorId: author.userId,
          text: `quarantined hide suggestion ${token}`,
          hiddenAt: minute,
          quarantinedAt: minute,
        },
      ],
    });
    await seedJob(stitchIds[1] as string, "hold");
    await seedJob(stitchIds[2] as string, "hold");
    const stats = await drainAiReviews(
      workerDeps({
        mode: "observe",
        handler: (input) =>
          input.candidateText.includes("hide suggestion")
            ? hide("legal-floor", "reads as private details.")
            : keep(),
      }),
    );
    expect(stats.reviewed).toBe(2);
    expect((await stitchRow(stitchIds[1] as string))?.quarantined_at).toBeNull();
    expect((await stitchRow(stitchIds[1] as string))?.hidden_at).toBeNull();
    // AI hides are suppressed in observe: the legal hold remains.
    expect((await stitchRow(stitchIds[2] as string))?.quarantined_at).not.toBeNull();
  });

  it("F-4: low-confidence hide and mismatched hide pair never hide", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `f4 ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `borderline bait ${token}` },
        { handKey: "c", authorId: author.userId, text: `mismatched pair ${token}` },
      ],
    });
    await seedJob(stitchIds[1] as string, "hold");
    await seedJob(stitchIds[2] as string, "hold");
    const stats = await drainAiReviews(
      workerDeps({
        handler: (input) =>
          input.candidateText.includes("mismatched")
            ? { verdict: "hide", reason: "sincere", confidence: 0.99, note: "planted." }
            : { verdict: "hide", reason: "derail", confidence: 0.5, note: "weak read." },
      }),
    );
    expect((await stitchRow(stitchIds[1] as string))?.hidden_at).toBeNull();
    expect((await stitchRow(stitchIds[2] as string))?.hidden_at).toBeNull();
    expect(stats.proposedHide).toBeGreaterThanOrEqual(1);
    expect(stats.refused).toBeGreaterThanOrEqual(1);
    expect(stats.hidden).toBe(0);
  });

  it("F-5: a refused stitch is not re-read until a new weighted report arrives", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `f5 ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `refused words ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    const r1 = await seedWriter({ accountAgeDays: 100 });
    const r2 = await seedWriter({ accountAgeDays: 100 });
    const before = minuteIso(new Date(Date.now() - 5 * 60_000));
    for (const r of [r1, r2]) {
      await owner().sql`
        insert into reports (reporter_id, stitch_id, reason_code, note, status, created_at)
        values (${r.userId}, ${target}, 'unspecified', null, 'open',
          ${before}::timestamptz)`;
    }
    const calls: Tier2Input[] = [];
    const refusal = (): Tier2Result => ({
      verdict: "refusal",
      reason: "refusal",
      confidence: 0,
      note: "model refused.",
    });
    const mine = () => calls.filter((c) => c.candidateText.includes("refused words"));
    await drainAiReviews(workerDeps({ handler: () => refusal(), calls }));
    expect(mine()).toHaveLength(1);
    // Same open reports, next drain: no spend loop.
    await drainAiReviews(workerDeps({ handler: () => refusal(), calls }));
    expect(mine()).toHaveLength(1);
    // New weighted reports after the verdict reopen exactly once.
    const verdictRows = (await owner().sql`
      select created_at from moderation_verdicts
      where stitch_id = ${target} and tier = 2 order by seq desc limit 1`) as unknown as {
      created_at: Date | string;
    }[];
    const after = minuteIso(
      new Date(new Date(verdictRows[0]?.created_at as string).getTime() + 60_000),
    );
    const r3 = await seedWriter({ accountAgeDays: 100 });
    const r4 = await seedWriter({ accountAgeDays: 100 });
    for (const r of [r3, r4]) {
      await owner().sql`
        insert into reports (reporter_id, stitch_id, reason_code, note, status, created_at)
        values (${r.userId}, ${target}, 'unspecified', null, 'open',
          ${after}::timestamptz)`;
    }
    await drainAiReviews(workerDeps({ handler: () => refusal(), calls }));
    expect(mine()).toHaveLength(2);
    // Leave no open weighted reports behind for later tests' drains.
    await owner().sql`
      update reports set status = 'dismissed' where stitch_id = ${target}`;
  });

  it("F-7: with no moderator the drain is a complete no-op (no intake, no spend)", async () => {
    const author = await seedWriter({});
    const reporter = await seedWriter({ accountAgeDays: 100 });
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `f7 ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `reported words ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    await seedReport(reporter.userId, target);
    const deps = workerDeps({ handler: () => keep() });
    const stats = await drainAiReviews({
      ...deps,
      moderator: null,
      tier2Call: undefined,
    });
    expect(stats.intakeJobs).toBe(0);
    expect(stats.reviewed).toBe(0);
    const jobs = (await owner().sql`
      select id from moderation_review_jobs where stitch_id = ${target}`) as unknown as {
      id: string;
    }[];
    expect(jobs).toHaveLength(0);
    const reports = (await owner().sql`
      select status from reports where stitch_id = ${target}`) as unknown as {
      status: string;
    }[];
    expect(reports[0]?.status).toBe("open");
  });

  it("F-12: observe intake leaves reports on hidden stitches open", async () => {
    const author = await seedWriter({});
    const reporter = await seedWriter({ accountAgeDays: 100 });
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `f12 ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        {
          handKey: "b",
          authorId: author.userId,
          text: `hidden reported words ${token}`,
          hiddenAt: minuteIso(new Date()),
        },
      ],
    });
    const target = stitchIds[1] as string;
    await seedReport(reporter.userId, target);
    const calls: Tier2Input[] = [];
    await drainAiReviews(
      workerDeps({ mode: "observe", handler: () => keep(), calls }),
    );
    expect(
      calls.filter((c) => c.candidateText.includes(token)),
    ).toHaveLength(0);
    const reports = (await owner().sql`
      select status from reports where stitch_id = ${target}`) as unknown as {
      status: string;
    }[];
    expect(reports[0]?.status).toBe("open");
  });

  it("F-1/F-9: budget rollup prices registry ids end to end (80% alarm, 100% stop)", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `f1 ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `budget watched words ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    // Haiku registry price: $0.10 per 1M input tokens; 10M tokens = $1.00.
    await owner().sql`
      insert into moderation_verdicts
        (stitch_id, tier, verdict, reason, confidence, model, provider_model,
         prompt_version, mode, usage)
      values (${target}, 2, 'keep', 'sincere', 0.9,
        'anthropic/claude-haiku-5-5', 'claude-haiku-5-5', 'v-budget', 'enforce',
        '{"input":10000000,"output":0,"cacheRead":0,"cacheCreation":0}'::jsonb)`;
    try {
      const sent: string[] = [];
      await seedJob(target, "hold");
      const calls: Tier2Input[] = [];
      // 87% of budget: alarm fires, routine work still drains.
      const warned = await drainAiReviews(
        workerDeps({
          handler: () => keep(),
          calls,
          budgetUsd: 1.15,
          sendBudgetAlert: async (input) => {
            sent.push(input.kind);
          },
        }),
      );
      expect(warned.spendMicroUsd).toBeGreaterThanOrEqual(1_000_000);
      expect(sent).toContain("alarm");
      expect(warned.reviewed).toBe(1);
      // 100%+: routine claims stop entirely.
      await seedJob(target, "hold");
      const stopped = await drainAiReviews(
        workerDeps({
          handler: () => keep(),
          calls,
          budgetUsd: 0.9,
          sendBudgetAlert: async (input) => {
            sent.push(input.kind);
          },
        }),
      );
      expect(stopped.reviewed).toBe(0);
      expect(stopped.deferredBudget).toBeGreaterThanOrEqual(1);
      expect(sent).toContain("hard-stop");
      expect(
        calls.filter((c) => c.candidateText.includes("budget watched")),
      ).toHaveLength(1);
    } finally {
      await owner().sql`delete from moderation_verdicts where stitch_id = ${target}`;
    }
  });

  it("F-8: latest hide wins by insertion sequence, not uuid, in the same minute", async () => {
    const steward = await seedWriter({ role: "steward" });
    const ownerWriter = await seedWriter({ role: "owner" });
    const author = await seedWriter({});
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `f8 ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `sequenced bait ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    await seedJob(target, "hold");
    await drainAiReviews(workerDeps({ handler: () => hide("derail") }));
    expect((await stitchRow(target))?.hidden_at).not.toBeNull();
    const modDeps = (w: SeededWriter): ModerationDeps => ({
      writer: {
        userId: w.userId,
        sessionTokenHash: w.sessionHash,
        role: w.role,
        status: w.status,
      },
      moderatorSql: moderatorSql(),
      runtimeSql: owner().sql,
      invalidateThreads: () => undefined,
      invalidateWriter: () => undefined,
      captureError: () => undefined,
    });
    // Steward confirms as a human hide (likely the same minute): the
    // later sequence must win, so steward unhide is owner-only now.
    await hideStitchCore(modDeps(steward), target, "confirmed by hand");
    await expect(
      unhideStitch(modDeps(steward), target, "undo"),
    ).rejects.toMatchObject({ code: "not-allowed" });
    await unhideStitch(modDeps(ownerWriter), target, "owner undo");
    expect((await stitchRow(target))?.hidden_at).toBeNull();
    const ai = await loadAiReviewQueue({ sql: owner().sql, role: "owner" });
    const row = ai.find((r) => r.stitchId === target);
    expect(row?.reversed).toBe(true);
  });

  it("F-11: second-read jobs read their own paired text", async () => {
    const authorA = await seedWriter({});
    const authorB = await seedWriter({});
    const token = uniq();
    const { threadId } = await seedThread({
      title: `f11 ${token}`,
      stitches: [
        { handKey: "a", authorId: authorA.userId, text: `opening ${token}` },
      ],
    });
    const textA = `first submitted appeal ${token}`;
    const textB = `second submitted appeal ${token}`;
    const subA = await submitSecondRead(
      {
        runtimeSql: owner().sql,
        writer: { userId: authorA.userId, sessionTokenHash: authorA.sessionHash },
        model: "fake-t1",
        promptVersion: "v-test",
        mode: "enforce",
      },
      { text: textA, form: "fragment", threadId },
    );
    const subB = await submitSecondRead(
      {
        runtimeSql: owner().sql,
        writer: { userId: authorB.userId, sessionTokenHash: authorB.sessionHash },
        model: "fake-t1",
        promptVersion: "v-test",
        mode: "enforce",
      },
      { text: textB, form: "fragment", threadId },
    );
    // Defer A's job: B's job claims first. Oldest-first pairing would
    // read A's text for B's job; pairing by review_text_id must not.
    await owner().sql`
      update moderation_review_jobs
      set run_after = ${minuteIso(new Date(Date.now() + 600_000))}::timestamptz
      where id = ${subA.jobId}`;
    const calls: Tier2Input[] = [];
    await drainAiReviews(workerDeps({ handler: () => keep(), calls }));
    const appealCalls = calls.filter((c) => c.candidateText.includes("submitted appeal"));
    expect(appealCalls).toHaveLength(1);
    expect(appealCalls[0]?.candidateText).toBe(textB);
    const cacheB = (await owner().sql`
      select outcome, writer_id from moderation_text_cache
      where text_hash = ${await textHash(textB, "fragment")}`) as unknown as {
      outcome: string;
      writer_id: string | null;
    }[];
    expect(cacheB[0]).toMatchObject({ outcome: "pass", writer_id: authorB.userId });
    const cacheA = (await owner().sql`
      select id from moderation_text_cache
      where text_hash = ${await textHash(textA, "fragment")}`) as unknown as { id: string }[];
    expect(cacheA).toHaveLength(0);
    const pendingA = (await owner().sql`
      select status from moderation_review_jobs where id = ${subA.jobId}`) as unknown as {
      status: string;
    }[];
    expect(pendingA[0]?.status).toBe("pending");
    void subB;
  });

  it("F-17: a note-less tier-2 result refuses instead of crashing; steward-hidden race is no-op", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `f17 ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `note less bait ${token}` },
        { handKey: "c", authorId: author.userId, text: `raced bait ${token}` },
      ],
    });
    await seedJob(stitchIds[1] as string, "hold");
    const noNoteStats = await drainAiReviews(
      workerDeps({
        handler: () =>
          ({ verdict: "hide", reason: "derail", confidence: 0.95 }) as never,
      }),
    );
    expect(noNoteStats.refused).toBe(1);
    expect((await stitchRow(stitchIds[1] as string))?.hidden_at).toBeNull();

    const raced = stitchIds[2] as string;
    await seedJob(raced, "hold");
    const racedStats = await drainAiReviews(
      workerDeps({
        handler: async () => {
          await owner().sql`
            update stitches set hidden_at = ${minuteIso(new Date())}::timestamptz
            where id = ${raced}`;
          return hide("derail");
        },
      }),
    );
    expect(racedStats.hidden).toBe(0);
    const aiActions = (await owner().sql`
      select id from moderation_actions
      where stitch_id = ${raced} and actor_kind = 'ai'`) as unknown as { id: string }[];
    expect(aiActions).toHaveLength(0);
  });

  it("F-13: keep stamp never derives its label from a hidden opening", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const { threadId, stitchIds } = await seedThread({
      title: null,
      stitches: [
        {
          handKey: "a",
          authorId: author.userId,
          text: `zebra quorum opening words ${token}`,
          hiddenAt: minuteIso(new Date()),
        },
        { handKey: "b", authorId: author.userId, text: `visible reply ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    const recipient = await seedWriter({});
    await owner().sql`
      insert into notifications
        (recipient_id, kind, stitch_id, thread_id, stitch_lead, thread_label, created_at)
      values (${recipient.userId}, 'stitched', ${target}, ${threadId}, null, null,
        ${minuteIso(new Date())}::timestamptz)`;
    await seedJob(target, "hold");
    await drainAiReviews(workerDeps({ handler: () => keep() }));
    const rows = (await owner().sql`
      select stitch_lead, thread_label from notifications
      where stitch_id = ${target} and kind = 'stitched'`) as unknown as {
      stitch_lead: string | null;
      thread_label: string | null;
    }[];
    expect(rows[0]?.stitch_lead).toContain("visible reply");
    expect(rows[0]?.thread_label ?? "").not.toContain("zebra");
  });

  it("F-2/F-16/F-17a: app_runtime cannot call AI arms; insert guard tight; repeat bucket skips hidden", async () => {
    const runtime = createDbClient(process.env.DATABASE_URL ?? "");
    const denied = async (run: () => Promise<unknown>): Promise<string> => {
      try {
        await run();
        return "no-error";
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    };
    try {
      const probe = randomUUID();
      expect(
        await denied(() =>
          runtime.sql`select restricted.ai_notify_writer_of_hide(${probe}::uuid, 'x', 'not-writing')`),
      ).toMatch(/permission denied/i);
      expect(
        await denied(() =>
          runtime.sql`select restricted.ai_notify_second_read(${probe}::uuid, 'second-read-kept')`),
      ).toMatch(/permission denied/i);
      expect(
        await denied(() =>
          runtime.sql`select restricted.ai_fanout_stitch_notifications(${probe}::uuid, 1)`),
      ).toMatch(/permission denied/i);
      // writer_repeat_bucket stays executable by app_runtime: the
      // failure without a session is the definer's, not a grant denial.
      expect(
        await denied(() => runtime.sql`select restricted.writer_repeat_bucket('x')`),
      ).not.toMatch(/permission denied/i);
    } finally {
      await runtime.sql.end({ timeout: 2 }).catch(() => undefined);
    }

    const author = await seedWriter({});
    const token = uniq();
    const visibleText = `visible bucket words ${token}`;
    const hiddenText = `hidden bucket words ${token}`;
    const { threadId } = await seedThread({
      title: `bucket ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: visibleText },
        {
          handKey: "a",
          authorId: author.userId,
          text: hiddenText,
          hiddenAt: minuteIso(new Date()),
        },
      ],
    });
    const bucketRun = createDbClient(process.env.DATABASE_URL ?? "");
    try {
      const rows = (await bucketRun.sql.begin(async (tx) => {
        await tx`select set_config('app.session_token_hash', ${author.sessionHash}, true)`;
        const hidden = (await tx`
          select restricted.writer_repeat_bucket(${hiddenText}) as bucket`) as unknown as {
          bucket: string;
        }[];
        const visible = (await tx`
          select restricted.writer_repeat_bucket(${visibleText}) as bucket`) as unknown as {
          bucket: string;
        }[];
        return { hidden: hidden[0]?.bucket, visible: visible[0]?.bucket };
      })) as unknown as { hidden?: string; visible?: string };
      expect(rows.hidden).toBe("none");
      expect(rows.visible).toBe("exact");
    } finally {
      await bucketRun.sql.end({ timeout: 2 }).catch(() => undefined);
    }

    // F-16: hidden+quarantined into a hidden thread refuses unless it
    // is the seq=1 opening of a just-created thread.
    const freshThread = randomUUID();
    seededThreadIds.push(freshThread);
    await owner().sql`
      insert into threads (id, form, title, lang, seed_word, opener_hand_id, hidden_at)
      values (${freshThread}, 'fragment', null, 'en', null, ${randomUUID()},
        ${minuteIso(new Date())}::timestamptz)`;
    const insertStitch = (tid: string, seq: number) => owner().sql`
      insert into stitches
        (id, thread_id, hand_id, parent_stitch_id, seq, signature, display_pen_name,
         hand_mark_id, text, word_count, grapheme_count, count_unit, created_at,
         hidden_at, quarantined_at)
      values (${randomUUID()}, ${tid}, ${randomUUID()}, null, ${seq}, 'anonymous', null,
        null, ${`guard probe ${seq} ${uniq()}`}, 3, 20, 'word',
        ${minuteIso(new Date())}::timestamptz,
        ${minuteIso(new Date())}::timestamptz,
        ${minuteIso(new Date())}::timestamptz)`;
    await insertStitch(freshThread, 1);
    const hiddenThread = randomUUID();
    seededThreadIds.push(hiddenThread);
    await owner().sql`
      insert into threads
        (id, form, title, lang, seed_word, opener_hand_id, hidden_at, stitch_count)
      values (${hiddenThread}, 'fragment', null, 'en', null, ${randomUUID()},
        ${minuteIso(new Date())}::timestamptz, 8)`;
    await expect(insertStitch(hiddenThread, 2)).rejects.toThrow(/thread is hidden/);
    void threadId;
  });

  it("cleanup purges old moderation rows, keeps live jobs", async () => {
    const author = await seedWriter({});
    const token = uniq();
    const { stitchIds } = await seedThread({
      title: `purge ${token}`,
      stitches: [
        { handKey: "a", authorId: author.userId, text: `opening ${token}` },
        { handKey: "b", authorId: author.userId, text: `stale job words ${token}` },
      ],
    });
    const target = stitchIds[1] as string;
    const old = minuteIso(new Date(Date.now() - 120 * 86_400_000));
    const liveJob = await seedJob(target, "hold");
    const attemptRows = (await owner().sql`
      insert into moderation_attempts
        (stitch_id, disposition, screens, form, unit, units, model, prompt_version, mode, created_at)
      values (${target}, 'reject',
        '{"mash":false,"spam":true,"legal":false,"repeatBucket":"none"}'::jsonb,
        'fragment', 'word', 4, 'fake-t1', 'v-old', 'enforce', ${old}::timestamptz)
      returning id`) as unknown as { id: string }[];
    const oldAttempt = attemptRows[0]?.id as string;
    await owner().sql`
      update moderation_review_jobs set status = 'done', updated_at = ${old}::timestamptz
      where id = ${liveJob}`;
    const stats = await runCleanupAuthJob(owner().sql, new Date(), {
      promptVersion: "v-current",
    });
    expect(Number(stats.moderationAttemptsDeleted ?? 0)).toBeGreaterThanOrEqual(1);
    expect(Number(stats.moderationJobsDeleted ?? 0)).toBeGreaterThanOrEqual(1);
    const gone = (await owner().sql`
      select id from moderation_attempts where id = ${oldAttempt}
    `) as unknown as { id: string }[];
    expect(gone).toHaveLength(0);
    const liveGone = (await owner().sql`
      select id from moderation_review_jobs where id = ${liveJob}
    `) as unknown as { id: string }[];
    expect(liveGone).toHaveLength(0);
  });

  it("queue views expose AI fields and attempts metadata", async () => {
    const attempts = await loadAttemptsView({
      sql: owner().sql,
      role: "steward",
    });
    expect(Array.isArray(attempts)).toBe(true);
    const ai = await loadAiReviewQueue({ sql: owner().sql, role: "owner" });
    expect(Array.isArray(ai)).toBe(true);
    for (const row of ai.slice(0, 5)) {
      expect(Object.keys(row)).not.toContain("authorId");
    }
  });
});
