import type { Sql, TransactionSql } from "postgres";
import { StitchedError } from "@/data/errors";
import { audit } from "@/lib/audit";
import { setWriterGuc } from "@/lib/auth/require-writer";
import { clearMarkPins } from "@/lib/handmarks/service";
import {
  colorSeqForHand,
  quoteLead,
  threadLabel,
} from "@/lib/notifications/bell-payload";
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
import type {
  ModerationCategory,
  Tier2Reason,
} from "./moderate";
import { rateLimitAllowAndRecord } from "@/lib/rate-limit";
import { validatePublishText } from "@/lib/writes/stitch";
import { PROMPT_VERSION } from "./prompts";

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
  text: string;
  hand_id: string;
  hidden_at: Date | string | null;
  quarantined_at?: Date | string | null;
  display_pen_name: string | null;
  thread_title: string | null;
  opening_text: string | null;
};

async function stitchContext(
  tx: TransactionSql,
  stitchId: string,
): Promise<StitchContextRow> {
  const rows = (await tx`
    select s.thread_id as thread_id, s.seq as seq, s.text as text,
           s.hand_id as hand_id, s.hidden_at as hidden_at,
           s.quarantined_at as quarantined_at,
           s.display_pen_name as display_pen_name, t.title as thread_title,
           (select o.text from stitches o
            where o.thread_id = s.thread_id and o.seq = 1
              and o.hidden_at is null) as opening_text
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
 * Reversal of hideStitch (plan 20, M4/D-53): an AI hide
 * (`actor_kind='ai'`) is provisional — any steward or the owner may
 * reverse it, audited. A human hide stays owner-only (D-31
 * unchanged). Clears stitches.hidden_at and quarantined_at, and
 * threads.hidden_at too when the stitch is the opening.
 */
export async function unhideStitch(
  deps: ModerationDeps,
  stitchId: string,
  reasonInternal: string,
): Promise<{ threadId: string }> {
  requireStewardOrOwner(deps);
  const reason = checkedReason(reasonInternal);
  const result = await runAction(deps, "moderation-unhide-stitch", async () =>
    deps.moderatorSql.begin(async (tx) => {
      await setWriterGuc(tx, deps.writer.sessionTokenHash);
      const stitch = await stitchContext(tx, stitchId);
      const hideRows = (await tx`
        select actor_kind from moderation_actions
        where (action = 'hide_stitch' and stitch_id = ${stitchId})
           or (action = 'hide_thread' and thread_id = ${stitch.thread_id}
               and ${stitch.seq} = 1)
        order by seq desc limit 1`) as unknown as {
        actor_kind: string;
      }[];
      const latestHideKind = hideRows[0]?.actor_kind ?? null;
      if (latestHideKind !== "ai" && deps.writer.role !== "owner") {
        throw new StitchedError("not-allowed");
      }
      await tx`
        update stitches set hidden_at = null, quarantined_at = null
        where id = ${stitchId}`;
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
      // F-15: unhiding a thread also clears the opening's quarantine,
      // matching unhideStitch's both-stamps rule.
      await tx`
        update stitches set hidden_at = null, quarantined_at = null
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

// --- AI system actor (plan 20, M4/D-53) -----------------------------------
//
// The tier-2 worker acts through these cores on the moderator login:
// no writer session is presented (there is none), authority is the
// login plus the restricted definer arms, and every row carries
// actor_id NULL with actor_kind='ai'. reason_internal is
// `ai:<reason>` plus the steward note when one fits under the 500
// cap (the verdicts table has no note column; the queue reads the
// note back from here). Audit entries carry actorType "system" and
// stitch-id-only data, satisfying the D-45 pairing guard.

export type SystemModerationDeps = {
  moderatorSql: Sql;
  now?: Date;
  invalidateThreads?: (ids: readonly string[]) => void;
  invalidateWriter?: (penName: string) => void;
  captureError?: (err: unknown, ctx: ServerErrorContext) => void;
};

function systemStampOf(deps: SystemModerationDeps): string {
  return truncateToMinute(deps.now ?? new Date()).toISOString();
}

function aiReasonInternal(reason: Tier2Reason, note?: string): string {
  const base = `ai:${reason}`;
  if (note === undefined || note.trim() === "") return base;
  const combined = `${base} ${note.trim()}`;
  return combined.length <= 500 ? combined : combined.slice(0, 500);
}

async function recordSystemAction(
  tx: TransactionSql,
  entry: {
    action: string;
    stitchId?: string | null;
    threadId?: string | null;
    reasonInternal: string;
    auditAction: string;
    entityType: string;
    entityId: string;
    auditData: Record<string, unknown>;
  },
): Promise<void> {
  await tx`
    insert into moderation_actions
      (actor_id, actor_kind, action, stitch_id, thread_id, hand_mark_id, reason_internal)
    values (null, 'ai', ${entry.action},
      ${entry.stitchId ?? null}, ${entry.threadId ?? null},
      null, ${entry.reasonInternal})`;
  await audit(tx, {
    actorType: "system",
    actorUserId: null,
    action: entry.auditAction,
    entityType: entry.entityType,
    entityId: entry.entityId,
    data: entry.auditData,
  });
}

async function runSystemAction<T>(
  deps: SystemModerationDeps,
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

/**
 * AI hide of one stitch (system actor): hidden_at pair set for
 * openings, quarantined_at cleared, category notice through
 * restricted.ai_notify_writer_of_hide, open reports actioned, one
 * `ai:` moderation action + system audit row. Already-hidden
 * (non-quarantined) stitches are a no-op beyond bookkeeping.
 */
export async function aiHideStitch(
  deps: SystemModerationDeps,
  input: {
    stitchId: string;
    reason: Tier2Reason;
    verdictId: string | null;
    category: ModerationCategory;
    note?: string;
  },
): Promise<{ threadId: string; applied: boolean }> {
  const stamp = systemStampOf(deps);
  const result = await runSystemAction(deps, "ai-hide-stitch", async () =>
    deps.moderatorSql.begin(async (tx) => {
      const stitch = await stitchContext(tx, input.stitchId);
      const quarantined = stitch.quarantined_at != null;
      if (stitch.hidden_at !== null && !quarantined) {
        return {
          threadId: stitch.thread_id,
          penName: stitch.display_pen_name,
          applied: false,
        };
      }
      await tx`
        update stitches
        set hidden_at = ${stamp}::timestamptz, quarantined_at = null
        where id = ${input.stitchId}`;
      if (stitch.seq === 1) {
        await tx`
          update threads set hidden_at = ${stamp}::timestamptz
          where id = ${stitch.thread_id}`;
      }
      await tx`
        select restricted.ai_notify_writer_of_hide(
          ${input.stitchId}::uuid,
          ${threadLabel(
            stitch.thread_title,
            stitch.opening_text ?? (stitch.seq === 1 ? stitch.text : null),
          )},
          ${input.category})`;
      await tx`
        update reports set status = 'actioned', decided_at = ${stamp}::timestamptz
        where stitch_id = ${input.stitchId} and status = 'open'`;
      const storedReason = aiReasonInternal(input.reason, input.note);
      if (stitch.seq === 1) {
        await recordSystemAction(tx, {
          action: "hide_thread",
          threadId: stitch.thread_id,
          reasonInternal: storedReason,
          auditAction: "hide_thread",
          entityType: "stitch",
          entityId: input.stitchId,
          auditData: { reason: input.reason, verdictId: input.verdictId },
        });
      } else {
        await recordSystemAction(tx, {
          action: "hide_stitch",
          stitchId: input.stitchId,
          reasonInternal: storedReason,
          auditAction: "hide_stitch",
          entityType: "stitch",
          entityId: input.stitchId,
          auditData: { reason: input.reason, verdictId: input.verdictId },
        });
      }
      return {
        threadId: stitch.thread_id,
        penName: stitch.display_pen_name,
        applied: true,
      };
    }),
  );
  if (result.applied) {
    (deps.invalidateThreads ?? defaultInvalidateThreads)([result.threadId]);
    if (result.penName !== null) {
      (deps.invalidateWriter ?? defaultInvalidateWriter)(result.penName);
    }
  }
  return { threadId: result.threadId, applied: result.applied };
}

/**
 * AI keep with reports (system actor): open reports dismissed, one
 * `dismiss` action with actor_kind='ai' + system audit row.
 */
export async function aiDismissReports(
  deps: SystemModerationDeps,
  input: {
    stitchId: string;
    reason: Tier2Reason;
    verdictId: string | null;
    note?: string;
  },
): Promise<{ dismissed: number }> {
  const stamp = systemStampOf(deps);
  return runSystemAction(deps, "ai-dismiss-reports", async () =>
    deps.moderatorSql.begin(async (tx) => {
      await stitchContext(tx, input.stitchId);
      const rows = (await tx`
        update reports set status = 'dismissed', decided_at = ${stamp}::timestamptz
        where stitch_id = ${input.stitchId} and status = 'open'
        returning id`) as unknown as { id: string }[];
      await recordSystemAction(tx, {
        action: "dismiss",
        reasonInternal: aiReasonInternal(input.reason, input.note),
        auditAction: "dismiss_reports",
        entityType: "stitch",
        entityId: input.stitchId,
        auditData: { reason: input.reason, verdictId: input.verdictId },
      });
      return { dismissed: rows.length };
    }),
  );
}

/**
 * Tier-2 keep of a quarantined stitch (system actor): hidden_at and
 * quarantined_at cleared (threads pair for openings) so the stitch
 * publishes, then fan-out through the moderator arm
 * (`ai_fanout_stitch_notifications`, 0006) — the session fanout
 * definer cannot run here (D-04, no writer session), so the arm
 * derives thread/hand/author from the stitch row in SQL. Bell rows
 * stamp their quote + label in this same transaction, exactly like
 * plan 05's publish step 10. Already-cleared stitches are a no-op
 * (no second fan-out: the stitched dedupe would swallow it anyway).
 */
export async function aiPublishQuarantined(
  deps: SystemModerationDeps,
  input: { stitchId: string },
): Promise<{ threadId: string; applied: boolean }> {
  const result = await runSystemAction(deps, "ai-publish-quarantined", async () =>
    deps.moderatorSql.begin(async (tx) => {
      const stitch = await stitchContext(tx, input.stitchId);
      if (stitch.quarantined_at == null) {
        return {
          threadId: stitch.thread_id,
          penName: stitch.display_pen_name,
          applied: false,
        };
      }
      // F-3: an AI keep never publishes a stitch a steward hid by hand
      // after its quarantine. The verdict stands (recorded by the
      // worker); publishing stays the steward's call alone (M4).
      const quarantinedIso = new Date(stitch.quarantined_at).toISOString();
      const humanHides = (await tx`
        select 1 as hit from moderation_actions
        where actor_kind = 'human'
          and created_at >= ${quarantinedIso}::timestamptz
          and ((action = 'hide_stitch' and stitch_id = ${input.stitchId})
               or (action = 'hide_thread' and thread_id = ${stitch.thread_id}
                   and ${stitch.seq} = 1))
        limit 1`) as unknown as { hit: number }[];
      if (humanHides.length > 0) {
        return {
          threadId: stitch.thread_id,
          penName: stitch.display_pen_name,
          applied: false,
        };
      }
      await tx`
        update stitches set hidden_at = null, quarantined_at = null
        where id = ${input.stitchId}`;
      if (stitch.seq === 1) {
        await tx`
          update threads set hidden_at = null
          where id = ${stitch.thread_id}`;
      }
      const handRows = (await tx`
        select hand_id from stitches
        where thread_id = ${stitch.thread_id} order by seq asc`) as unknown as {
        hand_id: string;
      }[];
      const colorSeq =
        colorSeqForHand(
          handRows.map((row) => row.hand_id),
          stitch.hand_id,
        ) ?? 1;
      await tx`
        select restricted.ai_fanout_stitch_notifications(
          ${input.stitchId}::uuid, ${colorSeq}) as inserted`;
      const label = threadLabel(
        stitch.thread_title,
        stitch.opening_text ?? stitch.text,
      );
      await tx`
        update notifications
        set stitch_lead = ${quoteLead(stitch.text).text}, thread_label = ${label}
        where stitch_id = ${input.stitchId} and kind = 'stitched'`;
      return {
        threadId: stitch.thread_id,
        penName: stitch.display_pen_name,
        applied: true,
      };
    }),
  );
  if (result.applied) {
    (deps.invalidateThreads ?? defaultInvalidateThreads)([result.threadId]);
    if (result.penName !== null) {
      (deps.invalidateWriter ?? defaultInvalidateWriter)(result.penName);
    }
  }
  return { threadId: result.threadId, applied: result.applied };
}

export type SecondReadDeps = {
  runtimeSql: Sql;
  writer: { userId: string; sessionTokenHash: string };
  now?: Date;
  model?: string;
  promptVersion?: string;
  mode?: "observe" | "enforce";
  captureError?: (err: unknown, ctx: ServerErrorContext) => void;
};

const SECOND_READ_FORMS: ReadonlySet<string> = new Set([
  "story",
  "poem",
  "lyric",
  "fragment",
]);

/**
 * Writer-consented second read (plan 20 §Plan-10 integration): the
 * writer submits rejected words for a tier-2 read. Validates with
 * plan 05's publish validators, checks the ai-write cap, writes the
 * hold attempt + the moderator-only review text + a NULL-stitch
 * second-read job in one runtime transaction. The optional thread
 * context rides the attempt's screens jsonb (`secondReadThreadId`);
 * the job names its text row directly (`review_text_id`, review fix
 * F-11) so the worker never pairs by oldest-unprocessed order.
 */
export async function submitSecondRead(
  deps: SecondReadDeps,
  input: { text: string; form?: string | null; threadId?: string | null },
): Promise<{ attemptId: string; reviewTextId: string; jobId: string }> {
  const counted = validatePublishText(input.text);
  const formRaw =
    typeof input.form === "string" ? input.form.trim() : "";
  // F-17: the form rides unframed into the tier-2 payload, so it must
  // be one of the closed form values — never free-form text.
  if (formRaw !== "" && !SECOND_READ_FORMS.has(formRaw)) {
    throw new StitchedError("unknown");
  }
  const form = formRaw === "" ? "fragment" : formRaw;
  const threadId =
    typeof input.threadId === "string" && input.threadId.trim() !== ""
      ? input.threadId.trim()
      : null;
  // F-14: atomic check-and-record up front; a later transaction
  // failure spends the attempt honestly instead of making the
  // submission free against the cap.
  const allowed = await rateLimitAllowAndRecord(
    "ai-write",
    deps.writer.userId,
    deps.runtimeSql,
  );
  if (!allowed) {
    throw new StitchedError("rate-limited");
  }
  let contextStitchId: string | null = null;
  if (threadId !== null) {
    const rows = (await deps.runtimeSql<{ id: string }[]>`
      select id from stitches
      where thread_id = ${threadId} and seq = 1 limit 1`) as unknown as {
      id: string;
    }[];
    contextStitchId = rows[0]?.id ?? null;
  }
  const screens = {
    mash: false,
    spam: false,
    legal: false,
    repeatBucket: "none",
    secondReadThreadId: threadId,
  };
  let ids: { attemptId: string; reviewTextId: string; jobId: string };
  try {
    ids = await deps.runtimeSql.begin(async (tx) => {
      const attemptRows = (await tx`
        insert into moderation_attempts
          (stitch_id, disposition, verdict, reason, confidence, screens,
           form, unit, units, model, prompt_version, mode, over_cap)
        values (${contextStitchId}, 'hold', null, null, null,
          ${JSON.stringify(screens)}::jsonb, ${form}, ${counted.unit},
          ${counted.units}, ${deps.model ?? "none"},
          ${deps.promptVersion ?? PROMPT_VERSION}, ${deps.mode ?? "observe"}, false)
        returning id`) as unknown as { id: string }[];
      const attemptId = attemptRows[0]?.id;
      if (attemptId === undefined) throw new StitchedError("unknown");
      const textRows = (await tx`
        insert into moderation_review_texts (attempt_id, writer_id, text, form)
        values (${attemptId}, ${deps.writer.userId}, ${input.text.trim()}, ${form})
        returning id`) as unknown as { id: string }[];
      const reviewTextId = textRows[0]?.id;
      if (reviewTextId === undefined) throw new StitchedError("unknown");
      const jobRows = (await tx`
        insert into moderation_review_jobs (stitch_id, source, status, review_text_id)
        values (null, 'second-read', 'pending', ${reviewTextId})
        returning id`) as unknown as { id: string }[];
      const jobId = jobRows[0]?.id;
      if (jobId === undefined) throw new StitchedError("unknown");
      return { attemptId, reviewTextId, jobId };
    });
  } catch (err) {
    if (err instanceof StitchedError) throw err;
    (deps.captureError ?? captureServerError)(err, {
      route: "second-read-submit",
    });
    throw new StitchedError("unknown");
  }
  return ids;
}
