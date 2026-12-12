"use server";

import { StitchedError } from "@/data/errors";
import { authSql } from "./core";
import { requireRecentAuth } from "./recent-auth";
import { getFreshSession } from "./require-writer";

// Session management (plan 03 owns these actions; nobody else
// revokes sessions or passkeys): listMySessions is a fresh DB read
// of the caller's own sessions; signOutEverywhere requires recent
// auth and revokes sessions and passkey credentials in one
// transaction. Client-store wiping on this response is plan 14a's.

export type MySessionInfo = {
  id: string;
  createdAt: string;
  expiresAt: string;
  current: boolean;
};

async function resolveHeaders(headers?: Headers): Promise<Headers> {
  if (headers) return headers;
  const { headers: nextHeaders } = await import("next/headers");
  return nextHeaders();
}

export async function listMySessions(
  headers?: Headers,
): Promise<MySessionInfo[]> {
  const resolved = await resolveHeaders(headers);
  const fresh = await getFreshSession(resolved);
  if (!fresh) throw new StitchedError("signed-out");
  const rows = await authSql<
    { id: string; created_at: Date; expires_at: Date; token: string }[]
  >`
    select id, created_at, expires_at, token from session
    where user_id = ${fresh.userId} and expires_at > now()
    order by created_at desc
  `;
  return rows.map((row) => ({
    id: row.id,
    createdAt: new Date(row.created_at).toISOString(),
    expiresAt: new Date(row.expires_at).toISOString(),
    current: row.token === fresh.sessionTokenHash,
  }));
}

export async function signOutEverywhere(
  headers?: Headers,
): Promise<{ sessionsRevoked: number; passkeysRevoked: number }> {
  const resolved = await resolveHeaders(headers);
  const fresh = await requireRecentAuth(resolved);
  return authSql.begin(async (tx) => {
    const passkeys = await tx<{ id: string }[]>`
      delete from passkey where user_id = ${fresh.userId} returning id
    `;
    const sessions = await tx<{ id: string }[]>`
      delete from session where user_id = ${fresh.userId} returning id
    `;
    return {
      sessionsRevoked: sessions.length,
      passkeysRevoked: passkeys.length,
    };
  });
}
