// Digest translator (plan 21 WP-E, D-54): stored bell rows ->
// coalesced, text-free lines for the thread-digest letter.
// The bell stays instant in-app; this is its morning memory — at most
// one line per thread (its newest move), at most three lines, a knot
// rides here once and never as a standalone mail (G1), `invited` rows
// belong to WP-C's 48h prompt, and `moderation` rows never mail.
//
// Text-free by construction (the D-54 freeze): a line carries only a
// kind, a thread id (deep links may carry at most that), the newest
// stitch id, and a minute instant. The bell's six-word lead, the
// actor pen name, the thread label and the colour rank are dropped
// here even when present in storage — the output type has no field
// for them, and a test pins the drop with sentinels. The handless
// daily line head is the one quotable text in lifecycle mail and it
// lives in the line letter only, never here.
//
// Re-validation mirrors the bell's own suppression rules (plan 08,
// poll-service): a stitched row whose stitch is now hidden, missing,
// or by a recipient-blocked hand produces no line at all. The pure
// translator takes that verdict per stitch from the caller;
// loadDigestLines derives it with the poll service's own queries.
import { truncateToMinute } from "@/lib/time";
import { toBellRow, type StoredNotificationRow } from "./bell-payload";
import type { SqlExec } from "./your-move";

/** The digest cap (frozen in plan 21): never more than three lines. */
export const DIGEST_MAX_LINES = 3;

/** Newest unread bell rows the loader reads per writer (the cap above
 *  means older rows can never reach a line; they stay in the bell). */
export const DIGEST_FETCH_LIMIT = 200;

export type DigestLineKind = "moved" | "knotted";

/**
 * One coalesced digest line. Structurally a line for WP-B's
 * renderThreadDigest ({kind, threadId}); stitchId/at are extra
 * translator facts (landing target, ordering) that never render.
 */
export type DigestLine = {
  kind: DigestLineKind;
  threadId: string;
  /** The newest move's stitch (the knot stitch for a knotted line), or null. */
  stitchId: string | null;
  /** Minute-truncated ISO instant of the newest bell row for the thread. */
  at: string;
};

/** Per-stitch re-validation verdict, as the poll service derives it. */
export type StitchVisibility = {
  /** The stitch is hidden or deleted (or absent from the lookup). */
  hiddenOrMissing: boolean;
  /** The stitch is by a hand the recipient blocked in its thread. */
  blocked: boolean;
};

export type TranslateDigestOptions = {
  /** Hidden/missing/blocked verdict per stitch id (poll parity). */
  stitchVisibility?: ReadonlyMap<string, StitchVisibility>;
  /** Rows at or after this minute are held, never mailed early
   *  (the bell's bucket quantisation). Defaults to now, truncated. */
  bucketStart?: Date;
  /** Exclusive lower bound: rows at or before it are already mailed. */
  since?: Date | string | null;
  /** Line cap; clamped to [0, DIGEST_MAX_LINES]. Defaults to the cap. */
  limit?: number;
};

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function toTime(value: Date | string): number {
  return toDate(value).getTime();
}

function clampLimit(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw)) return DIGEST_MAX_LINES;
  const whole = Math.trunc(raw);
  if (whole < 0) return 0;
  return Math.min(whole, DIGEST_MAX_LINES);
}

type Candidate = DigestLine & { createdMs: number; rowId: string };

function beats(candidate: Candidate, incumbent: Candidate): boolean {
  if (candidate.createdMs !== incumbent.createdMs) {
    return candidate.createdMs > incumbent.createdMs;
  }
  // Same minute: a knot is the thread's last word and wins the line;
  // the bell's (created_at, id) descending order breaks the rest.
  if (candidate.kind !== incumbent.kind) {
    return candidate.kind === "knotted";
  }
  return candidate.rowId > incumbent.rowId;
}

/**
 * Pure translation: unread stitched/knotted bell rows -> newest move
 * per thread, newest first, at most three lines. Read rows are
 * already seen in the bell and never mail again; moderation and
 * invited rows are excluded always; unknown kinds fail closed.
 */
