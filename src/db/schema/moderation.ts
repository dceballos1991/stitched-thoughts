import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { stitches } from "./stitches";
import { threads } from "./threads";
import { handMarks } from "./writers";

// Moderation actions (E19/S28, D-31). Ban/unban carry the target writer
// only as a reason_internal prefix (writer:<id>:); there is deliberately
// no writer-target column in the public schema.

const minuteNow = sql`date_trunc('minute', now())`;

export const moderationActions = pgTable(
  "moderation_actions",
  {
    // Monotonic insertion order (review fix F-8): "latest hide" must
    // never tie-break on a random uuid within the same truncated minute.
    seq: bigint("seq", { mode: "number" })
      .generatedAlwaysAsIdentity()
      .notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    actorId: text("actor_id").references(() => users.id, {
      onDelete: "set null",
    }),
    // System actor arm (plan 20, M4/D-53): AI rows carry actor_id NULL
    // with actor_kind='ai'; authority is the moderator login, never a
    // forged steward session.
    actorKind: text("actor_kind").notNull().default("human"),
    action: text("action").notNull(),
    stitchId: uuid("stitch_id").references(() => stitches.id, {
      onDelete: "set null",
    }),
    threadId: uuid("thread_id").references(() => threads.id, {
      onDelete: "set null",
    }),
    handMarkId: uuid("hand_mark_id").references(() => handMarks.id, {
      onDelete: "set null",
    }),
    reasonInternal: text("reason_internal").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    index("moderation_actions_stitch_seq_idx").on(table.stitchId, table.seq),
    check(
      "moderation_actions_actor_kind_shape",
      sql`${table.actorKind} IN ('human', 'ai')`,
    ),
    check(
      "moderation_actions_action_shape",
      sql`${table.action} IN ('hide_stitch', 'hide_thread', 'hide_mark', 'dismiss', 'ban', 'unban', 'unhide_stitch', 'unhide_thread')`,
    ),
    check(
      "moderation_actions_target_shape",
      sql`(${table.action} IN ('hide_stitch', 'unhide_stitch') AND ${table.stitchId} IS NOT NULL AND ${table.threadId} IS NULL AND ${table.handMarkId} IS NULL) OR (${table.action} IN ('hide_thread', 'unhide_thread') AND ${table.threadId} IS NOT NULL AND ${table.stitchId} IS NULL AND ${table.handMarkId} IS NULL) OR (${table.action} = 'hide_mark' AND ${table.handMarkId} IS NOT NULL AND ${table.stitchId} IS NULL AND ${table.threadId} IS NULL) OR (${table.action} IN ('ban', 'unban', 'dismiss') AND ${table.stitchId} IS NULL AND ${table.threadId} IS NULL AND ${table.handMarkId} IS NULL)`,
    ),
    check(
      "moderation_actions_reason_length",
      sql`length(${table.reasonInternal}) <= 500`,
    ),
    check(
      "moderation_actions_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
  ],
);
