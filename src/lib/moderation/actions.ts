import type { Sql, TransactionSql } from "postgres";
import { StitchedError } from "@/data/errors";
import { audit } from "@/lib/audit";
import { setWriterGuc } from "@/lib/auth/require-writer";
import { clearMarkPins } from "@/lib/handmarks/service";
import { threadLabel } from "@/lib/notifications/bell-payload";
import {
  invalidateHandMarks as defaultInvalidateHandMarks,
  invalidateThreads as defaultInvalidateThreads,
  invalidateWriter as defaultInvalidateWriter,
} from "@/lib/reads/invalidate";
import { truncateToMinute } from "@/lib/time";
import {
  captureServerError,
  type ServerErrorContext,
} from "@/lib/observability";
import { moderatorErrorCode } from "./reveal-client";

// Moderation action cores (plan 10, D-31). The admin page binds these
// as Server Actions (the plan 05 cores/wrappers split); each core
// takes explicit deps so integration tests drive them against local
// Postgres with a real steward/owner session identity.
//
// Authorization is layered: the app pre-check below (fresh role from
// requireWriter) refuses before any DB touch, and the 02b definers
// behind the moderator login re-check the role in SQL for
// set_writer_status/set_writer_role/notify_writer_of_hide. The
// moderator login (see reveal-client.ts pools) is the only login
// that writes hidden_at/role/status (02b grant matrix); every action
// writes its moderation_actions row + a plan-13 audit entry in the
// same transaction. Cache invalidation (06, D-35) runs post-commit.

export type ModerationWriter = {
  userId: string;
  sessionTokenHash: string;
  role: string | null;
  status: string | null;
};

export type ModerationDeps = {
  writer: ModerationWriter;
  moderatorSql: Sql;
  runtimeSql: Sql;
  now?: Date;
  invalidateThreads?: (ids: readonly string[]) => void;
  invalidateWriter?: (penName: string) => void;
  invalidateHandMarks?: (ids: readonly string[]) => void;
  captureError?: (err: unknown, ctx: ServerErrorContext) => void;
};

function stampOf(deps: ModerationDeps): string {
  return truncateToMinute(deps.now ?? new Date()).toISOString();
}

function requireRole(deps: ModerationDeps, roles: readonly string[]): void {
  const { writer } = deps;
  if (
    writer.role === null ||
    !roles.includes(writer.role) ||
    (writer.status !== null && writer.status !== "active")
  ) {
    throw new StitchedError("not-allowed");
  }
}

function requireStewardOrOwner(deps: ModerationDeps): void {
  requireRole(deps, ["steward", "owner"]);
}

function requireOwner(deps: ModerationDeps): void {
  requireRole(deps, ["owner"]);
}

/** moderation_actions.reason_internal: app requires non-empty, ≤500. */
function checkedReason(reason: string, max = 500): string {
  const trimmed = reason.trim();
  if (trimmed.length === 0 || trimmed.length > max) {
    throw new StitchedError("not-allowed");
  }
  return trimmed;
}

async function runAction<T>(
  deps: ModerationDeps,
  route: string,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof StitchedError) throw err;
    const mapped = moderatorErrorCode(err);
    if (mapped !== null) {
      throw new StitchedError(mapped);
    }
    (deps.captureError ?? captureServerError)(err, { route });
    throw new StitchedError("unknown");
  }
}

function invalidateThreadsOf(deps: ModerationDeps, ids: readonly string[]): void {
  (deps.invalidateThreads ?? defaultInvalidateThreads)(ids);
}

function invalidateHandMarksOf(deps: ModerationDeps, ids: readonly string[]): void {
  (deps.invalidateHandMarks ?? defaultInvalidateHandMarks)(ids);
}

function invalidateWriterOf(deps: ModerationDeps, penName: string | null): void {
  if (penName !== null) {
    (deps.invalidateWriter ?? defaultInvalidateWriter)(penName);
  }
}

type StitchContextRow = {
  thread_id: string;
  seq: number;
  hidden_at: Date | string | null;
  display_pen_name: string | null;
  thread_title: string | null;
  opening_text: string | null;
};

