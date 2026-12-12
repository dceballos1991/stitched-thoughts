import { checkCronRequest, runJob } from "@/jobs/run-job";
import { getEnv } from "@/lib/env";
import {
  dedicatedModeratorClient,
  drainAiReviews,
  emptyReviewStats,
  reviewWorkerDepsFromEnv,
} from "@/lib/moderation/review-worker";

// Tier-2 AI review drain (plan 20, WP-D). Schedule in vercel.json:
// every minute on a plan tier that allows it (Vercel Pro — founder
// step); on Hobby the after() kick plus this route's daily sweep
// carry the same durable queue. Secret check first (401, zero
// writes), then runJob's advisory lock + job_runs lifecycle on a
// dedicated moderator-login connection: the worker writes
// hidden_at, which app_runtime cannot. Tier 1 unset is the master
// switch (F-7); tier 2 unset likewise means the drain is a recorded
// no-op (previews hold no provider keys).
export async function GET(request: Request): Promise<Response> {
  if (!checkCronRequest(request)) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  let client: ReturnType<typeof dedicatedModeratorClient> | null = null;
  try {
    if (!getEnv().MODERATION_MODEL_T1 || !getEnv().MODERATION_MODEL_T2) {
      return Response.json(
        { ok: true, job: "ai-review", stats: emptyReviewStats() },
        { status: 200 },
      );
    }
    client = dedicatedModeratorClient();
    const result = await runJob({
      job: "ai-review",
      sql: client,
      work: (sql) => drainAiReviews(reviewWorkerDepsFromEnv(sql)),
    });
    if (result.status === "skipped") {
      return Response.json({ skipped: true, job: "ai-review" }, { status: 200 });
    }
    return Response.json(
      { ok: true, job: "ai-review", stats: result.stats },
      { status: 200 },
    );
  } catch {
    return Response.json({ ok: false, error: "job-failed" }, { status: 500 });
  } finally {
    await client?.end({ timeout: 1 }).catch(() => undefined);
  }
}
