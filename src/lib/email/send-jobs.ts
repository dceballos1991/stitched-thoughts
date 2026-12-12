import { createHash } from "node:crypto";
import postgres, { type Sql } from "postgres";
import type {
  EmailPreferences,
  LifecycleStream,
  LifecycleWindow,
} from "@/domain/types";
import { getDatabaseUrlOrThrow, getDbClientFromEnv } from "@/db/client";
import type { JobStats } from "@/jobs/run-job";
import {
  getEnv,
  lifecycleEnabledOf,
  lifecycleFromOf,
  lifecycleStreamEnabledOf,
  type Env,
} from "@/lib/env";
import { captureServerError } from "@/lib/observability";
import { truncateToMinute } from "@/lib/time";
import { insertEmailLog } from "./log";
import { readStreamPauseTriggers } from "./webhook-health";
import {
  canonicalEmail,
  computeEmailHmac,
  domainOf,
  isDisposableDomain,
  isSuppressed,
  resolveEmailHmacKey,
} from "./suppression";

// Lifecycle send jobs (plan 21 WP-C, D-54, rulings G2–G4). Two entry
// points: enqueueLifecycleMail (the daily cron's fan-out) selects due
// per-writer windows in each writer's claimed timezone (D-16/D-26) and
// inserts email_send_queue rows; drainLifecycleMail (the daily/hourly
// cron plus the after() opportunistic kick) delivers due rows under the
// one-mail-per-writer-per-local-spool-day hard cap with the line letter
// winning the slot. Both are recorded no-ops while
// LIFECYCLE_EMAIL_ENABLED is unset (G2): no row is enqueued and no
// provider call is made, while the consent ledger and preference centre
// (WP-A/WP-D) keep working. Transactional mail is untouched.
//
// Timezone and spool reads: app_runtime holds no SELECT grant on
// writer_profiles.timezone or users.email (S24), and daily_spool is
// RLS-scoped to the session-derived writer. The jobs therefore work
// one writer per transaction — set_config with that writer's latest
// live session token, then restricted.my_timezone() inside the tx
// (pattern recorded per plan 21 §Schema; see build-notes). The
// timezone value never leaves the transaction: no payload, log line,
// audit row, or stat key carries it (D-26).
//
// Delivery is a seam (deps.deliver): rendering, the lifecycle From /
// Reply-To / RFC 8058 headers, the permanent-vs-transient bounce split,
// and the email_log handoff belong to WP-B's mailer. The cron routes
// wire WP-B through lifecycle-delivery.ts (integrator seam); the
// unwired refusal below remains only as a loud default for direct
// callers. Timezone-free counts only ever reach job_runs stats
// (assertCountsOnly in run-job).

export type LifecycleEnqueueDeps = {
  sql?: Sql;
  /** Owner/migration connection (integrator seam): resolves claimed
   * timezone + spool reads for writers with no live session — the
   * dormant writers return touches target. Cron routes pass it from
   * DATABASE_MIGRATION_URL when configured; absent, the session-tx
   * path alone runs and sessionless writers count as noSession. */
  ownerSql?: Sql;
  now?: () => Date;
  env?: Env;
  /** WP-E digest queue builder; absent ⇒ digest rows are skipped
   * (counted) until the integrator wires it. Called inside the
   * per-writer transaction with that tx. */
  buildDigestRows?: (input: {
    sql: Sql;
    userId: string;
    spoolDay: string;
    scheduledFor: Date;
    readLanguages: string[];
  }) => Promise<number>;
};

export type LifecycleDeliveryInput = {
  queueId: string;
  userId: string;
  stream: LifecycleStream;
  templateKey: string;
  dedupeKey: string;
  /** Local spool day (writer timezone) the row was scheduled for. */
  spoolDay: string;
  scheduledFor: Date;
  readLanguages: string[];
  /** Resolved recipient address (canonicalised by the drain). The
   * seam must never log it; WP-B's mailer owns the provider call and
   * the email_log handoff and returns the outcome. */
  to: string;
  emailHmac: string;
  from: string;
  replyTo: string;
  postalAddress: string;
};

export type LifecycleDeliveryOutcome =
  | { outcome: "sent"; providerId: string }
  | { outcome: "failed" }
  | { outcome: "suppressed" };

export type LifecycleDelivery = (
  input: LifecycleDeliveryInput,
) => Promise<LifecycleDeliveryOutcome>;

export type LifecycleDrainDeps = {
  sql?: Sql;
  /** Owner/migration connection (integrator seam): see enqueue. Also
   * resolves recipient addresses when my_email()'s recent-auth rule
   * cannot (any session older than ten minutes). */
  ownerSql?: Sql;
  now?: () => Date;
  env?: Env;
  deliver?: LifecycleDelivery;
  /** EMAIL_HMAC_KEY override (tests). */
  hmacKey?: string;
  /** Recipient resolution override (tests / integrator ADR wiring).
   * The default resolves my_email() inside the writer's session tx. */
  resolveRecipientEmail?: (
    sql: Sql,
    userId: string,
    nowIso: string,
  ) => Promise<string | null>;
  /** Due-row batch cap per drain run. */
  batchLimit?: number;
  captureError?: (thrown: unknown, code: string) => void;
};

const DEFAULT_BATCH_LIMIT = 50;
/** Soft-failure retries after the first attempt: +1h, +6h, +24h, then
 * the queue row is terminally failed (growth plan deliverability). */
const RETRY_BACKOFF_MS = [3_600_000, 21_600_000, 86_400_000];
const MAX_ATTEMPTS = RETRY_BACKOFF_MS.length + 1;

/** Favicon of the house style: minute-truncated ISO for timestamptz. */
function minuteIso(at: Date): string {
  return truncateToMinute(at).toISOString();
}

