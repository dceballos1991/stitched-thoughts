"use server";
// Mutation Server Actions (plan 05): thin wrappers over the
// src/lib/writes cores. Each resolves the claimed writer fresh
// (plan 03's requireWriter — status re-read, never the cookie
// cache), then runs its core against the env-configured client.
// Signatures match the frozen StitchedClient mutations exactly;
// the optional trailing headers parameter is the plan-03 harness
// convention (clients call with the contract arguments only).
import { getDbClientFromEnv } from "@/db/client";
import type {
  EmailPreferences,
  HandId,
  Signature,
  Stitch,
  Thread,
} from "@/domain/types";
import { StitchedError } from "@/data/errors";
import { requireRecentAuth } from "@/lib/auth/recent-auth";
import { requireWriter } from "@/lib/auth/require-writer";
import { secGpcFromHeaders } from "@/lib/analytics";
import type { WriteDeps } from "@/lib/writes/stitch";
import { openThreadCore, type OpenThreadInput } from "@/lib/writes/open-thread";
import { addStitchCore } from "@/lib/writes/stitch";
import { knotCore } from "@/lib/writes/knot";
import { inviteCore } from "@/lib/writes/invite";
import { deleteAccountCore } from "@/lib/writes/account";
import { setProfileNoteCore } from "@/lib/writes/profile-note";
import { toggleFollowCore, toggleKeepCore } from "@/lib/writes/keep-follow";
import { blockCore, reportCore } from "@/lib/writes/block-report";
import {
  markNotificationsReadCore,
  markThreadReadCore,
  setReadLanguagesCore,
} from "@/lib/writes/read-markers";
import {
  PreferenceValidationError,
  localeFromAcceptLanguage,
  readPreferences,
  writePreferences,
} from "@/app/api/me/preferences/core";
import { submitSecondRead } from "@/lib/moderation/actions";
import { PROMPT_VERSION } from "@/lib/moderation/prompts";
import { getEnv, moderationModeOf } from "@/lib/env";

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

/**
 * The addStitch wire shape (plan 19, D-52): Server Actions do not
 * preserve thrown-error properties across the wire (only the digest
 * survives), so a thread-moved collision returns its payload as data
 * instead of riding the throw. The HTTP transport converts the
 * failure arm back into a thrown StitchedError, keeping the
 * StitchedClient contract byte-identical. Every other verdict keeps
 * the thrown StitchedError path it has today.
 */
export type AddStitchResult =
  | { ok: true; stitch: Stitch }
  | { ok: false; code: "thread-moved"; newStitches: Stitch[] };

export async function addStitch(
  input: {
    threadId: string;
    text: string;
    signature: Signature;
    clientMutationId: string;
    afterStitchId?: string | null;
    startStrand?: boolean;
  },
  headers?: Headers,
): Promise<AddStitchResult> {
  try {
    const stitch = await addStitchCore(input, await writeDeps(headers));
    return { ok: true, stitch };
  } catch (error) {
    if (error instanceof StitchedError && error.code === "thread-moved") {
      return { ok: false, code: "thread-moved", newStitches: error.newStitches ?? [] };
    }
    throw error;
  }
}

/**
 * Consented second read (plan 20, D-53): binds WP-D's
 * `submitSecondRead` core as the composer-facing Server Action.
 * The thread form rides the review text so the worker's writer
 * cache key matches the publish lookup hash (`textHash` over
 * text + thread form). Signature is not part of the submission —
 * no stitch is written until tier 2 keeps the words.
 */
export async function requestSecondRead(
  input: { text: string; threadId: string },
  headers?: Headers,
): Promise<void> {
  const deps = await writeDeps(headers);
  let form: string | undefined;
  if (input.threadId.trim() !== "") {
    const rows = (await deps.sql`
      select form from threads where id = ${input.threadId} limit 1`) as unknown as {
      form: string;
    }[];
    form = rows[0]?.form;
  }
  let envModel: string | undefined;
  let envMode: "observe" | "enforce" | undefined;
  try {
    const env = getEnv();
    envModel = env.MODERATION_MODEL_T1;
    envMode = moderationModeOf(env);
  } catch {
    // Env unreadable: the core stamps prompt version and observe.
  }
  // F-7: unset MODERATION_MODEL_T1 turns moderation fully off —
  // second-read submissions are part of "off", never queued spend.
  if (envModel === undefined) {
    throw new StitchedError("not-allowed");
  }
  await submitSecondRead(
    {
      runtimeSql: deps.sql,
      writer: deps.writer,
      model: envModel ?? "none",
      promptVersion: PROMPT_VERSION,
      mode: envMode,
    },
    { text: input.text, form, threadId: input.threadId },
  );
}

export async function knot(threadId: string, endStitchId?: string, headers?: Headers): Promise<void> {
  await knotCore(threadId, await writeDeps(headers), endStitchId);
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

/** Set (or clear with null) my profile note for readers (wave 8). */
export async function setProfileNote(
  note: string | null,
  headers?: Headers,
): Promise<void> {
  await setProfileNoteCore(note, await writeDeps(headers));
}

/**
 * Lifecycle email preferences (plan 21 WP-A interim arm, re-homed by
 * WP-D onto the shared core in src/app/api/me/preferences/core.ts,
 * which the /api/me/preferences route also serves). Reads are
 * own-account rows filtered by the session-derived writer. Writes
 * validate strictly, resolve the grant HMAC through the my_email
 * definer inside the caller's transaction (D-04; a stale session
 * falls back to any HMAC already on the ledger, and a first-ever
 * grant on a stale session refuses rather than storing a blank),
 * diff through WP-A setPreferences, and emit preference_changed.
 * A wire-shape failure the centre cannot fix maps to `unknown`;
 * the centre pre-validates, so this is a backstop, never a path.
 */
export async function getEmailPreferences(
  headers?: Headers,
): Promise<EmailPreferences> {
  const deps = await writeDeps(headers);
  return readPreferences({ sql: deps.sql }, deps.writer.userId);
}

export async function setEmailPreferences(
  prefs: EmailPreferences,
  headers?: Headers,
): Promise<EmailPreferences> {
  const resolved = await resolveHeaders(headers);
  const deps = await writeDeps(resolved);
  try {
    return await writePreferences(
      { sql: deps.sql, secGpc: secGpcFromHeaders(resolved) },
      deps.writer,
      prefs,
      {
        source: "preference-centre",
        locale: localeFromAcceptLanguage(resolved.get("accept-language")),
      },
    );
  } catch (error) {
    if (error instanceof PreferenceValidationError) {
      throw new StitchedError("unknown");
    }
    throw error;
  }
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
