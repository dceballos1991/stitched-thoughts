import { sql } from "drizzle-orm";
import {
  check,
  date,
  integer,
  pgTable,
  primaryKey,
  text,
} from "drizzle-orm/pg-core";
import { users } from "./auth";

// Per-unit daily spool (D-15). Limits live in plan 04 domain config and
// are applied by plan 05's conditional upsert; the DB only bounds >= 0.
// Spool reads go through 02b my_spool(), never a direct aggregate (S24).

export const dailySpool = pgTable(
  "daily_spool",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    localDate: date("local_date").notNull(),
    unit: text("unit").notNull(),
    unitsUsed: integer("units_used").notNull().default(0),
  },
  (table) => [
    primaryKey({
      columns: [table.userId, table.localDate, table.unit],
    }),
    check(
      "daily_spool_unit_shape",
      sql`${table.unit} IN ('word', 'char')`,
    ),
    check(
      "daily_spool_units_nonnegative",
      sql`${table.unitsUsed} >= 0`,
    ),
  ],
);
