import type { Sql } from "postgres";
import { truncateToMinute } from "@/lib/time";

// Nightly SQL cohorts (plan 21 WP-G, D-54/G1; growth plan sections 3
// and 6.6). SQL is the measurement truth: PostHog carries only the
// hour-bucketed preference_changed aggregate (src/lib/analytics.ts),
// and email counters never leave email_log/SQL. These queries return
// cohort aggregates only — no writer id, timezone, address, or stitch
// text ever reaches application memory (D-04/D-16/D-26: claimed
// timezones are read inside SQL, never selected to JS).
//
// CONNECTION REQUIREMENT: the caller must pass the owner/migration
// connection (DATABASE_MIGRATION_URL), not the app_runtime login. The
// runtime grants deliberately deny everything this job needs across
// writers: writer_profiles.timezone has no general SELECT grant
// (S24), daily_spool is RLS-scoped to the caller's own rows, and
// restricted.author_links is owner-only. Local spool days can only be
// derived cross-writer from the owner connection, so the nightly run
// is the one aggregate job that must use it. The function refuses the
// two app roles loudly instead of returning empty cohorts.
//
// Pinned definitions (growth plan section 3 dictionary):
// - Cohort key: the writer-local claim date, (created_at at time zone
//   claimed timezone)::date in SQL. Writers are claimed rows only
//   (pen_name present, not deleted, timezone present). A writer who
//   later changed timezone (monthly guard) re-derives against the
//   current timezone; no timezone history is stored, so claim dates
//   can shift by a day for the rare changer — accepted for a Sunday
//   diagnostic, recorded here rather than hidden.
// - Kept day: a distinct daily_spool.local_date with units_used > 0
//   (a publish debited the writer-local spool that day).
// - A1: the writer has any kept day. A2: the writer has an answered
//   stitch — a visible stitch of theirs with a visible direct
//   continuation (parent_stitch_id = that stitch) by another hand.
//   A3 (the only activated metric): a kept day on a later local day
//   within 7 days of claim (claimDate < keptDate <= claimDate + 7).
// - D1/D7/D30: a kept day exactly at claimDate + offset in local days.
// - Real writer: >= 3 distinct kept days in the first 30 local days
//   [claimDate, claimDate + 30) including >= 1 answered stitch.
// - Per-metric denominators count only writers whose observation
//   window had fully elapsed in their own local days at the run
//   instant (claimDate + span <= writer-local today), so a fresh
//   cohort never dilutes D30 with writers who have not lived it yet.
//   A1/A2 denominators are the whole cohort (cumulative to date).
// - Send-to-kept <= 48h: lifecycle sends in email_log (status sent,
//   trailing 30 days — the email_log retention purge bounds the
//   window) joined to the recipient through email_consents on the
//   email HMAC only (the consent row open at send time), grouped by
//   template key and shard (consent locale primary subtag). Kept =
//   a visible stitch published by that writer in (sentAt, sentAt +
//   48h]. There is deliberately no click tracking to attribute (no
//   pixel, no tokens in links, D-54), so the send is the denominator
//   event and the metric is named for what it measures.
//
// Suppression: any cell whose denominator is under COHORT_MIN_CELL
// (20) is suppressed — rate, numerator, and denominator all null.
// A cohort under 20 writers is suppressed whole, size included.

/** Cells with a denominator under this are never exported (plan 21). */
export const COHORT_MIN_CELL = 20;

/** Lifecycle template keys (plan 21 frozen catalogue, WP-B), en/es/ja. */
export const LIFECYCLE_TEMPLATE_KEYS: readonly string[] = [
  "line-letter",
  "thread-digest",
  "invite-prompt",
  "onboarding-door",
  "onboarding-read",
  "return-touch",
  "bound-month",
  "product-note",
].flatMap((key) => [key, `${key}-es`, `${key}-ja`]);

