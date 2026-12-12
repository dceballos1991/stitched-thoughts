import { chmod, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postgres, { type Sql } from "postgres";
import { emailHmacFor, resolveEmailHmacKey } from "../src/lib/email/suppression";
import { truncateToMinute } from "../src/lib/time";

// PITR restore drill (plan 16, S15/E43/R7). A Neon PITR restore to a
// point before a writer deleted their account resurrects that writer
// whole. This tool replays the deletion onto the restored branch:
//   export  (prod owner)  tombstone-derived id list, encrypted by the
//                         founder (age), deleted after the drill.
//   replay  (restored owner) step zero invalidates every session, then
//                         per tombstoned writer mirrors
//                         tombstone_self() + plan 05 deletion effects.
//   assert  (restored owner) per-table checks; the branch may be
//                         promoted or opened to traffic only after
//                         assert passes every table.
// Writers under a legal hold are excluded from export and replay
// until the hold is released (D-48). Stdout carries counts only.
export interface TombstoneExportRow {
  user_id: string;
  created_at: string;
}

export interface RestoreExportFile {
  exported_at?: string;
  writers: TombstoneExportRow[];
}

export function sanitisedDeletedEmail(userId: string): string {
  return `deleted-${userId.replace(/[^A-Za-z0-9_-]/g, "-")}@deleted.invalid`;
}

function isoOf(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

export async function exportTombstones(
  sql: Sql,
): Promise<TombstoneExportRow[]> {
  const rows = (await sql`
    SELECT user_id, created_at FROM writer_profiles
    WHERE status = 'deleted' AND legal_hold_at IS NULL
    ORDER BY created_at, user_id`) as unknown as {
    user_id: string;
    created_at: unknown;
  }[];
  return rows.map((row) => ({
    user_id: row.user_id,
    created_at: truncateToMinute(new Date(isoOf(row.created_at))).toISOString(),
  }));
}

export function parseExport(text: string): TombstoneExportRow[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new Error("restore-drill: export file is not valid JSON.");
  }
  const list = Array.isArray(parsed)
    ? parsed
    : (parsed as RestoreExportFile)?.writers;
  if (!Array.isArray(list)) {
    throw new Error(
      "restore-drill: export file must hold a writers array (see export mode).",
    );
  }
  const seen = new Set<string>();
  const rows: TombstoneExportRow[] = [];
  for (const entry of list as Record<string, unknown>[]) {
    const userId = entry.user_id;
    if (typeof userId !== "string" || userId.trim() === "") {
      throw new Error("restore-drill: export row without a user_id.");
    }
    if (seen.has(userId)) continue;
    seen.add(userId);
    rows.push({
      user_id: userId,
      created_at:
        typeof entry.created_at === "string" ? entry.created_at : "",
    });
  }
  return rows;
}

export interface ReplaySummary {
  writersReplayed: number;
  writersSkippedLegalHold: number;
  sessionsInvalidated: number;
  verificationsInvalidated: number;
  stitchesFlipped: number;
}

function deletedCount(result: unknown): number {
  const count = (result as { count?: number } | null)?.count;
  return typeof count === "number" ? count : 0;
}

/**
 * Replay every exported tombstone onto the restored branch in one
 * transaction. Step zero deletes all session + verification rows so
 * restored sessions can never resurrect an account. Per writer the
 * order mirrors tombstone_self() (02b) plus plan 05's deletion
 * transaction; see docs/DEPLOY.md for the enumerated list.
 */
export async function replayRestore(
  sql: Sql,
  rows: TombstoneExportRow[],
  opts: { hmacKey: string; now?: Date },
): Promise<ReplaySummary> {
  if (!opts.hmacKey?.trim()) {
    throw new Error("restore-drill: EMAIL_HMAC_KEY is required for replay.");
  }
  const nowIso = truncateToMinute(opts.now ?? new Date()).toISOString();
  const summary: ReplaySummary = {
    writersReplayed: 0,
    writersSkippedLegalHold: 0,
    sessionsInvalidated: 0,
    verificationsInvalidated: 0,
    stitchesFlipped: 0,
  };

  await sql.begin(async (tx) => {
    // Step zero: invalidate every session in the restored DB.
    summary.sessionsInvalidated = deletedCount(
      await tx`DELETE FROM "session"`,
    );
    summary.verificationsInvalidated = deletedCount(
      await tx`DELETE FROM verification`,
    );

    for (const [index, row] of rows.entries()) {
      const userId = row.user_id;
      const profiles = (await tx`
        SELECT status, pen_name, legal_hold_at FROM writer_profiles
        WHERE user_id = ${userId} LIMIT 1`) as unknown as {
        status: string;
        pen_name: string | null;
        legal_hold_at: unknown;
      }[];
      const profile = profiles[0];
      if (!profile) {
        throw new Error(
          `restore-drill: exported tombstone #${index + 1} is absent from the restored database; export and restore point disagree. Rolling back.`,
        );
      }
      if (profile.legal_hold_at != null) {
        summary.writersSkippedLegalHold += 1;
        continue;
      }
      const penName = profile.pen_name;

      const linkRows = (await tx`
        SELECT stitch_id FROM restricted.author_links WHERE writer_id = ${userId}
      `) as unknown as { stitch_id: string }[];
      const markRows = (await tx`
        SELECT id FROM hand_marks WHERE user_id = ${userId}
      `) as unknown as { id: string }[];

      await tx`DELETE FROM account WHERE user_id = ${userId}`;
      await tx`DELETE FROM passkey WHERE user_id = ${userId}`;
      await tx`
        UPDATE "user"
        SET email = ${sanitisedDeletedEmail(userId)}, name = NULL,
            updated_at = ${nowIso}
        WHERE id = ${userId}`;
      await tx`DELETE FROM restricted.author_links WHERE writer_id = ${userId}`;
      await tx`DELETE FROM restricted.hand_links WHERE writer_id = ${userId}`;

      for (const link of linkRows) {
        await tx`
          UPDATE stitches
          SET signature = 'anonymous', display_pen_name = NULL, hand_mark_id = NULL
          WHERE id = ${link.stitch_id}`;
        summary.stitchesFlipped += 1;
      }
      for (const mark of markRows) {
        await tx`
          UPDATE stitches SET hand_mark_id = NULL WHERE hand_mark_id = ${mark.id}`;
      }
      await tx`
        UPDATE hand_marks
        SET strokes = NULL, deleted_at = ${nowIso}
        WHERE user_id = ${userId}`;

      await tx`DELETE FROM daily_spool WHERE user_id = ${userId}`;
      await tx`DELETE FROM notifications WHERE recipient_id = ${userId}`;
      if (penName !== null) {
        await tx`
          UPDATE notifications SET actor_pen_name = NULL
          WHERE actor_pen_name = ${penName}`;
      }
      await tx`
        DELETE FROM invites WHERE inviter_id = ${userId} OR invitee_id = ${userId}`;

      const keepRows = (await tx`
        SELECT thread_id FROM keeps WHERE user_id = ${userId}
      `) as unknown as { thread_id: string }[];
      await tx`DELETE FROM keeps WHERE user_id = ${userId}`;
      await tx`
        DELETE FROM follows WHERE follower_id = ${userId} OR following_id = ${userId}`;
      await tx`DELETE FROM thread_blocks WHERE blocker_id = ${userId}`;
      await tx`DELETE FROM read_markers WHERE user_id = ${userId}`;
      await tx`
        UPDATE reports SET reporter_id = NULL WHERE reporter_id = ${userId}`;

      for (const keep of keepRows) {
        await tx`
          UPDATE threads
          SET keep_count = (SELECT count(*)::int FROM keeps WHERE thread_id = ${keep.thread_id})
          WHERE id = ${keep.thread_id}`;
      }

      // Tombstone the profile exactly as tombstone_self() does; the
      // skeleton and timestamps survive, personal columns null out.
      await tx`
        UPDATE writer_profiles
        SET status = 'deleted', pen_name = NULL, timezone = NULL,
            terms_version = NULL, age_attested_at = NULL, tz_changed_at = NULL,
            last_signature = NULL, current_hand_mark_id = NULL,
            read_languages = '{}'::text[], threads_stitched = 0, kept_count = 0,
            updated_at = ${nowIso}
        WHERE user_id = ${userId}`;

      await tx`
        INSERT INTO email_suppressions (email_hmac, reason, created_at)
        VALUES (${emailHmacFor(sanitisedDeletedEmail(userId), opts.hmacKey)}, 'bounce', ${nowIso})
        ON CONFLICT (email_hmac) DO NOTHING`;

      summary.writersReplayed += 1;
    }
  });

  return summary;
}

export interface RestoreCheck {
  name: string;
  failures: number;
}

export interface RestoreAssertResult {
  passed: boolean;
  checks: RestoreCheck[];
}

/** Per-table assertions that the replay rebuilt the deletion state. */
export async function assertRestore(
  sql: Sql,
  rows: TombstoneExportRow[],
  opts: { hmacKey: string },
): Promise<RestoreAssertResult> {
  if (!opts.hmacKey?.trim()) {
    throw new Error("restore-drill: EMAIL_HMAC_KEY is required for assert.");
  }
  const ids = rows.map((row) => row.user_id);
  const checks: RestoreCheck[] = [];
  const countOf = async (
    query: Promise<unknown>,
  ): Promise<number> => {
    const found = (await query) as unknown as { n: number }[];
    return found[0]?.n ?? 0;
  };

  checks.push({
    name: "session_invalidated",
    failures: await countOf(sql`SELECT count(*)::int AS n FROM "session"`),
  });
  checks.push({
    name: "verification_invalidated",
    failures: await countOf(
      sql`SELECT count(*)::int AS n FROM verification`,
    ),
  });

  const scoped: { name: string; query: Promise<unknown> }[] = [
    {
      name: "account_deleted",
      query: sql`SELECT count(*)::int AS n FROM account WHERE user_id = ANY(${ids})`,
    },
    {
      name: "passkey_deleted",
      query: sql`SELECT count(*)::int AS n FROM passkey WHERE user_id = ANY(${ids})`,
    },
    {
      name: "author_links_deleted",
      query: sql`SELECT count(*)::int AS n FROM restricted.author_links WHERE writer_id = ANY(${ids})`,
    },
    {
      name: "hand_links_deleted",
      query: sql`SELECT count(*)::int AS n FROM restricted.hand_links WHERE writer_id = ANY(${ids})`,
    },
    {
      name: "mark_strokes_erased",
      query: sql`SELECT count(*)::int AS n FROM hand_marks WHERE user_id = ANY(${ids}) AND strokes IS NOT NULL`,
    },
    {
      name: "mark_pins_nulled",
      query: sql`SELECT count(*)::int AS n FROM stitches WHERE hand_mark_id IN (SELECT id FROM hand_marks WHERE user_id = ANY(${ids}))`,
    },
    {
      name: "daily_spool_deleted",
      query: sql`SELECT count(*)::int AS n FROM daily_spool WHERE user_id = ANY(${ids})`,
    },
    {
      name: "notifications_deleted",
      query: sql`SELECT count(*)::int AS n FROM notifications WHERE recipient_id = ANY(${ids})`,
    },
    {
      name: "invites_deleted",
      query: sql`SELECT count(*)::int AS n FROM invites WHERE inviter_id = ANY(${ids}) OR invitee_id = ANY(${ids})`,
    },
    {
      name: "keeps_deleted",
      query: sql`SELECT count(*)::int AS n FROM keeps WHERE user_id = ANY(${ids})`,
    },
    {
      name: "follows_deleted",
      query: sql`SELECT count(*)::int AS n FROM follows WHERE follower_id = ANY(${ids}) OR following_id = ANY(${ids})`,
    },
    {
      name: "blocks_deleted",
      query: sql`SELECT count(*)::int AS n FROM thread_blocks WHERE blocker_id = ANY(${ids})`,
    },
    {
      name: "read_markers_deleted",
      query: sql`SELECT count(*)::int AS n FROM read_markers WHERE user_id = ANY(${ids})`,
    },
    {
      name: "reporters_nulled",
      query: sql`SELECT count(*)::int AS n FROM reports WHERE reporter_id = ANY(${ids})`,
    },
    {
      name: "user_email_scrubbed",
      query: sql`SELECT count(*)::int AS n FROM "user" WHERE id = ANY(${ids}) AND (email <> 'deleted-' || regexp_replace(id, '[^A-Za-z0-9_-]', '-', 'g') || '@deleted.invalid' OR name IS NOT NULL)`,
    },
  ];
  for (const entry of scoped) {
    checks.push({ name: entry.name, failures: await countOf(entry.query) });
  }

  const foundProfiles = await countOf(
    sql`SELECT count(*)::int AS n FROM writer_profiles WHERE user_id = ANY(${ids})`,
  );
  const badShape = await countOf(
    sql`SELECT count(*)::int AS n FROM writer_profiles
        WHERE user_id = ANY(${ids}) AND NOT (
          status = 'deleted' AND pen_name IS NULL AND timezone IS NULL
          AND terms_version IS NULL AND age_attested_at IS NULL
          AND tz_changed_at IS NULL AND last_signature IS NULL
          AND current_hand_mark_id IS NULL AND read_languages = '{}'::text[]
          AND threads_stitched = 0 AND kept_count = 0
          AND pen_name_skeleton IS NOT NULL)`,
  );
  checks.push({
    name: "profile_tombstone_shape",
    failures: Math.max(0, ids.length - foundProfiles) + badShape,
  });

  checks.push({
    name: "keep_count_recounted",
    failures: await countOf(
      sql`SELECT count(*)::int AS n FROM threads t
          WHERE t.keep_count <> (SELECT count(*)::int FROM keeps k WHERE k.thread_id = t.id)`,
    ),
  });

  const expectedHmacs = [
    ...new Set(
      ids.map((id) => emailHmacFor(sanitisedDeletedEmail(id), opts.hmacKey)),
    ),
  ];
  const presentSuppressions = await countOf(
    sql`SELECT count(*)::int AS n FROM email_suppressions WHERE email_hmac = ANY(${expectedHmacs})`,
  );
  checks.push({
    name: "email_suppressions_recreated",
    failures: Math.max(0, expectedHmacs.length - presentSuppressions),
  });

  return { passed: checks.every((check) => check.failures === 0), checks };
}

function ownerUrl(): string {
  const url =
    process.env.DATABASE_MIGRATION_URL?.trim() ||
    process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      "restore-drill: DATABASE_MIGRATION_URL (or DATABASE_URL) is required.",
    );
  }
  return url;
}

