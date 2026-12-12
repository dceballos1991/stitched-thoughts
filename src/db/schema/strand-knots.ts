import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  pgTable,
  primaryKey,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { stitches } from "./stitches";
import { threads } from "./threads";

// Per-strand knots (plan 19, D-52): one row per knotted strand end.
// A strand knots at its cap or by the opener's knot flow; the thread
// itself knots (threads.knotted_at) only when every current end has a
// row here. The composite FK pins the end to its own thread, exactly
// like stitches.parent_stitch_id. knotted_at is minute-truncated at
// insert (D-37), with the same default + CHECK house pattern as
// stitches.created_at so an omitted value can never violate it.

const minuteNow = sql`date_trunc('minute', now())`;

export const strandKnots = pgTable(
  "strand_knots",
  {
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "restrict" }),
    endStitchId: uuid("end_stitch_id").notNull(),
    knottedAt: timestamp("knotted_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    primaryKey({ columns: [table.threadId, table.endStitchId] }),
    foreignKey({
      columns: [table.threadId, table.endStitchId],
      foreignColumns: [stitches.threadId, stitches.id],
      name: "strand_knots_end_thread_fk",
    }).onDelete("restrict"),
    check(
      "strand_knots_knotted_at_minute",
      sql`${table.knottedAt} = date_trunc('minute', ${table.knottedAt})`,
    ),
  ],
);
