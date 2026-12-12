// The public share projection (seo-B): the one server read social
// cards, thread metadata, and JSON-LD are allowed to see. It follows
// the thread-body spine (viewer-independent, the same `thread:<id>`
// cache tag, the same lives) but returns far less: the thread id,
// title, language, the opening stitch's words, its signature and —
// only when that opening was signed named — its pen name, the opening
// day, and a content version. No later stitch text, hand, mark id,
// tag, timestamp finer than the day, count, or rank ever leaves this
// module, and an anonymous opening carries no pen name by
// construction (the signature gate below, not a serializer habit).
//
// Visibility gates, all returning null (the caller then 404s the
// image and omits structured data): the thread is missing or hidden,
// the opening is hidden, or the opening sits in the current minute
// bucket (the same withholding feeds apply, so a just-published
// opening never reaches a crawler cache). With no database
// configured (simulator mode) every read resolves null: shared links
// get a clean 404, never sim seed text server-side.
//
// Invalidation rides the existing plan 06/10 machinery: this loader
// caches under the same `thread:<id>` tag, and publish, knot, hide,
// unhide, and deletion already call invalidateThreads post-commit.
// The versioned image URL (?v= in page metadata) is what unfurler caches see.

import { cacheLife, cacheTag } from "next/cache";
import type { Signature } from "@/domain/types";
import { shareVersion } from "@/features/seo/og-text";
import { invalidateThreads } from "./invalidate";
import {
  dateKeyOf,
  fetchStitchesByThreadIds,
  fetchThreadsByIds,
  isOpeningHidden,
  minuteBucketStart,
  resolveExec,
  toDate,
  type ReadDeps,
} from "./serialize";

/**
 * What a share surface may know about a thread. Server-only: the
 * pen name field exists solely so JSON-LD can attribute a named
 * opening; it is null for every anonymous opening.
 */
export type PublicShareProjection = {
  id: string;
  title: string | null;
  lang: string;
  openingText: string;
  openingSignature: Signature;
  openingPenName: string | null;
  /** The opening stitch's UTC day (YYYY-MM-DD) — the finest time a public surface may carry. */
  openingDay: string;
  /** Content version carried by the ?v= image URL; changes on any visible change. */
  version: string;
};

/** The uncached projection read: visible threads with a settled opening only. */
export async function loadPublicShareProjectionUncached(
  threadId: string,
  deps?: ReadDeps,
): Promise<PublicShareProjection | null> {
  const exec = resolveExec(deps);
  const [threads, stitchesByThread] = await Promise.all([
    fetchThreadsByIds(exec, [threadId]),
    fetchStitchesByThreadIds(exec, [threadId]),
  ]);
  const thread = threads.get(threadId);
  if (thread === undefined || thread.hidden_at !== null) {
    return null;
  }
  const stitches = stitchesByThread.get(threadId) ?? [];
  if (stitches.length === 0 || isOpeningHidden(stitches)) {
    return null;
  }
  const opening = stitches.find((stitch) => stitch.seq === 1);
  if (opening === undefined) {
    return null;
  }
  const bucketStart = minuteBucketStart(deps);
  if (toDate(opening.created_at).getTime() >= bucketStart.getTime()) {
    return null;
  }
  const visibleStitchIds = stitches
    .filter((stitch) => stitch.hidden_at === null)
    .map((stitch) => stitch.id);
  const named =
    opening.signature === "named" && opening.display_pen_name !== null;
  return {
    id: thread.id,
    title: thread.title,
    lang: thread.lang,
    openingText: opening.text,
    openingSignature: opening.signature as Signature,
    openingPenName: named ? opening.display_pen_name : null,
    openingDay: dateKeyOf(opening.created_at),
    version: shareVersion({
      threadId: thread.id,
      title: thread.title,
      openingText: opening.text,
      visibleStitchIds,
    }),
  };
}

/**
 * The cached projection. Same tag and lives as the public thread
 * body, so one invalidation covers both. Any read failure (no
 * database in sim mode, a transient outage) resolves null — callers
 * answer 404/generic, never a 500 with thread text.
 */
export async function getPublicShareProjection(
  threadId: string,
): Promise<PublicShareProjection | null> {
  "use cache";
  let body: PublicShareProjection | null = null;
  try {
    body = await loadPublicShareProjectionUncached(threadId);
  } catch {
    body = null;
  }
  try {
    cacheTag(`thread:${threadId}`);
    // The projection carries no knotted state; mirror the body's
    // split by re-reading the cheapest signal available is avoided —
    // a short life for a null (a just-published opening must appear
    // promptly) and the knotted life is unnecessary here because the
    // versioned URL, not the cache, is the unfurler contract.
    cacheLife({ revalidate: 60, expire: 300 });
  } catch {
    // Outside a Next cache scope (tests, scripts): no caching to configure.
  }
  return body;
}

/**
 * The hide hook for share surfaces (seo-B): the projection shares
 * the `thread:<id>` tag, so plan 10's post-commit invalidateThreads
 * call already purges it. This named hook exists so future share
 * callers state their dependency explicitly; plan 06/10 files need
 * no edit for it.
 */
export function invalidateShareProjection(threadId: string): void {
  invalidateThreads([threadId]);
}
