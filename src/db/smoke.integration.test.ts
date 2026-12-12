import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createDbClient, type StitchedDbClient } from "./client";

// Plan 01 harness proof (kept) plus plan 02a schema acceptance over the
// catalogs: every named CHECK, FK action, table and column guarantee from
// docs/backend/02a-schema-tables.md, asserted via pg_get_constraintdef and
// information_schema rather than eyeballing. Behavioural enforcement
// (violating inserts) is proven by the 02b invariants suite.
const describeDb = process.env.DATABASE_URL?.trim()
  ? describe
  : describe.skip;

function ownerUrl(): string {
  const url =
    process.env.DATABASE_MIGRATION_URL?.trim() ||
    process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_MIGRATION_URL is required");
  return url;
}

async function withClient<T>(
  url: string,
  run: (client: StitchedDbClient) => Promise<T>,
): Promise<T> {
  const client = createDbClient(url);
  try {
    return await run(client);
  } finally {
    await client.sql.end();
  }
}

const EXPECTED_TABLES = [
  "user",
  "session",
  "account",
  "verification",
  "passkey",
  "writer_profiles",
  "hand_marks",
  "threads",
  "stitches",
  "strand_knots",
  "keeps",
  "follows",
  "thread_blocks",
  "daily_spool",
  "seeds",
  "tags",
  "thread_tags",
  "notifications",
  "read_markers",
  "invites",
  "reports",
  "moderation_actions",
  "public_stats_snapshots",
  "tags_daily_counts",
  "job_runs",
  "audit_log",
  "rate_limit_windows",
  "email_log",
  "email_suppressions",
  // Lifecycle email (plan 21, WP-A): three tables — 37 total.
  "email_consents",
  "email_preferences",
  "email_send_queue",
  // Lifecycle webhook outcomes (plan 21, WP-H): one table — 38 total.
  "email_webhook_events",
  // AI moderation (plan 20, WP-A): five tables; strands (plan 19)
  // added strand_knots above.
  "moderation_verdicts",
  "moderation_attempts",
  "moderation_review_jobs",
  "moderation_text_cache",
  "moderation_review_texts",
] as const;

// Every <table>.<column> the plan lists for a minute-truncation CHECK (R8).
const MINUTE_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ["writer_profiles", "age_attested_at"],
  ["writer_profiles", "legal_hold_at"],
  ["writer_profiles", "tz_changed_at"],
  ["writer_profiles", "created_at"],
  ["writer_profiles", "updated_at"],
  ["threads", "last_stitch_at"],
  ["threads", "knotted_at"],
  ["threads", "hidden_at"],
  ["threads", "created_at"],
  ["stitches", "created_at"],
  ["stitches", "hidden_at"],
  ["stitches", "quarantined_at"],
  ["moderation_verdicts", "created_at"],
  ["moderation_attempts", "created_at"],
  ["moderation_review_jobs", "created_at"],
  ["moderation_review_jobs", "updated_at"],
  ["moderation_review_jobs", "run_after"],
  ["moderation_text_cache", "created_at"],
  ["moderation_review_texts", "created_at"],
  ["strand_knots", "knotted_at"],
  ["hand_marks", "deleted_at"],
  ["hand_marks", "created_at"],
  ["hand_marks", "updated_at"],
  ["keeps", "created_at"],
  ["invites", "created_at"],
  ["invites", "accepted_at"],
  ["notifications", "created_at"],
  ["notifications", "read_at"],
  ["reports", "created_at"],
  ["reports", "decided_at"],
  ["moderation_actions", "created_at"],
  ["email_log", "sent_at"],
  ["email_log", "created_at"],
  ["email_suppressions", "created_at"],
  ["email_webhook_events", "created_at"],
  ["passkey", "created_at"],
  ["passkey", "last_used_at"],
  ["user", "created_at"],
  ["user", "updated_at"],
  ["session", "created_at"],
  ["session", "updated_at"],
  ["account", "created_at"],
  ["account", "updated_at"],
  ["verification", "created_at"],
  ["verification", "updated_at"],
];

// table.column -> confdeltype (c cascade, r restrict, n set null).
const EXPECTED_FK_ACTIONS: ReadonlyArray<
  readonly [string, string, string]
