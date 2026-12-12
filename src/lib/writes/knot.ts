// knot core (plan 05): the opener — and only the opener, proven by
// the lookup-only my_hand against the locked opener_hand_id — ties
// the thread off at three or more stitches. Fan-out runs inside SQL
// (knotted mode), stamped in the same transaction.
import { trackAggregate as trackAggregateFn } from "@/lib/analytics";
import { StitchedError } from "@/data/errors";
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

export async function knotCore(
  threadId: string,
  deps: WriteDeps,
  // Strands (ST0): named-strand knots arrive with plan 19; until then
  // every knot ties the whole thread, as before.
  _endStitchId?: string,
): Promise<void> {
  void _endStitchId;
  const route = "knot-thread";
  try {
    await recordBurstAttempt(deps, "publish-burst");
    const nowPre = deps.now ?? new Date();
    const truncatedIso = truncateToMinute(nowPre).toISOString();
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
      if (thread.stitch_count < 3) throw new StitchedError("not-allowed");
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
    await emitPostCommit(route, async () => {
      const track = deps.trackAggregate ?? trackAggregateFn;
      await track("thread_knotted", { auto: false }, { secGpc: deps.secGpc });
    });
  } catch (error) {
    throw asStitchedError(error, route);
  }
}
