import { handleCronJob } from "@/jobs/run-job";
import { runPruneNotificationsJob } from "@/jobs/prune-notifications";

// Weekly read-notification prune (plan 09). Schedule (plan 16):
// 40 0 * * 1 UTC.
export async function GET(request: Request): Promise<Response> {
  return handleCronJob(request, "prune", (sql) =>
    runPruneNotificationsJob(sql),
  );
}
