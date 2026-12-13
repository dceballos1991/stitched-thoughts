// Writer profile pages, newest-pin marks, invite candidates, and the
// seed loader (plan 06, D-32/D-34/D-46).
//
// Profile not-found identity (D-46): nonexistent, unclaimed,
// claimed-but-never-named, and deleted (tombstone) writers all answer
// the identical { profile: null, nextCursor: null }. Existence is
// reader-independent (F21): the profile exists iff the writer has at
// least one named, non-hidden stitch in a thread that is not hidden
// and whose opening is not hidden. A reader who blocked every opener
// gets the profile with an empty threads page, not a 404.
import type { PendingQuery, Row } from "postgres";

type Fragment = PendingQuery<Row[]>;
import { countWords } from "@/domain/rules";
import type { ProfilePage } from "@/data/feed-card";
import type { HandMark, InviteCandidate, PublicStats, WriterProfile } from "@/domain/types";
import {
  assembleFeedCards,
  dateKeyOf,
  isoMinute,
  resolveExec,
  resolveNow,
  resolveNewestPinMarkIds,
  type ReadDeps,
  type SqlExec,
  type Viewer,
} from "./serialize";

export { resolveNewestPinMarkIds };

export const PROFILE_PAGE_SIZE = 20;

function openingNotHiddenSubquery(exec: SqlExec): Fragment {
  return exec`and not exists (
    select 1 from stitches o
    where o.thread_id = t.id and o.seq = 1 and o.hidden_at is not null
  )`;
}

function openingNotBlockedSubquery(exec: SqlExec, viewer: Viewer): Fragment {
  if (viewer.kind !== "signed-in") {
    return exec``;
  }
  return exec`and not exists (
    select 1 from thread_blocks b
    where b.blocker_id = ${viewer.userId}
      and b.thread_id = t.id and b.hand_id = t.opener_hand_id
  )`;
}

type ProfileCursor = { at: string; id: string };

function decodeProfileCursor(cursor: string | undefined): ProfileCursor | null {
  if (cursor === undefined || cursor === "") {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    if (typeof record.at !== "string" || typeof record.id !== "string") {
      return null;
    }
    return { at: record.at, id: record.id };
  } catch {
    return null;
  }
}

