import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { threads } from "./threads";

// Keeps, follows, thread blocks. keeps.created_at is the event-time
// snapshot boundary input (D-30/P3). Block means hidden in your reading,
// never withheld (D-10/R10).

const minuteNow = sql`date_trunc('minute', now())`;

export const keeps = pgTable(
  "keeps",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.threadId] }),
    index("keeps_thread_id_idx").on(table.threadId),
    check(
      "keeps_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
  ],
);

export const follows = pgTable(
  "follows",
  {
    followerId: text("follower_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    followingId: text("following_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.followerId, table.followingId] }),
    check(
      "follows_not_self",
      sql`${table.followerId} <> ${table.followingId}`,
    ),
  ],
);

export const threadBlocks = pgTable(
  "thread_blocks",
  {
    blockerId: text("blocker_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "restrict" }),
    handId: uuid("hand_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.blockerId, table.threadId, table.handId] }),
  ],
);
