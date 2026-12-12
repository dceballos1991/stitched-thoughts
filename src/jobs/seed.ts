import type { Sql } from "postgres";
import type { JobStats } from "./run-job";
import {
  SEED_ENTRIES_BY_LANG,
  seedEntryForDate,
  seedWindowDates,
} from "./seed-words";

// Daily seed upsert (plan 09, D-29): +/-2 days around today for every
// language shelf, ON CONFLICT DO NOTHING so repeats and restarts are
// harmless. Fail-soft by design: if a run is missed, yesterday's row
// already in the table satisfies reads (latest row at or before today).

export async function runSeedJob(
  sql: Sql,
  now: Date = new Date(),
): Promise<JobStats> {
  const dates = seedWindowDates(now);
  let attempted = 0;
  let inserted = 0;
  for (const lang of Object.keys(SEED_ENTRIES_BY_LANG)) {
    for (const date of dates) {
      const entry = seedEntryForDate(lang, date);
      if (!entry) {
        continue;
      }
      attempted += 1;
      const dateKey = date.toISOString().slice(0, 10);
      const rows = (await sql`
        INSERT INTO seeds (date, lang, word, gloss)
        VALUES (${dateKey}::date, ${lang}, ${entry.word}, ${entry.gloss})
        ON CONFLICT DO NOTHING
        RETURNING date
      `) as unknown as unknown[];
      inserted += rows.length;
    }
  }
  return { attempted, inserted };
}
