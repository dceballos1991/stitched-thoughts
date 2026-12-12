import type { Sql } from "postgres";
import { truncateToMinute } from "@/lib/time";

// email_log write path (plan 12, step 1). Every row carries the dedupe key
// and the email HMAC only — never a raw address, never a user_id (02a
// schema has no such column). sent_at/created_at are minute-truncated at
// insert via src/lib/time (R8; 02a CHECKs enforce it in SQL too).
//
// Flow: insert a queued row first (dedupe_key UNIQUE is the one-send
// guard), then update it to sent/failed with the outcome. A suppressed or
// disposable send writes its single row directly in the suppressed shape
// (attempts 1, provider_id null) with no provider call.

export type EmailLogStatus = "queued" | "sent" | "failed" | "suppressed";

export type NewEmailLogRow = {
  templateKey: string;
  dedupeKey: string;
  emailHmac: string;
  status: EmailLogStatus;
  providerId?: string | null;
  attempts?: number;
  sentAt?: Date | null;
};

type LogRow = {
  id: string;
  template_key: string;
  dedupe_key: string;
  email_hmac: string;
  status: string;
  provider_id: string | null;
  attempts: number;
  sent_at: Date | null;
  created_at: Date;
};

// postgres.js (prepare:false per D-28) serialises parameters by JS type
// and rejects Date values here, so instants travel as ISO strings; the
// timestamptz columns parse them, and minute-truncated ISO strings still
// satisfy the 02a CHECKs exactly.
function minuteIsoOrNull(at: Date | null | undefined): string | null {
  return at ? truncateToMinute(at).toISOString() : null;
}

function minuteIso(at: Date): string {
  return truncateToMinute(at).toISOString();
}

/** Insert one log row. Returns false when the dedupe key already exists
 * (ON CONFLICT DO NOTHING) — the caller must not send again. */
export async function insertEmailLog(
  sql: Sql,
  row: NewEmailLogRow,
  at: Date = new Date(),
): Promise<boolean> {
  const inserted = await sql<{ id: string }[]>`
    INSERT INTO email_log (
      template_key, dedupe_key, email_hmac, status, provider_id,
      attempts, sent_at, created_at
    ) VALUES (
      ${row.templateKey}, ${row.dedupeKey}, ${row.emailHmac}, ${row.status},
      ${row.providerId ?? null}, ${row.attempts ?? 0},
      ${minuteIsoOrNull(row.sentAt)}, ${minuteIso(at)}
    )
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id
  `;
  return inserted.length > 0;
}

