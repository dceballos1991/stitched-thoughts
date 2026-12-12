import type { Sql } from "postgres";
import { StitchedError } from "@/data/errors";
import { truncateToMinute } from "@/lib/time";

// Steward moderation queue (plan 10, D-08/D-31). Open reports grouped
// by stitch, weighted by reporter account age so a Sybil burst of new
// accounts cannot outrank one established report. The steward DTO is
// exactly the seven fields below: no author id, no email, no reporter
// identity, no report note ever leaves this module toward a steward
// (reporter identity is owner-only, in actions.ts getReportReporters).

export type WeightTier = "new" | "established" | "trusted";

export type ReporterAgeBucket = "0-7d" | "8-30d" | "31-365d" | "365d+";

export type QueueRow = {
  stitchId: string;
  stitchText: string;
  threadTitle: string | null;
  signature: string;
  reportCount: number;
  weightTier: WeightTier;
  reporterAgeBucket: ReporterAgeBucket;
  oldestAt: string;
};

/** One open report joined to its stitch and reporter account age. */
export type RawOpenReport = {
  stitchId: string;
  stitchText: string;
  threadTitle: string | null;
  signature: string;
  reporterCreatedAt: Date | string | null;
  reportCreatedAt: Date | string;
};

const DAY_MS = 24 * 60 * 60 * 1000;

export function ageBucketForDays(ageDays: number): ReporterAgeBucket {
  if (ageDays <= 7) return "0-7d";
  if (ageDays <= 30) return "8-30d";
  if (ageDays <= 365) return "31-365d";
  return "365d+";
}

/** D-08: new accounts weigh ~0, so Sybil bursts stay tier `new`. */
export function reporterWeightForBucket(bucket: ReporterAgeBucket): number {
  switch (bucket) {
    case "0-7d":
      return 0;
    case "8-30d":
      return 1;
    case "31-365d":
      return 2;
    case "365d+":
      return 3;
  }
}

export function tierForWeight(weight: number): WeightTier {
  if (weight <= 0) return "new";
  if (weight <= 2) return "established";
  return "trusted";
}

function ageDaysAt(createdAt: Date | string | null, now: Date): number {
  if (createdAt === null) return 0;
  const ms = now.getTime() - new Date(createdAt).getTime();
  return Math.max(0, Math.floor(ms / DAY_MS));
}

/**
 * Group raw open reports into steward DTO rows: Σ reporter weights,
 * the bucket of the highest-weight reporter (ties to the oldest
 * account), oldest report first within a weight. Pure; the loader
 * below is the only DB touch.
 */
export function buildQueueRows(
  raw: readonly RawOpenReport[],
  now: Date,
): QueueRow[] {
  type Group = {
    row: QueueRow;
    weight: number;
    bestWeight: number;
    bestAgeDays: number;
  };
  const groups = new Map<string, Group>();
  for (const report of raw) {
    const ageDays = ageDaysAt(report.reporterCreatedAt, now);
    const bucket = ageBucketForDays(ageDays);
    const weight = reporterWeightForBucket(bucket);
    const oldestAt = truncateToMinute(new Date(report.reportCreatedAt)).toISOString();
    const existing = groups.get(report.stitchId);
    if (!existing) {
      groups.set(report.stitchId, {
        row: {
          stitchId: report.stitchId,
          stitchText: report.stitchText,
          threadTitle: report.threadTitle,
          signature: report.signature,
          reportCount: 1,
          weightTier: tierForWeight(weight),
          reporterAgeBucket: bucket,
          oldestAt,
        },
        weight,
        bestWeight: weight,
        bestAgeDays: ageDays,
      });
      continue;
    }
    existing.weight += weight;
    existing.row.reportCount += 1;
    existing.row.weightTier = tierForWeight(existing.weight);
    if (
      weight > existing.bestWeight ||
      (weight === existing.bestWeight && ageDays > existing.bestAgeDays)
    ) {
      existing.bestWeight = weight;
      existing.bestAgeDays = ageDays;
      existing.row.reporterAgeBucket = bucket;
    }
    if (oldestAt < existing.row.oldestAt) {
      existing.row.oldestAt = oldestAt;
    }
  }
  return [...groups.values()]
    .sort((a, b) => {
      if (b.weight !== a.weight) return b.weight - a.weight;
      if (a.row.oldestAt !== b.row.oldestAt) {
        return a.row.oldestAt < b.row.oldestAt ? -1 : 1;
      }
      return a.row.stitchId < b.row.stitchId
        ? -1
        : a.row.stitchId > b.row.stitchId
          ? 1
          : 0;
    })
    .map((group) => group.row);
}

export type QueueDeps = {
  sql: Sql;
  /** Fresh caller role (requireWriter re-read); steward|owner only. */
  role: string;
  now?: Date;
};

type QueueSqlRow = {
  stitch_id: string;
  stitch_text: string;
  thread_title: string | null;
  signature: string;
  reporter_created_at: Date | string | null;
  report_created_at: Date | string;
};

/**
 * Load the steward queue under the runtime login (SELECT grants on
 * reports/stitches/threads/user.created_at suffice; no restricted
 * schema is touched). Role is re-checked here before any query.
 */
export async function loadQueue(deps: QueueDeps): Promise<QueueRow[]> {
  if (deps.role !== "steward" && deps.role !== "owner") {
    throw new StitchedError("not-allowed");
  }
  const rows = (await deps.sql`
    select r.stitch_id as stitch_id,
           s.text as stitch_text,
           t.title as thread_title,
           s.signature as signature,
           u.created_at as reporter_created_at,
           r.created_at as report_created_at
    from reports r
    join stitches s on s.id = r.stitch_id
    join threads t on t.id = s.thread_id
    left join "user" u on u.id = r.reporter_id
    where r.status = 'open' and r.stitch_id is not null
  `) as unknown as QueueSqlRow[];
  return buildQueueRows(
    rows.map((row) => ({
      stitchId: row.stitch_id,
      stitchText: row.stitch_text,
      threadTitle: row.thread_title,
      signature: row.signature,
      reporterCreatedAt: row.reporter_created_at,
      reportCreatedAt: row.report_created_at,
    })),
    deps.now ?? new Date(),
  );
}
