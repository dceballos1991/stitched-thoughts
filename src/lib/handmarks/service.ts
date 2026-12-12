import { randomUUID } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import { StitchedError } from "@/data/errors";
import { getDbClientFromEnv } from "@/db/client";
import { truncateToMinute } from "@/lib/time";
import type { HandMarkInput } from "./validate";

// Hand-mark storage internals (plan 11, D-42/D-35): version rows in
// Postgres jsonb, one current pointer per writer, pins nulled
// retroactively by clearMarkPins. Server-only; no action directive here —
// actions.ts owns the action surface and the transactions; these
// cores take an explicit executor so plan 10's steward hide and
// plan 09's cleanup can run them inside their own transactions.
//
// Timestamp parameters travel as ISO strings with ::timestamptz
// casts: postgres.js rejects Date parameters under prepare:false
// (plan 03/06 build-notes), and every stored stamp is
// minute-truncated via src/lib/time (R8).

export type SqlExec = Sql | TransactionSql;

/** Per-writer set cap: the 11th set in a UTC day is `rate-limited`. */
export const HANDMARK_SETS_PER_DAY = 10;

/** Version rows unpinned and not current are pruned after this age. */
export const HANDMARK_VERSION_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

function minuteIso(input: Date): string {
  return truncateToMinute(input).toISOString();
}

function utcDayStartIso(now: Date): string {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  ).toISOString();
}

/**
 * Pin-nulling core (caller owns the transaction): NULLs
 * `hand_mark_id` on every stitch pinning any of `markIds` and returns
 * the distinct affected thread ids, sorted, for caller-side cache
 * invalidation (D-35). Anonymous stitches never pin (D-05 CHECK), so
 * they are unreachable here.
 */
export async function nullMarkPins(
  exec: SqlExec,
  markIds: readonly string[],
): Promise<string[]> {
  const ids = [...new Set(markIds)];
  if (ids.length === 0) {
    return [];
  }
  const rows = (await exec`
    select distinct thread_id from stitches
    where hand_mark_id = any(${ids})`) as unknown as { thread_id: string }[];
  await exec`
    update stitches set hand_mark_id = null
    where hand_mark_id = any(${ids})`;
  return rows.map((row) => row.thread_id).sort();
}

/**
 * The steward seam (R3/D-31/D-42): nulls every pin of one mark version
 * and returns the distinct affected thread ids. Plan 10 calls this
 * unconditionally on hide (there is no mark_hides table in v1) and
 * then invalidates the returned threads; passing its transaction
 * executor keeps the hide atomic, while the bare one-argument form
 * runs its own transaction. There is deliberately no ownership or
 * role check here — authorization is the caller's action, exactly as
 * the writer clear authorizes through requireWriter.
 */
export async function clearMarkPins(
  markId: string,
  exec?: SqlExec,
): Promise<string[]> {
  if (exec !== undefined) {
    return nullMarkPins(exec, [markId]);
  }
  const sql = getDbClientFromEnv().sql;
  return sql.begin(async (tx) => nullMarkPins(tx, [markId])) as unknown as Promise<string[]>;
}

/**
 * Deletes version rows older than HANDMARK_VERSION_RETENTION_DAYS
 * (by minute-truncated created_at) that are no writer's
 * current_hand_mark_id and are pinned by no stitch; returns the
 * deleted count. Called inside the setHandMark transaction and by
 * plan 09's cleanup job.
 */
export async function pruneHandMarkVersions(
  exec?: SqlExec,
  opts?: { now?: Date },
): Promise<number> {
  const client: SqlExec = exec ?? getDbClientFromEnv().sql;
  const now = opts?.now ?? new Date();
  const cutoff = minuteIso(new Date(now.getTime() - HANDMARK_VERSION_RETENTION_DAYS * DAY_MS));
  const rows = (await client`
    delete from hand_marks hm
    where hm.created_at < ${cutoff}::timestamptz
      and not exists (
        select 1 from writer_profiles wp
        where wp.current_hand_mark_id = hm.id
      )
      and not exists (
        select 1 from stitches s
        where s.hand_mark_id = hm.id
      )
    returning hm.id`) as unknown as { id: string }[];
  return rows.length;
}

export type InsertHandMarkResult = { id: string; version: number };

/**
 * One versioned set inside the caller's transaction (the writer row
 * is locked first, so concurrent sets serialize on the version and
 * the daily cap): counts today's sets in UTC, inserts the new row
 * with a server-generated random UUID (never derived from the pen
 * name), repoints current_hand_mark_id, and prunes old versions.
 * The mark must already have passed validateHandMarkInput; stitches
 * pin at publish (plan 05) and redo never rewrites pins.
 */
