import { handleCronJob } from "@/jobs/run-job";
import {
  drainLifecycleMail,
  unwiredLifecycleDelivery,
  type LifecycleDrainDeps,
} from "@/lib/email/send-jobs";
import { getEnv } from "@/lib/env";

// Lifecycle drain (plan 21 WP-C, G4): delivers due email_send_queue
// rows under the one-per-writer-per-day cap. Daily on Hobby; hourly
// only after Vercel Pro funds LIFECYCLE_CRON_GRANULARITY=hourly (the
// schedule stays daily in vercel.json until then — no schedule may
// depend on the granularity env). Also drained opportunistically via
// kickLifecycleDrain's after() hook on normal traffic (integrator
// wires the call site; see build-notes).
//
// Integrator: replace unwiredLifecycleDelivery with WP-B's lifecycle
// mailer (src/lib/email/mailer.ts: lifecycle From/Reply-To, RFC 8058
// headers, bounce-class split, email_log handoff) once merged. Until
// then the drain refuses every due row (counted, rows stay queued)
// and — with the master switch off by default — sends nothing.
function drainDeps(): LifecycleDrainDeps {
  return { env: getEnv(), deliver: unwiredLifecycleDelivery };
}

export async function GET(request: Request): Promise<Response> {
  return handleCronJob(request, "lifecycle-send", (sql) =>
    drainLifecycleMail({ ...drainDeps(), sql }),
  );
}

export async function POST(request: Request): Promise<Response> {
  return handleCronJob(request, "lifecycle-send", (sql) =>
    drainLifecycleMail({ ...drainDeps(), sql }),
  );
}
