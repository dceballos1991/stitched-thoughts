import { sql } from "drizzle-orm";
import {
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";

// One writer identity row keyed by the auth user id (D-26). Pen skeleton is
// unique and retained forever on the tombstone (R7); live rows always carry
// a pen name and a 16+ attestation, only the tombstone nulls them (R6).
// timezone has no general SELECT grant (02b, S24). kept_count is internal
// only, written by the nightly snapshot, never serialised live (R9).

const minuteNow = sql`date_trunc('minute', now())`;

export const writerProfiles = pgTable(
  "writer_profiles",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "restrict" }),
    penName: text("pen_name"),
    penNameSkeleton: text("pen_name_skeleton").notNull().unique(),
    readLanguages: text("read_languages")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    lastSignature: text("last_signature"),
    currentHandMarkId: uuid("current_hand_mark_id").references(
      () => handMarks.id,
      { onDelete: "set null" },
    ),
    // The owner's note for readers (wave 8): plain text, trimmed,
    // at most 280 characters with 3 line breaks (domain rules enforce
    // graphemes; these checks bound the stored code points).
    profileNote: text("profile_note"),
    timezone: text("timezone"),
    status: text("status").notNull().default("active"),
    role: text("role").notNull().default("writer"),
    termsVersion: text("terms_version"),
    ageAttestedAt: timestamp("age_attested_at", { withTimezone: true }),
    legalHoldAt: timestamp("legal_hold_at", { withTimezone: true }),
    threadsStitched: integer("threads_stitched").notNull().default(0),
    keptCount: integer("kept_count").notNull().default(0),
    tzChangedAt: timestamp("tz_changed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    index("writer_profiles_pen_name_trgm_idx")
      .using("gin", table.penName.op("gin_trgm_ops")),
    check(
      "writer_profiles_pen_name_present",
      sql`${table.penName} IS NOT NULL OR ${table.status} = 'deleted'`,
    ),
    check(
      "writer_profiles_age_attested",
      sql`${table.ageAttestedAt} IS NOT NULL OR ${table.status} = 'deleted'`,
    ),
    check(
      "writer_profiles_status_shape",
      sql`${table.status} IN ('active', 'banned', 'deleted')`,
    ),
    check(
      "writer_profiles_role_shape",
      sql`${table.role} IN ('writer', 'steward', 'owner')`,
    ),
    check(
      "writer_profiles_last_signature_shape",
      sql`${table.lastSignature} IS NULL OR ${table.lastSignature} IN ('named', 'anonymous')`,
    ),
    check(
      "writer_profiles_profile_note_length",
      sql`${table.profileNote} IS NULL OR char_length(${table.profileNote}) <= 280`,
    ),
    check(
      "writer_profiles_profile_note_line_breaks",
      sql`${table.profileNote} IS NULL OR length(${table.profileNote}) - length(replace(${table.profileNote}, chr(10), '')) <= 3`,
    ),
    check(
      "writer_profiles_threads_stitched_nonnegative",
      sql`${table.threadsStitched} >= 0`,
    ),
    check(
      "writer_profiles_kept_count_nonnegative",
      sql`${table.keptCount} >= 0`,
    ),
    check(
      "writer_profiles_age_attested_at_minute",
      sql`${table.ageAttestedAt} = date_trunc('minute', ${table.ageAttestedAt})`,
    ),
    check(
      "writer_profiles_legal_hold_at_minute",
      sql`${table.legalHoldAt} = date_trunc('minute', ${table.legalHoldAt})`,
    ),
    check(
      "writer_profiles_tz_changed_at_minute",
      sql`${table.tzChangedAt} = date_trunc('minute', ${table.tzChangedAt})`,
    ),
    check(
      "writer_profiles_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
    check(
      "writer_profiles_updated_at_minute",
      sql`${table.updatedAt} = date_trunc('minute', ${table.updatedAt})`,
    ),
  ],
);

// Row-per-version hand marks (D-42). Width/height are fractional-capable
// (the ported validator accepts any finite number in range). No mark_hides
// table in v1 (R3): steward hide calls plan 11 clearMarkPins instead.
export const handMarks = pgTable(
  "hand_marks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    width: doublePrecision("width").notNull(),
    height: doublePrecision("height").notNull(),
    strokes: jsonb("strokes"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    uniqueIndex("hand_marks_user_version_unique").on(
      table.userId,
      table.version,
    ),
    check("hand_marks_version_positive", sql`${table.version} >= 1`),
    check("hand_marks_width_positive", sql`${table.width} > 0`),
    check("hand_marks_height_positive", sql`${table.height} > 0`),
    check(
      "hand_marks_strokes_shape",
      sql`${table.strokes} IS NULL OR (jsonb_typeof(${table.strokes}) = 'array' AND pg_column_size(${table.strokes}) <= 12288)`,
    ),
    check(
      "hand_marks_deleted_at_minute",
      sql`${table.deletedAt} = date_trunc('minute', ${table.deletedAt})`,
    ),
    check(
      "hand_marks_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
    check(
      "hand_marks_updated_at_minute",
      sql`${table.updatedAt} = date_trunc('minute', ${table.updatedAt})`,
    ),
  ],
);
