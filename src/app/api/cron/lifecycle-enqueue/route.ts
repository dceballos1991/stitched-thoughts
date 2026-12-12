import { handleCronJob } from "@/jobs/run-job";
import {
  enqueueLifecycleMail,
  type LifecycleEnqueueDeps,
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
// Integrator: pass WP-E's digest builder as buildDigestRows here once
// merged (src/lib/email/digest-build.ts) — until then digest rows are
// counted as digestSeamMissing and nothing is enqueued for that stream.
function enqueueDeps(): LifecycleEnqueueDeps {
  return { env: getEnv() };
}

export async function GET(request: Request): Promise<Response> {
  return handleCronJob(request, "lifecycle-enqueue", (sql) =>
    enqueueLifecycleMail({ ...enqueueDeps(), sql }),
  );
}

export async function POST(request: Request): Promise<Response> {
  return handleCronJob(request, "lifecycle-enqueue", (sql) =>
    enqueueLifecycleMail({ ...enqueueDeps(), sql }),
  );
}
