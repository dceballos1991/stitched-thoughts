import type { Sql } from "postgres";
import { StitchedError } from "@/data/errors";
import { truncateToMinute } from "@/lib/time";

// Steward moderation queue (plan 10, D-08/D-31). Open reports grouped
// by stitch, weighted by reporter account age so a Sybil burst of new
// accounts cannot outrank one established report. The steward DTO is
// exactly the seven fields below: no author id, no email, no reporter
// identity, no report note ever leaves this module toward a steward
// (reporter identity is owner-only, in actions.ts getReportReporters).

export type WeightTier = "new" | "established" | "trusted";

export type ReporterAgeBucket = "0-7d" | "8-30d" | "31-365d" | "365d+";

export type AiTier1Summary = {
  verdict: string;
  reason: string | null;
  disposition: string;
} | null;

export type AiTier2Summary = {
  verdict: string;
  reason: string;
  confidenceBucket: "high" | "medium";
  note: string | null;
} | null;

export type ReviewState =
  | "none"
  | "pending"
  | "processing"
  | "done"
  | "dead"
  | "refused"
  | "proposed-hide"
  | "quarantined";

export type QueueRow = {
  stitchId: string;
  stitchText: string;
  threadTitle: string | null;
  signature: string;
  reportCount: number;
  weightTier: WeightTier;
  reporterAgeBucket: ReporterAgeBucket;
  oldestAt: string;
  // AI fields (plan 20): joined moderator-side; null/none defaults
  // for stitches the AI has never touched.
  tier1: AiTier1Summary;
  tier2: AiTier2Summary;
  reviewState: ReviewState;
  reversed: boolean;
  aiHidden: boolean;
  mode: string | null;
};

/** Stewards see the bucket, never raw confidence (plan 20). */
export function confidenceBucketOf(
  confidence: number | string | null,
): "high" | "medium" {
  if (confidence === null) return "medium";
  const value = typeof confidence === "string" ? Number(confidence) : confidence;
  return Number.isFinite(value) && value >= 0.9 ? "high" : "medium";
}

export function reviewStateOf(input: {
  quarantined: boolean;
  jobStatus: string | null;
  tier2Verdict: string | null;
  hidden: boolean;
}): ReviewState {
  if (input.quarantined) return "quarantined";
  if (input.jobStatus === "pending" || input.jobStatus === "processing") {
    return input.jobStatus;
  }
  if (input.jobStatus === "dead") return "dead";
  if (input.tier2Verdict === "hide" && !input.hidden) return "proposed-hide";
  if (input.tier2Verdict === "refusal") return "refused";
  if (input.tier2Verdict !== null) return "done";
  return "none";
}

/** One open report joined to its stitch and reporter account age. */
export type RawOpenReport = {
  stitchId: string;
  stitchText: string;
  threadTitle: string | null;
  signature: string;
  reporterCreatedAt: Date | string | null;
  reportCreatedAt: Date | string;
};

const DAY_MS = 24 * 60 * 60 * 1000;

export function ageBucketForDays(ageDays: number): ReporterAgeBucket {
  if (ageDays <= 7) return "0-7d";
  if (ageDays <= 30) return "8-30d";
  if (ageDays <= 365) return "31-365d";
  return "365d+";
}

/** D-08: new accounts weigh ~0, so Sybil bursts stay tier `new`. */
export function reporterWeightForBucket(bucket: ReporterAgeBucket): number {
  switch (bucket) {
    case "0-7d":
      return 0;
    case "8-30d":
      return 1;
    case "31-365d":
      return 2;
    case "365d+":
      return 3;
  }
}

export function tierForWeight(weight: number): WeightTier {
  if (weight <= 0) return "new";
  if (weight <= 2) return "established";
  return "trusted";
}

function ageDaysAt(createdAt: Date | string | null, now: Date): number {
  if (createdAt === null) return 0;
  const ms = now.getTime() - new Date(createdAt).getTime();
  return Math.max(0, Math.floor(ms / DAY_MS));
}

