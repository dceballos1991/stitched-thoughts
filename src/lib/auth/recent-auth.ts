import { StitchedError } from "@/data/errors";
import { getFreshSession, type FreshSession } from "./require-writer";

// Recent authentication (D-04, D-21): session created <10 minutes
// ago, derived from a fresh DB-backed session read. Definers
// re-derive the same rule in SQL from session.created_at; this
// app-side gate exists so actions can refuse before any definer
// call and so HTTP surfaces can answer cleanly.

export const RECENT_AUTH_WINDOW_MS = 600_000;

export function isRecentSession(
  sessionCreatedAt: Date,
  now: Date = new Date(),
): boolean {
  const age = now.getTime() - sessionCreatedAt.getTime();
  return age >= 0 && age < RECENT_AUTH_WINDOW_MS;
}

/**
 * Fresh session with recent auth, or a throw: `signed-out` with no
 * session, `not-allowed` when the session is older than 10
 * minutes. Plan 05 deletion and plan 03 passkey enrol/delete gate
 * on this.
 */
export async function requireRecentAuth(
  headers?: Headers,
): Promise<FreshSession> {
  const fresh = await getFreshSession(headers);
  if (!fresh) throw new StitchedError("signed-out");
  if (!isRecentSession(fresh.sessionCreatedAt)) {
    throw new StitchedError("not-allowed");
  }
  return fresh;
}