export function translateDigestRows(
  rows: readonly StoredNotificationRow[],
  options: TranslateDigestOptions = {},
): DigestLine[] {
  const limit = clampLimit(options.limit);
  if (limit === 0 || rows.length === 0) return [];
  const bucketMs = truncateToMinute(
    options.bucketStart ?? new Date(),
  ).getTime();
  const sinceMs =
    options.since === null || options.since === undefined
      ? null
      : toTime(options.since);
  const byThread = new Map<string, Candidate>();

  for (const row of rows) {
    if (row.kind !== "stitched" && row.kind !== "knotted") continue;
    if (row.read_at !== null) continue;
    const createdMs = toTime(row.created_at);
    if (Number.isNaN(createdMs)) continue;
    if (createdMs >= bucketMs) continue;
    if (sinceMs !== null && createdMs <= sinceMs) continue;

    let line: Omit<Candidate, "createdMs" | "rowId">;
    if (row.kind === "stitched") {
      const stitchId = row.stitch_id;
      // A stitched row without its stitch cannot be re-validated:
      // fail closed, produce no line (poll holds it the same way).
      if (stitchId === null || stitchId === "") continue;
      const visibility = options.stitchVisibility?.get(stitchId);
      if (visibility?.hiddenOrMissing === true || visibility?.blocked === true) {
        continue;
      }
      const bell = toBellRow(row, {
        stitchHiddenOrMissing: visibility?.hiddenOrMissing ?? false,
        stitchBlocked: visibility?.blocked ?? false,
      });
      // Defence in depth: if the bell's own mapping suppressed a
      // stored lead/actor, this row must not mail either.
      if (
        row.stitch_lead !== null &&
        bell.stitchLead === null &&
        row.stitch_lead !== ""
      ) {
        continue;
      }
      line = { kind: "moved", threadId: row.thread_id, stitchId, at: bell.createdAt };
    } else {
      const bell = toBellRow(row);
      line = {
        kind: "knotted",
        threadId: row.thread_id,
        stitchId: bell.stitchId,
        at: bell.createdAt,
      };
    }

    const candidate: Candidate = {
      ...line,
      createdMs: truncateToMinute(new Date(line.at)).getTime(),
      rowId: row.id,
    };
    const incumbent = byThread.get(candidate.threadId);
    if (incumbent === undefined || beats(candidate, incumbent)) {
      byThread.set(candidate.threadId, candidate);
    }
  }

  const lines = [...byThread.values()];
  lines.sort((a, b) => {
    if (a.createdMs !== b.createdMs) return b.createdMs - a.createdMs;
    if (a.threadId !== b.threadId) return a.threadId < b.threadId ? -1 : 1;
    return 0;
  });
  return lines.slice(0, limit).map((candidate) => ({
    kind: candidate.kind,
    threadId: candidate.threadId,
    stitchId: candidate.stitchId,
    at: candidate.at,
  }));
}

type StitchLookupRow = {
  id: string;
  thread_id: string;
  hand_id: string;
  hidden_at: Date | string | null;
};

/**
 * Load one writer's digest lines from stored bell rows, re-validating
 * every candidate through the poll service's own queries (own stitch
 * hidden/missing check + recipient thread blocks). Runs on the
 * caller's executor — WP-C calls it inside the per-writer job
 * transaction, WP-B's delivery may call it at drain time; neither
 * needs a session GUC for these public tables.
 */
export async function loadDigestLines(
  exec: SqlExec,
  input: { userId: string; now?: Date; fetchLimit?: number },
): Promise<DigestLine[]> {
  const bucketStart = truncateToMinute(input.now ?? new Date());
  const rawLimit = input.fetchLimit ?? DIGEST_FETCH_LIMIT;
  const fetchLimit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(Math.trunc(rawLimit), 1), 1000)
    : DIGEST_FETCH_LIMIT;

  const rows = (await exec`
    select id, kind, actor_pen_name, stitch_id, thread_id,
           stitch_lead, thread_label, color_seq, moderation_category,
           read_at, created_at
    from notifications
    where recipient_id = ${input.userId} and read_at is null
    order by created_at desc, id desc
    limit ${fetchLimit}`) as unknown as StoredNotificationRow[];
  if (rows.length === 0) return [];

  const stitchIds = [
    ...new Set(
      rows
        .filter((r) => r.kind === "stitched" && r.stitch_id !== null)
        .map((r) => r.stitch_id as string),
    ),
  ];
  const stitchById = new Map<string, StitchLookupRow>();
  if (stitchIds.length > 0) {
    const stitchRows = (await exec`
      select id, thread_id, hand_id, hidden_at from stitches
      where id = any(${stitchIds})`) as unknown as StitchLookupRow[];
    for (const stitch of stitchRows) stitchById.set(stitch.id, stitch);
  }

  const blockedKeys = new Set<string>();
  const stitchedThreadIds = [
    ...new Set(
      rows.filter((r) => r.kind === "stitched").map((r) => r.thread_id),
    ),
  ];
  if (stitchedThreadIds.length > 0) {
    const blockRows = (await exec`
      select thread_id, hand_id from thread_blocks
      where blocker_id = ${input.userId}
        and thread_id = any(${stitchedThreadIds})`) as unknown as {
      thread_id: string;
      hand_id: string;
    }[];
    for (const block of blockRows) {
      blockedKeys.add(`${block.thread_id}:${block.hand_id}`);
    }
  }

  const stitchVisibility = new Map<string, StitchVisibility>();
  for (const stitchId of stitchIds) {
    const stitch = stitchById.get(stitchId);
    stitchVisibility.set(stitchId, {
      hiddenOrMissing: stitch === undefined || stitch.hidden_at !== null,
      blocked:
        stitch !== undefined &&
        blockedKeys.has(`${stitch.thread_id}:${stitch.hand_id}`),
    });
  }

  return translateDigestRows(rows, { stitchVisibility, bucketStart });
}

