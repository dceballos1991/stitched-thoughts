import type { Sql } from "postgres";
import { utcBoundary, type JobStats } from "./run-job";

// Nightly public-stats snapshot (plan 09, D-30 as amended): frozen at the
// current UTC midnight boundary, computed directly over public tables
// under 02b grants (no definer exists for this — 02b removed
// public_stats_at). Live writer counters are never copied: plan 05 does
// not maintain a live kept_count, so both numbers are computed from
// event-time rows strictly before the boundary here:
//
// - threads_stitched: distinct threads with >=1 named visible stitch by
//   the writer (display_pen_name = pen_name, hidden_at IS NULL).
// - kept_count: keeps by other writers on threads where this writer has
//   >=1 named visible stitch before the boundary (round-3 section 6).
//
// Chunked 500 writers by keyset user_id, restarted from the first writer
// on every run; inserts are ON CONFLICT DO NOTHING and snapshot rows are
// immutable, so a delayed or repeated run never rewrites a frozen row.
// The same run writes tags_daily_counts thread_count per tag from
// thread_tags restricted to threads created before the boundary.

const WRITER_CHUNK = 500;

interface WriterChunkRow {
  user_id: string;
}

interface StatsRow {
  user_id: string;
  threads_stitched: number;
  kept_count: number;
}

export async function runStatsSnapshotJob(
  sql: Sql,
  now: Date = new Date(),
): Promise<JobStats> {
  const { boundary, asOf } = utcBoundary(now);
  const boundaryIso = boundary.toISOString();

  let writers = 0;
  let chunks = 0;
  let snapshotsInserted = 0;
  let after: string | null = null;

  for (;;) {
    const chunk = (after === null
      ? await sql`
          SELECT user_id FROM writer_profiles
          WHERE status <> 'deleted'
          ORDER BY user_id
          LIMIT ${WRITER_CHUNK}
        `
      : await sql`
          SELECT user_id FROM writer_profiles
          WHERE status <> 'deleted' AND user_id > ${after}
          ORDER BY user_id
          LIMIT ${WRITER_CHUNK}
        `) as unknown as WriterChunkRow[];
    if (chunk.length === 0) {
      break;
    }
    chunks += 1;
    writers += chunk.length;

    const ids = chunk.map((row) => row.user_id);
    const rows = (await sql`
      SELECT
        wp.user_id AS user_id,
        (
          SELECT COUNT(DISTINCT s.thread_id)::int
          FROM stitches s
          WHERE s.display_pen_name = wp.pen_name
            AND s.hidden_at IS NULL
            AND s.created_at < ${boundaryIso}::timestamptz
        ) AS threads_stitched,
        (
          SELECT COUNT(*)::int
          FROM keeps k
          WHERE k.created_at < ${boundaryIso}::timestamptz
            AND k.user_id <> wp.user_id
            AND EXISTS (
              SELECT 1 FROM stitches ns
              WHERE ns.thread_id = k.thread_id
                AND ns.display_pen_name = wp.pen_name
                AND ns.hidden_at IS NULL
                AND ns.created_at < ${boundaryIso}::timestamptz
            )
        ) AS kept_count
      FROM writer_profiles wp
      WHERE wp.user_id = ANY(${ids})
    `) as unknown as StatsRow[];

    for (const row of rows) {
      const inserted = (await sql`
        INSERT INTO public_stats_snapshots
          (user_id, as_of, threads_stitched, kept_count)
        VALUES (${row.user_id}, ${asOf}::date,
                ${row.threads_stitched}, ${row.kept_count})
        ON CONFLICT DO NOTHING
        RETURNING user_id
      `) as unknown as unknown[];
      snapshotsInserted += inserted.length;
    }

    after = chunk[chunk.length - 1]?.user_id ?? null;
    if (chunk.length < WRITER_CHUNK || after === null) {
      break;
    }
  }

  const tagRows = (await sql`
    INSERT INTO tags_daily_counts (tag, as_of, thread_count)
    SELECT tt.tag_id, ${asOf}::date, COUNT(DISTINCT tt.thread_id)::int
    FROM thread_tags tt
    JOIN threads t ON t.id = tt.thread_id
    WHERE t.created_at < ${boundaryIso}::timestamptz
    GROUP BY tt.tag_id
    ON CONFLICT DO NOTHING
    RETURNING tag
  `) as unknown as unknown[];

  return {
    writers,
    chunks,
    snapshotsInserted,
    tagRowsInserted: tagRows.length,
  };
}