function getSql(sql?: Sql): Sql {
  return sql ?? getDbClientFromEnv().sql;
}

function inc(stats: JobStats, key: string, by = 1): void {
  stats[key] = (stats[key] ?? 0) + by;
}

// ---------------------------------------------------------------------
// Claimed-timezone wall-clock helpers (pure; no tz value is logged).

type WallParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

const partsFormatterCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = partsFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    partsFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

export function wallPartsAt(timeZone: string, instant: Date): WallParts {
  const parts = partsFormatter(timeZone).formatToParts(instant);
  const get = (type: string): number =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour") % 24,
    minute: get("minute"),
    second: get("second"),
  };
}

function tzOffsetMs(timeZone: string, instant: Date): number {
  const parts = wallPartsAt(timeZone, instant);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const truncated = Math.floor(instant.getTime() / 1000) * 1000;
  return asUtc - truncated;
}

/**
 * The instant whose wall clock in `timeZone` is exactly the given local
 * time, or null when that wall time does not exist (DST spring-forward
 * gap — the caller skips the day, never double-sends). Ambiguous
 * fall-back wall times resolve to the iteration's first match; the
 * queue dedupe key makes a second send for the day impossible.
 */
export function instantForWall(
  timeZone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): Date | null {
  const guessUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  let instant = guessUtc - tzOffsetMs(timeZone, new Date(guessUtc));
  instant = guessUtc - tzOffsetMs(timeZone, new Date(instant));
  const parts = wallPartsAt(timeZone, new Date(instant));
  if (
    parts.year !== year ||
    parts.month !== month ||
    parts.day !== day ||
    parts.hour !== hour ||
    parts.minute !== minute
  ) {
    return null;
  }
  return new Date(instant);
}

export function localDateOf(timeZone: string, instant: Date): string {
  const parts = wallPartsAt(timeZone, instant);
  return formatDate(parts.year, parts.month, parts.day);
}

