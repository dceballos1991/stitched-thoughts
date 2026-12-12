import { date, pgTable, primaryKey, text } from "drizzle-orm/pg-core";

// Daily seed words, per language (D-29). Plan 09 inserts rows; this plan
// ships the empty table only.

export const seeds = pgTable(
  "seeds",
  {
    date: date("date").notNull(),
    lang: text("lang").notNull(),
    word: text("word").notNull(),
    gloss: text("gloss"),
  },
  (table) => [
    primaryKey({ columns: [table.date, table.lang] }),
  ],
);
