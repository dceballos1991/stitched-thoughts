// Poll service (plan 08, D-38): one query set returns the bell page,
// your-move heads, and the visible unread count. Minute-bucket
// quantisation applies to every kind, your-move, and the count
// (created_at < date_trunc('minute', now)) — held rows contribute to
// none of them. The cursor is the last delivered row's (created_at,
// id) tuple; held rows are never skipped past. The whole poll runs in
// one transaction whose first statement sets the writer GUC, so the
// my_active_threads/my_hand definers derive the caller in SQL (D-04).
import { StitchedError } from "@/data/errors";
import { setWriterGuc } from "@/lib/auth/require-writer";
import { truncateToMinute } from "@/lib/time";
import type { YourMoveHead } from "@/domain/types";
import type { Sql } from "postgres";
import {
  threadLabel as deriveThreadLabel,
  toBellRow,
  type BellRow,
  type StoredNotificationRow,
} from "./bell-payload";
import { loadYourMoveHeads } from "./your-move";

export type { BellRow } from "./bell-payload";

export type PollResponse = {
  /** Last delivered row's cursor (null when the page is empty). */
  cursor: string | null;
  /** Same cursor when a further visible row exists beyond the page, else null. */
  nextCursor: string | null;
  notifications: BellRow[];
  yourMove: YourMoveHead[];
  unreadCount: number;
};

/** Parsed-integer limit: NaN -> 50, clamped to [1, 100] (S19). */
export function parsePollLimit(
  raw: string | null | undefined | number,
): number {
  if (raw === undefined || raw === null) return 50;
  const parsed =
    typeof raw === "number"
      ? raw
      : Number.parseInt(String(raw).trim(), 10);
  if (Number.isNaN(parsed)) return 50;
  const whole = Math.trunc(parsed);
  if (whole < 1) return 1;
  if (whole > 100) return 100;
  return whole;
}

export type PollCursor = { c: string; i: string };

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/** Opaque cursor: base64url of {c: created_at ISO (minute), i: id}. */
export function encodePollCursor(createdAt: Date | string, id: string): string {
  const c = truncateToMinute(toDate(createdAt)).toISOString();
  return Buffer.from(JSON.stringify({ c, i: id }), "utf8").toString(
    "base64url",
  );
}

/** Decode a cursor; any tamper or malformed shape reads as first page. */
export function decodePollCursor(
  raw: string | null | undefined,
): PollCursor | null {
  if (raw === null || raw === undefined || raw === "") return null;
  try {
    const text = Buffer.from(raw, "base64url").toString("utf8");
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== "object" || parsed === null) return null;
    const { c, i } = parsed as { c?: unknown; i?: unknown };
    if (typeof c !== "string" || typeof i !== "string" || i === "") {
      return null;
    }
    const at = new Date(c);
    if (Number.isNaN(at.getTime())) return null;
    return { c: truncateToMinute(at).toISOString(), i };
  } catch {
    return null;
  }
}

export type PollDeps = {
  sql: Sql;
  /** Clock injection (bucket quantisation tests); defaults to now. */
  now?: Date;
};

export type PollRequest = {
  userId: string;
  sessionTokenHash: string;
  cursor?: string | null;
  limit?: string | null | number;
};

type StitchLookupRow = {
  id: string;
  thread_id: string;
  hand_id: string;
  hidden_at: Date | string | null;
};

/**
 * One poll: bell keyset page (newest first, tuple-descending below the
 * cursor), visible-only unread count, and your-move heads — all in a
 * single GUC-first transaction.
 */
