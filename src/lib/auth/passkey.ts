import { authSql, getMailer } from "./core";
import type { PasskeyNoticeKind } from "./mailer-contract";
import { requireRecentAuth } from "./recent-auth";
import { getFreshSession, setWriterGuc } from "./require-writer";

// Passkey enrolment lifecycle (D-22): credentials live behind the
// plugin routes under /api/auth/passkey/* (core registers the
// @better-auth/passkey plugin; no hand-rolled WebAuthn). Enrol and
// delete require recent auth — enforced in the route handler via
// assertRecentAuthForPasskey — and fire a post-commit security
// notice whose failure is logged, never fatal to the action.
// Magic link always remains available as recovery.

export const PASSKEY_VERIFY_REGISTRATION_PATH = "/passkey/verify-registration";
export const PASSKEY_DELETE_PATH = "/passkey/delete-passkey";

export function isPasskeyEnrolCommitPath(pathname: string): boolean {
  return pathname.endsWith(PASSKEY_VERIFY_REGISTRATION_PATH);
}

export function isPasskeyDeletePath(pathname: string): boolean {
  return pathname.endsWith(PASSKEY_DELETE_PATH);
}

/** Recent-auth gate for enrol/delete commits (throws StitchedError). */
export async function assertRecentAuthForPasskey(
  headers: Headers,
): Promise<void> {
  await requireRecentAuth(headers);
}

/** Resolve the caller's email through the my_email definer (recent
 * auth in SQL); null when it cannot be resolved. */
async function resolveOwnEmail(headers: Headers): Promise<string | null> {
  try {
    const fresh = await getFreshSession(headers);
    if (!fresh) return null;
    return await authSql.begin(async (tx) => {
      await setWriterGuc(tx, fresh.sessionTokenHash);
      const rows = await tx<{ my_email: string | null }[]>`
        select restricted.my_email() as my_email
      `;
      return rows[0]?.my_email ?? null;
    });
  } catch {
    return null;
  }
}

/**
 * Post-commit passkey notice. Failure is logged (kind only, never
 * the address) and swallowed: the enrol/delete already committed
 * and must not fail because the notice could not send.
 */
export async function notifyPasskeyChanged(
  kind: PasskeyNoticeKind,
  headers: Headers,
): Promise<void> {
  try {
    const to = await resolveOwnEmail(headers);
    if (!to) return;
    await getMailer().sendPasskeyNotice({ to, kind });
  } catch {
    console.error(`passkey notice failed: ${kind}`);
  }
}
