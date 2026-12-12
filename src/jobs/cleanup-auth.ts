import type { Sql } from "postgres";
import { pruneHandMarkVersions } from "@/lib/handmarks/service";
import { truncateToMinute } from "@/lib/time";
import type { JobStats } from "./run-job";

// Retention purges (plan 09, D-48): chunked 500-row statements, all
// cutoffs derived from the minute-truncated run instant. Never purged:
// audit_log, open reports (rows kept; only closed-report reporter ids
// are nulled after 90 days), and email_suppressions (a purged
// suppression would re-admit the address; it must outlive email_log).

const CHUNK = 500;
const DAY_MS = 86_400_000;

type CountedRun = (limit: number) => Promise<number>;

async function purgeLoop(run: CountedRun): Promise<number> {
  let total = 0;
  for (;;) {
    const deleted = await run(CHUNK);
    total += deleted;
    if (deleted < CHUNK) {
      return total;
    }
  }
}

export async function runCleanupAuthJob(
  sql: Sql,
  now: Date = new Date(),
  opts?: { promptVersion?: string },
): Promise<JobStats> {
  const truncated = truncateToMinute(now);
  const nowIso = truncated.toISOString();
  const cutoff30dIso = new Date(truncated.getTime() - 30 * DAY_MS).toISOString();
  const cutoff90dIso = new Date(truncated.getTime() - 90 * DAY_MS).toISOString();

  const sessionsDeleted = await purgeLoop(async (limit) => {
    const rows = (await sql`
      DELETE FROM session
      WHERE id IN (
        SELECT id FROM session
        WHERE expires_at < ${nowIso}::timestamptz
        ORDER BY expires_at
        LIMIT ${limit}
      )
    `) as unknown as { count: number };
    return rows.count;
  });

  const verificationsDeleted = await purgeLoop(async (limit) => {
    const rows = (await sql`
      DELETE FROM verification
      WHERE id IN (
        SELECT id FROM verification
        WHERE expires_at < ${nowIso}::timestamptz
        ORDER BY expires_at
        LIMIT ${limit}
      )
    `) as unknown as { count: number };
    return rows.count;
  });

  const emailLogDeleted = await purgeLoop(async (limit) => {
    const rows = (await sql`
      DELETE FROM email_log
      WHERE id IN (
        SELECT id FROM email_log
        WHERE created_at < ${cutoff30dIso}::timestamptz
        ORDER BY created_at
        LIMIT ${limit}
      )
    `) as unknown as { count: number };
    return rows.count;
  });

  const jobRunsDeleted = await purgeLoop(async (limit) => {
    const rows = (await sql`
      DELETE FROM job_runs
      WHERE id IN (
        SELECT id FROM job_runs
        WHERE started_at < ${cutoff90dIso}::timestamptz
        ORDER BY started_at
        LIMIT ${limit}
      )
    `) as unknown as { count: number };
    return rows.count;
  });

  const rateWindowsDeleted = await purgeLoop(async (limit) => {
    const rows = (await sql`
      DELETE FROM rate_limit_windows
      WHERE ctid IN (
        SELECT ctid FROM rate_limit_windows
        WHERE expires_at < ${nowIso}::timestamptz
        ORDER BY expires_at
        LIMIT ${limit}
      )
    `) as unknown as { count: number };
    return rows.count;
  });

  const reportsNulled = await purgeLoop(async (limit) => {
    const rows = (await sql`
      UPDATE reports
      SET reporter_id = NULL
      WHERE id IN (
        SELECT id FROM reports
        WHERE reporter_id IS NOT NULL
          AND status IN ('dismissed', 'actioned')
          AND created_at < ${cutoff90dIso}::timestamptz
        ORDER BY created_at
        LIMIT ${limit}
      )
    `) as unknown as { count: number };
    return rows.count;
  });

  // Plan 11's helper (static import since wave 2b merged): one
  // statement sweep under the same app_runtime grants.
  const handMarkVersionsPruned = await pruneHandMarkVersions(sql, {
    now: truncated,
  });

  // AI moderation retention (plan 20, WP-D authorised edit): attempt
  // and second-read text rows purge 90 days after creation (text
  // never stored on attempts; reject attempts purge on the clock
  // alone), done/dead jobs 90 days after their last update, and
  // stale prompt-version cache rows (any age when a current version
  // is supplied by the integrator from WP-B's prompts.ts; 90-day
  // fallback otherwise). Live jobs are never purged. Runs under
  // app_runtime DELETE grants (0006).
  const moderationReviewTextsDeleted = await purgeLoop(async (limit) => {
    const rows = (await sql`
      DELETE FROM moderation_review_texts
      WHERE id IN (
        SELECT id FROM moderation_review_texts
        WHERE created_at < ${cutoff90dIso}::timestamptz
        ORDER BY created_at
        LIMIT ${limit}
      )
    `) as unknown as { count: number };
    return rows.count;
  });

  const moderationAttemptsDeleted = await purgeLoop(async (limit) => {
    const rows = (await sql`
      DELETE FROM moderation_attempts
      WHERE id IN (
        SELECT id FROM moderation_attempts
        WHERE created_at < ${cutoff90dIso}::timestamptz
        ORDER BY created_at
        LIMIT ${limit}
      )
    `) as unknown as { count: number };
    return rows.count;
  });

  const moderationJobsDeleted = await purgeLoop(async (limit) => {
    const rows = (await sql`
      DELETE FROM moderation_review_jobs
      WHERE id IN (
        SELECT id FROM moderation_review_jobs
        WHERE status IN ('done', 'dead')
          AND updated_at < ${cutoff90dIso}::timestamptz
        ORDER BY updated_at
        LIMIT ${limit}
      )
    `) as unknown as { count: number };
    return rows.count;
  });

  const moderationTextCacheDeleted = await purgeLoop(async (limit) => {
    const rows = (await sql`
      DELETE FROM moderation_text_cache
      WHERE id IN (
        SELECT id FROM moderation_text_cache
        WHERE (${opts?.promptVersion ?? null}::text IS NOT NULL
               AND prompt_version <> ${opts?.promptVersion ?? null})
           OR (${opts?.promptVersion ?? null}::text IS NULL
               AND created_at < ${cutoff90dIso}::timestamptz)
        ORDER BY created_at
        LIMIT ${limit}
      )
    `) as unknown as { count: number };
    return rows.count;
  });

  return {
    sessionsDeleted,
    verificationsDeleted,
    emailLogDeleted,
    jobRunsDeleted,
    rateWindowsDeleted,
    reportsNulled,
    handMarkVersionsPruned,
    moderationReviewTextsDeleted,
    moderationAttemptsDeleted,
    moderationJobsDeleted,
    moderationTextCacheDeleted,
  };
}