async function stitchContext(
  tx: TransactionSql,
  stitchId: string,
): Promise<StitchContextRow> {
  const rows = (await tx`
    select s.thread_id as thread_id, s.seq as seq, s.hidden_at as hidden_at,
           s.display_pen_name as display_pen_name, t.title as thread_title,
           (select o.text from stitches o
            where o.thread_id = s.thread_id and o.seq = 1) as opening_text
    from stitches s
    join threads t on t.id = s.thread_id
    where s.id = ${stitchId} limit 1
  `) as unknown as StitchContextRow[];
  const row = rows[0];
  if (!row) {
    throw new StitchedError("not-found");
  }
  return row;
}

async function recordAction(
  tx: TransactionSql,
  deps: ModerationDeps,
  entry: {
    action: string;
    stitchId?: string | null;
    threadId?: string | null;
    handMarkId?: string | null;
    reasonInternal: string;
    auditAction: string;
    entityType: string;
    entityId: string;
  },
): Promise<void> {
  await tx`
    insert into moderation_actions
      (actor_id, action, stitch_id, thread_id, hand_mark_id, reason_internal)
    values (${deps.writer.userId}, ${entry.action},
      ${entry.stitchId ?? null}, ${entry.threadId ?? null},
      ${entry.handMarkId ?? null}, ${entry.reasonInternal})`;
  await audit(tx, {
    actorUserId: deps.writer.userId,
    action: entry.auditAction,
    entityType: entry.entityType,
    entityId: entry.entityId,
    data: {},
  });
}

/**
 * Hide one stitch for every reader (steward|owner): hidden_at set,
 * the author notified through the notify_writer_of_hide definer in
 * the same transaction (generic moderation text, no steward pen
 * name, author id never reaches app code). Hiding the opening
 * stitch sets threads.hidden_at too, so the thread leaves
 * feeds/search/profile/body reads. Open reports on the stitch are
 * actioned. Thread/writer caches invalidated post-commit.
 */
export async function hideStitch(
  deps: ModerationDeps,
  stitchId: string,
  reasonInternal: string,
): Promise<{ threadId: string }> {
  requireStewardOrOwner(deps);
  const reason = checkedReason(reasonInternal);
  const stamp = stampOf(deps);
  const result = await runAction(deps, "moderation-hide-stitch", async () =>
    deps.moderatorSql.begin(async (tx) => {
      await setWriterGuc(tx, deps.writer.sessionTokenHash);
      const stitch = await stitchContext(tx, stitchId);
      const wasHidden = stitch.hidden_at !== null;
      await tx`
        update stitches set hidden_at = ${stamp}::timestamptz
        where id = ${stitchId}`;
      if (stitch.seq === 1) {
        await tx`
          update threads set hidden_at = ${stamp}::timestamptz
          where id = ${stitch.thread_id}`;
      }
      if (!wasHidden) {
        await tx`
          select restricted.notify_writer_of_hide(
            ${stitchId}::uuid, ${threadLabel(stitch.thread_title, stitch.opening_text)})
        `;
      }
      await tx`
        update reports set status = 'actioned', decided_at = ${stamp}::timestamptz
        where stitch_id = ${stitchId} and status = 'open'`;
      await recordAction(tx, deps, {
        action: "hide_stitch",
        stitchId,
        reasonInternal: reason,
        auditAction: "hide_stitch",
        entityType: "stitch",
        entityId: stitchId,
      });
      return { threadId: stitch.thread_id, penName: stitch.display_pen_name };
    }),
  );
  invalidateThreadsOf(deps, [result.threadId]);
  invalidateWriterOf(deps, result.penName);
  return { threadId: result.threadId };
}

/**
 * Hide a whole thread (steward|owner): threads.hidden_at and the
 * opening stitch's hidden_at in one transaction, opening author
 * notified, open reports on the thread's stitches actioned.
 */
