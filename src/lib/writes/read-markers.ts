// Read-marker + read-language cores (plan 05): bell read-all,
// per-thread advance-only read markers (D-46: the stitch must belong
// to the thread and advance by seq only), and the claimed writer's
// read-language list (domain list membership, deduped).
import { StitchedError } from "@/data/errors";
import {
  COMMON_LANGUAGES,
  primaryLanguageSubtag,
} from "@/domain/rules";
import { truncateToMinute } from "@/lib/time";
import { runWriteTx, type WriteDeps } from "./stitch";
import { asStitchedError } from "./errors-map";

const LANGUAGE_SET: ReadonlySet<string> = new Set(COMMON_LANGUAGES);

export async function markNotificationsReadCore(deps: WriteDeps): Promise<void> {
  const route = "mark-notifications-read";
  try {
    const truncatedIso = truncateToMinute(deps.now ?? new Date()).toISOString();
    await runWriteTx(deps, async (tx) => {
      await tx`
        update notifications
        set read_at = ${truncatedIso}::timestamptz
        where recipient_id = ${deps.writer.userId} and read_at is null`;
    });
  } catch (error) {
    throw asStitchedError(error, route);
  }
}

export async function markThreadReadCore(
  threadId: string,
  deps: WriteDeps,
): Promise<void> {
  const route = "mark-thread-read";
  try {
    const userId = deps.writer.userId;
    await runWriteTx(deps, async (tx) => {
      const threadRows = (await tx`
        select 1 as found from threads where id = ${threadId} limit 1`) as unknown as {
        found: number;
      }[];
      if (threadRows.length === 0) throw new StitchedError("not-found");
      const lastRows = (await tx`
        select id, seq from stitches
        where thread_id = ${threadId} order by seq desc limit 1`) as unknown as {
        id: string;
        seq: number;
      }[];
      const last = lastRows[0];
      if (last === undefined) return;
      await tx`
        insert into read_markers (user_id, thread_id, last_stitch_id, seq)
        values (${userId}, ${threadId}, ${last.id}, ${last.seq})
        on conflict (user_id, thread_id) do update
          set last_stitch_id = excluded.last_stitch_id, seq = excluded.seq
          where read_markers.seq < excluded.seq`;
    });
  } catch (error) {
    throw asStitchedError(error, route);
  }
}

export async function setReadLanguagesCore(
  langs: readonly string[],
  deps: WriteDeps,
): Promise<void> {
  const route = "set-read-languages";
  try {
    const normalized: string[] = [];
    for (const entry of langs ?? []) {
      const primary = typeof entry === "string" ? primaryLanguageSubtag(entry) : "";
      if (primary === "" || !LANGUAGE_SET.has(primary)) {
        throw new StitchedError("not-allowed");
      }
      if (!normalized.includes(primary)) normalized.push(primary);
    }
    await runWriteTx(deps, async (tx) => {
      await tx`
        update writer_profiles
        set read_languages = ${normalized}
        where user_id = ${deps.writer.userId}`;
    });
  } catch (error) {
    throw asStitchedError(error, route);
  }
}
