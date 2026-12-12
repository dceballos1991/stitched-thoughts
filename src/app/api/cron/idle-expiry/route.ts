import { handleCronJob } from "@/jobs/run-job";
import { runIdleExpiryJob } from "@/jobs/idle-expiry";

// Weekly idle-thread report (plan 09, report only — never knots).
// Schedule (plan 16): 50 0 * * 1 UTC.
export async function GET(request: Request): Promise<Response> {
  return handleCronJob(request, "idle-expiry", (sql) => runIdleExpiryJob(sql));
}
