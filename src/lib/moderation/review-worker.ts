import postgres, { type Sql } from "postgres";
import type { Mailer, SendModerationBudgetAlertInput } from "@/lib/auth/mailer-contract";
import { createResendMailer } from "@/lib/email/mailer";
import { getEnv, moderationBudgetUsdOf, moderationModeOf } from "@/lib/env";
import type { JobStats } from "@/jobs/run-job";
import {
  captureServerError,
  type ServerErrorContext,
} from "@/lib/observability";
import { truncateToMinute } from "@/lib/time";
import {
  aiDismissReports,
  aiHideStitch,
  aiPublishQuarantined,
  type SystemModerationDeps,
} from "./actions";
import {
  resolveModelEntry,
  type ModelPrice,
} from "./models";
import {
  REVIEW_BATCH_MAX,
  tier2HideEligible,
  validateTier2Result,
  type DetailedModerator,
  type ModelId,
  type ModerationCategory,
  type ModerationMode,
  type Moderator,
  type Tier1Result,
  type Tier2Input,
  type Tier2Reason,
  type Tier2Result,
  type Usage,
} from "./moderate";
import { textHash as wpTextHash } from "./deterministic";
import { PROMPT_VERSION } from "./prompts";
import {
  ageBucketForDays,
  reporterWeightForBucket,
  tierForWeight,
} from "./queue";
import { quoteLead, threadLabel } from "@/lib/notifications/bell-payload";
import { getModerationPool } from "./reveal-client";
import { createModeratorFromEnv } from "./models";

// Tier-2 review worker (plan 20, WP-D). The jobs table is the source
// of truth; cron (every minute on Pro, daily sweep + after() kick
// otherwise) and the kick are only triggers. One drain: reclaim
// stale processing, budget rollup + alarms, report-intake scan,
// then CAS-claim due jobs one at a time in priority order
// (quarantined > fail-open > second-read > hold/report > sample)
// until REVIEW_BATCH_MAX or the soft deadline. Tier-2 calls run
// through the frozen Moderator interface with injected fakes in
// tests — no live API anywhere in this module's tests. The default
// adapter prefers the registry moderator's `tier2Detailed` (serving
// model + usage for WP-B's price constants in the budget rollup) and
// falls back to plain `tier2()` for injected fakes. The exact-text
// cache key is WP-B's `textHash` (deterministic.ts) — the one hash
// publish, second-read, and this worker share.

export type Tier2CallResult = {
  result: Tier2Result;
  /** Configured registry id we called (pricing key, F-1). */
  model: string;
  /** Vendor-reported serving model id, audit only (F-1). */
  providerModel?: string | null;
  promptVersion: string;
  usage?: Usage;
};

export type ReviewWorkerDeps = {
  moderatorSql: Sql;
  moderator: Moderator | null;
  tier2Call?: (input: Tier2Input) => Promise<Tier2CallResult>;
  mode?: ModerationMode;
  modelT2?: string;
  promptVersion?: string;
  priceForModel?: (modelId: string) => ModelPrice | null;
  budgetUsd?: number | null;
  founderAlertEmail?: string | null;
  mailer?: Mailer;
  sendBudgetAlert?: (input: SendModerationBudgetAlertInput) => Promise<void>;
  now?: Date;
  deadlineMs?: number;
  batchMax?: number;
  invalidateThreads?: (ids: readonly string[]) => void;
  invalidateWriter?: (penName: string) => void;
  captureError?: (err: unknown, ctx: ServerErrorContext) => void;
};

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

export function emptyReviewStats(): JobStats {
  return {
    reviewed: 0,
    hidden: 0,
    kept: 0,
    refused: 0,
    retried: 0,
    dead: 0,
    deferredBudget: 0,
    deferredEffect: 0,
    proposedHide: 0,
    reclaimed: 0,
    intakeJobs: 0,
    reportsActioned: 0,
    budgetAlarms: 0,
    spendMicroUsd: 0,
  };
}

/** Bell category for a tier-2 hide reason (plan 20 writer copy). */
export function categoryForReason(
  reason: Tier2Reason,
  note: string,
): ModerationCategory {
  if (reason === "legal-floor") {
    const text = note.toLowerCase();
    if (/minor|sexual|child/.test(text)) return "legal-minor";
    if (/threat/.test(text)) return "legal-threat";
    if (/harass/.test(text)) return "legal-harassment";
    return "legal-dox";
  }
  if (reason === "spam" || reason === "near-duplicate") return "spam-repeat";
  if (reason === "graphic-sexual") return "graphic";
  return "not-writing";
}

/**
 * Exact-text cache key (plan 20 §Deterministic screens): WP-B's
 * `textHash` in deterministic.ts is the single implementation —
 * publish lookup, second-read keeps, and verdict cache writes all
 * key on it, so hashes agree by construction (integrator removed
 * the worker-local copy, which hashed with a different separator).
 */

export type ReportWeightSummary = {
  highestTier: string;
  weightedCount: number;
  sum: number;
};

/** Weighted report summary for intake + payload (never raw counts). */
export function summariseReports(
  reporterCreatedAts: readonly (Date | string | null)[],
  now: Date,
): ReportWeightSummary {
  let sum = 0;
  let maxWeight = 0;
  for (const createdAt of reporterCreatedAts) {
    if (createdAt === null || createdAt === undefined) continue;
    const ageDays = Math.max(
      0,
      Math.floor((now.getTime() - new Date(createdAt).getTime()) / DAY_MS),
    );
    const weight = reporterWeightForBucket(ageBucketForDays(ageDays));
    sum += weight;
    if (weight > maxWeight) maxWeight = weight;
  }
  return {
    highestTier: tierForWeight(maxWeight),
    weightedCount: Math.min(sum, 3),
    sum,
  };
}