export type CohortCell = {
  numerator: number | null;
  denominator: number | null;
  rate: number | null;
};

export type CohortRow = {
  /** Writer-local claim date, YYYY-MM-DD. */
  claimDate: string;
  suppressed: boolean;
  cohortSize: number | null;
  a1: CohortCell;
  a2: CohortCell;
  a3: CohortCell;
  d1: CohortCell;
  d7: CohortCell;
  d30: CohortCell;
  realWriter: CohortCell;
};

export type SendKeptRow = {
  templateKey: string;
  shard: string;
  suppressed: boolean;
  sends: number | null;
  keptWithin48h: number | null;
  rate: number | null;
};

export type CohortReport = {
  /** Minute-truncated run instant, ISO. */
  generatedAt: string;
  cohorts: CohortRow[];
  sendKept: SendKeptRow[];
};

/** Raw per-cohort counts as returned by SQL, before suppression. */
export interface RawCohortCounts {
  claimDate: string;
  cohortSize: number;
  a1N: number;
  a2N: number;
  a3N: number;
  a3D: number;
  d1N: number;
  d1D: number;
  d7N: number;
  d7D: number;
  d30N: number;
  d30D: number;
  realN: number;
  realD: number;
}

/** Raw send-to-kept counts as returned by SQL, before suppression. */
export interface RawSendKeptCounts {
  templateKey: string;
  shard: string;
  sends: number;
  keptWithin48h: number;
}

function cell(numerator: number, denominator: number): CohortCell {
  if (denominator < COHORT_MIN_CELL) {
    return { numerator: null, denominator: null, rate: null };
  }
  return {
    numerator,
    denominator,
    rate: denominator === 0 ? null : numerator / denominator,
  };
}

/** Map raw cohort counts to an export row, applying <20 suppression. */
export function buildCohortRow(raw: RawCohortCounts): CohortRow {
  if (raw.cohortSize < COHORT_MIN_CELL) {
    const empty: CohortCell = { numerator: null, denominator: null, rate: null };
    return {
      claimDate: raw.claimDate,
      suppressed: true,
      cohortSize: null,
      a1: empty,
      a2: empty,
      a3: empty,
      d1: empty,
      d7: empty,
      d30: empty,
      realWriter: empty,
    };
  }
  return {
    claimDate: raw.claimDate,
    suppressed: false,
    cohortSize: raw.cohortSize,
    a1: cell(raw.a1N, raw.cohortSize),
    a2: cell(raw.a2N, raw.cohortSize),
    a3: cell(raw.a3N, raw.a3D),
    d1: cell(raw.d1N, raw.d1D),
    d7: cell(raw.d7N, raw.d7D),
    d30: cell(raw.d30N, raw.d30D),
    realWriter: cell(raw.realN, raw.realD),
  };
}

/** Map raw send counts to an export row, applying <20 suppression. */
export function buildSendKeptRow(raw: RawSendKeptCounts): SendKeptRow {
  if (raw.sends < COHORT_MIN_CELL) {
    return {
      templateKey: raw.templateKey,
      shard: raw.shard,
      suppressed: true,
      sends: null,
      keptWithin48h: null,
      rate: null,
    };
  }
  return {
    templateKey: raw.templateKey,
    shard: raw.shard,
    suppressed: false,
    sends: raw.sends,
    keptWithin48h: raw.keptWithin48h,
    rate: raw.sends === 0 ? null : raw.keptWithin48h / raw.sends,
  };
}

type CohortSqlRow = {
  claim_date: string;
  cohort_size: number;
  a1_n: number;
  a2_n: number;
  a3_n: number;
  a3_d: number;
  d1_n: number;
  d1_d: number;
  d7_n: number;
  d7_d: number;
  d30_n: number;
  d30_d: number;
  real_n: number;
  real_d: number;
};

type SendKeptSqlRow = {
  template_key: string;
  shard: string;
  sends: number;
  kept_48h: number;
};

