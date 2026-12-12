// Sitewide security headers (seo-c, quality Q1 + plan ruling S7).
// next.config.ts turns buildHeaders() into its headers() table; the
// pure builder lives here so every rule is unit-testable without a
// server. Ordering is load-bearing: the /(.*) entry comes first and
// the specific entries after it, so per-route values (no-referrer on
// /search and /sign-in/continue) win over the sitewide default.

export type HeaderEntry = { key: string; value: string };
export type HeaderRule = { source: string; headers: HeaderEntry[] };

export type HeaderEnv = {
  /** Backend configured? Absent means the simulator serves (S2). */
  databaseUrl?: string | null;
  enableSim?: string | null;
  sentryDsn?: string | null;
  isDev?: boolean;
};

// sha256 of the one inline script the app ships verbatim
// (history.replaceState on /sign-in/continue). Report-only today:
// if that script changes, the stale hash shows up as a report, not
// a breakage, and must be recomputed before enforcement (Q1).
const CONTINUE_SCRIPT_HASH =
  "'sha256-ixzo+owSEfJWq9z0HJaxCJAlk3mRYZRq9JaxhZ3hBmA='";

function sentryOrigin(dsn: string | null | undefined): string | null {
  const trimmed = dsn?.trim();
  if (!trimmed) {
    return null;
  }
  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
}

/**
 * The staged CSP (report-only, never nonces: nonces force dynamic
 * rendering and are incompatible with the PPR shell this app
 * prerenders — see the Next 16 CSP guide). SRI + this policy keep
 * static generation valid. Turnstile is the only third-party
 * script/frame; blob: covers the client share-preview images.
 */
export function contentSecurityPolicy(env: HeaderEnv = {}): string {
  const sentry = sentryOrigin(env.sentryDsn);
  const directives = [
    "default-src 'self'",
    [
      "script-src 'self'",
      "https://challenges.cloudflare.com",
      CONTINUE_SCRIPT_HASH,
      ...(env.isDev ? ["'unsafe-eval'"] : []),
    ].join(" "),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    ["connect-src 'self'", ...(sentry ? [sentry] : [])].join(" "),
    "frame-src https://challenges.cloudflare.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ];
  return directives.join("; ");
}

const NOINDEX: HeaderEntry = {
  key: "X-Robots-Tag",
  value: "noindex, nofollow, noarchive",
};

/**
 * Simulator serving is fenced from indexing at the header layer
 * (S2): with no backend env (or the explicit demo flag) every
 * response carries X-Robots-Tag. Host-based sim serving (demo.*
 * hosts with env set) cannot be seen from config; that half stays
 * with the proxy/metadata layer (seo-a).
 */
export function simModeNoindex(env: HeaderEnv): boolean {
  return !env.databaseUrl?.trim() || env.enableSim === "1";
}

export function buildHeaders(env: HeaderEnv = {}): HeaderRule[] {
  const sitewide: HeaderEntry[] = [
    {
      key: "Strict-Transport-Security",
      value: "max-age=63072000; includeSubDomains",
    },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=()",
    },
    { key: "X-Frame-Options", value: "DENY" },
    {
      key: "Content-Security-Policy-Report-Only",
      value: contentSecurityPolicy(env),
    },
    ...(simModeNoindex(env) ? [NOINDEX] : []),
  ];

  const privateNoStoreSearch: HeaderEntry[] = [
    { key: "Cache-Control", value: "private, no-store" },
    { key: "Referrer-Policy", value: "no-referrer" },
    NOINDEX,
  ];
  const privateNoStore: HeaderEntry[] = [
    { key: "Cache-Control", value: "private, no-store" },
    NOINDEX,
  ];

  return [
    { source: "/(.*)", headers: sitewide },
    { source: "/search", headers: privateNoStoreSearch },
    { source: "/search/:path*", headers: privateNoStoreSearch },
    {
      source: "/sign-in/continue",
      headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
    },
    { source: "/sign-in", headers: [NOINDEX] },
    { source: "/sign-in/:path*", headers: [NOINDEX] },
    { source: "/me", headers: privateNoStore },
    { source: "/me/:path*", headers: privateNoStore },
    { source: "/admin/:path*", headers: [NOINDEX] },
    { source: "/kit", headers: [NOINDEX] },
    { source: "/kit/:path*", headers: [NOINDEX] },
    {
      source: "/safety",
      headers: [{ key: "Cache-Control", value: "public, max-age=3600" }],
    },
    {
      source: "/privacy",
      headers: [{ key: "Cache-Control", value: "public, max-age=3600" }],
    },
    {
      source: "/terms",
      headers: [{ key: "Cache-Control", value: "public, max-age=3600" }],
    },
  ];
}