function errName(err: unknown): string {
  return err instanceof Error ? err.name : "Error";
}

function minuteIso(date: Date): string {
  return truncateToMinute(date).toISOString();
}

function priceOf(deps: ReviewWorkerDeps, modelId: string): ModelPrice | null {
  if (deps.priceForModel) return deps.priceForModel(modelId);
  return resolveModelEntry(modelId as ModelId)?.price ?? null;
}

async function monthSpendUsd(
  deps: ReviewWorkerDeps,
  at: Date,
): Promise<{ spendUsd: number; month: string }> {
  const monthStart = new Date(
    Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1),
  );
  const month = monthStart.toISOString().slice(0, 7);
  // F-9: one indexed SQL aggregate grouped by model (a handful of
  // rows), never a full-month in-memory scan per drain. F-1: rows
  // price by the stored configured registry id (`model`).
  const rows = (await deps.moderatorSql`
    select model,
           coalesce(sum((usage ->> 'input')::bigint), 0)::float8 as input_tokens,
           coalesce(sum((usage ->> 'output')::bigint), 0)::float8 as output_tokens,
           coalesce(sum((usage ->> 'cacheRead')::bigint), 0)::float8 as cache_read_tokens,
           coalesce(sum((usage ->> 'cacheCreation')::bigint), 0)::float8 as cache_creation_tokens
    from moderation_verdicts
    where created_at >= ${minuteIso(monthStart)}::timestamptz
      and usage is not null
    group by model`) as unknown as {
    model: string;
    input_tokens: number;
    output_tokens: number;
    cache_read_tokens: number;
    cache_creation_tokens: number;
  }[];
  let spend = 0;
  for (const row of rows) {
    const price = priceOf(deps, row.model);
    if (price === null) continue;
    spend +=
      row.input_tokens * price.input +
      row.output_tokens * price.output +
      row.cache_read_tokens * price.cacheRead +
      row.cache_creation_tokens * price.cacheCreation;
  }
  return { spendUsd: spend, month };
}

async function sendBudgetAlert(
  deps: ReviewWorkerDeps,
  stats: JobStats,
  input: Omit<SendModerationBudgetAlertInput, "to">,
): Promise<void> {
  stats.budgetAlarms = (stats.budgetAlarms ?? 0) + 1;
  const to = deps.founderAlertEmail ?? null;
  const capture = deps.captureError ?? captureServerError;
  if (to === null || to === "") {
    capture(new Error("FOUNDER_ALERT_EMAIL is not configured."), {
      route: "ai-review-budget",
      code: "alert-unavailable",
    });
    return;
  }
  try {
    if (deps.sendBudgetAlert) {
      await deps.sendBudgetAlert({ ...input, to });
    } else if (deps.mailer?.sendModerationBudgetAlert) {
      await deps.mailer.sendModerationBudgetAlert({ ...input, to });
    } else {
      capture(new Error("budget alert mailer unavailable."), {
        route: "ai-review-budget",
        code: "alert-unavailable",
      });
    }
  } catch (err) {
    capture(err, { route: "ai-review-budget", code: "alert-failed" });
  }
}

type JobRow = {
  id: string;
  stitch_id: string | null;
  source: string;
  attempts: number;
  verdict_id: string | null;
  review_text_id: string | null;
};

async function reclaimStale(
  deps: ReviewWorkerDeps,
  now: Date,
): Promise<number> {
  const cutoff = minuteIso(new Date(now.getTime() - 10 * MINUTE_MS));
  const rows = (await deps.moderatorSql`
    update moderation_review_jobs
    set status = 'pending', updated_at = ${minuteIso(now)}::timestamptz
    where status = 'processing' and updated_at < ${cutoff}::timestamptz
    returning id`) as unknown as { id: string }[];
  return rows.length;
}

