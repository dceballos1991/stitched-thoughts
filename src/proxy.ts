import { NextResponse, type NextRequest } from "next/server";
import postgres, { type Sql } from "postgres";
import { resolveClientMode } from "@/data/client-mode";
import { normalizeTag } from "@/domain/rules";
import { resolveIndexing } from "@/lib/seo/indexing";

// Plan 10 admin no-store stamp, plus the SEO-A fences (S2/S6/S9):
//
// 1. X-Robots-Tag noindex for every private surface in every mode,
//    and for the whole site on any noindex-mode host (simulator,
//    preview, or non-canonical — the resolveIndexing decision the
//    metadata path makes, review P2). Header and meta noindex are belt
//    and braces — the meta is what a crawler renders, the header
//    covers error pages and any route whose metadata a future
//    editor forgets. Response headers cannot be set from a Server
//    Component in Next 16 (headers() is read-only there), so this
//    proxy stamps them. The admin Cache-Control pair stays
//    exactly as plan 10 left it.
//
// 2. Pre-stream 404s and the tag-slug redirect (S6/S9). With
//    Cache Components the prerendered shell streams first, so a
//    notFound() inside a page can only stream its UI under a 200
//    (Next's loading docs: soft-404s under PPR). The status-bearing
//    check therefore runs here, before streaming: /tag slugs are
//    pure URL logic; /t and /w existence is one indexed SELECT in
//    http mode (skipped for RSC navigations, whose streamed
//    not-found boundary still applies, and fail-open on any
//    database error so a sick database never 404s live threads).
//    Simulator mode never queries: its catalog is browser-local,
//    so sim detail pages keep the client boundary (recorded in
//    docs/backend/build-notes.md). The predicates mirror
//    getPublicThreadBody and writerExistsNamed exactly.
const PRIVATE_PREFIXES = ["/me", "/search", "/sign-in", "/admin", "/kit"];
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let proxySql: Sql | null = null;
function sqlForCheck(): Sql | null {
  const url = process.env.DATABASE_URL?.trim() ?? "";
  if (url === "") {
    return null;
  }
  proxySql ??= postgres(url, {
    prepare: false,
    max: 2,
    connect_timeout: 5,
    idle_timeout: 20,
  });
  return proxySql;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function notFoundResponse(heading: string): NextResponse {
  const title = `${heading} · stitched thoughts`;
  const html = [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<title>${title}</title>`,
    '<meta name="robots" content="noindex">',
    "</head>",
    '<body style="background:#f5f3ec;color:#25231c;font-family:Georgia,serif;margin:0;padding:4rem 1.5rem">', // tokens-ok
    `<h1 style="font-size:2.25rem;font-weight:400">${heading}.</h1>`, // tokens-ok
    '<p><a href="/" style="color:#25231c;font-family:monospace">back to all threads</a></p>', // tokens-ok
    "</body>",
    "</html>",
  ].join("\n");
  return new NextResponse(html, {
    status: 404,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
    },
  });
}

async function threadVisible(id: string): Promise<boolean | null> {
  const sql = sqlForCheck();
  if (sql === null) {
    return null;
  }
  try {
    const rows = (await sql`
      select exists(
        select 1 from threads t
        where t.id = ${id}::uuid and t.hidden_at is null
          and exists (
            select 1 from stitches s
            where s.thread_id = t.id and s.seq = 1 and s.hidden_at is null
          )
      ) as present`) as unknown as { present: boolean }[];
    return rows[0]?.present === true;
  } catch {
    return null;
  }
}

async function tagHasKnottedThread(tag: string): Promise<boolean | null> {
  const sql = sqlForCheck();
  if (sql === null) {
    return null;
  }
  try {
    const rows = (await sql`
      select exists(
        select 1 from thread_tags tt
        join threads t on t.id = tt.thread_id
        where tt.tag_id = ${tag} and t.knotted_at is not null
          and t.hidden_at is null
          and t.last_stitch_at < date_trunc('minute', now())
          and not exists (
            select 1 from stitches o
            where o.thread_id = t.id and o.seq = 1 and o.hidden_at is not null
          )
      ) as present`) as unknown as { present: boolean }[];
    return rows[0]?.present === true;
  } catch {
    return null;
  }
}

async function writerExists(penName: string): Promise<boolean | null> {
  const sql = sqlForCheck();
  if (sql === null) {
    return null;
  }
  try {
    const rows = (await sql`
      select exists(
        select 1 from writer_profiles wp
        where wp.pen_name = ${penName} and wp.status <> 'deleted'
          and exists (
            select 1 from stitches s
            join threads t on t.id = s.thread_id
            where s.display_pen_name = ${penName} and s.signature = 'named'
              and s.hidden_at is null and t.hidden_at is null
              and not exists (
                select 1 from stitches o
                where o.thread_id = t.id and o.seq = 1 and o.hidden_at is not null
              )
          )
      ) as present`) as unknown as { present: boolean }[];
    return rows[0]?.present === true;
  } catch {
    return null;
  }
}

export async function proxy(request: NextRequest) {
  const url = new URL(request.url);
  const host = request.headers.get("host");
  const modeEnv = {
    DATABASE_URL: process.env.DATABASE_URL,
    NEXT_PUBLIC_ENABLE_SIM: process.env.NEXT_PUBLIC_ENABLE_SIM,
  };
  const isRscNavigation =
    request.headers.get("rsc") === "1" ||
    request.headers.get("next-router-state-tree") !== null;
  const pathname = url.pathname;

  // /tag/<slug>: canonical slug or a pre-stream 404/308, both modes.
  const tagMatch = /^\/tag\/([^/]+)$/.exec(pathname);
  if (tagMatch !== null) {
    const decoded = decodeSegment(tagMatch[1] ?? "");
    const normalized = normalizeTag(decoded);
    if (normalized === null) {
      return notFoundResponse("this tag isn&apos;t here");
    }
    if (normalized !== decoded) {
      const target = new URL(request.url);
      target.pathname = `/tag/${encodeURIComponent(normalized)}`;
      target.search = "";
      return NextResponse.redirect(target, 308);
    }
    // A hub with no knotted visible thread is missing (S9); the
    // page's own notFound streams under 200 (see header note), so
    // the count check runs here in http mode, fail-open on error.
    // Sim mode keeps its client boundary (browser-local catalog).
    if (
      !isRscNavigation &&
      resolveClientMode(modeEnv, host) === "http" &&
      (await tagHasKnottedThread(normalized)) === false
    ) {
      return notFoundResponse("this tag isn&apos;t here");
    }
  }

  // /t/<id> and /w/<penName> existence, http mode only, full page
  // loads only (RSC navigations keep the streamed boundary).
  if (!isRscNavigation && resolveClientMode(modeEnv, host) === "http") {
    const threadMatch = /^\/t\/([^/]+)$/.exec(pathname);
    if (threadMatch !== null) {
      const id = decodeSegment(threadMatch[1] ?? "");
      if (!UUID_RE.test(id)) {
        return notFoundResponse("this thread isn&apos;t here");
      }
      if ((await threadVisible(id)) === false) {
        return notFoundResponse("this thread isn&apos;t here");
      }
    }
    const writerMatch = /^\/w\/([^/]+)$/.exec(pathname);
    if (writerMatch !== null) {
      const penName = decodeSegment(writerMatch[1] ?? "");
      if ((await writerExists(penName)) === false) {
        return notFoundResponse("this pen name isn&apos;t here");
      }
    }
  }

  const response = NextResponse.next();
  const isPrivate = PRIVATE_PREFIXES.some(
    (prefix) =>
      pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  const isExcludedHost = resolveIndexing(modeEnv, host) === "noindex";
  if (isPrivate || isExcludedHost) {
    response.headers.set(
      "X-Robots-Tag",
      "noindex, nofollow, noarchive",
    );
  }
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    response.headers.set("Cache-Control", "private, no-store");
  }
  return response;
}

export const config = {
  matcher: [
    "/admin/:path*",
    "/me",
    "/me/:path*",
    "/search",
    "/search/:path*",
    "/sign-in",
    "/sign-in/:path*",
    "/kit",
    "/kit/:path*",
    "/t/:path*",
    "/w/:path*",
    "/tag/:path*",
    // Host-wide fence: every other page-like path (assets excluded).
    "/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|.*\\..*).*)",
  ],
};
