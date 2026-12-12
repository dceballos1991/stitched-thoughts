import postgres, { type Sql } from "postgres";
import { StitchedError, type StitchedErrorCode } from "@/data/errors";
import { getDbClientFromEnv } from "@/db/client";
import { setWriterGuc } from "@/lib/auth/require-writer";
import type { Mailer } from "@/lib/auth/mailer-contract";
import { createResendMailer } from "@/lib/email/mailer";
import { getEnv } from "@/lib/env";
import {
  captureServerError,
  type ServerErrorContext,
} from "@/lib/observability";

// Owner reveal client (plan 10, D-08/R11). The ONLY other module that
// may name the moderator credential is actions.ts; both pools come
// from here (`max: 1`, URL never logged). The definer does the real
// work in SQL — owner role, recent-auth (<10 min session), the daily
// cap in restricted.reveal_limits, and the HMAC audit pair under the
// founder-inserted restricted.reveal_hmac_key — this client only
// presents the owner's session token hash via the GUC, gates the
// reason stricter than SQL (≤280 chars, no stitch text), and sends
// the founder alert after a successful reveal.

/** App-side reveal reason cap (stricter than SQL's 500). */
export const REVEAL_REASON_MAX_CHARS = 280;

/**
 * Validate a reveal reason before any moderator DB touch: required,
 * ≤280 chars after trimming, and free of the target stitch's text as
 * a substring (D-08: no stitch text enters the audit reason).
 * Returns the trimmed reason to store.
 */
export function validateRevealReason(
  reason: string,
  stitchText: string,
): string {
  const trimmed = reason.trim();
  if (trimmed.length === 0 || trimmed.length > REVEAL_REASON_MAX_CHARS) {
    throw new StitchedError("not-allowed");
  }
  const needle = stitchText.trim();
  if (needle.length > 0 && trimmed.includes(needle)) {
    throw new StitchedError("not-allowed");
  }
  return trimmed;
}

/**
 * Map a definer SQLSTATE to a client code, or null when the failure
 * is unexpected (caller reports it and throws `unknown`). 42501
 * covers role, recent-auth, daily-cap, missing HMAC key, and the
 * forged-GUC/no-live-session denial alike — one quiet code for all.
 * The plan-20 codes (`not-a-stitch`, `second-read`) are never mapped
 * here: unknown DB failures must never surface as either (D-53).
 */
export function moderatorErrorCode(err: unknown): StitchedErrorCode | null {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code: unknown }).code)
      : "";
  switch (code) {
    case "42501":
    case "22023":
    case "23503":
    case "23514":
    case "23505":
      return "not-allowed";
    case "P0002":
      return "not-found";
    default:
      return null;
  }
}

function moderatorUrl(): string {
  const url = getEnv().MODERATOR_DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      "MODERATOR_DATABASE_URL is required. Set it in your environment (see .env.example).",
    );
  }
  return url;
}

/** A dedicated moderator pool (plan 10 Owns boundary): one connection,
 *  never the runtime pool, URL never logged. */
export function createModeratorPool(): Sql {
  return postgres(moderatorUrl(), {
    prepare: false,
    max: 1,
    connect_timeout: 10,
    idle_timeout: 20,
  });
}

let revealPool: Sql | null = null;
/** The reveal client's own pooled connection, created lazily. */
export function getRevealPool(): Sql {
  revealPool ??= createModeratorPool();
  return revealPool;
}

let moderationPool: Sql | null = null;
/** actions.ts's own pooled connection, separate from reveal's. */
export function getModerationPool(): Sql {
  moderationPool ??= createModeratorPool();
  return moderationPool;
}

async function scheduleAfter(task: () => Promise<void>): Promise<void> {
  try {
    const { after } = await import("next/server");
    after(task);
  } catch {
    // Outside a Next request scope (tests, scripts) run inline so the
    // send still completes and stays observable (plan 03 pattern).
    await task();
  }
}

export type RevealCaller = {
  userId: string;
  sessionTokenHash: string;
  /** Fresh role re-read by the caller (requireWriter). */
  role: string | null;
};

export type RevealDeps = {
  caller: RevealCaller;
  moderatorSql?: Sql;
  runtimeSql?: Sql;
  mailer?: Mailer;
  founderAlertEmail?: string | null;
  now?: Date;
  captureError?: (err: unknown, ctx: ServerErrorContext) => void;
};

/**
 * Break-glass reveal (owner only). Steward/writer callers get
 * `not-allowed` before any DB touch; a forged session hash is denied
 * by the definer in SQL. Returns the writer id ONLY — never email
 * (email needs the founder's separate owner-console step). Every
 * success sends the founder alert (stitch id, moderator id, time —
 * no writer id, stitch text, or reason); an alert failure is
 * reported via captureServerError and never undoes the reveal.
 */
export async function revealWriter(
  stitchId: string,
  reason: string,
  deps: RevealDeps,
): Promise<string> {
  const { caller } = deps;
  if (caller.role !== "owner") {
    throw new StitchedError("not-allowed");
  }
  const runtimeSql = deps.runtimeSql ?? getDbClientFromEnv().sql;
  const stitchRows = (await runtimeSql<{ text: string }[]>`
    select text from stitches where id = ${stitchId} limit 1
  `) as unknown as { text: string }[];
  const stitch = stitchRows[0];
  if (!stitch) {
    throw new StitchedError("not-found");
  }
  const checkedReason = validateRevealReason(reason, stitch.text);

  const moderatorSql = deps.moderatorSql ?? getRevealPool();
  const captureError = deps.captureError ?? captureServerError;
  let writerId: string;
  try {
    const rows = (await moderatorSql.begin(async (tx) => {
      await setWriterGuc(tx, caller.sessionTokenHash);
      return tx<{ writer_id: string }[]>`
        select restricted.moderator_reveal(${stitchId}::uuid, ${checkedReason}) as writer_id
      `;
    })) as unknown as { writer_id: string }[];
    writerId = rows[0]?.writer_id ?? "";
    if (writerId.length === 0) {
      throw new StitchedError("not-found");
    }
  } catch (err) {
    if (err instanceof StitchedError) throw err;
    const mapped = moderatorErrorCode(err);
    if (mapped !== null) {
      throw new StitchedError(mapped);
    }
    captureError(err, { route: "moderation-reveal" });
    throw new StitchedError("unknown");
  }

  const at = deps.now ?? new Date();
  await scheduleAfter(async () => {
    try {
      const to = deps.founderAlertEmail ?? getEnv().FOUNDER_ALERT_EMAIL;
      if (!to) {
        throw new Error("FOUNDER_ALERT_EMAIL is not configured.");
      }
      const mailer = deps.mailer ?? createResendMailer();
      await mailer.sendOwnerRevealAlert({
        to,
        stitchId,
        moderatorId: caller.userId,
        at,
      });
    } catch (err) {
      captureError(err, { route: "moderation-reveal", code: "alert-failed" });
    }
  });

  return writerId;
}
