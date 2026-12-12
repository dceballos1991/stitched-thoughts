// Public hand-mark lookup (plan 14c, D-51): the frozen FeedCard
// (D-34) carries hand-mark ids only, so HTTP-mode cards resolve the
// stroke bodies for their visible slice through this read instead.
// It is viewer-independent like the cached thread body (D-35): one
// `mark:<id>` cache tag per requested id, invalidated post-commit by
// the writer clear (plan 11) and the steward hide (plan 10); the
// 60 s / 300 s life bounds any other path that removes a mark
// (account deletion nulls the pins, so cards stop asking).
//
// Public means pinned: a mark is served only while `deleted_at` is
// null, its strokes survive, and at least one named, non-hidden
// stitch in a non-hidden thread pins it (the same visibility the
// card assembly applied when it shipped the id). Deleted, hidden,
// never-pinned, and unknown ids simply do not resolve. The payload
// is the domain HandMark only — no writer id ever leaves the server.
import { cacheLife, cacheTag } from "next/cache";
import type { HandMark } from "@/domain/types";
import { markFromRow, resolveExec, type ReadDeps } from "./serialize";

/** Cap on ids per lookup; a feed page's visible slice stays far below it. */
export const HAND_MARK_LOOKUP_LIMIT = 200;

const MARK_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Dedupe, drop non-UUID strings, and cap — the only input shaping a public read needs. */
export function normalizeHandMarkIds(ids: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (typeof id !== "string" || !MARK_ID_RE.test(id) || seen.has(id)) {
      continue;
    }
    seen.add(id);
    out.push(id);
    if (out.length >= HAND_MARK_LOOKUP_LIMIT) {
      break;
    }
  }
  return out;
}

/** The uncached public lookup: found marks in requested-id order. */
export async function loadPublicHandMarksUncached(
  markIds: readonly string[],
  deps?: ReadDeps,
): Promise<HandMark[]> {
  const wanted = normalizeHandMarkIds(markIds);
  if (wanted.length === 0) {
    return [];
  }
  const exec = resolveExec(deps);
  const rows = (await exec`
    select hm.id, hm.width, hm.height, hm.strokes, hm.created_at
    from hand_marks hm
    where hm.id = any(${wanted})
      and hm.deleted_at is null
      and hm.strokes is not null
      and exists (
        select 1 from stitches s
        join threads t on t.id = s.thread_id
        where s.hand_mark_id = hm.id
          and s.signature = 'named'
          and s.hidden_at is null
          and t.hidden_at is null
          and not exists (
            select 1 from stitches o
            where o.thread_id = s.thread_id and o.seq = 1
              and o.hidden_at is not null
          )
      )`) as unknown as {
    id: string;
    width: number;
    height: number;
    strokes: unknown;
    created_at: Date | string;
  }[];
  const byId = new Map<string, HandMark>();
  for (const row of rows) {
    byId.set(row.id, markFromRow(row));
  }
  return wanted.flatMap((id) => {
    const mark = byId.get(id);
    return mark === undefined ? [] : [mark];
  });
}

/**
 * The cached public lookup behind the read action. cacheTag per id
 * and the open-body life are applied in try/catch so this module
 * also runs under vitest/scripts outside a Next cache scope (the
 * thread-body.ts pattern); in a real request the tag and lifetime
 * always apply.
 */
export async function getPublicHandMarks(
  markIds: readonly string[],
): Promise<HandMark[]> {
  "use cache";
  const marks = await loadPublicHandMarksUncached(markIds);
  try {
    for (const id of normalizeHandMarkIds(markIds)) {
      cacheTag(`mark:${id}`);
    }
    cacheLife({ revalidate: 60, expire: 300 });
  } catch {
    // Outside a Next cache scope (tests, scripts): no caching to configure.
  }
  return marks;
}