async function reportIntake(
  deps: ReviewWorkerDeps,
  stats: JobStats,
  now: Date,
): Promise<void> {
  const sql = deps.moderatorSql;
  const nowIso = minuteIso(now);
  const mode: ModerationMode = deps.mode ?? "observe";
  const promptVersion = deps.promptVersion ?? PROMPT_VERSION;
  const grouped = (await sql`
    select r.stitch_id as stitch_id,
           s.hidden_at as hidden_at, s.quarantined_at as quarantined_at,
           count(*)::int as report_count,
           coalesce(sum(
             case
               when u.created_at is null then 0
               when u.created_at > ${nowIso}::timestamptz - interval '8 days' then 0
               when u.created_at > ${nowIso}::timestamptz - interval '31 days' then 1
               when u.created_at > ${nowIso}::timestamptz - interval '366 days' then 2
               else 3
             end), 0)::int as weight_sum
    from reports r
    join stitches s on s.id = r.stitch_id
    left join "user" u on u.id = r.reporter_id
    where r.status = 'open' and r.stitch_id is not null
    group by r.stitch_id, s.hidden_at, s.quarantined_at`) as unknown as {
    stitch_id: string;
    hidden_at: Date | string | null;
    quarantined_at: Date | string | null;
    report_count: number;
    weight_sum: number;
  }[];
  for (const group of grouped) {
    if (group.hidden_at !== null && group.quarantined_at === null) {
      // Already hidden: no model call. Enforce actions the reports;
      // observe leaves them open for stewards (F-12: observe never
      // dispositions steward work).
      if (mode === "observe") continue;
      const rows = (await sql`
        update reports set status = 'actioned', decided_at = ${nowIso}::timestamptz
        where stitch_id = ${group.stitch_id} and status = 'open'
        returning id`) as unknown as { id: string }[];
      stats.reportsActioned = (stats.reportsActioned ?? 0) + rows.length;
      continue;
    }
    if (group.weight_sum < 1) continue;
    const live = (await sql`
      select id from moderation_review_jobs
      where stitch_id = ${group.stitch_id}
        and status in ('pending', 'processing')
      limit 1`) as unknown as { id: string }[];
    if (live.length > 0) continue;
    // F-5: at most one tier-2 read per stitch per prompt version
    // unless a NEW weighted report arrives after that read (the M5
    // 24 h rule). Refused/proposed-hide verdicts leave the old
    // reports open; without this gate every drain re-calls them.
    // Minute truncation makes same-minute arrivals indistinguishable
    // (>=), which can reopen once; the next verdict's minute then
    // blocks further loops.
    const verdictRows = (await sql`
      select created_at from moderation_verdicts
      where stitch_id = ${group.stitch_id} and tier = 2
        and prompt_version = ${promptVersion}
      order by seq desc limit 1`) as unknown as {
      created_at: Date | string;
    }[];
    const lastVerdict = verdictRows[0];
    if (lastVerdict !== undefined) {
      const lastIso = new Date(lastVerdict.created_at).toISOString();
      const newRows = (await sql`
        select coalesce(sum(
          case
            when u.created_at is null then 0
            when u.created_at > ${nowIso}::timestamptz - interval '8 days' then 0
            when u.created_at > ${nowIso}::timestamptz - interval '31 days' then 1
            when u.created_at > ${nowIso}::timestamptz - interval '366 days' then 2
            else 3
          end), 0)::int as new_weight
        from reports r
        left join "user" u on u.id = r.reporter_id
        where r.stitch_id = ${group.stitch_id} and r.status = 'open'
          and r.created_at >= ${lastIso}::timestamptz`) as unknown as {
        new_weight: number;
      }[];
      const newWeight = Number(newRows[0]?.new_weight ?? 0);
      const ageMs = now.getTime() - new Date(lastVerdict.created_at).getTime();
      const reopen =
        newWeight >= 3 || (newWeight >= 1 && ageMs > DAY_MS);
      if (!reopen) continue;
    }
    const done = (await sql`
      select id from moderation_review_jobs
      where stitch_id = ${group.stitch_id} and status = 'done'
      order by created_at desc, id desc limit 1`) as unknown as {
      id: string;
    }[];
    if (done[0] !== undefined) {
      await sql`
        update moderation_review_jobs
        set status = 'pending', source = 'report', attempts = 0,
            verdict_id = null, run_after = null, last_error_name = null,
            updated_at = ${nowIso}::timestamptz
        where id = ${done[0].id}`;
    } else {
      await sql`
        insert into moderation_review_jobs (stitch_id, source, status)
        values (${group.stitch_id}, 'report', 'pending')
        on conflict (stitch_id) where status in ('pending', 'processing')
        do nothing`;
    }
    stats.intakeJobs = (stats.intakeJobs ?? 0) + 1;
  }
}

async function claimNext(
  deps: ReviewWorkerDeps,
  hardStop: boolean,
  now: Date,
): Promise<JobRow | null> {
  const sql = deps.moderatorSql;
  const nowIso = minuteIso(now);
  const candidates = (await sql`
    select j.id as id, j.stitch_id as stitch_id, j.source as source,
           j.attempts as attempts, j.verdict_id as verdict_id,
           j.review_text_id as review_text_id
    from moderation_review_jobs j
    left join stitches s on s.id = j.stitch_id
    where j.status = 'pending'
      and (j.run_after is null or j.run_after <= ${nowIso}::timestamptz)
      and (${!hardStop} or s.quarantined_at is not null)
    order by
      case
        when s.quarantined_at is not null then 0
        when j.source = 'fail-open' then 1
        when j.source = 'second-read' then 2
        when j.source in ('hold', 'report') then 3
        else 4
      end,
      j.created_at asc, j.id asc
    limit 1`) as unknown as JobRow[];
  const candidate = candidates[0];
  if (candidate === undefined) return null;
  const claimed = (await sql`
    update moderation_review_jobs
    set status = 'processing', attempts = attempts + 1,
        updated_at = ${nowIso}::timestamptz
    where id = ${candidate.id} and status = 'pending'
    returning id, stitch_id, source, attempts, verdict_id, review_text_id`) as unknown as JobRow[];
  return claimed[0] ?? null;
}

async function insertTier2Verdict(
  deps: ReviewWorkerDeps,
  stitchId: string,
  call: Tier2CallResult,
  mode: ModerationMode,
  nullConfidence: boolean,
): Promise<string> {
  const sql = deps.moderatorSql;
  const rows = (await sql`
    insert into moderation_verdicts
      (stitch_id, tier, verdict, reason, confidence, model, provider_model, prompt_version, mode, usage)
    values (${stitchId}, 2, ${call.result.verdict}, ${call.result.reason},
      ${nullConfidence ? null : String(call.result.confidence)},
      ${call.model}, ${call.providerModel ?? null}, ${call.promptVersion}, ${mode},
      ${call.usage !== undefined ? JSON.stringify(call.usage) : null}::jsonb)
    returning id`) as unknown as { id: string }[];
  const id = rows[0]?.id;
  if (id === undefined) throw new Error("verdict insert returned no id");
  return id;
}