> = [
  ["writer_profiles", "user_id", "r"],
  ["writer_profiles", "current_hand_mark_id", "n"],
  ["hand_marks", "user_id", "c"],
  ["passkey", "user_id", "c"],
  ["session", "user_id", "c"],
  ["account", "user_id", "c"],
  ["threads", "opener_hand_id", "absent"],
  ["stitches", "thread_id", "r"],
  ["stitches", "parent_stitch_id", "r"],
  ["stitches", "hand_mark_id", "n"],
  ["strand_knots", "thread_id", "r"],
  ["strand_knots", "end_stitch_id", "r"],
  ["keeps", "user_id", "c"],
  ["keeps", "thread_id", "r"],
  ["follows", "follower_id", "c"],
  ["follows", "following_id", "c"],
  ["thread_blocks", "blocker_id", "c"],
  ["thread_blocks", "thread_id", "r"],
  ["daily_spool", "user_id", "c"],
  ["thread_tags", "thread_id", "r"],
  ["thread_tags", "tag_id", "r"],
  ["notifications", "recipient_id", "c"],
  ["notifications", "stitch_id", "r"],
  ["notifications", "thread_id", "r"],
  ["read_markers", "user_id", "c"],
  ["read_markers", "thread_id", "r"],
  ["invites", "thread_id", "r"],
  ["invites", "inviter_id", "c"],
  ["invites", "invitee_id", "c"],
  ["reports", "reporter_id", "n"],
  ["reports", "stitch_id", "r"],
  ["reports", "hand_mark_id", "n"],
  ["moderation_actions", "actor_id", "n"],
  ["moderation_actions", "stitch_id", "n"],
  ["moderation_actions", "thread_id", "n"],
  ["moderation_actions", "hand_mark_id", "n"],
  ["moderation_verdicts", "stitch_id", "c"],
  ["moderation_attempts", "stitch_id", "c"],
  ["moderation_review_jobs", "stitch_id", "c"],
  ["moderation_review_jobs", "verdict_id", "n"],
  ["moderation_text_cache", "writer_id", "c"],
  ["moderation_review_texts", "attempt_id", "c"],
  ["moderation_review_texts", "writer_id", "c"],
  ["public_stats_snapshots", "user_id", "r"],
];

describeDb("db smoke (plan 01 harness proof, kept)", () => {
  it("app_runtime can round-trip select 1 via DATABASE_URL", async () => {
    const url = process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("DATABASE_URL is required");
    await withClient(url, async (client) => {
      const rows = await client.sql<{ n: number }[]>`select 1 as n`;
      expect(rows[0]?.n).toBe(1);
    });
  });

  it("owner can round-trip select 1 via DATABASE_MIGRATION_URL", async () => {
    await withClient(ownerUrl(), async (client) => {
      const rows = await client.sql<{ n: number }[]>`select 1 as n`;
      expect(rows[0]?.n).toBe(1);
    });
  });
});

