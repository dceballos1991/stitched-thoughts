import { sql } from "drizzle-orm";
import {
  check,
  date,
  integer,
  pgTable,
  primaryKey,
  text,
} from "drizzle-orm/pg-core";
import { users } from "./auth";

// Nightly, event-time-frozen snapshots (D-30/P3, D-37). Snapshot rows are
// immutable after insert (02b trigger). tags_daily_counts has no v1
// reader ordering by it (plan 07 never reads counts); the nightly write
// is specified here so it is not invented downstream.

export const publicStatsSnapshots = pgTable(
  "public_stats_snapshots",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    asOf: date("as_of").notNull(),
    threadsStitched: integer("threads_stitched").notNull(),
    keptCount: integer("kept_count").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.asOf] }),
    check(
      "public_stats_snapshots_threads_nonnegative",
      sql`${table.threadsStitched} >= 0`,
    ),
    check(
      "public_stats_snapshots_kept_nonnegative",
      sql`${table.keptCount} >= 0`,
    ),
  ],
);

export const tagsDailyCounts = pgTable(
  "tags_daily_counts",
  {
    tag: text("tag").notNull(),
    asOf: date("as_of").notNull(),
    threadCount: integer("thread_count").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.tag, table.asOf] }),
    check(
      "tags_daily_counts_thread_count_nonnegative",
      sql`${table.threadCount} >= 0`,
    ),
  ],
);
