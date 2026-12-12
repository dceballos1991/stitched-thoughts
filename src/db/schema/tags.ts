import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uuid,
} from "drizzle-orm/pg-core";
import { threads } from "./threads";

// Normalised per-language tags with a reverse index (D-29, D-36).

export const tags = pgTable(
  "tags",
  {
    name: text("name").primaryKey(),
  },
  (table) => [
    index("tags_name_trgm_idx").using("gin", table.name.op("gin_trgm_ops")),
  ],
);

export const threadTags = pgTable(
  "thread_tags",
  {
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "restrict" }),
    tagId: text("tag_id")
      .notNull()
      .references(() => tags.name, { onDelete: "restrict" }),
    position: integer("position").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.threadId, table.tagId] }),
    index("thread_tags_tag_thread_idx").on(table.tagId, table.threadId),
    check(
      "thread_tags_position_range",
      sql`${table.position} BETWEEN 0 AND 2`,
    ),
  ],
);
