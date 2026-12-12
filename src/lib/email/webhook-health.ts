import type { Sql } from "postgres";
import { LIFECYCLE_STREAMS } from "@/domain/rules";
import type { LifecycleStream } from "@/domain/types";
import { truncateToMinute } from "@/lib/time";

// Resend webhook outcomes + lifecycle pause brakes (plan 21 WP-H, G2).
// The webhook route classifies each bounce/complaint, records one
// append-only email_webhook_events row per delivery (svix id dedupes
// provider retries), and suppresses through plan 12's HMAC list.
// WP-C's send jobs read readStreamPauseTriggers before draining a
// stream; transactional mail is never paused by these brakes.
//
// Privacy shape: rows carry the email HMAC and the resolved
// template/stream only. The provider bounce message is never stored
// (it can embed the recipient address); the subtype survives only as
// a short single token. Opens and clicks are never recorded here —
// per-writer mail behaviour is not tracked anywhere (D-54).

export type BounceClass = "permanent" | "transient" | "undetermined";

export type WebhookEventKind =
  | "hard_bounce"
  | "soft_bounce"
  | "undetermined_bounce"
  | "complaint"
  | "provider_failed"
  | "provider_suppressed";

/** Resend reports bounce.type as "Permanent" | "Transient" |
 * "Undetermined" (SES-style values, untyped in the SDK); older/spare
 * vocabularies say "hard"/"soft"/"temporary". Anything else — a new
 * provider word, a missing type — is undetermined: it does not
 * suppress on first sight, but repeated undetermined bounces count
 * toward the transient-repeat suppression like soft bounces. */
export function classifyResendBounce(bounce: {
  type?: unknown;
  subType?: unknown;
} | null | undefined): BounceClass {
  const raw = typeof bounce?.type === "string" ? bounce.type : "";
  const normalized = raw.trim().toLowerCase();
  if (normalized === "permanent" || normalized === "hard") {
    return "permanent";
  }
  if (
    normalized === "transient" ||
    normalized === "soft" ||
    normalized === "temporary"
  ) {
    return "transient";
  }
  return "undetermined";
}

/** The subtype is supporting detail only (MailboxFull, NoEmail, …).
 * Stored solely when it is one short token; free text is dropped. */
export function sanitizeBounceSubtype(subType: unknown): string | null {
  if (typeof subType !== "string") return null;
  const trimmed = subType.trim();
  return /^[A-Za-z0-9_-]{1,40}$/.test(trimmed) ? trimmed : null;
}

/** Frozen template-key → stream catalogue (plan 21 §Template keys).
 * Transactional keys deliberately absent: they never pause. */
export const TEMPLATE_STREAMS: Readonly<Record<string, LifecycleStream>> = {
  "line-letter": "line",
  "onboarding-door": "line",
  "onboarding-read": "line",
  "thread-digest": "digest",
  "return-touch": "digest",
  "invite-prompt": "invites",
  "bound-month": "bound-month",
  "product-note": "product-notes",
};

/** Stream for a template key, or null for transactional/unknown keys.
 * Locale-suffixed catalogue twins ("line-letter-es") map to the same
 * stream; the suffix never changes attribution. */
export function streamOfTemplateKey(
  templateKey: string | null | undefined,
): LifecycleStream | null {
  if (!templateKey) return null;
  const base = templateKey.trim().toLowerCase().replace(/-(es|ja)$/, "");
  return TEMPLATE_STREAMS[base] ?? null;
}

// Pause brakes (growth plan §2 deliverability ops): pause the stream,
// never transactional, when a 7-day rolling rate breaches. Rates are
// meaningless on a handful of sends, so below PAUSE_MIN_SENDS in the
// window the counters still report but nothing pauses.
export const PAUSE_WINDOW_DAYS = 7;
export const COMPLAINT_PAUSE_RATE = 0.001; // >0.1% of sends, 7-day
export const HARD_BOUNCE_PAUSE_RATE = 0.02; // >2% of sends, 7-day
export const UNSUBSCRIBE_PAUSE_RATE = 0.005; // >0.5% of sends, 7-day
export const PAUSE_MIN_SENDS = 20;