/**
 * Refuse the app roles: on app_runtime/app_moderator the inputs are
 * grant/RLS-denied, which would silently read as empty cohorts.
 */
async function assertOwnerConnection(sql: Sql): Promise<void> {
  const rows = (await sql`
    SELECT current_user::text AS role_name
  `) as unknown as { role_name: string }[];
  const role = rows[0]?.role_name ?? "";
  if (role === "app_runtime" || role === "app_moderator") {
    throw new Error(
      "cohorts require the owner/migration connection: app_runtime " +
        "cannot read claimed timezones, cross-writer spool rows, or " +
        "author links (S24/RLS), so runtime cohorts would be empty.",
    );
  }
}

/**
 * Compute the nightly cohort report as of `now` (default wall clock).
 * Read-only: persists nothing. The caller (a future nightly cron on
 * the owner connection — no route ships in WP-G) records the report
 * wherever the Sunday review reads it.
 */
export async function computeCohorts(
  sql: Sql,
  opts: { now?: Date } = {},
): Promise<CohortReport> {
  await assertOwnerConnection(sql);
  const runAt = truncateToMinute(opts.now ?? new Date());
  const nowIso = runAt.toISOString();

  const cohortRows = (await sql`
    WITH params AS (
      SELECT ${nowIso}::timestamptz AS now_at
    ),
    writers AS (
      SELECT
        wp.user_id,
        ((wp.created_at AT TIME ZONE wp.timezone)::date) AS claim_date,
        ((p.now_at AT TIME ZONE wp.timezone)::date) AS today_local
      FROM writer_profiles wp, params p
      WHERE wp.pen_name IS NOT NULL
        AND wp.status <> 'deleted'
        AND wp.timezone IS NOT NULL
    ),
    kept AS (
      SELECT DISTINCT user_id, local_date
      FROM daily_spool
      WHERE units_used > 0
    ),
    answered AS (
      SELECT DISTINCT al.writer_id AS user_id
      FROM restricted.author_links al
      JOIN stitches a
        ON a.id = al.stitch_id AND a.hidden_at IS NULL
      JOIN stitches b
        ON b.parent_stitch_id = a.id
        AND b.hidden_at IS NULL
        AND b.hand_id <> a.hand_id
        AND b.created_at <= (SELECT now_at FROM params)
    ),
    per_writer AS (
      SELECT
        w.claim_date,
        w.today_local,
        EXISTS (
          SELECT 1 FROM kept k WHERE k.user_id = w.user_id
        ) AS has_a1,
        EXISTS (
          SELECT 1 FROM answered x WHERE x.user_id = w.user_id
        ) AS has_a2,
        EXISTS (
          SELECT 1 FROM kept k
          WHERE k.user_id = w.user_id
            AND k.local_date > w.claim_date
            AND k.local_date <= w.claim_date + 7
        ) AS has_a3,
        EXISTS (
          SELECT 1 FROM kept k
          WHERE k.user_id = w.user_id
            AND k.local_date = w.claim_date + 1
        ) AS has_d1,
        EXISTS (
          SELECT 1 FROM kept k
          WHERE k.user_id = w.user_id
            AND k.local_date = w.claim_date + 7
        ) AS has_d7,
        EXISTS (
          SELECT 1 FROM kept k
          WHERE k.user_id = w.user_id
            AND k.local_date = w.claim_date + 30
        ) AS has_d30,
        (
          SELECT COUNT(*)::int FROM kept k
          WHERE k.user_id = w.user_id
            AND k.local_date >= w.claim_date
            AND k.local_date < w.claim_date + 30
        ) AS kept_first_30
      FROM writers w
    )
    SELECT
      claim_date::text AS claim_date,
      COUNT(*)::int AS cohort_size,
      COUNT(*) FILTER (WHERE has_a1)::int AS a1_n,
      COUNT(*) FILTER (WHERE has_a2)::int AS a2_n,
      COUNT(*) FILTER (
        WHERE claim_date + 7 <= today_local
      )::int AS a3_d,
      COUNT(*) FILTER (
        WHERE claim_date + 7 <= today_local AND has_a3
      )::int AS a3_n,
      COUNT(*) FILTER (
        WHERE claim_date + 1 <= today_local
      )::int AS d1_d,
      COUNT(*) FILTER (
        WHERE claim_date + 1 <= today_local AND has_d1
      )::int AS d1_n,
      COUNT(*) FILTER (
        WHERE claim_date + 7 <= today_local
      )::int AS d7_d,
      COUNT(*) FILTER (
        WHERE claim_date + 7 <= today_local AND has_d7
      )::int AS d7_n,
      COUNT(*) FILTER (
        WHERE claim_date + 30 <= today_local
      )::int AS d30_d,
      COUNT(*) FILTER (
        WHERE claim_date + 30 <= today_local AND has_d30
      )::int AS d30_n,
      COUNT(*) FILTER (
        WHERE claim_date + 30 <= today_local
      )::int AS real_d,
      COUNT(*) FILTER (
        WHERE claim_date + 30 <= today_local
          AND kept_first_30 >= 3
          AND has_a2
      )::int AS real_n
    FROM per_writer
    GROUP BY claim_date
    ORDER BY claim_date
  `) as unknown as CohortSqlRow[];

  const sendRows = (await sql`
    WITH params AS (
      SELECT ${nowIso}::timestamptz AS now_at
    ),
    sends AS (
      SELECT
        el.template_key,
        el.sent_at,
        c.user_id,
        split_part(c.locale, '-', 1) AS shard
      FROM email_log el, params p
      JOIN LATERAL (
        SELECT ec.user_id, ec.locale
        FROM email_consents ec
        WHERE ec.email_hmac = el.email_hmac
          AND ec.granted_at <= el.sent_at
          AND (ec.withdrawn_at IS NULL OR ec.withdrawn_at > el.sent_at)
        ORDER BY ec.granted_at DESC
        LIMIT 1
      ) c ON true
      WHERE el.status = 'sent'
        AND el.sent_at IS NOT NULL
        AND el.template_key = ANY(${[...LIFECYCLE_TEMPLATE_KEYS]})
        AND el.sent_at >= p.now_at - interval '30 days'
        AND el.sent_at < p.now_at
    )
    SELECT
      s.template_key,
      s.shard,
      COUNT(*)::int AS sends,
      COUNT(*) FILTER (WHERE EXISTS (
        SELECT 1
        FROM restricted.author_links al
        JOIN stitches st ON st.id = al.stitch_id
        WHERE al.writer_id = s.user_id
          AND st.hidden_at IS NULL
          AND st.created_at > s.sent_at
          AND st.created_at <= s.sent_at + interval '48 hours'
      ))::int AS kept_48h
    FROM sends s
    GROUP BY s.template_key, s.shard
    ORDER BY s.template_key, s.shard
  `) as unknown as SendKeptSqlRow[];

  return {
    generatedAt: nowIso,
    cohorts: cohortRows.map((row) =>
      buildCohortRow({
        claimDate: row.claim_date,
        cohortSize: row.cohort_size,
        a1N: row.a1_n,
        a2N: row.a2_n,
        a3N: row.a3_n,
        a3D: row.a3_d,
        d1N: row.d1_n,
        d1D: row.d1_d,
        d7N: row.d7_n,
        d7D: row.d7_d,
        d30N: row.d30_n,
        d30D: row.d30_d,
        realN: row.real_n,
        realD: row.real_d,
      }),
    ),
    sendKept: sendRows.map((row) =>
      buildSendKeptRow({
        templateKey: row.template_key,
        shard: row.shard,
        sends: row.sends,
        keptWithin48h: row.kept_48h,
      }),
    ),
  };
}