/**
 * Group raw open reports into steward DTO rows: Σ reporter weights,
 * the bucket of the highest-weight reporter (ties to the oldest
 * account), oldest report first within a weight. Pure; the loader
 * below is the only DB touch.
 */
export function buildQueueRows(
  raw: readonly RawOpenReport[],
  now: Date,
): QueueRow[] {
  type Group = {
    row: QueueRow;
    weight: number;
    bestWeight: number;
    bestAgeDays: number;
  };
  const groups = new Map<string, Group>();
  for (const report of raw) {
    const ageDays = ageDaysAt(report.reporterCreatedAt, now);
    const bucket = ageBucketForDays(ageDays);
    const weight = reporterWeightForBucket(bucket);
    const oldestAt = truncateToMinute(new Date(report.reportCreatedAt)).toISOString();
    const existing = groups.get(report.stitchId);
    if (!existing) {
      groups.set(report.stitchId, {
        row: {
          stitchId: report.stitchId,
          stitchText: report.stitchText,
          threadTitle: report.threadTitle,
          signature: report.signature,
          reportCount: 1,
          weightTier: tierForWeight(weight),
          reporterAgeBucket: bucket,
          oldestAt,
          tier1: null,
          tier2: null,
          reviewState: "none",
          reversed: false,
          aiHidden: false,
          mode: null,
        },
        weight,
        bestWeight: weight,
        bestAgeDays: ageDays,
      });
      continue;
    }
    existing.weight += weight;
    existing.row.reportCount += 1;
    existing.row.weightTier = tierForWeight(existing.weight);
    if (
      weight > existing.bestWeight ||
      (weight === existing.bestWeight && ageDays > existing.bestAgeDays)
    ) {
      existing.bestWeight = weight;
      existing.bestAgeDays = ageDays;
      existing.row.reporterAgeBucket = bucket;
    }
    if (oldestAt < existing.row.oldestAt) {
      existing.row.oldestAt = oldestAt;
    }
  }
  return [...groups.values()]
    .sort((a, b) => {
      if (b.weight !== a.weight) return b.weight - a.weight;
      if (a.row.oldestAt !== b.row.oldestAt) {
        return a.row.oldestAt < b.row.oldestAt ? -1 : 1;
      }
      return a.row.stitchId < b.row.stitchId
        ? -1
        : a.row.stitchId > b.row.stitchId
          ? 1
          : 0;
    })
    .map((group) => group.row);
}

export type QueueDeps = {
  sql: Sql;
  /** Moderator-login client for AI joins; enrichment is skipped without it. */
  moderatorSql?: Sql;
  /** Fresh caller role (requireWriter re-read); steward|owner only. */
  role: string;
  now?: Date;
};

export type AiQueueDeps = {
  sql: Sql;
  role: string;
  now?: Date;
};

type AiEnrichment = {
  tier1: AiTier1Summary;
  tier2: AiTier2Summary;
  reviewState: ReviewState;
  reversed: boolean;
  aiHidden: boolean;
  mode: string | null;
};

function noteFromReasonInternal(
  reasonInternal: string | null,
  reason: string,
): string | null {
  if (reasonInternal === null) return null;
  const prefix = `ai:${reason}`;
  if (!reasonInternal.startsWith(prefix)) return null;
  const rest = reasonInternal.slice(prefix.length).trim();
  return rest === "" ? null : rest;
}

/**
 * Join AI summaries onto queue rows, moderator-side (plan 20):
 * latest attempt/verdict/job/action per stitch, batched. Pure
 * merge over fetched maps; the loader below is the only DB touch.
 */
