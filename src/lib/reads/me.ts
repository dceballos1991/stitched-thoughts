// /me data (plan 06, D-26/S24): the caller's own spool through the
// my_spool() definer only, own profile row without timezone ever
// selected, own follows/keeps/blocks/read markers, sent invites, and
// live myStats. Anonymous stitches come from my_anonymous_stitches()
// only when SQL-derived recent-auth (session created <10 minutes)
// passes — the count is null otherwise, never a fabricated 0 (E44).
// getMeData returns null for signed-out and unclaimed viewers.
import type { Me, MyStats, Signature } from "@/domain/types";
import {
  dateKeyOf,
  fetchHandMarksById,
  resolveExec,
  resolveNow,
  toDate,
  withViewerTx,
  type ReadDeps,
  type SignedInViewer,
  type SqlExec,
  type Viewer,
} from "./serialize";

export type SentInvite = { threadId: string; penName: string };

export type MeData = { me: Me; sentInvites: SentInvite[]; myStats: MyStats };

async function fetchSentInvitesWith(
  exec: SqlExec,
  userId: string,
): Promise<SentInvite[]> {
  const rows = (await exec`
    select i.thread_id, wp.pen_name
    from invites i
    join writer_profiles wp on wp.user_id = i.invitee_id
    where i.inviter_id = ${userId}
    order by i.created_at asc, i.id asc`) as unknown as {
    thread_id: string;
    pen_name: string | null;
  }[];
  return rows
    .filter((row) => row.pen_name !== null)
    .map((row) => ({ threadId: row.thread_id, penName: row.pen_name as string }));
}

/**
 * Thread ids holding one of my anonymous stitches, newest anonymous
 * stitch first (plan 14b /me surface). The stitch ids come only
 * from the my_anonymous_stitches() definer, which returns empty
 * without a recent-auth session — callers gate the section on
 * getMyStats' anonymousStitches being non-null first, so this never
 * fabricates a list the count disclaims.
 */
export async function getMyAnonymousThreadIds(
  viewer: Viewer,
  deps?: ReadDeps,
): Promise<string[]> {
  if (viewer.kind !== "signed-in") {
    return [];
  }
  return withViewerTx(deps, viewer, async (tx) => {
    const anonRows = (await tx`
      select restricted.my_anonymous_stitches() as stitch_id`) as unknown as {
      stitch_id: string;
    }[];
    if (anonRows.length === 0) {
      return [];
    }
    const rows = (await tx`
      select s.thread_id, max(s.created_at) as latest
      from stitches s
      where s.id = any(${anonRows.map((row) => row.stitch_id)})
      group by s.thread_id
      order by latest desc, s.thread_id asc`) as unknown as {
      thread_id: string;
    }[];
    return rows.map((row) => row.thread_id);
  });
}

/** The caller's own sent invites (invitee pen name via the public profile join). */
export async function getSentInvites(
  viewer: Viewer,
  deps?: ReadDeps,
): Promise<SentInvite[]> {
  if (viewer.kind !== "signed-in") {
    return [];
  }
  return fetchSentInvitesWith(resolveExec(deps), viewer.userId);
}

type SpoolRow = { local_date: Date | string; unit: string; units_used: number };

/**
 * Assemble Me + sentInvites + live myStats for a claimed writer.
 * Everything definer-bound runs in one transaction with the GUC set
 * first; the writer-local today is derived in SQL from my_timezone()
 * so the timezone value never reaches application memory (S24).
 */
