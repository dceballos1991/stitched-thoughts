// Strands: a thread can split; each path from the opening to an end is a
// strand (binding rules `docs/plans/strands-rules.md`, contract ST0).
// Pure graph helpers over parent links; no React, no I/O. Stitches
// written before strands (parent absent at runtime) fall back to array
// order, which is the linear chain every producer maintains. Copy
// vocabulary is "strand" / "split" only — never branch/fork/tree.
import type { Stitch, StrandRef } from "./types";

/** At most 3 strands per thread (rules §3). */
export const MAX_STRANDS_PER_THREAD = 3;
/** A stitch has at most 2 continuations (rules §3). */
export const MAX_CONTINUATIONS_PER_STITCH = 2;

type StitchLike = Pick<Stitch, "id" | "parentStitchId">;

/**
 * The parent of the stitch at `index`: its recorded parent when the
 * field is present, else the previous stitch in array order (the
 * opening at index 0 has none). The fallback only ever fires on a
 * pre-strand payload (`parentStitchId` absent at runtime); served
 * stitches always carry the field.
 */
export function parentIdOf(stitches: readonly StitchLike[], index: number): string | null {
  const stitch = stitches[index];
  if (stitch === undefined) return null;
  if (stitch.parentStitchId !== undefined) return stitch.parentStitchId;
  return index > 0 ? (stitches[index - 1]?.id ?? null) : null;
}

/** stitch id -> child stitch ids, in array (publish) order. */
export function childrenMap(thread: { stitches: readonly Stitch[] }): Map<string, string[]> {
  const children = new Map<string, string[]>();
  thread.stitches.forEach((stitch, index) => {
    const parent = parentIdOf(thread.stitches, index);
    if (parent !== null) {
      const list = children.get(parent) ?? [];
      list.push(stitch.id);
      children.set(parent, list);
    }
  });
  return children;
}

/**
 * The path from the opening to `endId`, opening first; empty when the
 * end is unknown. On a per-viewer visible subset whose parent chain
 * leaves the subset (a blocked ancestor), the path starts at the
 * earliest ancestor still present. Cycle-safe on hostile payloads.
 */
export function strandOf<T extends Stitch>(
  thread: { stitches: readonly T[] },
  endId: string,
): T[] {
  const byId = new Map(thread.stitches.map((stitch) => [stitch.id, stitch]));
  const indexOf = new Map(thread.stitches.map((stitch, index) => [stitch.id, index]));
  const path: T[] = [];
  let cursor: T | undefined = byId.get(endId);
  const seen = new Set<string>();
  while (cursor !== undefined && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    path.unshift(cursor);
    const parent = parentIdOf(thread.stitches, indexOf.get(cursor.id) ?? -1);
    cursor = parent === null ? undefined : byId.get(parent);
  }
  return path;
}

/** How many stitches lie on the path from the opening to `stitchId` inclusive (0 when unknown). */
export function strandDepth(thread: { stitches: readonly Stitch[] }, stitchId: string): number {
  return strandOf(thread, stitchId).length;
}

/**
 * Every stitch below `stitchId` (never the stitch itself), in array
 * (publish) order. These are the "new stitch(es)" a `thread-moved`
 * publish carries (rules §2): everything that landed under the stitch
 * the writer was continuing, which they had not seen.
 */
export function descendantStitches(thread: { stitches: readonly Stitch[] }, stitchId: string): Stitch[] {
  const children = childrenMap(thread);
  const below = new Set<string>();
  const stack = [...(children.get(stitchId) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id === undefined || below.has(id)) continue;
    below.add(id);
    stack.push(...(children.get(id) ?? []));
  }
  return thread.stitches.filter((stitch) => below.has(stitch.id));
}

/**
 * Every strand path, opening first, ordered by creation (rules §9):
 * a strand is created by the stitch that arrives as a later sibling
 * at a split — the second continuation of their shared parent — so
 * each path's birth is its last such stitch's array position (the
 * original strand, which never takes a later sibling, is born at the
 * opening, position -1, and so always sorts first). Extending a
 * strand moves its end but never its birth, so positions are stable
 * while a thread grows. Ties cannot occur between distinct strands;
 * array order breaks them defensively.
 */
export function strandPaths(thread: { stitches: readonly Stitch[] }): Stitch[][] {
  const children = childrenMap(thread);
  const ends = thread.stitches.filter((stitch) => (children.get(stitch.id) ?? []).length === 0);
  if (ends.length === 0) {
    const last = thread.stitches[thread.stitches.length - 1];
    return last === undefined ? [] : [strandOf(thread, last.id)];
  }
  const paths = ends.map((end) => strandOf(thread, end.id));
  if (paths.length <= 1) return paths;
  const indexOf = new Map(thread.stitches.map((stitch, index) => [stitch.id, index]));
  const creationIndex = (path: readonly Stitch[]): number => {
    let born = -1;
    for (const stitch of path) {
      const index = indexOf.get(stitch.id) ?? -1;
      const parent = parentIdOf(thread.stitches, index);
      if (parent === null) continue;
      const siblings = children.get(parent) ?? [];
      if (siblings.length > 1 && siblings[0] !== stitch.id) born = index;
    }
    return born;
  };
  return paths
    .map((path, order) => ({ path, order, at: creationIndex(path) }))
    .sort((a, b) => a.at - b.at || a.order - b.order)
    .map((entry) => entry.path);
}

/**
 * The reading default (rules §9): the strand holding the most recent
 * stitch. Stitch arrays are in publish order in every producer, so
 * the last stitch is the most recent and is always an end; its path
 * is the default strand. Empty when the thread has no stitches.
 */
export function defaultStrand(thread: { stitches: readonly Stitch[] }): Stitch[] {
  const last = thread.stitches[thread.stitches.length - 1];
  return last === undefined ? [] : strandOf(thread, last.id);
}

/** How many leading stitches every strand shares (the trunk before the first split). */
export function sharedPrefixLength(paths: readonly (readonly Stitch[])[]): number {
  const first = paths[0];
  if (first === undefined) return 0;
  if (paths.length <= 1) return first.length;
  let length = 0;
  for (let index = 0; index < first.length; index += 1) {
    const id = first[index]?.id;
    if (id !== undefined && paths.every((path) => path[index]?.id === id)) {
      length += 1;
    } else {
      break;
    }
  }
  return length;
}

/**
 * The `Thread.strands` projection for a thread: one { endStitchId,
 * length, knotted } per strand path, in creation order. A strand is
 * knotted when the whole thread is knotted (`knottedAt` set — by
 * definition every strand is), when its end is in `knottedEndIds`
 * (the sim/server store of per-strand knots), or when the carried
 * `strands` already say so (re-deriving over a visible subset keeps
 * the whole thread's knot state). Lengths always recompute from the
 * paths given, so a visible subset reports subset lengths.
 */
export function deriveStrands(
  thread: { stitches: readonly Stitch[]; knottedAt: string | null; strands?: readonly StrandRef[] },
  knottedEndIds?: Iterable<string>,
): StrandRef[] {
  const knottedEnds = new Set(knottedEndIds ?? []);
  const known = new Map((thread.strands ?? []).map((strand) => [strand.endStitchId, strand.knotted]));
  return strandPaths(thread).map((path) => {
    const endId = path[path.length - 1]?.id ?? "";
    return {
      endStitchId: endId,
      length: path.length,
      knotted:
        thread.knottedAt !== null || knottedEnds.has(endId) || (known.get(endId) ?? false),
    };
  });
}
