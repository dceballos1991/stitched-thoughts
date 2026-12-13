import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";

// Email log + suppressions (E4/S25, plan 12/03). Only the hex
// HMAC-SHA256 of the canonical email under EMAIL_HMAC_KEY is stored;
// no user_id column links mail to accounts. Suppressions are never
// purged in v1 (a purged suppression would re-admit the address).

const minuteNow = sql`date_trunc('minute', now())`;

export const emailLog = pgTable(
  "email_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    templateKey: text("template_key").notNull(),
    dedupeKey: text("dedupe_key").notNull().unique(),
    emailHmac: text("email_hmac").notNull(),
    status: text("status").notNull(),
    providerId: text("provider_id"),
    attempts: integer("attempts").notNull().default(0),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    index("email_log_hmac_created_idx").on(
      table.emailHmac,
      table.createdAt.desc(),
    ),
    check(
      "email_log_status_shape",
      sql`${table.status} IN ('queued', 'sent', 'failed', 'suppressed')`,
    ),
    check("email_log_attempts_nonnegative", sql`${table.attempts} >= 0`),
    check(
      "email_log_sent_at_minute",
      sql`${table.sentAt} = date_trunc('minute', ${table.sentAt})`,
    ),
    check(
      "email_log_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
  ],
);

export const emailSuppressions = pgTable(
  "email_suppressions",
  {
    emailHmac: text("email_hmac").primaryKey(),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    check(
      "email_suppressions_reason_shape",
      sql`${table.reason} IN ('bounce', 'complaint')`,
    ),
    check(
      "email_suppressions_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
  ],
);

// Lifecycle email consent ledger + preferences + send queue (plan 21,
// D-54). The ledger is append-only by grant shape (0007: no DELETE,
// UPDATE on withdrawn_at only) and retained for account life plus
// counsel's tail (D-48) — never purged with email_log. Rows carry the
// plan-12 email HMAC, never the address; WP-G joins counts on it only.

const LIFECYCLE_STREAMS_SQL =
  "('line', 'digest', 'invites', 'bound-month', 'product-notes')";

export const emailConsents = pgTable(
  "email_consents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    stream: text("stream").notNull(),
    emailHmac: text("email_hmac").notNull(),
    source: text("source").notNull(),
    copyVersion: text("copy_version").notNull(),
    locale: text("locale").notNull(),
    window: text("window"),
    // Grant metadata (signup amendments): the claim-screen boxes a
    // signup grant arrived through, incl. the default-checked
    // weekly flag, so EU consent can be treated differently later.
    // Null on every non-signup grant.
    metadata: jsonb("metadata"),
    grantedAt: timestamp("granted_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    // Integrator seam (WP-F): the withdrawal source is persisted
    // alongside withdrawn_at so the ledger records how consent ended
    // (one-click vs footer link vs preference centre), not only when.
    withdrawnSource: text("withdrawn_source"),
  },
  (table) => [
    uniqueIndex("email_consents_open_unique")
      .on(table.userId, table.stream)
      .where(sql`${table.withdrawnAt} IS NULL`),
    index("email_consents_hmac_idx").on(
      table.emailHmac,
      table.grantedAt.desc(),
    ),
    index("email_consents_user_idx").on(table.userId, table.stream),
    check(
      "email_consents_stream_shape",
      sql`${table.stream} IN ${sql.raw(LIFECYCLE_STREAMS_SQL)}`,
    ),
    check(
      "email_consents_source_shape",
      sql`${table.source} IN ('claim', 'signup', 'preference-centre', 'unsubscribe-link', 'one-click')`,
    ),
    check(
      "email_consents_window_shape",
      sql`${table.window} IS NULL OR ${table.window} IN ('morning', 'evening')`,
    ),
    check(
      "email_consents_window_line_only",
      sql`${table.stream} = 'line' OR ${table.window} IS NULL`,
    ),
    check(
      "email_consents_granted_at_minute",
      sql`${table.grantedAt} = date_trunc('minute', ${table.grantedAt})`,
    ),
    check(
      "email_consents_withdrawn_at_minute",
      sql`${table.withdrawnAt} = date_trunc('minute', ${table.withdrawnAt})`,
    ),
    check(
      "email_consents_withdrawn_after_granted",
      sql`${table.withdrawnAt} IS NULL OR ${table.withdrawnAt} >= ${table.grantedAt}`,
    ),
    check(
      "email_consents_withdrawn_source_shape",
      sql`${table.withdrawnSource} IS NULL OR ${table.withdrawnSource} IN ('unsubscribe-link', 'one-click', 'preference-centre')`,
    ),
    check(
      "email_consents_withdrawn_source_with_at",
      sql`(${table.withdrawnAt} IS NULL) = (${table.withdrawnSource} IS NULL)`,
    ),
  ],
);

export const emailPreferences = pgTable(
  "email_preferences",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    lineCadence: text("line_cadence").notNull().default("off"),
    lineWindow: text("line_window"),
    digest: boolean("digest").notNull().default(false),
    invites: boolean("invites").notNull().default(false),
    boundMonth: boolean("bound_month").notNull().default(false),
    productNotes: boolean("product_notes").notNull().default(false),
    pausedUntil: date("paused_until"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    check(
      "email_preferences_cadence_shape",
      sql`${table.lineCadence} IN ('off', 'weekly', 'daily')`,
    ),
    check(
      "email_preferences_window_shape",
      sql`${table.lineWindow} IS NULL OR ${table.lineWindow} IN ('morning', 'evening')`,
    ),
    check(
      "email_preferences_window_only_when_on",
      sql`${table.lineCadence} <> 'off' OR ${table.lineWindow} IS NULL`,
    ),
    check(
      "email_preferences_updated_at_minute",
      sql`${table.updatedAt} = date_trunc('minute', ${table.updatedAt})`,
    ),
  ],
);

// The send queue WP-C enqueues into and drains (plan 21 §Send queue):
// one row per planned lifecycle mail, dedupe key carried into
// email_log at send time. Terminal rows are retention-deletable by
// plan 09's cleanup (unlike the ledger above).
export const emailSendQueue = pgTable(
  "email_send_queue",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    stream: text("stream").notNull(),
    templateKey: text("template_key").notNull(),
    dedupeKey: text("dedupe_key").notNull().unique(),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }).notNull(),
    status: text("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    providerId: text("provider_id"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    index("email_send_queue_due_idx").on(
      table.status,
      table.scheduledFor,
      table.id,
    ),
    index("email_send_queue_user_idx").on(table.userId, table.createdAt.desc()),
    check(
      "email_send_queue_stream_shape",
      sql`${table.stream} IN ${sql.raw(LIFECYCLE_STREAMS_SQL)}`,
    ),
    check(
      "email_send_queue_status_shape",
      sql`${table.status} IN ('queued', 'sent', 'failed', 'suppressed', 'skipped')`,
    ),
    check("email_send_queue_attempts_nonnegative", sql`${table.attempts} >= 0`),
    check(
      "email_send_queue_scheduled_for_minute",
      sql`${table.scheduledFor} = date_trunc('minute', ${table.scheduledFor})`,
    ),
    check(
      "email_send_queue_sent_at_minute",
      sql`${table.sentAt} = date_trunc('minute', ${table.sentAt})`,
    ),
    check(
      "email_send_queue_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
  ],
);

