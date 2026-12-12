// Lifecycle letters, simulator surface (plan 21 WP-S, ruling G6).
// Pure helpers only: this module never sends, queues, or imports a
// mailer. It normalises the demo writer's preferences and derives
// the fake outbox — what WP-C *would* have queued for the signed-in
// demo writer — from the snapshot the panel already renders.
// Everything here is disposable with src/sim (D-43).
import {
  DEFAULT_EMAIL_PREFERENCES,
  emailStreamGranted,
  localDate,
} from "@/domain/rules";
import type {
  EmailPreferences,
  LifecycleStream,
  LineCadence,
  LifecycleWindow,
  Notification,
} from "@/domain/types";

/**
 * The frozen template catalogue (plan 21 §Template keys). Subjects
 * are copied here, not imported from WP-B's templates module, so the
 * simulator stays buildable on its own branch; the integrator
 * re-points this map at WP-B's catalogue when both land.
 */
export type SimLetterTemplateKey =
  | "line-letter"
  | "thread-digest"
  | "invite-prompt"
  | "onboarding-door"
  | "onboarding-read"
  | "return-touch"
  | "bound-month"
  | "product-note";

export const SIM_LETTER_SUBJECTS: Record<SimLetterTemplateKey, string> = {
  "line-letter": "today's line.",
  "thread-digest": "a thread you are in moved.",
  "invite-prompt": "you were invited to add a stitch.",
  "onboarding-door": "today's line is still there.",
  "onboarding-read": "there is time to read first.",
  "return-touch": "a thread you are in has moved.",
  "bound-month": "your month, bound.",
  // WP-B owns the real product-note copy; this is a sim placeholder.
  "product-note": "a material change.",
};

export const SIM_LETTER_STREAM_LABELS: Record<LifecycleStream, string> = {
  line: "today's line",
  digest: "thread digest",
  invites: "invite prompt",
  "bound-month": "bound month",
  "product-notes": "product note",
};

/** One fake outbox row: a letter WP-C would have queued, never sent. */
export type SimLetter = {
  /** Deterministic dedupe-shaped id for the demo row. */
  id: string;
  templateKey: SimLetterTemplateKey;
  stream: LifecycleStream;
  subject: string;
  /**
   * The one preview line the demo shows. Text-free by construction:
   * no stitch text, thread title, actor name, or tally ever reaches
   * it. The single exception is the handless daily line head, which
   * may ride the line letter's body only (plan 21 privacy rules).
   */
  bodyLine: string;
  /** Sim-only note on what rides this letter (never mailed). */
  detail: string | null;
  /** The spool day this row's slot belongs to (YYYY-MM-DD). */
  spoolDay: string;
  /** Short slot label, e.g. "today, morning" or "next slot". */
  scheduledLabel: string;
  dedupeKey: string;
};