export async function enrichQueueRows(
  moderatorSql: Sql,
  rows: QueueRow[],
): Promise<QueueRow[]> {
  if (rows.length === 0) return rows;
  const ids = rows.map((row) => row.stitchId);
  const attempts = (await moderatorSql`
    select distinct on (stitch_id) stitch_id, disposition, verdict, reason, mode
    from moderation_attempts
    where stitch_id = any(${ids})
    order by stitch_id, created_at desc, id desc`) as unknown as {
    stitch_id: string;
    disposition: string;
    verdict: string | null;
    reason: string | null;
    mode: string;
  }[];
  const verdicts = (await moderatorSql`
    select distinct on (stitch_id, tier) stitch_id, tier, verdict, reason, confidence, mode
    from moderation_verdicts
    where stitch_id = any(${ids})
    order by stitch_id, tier, seq desc`) as unknown as {
    stitch_id: string;
    tier: number;
    verdict: string;
    reason: string;
    confidence: string | number | null;
    mode: string;
  }[];
  const jobs = (await moderatorSql`
    select distinct on (stitch_id) stitch_id, status
    from moderation_review_jobs
    where stitch_id = any(${ids})
    order by stitch_id, created_at desc, id desc`) as unknown as {
    stitch_id: string;
    status: string;
  }[];
  const stitchFlags = (await moderatorSql`
    select id, hidden_at, quarantined_at from stitches
    where id = any(${ids})`) as unknown as {
    id: string;
    hidden_at: Date | string | null;
    quarantined_at: Date | string | null;
  }[];
  const actions = (await moderatorSql`
    select s.id as stitch_id, a.action as action, a.actor_kind as actor_kind,
           a.reason_internal as reason_internal, a.created_at as created_at,
           a.seq as seq
    from moderation_actions a
    join stitches s
      on s.id = a.stitch_id
      or (a.action in ('hide_thread', 'unhide_thread')
          and a.thread_id = s.thread_id and s.seq = 1)
    where s.id = any(${ids})
      and a.action in ('hide_stitch', 'hide_thread', 'unhide_stitch', 'dismiss')
    order by s.id, a.seq desc`) as unknown as {
    stitch_id: string;
    action: string;
    actor_kind: string;
    reason_internal: string;
    created_at: Date | string;
    seq: number;
  }[];

  const attemptById = new Map(attempts.map((a) => [a.stitch_id, a]));
  const tier1ById = new Map(
    verdicts.filter((v) => v.tier === 1).map((v) => [v.stitch_id, v]),
  );
  const tier2ById = new Map(
    verdicts.filter((v) => v.tier === 2).map((v) => [v.stitch_id, v]),
  );
  const jobById = new Map(jobs.map((j) => [j.stitch_id, j]));
  const flagsById = new Map(stitchFlags.map((s) => [s.id, s]));
  const actionsById = new Map<string, typeof actions>();
  for (const action of actions) {
    const list = actionsById.get(action.stitch_id) ?? [];
    list.push(action);
    actionsById.set(action.stitch_id, list);
  }

  const enrichmentFor = (stitchId: string): AiEnrichment => {
    const attempt = attemptById.get(stitchId);
    const tier1Verdict = tier1ById.get(stitchId);
    const tier2Verdict = tier2ById.get(stitchId);
    const job = jobById.get(stitchId);
    const flags = flagsById.get(stitchId);
    const stitchActions = actionsById.get(stitchId) ?? [];
    const hideActions = stitchActions.filter(
      (a) => a.action === "hide_stitch" || a.action === "hide_thread",
    );
    const latestHide = hideActions[0];
    // F-8: reversal order is the monotonic seq, never minute-tied
    // timestamps or uuid order.
    const unhideAfterHide =
      latestHide !== undefined &&
      stitchActions.some(
        (a) => a.action === "unhide_stitch" && a.seq > latestHide.seq,
      );
    const latestAiAction = stitchActions.find(
      (a) => a.actor_kind === "ai",
    );
    const tier1: AiTier1Summary =
      attempt !== undefined
        ? {
            verdict: attempt.verdict ?? attempt.disposition,
            reason: attempt.reason,
            disposition: attempt.disposition,
          }
        : tier1Verdict !== undefined
          ? {
              verdict: tier1Verdict.verdict,
              reason: tier1Verdict.reason,
              disposition: tier1Verdict.verdict,
            }
          : null;
    const tier2: AiTier2Summary =
      tier2Verdict !== undefined
        ? {
            verdict: tier2Verdict.verdict,
            reason: tier2Verdict.reason,
            confidenceBucket: confidenceBucketOf(tier2Verdict.confidence),
            note:
              latestAiAction !== undefined
                ? noteFromReasonInternal(
                    latestAiAction.reason_internal,
                    tier2Verdict.reason,
                  )
                : null,
          }
        : null;
    return {
      tier1,
      tier2,
      reviewState: reviewStateOf({
        quarantined: flags?.quarantined_at != null,
        jobStatus: job?.status ?? null,
        tier2Verdict: tier2Verdict?.verdict ?? null,
        hidden: flags?.hidden_at != null,
      }),
      reversed: unhideAfterHide,
      aiHidden:
        latestHide?.actor_kind === "ai" && flags?.hidden_at != null,
      mode: tier2Verdict?.mode ?? tier1Verdict?.mode ?? attempt?.mode ?? null,
    };
  };

  return rows.map((row) => ({ ...row, ...enrichmentFor(row.stitchId) }));
}