export async function insertHandMarkVersion(
  tx: SqlExec,
  args: { userId: string; mark: HandMarkInput; now?: Date },
): Promise<InsertHandMarkResult> {
  const now = args.now ?? new Date();
  const locked = (await tx`
    select user_id from writer_profiles
    where user_id = ${args.userId} for update`) as unknown as { user_id: string }[];
  if (locked.length === 0) {
    throw new StitchedError("not-allowed");
  }
  const counted = (await tx`
    select count(*)::int as sets_today from hand_marks
    where user_id = ${args.userId}
      and created_at >= ${utcDayStartIso(now)}::timestamptz`) as unknown as {
    sets_today: number;
  }[];
  if ((counted[0]?.sets_today ?? 0) >= HANDMARK_SETS_PER_DAY) {
    throw new StitchedError("rate-limited");
  }
  const versions = (await tx`
    select coalesce(max(version), 0) + 1 as next_version from hand_marks
    where user_id = ${args.userId}`) as unknown as { next_version: number }[];
  const version = Number(versions[0]?.next_version ?? 1);
  const id = randomUUID();
  const stamp = minuteIso(now);
  await tx`
    insert into hand_marks
      (id, user_id, version, width, height, strokes, created_at, updated_at)
    values (
      ${id}, ${args.userId}, ${version}, ${args.mark.width}, ${args.mark.height},
      ${JSON.stringify(args.mark.strokes)}::jsonb,
      ${stamp}::timestamptz, ${stamp}::timestamptz
    )`;
  await tx`
    update writer_profiles set current_hand_mark_id = ${id}
    where user_id = ${args.userId}`;
  await pruneHandMarkVersions(tx, { now });
  return { id, version };
}

export type ClearHandMarkResult = {
  /** Distinct thread ids whose pins were nulled (exact, sorted). */
  affectedThreadIds: string[];
  /** Every mark version id this writer had (D-51 invalidation input). */
  markIds: string[];
  penName: string | null;
  /** The tombstoned current mark row id, when one existed. */
  clearedMarkId: string | null;
};

/**
 * The writer clear inside the caller's transaction (the one
 * retroactive act, HAND-MARK.md): nulls every pin of every version
 * this writer ever pinned (past stitches keep nothing), tombstones
 * the current version with deleted_at + strokes NULL (the payload
 * does not survive a clear), clears current_hand_mark_id, and
 * hard-deletes this writer's remaining version rows that no stitch
 * pins. Returns the affected thread ids for invalidation (D-35).
 */
export async function clearHandMarkForWriter(
  tx: SqlExec,
  args: { userId: string; now?: Date },
): Promise<ClearHandMarkResult> {
  const now = args.now ?? new Date();
  const rows = (await tx`
    select pen_name, current_hand_mark_id from writer_profiles
    where user_id = ${args.userId} for update`) as unknown as {
    pen_name: string | null;
    current_hand_mark_id: string | null;
  }[];
  const profile = rows[0];
  if (profile === undefined) {
    throw new StitchedError("not-allowed");
  }
  const markRows = (await tx`
    select id from hand_marks where user_id = ${args.userId}`) as unknown as {
    id: string;
  }[];
  const affectedThreadIds = await nullMarkPins(
    tx,
    markRows.map((row) => row.id),
  );
  const stamp = minuteIso(now);
  const currentMarkId = profile.current_hand_mark_id;
  if (currentMarkId !== null) {
    await tx`
      update hand_marks
      set deleted_at = ${stamp}::timestamptz, strokes = null,
          updated_at = ${stamp}::timestamptz
      where id = ${currentMarkId} and user_id = ${args.userId}`;
  }
  await tx`
    update writer_profiles set current_hand_mark_id = null
    where user_id = ${args.userId}`;
  if (currentMarkId !== null) {
    await tx`
      delete from hand_marks
      where user_id = ${args.userId} and id <> ${currentMarkId}
        and not exists (
          select 1 from stitches s where s.hand_mark_id = hand_marks.id
        )`;
  } else {
    await tx`
      delete from hand_marks
      where user_id = ${args.userId}
        and not exists (
          select 1 from stitches s where s.hand_mark_id = hand_marks.id
        )`;
  }
  return {
    affectedThreadIds,
    markIds: markRows.map((row) => row.id),
    penName: profile.pen_name,
    clearedMarkId: currentMarkId,
  };
}