// Resend webhook outcomes (plan 21 WP-H). Append-only per delivery:
// the svix id is the dedupe key, rows carry the email HMAC and the
// resolved template/stream only — never a raw address, never the
// provider bounce message (it can embed the recipient address).
// Permanent bounces and complaints also insert email_suppressions;
// transient outcomes live here alone until the repeat threshold the
// webhook applies. Pause-trigger rates (WP-C brakes) read this table
// against email_log sends; opens/clicks are never recorded (D-54).
export const emailWebhookEvents = pgTable(
  "email_webhook_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    providerEventId: text("provider_event_id").notNull().unique(),
    providerId: text("provider_id"),
    emailHmac: text("email_hmac"),
    templateKey: text("template_key"),
    stream: text("stream"),
    kind: text("kind").notNull(),
    bounceSubtype: text("bounce_subtype"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    index("email_webhook_events_hmac_created_idx").on(
      table.emailHmac,
      table.createdAt.desc(),
    ),
    index("email_webhook_events_stream_kind_created_idx").on(
      table.stream,
      table.kind,
      table.createdAt.desc(),
    ),
    index("email_webhook_events_provider_idx").on(table.providerId),
    check(
      "email_webhook_events_kind_shape",
      sql`${table.kind} IN ('hard_bounce', 'soft_bounce', 'undetermined_bounce', 'complaint', 'provider_failed', 'provider_suppressed')`,
    ),
    check(
      "email_webhook_events_stream_shape",
      sql`${table.stream} IS NULL OR ${table.stream} IN ${sql.raw(LIFECYCLE_STREAMS_SQL)}`,
    ),
    check(
      "email_webhook_events_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
  ],
);
