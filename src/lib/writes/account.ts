// Self-deletion + data export cores (plan 05, D-07/R7). Deletion is
// one enumerated transaction: identity derives in SQL before any
// session row is deleted at the end; the restricted purge, the
// profile tombstone, and the kept user-row scrub all run inside
// plan 02b's tombstone_self() definer (app code holds no grants for
// them). A legal hold aborts before any write. Export reads email
// only through my_email() and spool only through my_spool().
import { StitchedError } from "@/data/errors";
import type { Signature } from "@/domain/types";
import { canonicalEmail } from "@/lib/auth/canonical-email";
import { dateKeyOf, isoMinute } from "@/lib/reads/serialize";
import { invalidateThreads as defaultInvalidateThreads, invalidateWriter as defaultInvalidateWriter } from "@/lib/reads/invalidate";
import {
  emitPostCommit,
  runWriteTx,
  type WriteDeps,
} from "./stitch";
import { asStitchedError } from "./errors-map";

export async function deleteAccountCore(deps: WriteDeps): Promise<void> {
  const route = "delete-account";
  try {
    const userId = deps.writer.userId;
    const collected = await runWriteTx(deps, async (tx) => {
      const profileRows = (await tx`
        select pen_name, legal_hold_at from writer_profiles
        where user_id = ${userId} limit 1`) as unknown as {
        pen_name: string | null;
        legal_hold_at: Date | string | null;
      }[];
      const profile = profileRows[0];
      // Legal hold overrides self-deletion until released (D-48);
      // abort before any write (the definer refuses too).
      if (profile?.legal_hold_at != null) {
        throw new StitchedError("not-allowed");
      }
      const penName = profile?.pen_name ?? null;

      // Own email (recent-auth definer) for the verification purge
      // below; must be read before tombstone_self() scrubs the row.
      const emailRows = (await tx`
        select restricted.my_email() as email`) as unknown as { email: string | null }[];
      const email = emailRows[0]?.email ?? null;

      // (a) Decrement keep counts for every thread the writer kept.
      await tx`
        update threads set keep_count = keep_count - 1
        where id in (select thread_id from keeps where user_id = ${userId})`;

      // (b) Collect thread ids of the writer's named stitches.
      let threadIds: string[] = [];
      const ownStitchIds: string[] = [];
      if (penName !== null) {
        const rows = (await tx`
          select distinct thread_id from stitches
          where display_pen_name = ${penName}`) as unknown as { thread_id: string }[];
        threadIds = rows.map((row) => row.thread_id);
        const namedRows = (await tx`
          select id from stitches
          where display_pen_name = ${penName} and signature = 'named'`) as unknown as {
          id: string;
        }[];
        ownStitchIds.push(...namedRows.map((row) => row.id));
        // (c) Anonymise named stitches (text is kept; D-05 shape).
        await tx`
          update stitches
          set signature = 'anonymous', display_pen_name = null, hand_mark_id = null
          where display_pen_name = ${penName}`;
        // (d) Null the pen name wherever it was stamped as an actor.
        await tx`
          update notifications set actor_pen_name = null
          where actor_pen_name = ${penName}`;
      }
      // (e) Reports the writer filed lose their reporter link.
      await tx`
        update reports set reporter_id = null where reporter_id = ${userId}`;

      // (e2) AI-moderation purge (plan 20 WP-C): verdicts/attempts/jobs
      // for the writer's stitches (named above + anonymous via definer),
      // second-read texts and writer cache rows by writer id. The user
      // row is scrubbed-not-deleted by tombstone_self, so no FK cascade
      // fires; reject attempts carry no writer link (90-day clock only).
      const anonRows = (await tx`
        select restricted.my_anonymous_stitches() as stitch_id`) as unknown as {
        stitch_id: string;
      }[];
      ownStitchIds.push(...anonRows.map((row) => row.stitch_id));
      const uniqueStitchIds = [...new Set(ownStitchIds)];
      if (uniqueStitchIds.length > 0) {
        await tx`delete from moderation_review_jobs where stitch_id = any(${uniqueStitchIds})`;
        await tx`delete from moderation_verdicts where stitch_id = any(${uniqueStitchIds})`;
        await tx`delete from moderation_attempts where stitch_id = any(${uniqueStitchIds})`;
      }
      await tx`delete from moderation_review_texts where writer_id = ${userId}`;
      await tx`delete from moderation_text_cache where writer_id = ${userId}`;

      // (f) Restricted purge + profile tombstone + user-row scrub.
      await tx`select restricted.tombstone_self() as done`;

      // (g) Direct deletes, sessions last (the definer above still
      // needs the current session row to derive the writer).
      await tx`delete from daily_spool where user_id = ${userId}`;
      await tx`delete from follows where follower_id = ${userId} or following_id = ${userId}`;
      await tx`delete from keeps where user_id = ${userId}`;
      await tx`delete from thread_blocks where blocker_id = ${userId}`;
      await tx`delete from read_markers where user_id = ${userId}`;
      await tx`delete from notifications where recipient_id = ${userId}`;
      await tx`delete from invites where inviter_id = ${userId} or invitee_id = ${userId}`;
      await tx`delete from hand_marks where user_id = ${userId}`;
      await tx`delete from passkey where user_id = ${userId}`;
      await tx`delete from account where user_id = ${userId}`;
      if (email !== null) {
        await tx`
          delete from verification
          where identifier = ${email} or identifier = ${canonicalEmail(email)}`;
      }
      await tx`delete from session where user_id = ${userId}`;
      return { threadIds, penName };
    });

    const invalidateT = deps.invalidateThreads ?? defaultInvalidateThreads;
    const invalidateW = deps.invalidateWriter ?? defaultInvalidateWriter;
    await emitPostCommit(route, () => {
      invalidateT(collected.threadIds);
      if (collected.penName !== null) invalidateW(collected.penName);
    });
  } catch (error) {
    throw asStitchedError(error, route);
  }
}

