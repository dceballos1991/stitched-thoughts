import { handleCronJob } from "@/jobs/run-job";
import { runSeedJob } from "@/jobs/seed";

// Daily seed-word upsert (plan 09). Schedule (plan 16): 5 0 * * * UTC.
export async function GET(request: Request): Promise<Response> {
  return handleCronJob(request, "seed", (sql) => runSeedJob(sql));
}
