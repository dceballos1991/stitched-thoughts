// GET /api/poll (plan 08, D-38): the single quantised poll endpoint —
// bell rows, your-move heads, and the unread count in one response.
// Session cookie only; there is deliberately no rate-limit bucket and
// no query-string secret on this route (S19 clamp only). Responses are
// never shared-cacheable (D-38/S18).
import { getDbClientFromEnv } from "@/db/client";
import { getFreshSession } from "@/lib/auth/require-writer";
import {
  createLifecycleDelivery,
  lifecycleAppBaseUrl,
} from "@/lib/email/lifecycle-delivery";
import { kickLifecycleDrain } from "@/lib/email/send-jobs";
import {
  getPoll,
  parsePollLimit,
  type PollResponse,
} from "@/lib/notifications/poll-service";

const POLL_HEADERS = {
  "Cache-Control": "private, no-cache, no-store",
  Vary: "Cookie",
} as const;

export type PollSession = { userId: string; sessionTokenHash: string };

export type PollRouteDeps = {
  resolveSession: (request: Request) => Promise<PollSession | null>;
  loadPoll: (input: {
    userId: string;
    sessionTokenHash: string;
    cursor: string | null;
    limit: number;
  }) => Promise<PollResponse>;
};

function json(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: { ...POLL_HEADERS } });
}

/**
 * Handler core with injected session/poll seams (unit-tested without a
 * cookie or a database). Signed-out gets a generic 401; loader failures
 * get a generic 502-style body with no internal detail. The bell
 * payload itself is assembled by poll-service.
 */
export async function handlePoll(
  request: Request,
  deps: PollRouteDeps,
): Promise<Response> {
  let session: PollSession | null;
  try {
    session = await deps.resolveSession(request);
  } catch {
    session = null;
  }
  if (session === null) {
    return json({ error: "signed-out" }, 401);
  }

  const { searchParams } = new URL(request.url);
  const cursor = searchParams.get("cursor");
  const limit = parsePollLimit(searchParams.get("limit"));

  try {
    const payload = await deps.loadPoll({
      userId: session.userId,
      sessionTokenHash: session.sessionTokenHash,
      cursor,
      limit,
    });
    return json(payload, 200);
  } catch {
    return json({ error: "poll-failed" }, 500);
  }
}

async function resolveSessionFromCookie(
  request: Request,
): Promise<PollSession | null> {
  // Fresh verified session (cookie cache bypassed so the stored token
  // hash handed to the definers is exact); DB-backed, no cache.
  const fresh = await getFreshSession(request.headers);
  if (fresh === null) return null;
  return { userId: fresh.userId, sessionTokenHash: fresh.sessionTokenHash };
}

export async function GET(request: Request): Promise<Response> {
  // Opportunistic lifecycle drain (plan 21, G4): after() runs the
  // work post-response; with the master switch off this is a pure
  // env check and opens nothing. Awaited only to register the hook
  // inside request scope.
  await kickLifecycleDrain({
    deliver: createLifecycleDelivery({ appBaseUrl: lifecycleAppBaseUrl() }),
  });
  return handlePoll(request, {
    resolveSession: resolveSessionFromCookie,
    loadPoll: ({ userId, sessionTokenHash, cursor, limit }) =>
      getPoll(
        { sql: getDbClientFromEnv().sql },
        { userId, sessionTokenHash, cursor, limit },
      ),
  });
}
