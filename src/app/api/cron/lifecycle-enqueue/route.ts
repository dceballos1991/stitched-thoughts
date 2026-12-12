import { handleCronJob } from "@/jobs/run-job";
import { buildDigestRows } from "@/lib/email/digest-build";
import {
  enqueueLifecycleMail,
  ownerSqlFromEnv,
} from "@/lib/email/send-jobs";
import { getEnv } from "@/lib/env";

// Lifecycle enqueue fan-out (plan 21 WP-C, G4): one daily cron selects
// due per-timezone windows and inserts email_send_queue rows; the
// companion lifecycle-send cron (and the after() kick) drains them.
// Schedule in vercel.json: daily only (Hobby-safe). Vercel cron
// invokes GET; POST is exported per plan 21's frozen path shape for
// manual/operator invocation. Both run under plan 09's wrapper
// (CRON_SECRET guard, advisory lock, job_runs row). With
// LIFECYCLE_EMAIL_ENABLED unset this is a recorded no-op.
//
// Integrator seam: WP-E's digest builder is wired as buildDigestRows,
// and the owner connection (DATABASE_MIGRATION_URL, when configured)
// resolves dormant writers the session path cannot reach.
export async function GET(request: Request): Promise<Response> {
  return handleCronJob(request, "lifecycle-enqueue", async (sql) => {
    const env = getEnv();
    const ownerSql = ownerSqlFromEnv(env);
    try {
      return await enqueueLifecycleMail({
        env,
        sql,
        ownerSql: ownerSql ?? undefined,
        buildDigestRows,
      });
    } finally {
      await ownerSql?.end({ timeout: 1 }).catch(() => undefined);
    }
  });
}

export async function POST(request: Request): Promise<Response> {
  return GET(request);
}