describeDb("02a baseline schema (catalog acceptance)", () => {
  it("creates exactly the 37 public tables", async () => {
    await withClient(ownerUrl(), async (client) => {
      const rows = await client.sql<{ table_name: string }[]>`
        select table_name from information_schema.tables
        where table_schema = 'public' and table_type = 'BASE TABLE'
        order by table_name`;
      expect(rows.map((r) => r.table_name)).toEqual(
        [...EXPECTED_TABLES].sort(),
      );
    });
  });

  it("carries a minute-truncation CHECK on every listed column (R8)", async () => {
    await withClient(ownerUrl(), async (client) => {
      const rows = await client.sql<{ conname: string; def: string }[]>`
        select conname, pg_get_constraintdef(oid) as def
        from pg_constraint
        where contype = 'c' and connamespace = 'public'::regnamespace`;
      const byName = new Map(rows.map((r) => [r.conname, r.def]));
      for (const [table, column] of MINUTE_COLUMNS) {
        const name = `${table}_${column}_minute`;
        const def = byName.get(name);
        expect(def, `${name} missing`).toBeDefined();
        expect(def, `${name} must truncate to the minute`).toContain(
          "date_trunc('minute'",
        );
        expect(def).toContain(column);
      }
    });
  });

  it("carries the structural CHECKs (anonymity, attestation, per-unit, targets, kinds)", async () => {
    await withClient(ownerUrl(), async (client) => {
      const rows = await client.sql<{ conname: string; def: string }[]>`
        select conname, pg_get_constraintdef(oid) as def
        from pg_constraint
        where contype = 'c' and connamespace = 'public'::regnamespace`;
      const defs = rows.map((r) => `${r.conname} ${r.def}`).join("\n");
      // D-05 extended anonymity (named needs pen name; anonymous needs nulls).
      expect(defs).toContain("stitches_anonymity_shape");
      expect(defs).toContain("display_pen_name IS NOT NULL");
      expect(defs).toContain("hand_mark_id IS NULL");
      // R6 attestation CHECK.
      expect(defs).toContain("writer_profiles_age_attested");
      expect(defs).toContain("age_attested_at IS NOT NULL");
      expect(defs).toContain("status = 'deleted'");
      // Per-unit stitch bounds mirror plan 04 LIMITS.
      expect(defs).toContain("stitches_unit_bounds");
      expect(defs).toContain("count_unit = 'char'");
      expect(defs).toContain("word_count = 0");
      // pg_get_constraintdef normalises BETWEEN to >= and <= pairs.
      expect(defs).toContain("grapheme_count >= 1");
      expect(defs).toContain("grapheme_count <= 120");
      expect(defs).toContain("grapheme_count <= 400");
      // Notifications kind CHECK incl. moderation.
      expect(defs).toContain("notifications_kind_shape");
      expect(defs).toContain("'moderation'");
      // Reports exactly-one target.
      expect(defs).toContain("reports_exactly_one_target");
      // Moderation target shape per action.
      expect(defs).toContain("moderation_actions_target_shape");
      expect(defs).toContain("'hide_mark'");
      // Thread counters are whole-thread totals (plan 19: 3 strands
      // x per-strand caps); the caps themselves are per strand.
      expect(defs).toContain("threads_word_count_range");
      expect(defs).toContain("word_count <= 1500");
      expect(defs).toContain("threads_char_count_range");
      expect(defs).toContain("char_count <= 4500");
      // Strands (plan 19): self-parent belt beside the composite FK.
      expect(defs).toContain("stitches_parent_not_self");
      expect(defs).toContain("parent_stitch_id <>");
    });
  });

  it("states every FK delete action exactly once as planned (R7)", async () => {
    await withClient(ownerUrl(), async (client) => {
      const rows = await client.sql<{
        tbl: string;
        col: string;
        action: string;
      }[]>`
        select c.conrelid::regclass::text as tbl, a.attname as col,
               c.confdeltype as action
        from pg_constraint c
        join pg_attribute a
          on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
        where c.contype = 'f'
          and c.connamespace = 'public'::regnamespace`;
      const actual = new Map(
        rows.map((r) => [`${r.tbl}.${r.col}`, r.action]),
      );
      for (const [table, column, action] of EXPECTED_FK_ACTIONS) {
        const key = `${table}.${column}`;
        if (action === "absent") {
          expect(actual.has(key), `${key} must have no FK`).toBe(false);
        } else {
          expect(actual.get(key), `${key} FK action`).toBe(action);
        }
      }
    });
  });

  it("shows the column guarantees the plan names via \\d equivalents", async () => {
    await withClient(ownerUrl(), async (client) => {
      const cols = await client.sql<{
        table_name: string;
        column_name: string;
        is_nullable: string;
      }[]>`
        select table_name, column_name, is_nullable
        from information_schema.columns
        where table_schema = 'public'`;
      const has = (t: string, c: string) =>
        cols.find((r) => r.table_name === t && r.column_name === c);
      const nullable = (t: string, c: string) =>
        has(t, c)?.is_nullable === "YES";

      expect(has("notifications", "read_at")).toBeDefined();
      expect(has("writer_profiles", "legal_hold_at")).toBeDefined();
      expect(nullable("writer_profiles", "timezone")).toBe(true);
      expect(nullable("writer_profiles", "terms_version")).toBe(true);
      expect(has("writer_profiles", "region")).toBeUndefined();
      expect(has("reports", "reason_code")?.is_nullable).toBe("NO");
      expect(has("email_log", "user_id")).toBeUndefined();
      expect(has("tags_daily_counts", "thread_count")).toBeDefined();
      expect(has("session", "ip_address")).toBeUndefined();
      expect(has("session", "user_agent")).toBeUndefined();
      expect(nullable("user", "name")).toBe(true);

      const suppressionCols = cols
        .filter((r) => r.table_name === "email_suppressions")
        .map((r) => r.column_name)
        .sort();
      expect(suppressionCols).toEqual([
        "created_at",
        "email_hmac",
        "reason",
      ]);
    });
  });

  it("carries the feed, trigram and dedupe indexes", async () => {
    await withClient(ownerUrl(), async (client) => {
      const rows = await client.sql<{
        indexname: string;
        indexdef: string;
      }[]>`
        select indexname, indexdef from pg_indexes
        where schemaname = 'public'`;
      const byName = new Map(rows.map((r) => [r.indexname, r.indexdef]));
      for (const name of [
        "threads_open_feed_idx",
        "threads_knotted_feed_idx",
        "threads_title_trgm_idx",
        "stitches_text_trgm_idx",
        "stitches_profile_idx",
        "writer_profiles_pen_name_trgm_idx",
        "tags_name_trgm_idx",
        "keeps_thread_id_idx",
        "notifications_knotted_unique",
        "notifications_invited_unique",
        "notifications_stitched_unique",
        "notifications_unread_idx",
        "reports_open_stitch_unique",
        "reports_open_mark_unique",
        "email_log_hmac_created_idx",
      ]) {
        expect(byName.has(name), `${name} missing`).toBe(true);
      }
      expect(byName.get("threads_title_trgm_idx")).toContain("gin_trgm_ops");
      expect(byName.get("stitches_text_trgm_idx")).toContain("gin_trgm_ops");
      expect(byName.get("threads_open_feed_idx")).toContain("knotted_at IS NULL");
      expect(byName.get("notifications_stitched_unique")).toContain(
        "kind = 'stitched'",
      );
    });
  });

  it("keeps author/actor linkage out of the schema sources (D-02/D-06 guard)", async () => {
    const dir = path.resolve(import.meta.dirname, "schema");
    const files = (await readdir(dir)).filter((f) => f.endsWith(".ts"));
    const offenders: string[] = [];
    for (const file of files) {
      const text = await readFile(path.join(dir, file), "utf8");
      // audit-log.ts keeps studio actor_user_id (the audit actor, never a
      // stitch/notification author); everywhere else the pattern is banned.
      const pattern =
        file === "audit-log.ts"
          ? /author_user_id/
          : /author_user_id|actor_user_id/;
      if (pattern.test(text)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});