export async function hideThread(
  deps: ModerationDeps,
  threadId: string,
  reasonInternal: string,
): Promise<{ threadId: string }> {
  requireStewardOrOwner(deps);
  const reason = checkedReason(reasonInternal);
  const stamp = stampOf(deps);
  const result = await runAction(deps, "moderation-hide-thread", async () =>
    deps.moderatorSql.begin(async (tx) => {
      await setWriterGuc(tx, deps.writer.sessionTokenHash);
      const rows = (await tx`
        select t.title as thread_title,
               o.id as opening_id, o.text as opening_text,
               o.hidden_at as opening_hidden_at,
               o.display_pen_name as opening_pen_name
        from threads t
        left join stitches o on o.thread_id = t.id and o.seq = 1
        where t.id = ${threadId} limit 1
      `) as unknown as {
        thread_title: string | null;
        opening_id: string | null;
        opening_text: string | null;
        opening_hidden_at: Date | string | null;
        opening_pen_name: string | null;
      }[];
      const thread = rows[0];
      if (!thread) {
        throw new StitchedError("not-found");
      }
      await tx`
        update threads set hidden_at = ${stamp}::timestamptz
        where id = ${threadId}`;
      if (thread.opening_id !== null) {
        await tx`
          update stitches set hidden_at = ${stamp}::timestamptz
          where thread_id = ${threadId} and seq = 1`;
        if (thread.opening_hidden_at === null) {
          await tx`
            select restricted.notify_writer_of_hide(
              ${thread.opening_id}::uuid,
              ${threadLabel(thread.thread_title, thread.opening_text)})
          `;
        }
      }
      await tx`
        update reports set status = 'actioned', decided_at = ${stamp}::timestamptz
        where status = 'open'
          and stitch_id in (select id from stitches where thread_id = ${threadId})`;
      await recordAction(tx, deps, {
        action: "hide_thread",
        threadId,
        reasonInternal: reason,
        auditAction: "hide_thread",
        entityType: "thread",
        entityId: threadId,
      });
      return { penName: thread.opening_pen_name };
    }),
  );
  invalidateThreadsOf(deps, [threadId]);
  invalidateWriterOf(deps, result.penName);
  return { threadId };
}

/**
 * Owner-only reversal of hideStitch: clears stitches.hidden_at, and
 * threads.hidden_at too when the stitch is the opening (the pair
 * hideStitch set together). Same moderation_actions + audit pattern.
 */
export async function unhideStitch(
  deps: ModerationDeps,
  stitchId: string,
  reasonInternal: string,
): Promise<{ threadId: string }> {
  requireOwner(deps);
  const reason = checkedReason(reasonInternal);
  const result = await runAction(deps, "moderation-unhide-stitch", async () =>
    deps.moderatorSql.begin(async (tx) => {
      await setWriterGuc(tx, deps.writer.sessionTokenHash);
      const stitch = await stitchContext(tx, stitchId);
      await tx`update stitches set hidden_at = null where id = ${stitchId}`;
      if (stitch.seq === 1) {
        await tx`
          update threads set hidden_at = null
          where id = ${stitch.thread_id}`;
      }
      await recordAction(tx, deps, {
        action: "unhide_stitch",
        stitchId,
        reasonInternal: reason,
        auditAction: "unhide_stitch",
        entityType: "stitch",
        entityId: stitchId,
      });
      return { threadId: stitch.thread_id, penName: stitch.display_pen_name };
    }),
  );
  invalidateThreadsOf(deps, [result.threadId]);
  invalidateWriterOf(deps, result.penName);
  return { threadId: result.threadId };
}

/**
 * Owner-only reversal of hideThread: clears threads.hidden_at and
 * the opening stitch's hidden_at together.
 */
export async function unhideThread(
  deps: ModerationDeps,
  threadId: string,
  reasonInternal: string,
): Promise<{ threadId: string }> {
  requireOwner(deps);
  const reason = checkedReason(reasonInternal);
  const result = await runAction(deps, "moderation-unhide-thread", async () =>
    deps.moderatorSql.begin(async (tx) => {
      await setWriterGuc(tx, deps.writer.sessionTokenHash);
      const rows = (await tx`
        select o.display_pen_name as opening_pen_name
        from threads t
        left join stitches o on o.thread_id = t.id and o.seq = 1
        where t.id = ${threadId} limit 1
      `) as unknown as { opening_pen_name: string | null }[];
      if (!rows[0]) {
        throw new StitchedError("not-found");
      }
      await tx`update threads set hidden_at = null where id = ${threadId}`;
      await tx`
        update stitches set hidden_at = null
        where thread_id = ${threadId} and seq = 1`;
      await recordAction(tx, deps, {
        action: "unhide_thread",
        threadId,
        reasonInternal: reason,
        auditAction: "unhide_thread",
        entityType: "thread",
        entityId: threadId,
      });
      return { penName: rows[0].opening_pen_name };
    }),
  );
  invalidateThreadsOf(deps, [threadId]);
  invalidateWriterOf(deps, result.penName);
  return { threadId };
}

