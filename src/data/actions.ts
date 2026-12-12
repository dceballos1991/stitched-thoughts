"use server";
// Mutation Server Actions (plan 05): thin wrappers over the
// src/lib/writes cores. Each resolves the claimed writer fresh
// (plan 03's requireWriter — status re-read, never the cookie
// cache), then runs its core against the env-configured client.
// Signatures match the frozen StitchedClient mutations exactly;
// the optional trailing headers parameter is the plan-03 harness
// convention (clients call with the contract arguments only).
import { getDbClientFromEnv } from "@/db/client";
import type { HandId, Signature, Stitch, Thread } from "@/domain/types";
import { requireRecentAuth } from "@/lib/auth/recent-auth";
import { requireWriter } from "@/lib/auth/require-writer";
import { secGpcFromHeaders } from "@/lib/analytics";
import type { WriteDeps } from "@/lib/writes/stitch";
import { openThreadCore, type OpenThreadInput } from "@/lib/writes/open-thread";
import { addStitchCore } from "@/lib/writes/stitch";
import { knotCore } from "@/lib/writes/knot";
import { inviteCore } from "@/lib/writes/invite";
import { deleteAccountCore } from "@/lib/writes/account";
import { toggleFollowCore, toggleKeepCore } from "@/lib/writes/keep-follow";
import { blockCore, reportCore } from "@/lib/writes/block-report";
import {
  markNotificationsReadCore,
  markThreadReadCore,
  setReadLanguagesCore,
} from "@/lib/writes/read-markers";

async function resolveHeaders(headers?: Headers): Promise<Headers> {
  if (headers) return headers;
  const { headers: nextHeaders } = await import("next/headers");
  return nextHeaders();
}

/**
 * Tier-2 wake-up default (plan 20 WP-C, M5): best-effort `after()`
 * kick into WP-D's review drain. Dynamic import by computed specifier
 * so this file typechecks before WP-D's worker lands; every failure
 * is swallowed — the durable queue + cron carry the work regardless.
 * WP-D verifies `after()` semantics and may drop the kick (plan 20).
 */
function defaultKickAiReview(): void {
  try {
    void (async () => {
      const { after } = await import("next/server");
      after(async () => {
        try {
          const specifier = "@/lib/moderation/review-worker";
          const worker = (await import(specifier)) as {
            drainAiReviews?: () => Promise<unknown>;
          };
          await worker.drainAiReviews?.();
        } catch {
          // Kick is an optimisation only; cron drains the queue.
        }
      });
    })().catch(() => undefined);
  } catch {
    // Outside a request scope there is nothing to kick.
  }
}

async function writeDeps(headers?: Headers): Promise<WriteDeps> {
  const resolved = await resolveHeaders(headers);
  const { sql } = getDbClientFromEnv();
  const writer = await requireWriter(resolved, sql);
  return {
    sql,
    writer: { userId: writer.userId, sessionTokenHash: writer.sessionTokenHash },
    secGpc: secGpcFromHeaders(resolved),
    kickAiReview: defaultKickAiReview,
  };
}

export async function openThread(
  input: OpenThreadInput,
  headers?: Headers,
): Promise<Thread> {
  return openThreadCore(input, await writeDeps(headers));
}

export async function addStitch(
  input: { threadId: string; text: string; signature: Signature; clientMutationId: string },
  headers?: Headers,
): Promise<Stitch> {
  return addStitchCore(input, await writeDeps(headers));
}

export async function knot(threadId: string, headers?: Headers): Promise<void> {
  await knotCore(threadId, await writeDeps(headers));
}

export async function invite(
  input: { threadId: string; penName: string },
  headers?: Headers,
): Promise<void> {
  await inviteCore(input, await writeDeps(headers));
}

export async function toggleKeep(threadId: string, headers?: Headers): Promise<void> {
  await toggleKeepCore(threadId, await writeDeps(headers));
}

export async function toggleFollow(penName: string, headers?: Headers): Promise<void> {
  await toggleFollowCore(penName, await writeDeps(headers));
}

export async function block(
  input: { threadId: string; hand: HandId },
  headers?: Headers,
): Promise<void> {
  await blockCore(input, await writeDeps(headers));
}

export async function report(stitchId: string, headers?: Headers): Promise<void> {
  await reportCore(stitchId, await writeDeps(headers));
}

export async function markNotificationsRead(headers?: Headers): Promise<void> {
  await markNotificationsReadCore(await writeDeps(headers));
}

export async function markThreadRead(threadId: string, headers?: Headers): Promise<void> {
  await markThreadReadCore(threadId, await writeDeps(headers));
}

export async function setReadLanguages(
  langs: string[],
  headers?: Headers,
): Promise<void> {
  await setReadLanguagesCore(langs, await writeDeps(headers));
}

/** Self-deletion gates on recent auth (plan 03), then runs the D-07 tx. */
export async function deleteAccount(headers?: Headers): Promise<void> {
  const resolved = await resolveHeaders(headers);
  const fresh = await requireRecentAuth(resolved);
  const { sql } = getDbClientFromEnv();
  await deleteAccountCore({
    sql,
    writer: { userId: fresh.userId, sessionTokenHash: fresh.sessionTokenHash },
    secGpc: secGpcFromHeaders(resolved),
  });
}