function encodeProfileCursor(cursor: ProfileCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

/**
 * One page of a writer's public profile: distinct threads ordered by
 * their latest named visible stitch, keyset (created_at desc,
 * thread_id desc) over stitches(display_pen_name, created_at desc,
 * thread_id). Opening-blocked threads leave the contents; the hand
 * mark is the newest live pin (D-32); publicStats is this writer's
 * latest nightly snapshot row only (P2), never live counts.
 */
export async function getWriterProfilePage(
  penName: string,
  viewer: Viewer,
  cursor?: string,
  deps?: ReadDeps,
): Promise<ProfilePage> {
  const exec = resolveExec(deps);
  const writerRows = (await exec`
    select user_id, status, profile_note from writer_profiles
    where pen_name = ${penName} limit 1`) as unknown as {
    user_id: string;
    status: string;
    profile_note: string | null;
  }[];
  const writer = writerRows[0];
  if (writer === undefined || writer.status === "deleted") {
    return { profile: null, nextCursor: null };
  }
  const existenceRows = (await exec`
    select exists(
      select 1 from stitches s
      join threads t on t.id = s.thread_id
      where s.display_pen_name = ${penName} and s.signature = 'named'
        and s.hidden_at is null and t.hidden_at is null
        and not exists (
          select 1 from stitches o
          where o.thread_id = t.id and o.seq = 1 and o.hidden_at is not null
        )
    ) as present`) as unknown as { present: boolean }[];
  if (existenceRows[0]?.present !== true) {
    return { profile: null, nextCursor: null };
  }

  const after = decodeProfileCursor(cursor);
  const keysetClause =
    after === null
      ? exec``
      : exec`where (sub.latest, sub.thread_id) < (${after.at}::timestamptz, ${after.id}::uuid)`;
  const rows = (await exec`
    select sub.thread_id, sub.latest from (
      select s.thread_id, max(s.created_at) as latest
      from stitches s
      join threads t on t.id = s.thread_id
      where s.display_pen_name = ${penName} and s.signature = 'named'
        and s.hidden_at is null and t.hidden_at is null
        ${openingNotHiddenSubquery(exec)}
        ${openingNotBlockedSubquery(exec, viewer)}
      group by s.thread_id
    ) sub
    ${keysetClause}
    order by sub.latest desc, sub.thread_id desc
    limit ${PROFILE_PAGE_SIZE + 1}`) as unknown as {
    thread_id: string;
    latest: Date | string;
  }[];

  const pageRows = rows.slice(0, PROFILE_PAGE_SIZE);
  const cards = await assembleFeedCards(
    pageRows.map((row) => row.thread_id),
    viewer,
    deps,
  );

  const countRows = (await exec`
    select count(*)::int as n from stitches s
    join threads t on t.id = s.thread_id
    where s.display_pen_name = ${penName} and s.signature = 'named'
      and s.hidden_at is null and t.hidden_at is null
      ${openingNotHiddenSubquery(exec)}
      ${openingNotBlockedSubquery(exec, viewer)}`) as unknown as { n: number }[];
  const namedStitchCount = countRows[0]?.n ?? 0;

  let isFollowing = false;
  if (viewer.kind === "signed-in") {
    const followRows = (await exec`
      select 1 as yes from follows
      where follower_id = ${viewer.userId} and following_id = ${writer.user_id}
      limit 1`) as unknown as { yes: number }[];
    isFollowing = followRows.length > 0;
  }

  const [pins, statsRows] = await Promise.all([
    resolveNewestPinMarkIds([penName], deps),
    exec`
      select threads_stitched, kept_count, as_of from public_stats_snapshots
      where user_id = ${writer.user_id}
      order by as_of desc limit 1`,
  ]);
  const stats = (statsRows as unknown as {
    threads_stitched: number;
    kept_count: number;
    as_of: Date | string;
  }[])[0];
  const publicStats: PublicStats | null =
    stats === undefined
      ? null
      : {
          threadsStitched: stats.threads_stitched,
          keptCount: stats.kept_count,
          asOf: dateKeyOf(stats.as_of),
        };
  const handMark: HandMark | null = pins.get(penName) ?? null;
  const profile: WriterProfile = {
    penName,
    isMe: viewer.kind === "signed-in" && viewer.penName === penName,
    isFollowing,
    threads: cards,
    namedStitchCount,
    handMark,
    profileNote: writer.profile_note ?? null,
    publicStats,
  };
  const last = pageRows[pageRows.length - 1];
  return {
    profile,
    nextCursor:
      rows.length > PROFILE_PAGE_SIZE && last !== undefined
        ? encodeProfileCursor({ at: isoMinute(last.latest), id: last.thread_id })
        : null,
  };
}

/** A recent line: the first six counted words, folded, ellipsis when cut (sim parity, plan 04). */
function recentLineOf(text: string): string {
  const trimmed = text.trim();
  const hasMore = countWords(trimmed) > 6;
  let counted = 0;
  let cut = trimmed;
  for (const match of trimmed.matchAll(/\S+/gu)) {
    if (!/[\p{L}\p{N}]/u.test(match[0])) {
      continue;
    }
    counted += 1;
    if (counted === 6) {
      cut = trimmed.slice(0, (match.index ?? 0) + match[0].length);
      break;
    }
  }
  const folded = cut.replace(/\s+/gu, " ").trim();
  return hasMore ? `${folded.replace(/[.!?,;:]+$/u, "")}...` : folded;
}

/**
 * Invite candidates for one thread (E23/E39, D-25): claimed viewer
 * only; (writers I follow union writers with a named stitch in this
 * thread) minus self minus writers whose hand in this thread I
 * blocked, filtered to the profile-existence predicate, penName asc.
 * recentLine is the candidate's latest named stitch in this thread,
 * lead-cut (plan 04); followed writers who never wrote here get null.
 */
export async function getInviteCandidates(
  threadId: string,
  viewer: Viewer,
  deps?: ReadDeps,
): Promise<InviteCandidate[]> {
  if (viewer.kind !== "signed-in" || !viewer.claimed || viewer.penName === null) {
    return [];
  }
  const exec: SqlExec = resolveExec(deps);
  const threadRows = (await exec`
    select hidden_at from threads where id = ${threadId} limit 1`) as unknown as {
    hidden_at: Date | string | null;
  }[];
  if (threadRows[0] === undefined || threadRows[0].hidden_at !== null) {
    return [];
  }
  const openingRows = (await exec`
    select hidden_at from stitches where thread_id = ${threadId} and seq = 1 limit 1`) as unknown as {
    hidden_at: Date | string | null;
  }[];
  if (openingRows[0]?.hidden_at != null) {
    return [];
  }
  const [followedRows, namedRows, blockedRows] = await Promise.all([
    exec`
      select wp.pen_name from follows f
      join writer_profiles wp on wp.user_id = f.following_id
      where f.follower_id = ${viewer.userId}
        and wp.pen_name is not null and wp.status <> 'deleted'`,
    exec`
      select distinct display_pen_name as pen_name from stitches
      where thread_id = ${threadId} and signature = 'named'
        and hidden_at is null and display_pen_name is not null`,
    exec`
      select hand_id from thread_blocks
      where blocker_id = ${viewer.userId} and thread_id = ${threadId}`,
  ]);
  const blockedHands = new Set(
    (blockedRows as unknown as { hand_id: string }[]).map((row) => row.hand_id),
  );
  const candidates = new Set<string>();
  for (const row of followedRows as unknown as { pen_name: string | null }[]) {
    if (row.pen_name !== null) {
      candidates.add(row.pen_name);
    }
  }
  for (const row of namedRows as unknown as { pen_name: string | null }[]) {
    if (row.pen_name !== null) {
      candidates.add(row.pen_name);
    }
  }
  candidates.delete(viewer.penName);
  if (blockedHands.size > 0) {
    const blockedNamed = (await exec`
      select distinct display_pen_name as pen_name from stitches
      where thread_id = ${threadId} and signature = 'named'
        and hidden_at is null and hand_id = any(${[...blockedHands]})`) as unknown as {
      pen_name: string | null;
    }[];
    for (const row of blockedNamed) {
      if (row.pen_name !== null) {
        candidates.delete(row.pen_name);
      }
    }
  }
  const names = [...candidates];
  if (names.length === 0) {
    return [];
  }
  const existenceRows = (await exec`
    select distinct s.display_pen_name as pen_name
    from stitches s
    join threads t on t.id = s.thread_id
    where s.display_pen_name = any(${names}) and s.signature = 'named'
      and s.hidden_at is null and t.hidden_at is null
      and not exists (
        select 1 from stitches o
        where o.thread_id = t.id and o.seq = 1 and o.hidden_at is not null
      )`) as unknown as { pen_name: string }[];
  const existing = new Set(existenceRows.map((row) => row.pen_name));
  const eligible = names.filter((penName) => existing.has(penName)).sort();
  if (eligible.length === 0) {
    return [];
  }
  const recentRows = (await exec`
    select display_pen_name as pen_name, text from stitches
    where thread_id = ${threadId} and signature = 'named'
      and hidden_at is null and display_pen_name = any(${eligible})
    order by display_pen_name, seq`) as unknown as {
    pen_name: string;
    text: string;
  }[];
  const latestByPen = new Map<string, string>();
  for (const row of recentRows) {
    latestByPen.set(row.pen_name, row.text);
  }
  return eligible.map((penName) => ({
    penName,
    recentLine: latestByPen.has(penName)
      ? recentLineOf(latestByPen.get(penName) as string)
      : null,
  }));
}

/** Most recent seed for a language at or before today (UTC); none reads as the empty seed. */
export async function getSeed(
  lang = "en",
  deps?: ReadDeps,
): Promise<{ word: string; gloss: string | null }> {
  const exec = resolveExec(deps);
  const today = dateKeyOf(resolveNow(deps));
  const rows = (await exec`
    select word, gloss from seeds
    where lang = ${lang} and date <= ${today}::date
    order by date desc limit 1`) as unknown as {
    word: string;
    gloss: string | null;
  }[];
  const row = rows[0];
  return row === undefined ? { word: "", gloss: null } : { word: row.word, gloss: row.gloss };
}
