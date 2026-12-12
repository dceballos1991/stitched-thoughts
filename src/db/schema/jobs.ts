import { jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

// Nightly job runs (D-40). stats holds counts only, never a user cursor
// (S29); job/status vocabularies belong to plan 09.

export const jobRuns = pgTable("job_runs", {
  id: uuid("id").defaultRandom().primaryKey(),
  job: text("job").notNull(),
  status: text("status").notNull(),
  stats: jsonb("stats"),
  startedAt: timestamp("started_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});
