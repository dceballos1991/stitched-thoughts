// Cache invalidation helpers (plan 06, D-35/E33/E40). Server-only.
//
// Call sites (always inside the mutation action, post-commit — never
// by returning ids to the client):
// - plan 05 publish, knot, and account deletion -> invalidateThreads
// - plan 11 set/clear hand mark and steward clearMarkPins -> both
// - plan 10 hide/unhide -> both
// - plan 11 writer clear and plan 10 steward mark hide additionally
//   call invalidateHandMarks with the cleared mark ids, so the D-51
//   public lookup never serves a cleared stroke body
// Publish and knot call invalidateThreads before responding, so the
// author's next fetchThread/fetchFeedPage never serves the
// pre-write body (read-your-own-writes, E33).
//
// updateTag throws outside a Next request/action context (tests,
// scripts); the helpers swallow that so the same call sites run in
// the integration harness, where no cache exists to invalidate.
import { updateTag } from "next/cache";

/** Invalidate the shared bodies of these threads (one thread:<id> tag each). */
export function invalidateThreads(ids: readonly string[]): void {
  for (const id of ids) {
    try {
      updateTag(`thread:${id}`);
    } catch {
      // No active Next cache scope: nothing to invalidate.
    }
  }
}

/** Invalidate public hand-mark lookup entries (one mark:<id> tag each, D-51). */
export function invalidateHandMarks(ids: readonly string[]): void {
  for (const id of ids) {
    try {
      updateTag(`mark:${id}`);
    } catch {
      // No active Next cache scope: nothing to invalidate.
    }
  }
}

/** Invalidate one writer's writer-scoped cache entries (writer:<penName>). */
export function invalidateWriter(penName: string): void {
  try {
    updateTag(`writer:${penName}`);
  } catch {
    // No active Next cache scope: nothing to invalidate.
  }
}
