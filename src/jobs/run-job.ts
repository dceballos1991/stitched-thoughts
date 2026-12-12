import { createHash, timingSafeEqual } from "node:crypto";
import postgres, { type Sql } from "postgres";
import { getDatabaseUrlOrThrow } from "@/db/client";
import { truncateToMinute } from "@/lib/time";

// Shared cron wrapper (plan 09, D-37/D-40): header-only CRON_SECRET check,
// one advisory lock per job, and a counts-only job_runs lifecycle
// (running -> ok/failed). Jobs chunk from the beginning on every run and
// every write is idempotent, so no cursor is ever stored (S29).
//
// The advisory lock is session-level, so the caller must pass a dedicated
// single-connection client (max: 1). Route handlers below create one per
// invocation; tests pass max:1 clients for the same reason. A pooled
// client would take the lock on one connection and run the job on
// another, silently defeating the exclusion.

export type JobStats = Record<string, number>;
export type JobWork = (sql: Sql) => Promise<JobStats>;

export type JobRunResult =
  | { status: "ok"; stats: JobStats }
  | { status: "skipped" };

const SECRET_PARAM_NAMES = ["secret", "token", "key"] as const;

function bearerToken(authorization: string | null): string | null {
  if (!authorization || !authorization.startsWith("Bearer ")) {
    return null;
  }
  return authorization.slice("Bearer ".length).trim() || null;
}

/**
 * Timing-safe bearer check. A secret/token/key query parameter rejects
 * even alongside a valid header, so no secret ever reaches request logs.
 */
export function cronSecretOk(
  authorization: string | null,
  url: URL,
  expectedSecret: string | undefined,
): boolean {
  for (const name of SECRET_PARAM_NAMES) {
    if (url.searchParams.has(name)) {
      return false;
    }
  }
  const expected = expectedSecret?.trim();
  const provided = bearerToken(authorization);
  if (!provided || !expected) {
    return false;
  }
  const providedDigest = createHash("sha256").update(provided).digest();
  const expectedDigest = createHash("sha256").update(expected).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

export function checkCronRequest(request: Request): boolean {
  return cronSecretOk(
    request.headers.get("authorization"),
    new URL(request.url),
    process.env.CRON_SECRET,
  );
}

/** The UTC midnight boundary a nightly run freezes at, plus its date key. */
export function utcBoundary(now: Date): { boundary: Date; asOf: string } {
  const boundary = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  return { boundary, asOf: boundary.toISOString().slice(0, 10) };
}

function assertCountsOnly(stats: JobStats): void {
  for (const [key, value] of Object.entries(stats)) {
    if (/user|cursor|token|secret|email/i.test(key)) {
      throw new Error(`job stats key must be a plain count: ${key}`);
    }
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Error(`job stats value must be a finite count: ${key}`);
    }
  }
}

export async function runJob(args: {
  job: string;
  sql: Sql;
  now?: Date;
  work: JobWork;
}): Promise<JobRunResult> {
  const { job, sql, work } = args;
  const lockRows = (await sql`
    SELECT pg_try_advisory_lock(hashtext(${job})) AS locked
  `) as unknown as { locked: boolean }[];
  if (!lockRows[0]?.locked) {
    return { status: "skipped" };
  }

  let runId: string | null = null;
  try {
    const startedIso = truncateToMinute(args.now ?? new Date()).toISOString();
    const inserted = (await sql`
      INSERT INTO job_runs (job, status, started_at)
      VALUES (${job}, 'running', ${startedIso}::timestamptz)
      RETURNING id
    `) as unknown as { id: string }[];
    runId = inserted[0]?.id ?? null;

    const stats = await work(sql);
    assertCountsOnly(stats);

    const finishedIso = truncateToMinute(new Date()).toISOString();
    await sql`
      UPDATE job_runs
      SET status = 'ok', stats = ${sql.json(stats)},
          finished_at = ${finishedIso}::timestamptz
      WHERE id = ${runId}
    `;
    return { status: "ok", stats };
  } catch (error) {
    if (runId) {
      const finishedIso = truncateToMinute(new Date()).toISOString();
      const errorName = error instanceof Error ? error.name : "Error";
      await sql`
        UPDATE job_runs
        SET status = 'failed', stats = ${sql.json({ errorName })},
            finished_at = ${finishedIso}::timestamptz
        WHERE id = ${runId}
      `.catch(() => undefined);
    }
    throw error;
  } finally {
    await sql`
      SELECT pg_advisory_unlock(hashtext(${job}))
    `.catch(() => undefined);
  }
}

function dedicatedClient(): Sql {
  return postgres(getDatabaseUrlOrThrow(), {
    prepare: false,
    max: 1,
    connect_timeout: 10,
    idle_timeout: 20,
  });
}

function jsonResponse(body: object, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * Thin cron route handler: secret first (401 and zero writes on failure),
 * then the locked, recorded run on a dedicated connection.
 */
export async function handleCronJob(
  request: Request,
  job: string,
  work: JobWork,
): Promise<Response> {
  if (!checkCronRequest(request)) {
    return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  }
  let client: Sql | null = null;
  try {
    client = dedicatedClient();
    const result = await runJob({ job, sql: client, work });
    if (result.status === "skipped") {
      return jsonResponse({ skipped: true, job }, 200);
    }
    return jsonResponse({ ok: true, job, stats: result.stats }, 200);
  } catch {
    return jsonResponse({ ok: false, error: "job-failed" }, 500);
  } finally {
    await client?.end({ timeout: 1 }).catch(() => undefined);
  }
}
