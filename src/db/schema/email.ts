import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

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
