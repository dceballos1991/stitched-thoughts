import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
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
// Strands (plan 19, D-52): parent_stitch_id records the stitch this one
// continues (null on the opening). The composite FK to (thread_id, id)
// makes a cross-thread parent unrepresentable; the publish tx only ever
// names a committed stitch, so cycles are impossible by construction.
// seq is the whole-thread publish order, now bounded by the strand
// tree maximum (3 strands x 8 stitches = 24), not the per-strand cap.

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
    parentStitchId: uuid("parent_stitch_id"),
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
    // Inline UNIQUE constraint (not a separate index) so it exists
    // when the composite FKs below are added after CREATE TABLE.
    unique("stitches_thread_id_id_unique").on(table.threadId, table.id),
    index("stitches_thread_parent_idx").on(table.threadId, table.parentStitchId),
    foreignKey({
      columns: [table.threadId, table.parentStitchId],
      foreignColumns: [table.threadId, table.id],
      name: "stitches_parent_thread_fk",
    }).onDelete("restrict"),
    check(
      "stitches_parent_not_self",
      sql`${table.parentStitchId} IS NULL OR ${table.parentStitchId} <> ${table.id}`,
    ),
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
      sql`${table.seq} BETWEEN 1 AND 24`,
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