type QueueSqlRow = {
  stitch_id: string;
  stitch_text: string;
  thread_title: string | null;
  signature: string;
  reporter_created_at: Date | string | null;
  report_created_at: Date | string;
};

/**
 * Load the steward queue under the runtime login (SELECT grants on
 * reports/stitches/threads/user.created_at suffice; no restricted
 * schema is touched). Role is re-checked here before any query.
 */
export async function loadQueue(deps: QueueDeps): Promise<QueueRow[]> {
  if (deps.role !== "steward" && deps.role !== "owner") {
    throw new StitchedError("not-allowed");
  }
  const rows = (await deps.sql`
    select r.stitch_id as stitch_id,
           s.text as stitch_text,
           t.title as thread_title,
           s.signature as signature,
           u.created_at as reporter_created_at,
           r.created_at as report_created_at
    from reports r
    join stitches s on s.id = r.stitch_id
    join threads t on t.id = s.thread_id
    left join "user" u on u.id = r.reporter_id
    where r.status = 'open' and r.stitch_id is not null
  `) as unknown as QueueSqlRow[];
  const built = buildQueueRows(
    rows.map((row) => ({
      stitchId: row.stitch_id,
      stitchText: row.stitch_text,
      threadTitle: row.thread_title,
      signature: row.signature,
      reporterCreatedAt: row.reporter_created_at,
      reportCreatedAt: row.report_created_at,
    })),
    deps.now ?? new Date(),
  );
  return deps.moderatorSql !== undefined
    ? enrichQueueRows(deps.moderatorSql, built)
    : built;
}

export type AiQueueRow = {
  stitchId: string;
  stitchText: string;
  threadTitle: string | null;
  signature: string;
  quarantined: boolean;
  tier1: AiTier1Summary;
  tier2: AiTier2Summary;
  reviewState: ReviewState;
  reversed: boolean;
  aiHidden: boolean;
  mode: string | null;
  stitchCreatedAt: string;
};

/**
 * "AI reviewed" view (plan 20): stitches with a tier-2 verdict, a
 * live job, or a quarantine — quarantines first (urgent), then
 * newest tier-2 verdicts. Moderator-login read; steward|owner only.
 * Ordering is computed in SQL over the candidate union, enrichment
 * joins the summaries in memory.
 */
