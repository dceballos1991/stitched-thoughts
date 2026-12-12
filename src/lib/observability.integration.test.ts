import { afterAll, describe, expect, it } from "vitest";
import { GET } from "@/app/api/health/route";
import { createDbClient, type StitchedDbClient } from "@/db/client";
import { audit } from "./audit";

// Plan 13 integration (docs/backend/13-observability-analytics.md): health
// endpoint shapes against local Postgres, and audit append-only grants for
// the app_runtime role (INSERT only, plan 02b). Runs under the plan 01
// harness (`TEST_DB_PORT=54013 npm run test:db`).
const describeDb = process.env.DATABASE_URL?.trim()
  ? describe
  : describe.skip;

function runtimeUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is required");
  return url;
}

function ownerUrl(): string {
  const url =
    process.env.DATABASE_MIGRATION_URL?.trim() ||
    process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_MIGRATION_URL is required");
  return url;
}

let runtimeClient: StitchedDbClient | null = null;
let ownerClient: StitchedDbClient | null = null;

function runtime(): StitchedDbClient {
  runtimeClient ??= createDbClient(runtimeUrl());
  return runtimeClient;
}

function owner(): StitchedDbClient {
  ownerClient ??= createDbClient(ownerUrl());
  return ownerClient;
}

afterAll(async () => {
  await runtimeClient?.sql.end();
  await ownerClient?.sql.end();
});

const CRON_SECRET = "cron-secret-for-plan-13-health-test";

async function healthBody(path: string, bearer?: string): Promise<{
  status: number;
  body: Record<string, unknown>;
}> {
  const headers: Record<string, string> = {};
  if (bearer !== undefined) {
    headers["authorization"] = `Bearer ${bearer}`;
  }
  const response = await GET(new Request(`http://localhost${path}`, { headers }));
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

describeDb("health endpoint", () => {
  it("returns the exact public shape when the database is up", async () => {
    const { status, body } = await healthBody("/api/health");
    expect(status).toBe(200);
    expect(Object.keys(body).sort()).toEqual(["db", "ok"]);
    expect(body).toEqual({ ok: true, db: true });
  });

  it("returns the public shape for detail requests without or with a wrong secret", async () => {
    const previous = process.env.CRON_SECRET;
    process.env.CRON_SECRET = CRON_SECRET;
    try {
      const noSecret = await healthBody("/api/health?detail=jobs");
      expect(noSecret.status).toBe(200);
      expect(noSecret.body).toEqual({ ok: true, db: true });

      const wrongSecret = await healthBody(
        "/api/health?detail=jobs",
        "not-the-cron-secret",
      );
      expect(wrongSecret.status).toBe(200);
      expect(wrongSecret.body).toEqual({ ok: true, db: true });

      const noBearerPrefix = await healthBody("/api/health?detail=jobs", "");
      expect(noBearerPrefix.body).toEqual({ ok: true, db: true });
    } finally {
      if (previous === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = previous;
    }
  });

  it("returns minute-truncated job detail only with detail=jobs and the bearer secret", async () => {
    const previous = process.env.CRON_SECRET;
    process.env.CRON_SECRET = CRON_SECRET;
    const job = "health-probe-job-13";
    await owner().sql`
      INSERT INTO job_runs (job, status, started_at, finished_at) VALUES
        (${job}, 'ok', ${"2026-12-12T09:00:00Z"}, ${"2026-12-12T09:01:00Z"}),
        (${job}, 'failed', ${"2026-12-12T11:00:00Z"}, ${"2026-12-12T11:01:00Z"}),
        (${job}, 'ok', ${"2026-12-12T10:24:37Z"}, ${"2026-12-12T10:24:37Z"})`;
    try {
      const { status, body } = await healthBody(
        "/api/health?detail=jobs",
        CRON_SECRET,
      );
      expect(status).toBe(200);
      expect(body["ok"]).toBe(true);
      expect(body["db"]).toBe(true);
      const jobs = body["jobs"] as Record<string, unknown>;
      const lastOkByJob = jobs["lastOkByJob"] as Record<string, string>;
      expect(lastOkByJob[job]).toBe("2026-12-12T10:24:00.000Z");
    } finally {
      await owner().sql`DELETE FROM job_runs WHERE job = ${job}`;
      if (previous === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = previous;
    }
  });

  it("reports db down with the public shape when Postgres is unreachable", async () => {
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL =
      "postgres://app_runtime@127.0.0.1:1/stitched_thoughts_test";
    try {
      const { status, body } = await healthBody("/api/health");
      expect(status).toBe(503);
      expect(body).toEqual({ ok: false, db: false });
    } finally {
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
    }
  });
});

describeDb("audit helper and append-only grants", () => {
  it("inserts through app_runtime and is readable by the owner", async () => {
    const action = "set_timezone_probe_13";
    await audit(
      runtime().sql,
      { action, actorUserId: "writer-probe-13", data: { source: "test" } },
      { production: false },
    );
    const rows = await owner().sql`
      SELECT actor_type, actor_user_id, action, entity_type, data
      FROM audit_log WHERE action = ${action}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["actor_user_id"]).toBe("writer-probe-13");
    expect(rows[0]?.["actor_type"]).toBe("writer");
    // No cleanup delete: the append-only trigger refuses owner deletes too,
    // and the harness boots a fresh cluster per run.
  });

  it("refuses a paired entry in dev/test and writes nothing", async () => {
    const action = "paired_probe_13";
    await expect(
      audit(
        runtime().sql,
        {
          action,
          data: { writerId: "writer-probe-13", stitchId: "stitch-probe-13" },
        },
        { production: false },
      ),
    ).rejects.toThrow(/pairs a writer identity/);
    const rows = await owner().sql`
      SELECT id FROM audit_log WHERE action = ${action}`;
    expect(rows).toHaveLength(0);
  });

  it("rejects SELECT and UPDATE as app_runtime (INSERT-only grant)", async () => {
    await expect(
      runtime().sql`SELECT id FROM audit_log LIMIT 1`,
    ).rejects.toThrow();
    await expect(
      runtime().sql`UPDATE audit_log SET action = 'tampered' WHERE id = 1`,
    ).rejects.toThrow();
  });
});