export function formatDate(year: number, month: number, day: number): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(day)}`;
}

export function parseDate(dateStr: string): { year: number; month: number; day: number } {
  const [year, month, day] = dateStr.split("-").map(Number);
  return { year: year ?? 0, month: month ?? 0, day: day ?? 0 };
}

export function addDaysToDate(dateStr: string, days: number): string {
  const { year, month, day } = parseDate(dateStr);
  const shifted = new Date(Date.UTC(year, month - 1, day) + days * 86_400_000);
  return formatDate(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
  );
}

/** Whole days from `from` to `to` (both YYYY-MM-DD local spool days). */
export function diffLocalDays(from: string, to: string): number {
  const a = parseDate(from);
  const b = parseDate(to);
  return Math.round(
    (Date.UTC(b.year, b.month - 1, b.day) -
      Date.UTC(a.year, a.month - 1, a.day)) /
      86_400_000,
  );
}

/** 0 = Sunday … 6 = Saturday for a YYYY-MM-DD local date. */
export function weekdayOfDate(dateStr: string): number {
  const { year, month, day } = parseDate(dateStr);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/** Deterministic ±20-minute hash jitter for one writer/stream/day. */
export function jitterMinutes(seedKey: string): number {
  const digest = createHash("sha256").update(seedKey, "utf8").digest();
  return (digest[0] ?? 0) % 41 - 20;
}

const WINDOW_BASE_HOUR: Record<LifecycleWindow, number> = {
  morning: 8,
  evening: 20,
};

/**
 * The scheduled instant for one writer-local date and window:
 * morning 08:00 / evening 19:00–21:00-safe 20:00, hash-jittered
 * ±20 minutes. Null when the wall time falls in a DST gap.
 */
export function slotInstantFor(
  timeZone: string,
  dateStr: string,
  window: LifecycleWindow,
  seedKey: string,
): Date | null {
  const { year, month, day } = parseDate(dateStr);
  const totalMinutes = WINDOW_BASE_HOUR[window] * 60 + jitterMinutes(seedKey);
  const baseHour = Math.floor(totalMinutes / 60);
  return instantForWall(timeZone, year, month, day, baseHour, totalMinutes % 60);
}

/**
 * Quiet-hours clamp (21:00–07:00 writer-local defers, never bursts):
 * instants inside quiet hours move to the next 08:00 slot (jittered);
 * instants outside pass unchanged. DST-gap slots retry the next day.
 */
export function quietClampInstant(
  timeZone: string,
  instant: Date,
  seedKey: string,
): { instant: Date; deferred: boolean } {
  const parts = wallPartsAt(timeZone, instant);
  if (parts.hour >= 7 && parts.hour < 21) {
    return { instant, deferred: false };
  }
  let dateStr = formatDate(parts.year, parts.month, parts.day);
  if (parts.hour >= 21) {
    dateStr = addDaysToDate(dateStr, 1);
  }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const slot = slotInstantFor(timeZone, dateStr, "morning", `${seedKey}:quiet`);
    if (slot) {
      return { instant: slot, deferred: true };
    }
    dateStr = addDaysToDate(dateStr, 1);
  }
  return { instant, deferred: true };
}

/** 90/180-day sunset (growth plan): effective cadence + stop flag. */
export function sunsetFor(
  cadence: EmailPreferences["lineCadence"],
  daysAbsent: number,
): { cadence: EmailPreferences["lineCadence"]; stopped: boolean } {
  if (daysAbsent >= 180) {
    return { cadence: "off", stopped: true };
  }
  if (daysAbsent >= 90 && cadence === "daily") {
    return { cadence: "weekly", stopped: false };
  }
  return { cadence, stopped: false };
}

// ---------------------------------------------------------------------
// Per-writer session transactions (S24 pattern; see header).

async function latestLiveSessionToken(
  sql: Sql,
  userId: string,
): Promise<string | null> {
  const rows = await sql<{ token: string }[]>`
    SELECT token FROM "session"
    WHERE user_id = ${userId} AND expires_at > now()
    ORDER BY created_at DESC
    LIMIT 1
  `;
  return rows[0]?.token ?? null;
}

/**
 * Run `work` inside one transaction whose session GUC names `userId`
 * (that writer's latest live session). Returns null when the writer
 * has no live session — the own-row definers and the RLS-scoped spool
 * cannot answer without one (counted as `noSession` by callers).
 */
async function withWriterSession<T>(
  sql: Sql,
  userId: string,
  nowIso: string,
  work: (tx: Sql) => Promise<T>,
): Promise<T | null> {
  const token = await latestLiveSessionToken(sql, userId);
  if (!token) {
    return null;
  }
  const result = await sql.begin(async (tx) => {
    const txSql = tx as unknown as Sql;
    await txSql`
      SELECT set_config('app.session_token_hash', ${token}, true)
    `;
    return work(txSql);
  });
  return result as T;
}

async function writerTimezone(
  sql: Sql,
  userId: string,
  nowIso: string,
  work: (tx: Sql, timeZone: string) => Promise<void>,
  ownerSql?: Sql,
): Promise<boolean> {
  const ran = await withWriterSession(sql, userId, nowIso, async (tx) => {
    const rows = await tx<{ tz: string | null }[]>`
      SELECT restricted.my_timezone() AS tz
    `;
    const timeZone = rows[0]?.tz ?? null;
    if (!timeZone) {
      return false;
    }
    // Validate the IANA name before any wall-clock math (throws on junk).
    wallPartsAt(timeZone, new Date());
    await work(tx, timeZone);
    return true;
  });
  if (ran === true) {
    return true;
  }
  if (ran === false || !ownerSql) {
    // A live session with no timezone answers false on either path;
    // without an owner connection sessionless writers stay skipped.
    return false;
  }
  // Integrator seam: no live session (dormant writer). The owner
  // connection reads the claimed timezone directly and runs the same
  // work in its own transaction (owner bypasses the own-row RLS;
  // the timezone still never leaves the transaction).
  const tzRows = await ownerSql<{ timezone: string | null }[]>`
    SELECT timezone FROM writer_profiles WHERE user_id = ${userId}
  `;
  const timeZone = tzRows[0]?.timezone ?? null;
  if (!timeZone) {
    return false;
  }
  wallPartsAt(timeZone, new Date());
  await ownerSql.begin(async (tx) => {
    await work(tx as unknown as Sql, timeZone);
  });
  return true;
}

type EnqueueWriterRow = {
  user_id: string;
  line_cadence: string;
  line_window: string | null;
  digest: boolean;
  invites: boolean;
  bound_month: boolean;
  product_notes: boolean;
  paused_until: string | null;
  created_at: Date | string;
  read_languages: string[] | null;
};

type QueueInsert = {
  userId: string;
  stream: LifecycleStream;
  templateKey: string;
  dedupeKey: string;
  scheduledFor: Date;
};

async function tryInsertQueue(sql: Sql, row: QueueInsert, at: Date): Promise<boolean> {
  const inserted = await sql<{ id: string }[]>`
    INSERT INTO email_send_queue (
      user_id, stream, template_key, dedupe_key, scheduled_for, status,
      attempts, created_at
    ) VALUES (
      ${row.userId}, ${row.stream}, ${row.templateKey}, ${row.dedupeKey},
      ${minuteIso(row.scheduledFor)}, 'queued', 0, ${minuteIso(at)}
    )
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id
  `;
  return inserted.length > 0;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function toPreferences(row: EnqueueWriterRow): EmailPreferences {
  return {
    lineCadence:
      row.line_cadence === "weekly" || row.line_cadence === "daily"
        ? row.line_cadence
        : "off",
    lineWindow:
      row.line_window === "morning" || row.line_window === "evening"
        ? row.line_window
        : null,
    digest: row.digest === true,
    invites: row.invites === true,
    boundMonth: row.bound_month === true,
    productNotes: row.product_notes === true,
    pausedUntil: row.paused_until ?? null,
  };
}

/**
 * The daily enqueue fan-out (G4): for every opted-in writer, evaluate
 * the candidate local spool days (yesterday/today/tomorrow in the
 * claimed timezone — yesterday catches a missed cron day for the
 * dated streams) and insert due queue rows. Idempotent by dedupe key,
 * so repeated runs and overlapping candidates never double-enqueue.
 * Scheduled instants may be in the future; the drain only sends due
 * rows. Master switch off ⇒ recorded no-op (zero stats).
 */
export async function enqueueLifecycleMail(
  deps: LifecycleEnqueueDeps = {},
): Promise<JobStats> {
  const env = deps.env ?? getEnv();
  const stats: JobStats = {};
  if (!lifecycleEnabledOf(env)) {
    return stats;
  }
  const sql = getSql(deps.sql);
  const now = truncateToMinute(deps.now?.() ?? new Date());
  const nowIso = minuteIso(now);
  const lineWindowDefault: LifecycleWindow = "morning";

  let after: string | null = null;
  for (;;) {
    const writers = (await sql<EnqueueWriterRow[]>`
      SELECT ep.user_id, ep.line_cadence, ep.line_window, ep.digest,
             ep.invites, ep.bound_month, ep.product_notes, ep.paused_until,
             wp.created_at, wp.read_languages
      FROM email_preferences ep
      JOIN writer_profiles wp ON wp.user_id = ep.user_id
      WHERE wp.status = 'active'
        AND (ep.line_cadence <> 'off' OR ep.digest OR ep.invites
             OR ep.bound_month OR ep.product_notes)
        AND ( ${after}::text IS NULL OR ep.user_id > ${after} )
      ORDER BY ep.user_id
      LIMIT 500
    `) as unknown as EnqueueWriterRow[];
    if (writers.length === 0) {
      break;
    }
    after = writers[writers.length - 1]?.user_id ?? after;

    for (const writer of writers) {
      inc(stats, "writersSeen");
      const prefs = toPreferences(writer);
      const userId = writer.user_id;
      let ran = false;
      try {
        ran = await writerTimezone(sql, userId, nowIso, async (tx, timeZone) => {
        const openConsents = await tx<{ stream: string; email_hmac: string }[]>`
          SELECT stream, email_hmac FROM email_consents
          WHERE user_id = ${userId} AND withdrawn_at IS NULL
        `;
        const hmacByStream = new Map(
          openConsents.map((row) => [row.stream, row.email_hmac] as const),
        );
        const claimLocalDate = localDateOf(timeZone, toDate(writer.created_at));
        const todayLocal = localDateOf(timeZone, now);
        const tomorrowLocal = localDateOf(
          timeZone,
          new Date(now.getTime() + 36 * 3_600_000),
        );
        const candidates = [
          ...new Set([
            addDaysToDate(todayLocal, -1),
            todayLocal,
            tomorrowLocal,
          ]),
        ];

        const spool = await tx<{ max_date: string | null }[]>`
          SELECT (max(local_date))::text AS max_date
          FROM daily_spool WHERE user_id = ${userId}
        `;
        const lastKept = spool[0]?.max_date ?? null;
        const keptOn = async (dateStr: string): Promise<boolean> => {
          const rows = await tx<{ present: boolean }[]>`
            SELECT EXISTS (
              SELECT 1 FROM daily_spool
              WHERE user_id = ${userId} AND local_date = ${dateStr}::date
            ) AS present
          `;
          return rows[0]?.present ?? false;
        };

        const windowFor = (streamWindow: LifecycleWindow | null): LifecycleWindow =>
          streamWindow ?? lineWindowDefault;

        for (const dateStr of candidates) {
          if (prefs.pausedUntil && dateStr <= prefs.pausedUntil) {
            inc(stats, "pausedSkip");
            continue;
          }
          const absentBase = lastKept ?? claimLocalDate;
          const daysAbsent = Math.max(0, diffLocalDays(absentBase, dateStr));
          const sunset = sunsetFor(prefs.lineCadence, daysAbsent);
          if (sunset.stopped) {
            inc(stats, "sunsetStop");
            continue;
          }
          if (sunset.cadence !== prefs.lineCadence) {
            inc(stats, "sunsetWeekly");
          }
          const seedFor = (templateKey: string): string =>
            `${userId}:${templateKey}:${dateStr}`;

          // Today's Line letter (line stream; onboarding rides it below).
          const hmacLine = hmacByStream.get("line");
          if (
            prefs.lineCadence !== "off" &&
            lifecycleStreamEnabledOf(env, "line")
          ) {
            if (!hmacLine) {
              inc(stats, "consentMissing");
            } else {
              const dueToday =
                dateStr === todayLocal || dateStr === tomorrowLocal;
              const dueWeekly =
                sunset.cadence === "weekly" && weekdayOfDate(dateStr) === 1;
              const dueDaily = sunset.cadence === "daily";
              if (dueToday && (dueDaily || dueWeekly)) {
                if (await keptOn(dateStr)) {
                  inc(stats, "keptTodaySkip");
                } else {
                  const slot = slotInstantFor(
                    timeZone,
                    dateStr,
                    windowFor(prefs.lineWindow),
                    seedFor("line-letter"),
                  );
                  if (!slot) {
                    inc(stats, "dstSkip");
                  } else if (
                    await tryInsertQueue(
                      tx,
                      {
                        userId,
                        stream: "line",
                        templateKey: "line-letter",
                        dedupeKey: `lifecycle:line-letter:${hmacLine}:${dateStr}`,
                        scheduledFor: slot,
                      },
                      now,
                    )
                  ) {
                    inc(stats, "lineQueued");
                  }
                }
              }
            }
          }

          // Onboarding letters (claim-relative; unpublished only).
          if (
            hmacLine &&
            lifecycleStreamEnabledOf(env, "line") &&
            lastKept === null
          ) {
            const probes: { days: number; key: string; stat: string }[] = [
              { days: 2, key: "onboarding-door", stat: "onboardingQueued" },
              { days: 7, key: "onboarding-read", stat: "onboardingQueued" },
            ];
            for (const probe of probes) {
              if (addDaysToDate(claimLocalDate, probe.days) !== dateStr) {
                continue;
              }
              const slot = slotInstantFor(
                timeZone,
                dateStr,
                windowFor(prefs.lineWindow),
                seedFor(probe.key),
              );
              if (!slot) {
                inc(stats, "dstSkip");
              } else if (
                await tryInsertQueue(
                  tx,
                  {
                    userId,
                    stream: "line",
                    templateKey: probe.key,
                    dedupeKey: `lifecycle:${probe.key}:${hmacLine}:${dateStr}`,
                    scheduledFor: slot,
                  },
                  now,
                )
              ) {
                inc(stats, probe.stat);
              }
            }
          }

          // Thread-moved digest (WP-E builds the rows; weekly Sunday
          // batch, or daily-morning for daily-line writers).
          if (prefs.digest && lifecycleStreamEnabledOf(env, "digest")) {
            if (!hmacByStream.get("digest")) {
              inc(stats, "consentMissing");
            } else {
              const digestDue =
                weekdayOfDate(dateStr) === 0 || sunset.cadence === "daily";
              if (digestDue) {
                if (deps.buildDigestRows) {
                  const window: LifecycleWindow =
                    weekdayOfDate(dateStr) === 0 && sunset.cadence !== "daily"
                      ? "evening"
                      : windowFor(prefs.lineWindow);
                  const slot = slotInstantFor(
                    timeZone,
                    dateStr,
                    window,
                    seedFor("thread-digest"),
                  );
                  if (!slot) {
                    inc(stats, "dstSkip");
                  } else {
                    try {
                      const built = await deps.buildDigestRows({
                        sql: tx,
                        userId,
                        spoolDay: dateStr,
                        scheduledFor: slot,
                        readLanguages: writer.read_languages ?? [],
                      });
                      inc(stats, "digestRows", built);
                    } catch {
                      inc(stats, "digestErrors");
                    }
                  }
                } else {
                  inc(stats, "digestSeamMissing");
                }
              }
            }
          }

          // Return touches ride digest consent (frozen stream map):
          // day 14 factual, day 30 downgrade — capacity-gated on an
          // unseen bell move, then silence.
          const hmacDigest = hmacByStream.get("digest");
          if (
            prefs.digest &&
            hmacDigest &&
            lifecycleStreamEnabledOf(env, "digest")
          ) {
            const touches = [
              { days: 14, scope: "d14" },
              { days: 30, scope: "d30" },
            ];
            for (const touch of touches) {
              if (addDaysToDate(claimLocalDate, touch.days) !== dateStr) {
                continue;
              }
              const bell = await tx<{ present: boolean }[]>`
                SELECT EXISTS (
                  SELECT 1 FROM notifications
                  WHERE recipient_id = ${userId} AND read_at IS NULL
                    AND kind IN ('stitched', 'knotted')
                ) AS present
              `;
              if (!(bell[0]?.present ?? false)) {
                continue;
              }
              const slot = slotInstantFor(
                timeZone,
                dateStr,
                windowFor(prefs.lineWindow),
                seedFor("return-touch"),
              );
              if (!slot) {
                inc(stats, "dstSkip");
              } else if (
                await tryInsertQueue(
                  tx,
                  {
                    userId,
                    stream: "digest",
                    templateKey: "return-touch",
                    dedupeKey: `lifecycle:return-touch:${touch.scope}:${hmacDigest}:${dateStr}`,
                    scheduledFor: slot,
                  },
                  now,
                )
              ) {
                inc(stats, "returnQueued");
              }
            }
          }

          // Bound month: on local day 1, when the previous month held a
          // kept day. Link-only letter (WP-B template); nothing queued
          // for kept-only threads beyond the writer's own month.
          const hmacBound = hmacByStream.get("bound-month");
          if (
            prefs.boundMonth &&
            lifecycleStreamEnabledOf(env, "bound-month")
          ) {
            if (!hmacBound) {
              inc(stats, "consentMissing");
            } else {
              const { day } = parseDate(dateStr);
              if (day === 1) {
                const monthStart = dateStr;
                const prevMonthKey = addDaysToDate(monthStart, -1).slice(0, 7);
                const prevFirst = `${prevMonthKey}-01`;
                if (await keptInRange(tx, userId, prevFirst, monthStart)) {
                  const slot = slotInstantFor(
                    timeZone,
                    dateStr,
                    windowFor(prefs.lineWindow),
                    seedFor("bound-month"),
                  );
                  if (!slot) {
                    inc(stats, "dstSkip");
                  } else if (
                    await tryInsertQueue(
                      tx,
                      {
                        userId,
                        stream: "bound-month",
                        templateKey: "bound-month",
                        dedupeKey: `lifecycle:bound-month:${hmacBound}:${prevMonthKey}`,
                        scheduledFor: slot,
                      },
                      now,
                    )
                  ) {
                    inc(stats, "boundQueued");
                  }
                }
              }
            }
          }
        }

        // Invite prompts: one per invited thread, 48h unvisited
        // (unread invited bell row at least 48h old), never repeated
        // (dedupe key carries the thread id).
        const hmacInvites = hmacByStream.get("invites");
        const inviteSunset = sunsetFor(
          prefs.lineCadence,
          Math.max(0, diffLocalDays(lastKept ?? claimLocalDate, todayLocal)),
        );
        if (
          prefs.invites &&
          lifecycleStreamEnabledOf(env, "invites") &&
          !inviteSunset.stopped &&
          !(prefs.pausedUntil && todayLocal <= prefs.pausedUntil)
        ) {
          if (!hmacInvites) {
            inc(stats, "consentMissing");
          } else {
            const due = await tx<{ thread_id: string; created_at: Date | string }[]>`
              SELECT thread_id, created_at FROM notifications
              WHERE recipient_id = ${userId} AND kind = 'invited'
                AND read_at IS NULL
                AND created_at <= (${minuteIso(new Date(now.getTime() - 48 * 3_600_000))})::timestamptz
              ORDER BY created_at ASC
              LIMIT 20
            `;
            for (const row of due) {
              const base = toDate(row.created_at);
              const clamped = quietClampInstant(
                timeZone,
                base.getTime() > now.getTime() ? base : now,
                `${userId}:invite-prompt:${row.thread_id}`,
              );
              if (clamped.deferred) {
                inc(stats, "quietDeferred");
              }
              if (
                await tryInsertQueue(
                  tx,
                  {
                    userId,
                    stream: "invites",
                    templateKey: "invite-prompt",
                    dedupeKey: `lifecycle:invite-prompt:${hmacInvites}:${row.thread_id}`,
                    scheduledFor: clamped.instant,
                  },
                  now,
                )
              ) {
                inc(stats, "inviteQueued");
              }
            }
          }
        }
        }, deps.ownerSql);
      } catch {
        // Invalid stored timezone or a vanished writer mid-tx: skip
        // this writer; the daily rerun retries from the beginning.
        inc(stats, "invalidTz");
        continue;
      }
      if (!ran) {
        inc(stats, "noSession");
      }
    }
    if (writers.length < 500) {
      break;
    }
  }
  return stats;
}

async function keptInRange(
  tx: Sql,
  userId: string,
  fromDate: string,
  toDateExclusive: string,
): Promise<boolean> {
  const rows = await tx<{ present: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM daily_spool
      WHERE user_id = ${userId}
        AND local_date >= ${fromDate}::date
        AND local_date < ${toDateExclusive}::date
    ) AS present
  `;
  return rows[0]?.present ?? false;
}