function exportPathArg(): string {
  const fromArg = process.argv[3]?.trim();
  const fromEnv = process.env.RESTORE_EXPORT_PATH?.trim();
  const path = fromArg || fromEnv;
  if (!path) {
    throw new Error(
      "restore-drill: pass the export file path as the first argument or set RESTORE_EXPORT_PATH.",
    );
  }
  return path;
}

function assertReplayTarget(databaseUrl: string): void {
  if (process.env.RESTORE_DRILL?.trim() !== "1") {
    throw new Error(
      "restore-drill: set RESTORE_DRILL=1 to confirm replay runs only on a restored drill branch (docs/DEPLOY.md).",
    );
  }
  let host = "";
  try {
    host = new URL(databaseUrl).hostname.toLowerCase();
  } catch {
    throw new Error("restore-drill: database URL is not a valid URL.");
  }
  if (process.env.RESTORE_TARGET_CONFIRM_HOST?.trim().toLowerCase() !== host) {
    throw new Error(
      "restore-drill: set RESTORE_TARGET_CONFIRM_HOST to the exact restored-branch hostname.",
    );
  }
}

async function main(): Promise<void> {
  const mode = process.argv[2]?.trim();
  if (mode !== "export" && mode !== "replay" && mode !== "assert") {
    throw new Error(
      "restore-drill: usage: restore-drill <export|replay|assert> [export-file]",
    );
  }
  const url = ownerUrl();
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    if (mode === "export") {
      const path = exportPathArg();
      const writers = await exportTombstones(sql);
      const payload: RestoreExportFile = {
        exported_at: truncateToMinute(new Date()).toISOString(),
        writers,
      };
      await writeFile(path, `${JSON.stringify(payload, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
      await chmod(path, 0o600).catch(() => undefined);
      console.log(`restore-drill export: ${writers.length} tombstone(s) written`);
      console.log(
        "Next: encrypt before moving the file (age -r <founder-public-key> -o <file>.age <file>), then delete the plaintext after the drill verifies. See docs/DEPLOY.md.",
      );
      return;
    }

    const rows = parseExport(await readFile(exportPathArg(), "utf8"));
    const hmacKey = resolveEmailHmacKey();
    if (mode === "replay") {
      assertReplayTarget(url);
      const summary = await replayRestore(sql, rows, { hmacKey });
      console.log(
        `restore-drill replay: writers ${summary.writersReplayed}, legal-hold skipped ${summary.writersSkippedLegalHold}, sessions invalidated ${summary.sessionsInvalidated}, verifications invalidated ${summary.verificationsInvalidated}, stitches flipped ${summary.stitchesFlipped}`,
      );
      return;
    }

    const result = await assertRestore(sql, rows, { hmacKey });
    for (const check of result.checks) {
      console.log(
        `restore-drill assert: ${check.name} ${check.failures === 0 ? "PASS" : `FAIL (${check.failures})`}`,
      );
    }
    if (!result.passed) {
      console.error(
        "restore-drill assert: FAILED — do not promote or open this branch to traffic.",
      );
      process.exit(1);
    }
    console.log("restore-drill assert: ok (all tables rebuilt)");
  } finally {
    await sql.end().catch(() => undefined);
  }
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return fileURLToPath(import.meta.url) === resolve(entry);
}

if (isDirectRun()) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