const SPOOL_DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function isSpoolDay(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = SPOOL_DAY_PATTERN.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function spoolDayParts(spoolDay: string): { year: number; month: number; day: number } {
  const match = SPOOL_DAY_PATTERN.exec(spoolDay);
  return {
    year: Number(match?.[1] ?? 0),
    month: Number(match?.[2] ?? 1),
    day: Number(match?.[3] ?? 1),
  };
}

function formatSpoolDay(year: number, month: number, day: number): string {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${String(year).padStart(4, "0")}-${pad(month)}-${pad(day)}`;
}

/** Shift a YYYY-MM-DD spool day by whole calendar days. */
export function shiftSpoolDay(spoolDay: string, deltaDays: number): string {
  const { year, month, day } = spoolDayParts(spoolDay);
  const date = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatSpoolDay(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

/** The Monday of a spool day's week, or the day itself when it is one. */
export function simMondayOf(spoolDay: string): string {
  const { year, month, day } = spoolDayParts(spoolDay);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const sinceMonday = (weekday + 6) % 7;
  return shiftSpoolDay(spoolDay, -sinceMonday);
}

/** The last calendar day of a spool day's month. */
export function simMonthEnd(spoolDay: string): string {
  const { year, month } = spoolDayParts(spoolDay);
  const date = new Date(Date.UTC(year, month, 0));
  return formatSpoolDay(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

/**
 * Coerce anything claiming to be preferences into a contract-shaped
 * value: unknown cadences read as off, a window never survives an
 * off cadence (the frozen invariant), booleans are strict, and a
 * malformed pause day is dropped rather than stored.
 */
export function normalizeSimEmailPreferences(raw: unknown): EmailPreferences {
  const source = (typeof raw === "object" && raw !== null ? raw : {}) as Record<
    string,
    unknown
  >;
  const cadenceRaw = source.lineCadence;
  const lineCadence: LineCadence =
    cadenceRaw === "weekly" || cadenceRaw === "daily" ? cadenceRaw : "off";
  const windowRaw = source.lineWindow;
  const lineWindow: LifecycleWindow | null =
    lineCadence !== "off" && (windowRaw === "morning" || windowRaw === "evening")
      ? windowRaw
      : null;
  return {
    lineCadence,
    lineWindow,
    digest: source.digest === true,
    invites: source.invites === true,
    boundMonth: source.boundMonth === true,
    productNotes: source.productNotes === true,
    pausedUntil: isSpoolDay(source.pausedUntil) ? source.pausedUntil : null,
  };
}

/** Pause is not withdrawal: consent stands, sends simply defer. */
export function isSimPaused(prefs: EmailPreferences, todaySpoolDay: string): boolean {
  return prefs.pausedUntil !== null && prefs.pausedUntil >= todaySpoolDay;
}

/** "Pause letters for a month": today plus thirty local spool days. */
export function simPauseUntilDate(nowIso: string): string {
  const parsed = Date.parse(nowIso);
  const today = Number.isFinite(parsed) ? localDate(nowIso) : localDate(new Date().toISOString());
  return shiftSpoolDay(today, 30);
}

export type SimLetterSource = {
  prefs: EmailPreferences;
  notifications: readonly Notification[];
  /** Today's line head words, or null when the client carries none. */
  dailyLineText: string | null;
  keptDates: readonly string[];
  /** The local spool day the demo clock sits on (YYYY-MM-DD). */
  todaySpoolDay: string;
};

/**
 * Derive the fake outbox for the signed-in demo writer: the rows
 * WP-C would enqueue, coalesced to at most one per spool day with
 * the line letter winning the slot and later streams rolling to
 * the next slot (plan 21). Moderation bell rows never mail, invite
 * rows ride their own 48h prompt instead of the digest, and a day
 * already kept earns no line letter. Onboarding and return touches
 * need claim-age and capacity machinery the sim does not model, and
 * a product note needs a material change, so neither is derived.
 */
export function simLettersFor(source: SimLetterSource): SimLetter[] {
  const prefs = normalizeSimEmailPreferences(source.prefs);
  const today = source.todaySpoolDay;
  if (!isSpoolDay(today) || isSimPaused(prefs, today)) return [];

  const takenDays = new Set<string>();
  const letters: SimLetter[] = [];
  const takeSlot = (requestedDay: string): string => {
    let spoolDay = requestedDay;
    while (takenDays.has(spoolDay)) spoolDay = shiftSpoolDay(spoolDay, 1);
    takenDays.add(spoolDay);
    return spoolDay;
  };
  const windowSuffix = (spoolDay: string): string =>
    prefs.lineWindow !== null ? `${spoolDay === today ? "today" : "that day"}, ${prefs.lineWindow}` : "next slot";

  // Today's line letter (line stream). Weekly rides Mondays only;
  // a day already kept is never nudged.
  if (emailStreamGranted(prefs, "line") && !source.keptDates.includes(today)) {
    const monday = simMondayOf(today);
    const requestedDay =
      prefs.lineCadence === "daily"
        ? today
        : monday >= today
          ? monday
          : shiftSpoolDay(monday, 7);
    const spoolDay = takeSlot(requestedDay);
    const head = source.dailyLineText?.trim();
    letters.push({
      id: `sim-letter:line-letter:${spoolDay}`,
      templateKey: "line-letter",
      stream: "line",
      subject: SIM_LETTER_SUBJECTS["line-letter"],
      bodyLine: head ? head : "today's line is ready in the app.",
      detail: prefs.lineCadence === "weekly" ? "monday's line, weekly." : null,
      spoolDay,
      scheduledLabel:
        spoolDay !== requestedDay
          ? "next slot"
          : prefs.lineCadence === "weekly" && spoolDay !== today
            ? `mondays${prefs.lineWindow !== null ? `, ${prefs.lineWindow}` : ""}`
            : windowSuffix(spoolDay),
      dedupeKey: `sim:line-letter:${spoolDay}`,
    });
  }

  // Thread digest (digest stream): unseen stitched/knotted bell
  // rows, coalesced text-free. The stored lead and actor are dropped
  // by construction — only the bell kind is read.
  if (emailStreamGranted(prefs, "digest")) {
    let knotted = false;
    let moved = false;
    for (const notice of source.notifications) {
      if (notice.read) continue;
      if (notice.kind === "knotted") {
        knotted = true;
        moved = true;
      } else if (notice.kind === "stitched") {
        moved = true;
      }
    }
    if (moved) {
      const spoolDay = takeSlot(today);
      letters.push({
        id: `sim-letter:thread-digest:${spoolDay}`,
        templateKey: "thread-digest",
        stream: "digest",
        subject: SIM_LETTER_SUBJECTS["thread-digest"],
        bodyLine: knotted
          ? "a thread you are in was knotted."
          : "a thread you are in moved since you left it.",
        detail: knotted ? "knotted rides here, once." : "up to three lines ride here.",
        spoolDay,
        scheduledLabel: spoolDay === today ? windowSuffix(spoolDay) : "next slot",
        dedupeKey: `sim:thread-digest:${spoolDay}`,
      });
    }
  }

  // Invite prompt (invites stream): one text-free prompt per unseen
  // invitation. The inviter is never named in the demo letter.
  if (emailStreamGranted(prefs, "invites")) {
    const invited = source.notifications.some(
      (notice) => !notice.read && notice.kind === "invited",
    );
    if (invited) {
      const spoolDay = takeSlot(today);
      letters.push({
        id: `sim-letter:invite-prompt:${spoolDay}`,
        templateKey: "invite-prompt",
        stream: "invites",
        subject: SIM_LETTER_SUBJECTS["invite-prompt"],
        bodyLine: "someone invited you to add a stitch.",
        detail: "once, after 48 hours unvisited.",
        spoolDay,
        scheduledLabel: spoolDay === today ? "after 48 hours" : "next slot",
        dedupeKey: `sim:invite-prompt:${spoolDay}`,
      });
    }
  }

  // Bound month (bound-month stream): a month with a kept day earns
  // its note at month end, as a link back to /me in the real letter.
  if (emailStreamGranted(prefs, "bound-month")) {
    const monthPrefix = today.slice(0, 7);
    const keptThisMonth = source.keptDates.some((day) => day.startsWith(monthPrefix));
    if (keptThisMonth) {
      const requestedDay = simMonthEnd(today);
      const spoolDay = takeSlot(requestedDay);
      letters.push({
        id: `sim-letter:bound-month:${spoolDay}`,
        templateKey: "bound-month",
        stream: "bound-month",
        subject: SIM_LETTER_SUBJECTS["bound-month"],
        bodyLine: "your month, bound. only you can open it.",
        detail: null,
        spoolDay,
        scheduledLabel: spoolDay === requestedDay ? "month end" : "next slot",
        dedupeKey: `sim:bound-month:${spoolDay}`,
      });
    }
  }

  return letters;
}

/** The all-off defaults, as a fresh copy (never the shared constant). */
export function simDefaultEmailPreferences(): EmailPreferences {
  return { ...DEFAULT_EMAIL_PREFERENCES };
}