async function finishJob(
  deps: ReviewWorkerDeps,
  jobId: string,
  verdictId: string | null,
  now: Date,
): Promise<void> {
  await deps.moderatorSql`
    update moderation_review_jobs
    set status = 'done', verdict_id = ${verdictId},
        updated_at = ${minuteIso(now)}::timestamptz
    where id = ${jobId}`;
}

async function deferJobForRetry(
  deps: ReviewWorkerDeps,
  job: JobRow,
  errorName: string,
  now: Date,
  stats: JobStats,
): Promise<void> {
  const sql = deps.moderatorSql;
  if (job.attempts >= 3) {
    await sql`
      update moderation_review_jobs
      set status = 'dead', last_error_name = ${errorName},
          updated_at = ${minuteIso(now)}::timestamptz
      where id = ${job.id}`;
    stats.dead = (stats.dead ?? 0) + 1;
    return;
  }
  const backoffMs = job.attempts <= 1 ? MINUTE_MS : 10 * MINUTE_MS;
  await sql`
    update moderation_review_jobs
    set status = 'pending', last_error_name = ${errorName},
        run_after = ${minuteIso(new Date(now.getTime() + backoffMs))}::timestamptz,
        updated_at = ${minuteIso(now)}::timestamptz
    where id = ${job.id}`;
  stats.retried = (stats.retried ?? 0) + 1;
}

function systemDeps(
  deps: ReviewWorkerDeps,
  now: Date,
): SystemModerationDeps {
  return {
    moderatorSql: deps.moderatorSql,
    now,
    invalidateThreads: deps.invalidateThreads,
    invalidateWriter: deps.invalidateWriter,
    captureError: deps.captureError,
  };
}

type RichTier2Result = Tier2Result & {
  usage?: Usage;
  model?: string;
  providerModel?: string | null;
  promptVersion?: string;
};

async function defaultTier2Call(
  deps: ReviewWorkerDeps,
  input: Tier2Input,
): Promise<Tier2CallResult> {
  if (deps.moderator === null) throw new Error("tier-2 moderator unavailable");
  const promptVersion = deps.promptVersion ?? PROMPT_VERSION;
  // Registry moderator path: serving model + usage ride along for
  // the verdict row and WP-B's budget prices; refusal/invalid
  // already map to a refusal result inside `tier2Detailed`, and
  // transport failures throw into the retry ladder.
  const detailed = (deps.moderator as DetailedModerator).tier2Detailed;
  if (detailed) {
    const judged = await detailed.call(deps.moderator, input);
    return {
      result: judged.result,
      model: judged.model,
      providerModel: judged.providerModel ?? null,
      promptVersion,
      usage: judged.usage ?? undefined,
    };
  }
  const raw = (await deps.moderator.tier2(input)) as RichTier2Result;
  return {
    result: raw,
    // F-1: plain moderators report no registry id; fall back to the
    // configured tier-2 id (deps.modelT2), never a provider string.
    model: raw.model ?? deps.modelT2 ?? "unknown",
    providerModel: raw.providerModel ?? null,
    promptVersion: raw.promptVersion ?? promptVersion,
    usage: raw.usage,
  };
}

function validTier2Result(result: Tier2Result): boolean {
  // Closed shape, note-is-a-string, and verdict/reason pairing all
  // live in moderate.ts's validator (review fixes F-4/F-17).
  return validateTier2Result(result) !== null;
}

type StitchRowFull = {
  id: string;
  thread_id: string;
  seq: number;
  text: string;
  hand_id: string;
  hidden_at: Date | string | null;
  quarantined_at: Date | string | null;
  created_at: Date | string;
  display_pen_name: string | null;
};

async function applyKeepEffects(
  deps: ReviewWorkerDeps,
  stitch: StitchRowFull,
  reason: Tier2Reason,
  verdictId: string,
  note: string,
  now: Date,
  openReportCount: number,
): Promise<void> {
  const sql = deps.moderatorSql;
  if (stitch.quarantined_at !== null) {
    await aiPublishQuarantined(systemDeps(deps, now), {
      stitchId: stitch.id,
    });
  } else {
    // Stamp quoteless fan-out rows (held/fail-open/sampled stitches).
    const threadRows = (await sql`
      select t.title as title,
             (select o.text from stitches o
              where o.thread_id = t.id and o.seq = 1
                and o.hidden_at is null) as opening_text
      from threads t where t.id = ${stitch.thread_id} limit 1`) as unknown as {
      title: string | null;
      opening_text: string | null;
    }[];
    const label = threadLabel(
      threadRows[0]?.title ?? null,
      threadRows[0]?.opening_text ?? null,
    );
    await sql`
      update notifications
      set stitch_lead = ${quoteLead(stitch.text).text}, thread_label = ${label}
      where stitch_id = ${stitch.id} and kind = 'stitched' and stitch_lead is null`;
  }
  if (openReportCount > 0) {
    await aiDismissReports(systemDeps(deps, now), {
      stitchId: stitch.id,
      reason,
      verdictId,
      note,
    });
  }
}