export async function getMeData(
  viewer: Viewer,
  deps?: ReadDeps,
): Promise<MeData | null> {
  if (viewer.kind !== "signed-in") {
    return null;
  }
  const signedIn: SignedInViewer = viewer;
  const now = resolveNow(deps);
  return withViewerTx(deps, signedIn, async (tx) => {
    const profileRows = (await tx`
      select user_id, pen_name, last_signature, read_languages,
             current_hand_mark_id, profile_note, status
      from writer_profiles where user_id = ${signedIn.userId} limit 1`) as unknown as {
      user_id: string;
      pen_name: string | null;
      last_signature: string | null;
      read_languages: string[] | null;
      current_hand_mark_id: string | null;
      profile_note: string | null;
      status: string;
    }[];
    const profile = profileRows[0];
    if (
      profile === undefined ||
      profile.status === "deleted" ||
      profile.pen_name === null
    ) {
      return null;
    }
    const penName = profile.pen_name;

    const todayRows = (await tx`
      select ((((${now.toISOString()}::timestamptz) at time zone (select restricted.my_timezone()))::date)::text) as today`) as unknown as {
      today: string;
    }[];
    const today = dateKeyOf(todayRows[0]?.today ?? now.toISOString());

    const spoolRows = (await tx`
      select local_date, unit, units_used from restricted.my_spool()`) as unknown as SpoolRow[];
    const spoolByUnit: Record<"word" | "char", number> = { word: 0, char: 0 };
    const keptDateSet = new Set<string>();
    for (const row of spoolRows) {
      const key = dateKeyOf(row.local_date);
      keptDateSet.add(key);
      if (key === today && (row.unit === "word" || row.unit === "char")) {
        spoolByUnit[row.unit] = row.units_used;
      }
    }
    const keptDates = [...keptDateSet].sort();

    const marks =
      profile.current_hand_mark_id !== null
        ? await fetchHandMarksById(tx, [profile.current_hand_mark_id])
        : new Map();
    const handMark =
      profile.current_hand_mark_id !== null
        ? (marks.get(profile.current_hand_mark_id) ?? null)
        : null;

    const [followingRows, keepsRows, blockedRows, markerRows] = await Promise.all([
      tx`
        select wp.pen_name from follows f
        join writer_profiles wp on wp.user_id = f.following_id
        where f.follower_id = ${signedIn.userId}
          and wp.pen_name is not null and wp.status <> 'deleted'
        order by wp.pen_name asc`,
      tx`
        select thread_id from keeps where user_id = ${signedIn.userId}
        order by created_at asc, thread_id asc`,
      tx`
        select thread_id, hand_id from thread_blocks
        where blocker_id = ${signedIn.userId}
        order by thread_id asc, hand_id asc`,
      tx`
        select thread_id, last_stitch_id from read_markers
        where user_id = ${signedIn.userId}`,
    ]);
    const following = (followingRows as unknown as { pen_name: string }[]).map(
      (row) => row.pen_name,
    );
    const keeps = (keepsRows as unknown as { thread_id: string }[]).map(
      (row) => row.thread_id,
    );
    const blockedHands = (blockedRows as unknown as {
      thread_id: string;
      hand_id: string;
    }[]).map((row) => ({ threadId: row.thread_id, hand: row.hand_id }));
    const lastReadStitchIds: Record<string, string> = {};
    for (const row of markerRows as unknown as {
      thread_id: string;
      last_stitch_id: string;
    }[]) {
      lastReadStitchIds[row.thread_id] = row.last_stitch_id;
    }

    const sentInvites = await fetchSentInvitesWith(tx, signedIn.userId);

    // Live myStats: named work by pen name (public column), anonymous
    // work only through the definer under recent-auth.
    const namedRows = (await tx`
      select thread_id from stitches
      where display_pen_name = ${penName} and signature = 'named'`) as unknown as {
      thread_id: string;
    }[];
    const myThreadIds = new Set(namedRows.map((row) => row.thread_id));
    let anonymousStitches: number | null = null;
    const sessionRows = (await tx`
      select created_at, expires_at from "session"
      where token = ${signedIn.sessionTokenHash} limit 1`) as unknown as {
      created_at: Date | string;
      expires_at: Date | string;
    }[];
    const session = sessionRows[0];
    const recentAuth =
      session !== undefined &&
      toDate(session.expires_at).getTime() > now.getTime() &&
      toDate(session.created_at).getTime() > now.getTime() - 10 * 60_000;
    if (recentAuth) {
      const anonRows = (await tx`
        select restricted.my_anonymous_stitches() as stitch_id`) as unknown as {
        stitch_id: string;
      }[];
      anonymousStitches = anonRows.length;
      if (anonRows.length > 0) {
        const anonThreads = (await tx`
          select thread_id from stitches
          where id = any(${anonRows.map((row) => row.stitch_id)})`) as unknown as {
          thread_id: string;
        }[];
        for (const row of anonThreads) {
          myThreadIds.add(row.thread_id);
        }
      }
    }
    let keptCount = 0;
    if (myThreadIds.size > 0) {
      const keptRows = (await tx`
        select count(*)::int as n from keeps
        where thread_id = any(${[...myThreadIds]})
          and user_id <> ${signedIn.userId}`) as unknown as { n: number }[];
      keptCount = keptRows[0]?.n ?? 0;
    }

    const me: Me = {
      id: signedIn.userId,
      penName,
      claimed: true,
      keptDates,
      spoolByUnit,
      wordsUsedToday: spoolByUnit.word,
      lastSignature: profile.last_signature as Signature | null,
      handMark,
      profileNote: profile.profile_note ?? null,
      following,
      keeps,
      readLanguages: profile.read_languages ?? [],
      blockedHands,
      lastReadStitchIds,
    };
    return {
      me,
      sentInvites,
      myStats: {
        threadsStitched: myThreadIds.size,
        keptCount,
        anonymousStitches,
        namedStitches: namedRows.length,
      },
    };
  });
}
