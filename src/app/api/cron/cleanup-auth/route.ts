import { handleCronJob } from "@/jobs/run-job";
import { runCleanupAuthJob } from "@/jobs/cleanup-auth";

// Nightly auth/retention cleanup (plan 09). Schedule (plan 16):
// 30 0 * * * UTC.
export async function GET(request: Request): Promise<Response> {
  return handleCronJob(request, "cleanup-auth", (sql) =>
    runCleanupAuthJob(sql),
  );
}