// --- GET /api/me/export payload -------------------------------------------

export type MyExport = {
  profile: {
    penName: string | null;
    status: string;
    readLanguages: string[];
    timezone: string | null;
    lastSignature: Signature | null;
    currentHandMarkId: string | null;
    termsVersion: string | null;
    ageAttestedAt: string | null;
    createdAt: string;
  };
  email: string | null;
  stitches: {
    id: string;
    threadId: string;
    seq: number;
    signature: Signature;
    text: string;
    wordCount: number;
    graphemeCount: number;
    countUnit: string;
    handMarkId: string | null;
    createdAt: string;
  }[];
  spool: { localDate: string; unit: string; unitsUsed: number }[];
  handMarks: {
    id: string;
    version: number;
    width: number;
    height: number;
    strokes: unknown;
    deletedAt: string | null;
  }[];
  follows: string[];
  keeps: string[];
  blocks: { threadId: string; handId: string }[];
  invitesSent: { threadId: string; inviteePenName: string | null; createdAt: string }[];
  invitesReceived: { threadId: string; inviterPenName: string | null; createdAt: string }[];
  notifications: {
    kind: string;
    threadId: string;
    stitchId: string | null;
    actorPenName: string | null;
    createdAt: string;
    readAt: string | null;
  }[];
};

