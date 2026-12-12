import postgres, { type Sql } from "postgres";
import { checkCronRequest, runJob } from "@/jobs/run-job";
import { getEnv } from "@/lib/env";
import {
  computeCohorts,
  type CohortReport,
} from "@/lib/metrics/cohorts";

// Nightly cohorts report (plan 21 WP-G, growth §3): SQL is the
// measurement truth; PostHog carries only preference_changed. Runs
// daily on the OWNER connection (DATABASE_MIGRATION_URL) because
// app_runtime cannot read claimed timezones, cross-writer spool
// rows, or author links — computeCohorts refuses those roles, so a
// runtime-role run would silently read empty. Previews hold no
// owner URL (D-44) and record a no-op. The report itself (already
// cell-suppressed below 20, aggregates only — no writer id,
// timezone, address, or stitch text) goes to the server log for the
// Sunday review; job_runs keeps counts only.

function cohortStats(report: CohortReport): Record<string, number> {
  let suppressedCells = 0;
  for (const row of report.cohorts) {
    for (const cell of [row.a1, row.a2, row.a3, row.d1, row.d7, row.d30, row.realWriter]) {
      if (cell.numerator === null) suppressedCells += 1;
    }
  }
  for (const row of report.sendKept) {
    if (row.sends === null) suppressedCells += 1;
  }
  return {
    cohortsRun: 1,
    cohortRows: report.cohorts.length,
    sendKeptRows: report.sendKept.length,
    suppressedCells,
  };
}

function dedicatedOwnerClient(url: string): Sql {
  return postgres(url, {
    prepare: false,
    max: 1,
    connect_timeout: 10,
    idle_timeout: 20,
  });
}

export async function GET(request: Request): Promise<Response> {
  if (!checkCronRequest(request)) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const migrationUrl = getEnv().DATABASE_MIGRATION_URL?.trim();
  if (!migrationUrl) {
    return Response.json(
      {
        ok: true,
        job: "cohorts",
        stats: { cohortsRun: 0, cohortRows: 0, sendKeptRows: 0, suppressedCells: 0 },
      },
      { status: 200 },
    );
  }
  let client: Sql | null = null;
  try {
    client = dedicatedOwnerClient(migrationUrl);
    const result = await runJob({
      job: "cohorts",
      sql: client,
      work: async (sql) => {
        const report = await computeCohorts(sql);
        console.info(`cohorts report: ${JSON.stringify(report)}`);
        return cohortStats(report);
      },
    });
    if (result.status === "skipped") {
      return Response.json({ skipped: true, job: "cohorts" }, { status: 200 });
    }
    return Response.json({ ok: true, job: "cohorts", stats: result.stats }, { status: 200 });
  } catch {
    return Response.json({ ok: false, error: "job-failed" }, { status: 500 });
  } finally {
    await client?.end({ timeout: 1 }).catch(() => undefined);
  }
}

export async function POST(request: Request): Promise<Response> {
  return GET(request);
}
