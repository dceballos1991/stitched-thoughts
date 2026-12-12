import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

// Threads (D-33 feed buckets/indexes). keep_count, rank_score, rank_band
// are internal only (rank + nightly snapshot), never in any payload (R9).
// Title length is a 120-char backstop; exact per-unit caps live in plan
// 04 LIMITS enforced by plan 05 (S34). The controls CHECK forbids Cc
// except tab/newline plus bidi controls (chr list: U+061C, U+200E/F,
// U+202A-E, U+2066-9); ZWJ/ZWNJ stay allowed.

const minuteNow = sql`date_trunc('minute', now())`;
const bidiChars = sql`chr(1564)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8294)||chr(8295)||chr(8296)||chr(8297)`;

export const threads = pgTable(
  "threads",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    form: text("form").notNull(),
    title: text("title"),
    lang: text("lang").notNull(),
    seedWord: text("seed_word"),
    openerHandId: uuid("opener_hand_id").notNull(),
    stitchCount: integer("stitch_count").notNull().default(0),
    wordCount: integer("word_count").notNull().default(0),
    charCount: integer("char_count").notNull().default(0),
    keepCount: integer("keep_count").notNull().default(0),
    bucket: text("bucket").notNull().default("just-opened"),
    rankScore: doublePrecision("rank_score").notNull().default(0),
    rankBand: integer("rank_band").notNull().default(0),
    rankDirty: boolean("rank_dirty").notNull().default(true),
    lastStitchAt: timestamp("last_stitch_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
    knottedAt: timestamp("knotted_at", { withTimezone: true }),
    hiddenAt: timestamp("hidden_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    index("threads_open_feed_idx")
      .on(table.lang, table.lastStitchAt.desc(), table.id)
      .where(
        sql`${table.knottedAt} IS NULL AND ${table.hiddenAt} IS NULL`,
      ),
    index("threads_knotted_feed_idx")
      .on(table.lang, table.lastStitchAt.desc(), table.id)
      .where(
        sql`${table.knottedAt} IS NOT NULL AND ${table.hiddenAt} IS NULL`,
      ),
    index("threads_opener_hand_id_idx").on(table.openerHandId),
    index("threads_title_trgm_idx").using(
      "gin",
      table.title.op("gin_trgm_ops"),
    ),
    check(
      "threads_form_shape",
      sql`${table.form} IN ('story', 'poem', 'lyric', 'fragment')`,
    ),
    check(
      "threads_title_length",
      sql`length(${table.title}) <= 120`,
    ),
    check(
      "threads_title_controls",
      sql`${table.title} !~ '[\\x00-\\x08\\x0B\\x0C\\x0D-\\x1F\\x7F-\\x9F]' AND translate(${table.title}, ${bidiChars}, '') = ${table.title}`,
    ),
    check(
      "threads_lang_shape",
      sql`${table.lang} ~ '^[a-z]{2,3}(-[A-Za-z0-9]+)*$|^und$'`,
    ),
    // Strands (plan 19): the counters are whole-thread totals over
    // every stitch row (3 strands x per-strand caps), while the caps
    // themselves are per strand in the publish transaction.
    check(
      "threads_stitch_count_range",
      sql`${table.stitchCount} BETWEEN 0 AND 24`,
    ),
    check(
      "threads_word_count_range",
      sql`${table.wordCount} BETWEEN 0 AND 1500`,
    ),
    check(
      "threads_char_count_range",
      sql`${table.charCount} BETWEEN 0 AND 4500`,
    ),
    check(
      "threads_keep_count_nonnegative",
      sql`${table.keepCount} >= 0`,
    ),
    check(
      "threads_bucket_shape",
      sql`${table.bucket} IN ('just-opened', 'moving', 'nearly-knotted')`,
    ),
    check(
      "threads_rank_band_nonnegative",
      sql`${table.rankBand} >= 0`,
    ),
    check(
      "threads_last_stitch_at_minute",
      sql`${table.lastStitchAt} = date_trunc('minute', ${table.lastStitchAt})`,
    ),
    check(
      "threads_knotted_at_minute",
      sql`${table.knottedAt} = date_trunc('minute', ${table.knottedAt})`,
    ),
    check(
      "threads_hidden_at_minute",
      sql`${table.hiddenAt} = date_trunc('minute', ${table.hiddenAt})`,
    ),
    check(
      "threads_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
  ],
);
