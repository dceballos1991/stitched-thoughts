import { handleCronJob } from "@/jobs/run-job";
import { runRankJob } from "@/jobs/rank";

// Nightly dirty-only rank recompute (plan 09). Schedule (plan 16):
// 20 0 * * * UTC.
export async function GET(request: Request): Promise<Response> {
  return handleCronJob(request, "rank", (sql) => runRankJob(sql));
}