export async function emailLogExists(
  sql: Sql,
  dedupeKey: string,
): Promise<boolean> {
  const rows = await sql<{ present: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM email_log WHERE dedupe_key = ${dedupeKey}
    ) AS present
  `;
  return rows[0]?.present ?? false;
}

/** The row a webhook needs: provider_id is the only join the webhook has. */
export async function findEmailHmacByProviderId(
  sql: Sql,
  providerId: string,
): Promise<string | null> {
  const rows = await sql<Pick<LogRow, "email_hmac">[]>`
    SELECT email_hmac FROM email_log
    WHERE provider_id = ${providerId}
    ORDER BY created_at DESC
    LIMIT 1
  `;
  return rows[0]?.email_hmac ?? null;
}

export async function markEmailSent(
  sql: Sql,
  dedupeKey: string,
  providerId: string,
  at: Date = new Date(),
): Promise<void> {
  await sql`
    UPDATE email_log
    SET status = 'sent', provider_id = ${providerId}, attempts = 1,
        sent_at = ${minuteIso(at)}
    WHERE dedupe_key = ${dedupeKey}
  `;
}

export async function markEmailFailed(
  sql: Sql,
  dedupeKey: string,
): Promise<void> {
  await sql`
    UPDATE email_log
    SET status = 'failed', attempts = 1
    WHERE dedupe_key = ${dedupeKey}
  `;
}

/**
 * Release a send claim this call inserted (integrator seam): on a
 * transient provider failure nothing was delivered, so the queued
 * email_log row is deleted and WP-C's retry ladder can claim the
 * dedupe key again. Guarded to the queued shape this call created —
 * a row another drainer has since marked is never touched.
 */
export async function deleteEmailLogClaim(
  sql: Sql,
  dedupeKey: string,
): Promise<void> {
  await sql`
    DELETE FROM email_log
    WHERE dedupe_key = ${dedupeKey} AND status = 'queued'
  `;
}

// ---------------------------------------------------------------------------
// Lifecycle queue handoff (plan 21 WP-B). WP-C enqueues rows in
// email_send_queue and drains them; at send time the row's dedupe key
// moves into email_log (insertEmailLog/emailLogExists above are the
// dedupe claim — the unique key means exactly one drainer sends).
// The markers below transition a queued row exactly once, so a
// duplicate drainer that loses the email_log race never touches the
// row: the winner owns its terminal state.
// ---------------------------------------------------------------------------

export type LifecycleQueueStatus =
  | "queued"
  | "sent"
  | "failed"
  | "suppressed"
  | "skipped";

export type LifecycleQueueRow = {
  id: string;
  userId: string;
  stream: string;
  templateKey: string;
  dedupeKey: string;
  scheduledFor: string;
  status: LifecycleQueueStatus;
  attempts: number;
  providerId: string | null;
  sentAt: string | null;
  createdAt: string;
};

type QueueDbRow = {
  id: string;
  user_id: string;
  stream: string;
  template_key: string;
  dedupe_key: string;
  scheduled_for: Date | string;
  status: string;
  attempts: number;
  provider_id: string | null;
  sent_at: Date | string | null;
  created_at: Date | string;
};

function queueRowFromDb(row: QueueDbRow): LifecycleQueueRow {
  const iso = (v: Date | string | null): string | null =>
    v === null ? null : (v instanceof Date ? v : new Date(v)).toISOString();
  return {
    id: row.id,
    userId: row.user_id,
    stream: row.stream,
    templateKey: row.template_key,
    dedupeKey: row.dedupe_key,
    scheduledFor: iso(row.scheduled_for) ?? "",
    status: row.status as LifecycleQueueStatus,
    attempts: row.attempts,
    providerId: row.provider_id,
    sentAt: iso(row.sent_at),
    createdAt: iso(row.created_at) ?? "",
  };
}

/** One planned lifecycle send by id, or null when it does not exist. */
export async function findLifecycleQueueRow(
  sql: Sql,
  queueRowId: string,
): Promise<LifecycleQueueRow | null> {
  const rows = await sql<QueueDbRow[]>`
    SELECT id, user_id, stream, template_key, dedupe_key, scheduled_for,
           status, attempts, provider_id, sent_at, created_at
    FROM email_send_queue
    WHERE id = ${queueRowId}
    LIMIT 1
  `;
  return rows[0] ? queueRowFromDb(rows[0]) : null;
}

async function markQueueTerminal(
  sql: Sql,
  queueRowId: string,
  status: Exclude<LifecycleQueueStatus, "queued">,
  providerId: string | null,
  at: Date,
): Promise<boolean> {
  const updated = await sql<{ id: string }[]>`
    UPDATE email_send_queue
    SET status = ${status}, attempts = attempts + 1,
        provider_id = ${providerId},
        sent_at = ${status === "sent" ? minuteIso(at) : null}
    WHERE id = ${queueRowId} AND status = 'queued'
    RETURNING id
  `;
  return updated.length > 0;
}

/** queued → sent with the provider id. False when the row was already terminal. */
export async function markQueueSent(
  sql: Sql,
  queueRowId: string,
  providerId: string,
  at: Date = new Date(),
): Promise<boolean> {
  return markQueueTerminal(sql, queueRowId, "sent", providerId, at);
}

/** queued → failed (one attempt counted). False when already terminal. */
export async function markQueueFailed(
  sql: Sql,
  queueRowId: string,
): Promise<boolean> {
  const updated = await sql<{ id: string }[]>`
    UPDATE email_send_queue
    SET status = 'failed', attempts = attempts + 1
    WHERE id = ${queueRowId} AND status = 'queued'
    RETURNING id
  `;
  return updated.length > 0;
}

/** queued → suppressed (suppression list or disposable domain). */
export async function markQueueSuppressed(
  sql: Sql,
  queueRowId: string,
): Promise<boolean> {
  return markQueueTerminal(sql, queueRowId, "suppressed", null, new Date());
}

/** queued → skipped (WP-C coalescing/suppression-slot decisions). */
export async function markQueueSkipped(
  sql: Sql,
  queueRowId: string,
): Promise<boolean> {
  return markQueueTerminal(sql, queueRowId, "skipped", null, new Date());
}
