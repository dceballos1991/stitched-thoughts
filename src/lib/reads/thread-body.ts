// Viewer-independent cached thread body (plan 06, D-35): the shared
// cache holds public bodies only — no isMine, no keptByMe, no block
// filtering (D-10/R10). Per-viewer fields are overlaid per request by
// overlay.ts. Opening-hidden threads return null here, so hidden text
// is never served from the cached body (E5).
//
// getPublicThreadBody is the 'use cache' loader (internal only —
// never exported to the client; read-actions fetchThread awaits it,
// then applies the overlay). loadPublicThreadBodyUncached is the same
// read without the cache scope, for tests and scripts that run
// outside a Next request. Cache lives (E33): open bodies revalidate
// 60 s / expire 300 s; knotted bodies 3600 s / 604800 s.
import { cacheLife, cacheTag } from "next/cache";
import { truncateToMinute } from "@/lib/time";
import type { Form, Signature } from "@/domain/types";
import {
  fetchHandMarksById,
  fetchKnottedEndsByThreadIds,
  fetchStitchesByThreadIds,
  fetchTagsByThreadIds,
  fetchThreadsByIds,
  isOpeningHidden,
  isoMinute,
  resolveExec,
  type ReadDeps,
} from "./serialize";

export type PublicStitch = {
  id: string;
  /** The stitch this one continues (plan 19); null on the opening. */
  parentStitchId: string | null;
  hand: string;
  signature: Signature;
  penName: string | null;
  text: string;
  /** Live pinned mark id, or null (anonymous, unpinned, or the pin was deleted). */
  handMarkId: string | null;
  createdAt: string;
};

export type PublicThreadBody = {
  id: string;
  form: Form;
  title: string | null;
  lang: string;
  seed: string | null;
  tags: string[];
  createdAt: string;
  knottedAt: string | null;
  stitches: PublicStitch[];
  /** Ends with a strand_knots row (plan 19): per-strand knot state. */
  knottedEndIds: string[];
};

/** The uncached body read: visible stitches in seq order, minute times. */
export async function loadPublicThreadBodyUncached(
  threadId: string,
  deps?: ReadDeps,
): Promise<PublicThreadBody | null> {
  const exec = resolveExec(deps);
  const [threads, stitchesByThread, tagsByThread] = await Promise.all([
    fetchThreadsByIds(exec, [threadId]),
    fetchStitchesByThreadIds(exec, [threadId]),
    fetchTagsByThreadIds(exec, [threadId]),
  ]);
  const thread = threads.get(threadId);
  if (thread === undefined || thread.hidden_at !== null) {
    return null;
  }
  const stitches = stitchesByThread.get(threadId) ?? [];
  if (stitches.length === 0 || isOpeningHidden(stitches)) {
    return null;
  }
  const visible = stitches.filter((stitch) => stitch.hidden_at === null);
  const pinIds = visible
    .filter((stitch) => stitch.signature === "named" && stitch.hand_mark_id !== null)
    .map((stitch) => stitch.hand_mark_id as string);
  const marks = await fetchHandMarksById(exec, pinIds);
  const knottedEndsByThread = await fetchKnottedEndsByThreadIds(exec, [threadId]);
  return {
    id: thread.id,
    form: thread.form as Form,
    title: thread.title,
    lang: thread.lang,
    seed: thread.seed_word,
    tags: tagsByThread.get(threadId) ?? [],
    createdAt: isoMinute(thread.created_at),
    knottedAt:
      thread.knotted_at === null
        ? null
        : truncateToMinute(new Date(thread.knotted_at)).toISOString(),
    stitches: visible.map((stitch) => ({
      id: stitch.id,
      parentStitchId: stitch.parent_stitch_id,
      hand: stitch.hand_id,
      signature: stitch.signature as Signature,
      penName: stitch.display_pen_name,
      text: stitch.text,
      handMarkId:
        stitch.signature === "named" && stitch.hand_mark_id !== null
          ? (marks.get(stitch.hand_mark_id)?.id ?? null)
          : null,
      createdAt: isoMinute(stitch.created_at),
    })),
    knottedEndIds: knottedEndsByThread.get(threadId) ?? [],
  };
}

/**
 * The cached public body. Internal only: the cache scope reads the
 * env-configured database, so tests that inject a client use
 * loadPublicThreadBodyUncached. cacheTag/cacheLife are applied in
 * try/catch so this module also runs under vitest/scripts outside a
 * Next cache scope (where Next throws); in a real request the tag
 * and lifetime always apply.
 */
export async function getPublicThreadBody(
  threadId: string,
): Promise<PublicThreadBody | null> {
  "use cache";
  const body = await loadPublicThreadBodyUncached(threadId);
  try {
    cacheTag(`thread:${threadId}`);
    if (body?.knottedAt !== null && body !== null) {
      cacheLife({ revalidate: 3600, expire: 604800 });
    } else {
      cacheLife({ revalidate: 60, expire: 300 });
    }
  } catch {
    // Outside a Next cache scope (tests, scripts): no caching to configure.
  }
  return body;
}
