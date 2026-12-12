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
// The controls CHECK mirrors threads_title_controls (plan 17
// DEFECT-17a): Cc except tab/newline plus bidi controls on the raw
// name, so a direct runtime INSERT cannot bypass normalizeTag.

const bidiChars = sql`chr(1564)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8294)||chr(8295)||chr(8296)||chr(8297)`;

export const tags = pgTable(
  "tags",
  {
    name: text("name").primaryKey(),
  },
  (table) => [
    index("tags_name_trgm_idx").using("gin", table.name.op("gin_trgm_ops")),
    check(
      "tags_name_controls",
      sql`${table.name} !~ '[\\x00-\\x08\\x0B\\x0C\\x0D-\\x1F\\x7F-\\x9F]' AND translate(${table.name}, ${bidiChars}, '') = ${table.name}`,
    ),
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
