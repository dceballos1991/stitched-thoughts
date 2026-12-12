// Feed pages (plan 06, D-33): open candidates through the partial
// indexes plus the shared pure rotation, knotted/following keysets.
// Every page applies the one visibility predicate from serialize.ts
// (hidden, opening-block, reader languages, current-bucket
// withholding). The stored threads.bucket column is never read for
// ordering; bucket and ageing promotion are computed at read (E36).
import { createHmac } from "node:crypto";
import type { PendingQuery, Row } from "postgres";

type Fragment = PendingQuery<Row[]>;
import {
  hashSeed,
  LIMITS,
  OPEN_AGEING_IDLE_DAYS,
  OPEN_AGEING_MIN_STITCHES,
  openBucketForCount,
  THREAD_MAX_STITCHES,
  type OpenBucket,
} from "@/domain/rules";
// THREAD_MAX_STITCHES stays for the per-strand cap test in
// allStrandsAtCap below (plan 19).
import type { FeedPage } from "@/data/feed-card";
import {
  assembleFeedCards,
  dateKeyOf,
  fetchBlockedHands,
  isoMinute,
  minuteBucketStart,
  resolveExec,
  resolveNow,
  toDate,
  viewerReadLanguages,
  withViewerTx,
  type ReadDeps,
  type SqlExec,
  type Viewer,
} from "./serialize";

export const FEED_PAGE_SIZE = 20;
/** Bounded candidate set per open page (D-33). */
export const OPEN_CANDIDATE_LIMIT = 150;

// --- opaque cursors -------------------------------------------------