type DueQueueRow = {
  id: string;
  user_id: string;
  stream: LifecycleStream;
  template_key: string;
  dedupe_key: string;
  scheduled_for: Date | string;
  attempts: number;
};

/** Default recipient resolution, called with the drain's per-writer
 * transaction: my_email() on that tx (recent-auth in SQL — only a
 * session under ten minutes old answers, so a cron drain almost
 * always falls through). It must not open its own session tx: the
 * passed tx already carries the session GUC on the session path and
 * cannot nest a begin (integrator seam; WP-C's tests stubbed this).
 * Integrator seam: when the session path cannot answer and an owner
 * connection is wired, the address resolves directly on it
 * (cron/operator surface only; previews hold no owner URL and the
 * master switch stays off there). The address never leaves the
 * drain call. */
export async function defaultResolveRecipientEmail(
  sql: Sql,
  userId: string,
  nowIso: string,
  ownerSql?: Sql,
): Promise<string | null> {
  void nowIso;
  let resolved: string | null = null;
  try {
    // A failed definer call poisons the caller's transaction
    // (postgres.js aborts the tx), so only call my_email() when the
    // session GUC names a session the recent-auth rule will accept —
    // checked with plain selects that cannot poison the tx.
    const tokRows = await sql<{ token: string | null }[]>`
      SELECT current_setting('app.session_token_hash', true) AS token
    `;
    const token = tokRows[0]?.token ?? null;
    if (token) {
      const freshRows = await sql<{ fresh: boolean }[]>`
        SELECT (created_at > now() - interval '10 minutes') AS fresh
        FROM "session"
        WHERE token = ${token} AND expires_at > now()
      `;
      if (freshRows[0]?.fresh === true) {
        const rows = await sql<{ my_email: string | null }[]>`
          SELECT restricted.my_email() AS my_email
        `;
        resolved = rows[0]?.my_email ?? null;
      }
    }
  } catch {
    resolved = null;
  }
  if (resolved === null && ownerSql) {
    const rows = await ownerSql<{ email: string | null }[]>`
      SELECT email FROM "user" WHERE id = ${userId}
    `;
    resolved = rows[0]?.email ?? null;
  }
  return resolved;
}

