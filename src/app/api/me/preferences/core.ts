import type { Sql } from "postgres";
import { z } from "zod";
import { StitchedError } from "@/data/errors";
import {
  LIFECYCLE_STREAMS,
  emailStreamGranted,
} from "@/domain/rules";
import type { EmailPreferences, LifecycleStream } from "@/domain/types";
import { setWriterGuc } from "@/lib/auth/require-writer";
import {
  getPreferences,
  setPreferences,
  type ConsentSource,
} from "@/lib/email/consent";
import { emailHmacFor, resolveEmailHmacKey } from "@/lib/email/suppression";
import { trackAggregate } from "@/lib/analytics";

// Preference-centre server core (plan 21 WP-D, D-54). The HTTP route
// (route.ts) and the re-homed Server Actions (src/data/actions.ts,
// WP-A interim arms) both land here so one implementation owns:
// strict validation, the session-derived writer (callers resolve it
// through requireWriter first; no writer id is ever accepted from a
// caller), ledger diffs routed only through WP-A setPreferences, and
// the single allowed analytics event. Preference writes never send
// mail and never read the lifecycle switches: the centre works with
// LIFECYCLE_EMAIL_ENABLED unset (G2).

export type PreferenceWriterRef = {
  userId: string;
  sessionTokenHash: string;
};

/** Sources this surface stamps. Withdrawal sources
 * ("unsubscribe-link" / "one-click") are WP-F's alone and a client
 * can never forge them here. */
export type PreferenceSaveSource = Extract<
  ConsentSource,
  "claim" | "preference-centre"
>;

/** Analytics kinds emitted on a save (WP-G allowlist). One event per
 * changed stream, plus a pause kind. Values are stream names or the
 * pause outcome; no writer, address, or count ever rides along. */
export type PreferenceChangeKind = LifecycleStream | "pause";

export class PreferenceValidationError extends Error {
  readonly field: string;
  constructor(field: string, message: string) {
    super(message);
    this.name = "PreferenceValidationError";
    this.field = field;
  }
}

const preferencesSchema = z.object({
  lineCadence: z.enum(["off", "weekly", "daily"]),
  lineWindow: z
    .enum(["morning", "evening"])
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  digest: z.boolean(),
  invites: z.boolean(),
  boundMonth: z.boolean(),
  productNotes: z.boolean(),
  pausedUntil: z
    .union([z.string(), z.null()])
    .optional()
    .transform((value) => value ?? null),
});

function isRealCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Strictly parse one preferences value off the wire. Every field is
 * type-checked; a line cadence on without a chosen window is refused
 * (G1: the writer chooses, nothing is preselected or guessed), and a
 * cadence off normalises the window away exactly as the ledger does.
 * Throws PreferenceValidationError before anything is written.
 */
export function parseEmailPreferences(raw: unknown): EmailPreferences {
  const parsed = preferencesSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path.join(".") ?? "prefs";
    throw new PreferenceValidationError(path, `invalid preferences at ${path}.`);
  }
  const next: EmailPreferences = {
    lineCadence: parsed.data.lineCadence,
    lineWindow:
      parsed.data.lineCadence === "off" ? null : parsed.data.lineWindow,
    digest: parsed.data.digest,
    invites: parsed.data.invites,
    boundMonth: parsed.data.boundMonth,
    productNotes: parsed.data.productNotes,
    pausedUntil: parsed.data.pausedUntil,
  };
  if (next.lineCadence !== "off" && next.lineWindow === null) {
    throw new PreferenceValidationError(
      "lineWindow",
      "a line cadence needs a chosen morning or evening window.",
    );
  }
  if (
    next.pausedUntil !== null &&
    !isRealCalendarDate(next.pausedUntil)
  ) {
    throw new PreferenceValidationError(
      "pausedUntil",
      "pausedUntil must be a YYYY-MM-DD calendar date or null.",
    );
  }
  return next;
}

/** Parse a save body: `{ prefs, source? }` or a bare preferences
 * object. `source` defaults to the preference centre and only
 * "claim" may substitute (the claim-screen offer, WP-D). */
export function parsePreferenceSaveBody(raw: unknown): {
  prefs: EmailPreferences;
  source: PreferenceSaveSource;
} {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new PreferenceValidationError("prefs", "a preferences object is required.");
  }
  const body = raw as Record<string, unknown>;
  const prefsRaw = "prefs" in body ? body.prefs : raw;
  const prefs = parseEmailPreferences(prefsRaw);
  const source = body.source ?? "preference-centre";
  if (source !== "claim" && source !== "preference-centre") {
    throw new PreferenceValidationError(
      "source",
      "source must be claim or preference-centre.",
    );
  }
  return { prefs, source };
}

/** The ledger locale: the primary subtag of the first language the
 * caller offered, defaulting to English. Never a full tag, never a
 * writer-supplied free string. */
export function localeFromAcceptLanguage(
  header: string | null | undefined,
): string {
  const first = header?.split(",")[0]?.split(";")[0]?.trim() ?? "";
  const primary = first.split("-")[0]?.trim().toLowerCase() ?? "";
  return /^[a-z]{2,3}$/.test(primary) ? primary : "en";
}