/**
 * Dismiss every open report on one stitch (steward|owner): status
 * `dismissed`, decided_at minute-truncated, one `dismiss`
 * moderation_actions row (all targets NULL per the CHECK) + audit.
 * Reporter links then age out under plan 09's 90-day retention.
 */
export async function dismissReports(
  deps: ModerationDeps,
  stitchId: string,
  reasonInternal: string,
): Promise<{ dismissed: number }> {
  requireStewardOrOwner(deps);
  const reason = checkedReason(reasonInternal);
  const stamp = stampOf(deps);
  return runAction(deps, "moderation-dismiss", async () =>
    deps.moderatorSql.begin(async (tx) => {
      await setWriterGuc(tx, deps.writer.sessionTokenHash);
      await stitchContext(tx, stitchId);
      const rows = (await tx`
        update reports set status = 'dismissed', decided_at = ${stamp}::timestamptz
        where stitch_id = ${stitchId} and status = 'open'
        returning id`) as unknown as { id: string }[];
      await recordAction(tx, deps, {
        action: "dismiss",
        reasonInternal: reason,
        auditAction: "dismiss_reports",
        entityType: "stitch",
        entityId: stitchId,
      });
      return { dismissed: rows.length };
    }),
  );
}

/**
 * Hide a hand mark (steward|owner): deleted_at set under the
 * moderator login, then plan 11's clearMarkPins runs unconditionally
 * so pins null exactly like a writer clear (R3; no mark_hides).
 * The two steps cannot share a transaction: app_moderator holds no
 * UPDATE(hand_mark_id) grant (02b), so pin-nulling runs under the
 * runtime login post-commit — loaders exclude deleted_at marks in
 * between, so no reader can see a pin to a hidden mark. Affected
 * threads are invalidated from clearMarkPins' returned ids.
 */
export async function hideHandMark(
  deps: ModerationDeps,
  markId: string,
  reasonInternal: string,
): Promise<{ affectedThreadIds: string[] }> {
  requireStewardOrOwner(deps);
  const reason = checkedReason(reasonInternal);
  const stamp = stampOf(deps);
  const result = await runAction(deps, "moderation-hide-mark", async () =>
    deps.moderatorSql.begin(async (tx) => {
      await setWriterGuc(tx, deps.writer.sessionTokenHash);
      const rows = (await tx`
        select user_id from hand_marks where id = ${markId} limit 1
      `) as unknown as { user_id: string }[];
      const mark = rows[0];
      if (!mark) {
        throw new StitchedError("not-found");
      }
      await tx`
        update hand_marks set deleted_at = ${stamp}::timestamptz
        where id = ${markId}`;
      await tx`
        update reports set status = 'actioned', decided_at = ${stamp}::timestamptz
        where hand_mark_id = ${markId} and status = 'open'`;
      await recordAction(tx, deps, {
        action: "hide_mark",
        handMarkId: markId,
        reasonInternal: reason,
        auditAction: "hide_mark",
        entityType: "hand_mark",
        entityId: markId,
      });
      return { ownerUserId: mark.user_id };
    }),
  );
  const affectedThreadIds = await runAction(
    deps,
    "moderation-hide-mark-pins",
    async () =>
      deps.runtimeSql.begin(async (tx) => {
        await setWriterGuc(tx, deps.writer.sessionTokenHash);
        return clearMarkPins(markId, tx);
      }),
  );
  const penRows = (await deps.runtimeSql<{ pen_name: string | null }[]>`
    select pen_name from writer_profiles
    where user_id = ${result.ownerUserId} limit 1
  `) as unknown as { pen_name: string | null }[];
  invalidateThreadsOf(deps, affectedThreadIds);
  invalidateHandMarksOf(deps, [markId]);
  invalidateWriterOf(deps, penRows[0]?.pen_name ?? null);
  return { affectedThreadIds };
}

function writerReasonPrefix(targetUserId: string, reason: string): string {
  // ban/unban carry the target writer ONLY as this reason prefix
  // (02a CHECK: all three target columns NULL for ban/unban/dismiss).
  const stored = `writer:${targetUserId}:${checkedReason(reason)}`;
  if (stored.length > 500) {
    throw new StitchedError("not-allowed");
  }
  return stored;
}

