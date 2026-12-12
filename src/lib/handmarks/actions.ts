"use server";

import {
  invalidateHandMarks,
  invalidateThreads,
  invalidateWriter,
} from "@/lib/reads/invalidate";
import { authSql } from "@/lib/auth/core";
import { requireWriter, setWriterGuc } from "@/lib/auth/require-writer";
import {
  clearHandMarkForWriter,
  insertHandMarkVersion,
} from "./service";
import { validateHandMarkInput, type HandMarkInput } from "./validate";

// Hand-mark Server Actions (plan 11, D-42): set (or clear with null)
// and clear, over the service cores. Every validation failure throws
// `invalid-hand-mark` (R13); the per-day cap throws `rate-limited`
// from inside the set transaction. Cache invalidation (plan 06,
// D-35) runs post-commit, before responding, so the writer's next
// read never serves pre-clear bodies. The optional trailing headers
// parameter is the test harness seam (plan 03 pattern); clients call
// with one argument.

async function resolveHeaders(headers?: Headers): Promise<Headers> {
  if (headers) return headers;
  const { headers: nextHeaders } = await import("next/headers");
  return nextHeaders();
}

async function writerPenName(userId: string): Promise<string | null> {
  const rows = await authSql<{ pen_name: string | null }[]>`
    select pen_name from writer_profiles where user_id = ${userId} limit 1
  `;
  return rows[0]?.pen_name ?? null;
}

/**
 * Set my hand mark (null clears it — the one retroactive act).
 * A valid set inserts a new version row with a random UUID id,
 * repoints current_hand_mark_id, and prunes old versions in the same
 * transaction; future named stitches pin it at publish (plan 05).
 */
export async function setHandMark(
  mark: HandMarkInput | null,
  headers?: Headers,
): Promise<void> {
  const resolved = await resolveHeaders(headers);
  const writer = await requireWriter(resolved, authSql);
  if (mark === null) {
    await clearHandMark(headers);
    return;
  }
  validateHandMarkInput(mark);
  await authSql.begin(async (tx) => {
    await setWriterGuc(tx, writer.sessionTokenHash);
    await insertHandMarkVersion(tx, { userId: writer.userId, mark });
  });
  const penName = await writerPenName(writer.userId);
  if (penName !== null) {
    invalidateWriter(penName);
  }
}

/**
 * Clear my hand mark in one transaction: every pin of every version
 * I pinned is nulled, the current version is tombstoned with its
 * strokes removed, current_hand_mark_id is cleared, and my unpinned
 * version rows are hard-deleted. Affected thread bodies and my
 * writer-scoped entries are invalidated post-commit (D-35).
 */
export async function clearHandMark(headers?: Headers): Promise<void> {
  const resolved = await resolveHeaders(headers);
  const writer = await requireWriter(resolved, authSql);
  const result = await authSql.begin(async (tx) => {
    await setWriterGuc(tx, writer.sessionTokenHash);
    return clearHandMarkForWriter(tx, { userId: writer.userId });
  });
  invalidateThreads(result.affectedThreadIds);
  invalidateHandMarks(result.markIds);
  if (result.penName !== null) {
    invalidateWriter(result.penName);
  }
}
