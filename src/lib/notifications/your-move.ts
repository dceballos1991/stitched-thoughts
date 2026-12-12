// Your-move heads (plan 08): newest bucket-closed unseen stitch per
// active thread, derived with domain unseenStitches semantics over the
// viewer's visible stitch sequence. Thread membership comes only from
// restricted.my_active_threads() and own-hand resolution only from
// restricted.my_hand(), both definers inside a transaction whose first
// statement sets the session-token-hash GUC (D-04) — never an
// app-asserted writer id, never a direct restricted join. Read markers
// and blocks are the viewer's own public rows.
import { setWriterGuc } from "@/lib/auth/require-writer";
import { truncateToMinute } from "@/lib/time";
import type { YourMoveHead } from "@/domain/types";
import type { Sql, TransactionSql } from "postgres";
import { colorSeqForHand, quoteLead, threadLabel } from "./bell-payload";

export type SqlExec = Sql | TransactionSql;

export type VisibleStitchForMove = {
  id: string;
  threadId: string;
  handId: string;
  seq: number;
  signature: string;
  displayPenName: string | null;
  text: string;
  createdAt: Date | string;
};

export type MoveThreadInput = {
  threadId: string;
  title: string | null;
  knottedAt: Date | string | null;
  hiddenAt: Date | string | null;
  /** The seq-1 stitch is hidden: the whole thread is excluded (plan 06 predicate). */
  openingHidden: boolean;
  /** Non-hidden stitches in seq order (the visible sequence). */
  visibleStitches: VisibleStitchForMove[];
  myHandId: string | null;
  markerStitchId: string | null;
  blockedHandIds: ReadonlySet<string>;
  bucketStart: Date;
};

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/**
 * Pure derivation: per thread, the newest stitch that is bucket-closed,
 * visible, not mine, not blocked, and after my read cursor (marker
 * stitch, else my last stitch; no cursor means nothing is new). A
 * current-minute head is held — derivation falls back to the newest
 * bucket-closed unseen stitch, or the thread drops out. Sorted by head
 * createdAt desc, at most 3.
 */
export function deriveYourMoveHeads(
  threads: readonly MoveThreadInput[],
): YourMoveHead[] {
  const heads: YourMoveHead[] = [];
  for (const thread of threads) {
    if (thread.knottedAt !== null || thread.hiddenAt !== null) continue;
    if (thread.openingHidden) continue;
    const visible = thread.visibleStitches;
    if (visible.length === 0) continue;

    let cursor: number | null;
    if (thread.markerStitchId !== null) {
      const at = visible.findIndex((s) => s.id === thread.markerStitchId);
      // A marker whose stitch left the visible thread anchors at the
      // start (domain readCursorIndex semantics).
      cursor = at >= 0 ? at : -1;
    } else {
      let mine = -1;
      if (thread.myHandId !== null) {
        for (let i = 0; i < visible.length; i += 1) {
          if (visible[i]?.handId === thread.myHandId) mine = i;
        }
      }
      cursor = mine >= 0 ? mine : null;
    }
    if (cursor === null) continue;

    const bucket = truncateToMinute(thread.bucketStart);
    let head: VisibleStitchForMove | null = null;
    for (let i = cursor + 1; i < visible.length; i += 1) {
      const stitch = visible[i];
      if (stitch === undefined) continue;
      if (thread.myHandId !== null && stitch.handId === thread.myHandId) continue;
      if (thread.blockedHandIds.has(stitch.handId)) continue;
      if (truncateToMinute(toDate(stitch.createdAt)).getTime() >= bucket.getTime()) continue;
      head = stitch;
    }
    if (head === null) continue;

    const colorSeq = colorSeqForHand(
      visible.map((s) => s.handId),
      head.handId,
    );
    if (colorSeq === null) continue;

    heads.push({
      threadId: thread.threadId,
      stitchId: head.id,
      actorPenName:
        head.signature === "named" ? head.displayPenName : null,
      stitchLead: quoteLead(head.text, 6).text,
      threadLabel: threadLabel(thread.title, visible[0]?.text ?? null),
      colorSeq,
      createdAt: truncateToMinute(toDate(head.createdAt)).toISOString(),
    });
  }
  heads.sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
    return a.threadId < b.threadId ? -1 : a.threadId > b.threadId ? 1 : 0;
  });
  return heads.slice(0, 3);
}

type ThreadMetaRow = {
  id: string;
  title: string | null;
  knotted_at: Date | string | null;
  hidden_at: Date | string | null;
};

