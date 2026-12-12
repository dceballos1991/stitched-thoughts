import { sql } from "drizzle-orm";
import {
  check,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { threads } from "./threads";

// Invites carry no free-text message in v1 (S27). Pending means
// accepted_at IS NULL and younger than 7 days (plan 05 cap, E39).

const minuteNow = sql`date_trunc('minute', now())`;

export const invites = pgTable(
  "invites",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "restrict" }),
    inviterId: text("inviter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    inviteeId: text("invitee_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("invites_thread_inviter_invitee_unique").on(
      table.threadId,
      table.inviterId,
      table.inviteeId,
    ),
    check(
      "invites_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
    check(
      "invites_accepted_at_minute",
      sql`${table.acceptedAt} = date_trunc('minute', ${table.acceptedAt})`,
    ),
  ],
);