async function processStitchJob(
  deps: ReviewWorkerDeps,
  job: JobRow,
  stats: JobStats,
  now: Date,
): Promise<void> {
  const sql = deps.moderatorSql;
  const mode: ModerationMode = deps.mode ?? "observe";
  const stitchId = job.stitch_id as string;
  const stitchRows = (await sql`
    select id, thread_id, seq, text, hand_id, hidden_at, quarantined_at,
           created_at, display_pen_name
    from stitches where id = ${stitchId} limit 1`) as unknown as StitchRowFull[];
  const stitch = stitchRows[0];
  if (stitch === undefined) {
    await finishJob(deps, job.id, job.verdict_id, now);
    return;
  }
  const quarantined = stitch.quarantined_at !== null;
  if (stitch.hidden_at !== null && !quarantined) {
    // Already hidden: no model call, job done. Enforce actions the
    // reports; observe leaves them for stewards (F-12).
    if (mode !== "observe") {
      const nowIso = minuteIso(now);
      const rows = (await sql`
        update reports set status = 'actioned', decided_at = ${nowIso}::timestamptz
        where stitch_id = ${stitchId} and status = 'open'
        returning id`) as unknown as { id: string }[];
      stats.reportsActioned = (stats.reportsActioned ?? 0) + rows.length;
    }
    await finishJob(deps, job.id, job.verdict_id, now);
    return;
  }

  // Effect-due job (quantised hide deferred earlier): apply the
  // stored verdict without a new model call.
  if (job.verdict_id !== null) {
    const verdictRows = (await sql`
      select verdict, reason, confidence from moderation_verdicts
      where id = ${job.verdict_id} limit 1`) as unknown as {
      verdict: string;
      reason: string;
      confidence: string | number | null;
    }[];
    const stored = verdictRows[0];
    if (stored === undefined || mode === "observe") {
      await finishJob(deps, job.id, job.verdict_id, now);
      return;
    }
    if (stored.verdict === "keep") {
      const openRows = (await sql`
        select count(*)::int as n from reports
        where stitch_id = ${stitchId} and status = 'open'`) as unknown as {
        n: number;
      }[];
      await applyKeepEffects(
        deps,
        stitch,
        stored.reason as Tier2Reason,
        job.verdict_id,
        "",
        now,
        Number(openRows[0]?.n ?? 0),
      );
      stats.kept = (stats.kept ?? 0) + 1;
    } else if (stored.verdict === "hide") {
      // F-4: a stored hide applies only if it still passes the gate.
      const eligible = tier2HideEligible({
        verdict: "hide",
        reason: stored.reason as Tier2Reason,
        confidence:
          stored.confidence === null ? 0 : Number(stored.confidence),
        note: "",
      });
      if (eligible) {
        const applied = await applyHideEffect(
          deps,
          stitch,
          stored.reason as Tier2Reason,
          job.verdict_id,
          "",
          now,
          stats,
          true,
        );
        if (applied === "hidden") stats.hidden = (stats.hidden ?? 0) + 1;
      } else {
        stats.proposedHide = (stats.proposedHide ?? 0) + 1;
      }
    }
    await finishJob(deps, job.id, job.verdict_id, now);
    return;
  }

  // Fresh tier-2 call.
  const threadRows = (await sql`
    select seq, text, hand_id from stitches
    where thread_id = ${stitch.thread_id}
      and (hidden_at is null or id = ${stitchId})
    order by seq asc`) as unknown as {
    seq: number;
    text: string;
    hand_id: string;
  }[];
  const handNumbers = new Map<string, number>();
  for (const row of threadRows) {
    if (!handNumbers.has(row.hand_id)) {
      handNumbers.set(row.hand_id, handNumbers.size + 1);
    }
  }
  const priorRows = (await sql`
    select verdict, reason, confidence from moderation_verdicts
    where stitch_id = ${stitchId} and tier = 1
      and verdict in ('pass', 'hold', 'reject')
    order by seq desc limit 1`) as unknown as {
    verdict: string;
    reason: string;
    confidence: string | number | null;
  }[];
  const prior = priorRows[0];
  const priorTier1: Tier1Result | null =
    prior === undefined
      ? null
      : {
          verdict: prior.verdict as Tier1Result["verdict"],
          reason: prior.reason as Tier1Result["reason"],
          confidence: prior.confidence === null ? 0 : Number(prior.confidence),
        };
  const reporterRows = (await sql`
    select u.created_at as reporter_created_at
    from reports r left join "user" u on u.id = r.reporter_id
    where r.stitch_id = ${stitchId} and r.status = 'open'`) as unknown as {
    reporter_created_at: Date | string | null;
  }[];
  const summary = summariseReports(
    reporterRows.map((r) => r.reporter_created_at),
    now,
  );
  const formRows = (await sql`
    select form, title from threads where id = ${stitch.thread_id} limit 1`) as unknown as {
    form: string;
    title: string | null;
  }[];
  const input: Tier2Input = {
    candidateText: stitch.text,
    thread: threadRows.map((row) => ({
      hand: handNumbers.get(row.hand_id) ?? 1,
      text: row.text,
    })),
    form: formRows[0]?.form ?? "fragment",
    priorTier1,
    reportSummary:
      reporterRows.length === 0
        ? null
        : {
            highestTier: summary.highestTier,
            weightedCount: summary.weightedCount,
          },
  };

  let call: Tier2CallResult;
  try {
    call = deps.tier2Call
      ? await deps.tier2Call(input)
      : await defaultTier2Call(deps, input);
  } catch (err) {
    await deferJobForRetry(deps, job, errName(err), now, stats);
    return;
  }
  const invalid = !validTier2Result(call.result);
  const result: Tier2Result = invalid
    ? {
        verdict: "refusal",
        reason: "refusal",
        confidence: 0,
        note: "",
      }
    : call.result;
  stats.reviewed = (stats.reviewed ?? 0) + 1;
  const effectiveCall: Tier2CallResult = invalid
    ? { result, model: call.model, promptVersion: call.promptVersion }
    : { ...call, result };

  if (mode === "observe") {
    const verdictId = await insertTier2Verdict(
      deps,
      stitchId,
      effectiveCall,
      mode,
      invalid,
    );
    if (!invalid && result.verdict === "keep" && quarantined) {
      await aiPublishQuarantined(systemDeps(deps, now), {
        stitchId: stitch.id,
      });
    }
    await finishJob(deps, job.id, verdictId, now);
    return;
  }

  if (result.verdict === "refusal") {
    const verdictId = await insertTier2Verdict(
      deps,
      stitchId,
      effectiveCall,
      mode,
      invalid,
    );
    await finishJob(deps, job.id, verdictId, now);
    stats.refused = (stats.refused ?? 0) + 1;
    return;
  }

  const verdictId = await insertTier2Verdict(
    deps,
    stitchId,
    effectiveCall,
    mode,
    false,
  );
  if (result.verdict === "keep") {
    await applyKeepEffects(
      deps,
      stitch,
      result.reason,
      verdictId,
      result.note,
      now,
      reporterRows.length,
    );
    await finishJob(deps, job.id, verdictId, now);
    stats.kept = (stats.kept ?? 0) + 1;
    return;
  }
  // hide — F-4 gate: confidence floor + hide-eligible reason, else
  // the verdict stands as a steward suggestion (proposed-hide).
  if (!tier2HideEligible(result)) {
    await finishJob(deps, job.id, verdictId, now);
    stats.proposedHide = (stats.proposedHide ?? 0) + 1;
    return;
  }
  const applied = await applyHideEffect(
    deps,
    stitch,
    result.reason,
    verdictId,
    result.note,
    now,
    stats,
    false,
  );
  if (applied === "hidden") stats.hidden = (stats.hidden ?? 0) + 1;
  if (applied === "deferred") {
    // Quantised: verdict recorded, job back to pending with the
    // eligible minute; a later drain applies it without a call.
    const eligible = minuteIso(
      new Date(
        truncateToMinute(new Date(stitch.created_at)).getTime() +
          2 * MINUTE_MS,
      ),
    );
    await sql`
      update moderation_review_jobs
      set status = 'pending', verdict_id = ${verdictId},
          run_after = ${eligible}::timestamptz,
          updated_at = ${minuteIso(now)}::timestamptz
      where id = ${job.id}`;
    return;
  }
  await finishJob(deps, job.id, verdictId, now);
}