export async function loadAiReviewQueue(
  deps: AiQueueDeps,
): Promise<AiQueueRow[]> {
  if (deps.role !== "steward" && deps.role !== "owner") {
    throw new StitchedError("not-allowed");
  }
  const rows = (await deps.sql`
    select s.id as stitch_id, s.text as stitch_text, t.title as thread_title,
           s.signature as signature, s.quarantined_at as quarantined_at,
           s.created_at as stitch_created_at,
           (select max(v.created_at) from moderation_verdicts v
            where v.stitch_id = s.id and v.tier = 2) as tier2_at
    from stitches s
    join threads t on t.id = s.thread_id
    where s.quarantined_at is not null
       or exists (select 1 from moderation_verdicts v
                  where v.stitch_id = s.id and v.tier = 2)
       or exists (select 1 from moderation_review_jobs j
                  where j.stitch_id = s.id
                    and j.status in ('pending', 'processing'))
    order by (s.quarantined_at is not null) desc, tier2_at desc nulls last,
             s.created_at desc
    limit 100`) as unknown as {
    stitch_id: string;
    stitch_text: string;
    thread_title: string | null;
    signature: string;
    quarantined_at: Date | string | null;
    stitch_created_at: Date | string;
    tier2_at: Date | string | null;
  }[];
  const base: QueueRow[] = rows.map((row) => ({
    stitchId: row.stitch_id,
    stitchText: row.stitch_text,
    threadTitle: row.thread_title,
    signature: row.signature,
    reportCount: 0,
    weightTier: "new",
    reporterAgeBucket: "0-7d",
    oldestAt: truncateToMinute(new Date(row.stitch_created_at)).toISOString(),
    tier1: null,
    tier2: null,
    reviewState: "none",
    reversed: false,
    aiHidden: false,
    mode: null,
  }));
  const enriched = await enrichQueueRows(deps.sql, base);
  const byId = new Map(enriched.map((row) => [row.stitchId, row]));
  return rows.map((row) => {
    const summary = byId.get(row.stitch_id);
    return {
      stitchId: row.stitch_id,
      stitchText: row.stitch_text,
      threadTitle: row.thread_title,
      signature: row.signature,
      quarantined: row.quarantined_at !== null,
      tier1: summary?.tier1 ?? null,
      tier2: summary?.tier2 ?? null,
      reviewState: summary?.reviewState ?? "none",
      reversed: summary?.reversed ?? false,
      aiHidden: summary?.aiHidden ?? false,
      mode: summary?.mode ?? null,
      stitchCreatedAt: truncateToMinute(
        new Date(row.stitch_created_at),
      ).toISOString(),
    };
  });
}

export type AttemptViewRow = {
  id: string;
  disposition: string;
  reason: string | null;
  confidenceBucket: "high" | "medium";
  screens: Record<string, unknown>;
  form: string;
  unit: string;
  units: number;
  promptVersion: string;
  mode: string;
  createdAt: string;
};

/**
 * "Attempts" view (plan 20): terminal rejects and over-cap attempts,
 * metadata only — there is no text to show. Newest first.
 */
export async function loadAttemptsView(
  deps: AiQueueDeps,
): Promise<AttemptViewRow[]> {
  if (deps.role !== "steward" && deps.role !== "owner") {
    throw new StitchedError("not-allowed");
  }
  const rows = (await deps.sql`
    select id, disposition, reason, confidence, screens, form, unit, units,
           prompt_version, mode, created_at
    from moderation_attempts
    where disposition in ('reject', 'cached-reject', 'over-cap')
    order by created_at desc, id desc
    limit 100`) as unknown as {
    id: string;
    disposition: string;
    reason: string | null;
    confidence: string | number | null;
    screens: Record<string, unknown>;
    form: string;
    unit: string;
    units: number;
    prompt_version: string;
    mode: string;
    created_at: Date | string;
  }[];
  return rows.map((row) => ({
    id: row.id,
    disposition: row.disposition,
    reason: row.reason,
    confidenceBucket: confidenceBucketOf(row.confidence),
    screens:
      typeof row.screens === "object" && row.screens !== null
        ? row.screens
        : {},
    form: row.form,
    unit: row.unit,
    units: row.units,
    promptVersion: row.prompt_version,
    mode: row.mode,
    createdAt: truncateToMinute(new Date(row.created_at)).toISOString(),
  }));
}
