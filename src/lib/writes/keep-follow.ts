// toggleKeep / toggleFollow cores (plan 05, D-25/D-30). Keep counts
// move ±1 on threads.keep_count only (internal; never shipped) and
// writer kept_count is never written here — the nightly snapshot
// computes it (plan 09). Follow targets answer with one generic
// not-allowed for every invisible name: no existence oracle.
import { StitchedError } from "@/data/errors";
import { truncateToMinute } from "@/lib/time";
import { runWriteTx, type WriteDeps } from "./stitch";
import { asStitchedError } from "./errors-map";

export async function toggleKeepCore(threadId: string, deps: WriteDeps): Promise<void> {
  const route = "toggle-keep";
  try {
    const userId = deps.writer.userId;
    const truncatedIso = truncateToMinute(deps.now ?? new Date()).toISOString();
    await runWriteTx(deps, async (tx) => {
      const rows = (await tx`
        select 1 as found from threads
        where id = ${threadId} and hidden_at is null limit 1`) as unknown as {
        found: number;
      }[];
      if (rows.length === 0) throw new StitchedError("not-found");
      const inserted = (await tx`
        insert into keeps (user_id, thread_id, created_at)
        values (${userId}, ${threadId}, ${truncatedIso}::timestamptz)
        on conflict do nothing
        returning thread_id`) as unknown as { thread_id: string }[];
      if (inserted.length > 0) {
        await tx`
          update threads set keep_count = keep_count + 1 where id = ${threadId}`;
      } else {
        const deleted = (await tx`
          delete from keeps
          where user_id = ${userId} and thread_id = ${threadId}
          returning thread_id`) as unknown as { thread_id: string }[];
        if (deleted.length > 0) {
          await tx`
            update threads set keep_count = keep_count - 1 where id = ${threadId}`;
        }
      }
    });
  } catch (error) {
    throw asStitchedError(error, route);
  }
}

export async function toggleFollowCore(penName: string, deps: WriteDeps): Promise<void> {
  const route = "toggle-follow";
  try {
    const userId = deps.writer.userId;
    const name = typeof penName === "string" ? penName.trim() : "";
    await runWriteTx(deps, async (tx) => {
      // Self-follow refuses with the same generic code as every
      // other invisible target (D-25).
      const ownRows = (await tx`
        select pen_name from writer_profiles
        where user_id = ${userId} limit 1`) as unknown as { pen_name: string | null }[];
      if (name === "" || name === ownRows[0]?.pen_name) {
        throw new StitchedError("not-allowed");
      }
      const targetRows = (await tx`
        select user_id, status from writer_profiles
        where pen_name = ${name} limit 1`) as unknown as {
        user_id: string;
        status: string;
      }[];
      const target = targetRows[0];
      if (target === undefined || target.status !== "active") {
        throw new StitchedError("not-allowed");
      }
      // Plan 06's profile visibility: at least one named, non-hidden
      // stitch in a thread that is not hidden and whose opening is
      // not hidden.
      const visibleRows = (await tx`
        select exists(
          select 1 from stitches s
          join threads t on t.id = s.thread_id
          where s.display_pen_name = ${name} and s.signature = 'named'
            and s.hidden_at is null and t.hidden_at is null
            and not exists (
              select 1 from stitches o
              where o.thread_id = s.thread_id and o.seq = 1 and o.hidden_at is not null
            )
        ) as present`) as unknown as { present: boolean }[];
      if (visibleRows[0]?.present !== true) {
        throw new StitchedError("not-allowed");
      }
      const inserted = (await tx`
        insert into follows (follower_id, following_id)
        values (${userId}, ${target.user_id})
        on conflict do nothing
        returning following_id`) as unknown as { following_id: string }[];
      if (inserted.length === 0) {
        await tx`
          delete from follows
          where follower_id = ${userId} and following_id = ${target.user_id}`;
      }
    });
  } catch (error) {
    throw asStitchedError(error, route);
  }
}
