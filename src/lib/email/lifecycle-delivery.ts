import type { Sql } from "postgres";
import { dailyLineForSpoolDay } from "@/lib/daily-line";
import type { Env } from "@/lib/env";
import {
  createLifecycleMailer,
  type LifecycleMailer,
} from "./mailer";
import type {
  LifecycleDelivery,
  LifecycleDeliveryInput,
} from "./send-jobs";
import {
  lifecycleBaseOf,
  type LifecycleContent,
  type LifecycleTemplateBase,
  type LifecycleTemplateKey,
} from "./templates";
import { loadDigestLines } from "@/lib/notifications/digest";

// WP-C drain ↔ WP-B mailer adapter (plan 21 integrator seam). The
// queue carries no payload column, so content is built fresh at drain
// time from server-side reads and handed to WP-B's mailer with the
// queue row id + dedupe key (WP-B owns rendering, the lifecycle
// From/Reply-To, the RFC 8058 headers in WP-F's ?u=&s=&t= shape, the
// bounce-class split, and the email_log handoff). WP-C owns consent
// re-checks, pause, suppression, the one-per-day cap, and retries;
// this adapter only translates WP-B outcomes back to WP-C's seam:
//
//   sent       → sent (provider id)
//   suppressed → suppressed (queue row only; WP-B's log row stands)
//   duplicate  → suppressed (another drainer won the dedupe claim)
//   refused (switch/locale) → suppressed (config says do not send)
//   refused (missing config) → throw (WP-C retries after the fix)
//   failed     → failed (WP-C backoff; transient claims are released
//                by the mailer, permanent failures are terminal there)
//
// Empty fresh digest at drain = suppressed, never failed (the writer
// read the bell after enqueue; WP-E recommendation, brief ruling).

export type LifecycleDeliveryDeps = {
  /** Shared pool client for content reads + the mailer. Deliberately
   * NOT the drain job's dedicated max:1 client: WP-C holds that
   * connection inside its per-writer transaction while delivery
   * runs, and queries on the same connection would stall. Defaults
   * to the shared env client. */
  sql?: Sql;
  mailer?: LifecycleMailer;
  env?: Env;
  /** Public base URL for deep links + unsubscribe URLs. Passed
   * explicitly by the cron routes (never the mailer's env default). */
  appBaseUrl: string;
  now?: () => Date;
};

function threadIdFromInviteKey(dedupeKey: string): string | null {
  const parts = dedupeKey.split(":");
  const last = parts[parts.length - 1] ?? "";
  return last !== "" ? last : null;
}

function returnVariant(dedupeKey: string): "day14" | "day30" {
  return dedupeKey.includes(":d30:") ? "day30" : "day14";
}

