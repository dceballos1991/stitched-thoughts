// Per-viewer FeedCard assembly (plan 06, D-34/R9): the visibility
// predicate applied once here, batched hand-mark resolution, and the
// newest-pin resolution plan 06 solely owns (E14; profile.ts and plan
// 07's writers group import it from here).
//
// Visibility predicate (state once, apply everywhere — E5/S9):
// - opening hidden (threads.hidden_at, or the seq-1 stitch's hidden_at):
//   the thread is entirely excluded; the body loader returns null.
// - non-opening hidden stitch: excluded from bodies, cards, snippets.
// - feed quantisation: a stitch in the current minute bucket
//   (created_at >= date_trunc('minute', now)) is invisible in feed
//   cards; feed loaders additionally exclude a thread whose newest
//   stitch sits in the current bucket. Thread bodies are NOT withheld.
// - opening-block: threads.opener_hand_id in the viewer's blocked set
//   for that thread is excluded entirely; other blocked hands only
//   filter the display list (D-10/R10, block hides, never withholds).
//
// No query here joins restricted.* tables; the only restricted access
// is EXECUTE on the 02b definers (my_hand, my_spool, my_timezone,
// my_anonymous_stitches) inside a transaction whose first statement
// sets the session-token-hash GUC transaction-locally (D-04/E21).
// Signed-out viewers make zero definer calls. No payload selects
// timezone, threads.keep_count, rank_score, or rank_band (R9/P2).
import { deriveStrands, feedCardForThread, normalizeReadLanguages } from "@/domain/rules";
import { setWriterGuc } from "@/lib/auth/require-writer";
import { truncateToMinute } from "@/lib/time";
import { getDbClientFromEnv } from "@/db/client";
import type { FeedCard, Form, HandMark, Signature, Stitch, Thread } from "@/domain/types";
import type { Sql, TransactionSql } from "postgres";

export type SqlExec = Sql | TransactionSql;

export type ReadDeps = {
  /** Begin-capable client (definer transactions run on it). */
  sql?: Sql;
  /** Explicit executor override; defaults to sql or the env client. */
  exec?: SqlExec;
  /** Clock injection for tests (bucket withholding, spool today). */
  now?: Date;
  /** FEED_ORDER_SECRET override (tests); falls back to env. */
  feedOrderSecret?: string;
  /** Fixed viewer key injection (golden-vector tests, plan 04). */
  viewerKey?: string;
};

/**
 * The reader every loader assembles for. Signed-in identity comes from
 * the verified session (plan 03's getFreshSession/sessionTokenHash);
 * read-actions.ts resolves it from the request headers. readLanguages
 * are primary subtags; [] means all languages.
 */
export type Viewer =
  | { kind: "signed-out"; readLanguages: string[] }
  | {
      kind: "signed-in";
      userId: string;
      sessionTokenHash: string;
      penName: string | null;
      claimed: boolean;
      readLanguages: string[];
    };

export type SignedInViewer = Extract<Viewer, { kind: "signed-in" }>;

export function signedOutViewer(readLanguages: string[] = []): Viewer {
  return { kind: "signed-out", readLanguages };
}

export function isSignedIn(viewer: Viewer): viewer is SignedInViewer {
  return viewer.kind === "signed-in";
}

export function viewerReadLanguages(viewer: Viewer): string[] {
  return normalizeReadLanguages(viewer.readLanguages);
}

export function resolveSqlClient(deps?: ReadDeps): Sql {
  return deps?.sql ?? getDbClientFromEnv().sql;
}

export function resolveExec(deps?: ReadDeps): SqlExec {
  return deps?.exec ?? resolveSqlClient(deps);
}

export function resolveNow(deps?: ReadDeps): Date {
  return deps?.now ?? new Date();
}

/** The current-minute bucket start: stitches at or after it are withheld from feeds. */
export function minuteBucketStart(deps?: ReadDeps): Date {
  return truncateToMinute(resolveNow(deps));
}

export function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/** Serialised minute-truncated ISO time (R8/D-37): the only clock format payloads carry. */
export function isoMinute(value: Date | string): string {
  return truncateToMinute(toDate(value)).toISOString();
}