type StitchRow = {
  id: string;
  thread_id: string;
  hand_id: string;
  seq: number;
  signature: string;
  display_pen_name: string | null;
  text: string;
  created_at: Date | string;
  hidden_at: Date | string | null;
};

/**
 * Load your-move heads on an executor already inside the poll
 * transaction (GUC set by the caller). my_active_threads and my_hand
 * are the only restricted access, both definers.
 */
export async function loadYourMoveHeads(
  exec: SqlExec,
  input: { userId: string; bucketStart: Date },
): Promise<YourMoveHead[]> {
  const activeRows = (await exec`
    select t.thread_id from restricted.my_active_threads() as t(thread_id)`) as unknown as {
    thread_id: string;
  }[];
  const threadIds = [
    ...new Set(
      activeRows
        .map((r) => r.thread_id)
        .filter((id) => typeof id === "string" && id !== ""),
    ),
  ];
  if (threadIds.length === 0) return [];

  const myHandByThread = new Map<string, string | null>();
  for (const threadId of threadIds) {
    const rows = (await exec`
      select restricted.my_hand(${threadId}) as hand_id`) as unknown as {
      hand_id: string | null;
    }[];
    myHandByThread.set(threadId, rows[0]?.hand_id ?? null);
  }

  const threadRows = (await exec`
    select id, title, knotted_at, hidden_at from threads
    where id = any(${threadIds})`) as unknown as ThreadMetaRow[];
  const metaByThread = new Map(threadRows.map((r) => [r.id, r]));

  const stitchRows = (await exec`
    select id, thread_id, hand_id, seq, signature, display_pen_name,
           text, created_at, hidden_at
    from stitches
    where thread_id = any(${threadIds})
    order by thread_id, seq`) as unknown as StitchRow[];

  const markerRows = (await exec`
    select thread_id, last_stitch_id from read_markers
    where user_id = ${input.userId} and thread_id = any(${threadIds})`) as unknown as {
    thread_id: string;
    last_stitch_id: string;
  }[];
  const markerByThread = new Map(
    markerRows.map((r) => [r.thread_id, r.last_stitch_id]),
  );

  const blockRows = (await exec`
    select thread_id, hand_id from thread_blocks
    where blocker_id = ${input.userId} and thread_id = any(${threadIds})`) as unknown as {
    thread_id: string;
    hand_id: string;
  }[];
  const blockedByThread = new Map<string, Set<string>>();
  for (const row of blockRows) {
    const set = blockedByThread.get(row.thread_id) ?? new Set<string>();
    set.add(row.hand_id);
    blockedByThread.set(row.thread_id, set);
  }

  const stitchesByThread = new Map<string, StitchRow[]>();
  for (const row of stitchRows) {
    const list = stitchesByThread.get(row.thread_id) ?? [];
    list.push(row);
    stitchesByThread.set(row.thread_id, list);
  }

  const inputs: MoveThreadInput[] = threadIds.map((threadId) => {
    const all = stitchesByThread.get(threadId) ?? [];
    const opening = all.find((s) => s.seq === 1);
    const meta = metaByThread.get(threadId);
    return {
      threadId,
      title: meta?.title ?? null,
      knottedAt: meta?.knotted_at ?? null,
      hiddenAt: meta?.hidden_at ?? null,
      openingHidden: opening !== undefined ? opening.hidden_at !== null : false,
      visibleStitches: all
        .filter((s) => s.hidden_at === null)
        .map((s) => ({
          id: s.id,
          threadId: s.thread_id,
          handId: s.hand_id,
          seq: s.seq,
          signature: s.signature,
          displayPenName: s.display_pen_name,
          text: s.text,
          createdAt: s.created_at,
        })),
      myHandId: myHandByThread.get(threadId) ?? null,
      markerStitchId: markerByThread.get(threadId) ?? null,
      blockedHandIds: blockedByThread.get(threadId) ?? new Set<string>(),
      bucketStart: input.bucketStart,
    };
  });

  return deriveYourMoveHeads(inputs);
}

export type YourMoveDeps = {
  sql: Sql;
  sessionTokenHash: string;
  userId: string;
  now?: Date;
};

/** Standalone entry: opens its own definer transaction (GUC first). */
export async function getYourMoveHeads(
  deps: YourMoveDeps,
): Promise<YourMoveHead[]> {
  const bucketStart = truncateToMinute(deps.now ?? new Date());
  return deps.sql.begin(async (tx) => {
    await setWriterGuc(tx, deps.sessionTokenHash);
    return loadYourMoveHeads(tx, {
      userId: deps.userId,
      bucketStart,
    });
  }) as unknown as Promise<YourMoveHead[]>;
}
