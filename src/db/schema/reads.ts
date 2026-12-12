import { sql } from "drizzle-orm";
import {
  check,
  integer,
  pgTable,
  primaryKey,
  text,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { stitches } from "./stitches";
import { threads } from "./threads";

// Per-thread last-read marker (your-move). Advance-only is enforced in
// plan 05; the seq bound mirrors stitches.seq (whole-thread publish
// order, plan 19: at most 3 strands x 8 stitches).

export const readMarkers = pgTable(
  "read_markers",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "restrict" }),
    lastStitchId: uuid("last_stitch_id")
      .notNull()
      .references(() => stitches.id, { onDelete: "restrict" }),
    seq: integer("seq").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.threadId] }),
    check("read_markers_seq_range", sql`${table.seq} BETWEEN 1 AND 24`),
  ],
);
