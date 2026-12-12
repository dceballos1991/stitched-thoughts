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