export async function buildMyExport(deps: WriteDeps): Promise<MyExport> {
  const route = "export-me";
  try {
    const userId = deps.writer.userId;
    return await runWriteTx(deps, async (tx) => {
      const profileRows = (await tx`
        select pen_name, status, read_languages, last_signature,
               current_hand_mark_id, terms_version, age_attested_at, created_at
        from writer_profiles where user_id = ${userId} limit 1`) as unknown as {
        pen_name: string | null;
        status: string;
        read_languages: string[] | null;
        last_signature: string | null;
        current_hand_mark_id: string | null;
        terms_version: string | null;
        age_attested_at: Date | string | null;
        created_at: Date | string;
      }[];
      const profile = profileRows[0];
      const penName = profile?.pen_name ?? null;

      const emailRows = (await tx`
        select restricted.my_email() as email`) as unknown as { email: string | null }[];
      const tzRows = (await tx`
        select restricted.my_timezone() as tz`) as unknown as { tz: string | null }[];

      const anonRows = (await tx`
        select restricted.my_anonymous_stitches() as stitch_id`) as unknown as {
        stitch_id: string;
      }[];
      const anonIds = anonRows.map((row) => row.stitch_id);
      let namedIds: string[] = [];
      if (penName !== null) {
        const rows = (await tx`
          select id from stitches
          where display_pen_name = ${penName} and signature = 'named'`) as unknown as {
          id: string;
        }[];
        namedIds = rows.map((row) => row.id);
      }
      const ownIds = [...new Set([...namedIds, ...anonIds])];
      let stitches: MyExport["stitches"] = [];
      if (ownIds.length > 0) {
        const rows = (await tx`
          select id, thread_id, seq, signature, text, word_count,
                 grapheme_count, count_unit, hand_mark_id, created_at
          from stitches where id = any(${ownIds})
          order by created_at asc, thread_id asc, seq asc`) as unknown as {
          id: string;
          thread_id: string;
          seq: number;
          signature: string;
          text: string;
          word_count: number;
          grapheme_count: number;
          count_unit: string;
          hand_mark_id: string | null;
          created_at: Date | string;
        }[];
        stitches = rows.map((row) => ({
          id: row.id,
          threadId: row.thread_id,
          seq: row.seq,
          signature: row.signature as Signature,
          text: row.text,
          wordCount: row.word_count,
          graphemeCount: row.grapheme_count,
          countUnit: row.count_unit,
          handMarkId: row.hand_mark_id,
          createdAt: isoMinute(row.created_at),
        }));
      }

      const spoolRows = (await tx`
        select local_date, unit, units_used
        from restricted.my_spool()`) as unknown as {
        local_date: Date | string;
        unit: string;
        units_used: number;
      }[];

      const markRows = (await tx`
        select id, version, width, height, strokes, deleted_at
        from hand_marks where user_id = ${userId} order by version asc`) as unknown as {
        id: string;
        version: number;
        width: number;
        height: number;
        strokes: unknown;
        deleted_at: Date | string | null;
      }[];

      const followRows = (await tx`
        select wp.pen_name as pen_name from follows f
        join writer_profiles wp on wp.user_id = f.following_id
        where f.follower_id = ${userId} and wp.pen_name is not null
        order by wp.pen_name asc`) as unknown as { pen_name: string }[];

      const keepRows = (await tx`
        select thread_id from keeps where user_id = ${userId}
        order by thread_id asc`) as unknown as { thread_id: string }[];

      const blockRows = (await tx`
        select thread_id, hand_id from thread_blocks
        where blocker_id = ${userId} order by thread_id asc, hand_id asc`) as unknown as {
        thread_id: string;
        hand_id: string;
      }[];

      const sentRows = (await tx`
        select i.thread_id, wp.pen_name as invitee_pen_name, i.created_at
        from invites i
        left join writer_profiles wp on wp.user_id = i.invitee_id
        where i.inviter_id = ${userId}
        order by i.created_at asc, i.thread_id asc`) as unknown as {
        thread_id: string;
        invitee_pen_name: string | null;
        created_at: Date | string;
      }[];

      const receivedRows = (await tx`
        select i.thread_id, wp.pen_name as inviter_pen_name, i.created_at
        from invites i
        left join writer_profiles wp on wp.user_id = i.inviter_id
        where i.invitee_id = ${userId}
        order by i.created_at asc, i.thread_id asc`) as unknown as {
        thread_id: string;
        inviter_pen_name: string | null;
        created_at: Date | string;
      }[];

      const notifRows = (await tx`
        select kind, thread_id, stitch_id, actor_pen_name, created_at, read_at
        from notifications where recipient_id = ${userId}
        order by created_at desc, id desc`) as unknown as {
        kind: string;
        thread_id: string;
        stitch_id: string | null;
        actor_pen_name: string | null;
        created_at: Date | string;
        read_at: Date | string | null;
      }[];

      return {
        profile: {
          penName,
          status: profile?.status ?? "active",
          readLanguages: profile?.read_languages ?? [],
          timezone: tzRows[0]?.tz ?? null,
          lastSignature: (profile?.last_signature as Signature | null) ?? null,
          currentHandMarkId: profile?.current_hand_mark_id ?? null,
          termsVersion: profile?.terms_version ?? null,
          ageAttestedAt:
            profile?.age_attested_at == null ? null : isoMinute(profile.age_attested_at),
          createdAt: profile === undefined ? isoMinute(new Date(0)) : isoMinute(profile.created_at),
        },
        email: emailRows[0]?.email ?? null,
        stitches,
        spool: spoolRows.map((row) => ({
          localDate: dateKeyOf(row.local_date),
          unit: row.unit,
          unitsUsed: row.units_used,
        })),
        handMarks: markRows.map((row) => ({
          id: row.id,
          version: row.version,
          width: Number(row.width),
          height: Number(row.height),
          strokes: row.strokes,
          deletedAt: row.deleted_at === null ? null : isoMinute(row.deleted_at),
        })),
        follows: followRows.map((row) => row.pen_name),
        keeps: keepRows.map((row) => row.thread_id),
        blocks: blockRows.map((row) => ({ threadId: row.thread_id, handId: row.hand_id })),
        invitesSent: sentRows.map((row) => ({
          threadId: row.thread_id,
          inviteePenName: row.invitee_pen_name,
          createdAt: isoMinute(row.created_at),
        })),
        invitesReceived: receivedRows.map((row) => ({
          threadId: row.thread_id,
          inviterPenName: row.inviter_pen_name,
          createdAt: isoMinute(row.created_at),
        })),
        notifications: notifRows.map((row) => ({
          kind: row.kind,
          threadId: row.thread_id,
          stitchId: row.stitch_id,
          actorPenName: row.actor_pen_name,
          createdAt: isoMinute(row.created_at),
          readAt: row.read_at === null ? null : isoMinute(row.read_at),
        })),
      };
    });
  } catch (error) {
    throw asStitchedError(error, route);
  }
}
