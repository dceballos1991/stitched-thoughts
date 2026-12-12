import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { stitches } from "./stitches";
import { handMarks } from "./writers";

// Reports target exactly one stitch or hand mark (E19/S28). reason_code
// is a server-set constant (plan 10 list; v1 inserts 'unspecified').

const minuteNow = sql`date_trunc('minute', now())`;

export const reports = pgTable(
  "reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    reporterId: text("reporter_id").references(() => users.id, {
      onDelete: "set null",
    }),
    stitchId: uuid("stitch_id").references(() => stitches.id, {
      onDelete: "restrict",
    }),
    handMarkId: uuid("hand_mark_id").references(() => handMarks.id, {
      onDelete: "set null",
    }),
    reasonCode: text("reason_code").notNull(),
    note: text("note"),
    status: text("status").notNull().default("open"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("reports_open_stitch_unique")
      .on(table.reporterId, table.stitchId)
      .where(
        sql`${table.status} = 'open' AND ${table.stitchId} IS NOT NULL`,
      ),
    uniqueIndex("reports_open_mark_unique")
      .on(table.reporterId, table.handMarkId)
      .where(
        sql`${table.status} = 'open' AND ${table.handMarkId} IS NOT NULL`,
      ),
    index("reports_status_created_idx").on(table.status, table.createdAt),
    check(
      "reports_exactly_one_target",
      sql`(${table.stitchId} IS NOT NULL AND ${table.handMarkId} IS NULL) OR (${table.stitchId} IS NULL AND ${table.handMarkId} IS NOT NULL)`,
    ),
    check(
      "reports_reason_code_length",
      sql`length(${table.reasonCode}) <= 32`,
    ),
    check("reports_note_length", sql`length(${table.note}) <= 280`),
    check(
      "reports_status_shape",
      sql`${table.status} IN ('open', 'dismissed', 'actioned')`,
    ),
    check(
      "reports_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
    check(
      "reports_decided_at_minute",
      sql`${table.decidedAt} = date_trunc('minute', ${table.decidedAt})`,
    ),
  ],
);
