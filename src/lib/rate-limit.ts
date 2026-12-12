import { createHash } from "node:crypto";
import { getDbClientFromEnv } from "@/db/client";
import { emailDomain } from "@/lib/auth/canonical-email";
import {
  getRateLimitHits,
  recordRateLimitHit,
  tryRecordRateLimitHit,
  type RateLimitSql,
} from "./rate-limit-postgres";

// Rate limiting fails closed on Postgres (D-23): Allow never writes,
// Record writes one window hit, and there is no in-memory fallback in
// any mode — a missing DATABASE_URL throws. Attempt buckets record
// synchronously before work; success buckets record only on success.
// Every limit number in plans 03/05 (and the search row enforced by
// 07) is a constant here, never a literal in an action. Plan 08's
// poll deliberately has no bucket row (S19).

export const RATE_LIMITS = {
  "magic-link-email": { limit: 5, windowSeconds: 900 },
  "magic-link-ip": { limit: 30, windowSeconds: 60 },
  "cohort-signup-ip": { limit: 5, windowSeconds: 86_400 },
  "cohort-signup-domain": { limit: 20, windowSeconds: 86_400 },
  "availability-session": { limit: 10, windowSeconds: 86_400 },
  "availability-ip": { limit: 10, windowSeconds: 86_400 },
  "claim-session": { limit: 10, windowSeconds: 86_400 },
  "claim-ip": { limit: 10, windowSeconds: 86_400 },
  "publish-burst": { limit: 20, windowSeconds: 60 },
  "publish-writer": { limit: 30, windowSeconds: 86_400 },
  "thread-open-writer": { limit: 10, windowSeconds: 86_400 },
  "invite-burst": { limit: 10, windowSeconds: 60 },
  "invite-writer": { limit: 10, windowSeconds: 86_400 },
  "report-burst": { limit: 10, windowSeconds: 60 },
  "report-writer": { limit: 20, windowSeconds: 86_400 },
  "search-ip": { limit: 60, windowSeconds: 60 },
  "set-timezone": { limit: 10, windowSeconds: 86_400 },
  // Judged attempts per writer per day (plan 20, M6): model calls, cache
  // verdicts and second-read submissions count; replay hits do not call.
  "ai-write": { limit: 40, windowSeconds: 86_400 },
} as const;

export type RateLimitBucket = keyof typeof RATE_LIMITS;

export const RATE_LIMIT_ROW_RETENTION_MS = 48 * 60 * 60 * 1000;

function assertBucket(bucket: string): asserts bucket is RateLimitBucket {
  if (!(bucket in RATE_LIMITS)) {
    throw new Error(`unknown rate-limit bucket: ${bucket}`);
  }
}

export function bucketWindow(
  bucket: RateLimitBucket,
  now: Date = new Date(),
): { start: Date; expiresAt: Date } {
  assertBucket(bucket);
  const windowMs = RATE_LIMITS[bucket].windowSeconds * 1000;
  const startMs = Math.floor(now.getTime() / windowMs) * windowMs;
  return {
    start: new Date(startMs),
    expiresAt: new Date(startMs + windowMs + RATE_LIMIT_ROW_RETENTION_MS),
  };
}

/** sha256 hex of a bucket subject (the stored bucket_key form). */
export function hashSubject(subject: string): string {
  return createHash("sha256").update(subject, "utf8").digest("hex");
}

// Per-IP subjects: IPv6 collapses to its /64 network, IPv4 stays the
// address; plaintext IPs still never reach storage (bucket_key is
// the hash of this subject). Unparseable input hashes as itself.
export function ipSubject(ip: string): string {
  const value = ip.trim().toLowerCase();
  if (value.includes(":")) {
    return ipv6Network64(value);
  }
  return value;
}

function ipv6Network64(value: string): string {
  const zones = value.split("%")[0] ?? value;
  const halves = zones.split("::");
  if (halves.length > 2) return value;
  const head = (halves[0] ?? "").split(":").filter((part) => part !== "");
  const tail =
    halves.length === 2 ? (halves[1] ?? "").split(":").filter((part) => part !== "") : [];
  const missing = 8 - head.length - tail.length;
  if (missing < 0) return value;
  const groups = [...head, ...Array.from({ length: missing }, () => "0"), ...tail];
  const parsed = groups.map((group) => Number.parseInt(group, 16));
  if (parsed.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff)) return value;
  const network = parsed.slice(0, 4).map((n) => n.toString(16));
  return `${network.join(":")}::/64`;
}

const THREE_LABEL_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "com.au",
  "co.jp",
  "com.br",
]);

/** Registrable-domain subject for cohort caps (last two labels,
 * three under a short public-suffix list). */
export function domainSubject(emailOrDomain: string): string {
  const domain = emailOrDomain.includes("@")
    ? emailDomain(emailOrDomain)
    : emailOrDomain.trim().toLowerCase();
  const labels = domain.split(".").filter((label) => label !== "");
  if (labels.length <= 2) return domain;
  const lastTwo = labels.slice(-2).join(".");
  if (THREE_LABEL_SUFFIXES.has(lastTwo) && labels.length >= 3) {
    return labels.slice(-3).join(".");
  }
  return lastTwo;
}

function resolveSql(explicit?: RateLimitSql): RateLimitSql {
  if (explicit) return explicit;
  // Throws when DATABASE_URL is unset: fail closed, never memory.
  return getDbClientFromEnv().sql;
}

/** True when one more hit fits the bucket's current window. Never writes. */
export async function rateLimitAllow(
  bucket: RateLimitBucket,
  subject: string,
  sqlClient?: RateLimitSql,
): Promise<boolean> {
  assertBucket(bucket);
  const { start } = bucketWindow(bucket);
  const hits = await getRateLimitHits(
    resolveSql(sqlClient),
    bucket,
    hashSubject(subject),
    start,
  );
  return hits < RATE_LIMITS[bucket].limit;
}

/**
 * Atomic allow-and-record (review fix F-14): one statement decides
 * and counts, so concurrent callers cannot overshoot the limit
 * between a separate check and record. True when this hit fit.
 */
export async function rateLimitAllowAndRecord(
  bucket: RateLimitBucket,
  subject: string,
  sqlClient?: RateLimitSql,
): Promise<boolean> {
  assertBucket(bucket);
  const { start, expiresAt } = bucketWindow(bucket);
  return tryRecordRateLimitHit(
    resolveSql(sqlClient),
    bucket,
    hashSubject(subject),
    start,
    expiresAt,
    RATE_LIMITS[bucket].limit,
  );
}

/** Record one hit in the bucket's current window. */
export async function rateLimitRecord(
  bucket: RateLimitBucket,
  subject: string,
  sqlClient?: RateLimitSql,
): Promise<void> {
  assertBucket(bucket);
  const { start, expiresAt } = bucketWindow(bucket);
  await recordRateLimitHit(
    resolveSql(sqlClient),
    bucket,
    hashSubject(subject),
    start,
    expiresAt,
  );
}
