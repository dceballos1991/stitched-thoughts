import type { Sql } from "postgres";
import { truncateToMinute } from "@/lib/time";
import {
  loadDigestLines,
  type DigestLine,
} from "@/lib/notifications/digest";

// Thread-digest queue builder (plan 21 WP-E, D-54). Turns a writer's
// translator output into the one `thread-digest` row WP-C enqueues
// per spool day; WP-C's per-writer job calls buildDigestRows inside
// its transaction (the frozen seam in send-jobs.ts) and WP-B renders
// at drain time. This module never sends mail, never marks bell rows
// read, and never renders text — it only decides eligibility and
// inserts the queue row.
//
// The queue carries no payload column (WP-A schema), so the lines
// themselves are not stored: at drain time the delivery re-runs
// loadDigestLines for a fresh, text-free ≤3-line set. The dedupe key
// therefore pins one digest per writer per local spool day and moves
// into email_log at send (WP-C key convention
// `lifecycle:<template>:<hmac>:<spoolDay>`; the HMAC, never a writer
// id, so the log row keeps plan 12's no-user-id shape).

/** The digest stream (frozen plan 21 catalogue). */
export const DIGEST_STREAM = "digest" as const;

/** The digest template key (frozen plan 21 catalogue). */
export const DIGEST_TEMPLATE_KEY = "thread-digest";

/**
 * Queue → email_log dedupe key for one writer's digest on one local
 * spool day (YYYY-MM-DD in the writer's claimed timezone, resolved
 * by WP-C). One pair per (consent HMAC, spool day) can ever queue.
 */
export function digestDedupeKey(emailHmac: string, spoolDay: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(spoolDay)) {
    throw new Error("digest spool day must be a YYYY-MM-DD local date.");
  }
  if (emailHmac.trim() === "") {
    throw new Error("digest dedupe needs the consent email HMAC.");
  }
  return `lifecycle:thread-digest:${emailHmac}:${spoolDay}`;
}

export type DigestQueueRow = {
  userId: string;
  stream: typeof DIGEST_STREAM;
  templateKey: typeof DIGEST_TEMPLATE_KEY;
  dedupeKey: string;
  /** Minute-truncated ISO instant at/after which the row may send. */
  scheduledFor: string;
  status: "queued";
  attempts: 0;
};

/**
 * Pure row construction from translator output: an empty digest
 * queues nothing (null); otherwise one queued row pinned to the
 * caller's dedupe key. Lines are eligibility evidence only — see
 * the module note on drain-time re-translation.
 */
export function buildDigestQueueRow(input: {
  userId: string;
  lines: readonly DigestLine[];
  scheduledFor: Date;
  dedupeKey: string;
}): DigestQueueRow | null {
  if (input.lines.length === 0) return null;
  if (input.dedupeKey.trim() === "") {
    throw new Error("digest queue row needs a dedupe key.");
  }
  return {
    userId: input.userId,
    stream: DIGEST_STREAM,
    templateKey: DIGEST_TEMPLATE_KEY,
    dedupeKey: input.dedupeKey,
    scheduledFor: truncateToMinute(input.scheduledFor).toISOString(),
    status: "queued",
    attempts: 0,
  };
}

/** WP-C's frozen enqueue seam input (send-jobs.ts LifecycleEnqueueDeps). */
export type BuildDigestRowsInput = {
  /** The per-writer job transaction (or a plain client in tests). */
  sql: Sql;
  userId: string;
  /** Local spool day (YYYY-MM-DD, claimed timezone) being enqueued. */
  spoolDay: string;
  scheduledFor: Date;
  /** Accepted for seam compatibility; bell rows are already
   *  per-writer participations, so no language filter applies here. */
  readLanguages: string[];
};

/**
 * The WP-C seam: load the writer's current digest lines, require an
 * open digest consent (its HMAC stamps the dedupe key), and insert
 * one queue row. Returns rows inserted (0 or 1): an empty digest, a
 * withdrawn/absent consent, or a same-day replay all insert nothing.
 * Master/per-stream switches and the one-per-day slot are WP-C's
 * checks before this call; send-time suppression is re-validated by
 * the loader on every call, enqueue or drain.
 */
export async function buildDigestRows(
  input: BuildDigestRowsInput,
): Promise<number> {
  const lines = await loadDigestLines(input.sql, { userId: input.userId });
  if (lines.length === 0) return 0;

  const consentRows = await input.sql<{ email_hmac: string }[]>`
    SELECT email_hmac FROM email_consents
    WHERE user_id = ${input.userId}
      AND stream = 'digest'
      AND withdrawn_at IS NULL
    LIMIT 1
  `;
  const emailHmac = consentRows[0]?.email_hmac;
  if (!emailHmac) return 0;

  const row = buildDigestQueueRow({
    userId: input.userId,
    lines,
    scheduledFor: input.scheduledFor,
    dedupeKey: digestDedupeKey(emailHmac, input.spoolDay),
  });
  if (row === null) return 0;

  const inserted = await input.sql<{ id: string }[]>`
    INSERT INTO email_send_queue (
      user_id, stream, template_key, dedupe_key, scheduled_for, status, attempts
    ) VALUES (
      ${row.userId}, ${row.stream}, ${row.templateKey}, ${row.dedupeKey},
      ${row.scheduledFor}, ${row.status}, ${row.attempts}
    )
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id
  `;
  return inserted.length;
}
