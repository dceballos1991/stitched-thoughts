import type { Sql } from "postgres";
import { utcBoundary, type JobStats } from "./run-job";

// Nightly rank recompute (plan 09, D-37): dirty threads only, frozen at
// the same UTC midnight boundary as the stats snapshot, never recomputed
// on the write path. The score arithmetic is the sim's threadRank
// verbatim (keeps*3 + continuations*2 + recency*2, 7-day linear recency
// decay). Inputs per plan 09: keeps = keeps rows before the boundary,
// continuations = max(0, stitches before the boundary - 1), recency from
// the latest stitch before the boundary (no stitch -> recency 0).
// rank_score/rank_band are internal only: no read DTO may select them
// (plan 06/07 contract, grep-asserted in tests).

export const RANK_BAND_CONFIG = {
  bands: 10,
  method: "deciles-nearest-rank",
} as const;

export function threadRankScore(input: {
  keeps: number;
  continuations: number;
  lastStitchAt: Date | string | null;
  boundary: Date;
}): number {
  const lastAt =
    input.lastStitchAt instanceof Date
      ? input.lastStitchAt.getTime()
      : input.lastStitchAt === null
        ? Number.NaN
        : Date.parse(input.lastStitchAt);
  const at = input.boundary.getTime();
  const ageHours =
    Number.isFinite(lastAt) && Number.isFinite(at)
      ? Math.max(0, (at - lastAt) / 3_600_000)
      : 24 * 7;
  const recency = Math.max(0, 1 - ageHours / 168);
  return (
    input.keeps * 3 + Math.max(0, input.continuations) * 2 + recency * 2
  );
}

/**
 * Band edges at the 10th...90th percentiles (nearest-rank) of the dirty
 * set's scores. Equal scores fall on the same side of every edge, so
 * they always share a band.
 */
export function computeBandEdges(
  scores: readonly number[],
  bands: number = RANK_BAND_CONFIG.bands,
): number[] {
  if (scores.length === 0 || bands <= 1) {
    return [];
  }
  const sorted = [...scores].sort((a, b) => a - b);
  const edges: number[] = [];
  for (let i = 1; i < bands; i += 1) {
    const rank = Math.ceil((i / bands) * sorted.length);
    const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
    edges.push(sorted[index] ?? 0);
  }
  return edges;
}

export function rankBandForScore(score: number, edges: readonly number[]): number {
  let band = 0;
  for (const edge of edges) {
    if (score > edge) {
      band += 1;
    }
  }
  return band;
}

const RANK_CHUNK = 200;

interface DirtyThreadRow {
  id: string;
  keeps: number;
  stitch_count: number;
  last_stitch_at: Date | string | null;
}

export async function runRankJob(
  sql: Sql,
  now: Date = new Date(),
): Promise<JobStats> {
  const { boundary } = utcBoundary(now);
  const boundaryIso = boundary.toISOString();

  // Collect the whole dirty set first: bands are deciles of this set, so
  // per-chunk banding would make a thread's band depend on its chunk.
  const dirty: { id: string; score: number }[] = [];
  let after: string | null = null;
  for (;;) {
    const chunk = (after === null
      ? await sql`
          SELECT
            t.id AS id,
            (
              SELECT COUNT(*)::int FROM keeps k
              WHERE k.thread_id = t.id
                AND k.created_at < ${boundaryIso}::timestamptz
            ) AS keeps,
            (
              SELECT COUNT(*)::int FROM stitches s
              WHERE s.thread_id = t.id
                AND s.created_at < ${boundaryIso}::timestamptz
            ) AS stitch_count,
            (
              SELECT MAX(s.created_at) FROM stitches s
              WHERE s.thread_id = t.id
                AND s.created_at < ${boundaryIso}::timestamptz
            ) AS last_stitch_at
          FROM threads t
          WHERE t.rank_dirty
          ORDER BY t.id
          LIMIT ${RANK_CHUNK}
        `
      : await sql`
          SELECT
            t.id AS id,
            (
              SELECT COUNT(*)::int FROM keeps k
              WHERE k.thread_id = t.id
                AND k.created_at < ${boundaryIso}::timestamptz
            ) AS keeps,
            (
              SELECT COUNT(*)::int FROM stitches s
              WHERE s.thread_id = t.id
                AND s.created_at < ${boundaryIso}::timestamptz
            ) AS stitch_count,
            (
              SELECT MAX(s.created_at) FROM stitches s
              WHERE s.thread_id = t.id
                AND s.created_at < ${boundaryIso}::timestamptz
            ) AS last_stitch_at
          FROM threads t
          WHERE t.rank_dirty AND t.id > ${after}
          ORDER BY t.id
          LIMIT ${RANK_CHUNK}
        `) as unknown as DirtyThreadRow[];
    if (chunk.length === 0) {
      break;
    }
    for (const row of chunk) {
      dirty.push({
        id: row.id,
        score: threadRankScore({
          keeps: row.keeps,
          continuations: Math.max(0, row.stitch_count - 1),
          lastStitchAt: row.last_stitch_at,
          boundary,
        }),
      });
    }
    after = chunk[chunk.length - 1]?.id ?? null;
    if (chunk.length < RANK_CHUNK || after === null) {
      break;
    }
  }

  const edges = computeBandEdges(
    dirty.map((entry) => entry.score),
    RANK_BAND_CONFIG.bands,
  );

  let updated = 0;
  for (const entry of dirty) {
    const band = rankBandForScore(entry.score, edges);
    const rows = (await sql`
      UPDATE threads
      SET rank_score = ${entry.score}::double precision,
          rank_band = ${band},
          rank_dirty = false
      WHERE id = ${entry.id} AND rank_dirty
      RETURNING id
    `) as unknown as unknown[];
    updated += rows.length;
  }

  return { evaluated: dirty.length, updated };
}