/** Dedicated owner/migration client for the cron fallback paths, or
 * null when DATABASE_MIGRATION_URL is unset (previews, local sim). */
export function ownerSqlFromEnv(env: Env = getEnv()): Sql | null {
  const url = env.DATABASE_MIGRATION_URL?.trim();
  if (!url) {
    return null;
  }
  return postgres(url, {
    prepare: false,
    max: 1,
    connect_timeout: 10,
    idle_timeout: 20,
  });
}

/**
 * The delivery seam's default: WP-B's mailer is not wired yet, so the
 * cron routes deliver through this refusal — rows stay queued, counts
 * say `deliveryUnwired`, and nothing reaches a provider. The
 * integrator replaces it with WP-B's lifecycle mailer (one line in
 * each cron route; see build-notes).
 */
export const unwiredLifecycleDelivery: LifecycleDelivery = async () => {
  throw new Error("lifecycle delivery is not wired (WP-B pending).");
};

function nextSlotAfter(
  timeZone: string,
  dateStr: string,
  window: LifecycleWindow,
  seedKey: string,
): Date | null {
  let candidate = dateStr;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const slot = slotInstantFor(timeZone, candidate, window, `${seedKey}:defer`);
    if (slot) {
      return slot;
    }
    candidate = addDaysToDate(candidate, 1);
  }
  return null;
}

