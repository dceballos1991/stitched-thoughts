import { createHmac, timingSafeEqual } from "node:crypto";
import type { Sql } from "postgres";
import type {
  EmailPreferences,
  LifecycleStream,
  LifecycleWindow,
  SignupLetters,
} from "@/domain/types";
import {
  DEFAULT_EMAIL_PREFERENCES,
  LIFECYCLE_STREAMS,
  emailStreamGranted,
} from "@/domain/rules";
import { getDbClientFromEnv } from "@/db/client";
import { setWriterGuc } from "@/lib/auth/require-writer";
import { getEnv } from "@/lib/env";
import { truncateToMinute } from "@/lib/time";
import {
  normalizeCountryCode,
  type ResolvedSignupDefault,
} from "./signup-region";
import { emailHmacFor, resolveEmailHmacKey } from "./suppression";

// Lifecycle consent ledger + preferences (plan 21 WP-A, D-54). The
// ledger is the legal record: append-only rows, at most one open row
// per (writer, stream) enforced by a partial unique index, no DELETE
// grant for app_runtime (0007). Preferences mirror the ledger through
// setPreferences — the single writer — so the two can never diverge:
// every change streams through grant/withdraw here.
//
// Rows carry the plan-12 email HMAC, never the address and never a
// writer id beside consent copy. Callers resolve the HMAC through
// plan 12's computeEmailHmac (actions resolve the address itself
// through the my_email definer, D-04). Timestamps are
// minute-truncated at write (R8) and CHECKed in SQL.

export type ConsentSource =
  | "claim"
  | "signup"
  | "preference-centre"
  | "unsubscribe-link"
  | "one-click";

/**
 * Free-form grant metadata stamped on the ledger row (jsonb,
 * nullable). Signup grants carry the claim-screen boxes plus
 * how the weekly default was presented (see
 * `signupConsentMetadata`), so consent that arrived through a
 * pre-checked box can be told apart from one a writer actively
 * ticked.
 */
export type ConsentMetadata = Record<string, unknown>;

/** Copy version stamped on every grant (frozen in plan 21). */
export const CONSENT_COPY_VERSION = "lifecycle-v1";

export type ConsentEvent = {
  stream: LifecycleStream;
  granted: boolean;
  source: ConsentSource;
  copyVersion: string;
  locale: string;
  window: LifecycleWindow | null;
  metadata: ConsentMetadata | null;
  at: string;
};

/**
 * The metadata a signup grant stamps (G1 amended 2026-12-12,
 * W13 same day): which claim-screen boxes were submitted, plus
 * `defaultChecked` — whether the weekly box started pre-checked
 * for this visitor — and its `regionBasis` (the resolution in
 * `signup-region.ts`: "ip" from the Vercel country header,
 * "timezone" from the browser fallback, "unknown" when neither
 * signal existed). `country` rides along on the ip basis only
 * (normalised code; never a raw IP). An EU/EEA/UK/CH writer who
 * ticks the box themselves therefore records
 * `defaultChecked: false` even with `weekly: true`, so their
 * consent reads as actively given without rewriting history.
 * Omitting `region` stamps the safe unknown default.
 */
export function signupConsentMetadata(
  letters: SignupLetters,
  region?: ResolvedSignupDefault & { country?: string | null },
): ConsentMetadata {
  const weekly = letters.weekly === true;
  const daily = letters.daily === true;
  const country = normalizeCountryCode(region?.country);
  return {
    signup: true,
    defaultChecked: region?.defaultChecked === true,
    regionBasis: region?.regionBasis ?? "unknown",
    ...(country !== null ? { country } : {}),
    weekly,
    daily,
  };
}

export interface ConsentDeps {
  /** postgres.js client; defaults to the shared env client. */
  sql?: Sql;
  /** Clock override (tests); defaults to the wall clock. */
  now?: () => Date;
}

