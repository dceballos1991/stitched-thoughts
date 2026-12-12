// Query caps and LIKE-pattern building for search (plan 07, D-36/S26).
// Every user term reaches SQL as a bound parameter; the LIKE helpers
// additionally escape the pattern wildcards (% _ \) so a search word
// can never widen into a pattern. All patterns pair with an explicit
// ESCAPE clause at the call site.

/** Longest accepted raw query, in code units (D-36 q cap). Longer reads empty. */
export const MAX_QUERY_CHARS = 100;

/** Default per-group result cap when the caller omits `limit` (D-36). */
export const DEFAULT_SEARCH_LIMIT = 20;

/** Hard server clamp for any caller-supplied limit (S26). */
export const MAX_SEARCH_LIMIT = 50;

/**
 * Server-side limit clamp (S26/E22): omitted or non-finite falls back
 * to the default 20, fractional values floor, values ≤ 0 clamp to 0
 * (empty groups), and anything above 50 clamps to 50. The client
 * limit is never trusted beyond this.
 */
export function clampSearchLimit(limit?: number | null): number {
  if (limit === undefined || limit === null || !Number.isFinite(limit)) {
    return DEFAULT_SEARCH_LIMIT;
  }
  const floored = Math.floor(limit);
  if (floored <= 0) {
    return 0;
  }
  return Math.min(floored, MAX_SEARCH_LIMIT);
}

/** True when the raw query exceeds the q cap and must read as empty groups. */
export function isOverlongQuery(q: string): boolean {
  return typeof q === "string" && q.length > MAX_QUERY_CHARS;
}

/**
 * Escape LIKE wildcards in a term (\ first, so escapes never
 * double-escape). Quotes need no escaping: values travel as bound
 * parameters, never interpolated into SQL text.
 */
export function escapeLike(term: string): string {
  return term.replace(/\\/gu, "\\\\").replace(/%/gu, "\\%").replace(/_/gu, "\\_");
}

/** `contains` LIKE pattern for an escaped term (pair with ESCAPE '\'). */
export function likeContains(term: string): string {
  return `%${escapeLike(term)}%`;
}

/** `starts-with` LIKE pattern for an escaped term (pair with ESCAPE '\'). */
export function likePrefix(term: string): string {
  return `${escapeLike(term)}%`;
}
