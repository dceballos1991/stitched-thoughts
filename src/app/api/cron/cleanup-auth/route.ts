import { handleCronJob } from "@/jobs/run-job";
import { runCleanupAuthJob } from "@/jobs/cleanup-auth";
import { PROMPT_VERSION } from "@/lib/moderation/prompts";

// Nightly auth/retention cleanup (plan 09). Schedule (plan 16):
// 30 0 * * * UTC. The moderation cache purge keys on the current
// prompt version (plan 20): stale-version rows purge nightly.
export async function GET(request: Request): Promise<Response> {
  return handleCronJob(request, "cleanup-auth", (sql) =>
    runCleanupAuthJob(sql, new Date(), { promptVersion: PROMPT_VERSION }),
  );
}