/**
 * Ban a writer (owner-only at the app layer; the definer also
 * re-checks steward|owner in SQL). Status flips through
 * restricted.set_writer_status inside the moderator transaction,
 * with the ban moderation_actions row + audit in the same tx.
 */
export async function banWriter(
  deps: ModerationDeps,
  targetUserId: string,
  reasonInternal: string,
): Promise<void> {
  requireOwner(deps);
  const stored = writerReasonPrefix(targetUserId, reasonInternal);
  await runAction(deps, "moderation-ban", async () =>
    deps.moderatorSql.begin(async (tx) => {
      await setWriterGuc(tx, deps.writer.sessionTokenHash);
      await tx`
        select restricted.set_writer_status(${targetUserId}, 'banned')`;
      await recordAction(tx, deps, {
        action: "ban",
        reasonInternal: stored,
        auditAction: "ban_writer",
        entityType: "writer_profile",
        entityId: targetUserId,
      });
    }),
  );
}

/** Unban a writer (owner-only): set_writer_status back to active. */
export async function unbanWriter(
  deps: ModerationDeps,
  targetUserId: string,
  reasonInternal: string,
): Promise<void> {
  requireOwner(deps);
  const stored = writerReasonPrefix(targetUserId, reasonInternal);
  await runAction(deps, "moderation-unban", async () =>
    deps.moderatorSql.begin(async (tx) => {
      await setWriterGuc(tx, deps.writer.sessionTokenHash);
      await tx`
        select restricted.set_writer_status(${targetUserId}, 'active')`;
      await recordAction(tx, deps, {
        action: "unban",
        reasonInternal: stored,
        auditAction: "unban_writer",
        entityType: "writer_profile",
        entityId: targetUserId,
      });
    }),
  );
}

/**
 * Appoint or demote a steward (owner-only Server Action core):
 * restricted.set_writer_role in SQL (owner checked there too) plus
 * the audit_log entry in the same transaction. This is the ONLY
 * supported role path — direct owner SQL grants are forbidden
 * because they bypass audit_log (S13).
 */
export async function setWriterRole(
  deps: ModerationDeps,
  targetUserId: string,
  role: "writer" | "steward",
): Promise<void> {
  requireOwner(deps);
  await runAction(deps, "moderation-set-role", async () =>
    deps.moderatorSql.begin(async (tx) => {
      await setWriterGuc(tx, deps.writer.sessionTokenHash);
      await tx`
        select restricted.set_writer_role(${targetUserId}, ${role})`;
      await audit(tx, {
        actorUserId: deps.writer.userId,
        action: "set_writer_role",
        entityType: "writer_profile",
        entityId: targetUserId,
        data: {},
      });
    }),
  );
}

export type ReportReporter = {
  reporterId: string | null;
  penName: string | null;
  reportedAt: string;
  accountCreatedAt: string | null;
};

/**
 * Owner-only reporter identities for one stitch (steward callers get
 * `not-allowed` before any DB touch; the role is re-read fresh by
 * the caller's requireWriter). No email ever leaves this function.
 */
export async function getReportReporters(
  deps: ModerationDeps,
  stitchId: string,
): Promise<ReportReporter[]> {
  requireOwner(deps);
  const rows = (await deps.runtimeSql<{
    reporter_id: string | null;
    pen_name: string | null;
    reported_at: Date | string;
    account_created_at: Date | string | null;
  }[]>`
    select r.reporter_id as reporter_id,
           wp.pen_name as pen_name,
           r.created_at as reported_at,
           u.created_at as account_created_at
    from reports r
    left join writer_profiles wp on wp.user_id = r.reporter_id
    left join "user" u on u.id = r.reporter_id
    where r.stitch_id = ${stitchId}
    order by r.created_at asc, r.id asc
  `) as unknown as {
    reporter_id: string | null;
    pen_name: string | null;
    reported_at: Date | string;
    account_created_at: Date | string | null;
  }[];
  return rows.map((row) => ({
    reporterId: row.reporter_id,
    penName: row.pen_name,
    reportedAt: truncateToMinute(new Date(row.reported_at)).toISOString(),
    accountCreatedAt:
      row.account_created_at === null
        ? null
        : truncateToMinute(new Date(row.account_created_at)).toISOString(),
  }));
}
