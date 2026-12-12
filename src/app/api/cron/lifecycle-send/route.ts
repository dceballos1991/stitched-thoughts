import { handleCronJob } from "@/jobs/run-job";
import {
  createLifecycleDelivery,
  lifecycleAppBaseUrl,
} from "@/lib/email/lifecycle-delivery";
import {
  drainLifecycleMail,
  ownerSqlFromEnv,
} from "@/lib/email/send-jobs";
import { getEnv } from "@/lib/env";

// Lifecycle drain (plan 21 WP-C, G4): delivers due email_send_queue
// rows under the one-per-writer-per-day cap. Daily on Hobby; hourly
// only after Vercel Pro funds LIFECYCLE_CRON_GRANULARITY=hourly (the
// schedule stays daily in vercel.json until then — no schedule may
// depend on the granularity env). Also drained opportunistically via
// kickLifecycleDrain's after() hook on normal traffic (the poll
// route wires the same delivery).
//
// Integrator seam: delivery is WP-B's lifecycle mailer through
// lifecycle-delivery.ts (content built fresh at drain, queueRowId +
// dedupe key handed over, appBaseUrl passed explicitly), and the
// owner connection resolves dormant writers' timezones/addresses.
// With LIFECYCLE_EMAIL_ENABLED unset the drain is a recorded no-op
// and no provider call is ever made.
export async function GET(request: Request): Promise<Response> {
  return handleCronJob(request, "lifecycle-send", async (sql) => {
    const env = getEnv();
    const ownerSql = ownerSqlFromEnv(env);
    try {
      return await drainLifecycleMail({
        env,
        sql,
        ownerSql: ownerSql ?? undefined,
        deliver: createLifecycleDelivery({
          env,
          appBaseUrl: lifecycleAppBaseUrl(),
        }),
      });
    } finally {
      await ownerSql?.end({ timeout: 1 }).catch(() => undefined);
    }
  });
}

export async function POST(request: Request): Promise<Response> {
  return GET(request);
}