// Soft/undetermined bounces suppress after repeated failure (the
// +1h/+6h/+24h retry ladder's webhook backstop): the fourth transient
// bounce for one HMAC inside 30 days suppresses permanently.
export const TRANSIENT_SUPPRESS_THRESHOLD = 4;
export const TRANSIENT_SUPPRESS_WINDOW_DAYS = 30;

export type PauseReason =
  | "complaint-rate"
  | "hard-bounce-rate"
  | "unsubscribe-rate";

export type StreamPauseTrigger = {
  stream: LifecycleStream;
  sends: number;
  complaints: number;
  hardBounces: number;
  softBounces: number;
  undeterminedBounces: number;
  unsubscribes: number;
  /** Null when sends is 0 (rate undefined, never treated as breach). */
  complaintRate: number | null;
  hardBounceRate: number | null;
  unsubscribeRate: number | null;
  paused: boolean;
  reasons: PauseReason[];
};

type LogRowRef = {
  email_hmac: string;
  template_key: string;
};

/** The email_log row a webhook delivery joins to (provider_id is the
 * only join the webhook has). WP-H keeps this read here rather than
 * in log.ts, which WP-B owns. */
export async function findLogRowByProviderId(
  sql: Sql,
  providerId: string,
): Promise<LogRowRef | null> {
  const rows = await sql<LogRowRef[]>`
    SELECT email_hmac, template_key FROM email_log
    WHERE provider_id = ${providerId}
    ORDER BY created_at DESC
    LIMIT 1
  `;
  return rows[0] ?? null;
}

export type RecordWebhookEventInput = {
  /** Svix delivery id: provider retries replay it, so it dedupes. */
  providerEventId: string;
  providerId: string | null;
  emailHmac: string | null;
  templateKey: string | null;
  kind: WebhookEventKind;
  bounceSubtype?: string | null;
  /** Event time (provider created_at); truncated to the minute. */
  at: Date;
};

export type RecordWebhookEventResult = {
  /** False when this svix id was already recorded (a replay). */
  recorded: boolean;
  stream: LifecycleStream | null;
};

/** Insert one outcome row. ON CONFLICT (provider_event_id) makes a
 * replayed delivery a no-op that still resolves its stream, so the
 * caller's suppression step stays idempotent either way. */
export async function recordWebhookEvent(
  sql: Sql,
  input: RecordWebhookEventInput,
): Promise<RecordWebhookEventResult> {
  const stream = streamOfTemplateKey(input.templateKey);
  const inserted = await sql<{ id: string }[]>`
    INSERT INTO email_webhook_events (
      provider_event_id, provider_id, email_hmac, template_key,
      stream, kind, bounce_subtype, created_at
    ) VALUES (
      ${input.providerEventId}, ${input.providerId}, ${input.emailHmac},
      ${input.templateKey}, ${stream}, ${input.kind},
      ${input.bounceSubtype ?? null},
      ${truncateToMinute(input.at).toISOString()}
    )
    ON CONFLICT (provider_event_id) DO NOTHING
    RETURNING id
  `;
  return { recorded: inserted.length > 0, stream };
}

/** Transient-bounce count for one HMAC in the trailing window,
 * including the event the caller just recorded. */
export async function countTransientBounces(
  sql: Sql,
  emailHmac: string,
  at: Date,
  windowDays: number = TRANSIENT_SUPPRESS_WINDOW_DAYS,
): Promise<number> {
  const from = new Date(at.getTime() - windowDays * 24 * 60 * 60 * 1000);
  const rows = await sql<{ n: string }[]>`
    SELECT count(*)::text AS n FROM email_webhook_events
    WHERE email_hmac = ${emailHmac}
      AND kind IN ('soft_bounce', 'undetermined_bounce')
      AND created_at >= ${truncateToMinute(from).toISOString()}
      AND created_at <= ${truncateToMinute(at).toISOString()}
  `;
  return Number(rows[0]?.n ?? 0);
}

