// My per-day writing record (wave 2, W11): words written, stitches
// published and threads opened per writer-local day, for /me only.
// Owner-only by construction — the subject is always the viewer,
// no pen name is accepted, and the payload carries no identity, so
// no other writer's days can cross this seam. Named work is read by
// display pen name (public column); anonymous work only through the
// my_anonymous_stitches() definer under recent auth (session
// created <10 minutes, the same SQL-derived rule as getMeData) —
// without it the days count named work only and
// `includesAnonymous` says so, never a fabricated zero-day.
import { countWords } from "@/domain/rules";
import type { PrivateDayStats, PrivateStats } from "@/data/client";
import {
  resolveNow,
  toDate,
  withViewerTx,
  type ReadDeps,
  type Viewer,
} from "./serialize";

const EMPTY: PrivateStats = { days: [], includesAnonymous: false, keptByReaders: 0 };

type OwnStitchRow = {
  thread_id: string;
  text: string;
  parent_stitch_id: string | null;
  local_date: string;
};

function aggregate(rows: OwnStitchRow[]): Map<string, PrivateDayStats> {
  const byDate = new Map<string, PrivateDayStats>();
  for (const row of rows) {
    const day = byDate.get(row.local_date) ?? {
      date: row.local_date,
      words: 0,
      stitches: 0,
      threadsOpened: 0,
    };
    day.words += countWords(row.text);
    day.stitches += 1;
    if (row.parent_stitch_id === null) {
      day.threadsOpened += 1;
    }
    byDate.set(row.local_date, day);
  }
  return byDate;
}

/**
 * The caller's own per-day record. Signed out (or signed in without
 * a claimed pen name) the record is empty. Anonymous stitches count
 * only under recent auth, mirroring getMeData's live counts; the
 * thread ids behind them never leave this transaction.
 */
export async function getPrivateStats(
  viewer: Viewer,
  deps?: ReadDeps,
): Promise<PrivateStats> {
  if (viewer.kind !== "signed-in") {
    return EMPTY;
  }
  const now = resolveNow(deps);
  return withViewerTx(deps, viewer, async (tx) => {
    const profileRows = (await tx`
      select pen_name, status from writer_profiles
      where user_id = ${viewer.userId} limit 1`) as unknown as {
      pen_name: string | null;
      status: string;
    }[];
    const profile = profileRows[0];
    if (
      profile === undefined ||
      profile.status === "deleted" ||
      profile.pen_name === null
    ) {
      return EMPTY;
    }
    const penName = profile.pen_name;

    const namedRows = (await tx`
      select s.thread_id, s.text, s.parent_stitch_id,
        (((s.created_at) at time zone (select restricted.my_timezone()))::date)::text as local_date
      from stitches s
      where s.display_pen_name = ${penName} and s.signature = 'named'
      order by s.created_at asc, s.id asc`) as unknown as OwnStitchRow[];
    const byDate = aggregate(namedRows);
    const myThreadIds = new Set(namedRows.map((row) => row.thread_id));

    // Distinct other readers who kept any thread I have stitched
    // in (wave 6): a count over existing keep rows, pen names never
    // leave this transaction. Anonymous threads join the set only
    // under recent auth, mirroring the day record below.
    const countReaders = async (): Promise<number> => {
      if (myThreadIds.size === 0) {
        return 0;
      }
      const readerRows = (await tx`
        select count(distinct user_id)::int as n from keeps
        where thread_id = any(${[...myThreadIds]})
          and user_id <> ${viewer.userId}`) as unknown as { n: number }[];
      return readerRows[0]?.n ?? 0;
    };

    const sessionRows = (await tx`
      select created_at, expires_at from "session"
      where token = ${viewer.sessionTokenHash} limit 1`) as unknown as {
      created_at: Date | string;
      expires_at: Date | string;
    }[];
    const session = sessionRows[0];
    const recentAuth =
      session !== undefined &&
      toDate(session.expires_at).getTime() > now.getTime() &&
      toDate(session.created_at).getTime() > now.getTime() - 10 * 60_000;
    if (!recentAuth) {
      return {
        days: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
        includesAnonymous: false,
        keptByReaders: await countReaders(),
      };
    }

    const anonRows = (await tx`
      select restricted.my_anonymous_stitches() as stitch_id`) as unknown as {
      stitch_id: string;
    }[];
    if (anonRows.length > 0) {
      const anonStitches = (await tx`
        select s.thread_id, s.text, s.parent_stitch_id,
          (((s.created_at) at time zone (select restricted.my_timezone()))::date)::text as local_date
        from stitches s
        where s.id = any(${anonRows.map((row) => row.stitch_id)})
        order by s.created_at asc, s.id asc`) as unknown as OwnStitchRow[];
      for (const row of anonStitches) {
        myThreadIds.add(row.thread_id);
      }
      for (const [date, day] of aggregate(anonStitches)) {
        const existing = byDate.get(date);
        if (existing === undefined) {
          byDate.set(date, day);
        } else {
          existing.words += day.words;
          existing.stitches += day.stitches;
          existing.threadsOpened += day.threadsOpened;
        }
      }
    }
    return {
      days: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
      includesAnonymous: true,
      keptByReaders: await countReaders(),
    };
  });
}
