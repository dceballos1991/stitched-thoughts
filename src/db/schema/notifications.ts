import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { stitches } from "./stitches";
import { threads } from "./threads";

// Notifications store a pen-name snapshot, never an actor id (D-06).
// Rows are quote-ready at fan-out; moderation rows carry null actor,
// lead and colour (D-31) and are exempt from the dedupe uniques.

const minuteNow = sql`date_trunc('minute', now())`;

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    recipientId: text("recipient_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    actorPenName: text("actor_pen_name"),
    stitchId: uuid("stitch_id").references(() => stitches.id, {
      onDelete: "restrict",
    }),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "restrict" }),
    stitchLead: text("stitch_lead"),
    threadLabel: text("thread_label"),
    colorSeq: integer("color_seq"),
    // AI-hide category (plan 20): non-null only on kind='moderation'
    // rows written by the AI system arm; human hides leave it NULL.
    moderationCategory: text("moderation_category"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    uniqueIndex("notifications_knotted_unique")
      .on(table.recipientId, table.kind, table.threadId)
      .where(sql`${table.kind} = 'knotted'`),
    uniqueIndex("notifications_invited_unique")
      .on(table.recipientId, table.threadId)
      .where(sql`${table.kind} = 'invited'`),
    uniqueIndex("notifications_stitched_unique")
      .on(table.recipientId, table.kind, table.stitchId)
      .where(sql`${table.kind} = 'stitched'`),
    index("notifications_recipient_created_idx").on(
      table.recipientId,
      table.createdAt.desc(),
      table.id,
    ),
    index("notifications_unread_idx")
      .on(table.recipientId, table.createdAt.desc(), table.id)
      .where(sql`${table.readAt} IS NULL`),
    check(
      "notifications_kind_shape",
      sql`${table.kind} IN ('stitched', 'knotted', 'invited', 'moderation')`,
    ),
    check(
      "notifications_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
    check(
      "notifications_read_at_minute",
      sql`${table.readAt} = date_trunc('minute', ${table.readAt})`,
    ),
    check(
      "notifications_moderation_category_shape",
      sql`${table.moderationCategory} IS NULL OR (${table.kind} = 'moderation' AND ${table.moderationCategory} IN ('legal-dox','legal-threat','legal-minor','legal-harassment','spam-repeat','not-writing','graphic','second-read-kept'))`,
    ),
  ],
);
