import { createHmac } from "node:crypto";
import type { Sql } from "postgres";
import { canonicalEmail } from "@/lib/auth/canonical-email";
import { getDbClientFromEnv } from "@/db/client";
import { getEnv } from "@/lib/env";
import { truncateToMinute } from "@/lib/time";
import { DISPOSABLE_DOMAINS } from "./disposable-domains";

// Suppression + HMAC derivation (plan 12, D-23, S25/E4). Only the hex
// HMAC-SHA256 of the canonical email under EMAIL_HMAC_KEY is ever stored
// or compared; the raw address never reaches the database. The D-23
// canonical form itself is owned by plan 03's canonical-email.ts (single
// source since the wave-2a integration); it is re-exported here so
// existing plan-12 import sites keep one obvious path.
export { canonicalEmail } from "@/lib/auth/canonical-email";

/** Hex HMAC-SHA256 of an already-canonical address under the server-only
 * EMAIL_HMAC_KEY. The key is never logged and never appears in any row. */
export function computeEmailHmac(canonical: string, key: string): string {
  return createHmac("sha256", key).update(canonical, "utf8").digest("hex");
}

/** Canonicalise then HMAC — the one derivation every stored row uses. */
export function emailHmacFor(email: string, key: string): string {
  return computeEmailHmac(canonicalEmail(email), key);
}

/** Resolve the HMAC key: explicit value (tests) or EMAIL_HMAC_KEY from the
 * validated env (plan 01's getEnv enforces the ≥32-char, non-placeholder
 * rule). Error messages name the variable only, never a value. */
export function resolveEmailHmacKey(explicit?: string): string {
  const key = explicit?.trim() || getEnv().EMAIL_HMAC_KEY?.trim();
  if (!key) {
    throw new Error(
      "EMAIL_HMAC_KEY is required. Set it in your environment (see .env.example).",
    );
  }
  return key;
}

function defaultSql(): Sql {
  return getDbClientFromEnv().sql;
}

/** True when this HMAC is on the permanent suppression list (bounce or
 * complaint, F-2: suppressions are never purged in v1). The one-argument
 * call shape is plan 12's exposed contract; tests may inject a client. */
export async function isSuppressed(
  emailHmac: string,
  sql: Sql = defaultSql(),
): Promise<boolean> {
  const rows = await sql<{ present: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM email_suppressions WHERE email_hmac = ${emailHmac}
    ) AS present
  `;
  return rows[0]?.present ?? false;
}

export type SuppressionReason = "bounce" | "complaint";

/** Insert one suppression, idempotently; created_at is minute-truncated
 * at insert (R8, 02a CHECK). First reason wins on conflict. */
export async function suppressEmailHmac(
  sql: Sql,
  emailHmac: string,
  reason: SuppressionReason,
  at: Date = new Date(),
): Promise<void> {
  await sql`
    INSERT INTO email_suppressions (email_hmac, reason, created_at)
    VALUES (${emailHmac}, ${reason}, ${truncateToMinute(at).toISOString()})
    ON CONFLICT (email_hmac) DO NOTHING
  `;
}

const DISPOSABLE_SET: ReadonlySet<string> = new Set(DISPOSABLE_DOMAINS);

/** Domain part of an address or bare domain, normalised for list lookup. */
export function domainOf(value: string): string {
  const trimmed = value.trim().normalize("NFC").toLowerCase();
  const at = trimmed.lastIndexOf("@");
  const domain = at >= 0 ? trimmed.slice(at + 1) : trimmed;
  return domain.startsWith("@") ? domain.slice(1) : domain;
}

/** True when the domain — or any parent domain of it — is on the vendored
 * disposable list, so subdomains of listed providers are caught too. */
export function isDisposableDomain(domain: string): boolean {
  let candidate = domainOf(domain);
  while (candidate.length > 0) {
    if (DISPOSABLE_SET.has(candidate)) {
      return true;
    }
    const dot = candidate.indexOf(".");
    if (dot < 0) {
      return false;
    }
    candidate = candidate.slice(dot + 1);
  }
  return false;
}
