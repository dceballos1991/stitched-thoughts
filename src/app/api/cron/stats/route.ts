import { handleCronJob } from "@/jobs/run-job";
import { runStatsSnapshotJob } from "@/jobs/stats-snapshot";

// Nightly public-stats snapshot (plan 09). Schedule lives in vercel.json
// (plan 16): 0 0 * * * UTC.
export async function GET(request: Request): Promise<Response> {
  return handleCronJob(request, "stats", (sql) => runStatsSnapshotJob(sql));
}
