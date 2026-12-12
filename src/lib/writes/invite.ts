// invite core (plan 05, D-25): uniform response. Both writer
// buckets record first (a full daily bucket is the only refusal);
// every other outcome — unknown name, ineligible, self, inviter not
// in the thread, knotted/hidden thread, already invited, pending
// cap, blocked inviter — returns identical void success with no
// row, so the endpoint is never an oracle for who exists. An
// eligible invite inserts the row plus one `invited` notification;
// the inviter is named only when they have a named stitch here.
import { truncateToMinute } from "@/lib/time";
import { threadLabel } from "@/lib/notifications/bell-payload";
import {
  recordBurstAttempt,
  runWriteTx,
  type WriteDeps,
} from "./stitch";
import { asStitchedError } from "./errors-map";

export type InviteInput = { threadId: string; penName: string };

const PENDING_CAP = 5;

export async function inviteCore(input: InviteInput, deps: WriteDeps): Promise<void> {
  const route = "invite";
  try {
    await recordBurstAttempt(deps, "invite-burst");
    await recordBurstAttempt(deps, "invite-writer");
    const userId = deps.writer.userId;
    const nowPre = deps.now ?? new Date();
    const truncatedIso = truncateToMinute(nowPre).toISOString();
    const pendingCutoffIso = new Date(nowPre.getTime() - 7 * 86_400_000).toISOString();
    const inviteePenName = typeof input.penName === "string" ? input.penName.trim() : "";

    await runWriteTx(deps, async (tx) => {
      if (inviteePenName === "") return;
      const threadRows = (await tx`
        select knotted_at, hidden_at, title from threads
        where id = ${input.threadId} limit 1`) as unknown as {
        knotted_at: Date | string | null;
        hidden_at: Date | string | null;
        title: string | null;
      }[];
      const thread = threadRows[0];
      if (
        thread === undefined ||
        thread.knotted_at !== null ||
        thread.hidden_at !== null
      ) {
        return;
      }
      const handRows = (await tx`
        select restricted.my_hand(${input.threadId}) as hand_id`) as unknown as {
        hand_id: string | null;
      }[];
      const inviterHand = handRows[0]?.hand_id ?? null;
      if (inviterHand === null) return;

      const inviteeRows = (await tx`
        select user_id from writer_profiles
        where pen_name = ${inviteePenName} limit 1`) as unknown as { user_id: string }[];
      const invitee = inviteeRows[0];
      if (invitee === undefined || invitee.user_id === userId) return;

      const ownRows = (await tx`
        select pen_name from writer_profiles
        where user_id = ${userId} limit 1`) as unknown as { pen_name: string | null }[];
      const inviterPenName = ownRows[0]?.pen_name ?? null;

      const eligibleRows = (await tx`
        select exists(
          select 1 from follows
          where follower_id = ${userId} and following_id = ${invitee.user_id}
        ) as follows_invitee,
        exists(
          select 1 from stitches
          where thread_id = ${input.threadId}
            and signature = 'named'
            and display_pen_name = ${inviteePenName}
        ) as named_in_thread`) as unknown as {
        follows_invitee: boolean;
        named_in_thread: boolean;
      }[];
      if (
        eligibleRows[0]?.follows_invitee !== true &&
        eligibleRows[0]?.named_in_thread !== true
      ) {
        return;
      }

      const duplicateRows = (await tx`
        select 1 as found from invites
        where thread_id = ${input.threadId} and inviter_id = ${userId}
          and invitee_id = ${invitee.user_id} limit 1`) as unknown as { found: number }[];
      if (duplicateRows.length > 0) return;

      const pendingRows = (await tx`
        select count(*)::int as pending from invites
        where invitee_id = ${invitee.user_id}
          and accepted_at is null
          and created_at > ${pendingCutoffIso}::timestamptz`) as unknown as {
        pending: number;
      }[];
      if ((pendingRows[0]?.pending ?? 0) >= PENDING_CAP) return;

      const blockedRows = (await tx`
        select 1 as found from thread_blocks
        where blocker_id = ${invitee.user_id}
          and thread_id = ${input.threadId}
          and hand_id = ${inviterHand} limit 1`) as unknown as { found: number }[];
      if (blockedRows.length > 0) return;

      const inserted = (await tx`
        insert into invites (thread_id, inviter_id, invitee_id, created_at)
        values (${input.threadId}, ${userId}, ${invitee.user_id},
                ${truncatedIso}::timestamptz)
        on conflict do nothing
        returning id`) as unknown as { id: string }[];
      if (inserted.length === 0) return;

      const inviterNamedRows = (await tx`
        select exists(
          select 1 from stitches
          where thread_id = ${input.threadId}
            and signature = 'named'
            and display_pen_name = ${inviterPenName}
        ) as present`) as unknown as { present: boolean }[];
      const actorPenName =
        inviterPenName !== null && inviterNamedRows[0]?.present === true
          ? inviterPenName
          : null;

      let openingText = "";
      if (thread.title === null) {
        const openingRows = (await tx`
          select text from stitches
          where thread_id = ${input.threadId} and seq = 1 limit 1`) as unknown as {
          text: string;
        }[];
        openingText = openingRows[0]?.text ?? "";
      }
      const label = threadLabel(thread.title, openingText);
      await tx`
        insert into notifications
          (recipient_id, kind, actor_pen_name, stitch_id, thread_id,
           stitch_lead, thread_label, color_seq, read_at, created_at)
        values (${invitee.user_id}, 'invited', ${actorPenName}, null,
                ${input.threadId}, null, ${label}, null, null,
                ${truncatedIso}::timestamptz)
        on conflict do nothing`;
    });
  } catch (error) {
    throw asStitchedError(error, route);
  }
}