/**
 * Deliver due queue rows (the lifecycle-send cron and the after()
 * kick): line-stream rows first (line wins the day's slot), then by
 * scheduled time. Per row, re-checks run in order — per-stream kill
 * switch, live consent, pause, the one-per-day cap (sent rows this
 * local day, in-batch sends included; capped rows roll to the next
 * slot), suppression (HMAC, plan-12 shape into email_log) — then the
 * delivery seam sends. Soft failures retry +1h/+6h/+24h before the
 * row is terminally failed. Master off ⇒ zero stats, no provider
 * calls; missing Reply-To or postal address (G3) ⇒ refusal logged
 * code-only, rows stay queued, nothing sends.
 */
export async function drainLifecycleMail(
  deps: LifecycleDrainDeps = {},
): Promise<JobStats> {
  const env = deps.env ?? getEnv();
  const stats: JobStats = {};
  if (!lifecycleEnabledOf(env)) {
    return stats;
  }
  const sql = getSql(deps.sql);
  const now = truncateToMinute(deps.now?.() ?? new Date());
  const nowIso = minuteIso(now);
  const capture =
    deps.captureError ??
    ((thrown: unknown, code: string) =>
      captureServerError(thrown, { job: "lifecycle-send", code }));

  const due = await sql<DueQueueRow[]>`
    SELECT id, user_id, stream, template_key, dedupe_key, scheduled_for, attempts
    FROM email_send_queue
    WHERE status = 'queued' AND scheduled_for <= ${nowIso}::timestamptz
    ORDER BY (CASE WHEN stream = 'line' THEN 0 ELSE 1 END),
             scheduled_for ASC, id ASC
    LIMIT ${deps.batchLimit ?? DEFAULT_BATCH_LIMIT}
  `;
  inc(stats, "dueSeen", due.length);
  if (due.length === 0) {
    return stats;
  }

  const replyTo = env.LIFECYCLE_REPLY_TO?.trim() ?? "";
  const postalAddress = env.LIFECYCLE_POSTAL_ADDRESS?.trim() ?? "";
  if (!replyTo || !postalAddress) {
    capture(
      new Error("lifecycle identity incomplete"),
      "lifecycle-identity-missing",
    );
    inc(stats, "refusedIdentity", due.length);
    return stats;
  }

  // Deliverability brakes (WP-H): streams breaching the 7-day
  // complaint / hard-bounce / unsubscribe rates pause this drain —
  // rows stay queued (counted), transactional mail is never paused.
  // A failed counter read is captured code-only and does not block
  // the drain (the cron run still records the run).
  const pausedStreams = new Set<LifecycleStream>();
  try {
    const triggers = await readStreamPauseTriggers(sql, now);
    for (const trigger of triggers) {
      if (trigger.paused) {
        pausedStreams.add(trigger.stream);
      }
    }
    if (pausedStreams.size > 0) {
      inc(stats, "pausedStreams", pausedStreams.size);
    }
  } catch (thrown) {
    capture(thrown, "lifecycle-pause-read-failed");
  }

  const deliver = deps.deliver ?? unwiredLifecycleDelivery;
  const sentTodayLocal = new Set<string>();
  let capturedThrow = false;

  for (const row of due) {
    const userId = row.user_id;
    if (pausedStreams.has(row.stream)) {
      inc(stats, "streamPaused");
      continue;
    }
    if (!lifecycleStreamEnabledOf(env, row.stream)) {
      await sql`
        UPDATE email_send_queue SET status = 'skipped'
        WHERE id = ${row.id} AND status = 'queued'
      `;
      inc(stats, "streamOff");
      continue;
    }

    const state = {
      outcome: "deferred" as "sent" | "deferred" | "skipped",
      processed: false,
    };
    const ran = await writerTimezone(sql, userId, nowIso, async (tx, timeZone) => {
      state.processed = true;
      const consent = await tx<{ present: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM email_consents
          WHERE user_id = ${userId} AND stream = ${row.stream}
            AND withdrawn_at IS NULL
        ) AS present
      `;
      if (!(consent[0]?.present ?? false)) {
        await tx`
          UPDATE email_send_queue SET status = 'skipped'
          WHERE id = ${row.id} AND status = 'queued'
        `;
        state.outcome = "skipped";
        return;
      }

      const todayLocal = localDateOf(timeZone, now);
      const prefsRows = await tx<{
        line_window: string | null;
        paused_until: string | null;
        read_languages: string[] | null;
      }[]>`
        SELECT ep.line_window, ep.paused_until, wp.read_languages
        FROM email_preferences ep
        JOIN writer_profiles wp ON wp.user_id = ep.user_id
        WHERE ep.user_id = ${userId}
        LIMIT 1
      `;
      const prefsRow = prefsRows[0];
      const window: LifecycleWindow =
        prefsRow?.line_window === "evening" ? "evening" : "morning";
      const seedKey = `${userId}:${row.template_key}:${todayLocal}`;

      if (prefsRow?.paused_until && todayLocal <= prefsRow.paused_until) {
        const resume = nextSlotAfter(
          timeZone,
          addDaysToDate(prefsRow.paused_until, 1),
          window,
          seedKey,
        );
        if (resume) {
          await tx`
            UPDATE email_send_queue
            SET scheduled_for = ${minuteIso(resume)}
            WHERE id = ${row.id} AND status = 'queued'
          `;
        }
        state.outcome = "deferred";
        return;
      }

      const alreadySentToday =
        sentTodayLocal.has(userId) ||
        (await sentOnLocalDay(tx, userId, timeZone, todayLocal, now));
      if (alreadySentToday) {
        const nextSlot = nextSlotAfter(
          timeZone,
          addDaysToDate(todayLocal, 1),
          window,
          seedKey,
        );
        if (nextSlot) {
          await tx`
            UPDATE email_send_queue
            SET scheduled_for = ${minuteIso(nextSlot)}
            WHERE id = ${row.id} AND status = 'queued'
          `;
        }
        state.outcome = "deferred";
        return;
      }

      const to = deps.resolveRecipientEmail
        ? await deps.resolveRecipientEmail(tx, userId, nowIso)
        : await defaultResolveRecipientEmail(tx, userId, nowIso, deps.ownerSql);
      if (!to) {
        state.outcome = "deferred";
        return;
      }
      const emailHmac = computeEmailHmac(
        canonicalEmail(to),
        resolveEmailHmacKey(deps.hmacKey),
      );
      if (
        (await isSuppressed(emailHmac, tx)) ||
        isDisposableDomain(domainOf(to))
      ) {
        await insertEmailLog(
          tx,
          {
            templateKey: row.template_key,
            dedupeKey: row.dedupe_key,
            emailHmac,
            status: "suppressed",
            attempts: 1,
            providerId: null,
          },
          now,
        );
        await tx`
          UPDATE email_send_queue
          SET status = 'suppressed', attempts = ${row.attempts + 1}
          WHERE id = ${row.id} AND status = 'queued'
        `;
        state.outcome = "skipped";
        inc(stats, "suppressed");
        return;
      }

      let result: LifecycleDeliveryOutcome;
      try {
        result = await deliver({
          queueId: row.id,
          userId,
          stream: row.stream,
          templateKey: row.template_key,
          dedupeKey: row.dedupe_key,
          spoolDay: todayLocal,
          scheduledFor: toDate(row.scheduled_for),
          readLanguages: prefsRow?.read_languages ?? [],
          to: canonicalEmail(to),
          emailHmac,
          from: lifecycleFromOf(env),
          replyTo,
          postalAddress,
        });
      } catch (thrown) {
        if (!capturedThrow) {
          capturedThrow = true;
          capture(thrown, "lifecycle-delivery-threw");
        }
        result = { outcome: "failed" };
      }

      if (result.outcome === "sent") {
        await tx`
          UPDATE email_send_queue
          SET status = 'sent', provider_id = ${result.providerId},
              attempts = ${row.attempts + 1}, sent_at = ${nowIso}
          WHERE id = ${row.id} AND status = 'queued'
        `;
        sentTodayLocal.add(userId);
        state.outcome = "sent";
        return;
      }
      if (result.outcome === "suppressed") {
        await tx`
          UPDATE email_send_queue
          SET status = 'suppressed', attempts = ${row.attempts + 1}
          WHERE id = ${row.id} AND status = 'queued'
        `;
        state.outcome = "skipped";
        inc(stats, "suppressed");
        return;
      }
      // Soft failure: backoff +1h/+6h/+24h, then terminal failed.
      const attempts = row.attempts + 1;
      if (attempts >= MAX_ATTEMPTS) {
        await tx`
          UPDATE email_send_queue
          SET status = 'failed', attempts = ${attempts}
          WHERE id = ${row.id} AND status = 'queued'
        `;
      } else {
        const backoff = RETRY_BACKOFF_MS[attempts - 1] ?? RETRY_BACKOFF_MS[0];
        const retryAt = new Date(now.getTime() + (backoff ?? 3_600_000));
        await tx`
          UPDATE email_send_queue
          SET attempts = ${attempts}, scheduled_for = ${minuteIso(retryAt)}
          WHERE id = ${row.id} AND status = 'queued'
        `;
      }
      state.outcome = "deferred";
    }, deps.ownerSql).catch(() => false);
    if (!ran || !state.processed) {
      // No live writer session (or a vanished row mid-tx): the row
      // stays queued for a later drain.
      inc(stats, "noSession");
      inc(stats, "deferred");
      continue;
    }

    if (state.outcome === "sent") {
      inc(stats, "sent");
    } else if (state.outcome === "skipped") {
      inc(stats, "skipped");
    } else {
      inc(stats, "deferred");
    }
  }
  return stats;
}

async function sentOnLocalDay(
  tx: Sql,
  userId: string,
  timeZone: string,
  todayLocal: string,
  now: Date,
): Promise<boolean> {
  const since = minuteIso(new Date(now.getTime() - 2 * 86_400_000));
  const rows = await tx<{ sent_at: Date | string | null }[]>`
    SELECT sent_at FROM email_send_queue
    WHERE user_id = ${userId} AND status = 'sent'
      AND sent_at >= ${since}::timestamptz
    ORDER BY sent_at DESC
    LIMIT 10
  `;
  for (const row of rows) {
    if (row.sent_at && localDateOf(timeZone, toDate(row.sent_at)) === todayLocal) {
      return true;
    }
  }
  return false;
}

/**
 * Best-effort after() wake-up for the drain (G4 opportunistic drain),
 * mirroring plan 20's kickAiReview: advisory lock on a dedicated
 * connection, drain, unlock. The durable queue plus the daily cron
 * remain the mechanism; this only shortens latency on returning
 * traffic. Outside a request scope the kick is skipped silently.
 * Integrator: call from normal-traffic routes (see build-notes).
 */
export async function kickLifecycleDrain(
  deps: LifecycleDrainDeps = {},
): Promise<void> {
  // Master off (the default) makes the kick a pure env check, so the
  // poll route can call it on every request without opening a
  // connection or taking the advisory lock (integrator seam).
  try {
    if (!lifecycleEnabledOf(deps.env ?? getEnv())) {
      return;
    }
  } catch {
    return;
  }
  try {
    const { after } = await import("next/server");
    after(async () => {
      const sql = deps.sql ?? null;
      let client: Sql | null = sql;
      let ownerClient: Sql | null = deps.ownerSql ?? null;
      try {
        if (!client) {
          client = postgres(getDatabaseUrlOrThrow(), {
            prepare: false,
            max: 1,
            connect_timeout: 10,
            idle_timeout: 20,
          });
        }
        if (!ownerClient) {
          ownerClient = ownerSqlFromEnv(deps.env ?? getEnv());
        }
        const locks = (await client`
          SELECT pg_try_advisory_lock(hashtext('lifecycle-send')) AS locked
        `) as unknown as { locked: boolean }[];
        if (!locks[0]?.locked) {
          return;
        }
        try {
          await drainLifecycleMail({ ...deps, sql: client, ownerSql: ownerClient ?? undefined });
        } finally {
          await client`
            SELECT pg_advisory_unlock(hashtext('lifecycle-send'))
          `.catch(() => undefined);
        }
      } catch (thrown) {
        (deps.captureError ??
          ((error: unknown, code: string) =>
            captureServerError(error, { job: "lifecycle-send", code })))(
          thrown,
          "lifecycle-kick-failed",
        );
      } finally {
        if (!sql && client) {
          await client.end({ timeout: 1 }).catch(() => undefined);
        }
        if (!deps.ownerSql && ownerClient) {
          await ownerClient.end({ timeout: 1 }).catch(() => undefined);
        }
      }
    });
  } catch {
    // No request scope: cron alone carries the queue.
  }
}