function rate(numerator: number, sends: number): number | null {
  return sends > 0 ? numerator / sends : null;
}

/** Per-stream pause triggers over the trailing 7 days: sends from
 * email_log, bounce/complaint numerators from email_webhook_events,
 * the unsubscribe numerator from the consent ledger's withdrawn_at
 * (every source counts — a withdrawal is a withdrawal). All five
 * streams always report, paused or not. */
export async function readStreamPauseTriggers(
  sql: Sql,
  at: Date = new Date(),
): Promise<StreamPauseTrigger[]> {
  const to = truncateToMinute(at);
  const from = truncateToMinute(
    new Date(at.getTime() - PAUSE_WINDOW_DAYS * 24 * 60 * 60 * 1000),
  );
  const fromIso = from.toISOString();
  const toIso = to.toISOString();

  const sendsByStream = new Map<LifecycleStream, number>();
  const sendRows = await sql<{ template_key: string; n: string }[]>`
    SELECT template_key, count(*)::text AS n FROM email_log
    WHERE status = 'sent' AND sent_at >= ${fromIso} AND sent_at <= ${toIso}
    GROUP BY template_key
  `;
  for (const row of sendRows) {
    const stream = streamOfTemplateKey(row.template_key);
    if (stream) {
      sendsByStream.set(stream, (sendsByStream.get(stream) ?? 0) + Number(row.n));
    }
  }

  const eventRows = await sql<
    { stream: string; kind: string; n: string }[]
  >`
    SELECT stream, kind, count(*)::text AS n FROM email_webhook_events
    WHERE stream IS NOT NULL AND created_at >= ${fromIso} AND created_at <= ${toIso}
    GROUP BY stream, kind
  `;
  const eventsByStream = new Map<string, Map<string, number>>();
  for (const row of eventRows) {
    const byKind = eventsByStream.get(row.stream) ?? new Map();
    byKind.set(row.kind, Number(row.n));
    eventsByStream.set(row.stream, byKind);
  }

  const unsubRows = await sql<{ stream: string; n: string }[]>`
    SELECT stream, count(*)::text AS n FROM email_consents
    WHERE withdrawn_at >= ${fromIso} AND withdrawn_at <= ${toIso}
    GROUP BY stream
  `;
  const unsubsByStream = new Map<string, number>();
  for (const row of unsubRows) {
    unsubsByStream.set(row.stream, Number(row.n));
  }

  return LIFECYCLE_STREAMS.map((stream) => {
    const sends = sendsByStream.get(stream) ?? 0;
    const byKind = eventsByStream.get(stream);
    const complaints = byKind?.get("complaint") ?? 0;
    const hardBounces = byKind?.get("hard_bounce") ?? 0;
    const softBounces = byKind?.get("soft_bounce") ?? 0;
    const undeterminedBounces = byKind?.get("undetermined_bounce") ?? 0;
    const unsubscribes = unsubsByStream.get(stream) ?? 0;
    const complaintRate = rate(complaints, sends);
    const hardBounceRate = rate(hardBounces, sends);
    const unsubscribeRate = rate(unsubscribes, sends);

    const reasons: PauseReason[] = [];
    if (sends >= PAUSE_MIN_SENDS) {
      if (complaintRate !== null && complaintRate > COMPLAINT_PAUSE_RATE) {
        reasons.push("complaint-rate");
      }
      if (hardBounceRate !== null && hardBounceRate > HARD_BOUNCE_PAUSE_RATE) {
        reasons.push("hard-bounce-rate");
      }
      if (unsubscribeRate !== null && unsubscribeRate > UNSUBSCRIBE_PAUSE_RATE) {
        reasons.push("unsubscribe-rate");
      }
    }

    return {
      stream,
      sends,
      complaints,
      hardBounces,
      softBounces,
      undeterminedBounces,
      unsubscribes,
      complaintRate,
      hardBounceRate,
      unsubscribeRate,
      paused: reasons.length > 0,
      reasons,
    };
  });
}