/**
 * Returns "hidden", "noop" (already hidden by a steward; job
 * completes), "proposed" (reply-aware deferral, job completes),
 * or "deferred" (quantisation window still open; caller re-queues).
 */
async function applyHideEffect(
  deps: ReviewWorkerDeps,
  stitch: StitchRowFull,
  reason: Tier2Reason,
  verdictId: string,
  note: string,
  now: Date,
  stats: JobStats,
  isEffectDue: boolean,
): Promise<"hidden" | "noop" | "proposed" | "deferred"> {
  const sql = deps.moderatorSql;
  const quarantined = stitch.quarantined_at !== null;
  if (reason !== "legal-floor") {
    const replyRows = (await sql`
      select 1 as hit from stitches
      where thread_id = ${stitch.thread_id} and seq > ${stitch.seq}
        and hidden_at is null
      limit 1`) as unknown as { hit: number }[];
    if (replyRows.length > 0) {
      stats.proposedHide = (stats.proposedHide ?? 0) + 1;
      return "proposed";
    }
  }
  if (!quarantined && !isEffectDue) {
    const eligibleAt =
      truncateToMinute(new Date(stitch.created_at)).getTime() + 2 * MINUTE_MS;
    if (now.getTime() < eligibleAt) {
      stats.deferredEffect = (stats.deferredEffect ?? 0) + 1;
      return "deferred";
    }
  }
  const hideResult = await aiHideStitch(systemDeps(deps, now), {
    stitchId: stitch.id,
    reason,
    verdictId,
    category: categoryForReason(reason, note),
    note,
  });
  // F-17: a no-op (steward hid it after our load) is not a hide —
  // the job finishes without inflating hidden stats.
  return hideResult.applied ? "hidden" : "noop";
}

type ReviewTextRow = {
  id: string;
  text: string;
  form: string;
  writer_id: string;
  attempt_id: string;
  attempt_stitch_id: string | null;
  screens: Record<string, unknown>;
};

async function markReviewTextDone(
  deps: ReviewWorkerDeps,
  attemptId: string,
  outcome: string,
): Promise<void> {
  await deps.moderatorSql`
    update moderation_attempts
    set screens = screens || ${JSON.stringify({
      secondReadDone: true,
      secondReadOutcome: outcome,
    })}::jsonb
    where id = ${attemptId}`;
}