export function createLifecycleDelivery(
  deps: LifecycleDeliveryDeps,
): LifecycleDelivery {
  const mailer: LifecycleMailer =
    deps.mailer ?? createLifecycleMailer({
      ...(deps.sql ? { sql: deps.sql } : {}),
      ...(deps.env ? { env: deps.env } : {}),
      appBaseUrl: deps.appBaseUrl,
      ...(deps.now ? { now: deps.now } : {}),
    });

  async function readSql(): Promise<Sql> {
    if (deps.sql) return deps.sql;
    const { getDbClientFromEnv } = await import("@/db/client");
    return getDbClientFromEnv().sql;
  }

  async function buildContent(
    input: LifecycleDeliveryInput,
    base: LifecycleTemplateBase,
  ): Promise<LifecycleContent | { suppressed: true }> {
    const sql = await readSql();
    switch (base) {
      case "line-letter": {
        const line = dailyLineForSpoolDay(input.spoolDay, input.readLanguages);
        if (!line) {
          throw new Error("lifecycle line letter has no line for its spool day.");
        }
        const weekday = new Date(`${input.spoolDay}T00:00:00Z`).getUTCDay();
        return {
          template: "line-letter",
          cadence: weekday === 1 ? "weekly" : "daily",
          lineText: line.text,
          dailyLineId: line.id,
          gloss: null,
        };
      }
      case "thread-digest": {
        const lines = await loadDigestLines(sql, {
          userId: input.userId,
          now: deps.now?.() ?? new Date(),
        });
        if (lines.length === 0) {
          return { suppressed: true };
        }
        return {
          template: "thread-digest",
          lines: lines.map((l) => ({ kind: l.kind, threadId: l.threadId })),
        };
      }
      case "invite-prompt": {
        const threadId = threadIdFromInviteKey(input.dedupeKey);
        if (!threadId) {
          return { suppressed: true };
        }
        const rows = await sql<{ actor_pen_name: string | null }[]>`
          SELECT actor_pen_name FROM notifications
          WHERE recipient_id = ${input.userId} AND kind = 'invited'
            AND thread_id = ${threadId} AND read_at IS NULL
          ORDER BY created_at DESC
          LIMIT 1
        `;
        if (rows.length === 0) {
          // Visited (or gone) since enqueue: nothing to prompt.
          return { suppressed: true };
        }
        return {
          template: "invite-prompt",
          threadId,
          inviterPenName: rows[0]?.actor_pen_name ?? null,
        };
      }
      case "onboarding-door":
      case "onboarding-read": {
        const line = dailyLineForSpoolDay(input.spoolDay, input.readLanguages);
        return {
          template: base,
          dailyLineId: line?.id ?? null,
        };
      }
      case "return-touch": {
        // Real landing place, re-checked fresh (growth §6.7): an
        // unseen stitched/knotted move. Digest consent itself is
        // re-checked by WP-C's drain for the digest stream.
        const rows = await sql<{ thread_id: string }[]>`
          SELECT thread_id FROM notifications
          WHERE recipient_id = ${input.userId} AND read_at IS NULL
            AND kind IN ('stitched', 'knotted')
          ORDER BY created_at DESC
          LIMIT 1
        `;
        if (rows.length === 0) {
          return { suppressed: true };
        }
        return {
          template: "return-touch",
          variant: returnVariant(input.dedupeKey),
          threadId: rows[0]?.thread_id ?? null,
        };
      }
      case "bound-month":
        return { template: "bound-month" };
      case "product-note":
        // No content source exists (founder-authored text has no
        // entry point yet); fail loudly so WP-C retries then parks
        // the row failed rather than sending an empty note.
        throw new Error("lifecycle product-note has no authored content source yet.");
    }
  }

  return async (input) => {
    const base = lifecycleBaseOf(input.templateKey) as LifecycleTemplateBase | null;
    if (!base) {
      throw new Error("lifecycle queue row carries an unknown template key.");
    }
    const content = await buildContent(input, base);
    if ("suppressed" in content) {
      return { outcome: "suppressed" };
    }
    const outcome = await mailer.sendLifecycle({
      to: input.to,
      userId: input.userId,
      stream: input.stream,
      templateKey: input.templateKey as LifecycleTemplateKey,
      dedupeKey: input.dedupeKey,
      queueRowId: input.queueId,
      content,
    });
    switch (outcome.status) {
      case "sent":
        return { outcome: "sent", providerId: outcome.providerId };
      case "suppressed":
      case "duplicate":
        return { outcome: "suppressed" };
      case "failed":
        return { outcome: "failed" };
      case "refused":
        if (outcome.reason.startsWith("missing-")) {
          throw new Error(`lifecycle send refused: ${outcome.reason}.`);
        }
        return { outcome: "suppressed" };
    }
  };
}

/** Explicit app base URL for lifecycle links (integrator seam: the
 * cron routes pass it rather than relying on the mailer default).
 * Mirrors auth core's BETTER_AUTH_URL read (not an env-schema field). */
export function lifecycleAppBaseUrl(): string {
  const raw =
    process.env.BETTER_AUTH_URL?.trim() || "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}
