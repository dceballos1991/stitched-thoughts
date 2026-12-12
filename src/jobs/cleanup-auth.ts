import type { Sql } from "postgres";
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

// Plan 11's pruneHandMarkVersions(service.ts) is the helper for the
// hand-mark version purge (S33). Wave 2b builds 11 in parallel, so the
// module may not exist on this branch yet: load it dynamically and only
// fall back to the equivalent inline purge when it is absent. When the
// module is present its errors propagate (a failed prune fails the job
// visibly rather than silently diverging). The helper takes the
// postgres.js client this job already holds.
type HandmarkServiceModule = {
  pruneHandMarkVersions?: (
    db: Sql,
    opts?: { now?: Date },
  ) => Promise<number>;
};

async function pruneHandMarkVersions(
  sql: Sql,
  cutoffIso: string,
  now: Date,
): Promise<number> {
  const specifier = "@/lib/handmarks/service";
  let mod: HandmarkServiceModule | null = null;
  try {
    mod = (await import(
      /* turbopackIgnore: true */ specifier
    )) as HandmarkServiceModule;
  } catch {
    mod = null;
  }
  if (mod && typeof mod.pruneHandMarkVersions === "function") {
    return mod.pruneHandMarkVersions(sql, { now });
  }
  return purgeLoop(async (limit) => {
    const rows = (await sql`
      DELETE FROM hand_marks
      WHERE ctid IN (
        SELECT hm.ctid FROM hand_marks hm
        WHERE hm.created_at < ${cutoffIso}::timestamptz
          AND NOT EXISTS (
            SELECT 1 FROM writer_profiles wp
            WHERE wp.current_hand_mark_id = hm.id
          )
          AND NOT EXISTS (
            SELECT 1 FROM stitches s
            WHERE s.hand_mark_id = hm.id
          )
        LIMIT ${limit}
      )
    `) as unknown as { count: number };
    return rows.count;
  });
}

export async function runCleanupAuthJob(
  sql: Sql,
  now: Date = new Date(),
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

  const handMarkVersionsPruned = await pruneHandMarkVersions(
    sql,
    cutoff30dIso,
    truncated,
  );

  return {
    sessionsDeleted,
    verificationsDeleted,
    emailLogDeleted,
    jobRunsDeleted,
    rateWindowsDeleted,
    reportsNulled,
    handMarkVersionsPruned,
  };
}
