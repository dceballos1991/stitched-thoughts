import type { ISql, Sql } from "postgres";
import { StitchedError } from "@/data/errors";
import { getAuth, toStoredSessionToken } from "./core";

// Session-writer resolution (D-04, D-21): the cookie cache may
// satisfy a read, but writer status is always re-read fresh from
// writer_profiles, and exactly four fields leave this module —
// never timezone, never email. Callers derive SQL identity only
// from sessionTokenHash() via setWriterGuc() inside sql.begin;
// there is no writer-id parameter and no second GUC.

export type SessionWriter = {
  userId: string;
  claimed: boolean;
  status: string | null;
  role: string | null;
};

const TIMEZONE_SET: ReadonlySet<string> = new Set(
  Intl.supportedValuesOf("timeZone"),
);

/** IANA timezone validation against the runtime's supported set. */
export function isValidTimezone(timezone: string): boolean {
  return TIMEZONE_SET.has(timezone);
}

export type FreshSession = {
  userId: string;
  sessionTokenHash: string;
  sessionCreatedAt: Date;
  sessionExpiresAt: Date;
};

type SessionApiResult = {
  session: {
    userId: string;
    token: string;
    createdAt: Date;
    expiresAt: Date;
  };
  user: { id: string };
} | null;

async function requestHeaders(): Promise<Headers> {
  const { headers } = await import("next/headers");
  return headers();
}

/** Fresh DB-backed session read (cookie cache bypassed). */
export async function getFreshSession(
  headers?: Headers,
): Promise<FreshSession | null> {
  const resolved = headers ?? (await requestHeaders());
  const result = (await getAuth().api.getSession({
    headers: resolved,
    query: { disableCookieCache: true },
  })) as SessionApiResult;
  if (!result) return null;
  const { session } = result;
  return {
    userId: session.userId,
    sessionTokenHash: toStoredSessionToken(session.token),
    sessionCreatedAt: new Date(session.createdAt),
    sessionExpiresAt: new Date(session.expiresAt),
  };
}

/** SHA-256 hex of the raw session token from the verified
 * server-side session (the stored form; see core adapter rules). */
export async function sessionTokenHash(
  headers?: Headers,
): Promise<string | null> {
  const fresh = await getFreshSession(headers);
  return fresh?.sessionTokenHash ?? null;
}

/**
 * First statement of every definer-touching transaction (plans
 * 05/06): transaction-local only (`true`) — session-level SET is
 * forbidden everywhere.
 */
export async function setWriterGuc(
  tx: ISql,
  hash: string,
): Promise<void> {
  await tx`select set_config('app.session_token_hash', ${hash}, true)`;
}

export async function getSessionWriter(
  headers?: Headers,
  sqlClient?: Sql,
): Promise<SessionWriter | null> {
  const fresh = await getFreshSession(headers);
  if (!fresh) return null;
  const sql = sqlClient ?? (await import("./core")).authSql;
  const rows = await sql<{ status: string; role: string }[]>`
    select status, role from writer_profiles
    where user_id = ${fresh.userId} limit 1
  `;
  const profile = rows[0];
  if (!profile) {
    return { userId: fresh.userId, claimed: false, status: null, role: null };
  }
  return {
    userId: fresh.userId,
    claimed: true,
    status: profile.status,
    role: profile.role,
  };
}

/**
 * A claimed, active writer or a throw: `signed-out` with no
 * session, `not-allowed` for unclaimed, banned, or deleted
 * writers. The returned hash is ready for setWriterGuc().
 */
export async function requireWriter(
  headers?: Headers,
  sqlClient?: Sql,
): Promise<SessionWriter & { sessionTokenHash: string }> {
  const fresh = await getFreshSession(headers);
  if (!fresh) throw new StitchedError("signed-out");
  const writer = await getSessionWriter(headers, sqlClient);
  if (!writer || !writer.claimed || writer.status !== "active") {
    throw new StitchedError("not-allowed");
  }
  return { ...writer, sessionTokenHash: fresh.sessionTokenHash };
}
