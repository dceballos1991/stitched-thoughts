// block / report cores (plan 05, D-10/D-46). Block is add-only and
// hides a hand in the blocker's reading (the text itself ships —
// D-10); own and nonexistent hands refuse with one generic code.
// Report files exactly one open row per reporter+stitch with the
// server-set v1 reason; there is no per-reporter mark hide in v1
// (the table does not exist) and no code here writes one.
import { StitchedError } from "@/data/errors";
import { truncateToMinute } from "@/lib/time";
import type { HandId } from "@/domain/types";
import {
  recordBurstAttempt,
  runWriteTx,
  type WriteDeps,
} from "./stitch";
import { asStitchedError } from "./errors-map";

export type BlockInput = { threadId: string; hand: HandId };

export async function blockCore(input: BlockInput, deps: WriteDeps): Promise<void> {
  const route = "block-hand";
  try {
    const userId = deps.writer.userId;
    await runWriteTx(deps, async (tx) => {
      const handRows = (await tx`
        select restricted.my_hand(${input.threadId}) as hand_id`) as unknown as {
        hand_id: string | null;
      }[];
      const myHand = handRows[0]?.hand_id ?? null;
      const presentRows = (await tx`
        select 1 as found from stitches
        where thread_id = ${input.threadId} and hand_id = ${input.hand}
        limit 1`) as unknown as { found: number }[];
      if (presentRows.length === 0) throw new StitchedError("not-allowed");
      if (myHand !== null && myHand === input.hand) {
        throw new StitchedError("not-allowed");
      }
      await tx`
        insert into thread_blocks (blocker_id, thread_id, hand_id)
        values (${userId}, ${input.threadId}, ${input.hand})
        on conflict do nothing`;
    });
  } catch (error) {
    throw asStitchedError(error, route);
  }
}

export async function reportCore(stitchId: string, deps: WriteDeps): Promise<void> {
  const route = "report-stitch";
  try {
    await recordBurstAttempt(deps, "report-burst");
    await recordBurstAttempt(deps, "report-writer");
    const userId = deps.writer.userId;
    const truncatedIso = truncateToMinute(deps.now ?? new Date()).toISOString();
    await runWriteTx(deps, async (tx) => {
      const rows = (await tx`
        select 1 as found from stitches
        where id = ${stitchId} and hidden_at is null limit 1`) as unknown as {
        found: number;
      }[];
      if (rows.length === 0) throw new StitchedError("not-found");
      await tx`
        insert into reports
          (reporter_id, stitch_id, hand_mark_id, reason_code, note, status, created_at)
        values (${userId}, ${stitchId}, null, 'unspecified', null, 'open',
                ${truncatedIso}::timestamptz)`;
    });
  } catch (error) {
    throw asStitchedError(error, route);
  }
}