/** Which sentinels a save changed, in stream order, pause last. A
 * line-window change while granted counts as the line stream (the
 * ledger closes and reopens that row). */
export function preferenceChangeKinds(
  before: EmailPreferences,
  after: EmailPreferences,
): PreferenceChangeKind[] {
  const kinds: PreferenceChangeKind[] = [];
  for (const stream of LIFECYCLE_STREAMS) {
    const was = emailStreamGranted(before, stream);
    const is = emailStreamGranted(after, stream);
    const windowChanged =
      stream === "line" &&
      was &&
      is &&
      before.lineWindow !== after.lineWindow;
    if (was !== is || windowChanged) {
      kinds.push(stream);
    }
  }
  if (before.pausedUntil !== after.pausedUntil) {
    // Integrator seam: WP-G's allowlist carries one pause kind for
    // both directions (six kinds total: five streams + "pause").
    kinds.push("pause");
  }
  return kinds;
}

function needsGrantHmac(
  before: EmailPreferences,
  next: EmailPreferences,
): boolean {
  for (const stream of LIFECYCLE_STREAMS) {
    const was = emailStreamGranted(before, stream);
    const is = emailStreamGranted(next, stream);
    if (is && (!was || (stream === "line" && before.lineWindow !== next.lineWindow))) {
      return true;
    }
  }
  return false;
}

/**
 * The grant HMAC for one writer, resolved inside the caller's
 * transaction through the my_email definer (D-04; the address itself
 * never leaves SQL). A stale session falls back to any HMAC already
 * on the ledger; a first-ever grant on a stale session returns null
 * and the caller refuses rather than storing a blank (WP-A rule).
 */
export async function resolveGrantHmacForWriter(
  sql: Sql,
  writer: PreferenceWriterRef,
): Promise<string | null> {
  return sql.begin(async (tx) => {
    await setWriterGuc(tx, writer.sessionTokenHash);
    const rows = await tx<{ my_email: string | null }[]>`
      select restricted.my_email() as my_email
    `;
    const email = rows[0]?.my_email ?? null;
    if (email) {
      return emailHmacFor(email, resolveEmailHmacKey());
    }
    const prior = await tx<{ email_hmac: string }[]>`
      select email_hmac from email_consents
      where user_id = ${writer.userId}
      order by granted_at desc
      limit 1
    `;
    return prior[0]?.email_hmac ?? null;
  });
}

export type PreferenceCoreDeps = {
  sql: Sql;
  now?: () => Date;
  /** Sec-GPC opt-out for the analytics emission. */
  secGpc?: boolean;
  /** Analytics sink (tests inject a capture; default is the shared
   * PostHog aggregate path, best-effort). */
  track?: (kind: PreferenceChangeKind) => Promise<void>;
  /** Grant-HMAC resolver (tests inject one; default is the definer
   * path above). */
  resolveEmailHmac?: (
    sql: Sql,
    writer: PreferenceWriterRef,
  ) => Promise<string | null>;
};

async function defaultTrack(
  kind: PreferenceChangeKind,
  secGpc: boolean | undefined,
): Promise<void> {
  // WP-G's allowlist carries preference_changed {kind} with exactly
  // these six kinds (integrator seam); the caller below still swallows
  // any analytics failure so a save can never fail on tracking.
  await trackAggregate("preference_changed", { kind }, { secGpc });
}

/** The writer's current preferences (own-account row, session-derived). */
export async function readPreferences(
  deps: Pick<PreferenceCoreDeps, "sql">,
  userId: string,
): Promise<EmailPreferences> {
  return getPreferences({ sql: deps.sql }, userId);
}

/**
 * Validate, diff through WP-A setPreferences (the only writer of
 * both stores), then emit one preference_changed aggregate per
 * changed stream. Analytics is best-effort: a failed or not-yet-
 * allowlisted emission never fails the save that already committed.
 */
export async function writePreferences(
  deps: PreferenceCoreDeps,
  writer: PreferenceWriterRef,
  rawNext: unknown,
  meta: { source: PreferenceSaveSource; locale: string },
): Promise<EmailPreferences> {
  if (meta.source !== "claim" && meta.source !== "preference-centre") {
    throw new PreferenceValidationError(
      "source",
      "source must be claim or preference-centre.",
    );
  }
  const next = parseEmailPreferences(rawNext);
  const before = await getPreferences({ sql: deps.sql }, writer.userId);
  let emailHmac = "";
  if (needsGrantHmac(before, next)) {
    const resolve = deps.resolveEmailHmac ?? resolveGrantHmacForWriter;
    const resolved = await resolve(deps.sql, writer);
    if (!resolved) {
      throw new StitchedError("not-allowed");
    }
    emailHmac = resolved;
  }
  const at = deps.now?.() ?? new Date();
  const saved = await setPreferences(
    { sql: deps.sql, now: deps.now },
    writer.userId,
    next,
    { source: meta.source, locale: meta.locale, emailHmac, at },
  );
  const track = deps.track ?? ((kind) => defaultTrack(kind, deps.secGpc));
  for (const kind of preferenceChangeKinds(before, saved)) {
    try {
      await track(kind);
    } catch {
      // Aggregates never fail a committed preference save.
    }
  }
  return saved;
}
