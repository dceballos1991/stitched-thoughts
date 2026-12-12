import type { Sql } from "postgres";
import { truncateToMinute } from "@/lib/time";
import type { JobStats } from "./run-job";

// Idle-expiry report (plan 09): report-only stub. CONCEPT defers the
// 7-day auto-knot, so this job counts open threads idle for over 7 days
// into job_runs stats and never touches a thread row.

const IDLE_DAYS = 7;
const DAY_MS = 86_400_000;

interface IdleRow {
  idle: number;
}

export async function runIdleExpiryJob(
  sql: Sql,
  now: Date = new Date(),
): Promise<JobStats> {
  const cutoffIso = new Date(
    truncateToMinute(now).getTime() - IDLE_DAYS * DAY_MS,
  ).toISOString();
  const rows = (await sql`
    SELECT COUNT(*)::int AS idle
    FROM threads
    WHERE knotted_at IS NULL
      AND hidden_at IS NULL
      AND last_stitch_at < ${cutoffIso}::timestamptz
  `) as unknown as IdleRow[];
  return { idleThreads: rows[0]?.idle ?? 0 };
}
