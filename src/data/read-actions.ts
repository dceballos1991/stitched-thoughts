"use server";
// Read transport (plan 06, E2): thin Server Action wrappers with
// signatures identical to the plan-04 client read methods. The
// 'use cache' thread-body loader itself is never exported here —
// fetchThread awaits it, then applies the per-viewer overlay.
//
// Private actions (getMeState, getMyStats) are dynamic consumers:
// /me and these actions carry Cache-Control: private, no-store
// (route headers are plan 14b's, S18); no 'use cache' in this file.
//
// Plan 07 owns the search/suggestTags exports in this same file
// (pf-read2) — signatures identical to plan 04's client methods.
// Search words travel in the POST body only, never a URL (P8).
import { headers } from "next/headers";
import { getDbClientFromEnv } from "@/db/client";
import { getClientIp } from "@/lib/auth/core";
import { getFreshSession } from "@/lib/auth/require-writer";
import type { FeedKind, FeedPage, ProfilePage } from "@/data/feed-card";
import type {
  HandMark,
  InviteCandidate,
  Me,
  MyStats,
  SearchQuery,
  SearchResults,
  Thread,
} from "@/domain/types";
import { search as searchService } from "@/lib/search/search";
import { suggestTags as suggestTagsService } from "@/lib/search/suggest-tags";
import { getFollowingPage, getKnottedPage, getOpenFeedPage } from "@/lib/reads/feed";
import { getThreadOverlay } from "@/lib/reads/overlay";
import {
  getInviteCandidates as loadInviteCandidates,
  getSeed,
  getWriterProfilePage,
} from "@/lib/reads/profile";
import {
  getSentInvites,
  getMeData,
  getMyAnonymousThreadIds,
  type SentInvite,
} from "@/lib/reads/me";
import { getPrivateStats as loadPrivateStats } from "@/lib/reads/private-stats";
import { getPublicHandMarks } from "@/lib/reads/hand-marks";
import { getPublicThreadBody } from "@/lib/reads/thread-body";
import { signedOutViewer, type Viewer } from "@/lib/reads/serialize";

/**
 * Resolve the viewer through plan 03's verified-session helpers: the
 * fresh (cookie-cache-bypassing) session read supplies the user id
 * and stored token hash, and only that hash reaches definer SQL.
 * Any failure — no session, no database in this context — reads
 * signed out; the loaders then serve the signed-out projection (or
 * fail on the missing database themselves). Claimed/pen name/read
 * languages are re-read from writer_profiles, never trusted from the
 * session payload.
 */
async function resolveViewer(): Promise<Viewer> {
  try {
    const fresh = await getFreshSession();
    if (fresh === null) {
      return signedOutViewer();
    }
    const { sql } = getDbClientFromEnv();
    const profileRows = (await sql`
      select pen_name, read_languages, status from writer_profiles
      where user_id = ${fresh.userId} limit 1`) as unknown as {
      pen_name: string | null;
      read_languages: string[] | null;
      status: string;
    }[];
    const profile = profileRows[0];
    return {
      kind: "signed-in",
      userId: fresh.userId,
      sessionTokenHash: fresh.sessionTokenHash,
      penName: profile?.pen_name ?? null,
      claimed:
        profile !== undefined &&
        profile.status !== "deleted" &&
        profile.pen_name !== null,
      readLanguages: profile?.read_languages ?? [],
    };
  } catch {
    return signedOutViewer();
  }
}

export async function fetchFeedPage(
  kind: FeedKind,
  cursor?: string,
): Promise<FeedPage> {
  const viewer = await resolveViewer();
  if (kind === "knotted") {
    return getKnottedPage(viewer, cursor);
  }
  if (kind === "following") {
    return getFollowingPage(viewer, cursor);
  }
  return getOpenFeedPage(viewer, cursor);
}

export async function fetchThread(id: string): Promise<Thread | null> {
  const viewer = await resolveViewer();
  const body = await getPublicThreadBody(id);
  if (body === null) {
    return null;
  }
  return getThreadOverlay(viewer, body);
}

/**
 * Public hand-mark bodies for a set of mark ids (D-51, plan 14c):
 * the additive lookup behind feed-card colophons. FeedCard itself
 * is unchanged (ids only); deleted, hidden, unpinned, and unknown
 * ids resolve to nothing, and no writer id is ever in the payload.
 * Viewer-independent, so no viewer resolution runs here.
 */
export async function fetchHandMarksByIds(
  markIds: string[],
): Promise<HandMark[]> {
  return getPublicHandMarks(markIds);
}

export async function fetchProfilePage(
  penName: string,
  cursor?: string,
): Promise<ProfilePage> {
  const viewer = await resolveViewer();
  return getWriterProfilePage(penName, viewer, cursor);
}

export async function getInviteCandidates(
  threadId: string,
): Promise<InviteCandidate[]> {
  const viewer = await resolveViewer();
  return loadInviteCandidates(threadId, viewer);
}

export async function fetchSeed(
  lang?: string,
): Promise<{ word: string; gloss: string | null }> {
  return getSeed(lang ?? "en");
}

export async function fetchSentInvites(): Promise<SentInvite[]> {
  const viewer = await resolveViewer();
  return getSentInvites(viewer);
}

export async function getMyStats(): Promise<MyStats> {
  const viewer = await resolveViewer();
  const data = await getMeData(viewer);
  if (data === null) {
    return { threadsStitched: 0, keptCount: 0, anonymousStitches: null, namedStitches: 0 };
  }
  return data.myStats;
}

/** My per-day writing record (wave 2, W11): owner-only, viewer-resolved. */
export async function getPrivateStats() {
  const viewer = await resolveViewer();
  return loadPrivateStats(viewer);
}

/**
 * Whole threads holding one of my anonymous stitches (plan 14b
 * client method): ids from the recent-auth definer loader, bodies
 * through the same cached-body + overlay path as fetchThread.
 */
export async function fetchMyAnonymousThreads(): Promise<Thread[]> {
  const viewer = await resolveViewer();
  const threadIds = await getMyAnonymousThreadIds(viewer);
  const threads: Thread[] = [];
  for (const threadId of threadIds) {
    const body = await getPublicThreadBody(threadId);
    if (body === null) {
      continue;
    }
    threads.push(await getThreadOverlay(viewer, body));
  }
  return threads;
}

/**
 * Internal facade state for 14a's client store (not a StitchedClient
 * method): the claimed viewer's Me plus sent invites, or null when
 * signed out / unclaimed.
 */
export async function getMeState(): Promise<{
  me: Me;
  sentInvites: SentInvite[];
} | null> {
  const viewer = await resolveViewer();
  const data = await getMeData(viewer);
  if (data === null) {
    return null;
  }
  return { me: data.me, sentInvites: data.sentInvites };
}

/**
 * Client IP for the search-ip rate bucket. Any failure to read the
 * request headers (outside a request scope) yields no bucket subject
 * and the service skips the limiter rather than searching unbudgeted
 * under a shared "unknown" subject in tests.
 */
async function resolveSearchIp(): Promise<string | undefined> {
  try {
    return getClientIp(await headers());
  } catch {
    return undefined;
  }
}

export async function search(query: SearchQuery): Promise<SearchResults> {
  const viewer = await resolveViewer();
  const ip = await resolveSearchIp();
  return searchService(viewer, query, ip === undefined ? undefined : { ip });
}

export async function suggestTags(prefix: string): Promise<string[]> {
  const viewer = await resolveViewer();
  const ip = await resolveSearchIp();
  return suggestTagsService(viewer, prefix, ip === undefined ? undefined : { ip });
}
