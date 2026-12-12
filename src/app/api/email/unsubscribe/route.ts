import { getDbClientFromEnv } from "@/db/client";
import { LIFECYCLE_STREAMS } from "@/domain/rules";
import type { LifecycleStream } from "@/domain/types";
import { getClientIp } from "@/lib/auth/core";
import {
  resolveLifecycleTokenSecret,
  verifyUnsubscribeToken,
  withdrawConsent,
} from "@/lib/email/consent";
import { captureServerError } from "@/lib/observability";
import {
  RATE_LIMIT_ROW_RETENTION_MS,
  hashSubject,
  ipSubject,
} from "@/lib/rate-limit";
import { tryRecordRateLimitHit } from "@/lib/rate-limit-postgres";

// Lifecycle unsubscribe surface (plan 21 WP-F, D-54; RFC 8058).
//
// Link shape (frozen here for WP-B's footer + List-Unsubscribe):
//   <origin>/api/email/unsubscribe?u=<userId>&s=<stream>&t=<token>
// where <token> is WP-A's mintUnsubscribeToken(userId, stream, secret),
// an HMAC hex carrying no writer id in clear. GET only confirms —
// mail scanners prefetch links, so a GET never writes. POST withdraws
// exactly that stream through WP-A's withdrawConsent: source
// "one-click" when the RFC 8058 List-Unsubscribe-Post header is
// present, else "unsubscribe-link" (the confirm form below). No login
// is ever required. An already-withdrawn stream answers with the
// same shape as a fresh withdrawal, and every token failure answers
// with one identical 400 — a probe must not confirm account
// existence (red-team additions, plan 21 test plan).
//
// Rate limiting rides plan 03's Postgres store fail-closed (D-23):
// every request records one hit on the "unsubscribe-ip" limiter
// before any token work; a store error denies the request (503) and
// writes nothing. The limiter name is used directly through the
// store primitives because RATE_LIMITS is plan 03's frozen table
// (its snapshot test pins the key set) outside this package's Owns
// list; see docs/backend/build-notes.md (lifecycle WP-F).

const ROUTE_LABEL = "/api/email/unsubscribe";

const IP_LIMITER = "unsubscribe-ip";
const IP_LIMIT = 30;
const IP_WINDOW_SECONDS = 60;

const MAX_USER_ID_LENGTH = 256;
const MAX_TOKEN_LENGTH = 128;

const STREAM_WORDS: Record<LifecycleStream, string> = {
  line: "today's line letters",
  digest: "thread digest letters",
  invites: "invite prompt letters",
  "bound-month": "bound month letters",
  "product-notes": "product note letters",
};

type ParsedLink = { userId: string; stream: LifecycleStream; token: string };

const BASE_HEADERS: Record<string, string> = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function htmlPage(body: string, status: number, extra?: HeadersInit): Response {
  const html = [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    "<title>stitched thoughts</title>",
    "</head>",
    "<body>",
    body,
    "</body>",
    "</html>",
  ].join("\n");
  return new Response(html, {
    status,
    headers: {
      ...BASE_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      ...(extra ?? {}),
    },
  });
}

function textResponse(text: string, status: number, extra?: HeadersInit): Response {
  return new Response(text, {
    status,
    headers: {
      ...BASE_HEADERS,
      "Content-Type": "text/plain; charset=utf-8",
      ...(extra ?? {}),
    },
  });
}

function invalidLinkResponse(asHtml: boolean): Response {
  return asHtml
    ? htmlPage("<p>this link is not valid.</p>", 400)
    : textResponse("this link is not valid.\n", 400);
}

function serverErrorResponse(asHtml: boolean): Response {
  return asHtml
    ? htmlPage("<p>something went wrong.</p>", 500)
    : textResponse("something went wrong.\n", 500);
}

function tooManyResponse(
  asHtml: boolean,
  retryAfterSeconds: number,
): Response {
  const extra = { "Retry-After": String(retryAfterSeconds) };
  return asHtml
    ? htmlPage(
        "<p>too many requests.</p><p>try again in a little while.</p>",
        429,
        extra,
      )
    : textResponse("too many requests. try again in a little while.\n", 429, extra);
}

/**
 * Record one unsubscribe hit for this IP. True when the hit fits.
 * Throws on store failure — callers fail closed (503, no write).
 */
async function recordIpHit(request: Request): Promise<boolean> {
  const { sql } = getDbClientFromEnv();
  const now = Date.now();
  const windowMs = IP_WINDOW_SECONDS * 1000;
  const startMs = Math.floor(now / windowMs) * windowMs;
  const counted = await tryRecordRateLimitHit(
    sql,
    IP_LIMITER,
    hashSubject(ipSubject(getClientIp(request.headers))),
    new Date(startMs),
    new Date(startMs + windowMs + RATE_LIMIT_ROW_RETENTION_MS),
    IP_LIMIT,
  );
  return counted;
}

function retryAfterSeconds(): number {
  const windowMs = IP_WINDOW_SECONDS * 1000;
  const intoWindow = Date.now() % windowMs;
  return Math.max(1, Math.ceil((windowMs - intoWindow) / 1000));
}

