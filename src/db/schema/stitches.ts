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
import { handMarks } from "./writers";
import { threads } from "./threads";

// Stitches carry no author column (D-02); the writer link lives only in
// restricted.author_links (02b). Anonymity is structural (D-05): named
// requires a pen name, anonymous requires null pen name and null mark.
// Per-unit bounds mirror plan 04 LIMITS (E18). hand_id has no FK: hands
// live in restricted.hand_links (02b).

const minuteNow = sql`date_trunc('minute', now())`;
const bidiChars = sql`chr(1564)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8294)||chr(8295)||chr(8296)||chr(8297)`;

export const stitches = pgTable(
  "stitches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "restrict" }),
    handId: uuid("hand_id").notNull(),
    seq: integer("seq").notNull(),
    signature: text("signature").notNull(),
    displayPenName: text("display_pen_name"),
    handMarkId: uuid("hand_mark_id").references(() => handMarks.id, {
      onDelete: "set null",
    }),
    text: text("text").notNull(),
    wordCount: integer("word_count").notNull(),
    graphemeCount: integer("grapheme_count").notNull(),
    countUnit: text("count_unit").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
    hiddenAt: timestamp("hidden_at", { withTimezone: true }),
    // Suspected legal-floor quarantine (plan 20, M1): while set,
    // hidden_at is also set, so every existing read predicate excludes
    // the stitch. Tier-2 keep clears both; hide clears this one.
    quarantinedAt: timestamp("quarantined_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("stitches_thread_seq_unique").on(table.threadId, table.seq),
    index("stitches_text_trgm_idx").using(
      "gin",
      table.text.op("gin_trgm_ops"),
    ),
    index("stitches_profile_idx").on(
      table.displayPenName,
      table.createdAt.desc(),
      table.threadId,
    ),
    check(
      "stitches_seq_range",
      sql`${table.seq} BETWEEN 1 AND 8`,
    ),
    check(
      "stitches_signature_shape",
      sql`${table.signature} IN ('named', 'anonymous')`,
    ),
    check(
      "stitches_count_unit_shape",
      sql`${table.countUnit} IN ('word', 'char')`,
    ),
    check(
      "stitches_unit_bounds",
      sql`(${table.countUnit} = 'word' AND ${table.wordCount} BETWEEN 1 AND 50 AND ${table.graphemeCount} BETWEEN 1 AND 400) OR (${table.countUnit} = 'char' AND ${table.wordCount} = 0 AND ${table.graphemeCount} BETWEEN 1 AND 120)`,
    ),
    check(
      "stitches_anonymity_shape",
      sql`(${table.signature} = 'named' AND ${table.displayPenName} IS NOT NULL) OR (${table.signature} = 'anonymous' AND ${table.displayPenName} IS NULL AND ${table.handMarkId} IS NULL)`,
    ),
    check(
      "stitches_text_controls",
      sql`${table.text} !~ '[\\x00-\\x08\\x0B\\x0C\\x0D-\\x1F\\x7F-\\x9F]' AND translate(${table.text}, ${bidiChars}, '') = ${table.text}`,
    ),
    check(
      "stitches_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
    check(
      "stitches_hidden_at_minute",
      sql`${table.hiddenAt} = date_trunc('minute', ${table.hiddenAt})`,
    ),
    check(
      "stitches_quarantined_at_minute",
      sql`${table.quarantinedAt} IS NULL OR ${table.quarantinedAt} = date_trunc('minute', ${table.quarantinedAt})`,
    ),
  ],
);
