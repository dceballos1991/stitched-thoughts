// knot core (plan 05, strands plan 19): the opener — and only the
// opener, proven by the lookup-only my_hand against the locked
// opener_hand_id — knots one strand (named by its end, else the
// default strand) at three or more stitches on its path. The thread
// knots only when its last open strand knots; only that final knot
// fans out (knotted mode), stamped in the same transaction.
import { trackAggregate as trackAggregateFn } from "@/lib/analytics";
import { StitchedError } from "@/data/errors";
import { LIMITS, THREAD_MAX_STITCHES } from "@/domain/rules";
import { truncateToMinute } from "@/lib/time";
import { threadLabel } from "@/lib/notifications/bell-payload";
import {
  emitPostCommit,
  recordBurstAttempt,
  runWriteTx,
  type WriteDeps,
} from "./stitch";
import { asStitchedError } from "./errors-map";
import { invalidateThreads as defaultInvalidateThreads } from "@/lib/reads/invalidate";

type KnotStitchRow = {
  id: string;
  parent_stitch_id: string | null;
  seq: number;
  word_count: number;
  grapheme_count: number;
  count_unit: string;
};

export async function knotCore(
  threadId: string,
  deps: WriteDeps,
  endStitchId?: string,
): Promise<void> {
  const route = "knot-thread";
  try {
    await recordBurstAttempt(deps, "publish-burst");
    const nowPre = deps.now ?? new Date();
    const truncatedIso = truncateToMinute(nowPre).toISOString();
    let wholeThreadKnotted = false;
    await runWriteTx(deps, async (tx) => {
      const rows = (await tx`
        select opener_hand_id, stitch_count, knotted_at, hidden_at, title
        from threads where id = ${threadId} for update`) as unknown as {
        opener_hand_id: string;
        stitch_count: number;
        knotted_at: Date | string | null;
        hidden_at: Date | string | null;
        title: string | null;
      }[];
      const thread = rows[0];
      if (thread === undefined) throw new StitchedError("not-found");
      if (thread.hidden_at !== null || thread.knotted_at !== null) {
        throw new StitchedError("not-allowed");
      }
      const handRows = (await tx`
        select restricted.my_hand(${threadId}) as hand_id`) as unknown as {
        hand_id: string | null;
      }[];
      const myHand = handRows[0]?.hand_id ?? null;
      if (myHand === null || myHand !== thread.opener_hand_id) {
        throw new StitchedError("not-allowed");
      }
      const stitchRows = (await tx`
        select id, parent_stitch_id, seq, word_count, grapheme_count,
               count_unit
        from stitches where thread_id = ${threadId} order by seq asc`) as unknown as KnotStitchRow[];
      if (stitchRows.length === 0) throw new StitchedError("not-allowed");
      const continued = new Set<string>();
      for (const row of stitchRows) {
        if (row.parent_stitch_id !== null) continued.add(row.parent_stitch_id);
      }
      const ends = stitchRows.filter((row) => !continued.has(row.id));
      // Resolve the strand: a named end must be a current end; omitted
      // is the default strand's end (greatest seq, as domain
      // defaultStrand). Plan 19 knot flow.
      let endRow: KnotStitchRow | undefined;
      if (endStitchId !== undefined) {
        endRow = ends.find((row) => row.id === endStitchId);
        if (endRow === undefined) throw new StitchedError("not-allowed");
      } else {
        endRow = ends.reduce<KnotStitchRow | undefined>(
          (best, row) => (best === undefined || row.seq > best.seq ? row : best),
          undefined,
        );
        if (endRow === undefined) throw new StitchedError("not-allowed");
      }
      // Path length and stored units to the end (domain canKnot terms).
      const byId = new Map(stitchRows.map((row) => [row.id, row]));
      let pathLength = 0;
      let pathWord = 0;
      let pathChar = 0;
      const seen = new Set<string>();
      let cursor: KnotStitchRow | undefined = endRow;
      while (cursor !== undefined && !seen.has(cursor.id)) {
        seen.add(cursor.id);
        pathLength += 1;
        if (cursor.count_unit === "word") {
          pathWord += cursor.word_count;
        } else {
          pathChar += cursor.grapheme_count;
        }
        cursor =
          cursor.parent_stitch_id === null
            ? undefined
            : byId.get(cursor.parent_stitch_id);
      }
      const knotRows = (await tx`
        select end_stitch_id from strand_knots
        where thread_id = ${threadId}`) as unknown as { end_stitch_id: string }[];
      const knotSet = new Set(knotRows.map((row) => row.end_stitch_id));
      if (pathLength < 3) throw new StitchedError("not-allowed");
      if (knotSet.has(endRow.id)) throw new StitchedError("not-allowed");
      if (
        pathLength >= THREAD_MAX_STITCHES ||
        pathWord >= LIMITS.word.thread ||
        pathChar >= LIMITS.char.thread
      ) {
        throw new StitchedError("not-allowed");
      }
      await tx`
        insert into strand_knots (thread_id, end_stitch_id, knotted_at)
        values (${threadId}, ${endRow.id}, ${truncatedIso}::timestamptz)
        on conflict do nothing`;
      knotSet.add(endRow.id);
      wholeThreadKnotted =
        ends.length > 0 && ends.every((row) => knotSet.has(row.id));
      if (!wholeThreadKnotted) return;
      await tx`
        update threads set knotted_at = ${truncatedIso}::timestamptz
        where id = ${threadId}`;
      await tx`
        select restricted.fanout_stitch_notifications(
          ${threadId}, 'knotted', null, null, null) as inserted`;
      let openingText = "";
      if (thread.title === null) {
        const openingRows = (await tx`
          select text from stitches
          where thread_id = ${threadId} and seq = 1 limit 1`) as unknown as {
          text: string;
        }[];
        openingText = openingRows[0]?.text ?? "";
      }
      const label = threadLabel(thread.title, openingText);
      await tx`
        update notifications set thread_label = ${label}
        where thread_id = ${threadId} and kind = 'knotted'`;
    });
    const invalidate = deps.invalidateThreads ?? defaultInvalidateThreads;
    await emitPostCommit(route, () => {
      invalidate([threadId]);
    });
    if (wholeThreadKnotted) {
      await emitPostCommit(route, async () => {
        const track = deps.trackAggregate ?? trackAggregateFn;
        await track("thread_knotted", { auto: false }, { secGpc: deps.secGpc });
      });
    }
  } catch (error) {
    throw asStitchedError(error, route);
  }
}
