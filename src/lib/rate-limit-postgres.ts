import type { Sql } from "postgres";

// Postgres fixed-window store ops (D-23, studio schema verbatim):
// one row per limiter/bucket/window; bucketKey is the sha256 hex of
// the bucket subject so no IP or email sits in the table. Every
// window row carries expires_at = window_end + 48h (plan 09 purges).

export type RateLimitSql = Sql;

export async function getRateLimitHits(
  sql: RateLimitSql,
  limiter: string,
  bucketKey: string,
  windowStart: Date,
): Promise<number> {
  const rows = await sql<{ hits: number }[]>`
    select hits from rate_limit_windows
    where limiter = ${limiter} and bucket_key = ${bucketKey}
      and window_start = ${windowStart.toISOString()}::timestamptz
    limit 1
  `;
  return rows[0]?.hits ?? 0;
}

/**
 * Atomic check-and-increment (review fix F-14): inserts the first hit
 * or increments only while under the limit, in one statement, so
 * concurrent callers cannot all pass an allow check before any record
 * lands. Returns true when this hit was counted.
 */
export async function tryRecordRateLimitHit(
  sql: RateLimitSql,
  limiter: string,
  bucketKey: string,
  windowStart: Date,
  expiresAt: Date,
  limit: number,
): Promise<boolean> {
  const rows = await sql<{ hits: number }[]>`
    insert into rate_limit_windows (limiter, bucket_key, window_start, expires_at, hits)
    values (${limiter}, ${bucketKey}, ${windowStart.toISOString()}::timestamptz, ${expiresAt.toISOString()}::timestamptz, 1)
    on conflict (limiter, bucket_key, window_start)
    do update set hits = rate_limit_windows.hits + 1
      where rate_limit_windows.hits < ${limit}
    returning hits
  `;
  return rows.length > 0;
}

export async function recordRateLimitHit(
  sql: RateLimitSql,
  limiter: string,
  bucketKey: string,
  windowStart: Date,
  expiresAt: Date,
): Promise<void> {
  await sql`
    insert into rate_limit_windows (limiter, bucket_key, window_start, expires_at, hits)
    values (${limiter}, ${bucketKey}, ${windowStart.toISOString()}::timestamptz, ${expiresAt.toISOString()}::timestamptz, 1)
    on conflict (limiter, bucket_key, window_start)
    do update set hits = rate_limit_windows.hits + 1
  `;
}
