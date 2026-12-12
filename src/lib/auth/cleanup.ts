import type { Sql } from "postgres";
import { authSql } from "./core";

// Expired auth-row cleanup: verification tokens past their
// deadlines and sessions past expiry. Rate-limit window purge is
// plan 09's; this covers only better-auth's own tables. Safe to
// run from a cron route (plan 09) or by hand; returns deleted
// counts.

export type CleanupAuthRowsResult = {
  verificationsDeleted: number;
  sessionsDeleted: number;
};

export async function cleanupExpiredAuthRows(
  sqlClient: Sql = authSql,
  now: Date = new Date(),
): Promise<CleanupAuthRowsResult> {
  const verifications = await sqlClient<{ id: string }[]>`
    delete from verification where expires_at < ${now.toISOString()}::timestamptz returning id
  `;
  const sessions = await sqlClient<{ id: string }[]>`
    delete from session where expires_at < ${now.toISOString()}::timestamptz returning id
  `;
  return {
    verificationsDeleted: verifications.length,
    sessionsDeleted: sessions.length,
  };
}
