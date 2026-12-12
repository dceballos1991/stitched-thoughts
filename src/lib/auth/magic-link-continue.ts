import { createHash } from "node:crypto";

// Magic-link continue flow (D-20, studio copy, tenancy stripped): the
// emailed URL points at /sign-in/continue (never straight at the
// consuming verify endpoint), the callback is validated before it is
// honoured, and merely loading the continue page consumes nothing —
// only the explicit Continue gesture reaches /magic-link/verify, so
// mail-scanner prefetch cannot burn the token. Deviation from the
// studio spelling (recorded in build-notes): the callback is
// revalidated per request here and by the plugin's origin check,
// instead of server-side storage keyed by token hash.

export const CONTINUE_PATH = "/sign-in/continue";
export const VERIFY_PATH = "/api/auth/magic-link/verify";
const PLUGIN_VERIFY_SUFFIX = "/magic-link/verify";

/** SHA-256 hex of a token (the storage keying form for token hashes). */
export function tokenHash(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function hasControlOrBackslash(value: string): boolean {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) return true;
    if (ch === "\\") return true;
  }
  return false;
}

function hasDotSegment(path: string): boolean {
  return path
    .split("/")
    .some((segment) => segment === "." || segment === "..");
}

/**
 * Validate a post-sign-in callback. Only same-origin absolute paths
 * pass: a single leading slash, no protocol-relative //host, no
 * backslashes, no controls, no encoded slash/backslash escapes that
 * decode into either, and no dot segments. Returns the path (with
 * any query/hash) or null.
 */
export function validateCallbackURL(
  callbackURL: string | null | undefined,
): string | null {
  if (callbackURL === null || callbackURL === undefined) return null;
  const value = callbackURL.trim();
  if (value === "" || value.length > 2048) return null;
  if (hasControlOrBackslash(value)) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  // Decode once for the escape checks (%2F%2F, %5C, %2e%2e), then
  // judge the decoded form with the same rules. The returned value
  // stays the original spelling.
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return null;
  }
  if (hasControlOrBackslash(decoded)) return null;
  if (!decoded.startsWith("/") || decoded.startsWith("//")) return null;
  const pathOnly = decoded.split(/[?#]/, 1)[0] ?? "";
  if (hasDotSegment(pathOnly)) return null;
  return value;
}

/**
 * Rewrite a plugin verify URL (…/magic-link/verify?token=…) into the
 * continue-page URL (…/sign-in/continue?token=…) sent in the email.
 * Query parameters pass through unchanged. Unparseable input returns
 * unchanged.
 */
export function rewriteMagicLinkUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (!parsed.pathname.endsWith(PLUGIN_VERIFY_SUFFIX)) {
    return url;
  }
  // The continue page is an app route, not an /api/auth mount:
  // the rewritten path is exactly CONTINUE_PATH.
  parsed.pathname = CONTINUE_PATH;
  return parsed.toString();
}

/** The verify URL the Continue button submits to (GET form). */
export function buildVerifyUrl(
  token: string,
  callbackURL: string | null,
): string {
  const params = new URLSearchParams({ token });
  params.set("callbackURL", callbackURL ?? "/");
  params.set("errorCallbackURL", CONTINUE_PATH);
  return `${VERIFY_PATH}?${params.toString()}`;
}