function parseLink(request: Request): ParsedLink | null {
  const params = new URL(request.url).searchParams;
  const userId = params.get("u")?.trim() ?? "";
  const streamRaw = params.get("s")?.trim() ?? "";
  const token = params.get("t")?.trim() ?? "";
  if (
    userId === "" ||
    userId.length > MAX_USER_ID_LENGTH ||
    token === "" ||
    token.length > MAX_TOKEN_LENGTH
  ) {
    return null;
  }
  if (!(LIFECYCLE_STREAMS as readonly string[]).includes(streamRaw)) {
    return null;
  }
  return { userId, stream: streamRaw as LifecycleStream, token };
}

/** Gate shared by GET and POST: rate limit, then token verification. */
async function gate(
  request: Request,
  asHtml: boolean,
): Promise<{ link: ParsedLink } | { response: Response }> {
  try {
    const allowed = await recordIpHit(request);
    if (!allowed) {
      return { response: tooManyResponse(asHtml, retryAfterSeconds()) };
    }
  } catch (error) {
    captureServerError(error, { route: ROUTE_LABEL });
    return { response: serverErrorResponse(asHtml) };
  }

  const link = parseLink(request);
  if (!link) {
    return { response: invalidLinkResponse(asHtml) };
  }

  let secret: string;
  try {
    secret = resolveLifecycleTokenSecret();
  } catch (error) {
    captureServerError(error, { route: ROUTE_LABEL });
    return { response: serverErrorResponse(asHtml) };
  }
  if (!verifyUnsubscribeToken(link.token, link.userId, link.stream, secret)) {
    return { response: invalidLinkResponse(asHtml) };
  }
  return { link };
}

/**
 * Keep the mirrored preferences row in step with the ledger after a
 * direct withdrawal: WP-A's setPreferences diffs prefs-against-next,
 * so withdrawing here without this sync would leave the preference
 * centre showing a stream the ledger has already closed. The ledger
 * row is written first (the legal truth); a preferences row that
 * does not exist yet already reads all-off, so there is nothing to
 * sync. updated_at stays minute-truncated (SQL CHECK).
 */
async function syncPreferencesOff(
  sql: ReturnType<typeof getDbClientFromEnv>["sql"],
  link: ParsedLink,
): Promise<void> {
  switch (link.stream) {
    case "line":
      await sql`
        UPDATE email_preferences
        SET line_cadence = 'off', line_window = NULL,
            updated_at = date_trunc('minute', now())
        WHERE user_id = ${link.userId}
      `;
      return;
    case "digest":
      await sql`
        UPDATE email_preferences
        SET digest = false, updated_at = date_trunc('minute', now())
        WHERE user_id = ${link.userId}
      `;
      return;
    case "invites":
      await sql`
        UPDATE email_preferences
        SET invites = false, updated_at = date_trunc('minute', now())
        WHERE user_id = ${link.userId}
      `;
      return;
    case "bound-month":
      await sql`
        UPDATE email_preferences
        SET bound_month = false, updated_at = date_trunc('minute', now())
        WHERE user_id = ${link.userId}
      `;
      return;
    case "product-notes":
      await sql`
        UPDATE email_preferences
        SET product_notes = false, updated_at = date_trunc('minute', now())
        WHERE user_id = ${link.userId}
      `;
      return;
  }
}

function isOneClick(request: Request): boolean {
  const header = request.headers.get("list-unsubscribe-post") ?? "";
  return header.toLowerCase().includes("one-click");
}

/** GET: the confirm page. Never writes (prefetch safety). */
export async function GET(request: Request): Promise<Response> {
  const gated = await gate(request, true);
  if ("response" in gated) return gated.response;
  const { link } = gated;
  const words = STREAM_WORDS[link.stream];
  const url = new URL(request.url);
  const action = escapeHtml(`${url.pathname}${url.search}`);
  return htmlPage(
    [
      `<p>stop receiving ${words}?</p>`,
      "<p>this stops these letters only. other letters are unchanged.</p>",
      `<form method="post" action="${action}"><button type="submit">stop these letters</button></form>`,
      '<p><a href="/me">your letter preferences are on stitched thoughts.</a></p>',
    ].join("\n"),
    200,
  );
}

/** POST: RFC 8058 one-click, or the confirm form above. */
export async function POST(request: Request): Promise<Response> {
  const oneClick = isOneClick(request);
  // One-click bodies are empty by spec; drain best-effort and ignore.
  await request.text().catch(() => "");

  const gated = await gate(request, !oneClick);
  if ("response" in gated) return gated.response;
  const { link } = gated;

  try {
    const { sql } = getDbClientFromEnv();
    await withdrawConsent(
      { sql },
      {
        userId: link.userId,
        stream: link.stream,
        source: oneClick ? "one-click" : "unsubscribe-link",
      },
    );
    await syncPreferencesOff(sql, link);
  } catch (error) {
    captureServerError(error, { route: ROUTE_LABEL });
    return serverErrorResponse(!oneClick);
  }

  const words = STREAM_WORDS[link.stream];
  return oneClick
    ? textResponse(`you will not receive ${words} any more.\n`, 200)
    : htmlPage(
        [
          "<p>done.</p>",
          `<p>you will not receive ${words} any more.</p>`,
          "<p>other letters are unchanged.</p>",
        ].join("\n"),
        200,
      );
}
