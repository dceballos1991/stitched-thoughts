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
// (pf-read2) — they are added below this section when 07 lands.
import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { getDbClientFromEnv } from "@/db/client";
import type { FeedKind, FeedPage, ProfilePage } from "@/data/feed-card";
import type { InviteCandidate, Me, MyStats, Thread } from "@/domain/types";
import { getFollowingPage, getKnottedPage, getOpenFeedPage } from "@/lib/reads/feed";
import { getThreadOverlay } from "@/lib/reads/overlay";
import {
  getInviteCandidates as loadInviteCandidates,
  getSeed,
  getWriterProfilePage,
} from "@/lib/reads/profile";
import { getSentInvites, getMeData, type SentInvite } from "@/lib/reads/me";
import { getPublicThreadBody } from "@/lib/reads/thread-body";
import { signedOutViewer, type Viewer } from "@/lib/reads/serialize";

const SESSION_COOKIE_NAMES = [
  "better-auth.session_token",
  "__Secure-better-auth.session_token",
] as const;

/**
 * Resolve the viewer from the verified session cookie: the raw token
 * is SHA-256 hashed here (the stored session.token form, plan 03's
 * convention) and only the hash reaches SQL. Any failure — no cookie,
 * no live session, no database in this context — reads signed out;
 * the loaders then serve the signed-out projection (or fail on the
 * missing database themselves). Claimed/pen name/read languages are
 * re-read from writer_profiles, never trusted from the cookie.
 */
async function resolveViewer(): Promise<Viewer> {
  try {
    const cookieStore = await cookies();
    let rawValue: string | undefined;
    for (const name of SESSION_COOKIE_NAMES) {
      rawValue = cookieStore.get(name)?.value;
      if (rawValue !== undefined) {
        break;
      }
    }
    if (rawValue === undefined || rawValue === "") {
      return signedOutViewer();
    }
    // Better Auth signed cookies carry "<token>.<signature>".
    const token = rawValue.split(".")[0] ?? rawValue;
    const sessionTokenHash = createHash("sha256").update(token).digest("hex");
    const { sql } = getDbClientFromEnv();
    const sessionRows = (await sql`
      select user_id from "session"
      where token = ${sessionTokenHash} and expires_at > now() limit 1`) as unknown as {
      user_id: string;
    }[];
    const session = sessionRows[0];
    if (session === undefined) {
      return signedOutViewer();
    }
    const profileRows = (await sql`
      select pen_name, read_languages, status from writer_profiles
      where user_id = ${session.user_id} limit 1`) as unknown as {
      pen_name: string | null;
      read_languages: string[] | null;
      status: string;
    }[];
    const profile = profileRows[0];
    return {
      kind: "signed-in",
      userId: session.user_id,
      sessionTokenHash,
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