/** YYYY-MM-DD of a date column value (string, or a Date at UTC midnight). */
export function dateKeyOf(value: Date | string): string {
  if (typeof value === "string") {
    return value.slice(0, 10);
  }
  const year = String(value.getUTCFullYear()).padStart(4, "0");
  const month = String(value.getUTCMonth() + 1).padStart(2, "0");
  const day = String(value.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Run `run` inside a transaction with the writer GUC set first (E21/S1). */
export async function withViewerTx<T>(
  deps: ReadDeps | undefined,
  viewer: SignedInViewer,
  run: (tx: SqlExec) => Promise<T>,
): Promise<T> {
  const client = resolveSqlClient(deps);
  return client.begin(async (tx) => {
    await setWriterGuc(tx, viewer.sessionTokenHash);
    return run(tx);
  }) as unknown as Promise<T>;
}

type ThreadRow = {
  id: string;
  form: string;
  title: string | null;
  lang: string;
  seed_word: string | null;
  opener_hand_id: string;
  created_at: Date | string;
  knotted_at: Date | string | null;
  hidden_at: Date | string | null;
};

export type StitchRow = {
  id: string;
  thread_id: string;
  hand_id: string;
  parent_stitch_id: string | null;
  seq: number;
  signature: string;
  display_pen_name: string | null;
  hand_mark_id: string | null;
  text: string;
  word_count: number;
  grapheme_count: number;
  count_unit: string;
  created_at: Date | string;
  hidden_at: Date | string | null;
};

export function markFromRow(row: {
  id: string;
  width: number;
  height: number;
  strokes: unknown;
  created_at: Date | string;
}): HandMark {
  return {
    id: row.id,
    width: Number(row.width),
    height: Number(row.height),
    strokes: (Array.isArray(row.strokes) ? row.strokes : []) as number[][],
    createdAt: isoMinute(row.created_at),
  };
}

/** One batched IN query resolves every distinct live pin on a page (R3: deleted marks excluded). */
export async function fetchHandMarksById(
  exec: SqlExec,
  markIds: readonly string[],
): Promise<Map<string, HandMark>> {
  const out = new Map<string, HandMark>();
  const ids = [...new Set(markIds)];
  if (ids.length === 0) {
    return out;
  }
  const rows = (await exec`
    select id, width, height, strokes, created_at
    from hand_marks
    where id = any(${ids}) and deleted_at is null`) as unknown as {
    id: string;
    width: number;
    height: number;
    strokes: unknown;
    created_at: Date | string;
  }[];
  for (const row of rows) {
    out.set(row.id, markFromRow(row));
  }
  return out;
}

/** The viewer's blocked hands for these threads; empty (no query) when signed out. */
export async function fetchBlockedHands(
  exec: SqlExec,
  viewer: Viewer,
  threadIds: readonly string[],
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  if (!isSignedIn(viewer) || threadIds.length === 0) {
    return out;
  }
  const rows = (await exec`
    select thread_id, hand_id from thread_blocks
    where blocker_id = ${viewer.userId} and thread_id = any(${[...threadIds]})`) as unknown as {
    thread_id: string;
    hand_id: string;
  }[];
  for (const row of rows) {
    const set = out.get(row.thread_id) ?? new Set<string>();
    set.add(row.hand_id);
    out.set(row.thread_id, set);
  }
  return out;
}

/**
 * The viewer's own hand per thread via the lookup-only my_hand
 * definer (never creates a hand, S32): one call per thread inside one
 * read transaction, signed-in only.
 */
export async function fetchMyHands(
  deps: ReadDeps | undefined,
  viewer: Viewer,
  threadIds: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!isSignedIn(viewer) || threadIds.length === 0) {
    return out;
  }
  await withViewerTx(deps, viewer, async (tx) => {
    for (const threadId of threadIds) {
      const rows = (await tx`
        select restricted.my_hand(${threadId}) as hand_id`) as unknown as {
        hand_id: string | null;
      }[];
      const handId = rows[0]?.hand_id;
      if (handId !== null && handId !== undefined) {
        out.set(threadId, handId);
      }
    }
  });
  return out;
}

export async function fetchThreadsByIds(
  exec: SqlExec,
  threadIds: readonly string[],
): Promise<Map<string, ThreadRow>> {
  const out = new Map<string, ThreadRow>();
  if (threadIds.length === 0) {
    return out;
  }
  const rows = (await exec`
    select id, form, title, lang, seed_word, opener_hand_id,
           created_at, knotted_at, hidden_at
    from threads where id = any(${[...threadIds]})`) as unknown as ThreadRow[];
  for (const row of rows) {
    out.set(row.id, row);
  }
  return out;
}

export async function fetchStitchesByThreadIds(
  exec: SqlExec,
  threadIds: readonly string[],
): Promise<Map<string, StitchRow[]>> {
  const out = new Map<string, StitchRow[]>();
  if (threadIds.length === 0) {
    return out;
  }
  const rows = (await exec`
    select id, thread_id, hand_id, parent_stitch_id, seq, signature,
           display_pen_name, hand_mark_id, text, word_count,
           grapheme_count, count_unit, created_at, hidden_at
    from stitches
    where thread_id = any(${[...threadIds]})
    order by thread_id, seq`) as unknown as StitchRow[];
  for (const row of rows) {
    const list = out.get(row.thread_id) ?? [];
    list.push(row);
    out.set(row.thread_id, list);
  }
  return out;
}

/** Per-strand knot ends per thread (plan 19): strand_knots rows by thread. */
export async function fetchKnottedEndsByThreadIds(
  exec: SqlExec,
  threadIds: readonly string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (threadIds.length === 0) {
    return out;
  }
  const rows = (await exec`
    select thread_id, end_stitch_id from strand_knots
    where thread_id = any(${[...threadIds]})`) as unknown as {
    thread_id: string;
    end_stitch_id: string;
  }[];
  for (const row of rows) {
    const list = out.get(row.thread_id) ?? [];
    list.push(row.end_stitch_id);
    out.set(row.thread_id, list);
  }
  return out;
}

export async function fetchTagsByThreadIds(
  exec: SqlExec,
  threadIds: readonly string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (threadIds.length === 0) {
    return out;
  }
  const rows = (await exec`
    select thread_id, tag_id from thread_tags
    where thread_id = any(${[...threadIds]})
    order by thread_id, position`) as unknown as {
    thread_id: string;
    tag_id: string;
  }[];
  for (const row of rows) {
    const list = out.get(row.thread_id) ?? [];
    list.push(row.tag_id);
    out.set(row.thread_id, list);
  }
  return out;
}

/** True when the opening (seq 1) stitch exists and is hidden: the thread is entirely not-found. */
export function isOpeningHidden(stitches: readonly StitchRow[]): boolean {
  const opening = stitches.find((stitch) => stitch.seq === 1);
  return opening !== undefined && opening.hidden_at !== null;
}

/**
 * Assemble per-viewer feed cards for these threads, in input order
 * (plan 07's search cards call this too). Applies the full predicate:
 * hidden threads/openings and opening-blocked threads drop out,
 * current-bucket and hidden stitches never reach a card, blocked
 * hands filter only the display list. Counts, slice, snippets and
 * bucket all derive from the same visible set via the shared domain
 * feedCardForThread, so sim and server slices agree.
 */
export async function assembleFeedCards(
  threadIds: readonly string[],
  viewer: Viewer,
  deps?: ReadDeps,
): Promise<FeedCard[]> {
  const orderedIds = [...new Set(threadIds)];
  if (orderedIds.length === 0) {
    return [];
  }
  const exec = resolveExec(deps);
  const bucketStart = minuteBucketStart(deps);
  const [threads, stitchesByThread, tagsByThread, blockedByThread, knottedEndsByThread] =
    await Promise.all([
      fetchThreadsByIds(exec, orderedIds),
      fetchStitchesByThreadIds(exec, orderedIds),
      fetchTagsByThreadIds(exec, orderedIds),
      fetchBlockedHands(exec, viewer, orderedIds),
      fetchKnottedEndsByThreadIds(exec, orderedIds),
    ]);
  const myHands = await fetchMyHands(deps, viewer, orderedIds);

  type Prepared = {
    thread: ThreadRow;
    visible: StitchRow[];
    whole: StitchRow[];
    tags: string[];
    knottedEnds: string[];
  };
  const prepared: Prepared[] = [];
  const pinIds: string[] = [];
  for (const threadId of orderedIds) {
    const thread = threads.get(threadId);
    if (thread === undefined || thread.hidden_at !== null) {
      continue;
    }
    const stitches = stitchesByThread.get(threadId) ?? [];
    if (stitches.length === 0 || isOpeningHidden(stitches)) {
      continue;
    }
    const blocked = blockedByThread.get(threadId) ?? new Set<string>();
    if (blocked.has(thread.opener_hand_id)) {
      continue;
    }
    const whole = stitches.filter((stitch) => stitch.hidden_at === null);
    const visible = whole.filter(
      (stitch) =>
        toDate(stitch.created_at).getTime() < bucketStart.getTime() &&
        !blocked.has(stitch.hand_id),
    );
    if (visible.length === 0) {
      continue;
    }
    for (const stitch of visible) {
      if (stitch.signature === "named" && stitch.hand_mark_id !== null) {
        pinIds.push(stitch.hand_mark_id);
      }
    }
    prepared.push({
      thread,
      visible,
      whole,
      tags: tagsByThread.get(threadId) ?? [],
      knottedEnds: knottedEndsByThread.get(threadId) ?? [],
    });
  }

  const marks = await fetchHandMarksById(exec, pinIds);
  const cards: FeedCard[] = [];
  for (const { thread, visible, whole, tags, knottedEnds } of prepared) {
    const myHand = myHands.get(thread.id);
    const knottedAt = thread.knotted_at === null ? null : isoMinute(thread.knotted_at);
    /* Strands (plan 19): real parent links from the column. The whole
       (hidden-filtered) set derives the known knot shape the card's
       visible re-derivation preserves; the card itself slices and
       counts the visible set's default strand (D-52). */
    const mapStitch = (stitch: StitchRow): Stitch => ({
      id: stitch.id,
      threadId: thread.id,
      parentStitchId: stitch.parent_stitch_id,
      hand: stitch.hand_id,
      signature: stitch.signature as Signature,
      penName: stitch.display_pen_name,
      isMine: myHand !== undefined && stitch.hand_id === myHand,
      handMark:
        stitch.signature === "named" && stitch.hand_mark_id !== null
          ? (marks.get(stitch.hand_mark_id) ?? null)
          : null,
      text: stitch.text,
      createdAt: isoMinute(stitch.created_at),
    });
    const allStitches = whole.map(mapStitch);
    const visibleIds = new Set(visible.map((stitch) => stitch.id));
    const stitches = allStitches.filter((stitch) => visibleIds.has(stitch.id));
    const domainThread: Thread = {
      id: thread.id,
      form: thread.form as Form,
      title: thread.title,
      seed: thread.seed_word,
      tags,
      lang: thread.lang,
      /* Daily line (D-50): headless until plan 18 lands. */
      dailyLineId: null,
      dailyLineHead: null,
      createdAt: isoMinute(thread.created_at),
      knottedAt,
      keptByMe: false,
      stitches,
      strands: deriveStrands({ stitches: allStitches, knottedAt }, knottedEnds),
    };
    cards.push(feedCardForThread(domainThread, domainThread.stitches));
  }
  return cards;
}

/**
 * Newest live pin per pen name (D-32): the mark pinned on the writer's
 * newest named visible stitch (max created_at, tie thread_id then
 * seq, newest first), walking back past deleted pins; null when no
 * live pin exists. One batched query for the whole list. Plan 06 is
 * the sole owner of this logic (E14); 07's writers group consumes it.
 */
export async function resolveNewestPinMarkIds(
  penNames: readonly string[],
  deps?: ReadDeps,
): Promise<Map<string, HandMark | null>> {
  const out = new Map<string, HandMark | null>();
  const names = [...new Set(penNames)];
  for (const penName of names) {
    out.set(penName, null);
  }
  if (names.length === 0) {
    return out;
  }
  const exec = resolveExec(deps);
  const rows = (await exec`
    select s.display_pen_name as pen_name, hm.id, hm.width, hm.height,
           hm.strokes, hm.created_at as mark_created_at
    from stitches s
    join hand_marks hm on hm.id = s.hand_mark_id and hm.deleted_at is null
    join threads t on t.id = s.thread_id and t.hidden_at is null
    where s.display_pen_name = any(${names})
      and s.signature = 'named'
      and s.hidden_at is null
      and s.hand_mark_id is not null
      and not exists (
        select 1 from stitches o
        where o.thread_id = s.thread_id and o.seq = 1 and o.hidden_at is not null
      )
    order by s.display_pen_name, s.created_at desc, s.thread_id desc, s.seq desc`) as unknown as {
    pen_name: string;
    id: string;
    width: number;
    height: number;
    strokes: unknown;
    mark_created_at: Date | string;
  }[];
  for (const row of rows) {
    if (out.get(row.pen_name) === null) {
      out.set(
        row.pen_name,
        markFromRow({
          id: row.id,
          width: row.width,
          height: row.height,
          strokes: row.strokes,
          created_at: row.mark_created_at,
        }),
      );
    }
  }
  return out;
}