export function encodeCursor(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

/** Decoded cursor payload, or null on any tamper/malformation (callers fall back to page one). */
export function decodeCursor(cursor: string | undefined | null): Record<string, unknown> | null {
  if (cursor === undefined || cursor === null || cursor === "") {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function cursorString(payload: Record<string, unknown> | null, key: string): string | null {
  const value = payload?.[key];
  return typeof value === "string" && value !== "" ? value : null;
}

// --- open-feed ordering (shared pure rotation, sim parity) ----------

export type OpenCandidate = {
  threadId: string;
  /** Visible stitches (hidden/withheld/blocked excluded) — the bucket input. */
  visibleStitchCount: number;
  /**
   * Whether every strand path over the visible set is at its cap
   * (plan 19, rules section 5): a thread with one capped and one open
   * strand stays an open candidate. Computed from stored per-stitch
   * counts along parent walks by fetchOpenCandidateCounts.
   */
  allStrandsAtCap: boolean;
  /** Word-pool units over the visible set (stored per-stitch counts). */
  wordUnits: number;
  /** Char-pool graphemes over the visible set. */
  charUnits: number;
  /** Max visible created_at, ISO. */
  lastStitchAt: string;
  /** Local YYYY-MM-DD of the last visible stitch (viewer timezone). */
  lastStitchDateKey: string;
  /** Thread created_at, ISO (hash tie-break parity with the sim). */
  createdAt: string;
};

function dateKeyNumber(dateKey: string): number | null {
  const year = Number(dateKey.slice(0, 4));
  const month = Number(dateKey.slice(5, 7));
  const day = Number(dateKey.slice(8, 10));
  if (!Number.isFinite(year + month + day) || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function isPromoted(candidate: OpenCandidate, dateKey: string): boolean {
  if (candidate.visibleStitchCount < OPEN_AGEING_MIN_STITCHES) {
    return false;
  }
  const from = dateKeyNumber(candidate.lastStitchDateKey);
  const to = dateKeyNumber(dateKey);
  return from !== null && to !== null && to - from >= OPEN_AGEING_IDLE_DAYS;
}

const OPEN_BUCKET_ROTATION: readonly OpenBucket[] = [
  "just-opened",
  "moving",
  "nearly-knotted",
];

/**
 * Order open candidates exactly as the sim's openFeed does: bucket by
 * visible count, ageing-promoted first inside a bucket, hash order by
 * FNV-1a(`${dateKey}:${viewerKey}:${threadId}`), then round-robin the
 * buckets. Full threads drop out per strand (plan 19): a candidate is
 * full when every strand path over its visible set is at cap, as the
 * sim's isFull drops them. On a linear thread this is exactly the old
 * whole-thread test (8 stitches, or either unit cap over the path).
 */
export function orderOpenCandidates(
  candidates: readonly OpenCandidate[],
  opts: { dateKey: string; viewerKey: string },
): OpenCandidate[] {
  const eligible = candidates.filter((c) => !c.allStrandsAtCap);
  const hashes = new Map<string, number>();
  for (const c of eligible) {
    hashes.set(c.threadId, hashSeed(`${opts.dateKey}:${opts.viewerKey}:${c.threadId}`));
  }
  const byHash = (a: OpenCandidate, b: OpenCandidate): number => {
    const hashA = hashes.get(a.threadId) ?? 0;
    const hashB = hashes.get(b.threadId) ?? 0;
    if (hashA !== hashB) {
      return hashA - hashB;
    }
    if (a.threadId !== b.threadId) {
      return a.threadId < b.threadId ? -1 : 1;
    }
    if (a.createdAt !== b.createdAt) {
      return a.createdAt < b.createdAt ? -1 : 1;
    }
    return 0;
  };
  const queues = new Map<OpenBucket, OpenCandidate[]>([
    ["just-opened", []],
    ["moving", []],
    ["nearly-knotted", []],
  ]);
  for (const bucket of OPEN_BUCKET_ROTATION) {
    const members = eligible.filter(
      (c) => openBucketForCount(c.visibleStitchCount) === bucket,
    );
    const promoted = members.filter((c) => isPromoted(c, opts.dateKey)).sort(byHash);
    const resting = members.filter((c) => !isPromoted(c, opts.dateKey)).sort(byHash);
    queues.set(bucket, [...promoted, ...resting]);
  }
  const cursors = new Map<OpenBucket, number>(
    OPEN_BUCKET_ROTATION.map((bucket) => [bucket, 0] as const),
  );
  const ordered: OpenCandidate[] = [];
  let took = true;
  while (took) {
    took = false;
    for (const bucket of OPEN_BUCKET_ROTATION) {
      const queue = queues.get(bucket) ?? [];
      const cursor = cursors.get(bucket) ?? 0;
      const next = queue[cursor];
      if (next !== undefined) {
        ordered.push(next);
        cursors.set(bucket, cursor + 1);
        took = true;
      }
    }
  }
  return ordered;
}

/**
 * Viewer key for the rotation (P6/F20): HMAC-SHA256(FEED_ORDER_SECRET,
 * `${localDate}:${accountId | "signed-out"}`) — the raw account id or
 * pen name is never hashed directly, and the date in the message
 * rotates the order daily. deps.viewerKey injects a fixed key (the
 * golden vectors' "golden-viewer").
 */
export function feedViewerKey(deps: ReadDeps | undefined, viewer: Viewer, localDateKey: string): string {
  if (deps?.viewerKey !== undefined) {
    return deps.viewerKey;
  }
  const secret = deps?.feedOrderSecret ?? process.env.FEED_ORDER_SECRET ?? "";
  if (secret === "" && process.env.NODE_ENV === "production") {
    throw new Error("FEED_ORDER_SECRET is required to order the open feed.");
  }
  const accountId = viewer.kind === "signed-in" ? viewer.userId : "signed-out";
  return createHmac("sha256", secret).update(`${localDateKey}:${accountId}`).digest("hex");
}

// --- shared SQL fragments --------------------------------------------

function languageClause(exec: SqlExec, langs: readonly string[]): Fragment {
  if (langs.length === 0) {
    return exec``;
  }
  return exec`and (t.lang = any(${[...langs]}) or t.lang = 'und')`;
}

function openingNotHiddenClause(exec: SqlExec): Fragment {
  return exec`and not exists (
    select 1 from stitches o
    where o.thread_id = t.id and o.seq = 1 and o.hidden_at is not null
  )`;
}

function openingNotBlockedClause(exec: SqlExec, viewer: Viewer): Fragment {
  if (viewer.kind !== "signed-in") {
    return exec``;
  }
  return exec`and not exists (
    select 1 from thread_blocks b
    where b.blocker_id = ${viewer.userId}
      and b.thread_id = t.id and b.hand_id = t.opener_hand_id
  )`;
}

/** Local-date expression for a timestamptz column; needs the tz CTE when signed in. */
function localDateExpr(exec: SqlExec, column: Fragment, signedIn: boolean): Fragment {
  return signedIn
    ? exec`((${column} at time zone (select tz from tz))::date)::text`
    : exec`((${column} at time zone 'UTC')::date)::text`;
}

function tzCte(exec: SqlExec, signedIn: boolean): Fragment {
  return signedIn ? exec`with tz as (select restricted.my_timezone() as tz) ` : exec``;
}

type StitchCountRow = {
  id: string;
  thread_id: string;
  hand_id: string;
  parent_stitch_id: string | null;
  count_unit: string;
  word_count: number;
  grapheme_count: number;
  created_at: Date | string;
  local_date: string;
};

/**
 * Whether every strand path over these visible rows is at its cap
 * (plan 19): ends are rows no visible row continues; each end's path
 * walks parents within the set (a missing ancestor truncates the
 * walk, as domain strandOf does) and sums the stored counted columns
 * per unit — word rows' word_count, char rows' grapheme_count.
 */
function allStrandsAtCap(rows: readonly StitchCountRow[]): boolean {
  if (rows.length === 0) return false;
  const byId = new Map(rows.map((row) => [row.id, row]));
  const continued = new Set<string>();
  for (const row of rows) {
    if (row.parent_stitch_id !== null) continued.add(row.parent_stitch_id);
  }
  const ends = rows.filter((row) => !continued.has(row.id));
  if (ends.length === 0) return true;
  return ends.every((end) => {
    let length = 0;
    let wordUnits = 0;
    let charUnits = 0;
    const seen = new Set<string>();
    let cursor: StitchCountRow | undefined = end;
    while (cursor !== undefined && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      length += 1;
      if (cursor.count_unit === "word") {
        wordUnits += cursor.word_count;
      } else {
        charUnits += cursor.grapheme_count;
      }
      cursor =
        cursor.parent_stitch_id === null
          ? undefined
          : byId.get(cursor.parent_stitch_id);
    }
    return (
      length >= THREAD_MAX_STITCHES ||
      wordUnits >= LIMITS.word.thread ||
      charUnits >= LIMITS.char.thread
    );
  });
}

/** Visible-count inputs per candidate thread, from one batched stitch scan. */
async function fetchOpenCandidateCounts(
  exec: SqlExec,
  viewer: Viewer,
  threadIds: readonly string[],
  bucketStart: Date,
): Promise<Map<string, OpenCandidate>> {
  const signedIn = viewer.kind === "signed-in";
  const rows = (await exec`${tzCte(exec, signedIn)}
    select s.id, s.thread_id, s.hand_id, s.parent_stitch_id, s.count_unit,
           s.word_count, s.grapheme_count, s.created_at,
           ${localDateExpr(exec, exec`s.created_at`, signedIn)} as local_date
    from stitches s
    where s.thread_id = any(${[...threadIds]})
      and s.hidden_at is null and s.created_at < ${bucketStart.toISOString()}
    order by s.thread_id, s.seq`) as unknown as StitchCountRow[];
  const blocked = await fetchBlockedHands(exec, viewer, threadIds);
  const byThread = new Map<string, StitchCountRow[]>();
  for (const row of rows) {
    const blockedHands = blocked.get(row.thread_id);
    if (blockedHands !== undefined && blockedHands.has(row.hand_id)) {
      continue;
    }
    const list = byThread.get(row.thread_id) ?? [];
    list.push(row);
    byThread.set(row.thread_id, list);
  }
  const out = new Map<string, OpenCandidate>();
  for (const [threadId, list] of byThread) {
    let wordUnits = 0;
    let charUnits = 0;
    let last: StitchCountRow | undefined;
    for (const row of list) {
      if (row.count_unit === "word") {
        wordUnits += row.word_count;
      } else {
        charUnits += row.grapheme_count;
      }
      if (last === undefined || toDate(row.created_at).getTime() >= toDate(last.created_at).getTime()) {
        last = row;
      }
    }
    if (last !== undefined) {
      out.set(threadId, {
        threadId,
        visibleStitchCount: list.length,
        allStrandsAtCap: allStrandsAtCap(list),
        wordUnits,
        charUnits,
        lastStitchAt: isoMinute(last.created_at),
        lastStitchDateKey: dateKeyOf(last.local_date),
        createdAt: "", // filled by the caller from the thread row
      });
    }
  }
  return out;
}

// --- pages ------------------------------------------------------------

type OpenRow = {
  id: string;
  created_at: Date | string;
  last_local_date: string;
};

/**
 * One open-feed page. Candidates (≤150) come through the partial
 * index filtered by the full predicate; ordering is the shared pure
 * rotation over visible counts. The cursor is an opaque offset into
 * the recomputed day order {d: localDate, o: offset} (E36): stitches
 * landing mid-pagination may duplicate or skip across a page
 * boundary, which is acceptable; a tampered or stale-day cursor
 * restarts at page one. Golden parity is pinned on page one.
 */
export async function getOpenFeedPage(
  viewer: Viewer,
  cursor?: string,
  deps?: ReadDeps,
): Promise<FeedPage> {
  const bucketStart = minuteBucketStart(deps);
  const now = resolveNow(deps);
  const langs = viewerReadLanguages(viewer);
  const signedIn = viewer.kind === "signed-in";

  const run = async (exec: SqlExec): Promise<{ dateKey: string; rows: OpenRow[]; counts: Map<string, OpenCandidate> }> => {
    const dateRows = (await exec`${tzCte(exec, signedIn)}
      select ${localDateExpr(exec, exec`${now.toISOString()}::timestamptz`, signedIn)} as d`) as unknown as { d: string }[];
    const dateKey = dateKeyOf(dateRows[0]?.d ?? now.toISOString());
    const rows = (await exec`${tzCte(exec, signedIn)}
      select t.id, t.created_at,
             ${localDateExpr(exec, exec`t.last_stitch_at`, signedIn)} as last_local_date
      from threads t
      where t.knotted_at is null and t.hidden_at is null
        and t.last_stitch_at < ${bucketStart.toISOString()}
        ${languageClause(exec, langs)}
        ${openingNotHiddenClause(exec)}
        ${openingNotBlockedClause(exec, viewer)}
      order by t.last_stitch_at desc, t.id asc
      limit ${OPEN_CANDIDATE_LIMIT}`) as unknown as OpenRow[];
    const counts = await fetchOpenCandidateCounts(
      exec,
      viewer,
      rows.map((row) => row.id),
      bucketStart,
    );
    for (const row of rows) {
      const candidate = counts.get(row.id);
      if (candidate !== undefined) {
        candidate.createdAt = isoMinute(row.created_at);
      }
    }
    return { dateKey, rows, counts };
  };

  const { dateKey, rows, counts } = signedIn
    ? await withViewerTx(deps, viewer, run)
    : await run(resolveExec(deps));

  const candidates = rows
    .map((row) => counts.get(row.id))
    .filter((candidate): candidate is OpenCandidate => candidate !== undefined);
  const viewerKey = feedViewerKey(deps, viewer, dateKey);
  const ordered = orderOpenCandidates(candidates, { dateKey, viewerKey });

  const decoded = decodeCursor(cursor);
  const cursorDate = cursorString(decoded, "d");
  const cursorOffset = decoded?.o;
  const offset =
    decoded !== null &&
    cursorDate === dateKey &&
    typeof cursorOffset === "number" &&
    Number.isInteger(cursorOffset) &&
    cursorOffset >= 0
      ? cursorOffset
      : 0;
  const pageIds = ordered.slice(offset, offset + FEED_PAGE_SIZE).map((c) => c.threadId);
  const cards = await assembleFeedCards(pageIds, viewer, deps);
  const nextOffset = offset + FEED_PAGE_SIZE;
  return {
    cards,
    nextCursor:
      nextOffset < ordered.length
        ? encodeCursor({ d: dateKey, o: nextOffset })
        : null,
  };
}

type KeysetRow = { id: string; at: Date | string };

async function keysetPage(
  viewer: Viewer,
  cursor: string | undefined,
  deps: ReadDeps | undefined,
  fetchRows: (exec: SqlExec, after: { at: string; id: string } | null) => Promise<KeysetRow[]>,
): Promise<FeedPage> {
  const decoded = decodeCursor(cursor);
  const at = cursorString(decoded, "at");
  const id = cursorString(decoded, "id");
  const after = at !== null && id !== null ? { at, id } : null;
  const rows = await fetchRows(resolveExec(deps), after);
  const page = rows.slice(0, FEED_PAGE_SIZE);
  const cards = await assembleFeedCards(
    page.map((row) => row.id),
    viewer,
    deps,
  );
  const last = page[page.length - 1];
  return {
    cards,
    nextCursor:
      rows.length > FEED_PAGE_SIZE && last !== undefined
        ? encodeCursor({ at: isoMinute(last.at), id: last.id })
        : null,
  };
}

/** Knotted page: keyset (knotted_at desc, id desc), same predicate as open. */
export async function getKnottedPage(
  viewer: Viewer,
  cursor?: string,
  deps?: ReadDeps,
): Promise<FeedPage> {
  const bucketStart = minuteBucketStart(deps);
  const langs = viewerReadLanguages(viewer);
  return keysetPage(viewer, cursor, deps, async (exec, after) => {
    const afterClause =
      after === null
        ? exec``
        : exec`and (t.knotted_at, t.id) < (${after.at}::timestamptz, ${after.id}::uuid)`;
    const rows = (await exec`
      select t.id, t.knotted_at as at
      from threads t
      where t.knotted_at is not null and t.hidden_at is null
        and t.last_stitch_at < ${bucketStart.toISOString()}
        ${languageClause(exec, langs)}
        ${openingNotHiddenClause(exec)}
        ${openingNotBlockedClause(exec, viewer)}
        ${afterClause}
      order by t.knotted_at desc, t.id desc
      limit ${FEED_PAGE_SIZE + 1}`) as unknown as KeysetRow[];
    return rows;
  });
}

/**
 * Following page: distinct threads with a named, non-hidden stitch by
 * a followed writer, keyset (last_stitch_at desc, id desc). Signed
 * out there is no following set: an empty page.
 */
export async function getFollowingPage(
  viewer: Viewer,
  cursor?: string,
  deps?: ReadDeps,
): Promise<FeedPage> {
  if (viewer.kind !== "signed-in") {
    return { cards: [], nextCursor: null };
  }
  const bucketStart = minuteBucketStart(deps);
  const langs = viewerReadLanguages(viewer);
  const userId = viewer.userId;
  return keysetPage(viewer, cursor, deps, async (exec, after) => {
    const afterClause =
      after === null
        ? exec``
        : exec`and (t.last_stitch_at, t.id) < (${after.at}::timestamptz, ${after.id}::uuid)`;
    const rows = (await exec`
      select t.id, t.last_stitch_at as at
      from threads t
      where t.hidden_at is null
        and t.last_stitch_at < ${bucketStart.toISOString()}
        ${languageClause(exec, langs)}
        ${openingNotHiddenClause(exec)}
        ${openingNotBlockedClause(exec, viewer)}
        and exists (
          select 1 from stitches s
          join writer_profiles wp on wp.pen_name = s.display_pen_name
          join follows f on f.following_id = wp.user_id
          where s.thread_id = t.id and s.signature = 'named'
            and s.hidden_at is null and f.follower_id = ${userId}
        )
        ${afterClause}
      order by t.last_stitch_at desc, t.id desc
      limit ${FEED_PAGE_SIZE + 1}`) as unknown as KeysetRow[];
    return rows;
  });
}