async function processSecondReadJob(
  deps: ReviewWorkerDeps,
  job: JobRow,
  stats: JobStats,
  now: Date,
): Promise<void> {
  const sql = deps.moderatorSql;
  const mode: ModerationMode = deps.mode ?? "observe";
  // F-11: the job names its text (review_text_id) — never pair by
  // oldest-unprocessed order across writers.
  if (job.review_text_id === null) {
    await finishJob(deps, job.id, null, now);
    return;
  }
  const textRows = (await sql`
    select rt.id as id, rt.text as text, rt.form as form,
           rt.writer_id as writer_id, a.id as attempt_id,
           a.stitch_id as attempt_stitch_id, a.screens as screens
    from moderation_review_texts rt
    join moderation_attempts a on a.id = rt.attempt_id
    where rt.id = ${job.review_text_id} limit 1`) as unknown as ReviewTextRow[];
  const reviewText = textRows[0];
  if (reviewText === undefined) {
    await finishJob(deps, job.id, null, now);
    return;
  }
  // Crash retry after disposition: effects already landed (cache
  // insert is idempotent, the done marker precedes the notice), so
  // a retry only finishes the job — no second call, no second bell.
  if (reviewText.screens.secondReadDone === true) {
    await finishJob(deps, job.id, null, now);
    return;
  }
  const threadIdRaw = reviewText.screens.secondReadThreadId;
  const threadId =
    typeof threadIdRaw === "string" && threadIdRaw !== "" ? threadIdRaw : null;
  let thread: Tier2Input["thread"] = [];
  if (threadId !== null) {
    const rows = (await sql`
      select text, hand_id from stitches
      where thread_id = ${threadId} and hidden_at is null
      order by seq asc`) as unknown as { text: string; hand_id: string }[];
    const handNumbers = new Map<string, number>();
    for (const row of rows) {
      if (!handNumbers.has(row.hand_id)) {
        handNumbers.set(row.hand_id, handNumbers.size + 1);
      }
    }
    thread = rows.map((row) => ({
      hand: handNumbers.get(row.hand_id) ?? 1,
      text: row.text,
    }));
  }
  const input: Tier2Input = {
    candidateText: reviewText.text,
    thread,
    form: reviewText.form,
    priorTier1: null,
    reportSummary: null,
  };
  let call: Tier2CallResult;
  try {
    call = deps.tier2Call
      ? await deps.tier2Call(input)
      : await defaultTier2Call(deps, input);
  } catch (err) {
    if (job.attempts >= 3) {
      await markReviewTextDone(deps, reviewText.attempt_id, "dead");
    }
    await deferJobForRetry(deps, job, errName(err), now, stats);
    return;
  }
  const invalid = !validTier2Result(call.result);
  const result: Tier2Result = invalid
    ? { verdict: "refusal", reason: "refusal", confidence: 0, note: "" }
    : call.result;
  stats.reviewed = (stats.reviewed ?? 0) + 1;

  if (result.verdict === "refusal") {
    await markReviewTextDone(deps, reviewText.attempt_id, "refusal");
    await finishJob(deps, job.id, null, now);
    stats.refused = (stats.refused ?? 0) + 1;
    return;
  }
  if (result.verdict === "keep") {
    await sql`
      insert into moderation_text_cache
        (text_hash, form, scope, writer_id, outcome, reason, prompt_version)
      values (${await wpTextHash(reviewText.text, reviewText.form)}, ${reviewText.form},
        'writer', ${reviewText.writer_id}, 'pass', ${result.reason},
        ${call.promptVersion})
      on conflict (text_hash, form, writer_id) where scope = 'writer'
      do nothing`;
    await markReviewTextDone(deps, reviewText.attempt_id, "keep");
    if (mode === "enforce") {
      await sql`
        select restricted.ai_notify_second_read(
          ${reviewText.id}::uuid, 'second-read-kept')`;
    }
    await finishJob(deps, job.id, null, now);
    stats.kept = (stats.kept ?? 0) + 1;
    return;
  }
  // hide — F-4 gate: an ineligible hide (low confidence or wrong
  // reason) sends no notice; the steward queue carries the refusal.
  if (!tier2HideEligible(result)) {
    await markReviewTextDone(deps, reviewText.attempt_id, "refused");
    await finishJob(deps, job.id, null, now);
    stats.refused = (stats.refused ?? 0) + 1;
    return;
  }
  // hide: category notice when the attempt names a thread stitch
  // (the definer resolves through it); otherwise no bell row can
  // be written in v1 (notifications require a thread).
  await markReviewTextDone(deps, reviewText.attempt_id, "hide");
  if (mode === "enforce") {
    await sql`
      select restricted.ai_notify_second_read(
        ${reviewText.id}::uuid, ${categoryForReason(result.reason, result.note)})`;
  }
  await finishJob(deps, job.id, null, now);
}

/**
 * One tier-2 drain (plan 20 §Tier-2 worker). Caller holds the
 * advisory lock (cron via runJob; kick via kickAiReview). Returns
 * counts-only stats for job_runs.
 */
