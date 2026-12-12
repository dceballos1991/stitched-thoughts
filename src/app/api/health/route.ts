import { createHash, timingSafeEqual } from "node:crypto";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { truncateToMinute } from "@/lib/time";

// Health endpoint (plan 13, D-40 consumer). Public shape is exactly
// `{ok, db}` — no versions, no counts. Job detail is served only to a
// `?detail=jobs` request carrying the cron bearer secret; every other
// request gets the public shape. Plan 16's promotion gates consume this.
// No segment config exports: this project enables Cache Components
// (next.config.ts), which forbids `dynamic` and `runtime` route config.
// Node.js is the default runtime, and reading the request URL and headers
// already makes the handler dynamic per-request.

interface JobRunRow {
  job: string;
  last_ok: Date | string | null;
}

function secretMatches(provided: string | null): boolean {
  const expected = process.env.CRON_SECRET?.trim();
  if (!provided || !expected) {
    return false;
  }
  const providedDigest = createHash("sha256").update(provided).digest();
  const expectedDigest = createHash("sha256").update(expected).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header || !header.startsWith("Bearer ")) {
    return null;
  }
  return header.slice("Bearer ".length).trim() || null;
}

function isDetailAuthorized(request: Request): boolean {
  const { searchParams } = new URL(request.url);
  if (searchParams.get("detail") !== "jobs") {
    return false;
  }
  return secretMatches(bearerToken(request));
}

async function probe(detail: boolean): Promise<{
  dbOk: boolean;
  jobs: Record<string, string> | null;
}> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    return { dbOk: false, jobs: null };
  }
  const client = createDbClient(databaseUrl);
  try {
    await client.sql`SELECT 1`;
    return {
      dbOk: true,
      jobs: detail ? await lastOkByJob(client) : null,
    };
  } catch {
    return { dbOk: false, jobs: null };
  } finally {
    await client.sql.end({ timeout: 1 }).catch(() => undefined);
  }
}

async function lastOkByJob(
  client: StitchedDbClient,
): Promise<Record<string, string>> {
  const rows = (await client.sql`
    SELECT job, MAX(COALESCE(finished_at, started_at)) AS last_ok
    FROM job_runs
    WHERE status = 'ok'
    GROUP BY job
  `) as unknown as JobRunRow[];
  const out: Record<string, string> = {};
  for (const row of rows) {
    if (row.last_ok === null) {
      continue;
    }
    const at =
      row.last_ok instanceof Date ? row.last_ok : new Date(row.last_ok);
    if (!Number.isNaN(at.getTime())) {
      out[row.job] = truncateToMinute(at).toISOString();
    }
  }
  return out;
}

export async function GET(request: Request): Promise<Response> {
  const { dbOk, jobs } = await probe(isDetailAuthorized(request));

  if (!dbOk) {
    return Response.json({ ok: false, db: false }, { status: 503 });
  }
  if (jobs !== null) {
    return Response.json({ ok: true, db: true, jobs: { lastOkByJob: jobs } });
  }
  return Response.json({ ok: true, db: true });
}
