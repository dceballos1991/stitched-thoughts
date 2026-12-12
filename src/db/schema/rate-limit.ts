import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

// Fixed-window rate-limit store, studio verbatim (D-23): one row per
// limiter/bucket/window, bucket_key is the sha256 of the bucket so no
// IP or email sits in the table. Postgres store is mandatory in
// production; the memory fallback is forbidden (D-23).

export const rateLimitWindows = pgTable(
  "rate_limit_windows",
  {
    limiter: text("limiter").notNull(),
    bucketKey: text("bucket_key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    hits: integer("hits").notNull(),
  },
  (table) => [
    primaryKey({
      name: "rate_limit_windows_pk",
      columns: [table.limiter, table.bucketKey, table.windowStart],
    }),
    index("rate_limit_windows_expires_at_idx").on(table.expiresAt),
    check("rate_limit_windows_hits_positive", sql`${table.hits} >= 1`),
    check(
      "rate_limit_windows_limiter_shape",
      sql`${table.limiter} ~ '^[a-z0-9-]{1,64}$'`,
    ),
    check(
      "rate_limit_windows_bucket_key_shape",
      sql`${table.bucketKey} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "rate_limit_windows_window_order",
      sql`${table.expiresAt} > ${table.windowStart}`,
    ),
  ],
);