type ConsentRow = {
  stream: string;
  source: string;
  copy_version: string;
  locale: string;
  window: string | null;
  metadata: ConsentMetadata | string | null;
  granted_at: Date | string;
  withdrawn_at: Date | string | null;
  withdrawn_source?: string | null;
};

function metadataFromRow(
  value: ConsentMetadata | string | null | undefined,
): ConsentMetadata | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as ConsentMetadata)
        : null;
    } catch {
      return null;
    }
  }
  return value;
}

type PreferenceRow = {
  line_cadence: string;
  line_window: string | null;
  digest: boolean;
  invites: boolean;
  bound_month: boolean;
  product_notes: boolean;
  paused_until: string | null;
};

function getSql(deps: ConsentDeps): Sql {
  return deps.sql ?? getDbClientFromEnv().sql;
}

function nowOf(deps: ConsentDeps): Date {
  return truncateToMinute(deps.now?.() ?? new Date());
}

function minuteIso(at: Date): string {
  return truncateToMinute(at).toISOString();
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function eventFromRow(
  row: ConsentRow,
  granted: boolean,
): ConsentEvent {
  return {
    stream: row.stream as LifecycleStream,
    granted,
    source: row.source as ConsentSource,
    copyVersion: row.copy_version,
    locale: row.locale,
    window: (row.window as LifecycleWindow | null) ?? null,
    metadata: metadataFromRow(row.metadata),
    at: minuteIso(toDate(granted ? row.granted_at : (row.withdrawn_at ?? row.granted_at))),
  };
}

async function openRow(
  sql: Sql,
  userId: string,
  stream: LifecycleStream,
): Promise<ConsentRow | null> {
  const rows = await sql<ConsentRow[]>`
    SELECT stream, source, copy_version, locale, "window", metadata, granted_at, withdrawn_at
    FROM email_consents
    WHERE user_id = ${userId} AND stream = ${stream} AND withdrawn_at IS NULL
    LIMIT 1
  `;
  return rows[0] ?? null;
}

/**
 * Grant one stream. Idempotent: an already-open row is returned
 * unchanged (the partial unique index also backstops a racing
 * insert). The window is recorded for the line stream only.
 */
export async function grantConsent(
  deps: ConsentDeps,
  input: {
    userId: string;
    emailHmac: string;
    stream: LifecycleStream;
    source: ConsentSource;
    locale: string;
    window?: LifecycleWindow | null;
    metadata?: ConsentMetadata | null;
    at?: Date;
  },
): Promise<ConsentEvent> {
  const sql = getSql(deps);
  const at = input.at ? truncateToMinute(input.at) : nowOf(deps);
  const existing = await openRow(sql, input.userId, input.stream);
  if (existing) {
    return eventFromRow(existing, true);
  }
  const window = input.stream === "line" ? (input.window ?? null) : null;
  const metadataJson =
    input.metadata === null || input.metadata === undefined
      ? null
      : JSON.stringify(input.metadata);
  const inserted = await sql<ConsentRow[]>`
    INSERT INTO email_consents (
      user_id, stream, email_hmac, source, copy_version, locale, "window",
      metadata, granted_at
    ) VALUES (
      ${input.userId}, ${input.stream}, ${input.emailHmac}, ${input.source},
      ${CONSENT_COPY_VERSION}, ${input.locale}, ${window},
      ${metadataJson}::jsonb, ${minuteIso(at)}
    )
    ON CONFLICT (user_id, stream) WHERE withdrawn_at IS NULL DO NOTHING
    RETURNING stream, source, copy_version, locale, "window", metadata, granted_at, withdrawn_at
  `;
  if (inserted[0]) {
    return eventFromRow(inserted[0], true);
  }
  // A concurrent grant won the partial-unique race; return its row.
  const raced = await openRow(sql, input.userId, input.stream);
  if (!raced) {
    throw new Error("consent grant lost its race and no open row exists.");
  }
  return eventFromRow(raced, true);
}

/**
 * Withdraw one stream by stamping the open row's withdrawn_at.
 * Returns false when nothing was open (already withdrawn) so replayed
 * one-clicks read as no-op successes (WP-F).
 */
export async function withdrawConsent(
  deps: ConsentDeps,
  input: {
    userId: string;
    stream: LifecycleStream;
    source: Extract<
      ConsentSource,
      "unsubscribe-link" | "one-click" | "preference-centre"
    >;
    at?: Date;
  },
): Promise<boolean> {
  const sql = getSql(deps);
  const at = input.at ? truncateToMinute(input.at) : nowOf(deps);
  const updated = await sql<ConsentRow[]>`
    UPDATE email_consents
    SET withdrawn_at = ${minuteIso(at)}, withdrawn_source = ${input.source}
    WHERE user_id = ${input.userId}
      AND stream = ${input.stream}
      AND withdrawn_at IS NULL
    RETURNING stream, source, copy_version, locale, "window", metadata, granted_at, withdrawn_at, withdrawn_source
  `;
  return updated.length > 0;
}

/** True when an open consent row exists for this writer and stream. */
export async function readConsent(
  deps: ConsentDeps,
  userId: string,
  stream: LifecycleStream,
): Promise<boolean> {
  const sql = getSql(deps);
  return (await openRow(sql, userId, stream)) !== null;
}

/** The writer's preferences, or the all-off defaults when no row exists. */
export async function getPreferences(
  deps: ConsentDeps,
  userId: string,
): Promise<EmailPreferences> {
  const sql = getSql(deps);
  const rows = await sql<PreferenceRow[]>`
    SELECT line_cadence, line_window, digest, invites, bound_month,
           product_notes, paused_until
    FROM email_preferences
    WHERE user_id = ${userId}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) {
    return { ...DEFAULT_EMAIL_PREFERENCES };
  }
  return {
    lineCadence: (row.line_cadence as EmailPreferences["lineCadence"]) ?? "off",
    lineWindow: (row.line_window as LifecycleWindow | null) ?? null,
    digest: row.digest === true,
    invites: row.invites === true,
    boundMonth: row.bound_month === true,
    productNotes: row.product_notes === true,
    pausedUntil: row.paused_until ?? null,
  };
}

function normalizePreferences(next: EmailPreferences): EmailPreferences {
  const cadence =
    next.lineCadence === "weekly" || next.lineCadence === "daily"
      ? next.lineCadence
      : "off";
  return {
    lineCadence: cadence,
    lineWindow:
      cadence === "off"
        ? null
        : next.lineWindow === "evening" || next.lineWindow === "morning"
          ? next.lineWindow
          : null,
    digest: next.digest === true,
    invites: next.invites === true,
    boundMonth: next.boundMonth === true,
    productNotes: next.productNotes === true,
    pausedUntil:
      typeof next.pausedUntil === "string" && /^\d{4}-\d{2}-\d{2}$/.test(next.pausedUntil)
        ? next.pausedUntil
        : null,
  };
}

/**
 * The single writer for both stores: diffs `next` against the current
 * preferences, routing every stream change through the ledger
 * (grant/withdraw), then upserts the preference row. A line-window
 * change while granted closes and reopens the line row so the ledger
 * records the window that was consented to. Pause-only changes touch
 * no ledger row. `meta.emailHmac` is required only when a grant is
 * actually inserted; callers pass it unconditionally (plan 12 HMAC).
 */
export async function setPreferences(
  deps: ConsentDeps,
  userId: string,
  nextRaw: EmailPreferences,
  meta: {
    source: ConsentSource;
    locale: string;
    emailHmac: string;
    metadata?: ConsentMetadata | null;
    at?: Date;
  },
): Promise<EmailPreferences> {
  const sql = getSql(deps);
  const at = meta.at ? truncateToMinute(meta.at) : nowOf(deps);
  const next = normalizePreferences(nextRaw);
  const current = await getPreferences(deps, userId);

  for (const stream of LIFECYCLE_STREAMS) {
    const was = emailStreamGranted(current, stream);
    const is = emailStreamGranted(next, stream);
    const windowChanged =
      stream === "line" &&
      was &&
      is &&
      current.lineWindow !== next.lineWindow;
    if (is && (!was || windowChanged)) {
      if (windowChanged) {
        await withdrawConsent(deps, {
          userId,
          stream,
          source:
            meta.source === "claim" || meta.source === "signup"
              ? "preference-centre"
              : meta.source,
          at,
        });
      }
      await grantConsent(deps, {
        userId,
        emailHmac: meta.emailHmac,
        stream,
        source: meta.source,
        locale: meta.locale,
        window: stream === "line" ? next.lineWindow : null,
        metadata: meta.metadata ?? null,
        at,
      });
    } else if (!is && was) {
      await withdrawConsent(deps, {
        userId,
        stream,
        source:
          meta.source === "claim" || meta.source === "signup"
            ? "preference-centre"
            : meta.source,
        at,
      });
    }
  }

  await sql`
    INSERT INTO email_preferences (
      user_id, line_cadence, line_window, digest, invites, bound_month,
      product_notes, paused_until, updated_at
    ) VALUES (
      ${userId}, ${next.lineCadence}, ${next.lineWindow}, ${next.digest},
      ${next.invites}, ${next.boundMonth}, ${next.productNotes},
      ${next.pausedUntil}, ${minuteIso(at)}
    )
    ON CONFLICT (user_id) DO UPDATE SET
      line_cadence = EXCLUDED.line_cadence,
      line_window = EXCLUDED.line_window,
      digest = EXCLUDED.digest,
      invites = EXCLUDED.invites,
      bound_month = EXCLUDED.bound_month,
      product_notes = EXCLUDED.product_notes,
      paused_until = EXCLUDED.paused_until,
      updated_at = EXCLUDED.updated_at
  `;
  return next;
}

export type GrantWriterRef = {
  userId: string;
  sessionTokenHash: string;
};

/**
 * The grant HMAC for one writer, resolved inside the caller's
 * transaction through the my_email definer (D-04; the address
 * itself never leaves SQL). A stale session falls back to any
 * HMAC already on the ledger; a first-ever grant on a stale
 * session returns null and the caller refuses rather than
 * storing a blank (WP-A rule). Moved here from the preference
 * centre core so the claim action resolves signup HMACs through
 * the same single path (core re-exports it).
 */
export async function resolveGrantHmacForWriter(
  sql: Sql,
  writer: GrantWriterRef,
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

/** Resolve the unsubscribe-token secret: explicit value (tests) or env. */
export function resolveLifecycleTokenSecret(explicit?: string): string {
  const key = explicit?.trim() || getEnv().LIFECYCLE_TOKEN_SECRET?.trim();
  if (!key) {
    throw new Error(
      "LIFECYCLE_TOKEN_SECRET is required. Set it in your environment (see .env.example).",
    );
  }
  return key;
}

/**
 * Stateless per-stream unsubscribe token: HMAC over the writer id and
 * stream under the token secret, domain-separated by version. Carries
 * no writer id in clear and no expiry — withdrawal is idempotent, so
 * a replayed token is a no-op success rather than a dead link.
 */
export function mintUnsubscribeToken(
  userId: string,
  stream: LifecycleStream,
  secret: string,
): string {
  return createHmac("sha256", secret)
    .update(`lifecycle-unsub:v1:${userId}:${stream}`, "utf8")
    .digest("hex");
}

/** Constant-time verification; malformed tokens are simply false. */
export function verifyUnsubscribeToken(
  token: string,
  userId: string,
  stream: LifecycleStream,
  secret: string,
): boolean {
  const expected = mintUnsubscribeToken(userId, stream, secret);
  const given = Buffer.from(token, "utf8");
  const want = Buffer.from(expected, "utf8");
  if (given.length !== want.length) {
    return false;
  }
  return timingSafeEqual(given, want);
}