export async function getPoll(
  deps: PollDeps,
  req: PollRequest,
): Promise<PollResponse> {
  const bucketStart = truncateToMinute(deps.now ?? new Date());
  const bucketIso = bucketStart.toISOString();
  const limit = parsePollLimit(req.limit);
  const cursor = decodePollCursor(req.cursor ?? null);

  return deps.sql.begin(async (tx) => {
    await setWriterGuc(tx, req.sessionTokenHash);

    const pageRows = (
      cursor === null
        ? await tx`
            select id, kind, actor_pen_name, stitch_id, thread_id,
                   stitch_lead, thread_label, color_seq, moderation_category, read_at, created_at
            from notifications
            where recipient_id = ${req.userId}
              and created_at < ${bucketIso}::timestamptz
            order by created_at desc, id desc
            limit ${limit + 1}`
        : await tx`
            select id, kind, actor_pen_name, stitch_id, thread_id,
                   stitch_lead, thread_label, color_seq, moderation_category, read_at, created_at
            from notifications
            where recipient_id = ${req.userId}
              and created_at < ${bucketIso}::timestamptz
              and (created_at, id) < (${cursor.c}::timestamptz, ${cursor.i}::uuid)
            order by created_at desc, id desc
            limit ${limit + 1}`
    ) as unknown as StoredNotificationRow[];

    const hasMore = pageRows.length > limit;
    const rows = hasMore ? pageRows.slice(0, limit) : pageRows;

    const countRows = (await tx`
      select count(*)::int as n from notifications
      where recipient_id = ${req.userId}
        and read_at is null
        and created_at < ${bucketIso}::timestamptz`) as unknown as {
      n: number;
    }[];
    const unreadCount = Number(countRows[0]?.n ?? 0);

    // Re-validation (F16): quote only the notice's own stitch, and only
    // when it is neither hidden/deleted nor by a viewer-blocked hand.
    const stitchIds = [
      ...new Set(
        rows
          .filter((r) => r.kind === "stitched" && r.stitch_id !== null)
          .map((r) => r.stitch_id as string),
      ),
    ];
    const stitchById = new Map<string, StitchLookupRow>();
    if (stitchIds.length > 0) {
      const stitchRows = (await tx`
        select id, thread_id, hand_id, hidden_at from stitches
        where id = any(${stitchIds})`) as unknown as StitchLookupRow[];
      for (const row of stitchRows) stitchById.set(row.id, row);
    }

    const blockedKeys = new Set<string>();
    const stitchedThreadIds = [
      ...new Set(
        rows.filter((r) => r.kind === "stitched").map((r) => r.thread_id),
      ),
    ];
    if (stitchedThreadIds.length > 0) {
      const blockRows = (await tx`
        select thread_id, hand_id from thread_blocks
        where blocker_id = ${req.userId}
          and thread_id = any(${stitchedThreadIds})`) as unknown as {
        thread_id: string;
        hand_id: string;
      }[];
      for (const row of blockRows) {
        blockedKeys.add(`${row.thread_id}:${row.hand_id}`);
      }
    }

    // Label fallback only for rows the producer left unstamped.
    const labelByThread = new Map<string, string>();
    const missingLabelThreadIds = [
      ...new Set(
        rows.filter((r) => r.thread_label === null).map((r) => r.thread_id),
      ),
    ];
    if (missingLabelThreadIds.length > 0) {
      const threadRows = (await tx`
        select id, title from threads
        where id = any(${missingLabelThreadIds})`) as unknown as {
        id: string;
        title: string | null;
      }[];
      const openingRows = (await tx`
        select distinct on (thread_id) thread_id, text from stitches
        where thread_id = any(${missingLabelThreadIds})
          and hidden_at is null
        order by thread_id, seq`) as unknown as {
        thread_id: string;
        text: string;
      }[];
      const titleByThread = new Map(threadRows.map((r) => [r.id, r.title]));
      const openingByThread = new Map(
        openingRows.map((r) => [r.thread_id, r.text]),
      );
      for (const threadId of missingLabelThreadIds) {
        labelByThread.set(
          threadId,
          deriveThreadLabel(
            titleByThread.get(threadId) ?? null,
            openingByThread.get(threadId) ?? null,
          ),
        );
      }
    }

    const notifications = rows.map((row) => {
      const stitch =
        row.stitch_id !== null ? stitchById.get(row.stitch_id) : undefined;
      return toBellRow(row, {
        stitchHiddenOrMissing:
          row.kind === "stitched" &&
          (stitch === undefined || stitch.hidden_at !== null),
        stitchBlocked:
          row.kind === "stitched" &&
          stitch !== undefined &&
          blockedKeys.has(`${stitch.thread_id}:${stitch.hand_id}`),
        threadLabelFallback:
          row.thread_label === null
            ? (labelByThread.get(row.thread_id) ?? "")
            : null,
      });
    });

    const yourMove = await loadYourMoveHeads(tx, {
      userId: req.userId,
      bucketStart,
    });

    const last = rows[rows.length - 1];
    const lastCursor =
      last !== undefined ? encodePollCursor(last.created_at, last.id) : null;

    return {
      cursor: lastCursor,
      nextCursor: hasMore ? lastCursor : null,
      notifications,
      yourMove,
      unreadCount,
    };
  }) as unknown as Promise<PollResponse>;
}

export type PollOnceDeps = {
  fetchFn?: typeof fetch;
  /** Same-origin base ("" in the browser; tests may inject a host). */
  baseUrl?: string;
};

/**
 * Typed client helper (plan 14a wires the poll loop/backoff): same-
 * origin fetch of /api/poll. Any non-2xx or network failure throws
 * StitchedError("offline") so the caller backs off, never retries hot.
 */
export async function pollOnce(
  cursor: string | null,
  limit = 50,
  deps?: PollOnceDeps,
): Promise<PollResponse> {
  const params = new URLSearchParams();
  if (cursor !== null) params.set("cursor", cursor);
  params.set("limit", String(parsePollLimit(limit)));
  const base = (deps?.baseUrl ?? "").replace(/\/$/, "");
  const fetchFn = deps?.fetchFn ?? fetch;
  let response: Response;
  try {
    response = await fetchFn(`${base}/api/poll?${params.toString()}`, {
      credentials: "same-origin",
      headers: { accept: "application/json" },
    });
  } catch {
    throw new StitchedError("offline");
  }
  if (!response.ok) {
    throw new StitchedError("offline");
  }
  const data = (await response.json()) as Partial<PollResponse>;
  if (
    data === null ||
    typeof data !== "object" ||
    !Array.isArray(data.notifications) ||
    !Array.isArray(data.yourMove)
  ) {
    throw new StitchedError("offline");
  }
  return {
    cursor: data.cursor ?? null,
    nextCursor: data.nextCursor ?? null,
    notifications: data.notifications,
    yourMove: data.yourMove,
    unreadCount: data.unreadCount ?? 0,
  };
}
