import type { Sql } from "postgres";
import { truncateToMinute } from "@/lib/time";
import type { JobStats } from "./run-job";

// Notification retention (plan 09): read notifications older than 12
// months are deleted in 500-row chunks. Unread notifications are never
// pruned. (The sim's 100-row cap has no server analogue.)

const CHUNK = 500;

export async function runPruneNotificationsJob(
  sql: Sql,
  now: Date = new Date(),
): Promise<JobStats> {
  const cutoff = truncateToMinute(now);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);
  const cutoffIso = cutoff.toISOString();

  let deleted = 0;
  for (;;) {
    const rows = (await sql`
      DELETE FROM notifications
      WHERE id IN (
        SELECT id FROM notifications
        WHERE read_at IS NOT NULL
          AND read_at < ${cutoffIso}::timestamptz
        ORDER BY read_at
        LIMIT ${CHUNK}
      )
    `) as unknown as { count: number };
    deleted += rows.count;
    if (rows.count < CHUNK) {
      break;
    }
  }

  return { notificationsDeleted: deleted };
}