export async function drainAiReviews(
  deps: ReviewWorkerDeps,
): Promise<JobStats> {
  const stats = emptyReviewStats();
  const now = deps.now ?? new Date();
  const deadlineMs = deps.deadlineMs ?? 50_000;
  const batchMax = deps.batchMax ?? REVIEW_BATCH_MAX;
  const realStart = Date.now();

  // F-7: unset MODERATION_MODEL_T1 builds no moderator (see
  // createModeratorFromEnv); the whole drain then stays off.
  if (deps.moderator === null && deps.tier2Call === undefined) {
    return stats;
  }

  stats.reclaimed = await reclaimStale(deps, now);

  const { spendUsd, month } = await monthSpendUsd(deps, now);
  stats.spendMicroUsd = Math.round(spendUsd * 1_000_000);
  const budgetUsd = deps.budgetUsd ?? null;
  const hardStop =
    budgetUsd !== null && budgetUsd > 0 && spendUsd >= budgetUsd;
  if (budgetUsd !== null && budgetUsd > 0 && spendUsd >= budgetUsd * 0.8) {
    await sendBudgetAlert(deps, stats, {
      kind: "alarm",
      spendUsd,
      budgetUsd,
      month,
      at: now,
      dedupeScope: month,
    });
  }
  if (hardStop) {
    await sendBudgetAlert(deps, stats, {
      kind: "hard-stop",
      spendUsd,
      budgetUsd,
      month,
      at: now,
      dedupeScope: month,
    });
    const deferred = (await deps.moderatorSql`
      select count(*)::int as n from moderation_review_jobs j
      left join stitches s on s.id = j.stitch_id
      where j.status = 'pending'
        and (j.run_after is null
             or j.run_after <= ${minuteIso(now)}::timestamptz)
        and s.quarantined_at is null`) as unknown as { n: number }[];
    stats.deferredBudget = Number(deferred[0]?.n ?? 0);
  }

  // Holds-rate tripwire over the rolling hour (M6).
  const hourAgo = minuteIso(new Date(now.getTime() - 60 * MINUTE_MS));
  const holdRows = (await deps.moderatorSql`
    select count(*)::int as total,
           count(*) filter (where disposition = 'hold')::int as holds
    from moderation_attempts
    where created_at >= ${hourAgo}::timestamptz`) as unknown as {
    total: number;
    holds: number;
  }[];
  const total = Number(holdRows[0]?.total ?? 0);
  const holds = Number(holdRows[0]?.holds ?? 0);
  if (total >= 50 && holds / total > 0.1) {
    const hourBucket = hourAgo.slice(0, 13);
    await sendBudgetAlert(deps, stats, {
      kind: "holds-tripwire",
      spendUsd,
      budgetUsd,
      month,
      at: now,
      dedupeScope: `${month}:${hourBucket}`,
    });
  }

  await reportIntake(deps, stats, now);

  let claimed = 0;
  let guard = 0;
  while (claimed < batchMax && guard < batchMax * 3 + 3) {
    guard += 1;
    if (Date.now() - realStart >= deadlineMs) break;
    const job = await claimNext(deps, hardStop, now);
    if (job === null) break;
    claimed += 1;
    try {
      if (job.source === "second-read") {
        await processSecondReadJob(deps, job, stats, now);
      } else {
        await processStitchJob(deps, job, stats, now);
      }
    } catch (err) {
      // One bad job never stalls the drain; bookkeeping falls back
      // to the retry ladder (attempts already incremented at claim).
      (deps.captureError ?? captureServerError)(err, {
        route: "ai-review-job",
      });
      await deferJobForRetry(deps, job, errName(err), now, stats).catch(
        () => undefined,
      );
    }
  }
  return stats;
}

/** Env-built worker deps on a caller-supplied moderator client. */
export function reviewWorkerDepsFromEnv(sql: Sql): ReviewWorkerDeps {
  const env = getEnv();
  return {
    moderatorSql: sql,
    moderator: createModeratorFromEnv(env),
    promptVersion: PROMPT_VERSION,
    mode: moderationModeOf(env),
    modelT2: env.MODERATION_MODEL_T2,
    budgetUsd: moderationBudgetUsdOf(env),
    founderAlertEmail: env.FOUNDER_ALERT_EMAIL ?? null,
    mailer: createResendMailer(),
  };
}

/** Dedicated moderator client for the cron route (max: 1, advisory-lock safe). */
export function dedicatedModeratorClient(): Sql {
  const url = getEnv().MODERATOR_DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      "MODERATOR_DATABASE_URL is required. Set it in your environment (see .env.example).",
    );
  }
  return postgres(url, {
    prepare: false,
    max: 1,
    connect_timeout: 10,
    idle_timeout: 20,
  });
}

async function runKickedDrain(partial?: Partial<ReviewWorkerDeps>): Promise<void> {
  const sql = partial?.moderatorSql ?? getModerationPool();
  const deps: ReviewWorkerDeps = {
    moderatorSql: sql,
    moderator: partial?.moderator ?? createModeratorFromEnv(getEnv()),
    tier2Call: partial?.tier2Call,
    mode: partial?.mode ?? moderationModeOf(getEnv()),
    modelT2: partial?.modelT2 ?? getEnv().MODERATION_MODEL_T2,
    promptVersion: partial?.promptVersion ?? PROMPT_VERSION,
    priceForModel: partial?.priceForModel,
    budgetUsd: partial?.budgetUsd ?? moderationBudgetUsdOf(getEnv()),
    founderAlertEmail:
      partial?.founderAlertEmail ?? getEnv().FOUNDER_ALERT_EMAIL ?? null,
    mailer: partial?.mailer,
    sendBudgetAlert: partial?.sendBudgetAlert,
    now: partial?.now,
    deadlineMs: partial?.deadlineMs,
    batchMax: partial?.batchMax,
    invalidateThreads: partial?.invalidateThreads,
    invalidateWriter: partial?.invalidateWriter,
    captureError: partial?.captureError,
  };
  const locked = (await sql`
    select pg_try_advisory_lock(hashtext('ai-review')) as locked`) as unknown as {
    locked: boolean;
  }[];
  if (!locked[0]?.locked) return;
  try {
    await drainAiReviews(deps);
  } catch (err) {
    (deps.captureError ?? captureServerError)(err, { route: "ai-review-kick" });
  } finally {
    await sql`
      select pg_advisory_unlock(hashtext('ai-review'))`.catch(() => undefined);
  }
}

/**
 * Best-effort after() wake-up for tier 2 (plan 20 M5). Verified
 * against installed Next 16 docs: `after` is stable, runs after the
 * response in the same process, is not retried, and stops at
 * maxDuration — sound as an optimisation over the durable queue,
 * never as the mechanism. Outside a request scope (tests, scripts)
 * the kick is skipped silently; cron carries the queue.
 */
export async function kickAiReview(
  deps?: Partial<ReviewWorkerDeps>,
): Promise<void> {
  try {
    const { after } = await import("next/server");
    after(async () => {
      await runKickedDrain(deps);
    });
  } catch {
    // No request scope: cron alone carries the queue.
  }
}
