import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { stitches } from "./stitches";

// AI moderation tables (plan 20; WP-A). Verdicts, attempts and jobs are
// keyed by stitch id only — no writer id, pen name, hand id or text
// column (D-02). The two stated exceptions carry a writer id
// moderator-only with cascade purge: moderation_text_cache (writer-
// scoped second-read keeps) and moderation_review_texts (the writer's
// own consented second-read text, the only table storing stitch text).
// All timestamps minute-truncated (02a pattern).

const minuteNow = sql`date_trunc('minute', now())`;

const REASON_LIST =
  "('sincere','genuine-writing','experimental-form','other-language','keyboard-mash','spam','derail','hate-as-point','near-duplicate','prompt-injection','troll-disguised-as-effort','graphic-sexual','legal-floor','borderline','refusal')";

export const moderationVerdicts = pgTable(
  "moderation_verdicts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stitchId: uuid("stitch_id")
      .notNull()
      .references(() => stitches.id, { onDelete: "cascade" }),
    tier: integer("tier").notNull(),
    verdict: text("verdict").notNull(),
    reason: text("reason").notNull(),
    confidence: numeric("confidence", { precision: 4, scale: 3 }),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    mode: text("mode").notNull(),
    usage: jsonb("usage"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    index("moderation_verdicts_stitch_tier_created_idx").on(
      table.stitchId,
      table.tier,
      table.createdAt,
    ),
    check("moderation_verdicts_tier_shape", sql`${table.tier} IN (1, 2)`),
    check(
      "moderation_verdicts_verdict_shape",
      sql`${table.verdict} IN ('pass','hold','reject','keep','hide','refusal','unavailable')`,
    ),
    check(
      "moderation_verdicts_reason_shape",
      sql`${table.reason} IN ${sql.raw(REASON_LIST)}`,
    ),
    check(
      "moderation_verdicts_confidence_range",
      sql`${table.confidence} IS NULL OR (${table.confidence} >= 0 AND ${table.confidence} <= 1)`,
    ),
    check(
      "moderation_verdicts_mode_shape",
      sql`${table.mode} IN ('observe','enforce')`,
    ),
    check(
      "moderation_verdicts_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
  ],
);

export const moderationAttempts = pgTable(
  "moderation_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stitchId: uuid("stitch_id").references(() => stitches.id, {
      onDelete: "cascade",
    }),
    disposition: text("disposition").notNull(),
    verdict: text("verdict"),
    reason: text("reason"),
    confidence: numeric("confidence", { precision: 4, scale: 3 }),
    screens: jsonb("screens").notNull(),
    form: text("form").notNull(),
    unit: text("unit").notNull(),
    units: integer("units").notNull(),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    mode: text("mode").notNull(),
    overCap: boolean("over_cap").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    index("moderation_attempts_created_idx").on(table.createdAt),
    index("moderation_attempts_stitch_idx").on(table.stitchId),
    check(
      "moderation_attempts_disposition_shape",
      sql`${table.disposition} IN ('pass','hold','reject','quarantine','unavailable','over-cap','cached-pass','cached-reject')`,
    ),
    check(
      "moderation_attempts_verdict_shape",
      sql`${table.verdict} IS NULL OR ${table.verdict} IN ('pass','hold','reject','refusal','unavailable')`,
    ),
    check(
      "moderation_attempts_reason_shape",
      sql`${table.reason} IS NULL OR ${table.reason} IN ${sql.raw(REASON_LIST)}`,
    ),
    check(
      "moderation_attempts_confidence_range",
      sql`${table.confidence} IS NULL OR (${table.confidence} >= 0 AND ${table.confidence} <= 1)`,
    ),
    check(
      "moderation_attempts_mode_shape",
      sql`${table.mode} IN ('observe','enforce')`,
    ),
    check(
      "moderation_attempts_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
  ],
);

export const moderationReviewJobs = pgTable(
  "moderation_review_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stitchId: uuid("stitch_id").references(() => stitches.id, {
      onDelete: "cascade",
    }),
    source: text("source").notNull(),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    lastErrorName: text("last_error_name"),
    runAfter: timestamp("run_after", { withTimezone: true }),
    verdictId: uuid("verdict_id").references(() => moderationVerdicts.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    uniqueIndex("moderation_review_jobs_live_unique")
      .on(table.stitchId)
      .where(sql`${table.status} IN ('pending','processing')`),
    index("moderation_review_jobs_drain_idx").on(
      table.status,
      table.runAfter,
      table.createdAt,
    ),
    check(
      "moderation_review_jobs_source_shape",
      sql`${table.source} IN ('hold','fail-open','sample','report','second-read')`,
    ),
    check(
      "moderation_review_jobs_stitch_shape",
      sql`(${table.source} = 'second-read' AND ${table.stitchId} IS NULL) OR (${table.source} <> 'second-read' AND ${table.stitchId} IS NOT NULL)`,
    ),
    check(
      "moderation_review_jobs_status_shape",
      sql`${table.status} IN ('pending','processing','done','failed','dead')`,
    ),
    check(
      "moderation_review_jobs_run_after_minute",
      sql`${table.runAfter} IS NULL OR ${table.runAfter} = date_trunc('minute', ${table.runAfter})`,
    ),
    check(
      "moderation_review_jobs_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
    check(
      "moderation_review_jobs_updated_at_minute",
      sql`${table.updatedAt} = date_trunc('minute', ${table.updatedAt})`,
    ),
  ],
);

export const moderationTextCache = pgTable(
  "moderation_text_cache",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    textHash: text("text_hash").notNull(),
    form: text("form").notNull(),
    scope: text("scope").notNull(),
    writerId: text("writer_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    outcome: text("outcome").notNull(),
    reason: text("reason").notNull(),
    promptVersion: text("prompt_version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    uniqueIndex("moderation_text_cache_global_unique")
      .on(table.textHash, table.form)
      .where(sql`${table.scope} = 'global'`),
    uniqueIndex("moderation_text_cache_writer_unique")
      .on(table.textHash, table.form, table.writerId)
      .where(sql`${table.scope} = 'writer'`),
    check(
      "moderation_text_cache_scope_shape",
      sql`${table.scope} IN ('global','writer')`,
    ),
    check(
      "moderation_text_cache_writer_shape",
      sql`(${table.scope} = 'writer' AND ${table.writerId} IS NOT NULL) OR (${table.scope} = 'global' AND ${table.writerId} IS NULL)`,
    ),
    check(
      "moderation_text_cache_outcome_shape",
      sql`${table.outcome} IN ('pass','reject')`,
    ),
    check(
      "moderation_text_cache_reason_shape",
      sql`${table.reason} IN ${sql.raw(REASON_LIST)}`,
    ),
    check(
      "moderation_text_cache_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
  ],
);

export const moderationReviewTexts = pgTable(
  "moderation_review_texts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => moderationAttempts.id, { onDelete: "cascade" }),
    writerId: text("writer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    form: text("form").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(minuteNow),
  },
  (table) => [
    index("moderation_review_texts_created_idx").on(table.createdAt),
    check(
      "moderation_review_texts_created_at_minute",
      sql`${table.createdAt} = date_trunc('minute', ${table.createdAt})`,
    ),
  ],
);

