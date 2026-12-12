import type { Sql } from "postgres";
import { primaryLanguageSubtag } from "@/domain/rules";
import { seedEntryForDate, type SeedWordEntry } from "@/jobs/seed-words";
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
  type LineLetterDoor,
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

/** Canonical thread forms a weekly door may name (the threads.form
 * CHECK allowlist; the template drops anything else again). */
export const LINE_DOOR_FORMS = ["story", "poem", "lyric", "fragment"] as const;

/** At most three doors ride the weekly letter (plan 21 freeze). */
export const LINE_DOOR_MAX = 3;

/** Candidate rows read per weekly letter before the stretch pick. */
const DOOR_FETCH_LIMIT = 30;

const DOOR_BUCKETS = ["just-opened", "moving", "nearly-knotted"] as const;

/**
 * The spool day's seed entry for the letter, from the same server
 * table the seed job reads (src/jobs/seed-words.ts) — word plus its
 * one-line gloss, as the growth previews render it. Reader languages
 * are tried by primary subtag in order; the shelf is English-only at
 * launch, so English is the final fallback (the app's daily seed is
 * the English shelf for every reader until more shelves land).
 * Null only for an unparsable spool day.
 */
export function seedEntryForSpoolDay(
  spoolDay: string,
  readLanguages: readonly string[],
): SeedWordEntry | null {
  const date = new Date(`${spoolDay}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  const tried = new Set<string>();
  for (const raw of readLanguages) {
    const lang = primaryLanguageSubtag(raw);
    if (lang === "" || tried.has(lang)) continue;
    tried.add(lang);
    const entry = seedEntryForDate(lang, date);
    if (entry) return entry;
  }
  return tried.has("en") ? null : seedEntryForDate("en", date);
}

export type WeeklyDoorCandidate = {
  threadId: string;
  form: string | null;
  hands: number | null;
  bucket: string | null;
};

/**
 * Pick the weekly doors from candidates ordered longest-waiting
 * first: one thread per life stretch (the stored bucket), in the
 * dailyDoors rotation order, at most three — the email twin of the
 * product door pick. Descriptors are text-free by construction:
 * the form survives only through the allowlist (anything else reads
 * as no form), hands are a bare count, and no name or stitch text
 * field exists to carry.
 */
export function pickWeeklyDoors(
  candidates: readonly WeeklyDoorCandidate[],
): LineLetterDoor[] {
  const doors: LineLetterDoor[] = [];
  const used = new Set<string>();
  for (const bucket of DOOR_BUCKETS) {
    const pick = candidates.find(
      (c) => c.bucket === bucket && !used.has(c.threadId),
    );
    if (!pick) continue;
    used.add(pick.threadId);
    doors.push({
      threadId: pick.threadId,
      form: (LINE_DOOR_FORMS as readonly string[]).includes(pick.form ?? "")
        ? pick.form
        : null,
      hands: pick.hands,
    });
    if (doors.length >= LINE_DOOR_MAX) break;
  }
  return doors;
}

/**
 * Weekly door candidates from public tables on the shared pool
 * client (no session GUC in the drain context, so my_hand-based
 * mine-last exclusion is unavailable here; an own-last thread can
 * ride as a door, which costs a true "still open" line at worst).
 * Open and visible only, below the whole-thread stitch cap, in the
 * reader's languages (empty reads every language, the domain rule),
 * opener hand not blocked by the recipient. Longest-waiting first.
 */
async function loadWeeklyDoors(
  sql: Sql,
  input: LifecycleDeliveryInput,
): Promise<LineLetterDoor[]> {
  const primaries = [
    ...new Set(
      input.readLanguages
        .map((lang) => primaryLanguageSubtag(lang))
        .filter((lang) => lang !== ""),
    ),
  ];
  const rows = (await sql`
    SELECT t.id AS thread_id, t.form, t.bucket,
           (SELECT count(DISTINCT s.hand_id)::int FROM stitches s
             WHERE s.thread_id = t.id AND s.hidden_at IS NULL) AS hands
    FROM threads t
    WHERE t.knotted_at IS NULL AND t.hidden_at IS NULL
      AND t.stitch_count < 24
      AND (${primaries.length === 0}
           OR split_part(lower(t.lang), '-', 1) = ANY(${primaries}::text[]))
      AND NOT EXISTS (
        SELECT 1 FROM thread_blocks tb
        WHERE tb.thread_id = t.id AND tb.blocker_id = ${input.userId}
          AND tb.hand_id = t.opener_hand_id)
    ORDER BY t.last_stitch_at ASC, t.id ASC
    LIMIT ${DOOR_FETCH_LIMIT}
  `) as unknown as {
    thread_id: string;
    form: string | null;
    bucket: string | null;
    hands: number | null;
  }[];
  return pickWeeklyDoors(
    rows.map((r) => ({
      threadId: r.thread_id,
      form: r.form,
      hands: r.hands,
      bucket: r.bucket,
    })),
  );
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
        const cadence = weekday === 1 ? "weekly" : "daily";
        // Real sends match the growth previews: the spool day's seed
        // entry (word + gloss) rides every line letter, and weekly
        // letters add up to three described doors. Daily letters
        // carry no doors.
        const seed = seedEntryForSpoolDay(input.spoolDay, input.readLanguages);
        const doors =
          cadence === "weekly" ? await loadWeeklyDoors(sql, input) : [];
        return {
          template: "line-letter",
          cadence,
          lineText: line.text,
          dailyLineId: line.id,
          seedWord: seed?.word ?? null,
          seedGloss: seed?.gloss ?? null,
          ...(doors.length > 0 ? { doors } : {}),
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
