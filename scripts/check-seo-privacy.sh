#!/usr/bin/env bash
# SEO privacy re-check (seo-c, privacy R7). Read-only curl assertions
# for the staging drill in docs/DEPLOY.md ("Search, archive and
# unfurler removal"): security headers sitewide, noindex fencing on
# private routes, robots/sitemap contents when those routes exist,
# and date-only sitemap timestamps (never minute precision — F13).
#
# Usage:
#   BASE_URL=http://localhost:4484 bash scripts/check-seo-privacy.sh
#   BASE_URL=https://www.stitchedthoughts.com REQUIRE_SEO_ROUTES=1 \
#     bash scripts/check-seo-privacy.sh
#
# REQUIRE_SEO_ROUTES=1 turns a missing /robots.txt or /sitemap.xml
# from a warning into a failure (use it on staging/production, where
# seo-a's routes must exist; locally on a seo-c-only tree they are
# warnings). Exit 0 = every assertion held, 1 = at least one failed.
#
# Fixture checks (review P8/P6; skipped with warnings when unset):
#   SEO_CHECK_THREAD_ID=<visible thread id> — page answers 200 and
#     its advertised og:image path resolves to a PNG on this origin
#     (the minted route hash must match the running build).
#   SEO_CHECK_HIDDEN_THREAD_ID=<hidden thread id> — page answers the
#     generic 404 and the id is absent from sitemap.xml.
#   SEO_CHECK_ANON_PENNAME=<url-encoded pen name> — an anonymous-only
#     writer answers 404 at /w/<name>.
# Host-fence checks always run: preview and non-canonical Host
# spellings must carry X-Robots-Tag (meaningful where the origin
# routes by Host, e.g. local/staging drills).

set -u

BASE_URL="${BASE_URL:-http://localhost:4484}"
BASE_URL="${BASE_URL%/}"
REQUIRE_SEO_ROUTES="${REQUIRE_SEO_ROUTES:-0}"

failures=0
warnings=0

pass() { printf 'ok   %s\n' "$1"; }
fail() { printf 'FAIL %s\n' "$1"; failures=$((failures + 1)); }
warn() { printf 'warn %s\n' "$1"; warnings=$((warnings + 1)); }

# headers_for PATH -> response headers (lowercased keys), empty on error.
headers_for() {
  curl -s -o /dev/null -D - --max-time 15 "$BASE_URL$1" 2>/dev/null | tr '[:upper:]' '[:lower:]'
}

has_header() { # PATH HEADER-LOWERCASE
  headers_for "$1" | grep -q "^$2:"
}

expect_header() { # PATH HEADER-LOWERCASE DESCRIPTION
  if has_header "$1" "$2"; then
    pass "$3"
  else
    fail "$3 (missing $2 on $1)"
  fi
}

# headers_for_host HOST PATH -> response headers (lowercased keys).
headers_for_host() {
  curl -s -o /dev/null -D - --max-time 15 -H "Host: $1" "$BASE_URL$2" 2>/dev/null | tr '[:upper:]' '[:lower:]'
}

expect_header_for_host() { # HOST PATH HEADER-LOWERCASE DESCRIPTION
  if headers_for_host "$1" "$2" | grep -q "^$3:"; then
    pass "$4"
  else
    fail "$4 (missing $3 for Host $1 on $2)"
  fi
}

status_for() { # PATH
  curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$BASE_URL$1" 2>/dev/null
}

SEO_CHECK_THREAD_ID="${SEO_CHECK_THREAD_ID:-}"
SEO_CHECK_HIDDEN_THREAD_ID="${SEO_CHECK_HIDDEN_THREAD_ID:-}"
SEO_CHECK_ANON_PENNAME="${SEO_CHECK_ANON_PENNAME:-}"
sitemap_body=""

# --- sitewide security headers on / ---------------------------------
for spec in \
  "strict-transport-security:HSTS" \
  "x-content-type-options:nosniff" \
  "permissions-policy:Permissions-Policy" \
  "x-frame-options:frame denial" \
  "content-security-policy-report-only:report-only CSP"; do
  header="${spec%%:*}"
  label="${spec#*:}"
  expect_header "/" "$header" "sitewide $label"
done

if has_header "/" "x-powered-by"; then
  fail "X-Powered-By is present on /"
else
  pass "no X-Powered-By on /"
fi

if has_header "/" "content-security-policy:"; then
  fail "enforcing Content-Security-Policy present on / (must stay report-only until the Q1 soak ends)"
else
  pass "CSP is report-only, not enforcing, on /"
fi

referrer="$(headers_for / | sed -n 's/^referrer-policy:[[:space:]]*//p' | head -1 | tr -d '\r')"
case "$referrer" in
  strict-origin-when-cross-origin|no-referrer|strict-origin)
    pass "sitewide Referrer-Policy is $referrer" ;;
  *)
    fail "sitewide Referrer-Policy on / is '${referrer:-absent}'" ;;
esac

# --- private routes are fenced from indexing -------------------------
for path in /me /search /sign-in /sign-in/continue /admin/moderation /kit; do
  expect_header "$path" "x-robots-tag" "noindex header on $path"
done

search_referrer="$(headers_for '/search?q=seo-check-nonce' | sed -n 's/^referrer-policy:[[:space:]]*//p' | head -1 | tr -d '\r')"
if [ "$search_referrer" = "no-referrer" ]; then
  pass "search keeps Referrer-Policy: no-referrer"
else
  fail "search Referrer-Policy is '${search_referrer:-absent}' (words must not leak via Referer)"
fi

# The nonce query must never echo into the search page metadata
# (F10): a static title/description is correct; the words travelling
# into <title> or meta tags would be an indexable oracle for "does
# this anonymous text exist". (Next's flight payload also serialises
# the request URL as router bookkeeping — that is not metadata and
# the page is noindexed either way; seo-c deviation recorded.)
search_html="$(curl -s --max-time 15 "$BASE_URL/search?q=seo-check-nonce-7f3a" 2>/dev/null)"
if printf '%s' "$search_html" | grep -Eq '<title[^>]*>[^<]*seo-check-nonce-7f3a|<meta[^>]*(og:title|description)[^>]*seo-check-nonce-7f3a'; then
  fail "search query echoed into /search metadata"
else
  pass "search query not echoed into /search metadata"
fi

# --- robots.txt -------------------------------------------------------
robots_status="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$BASE_URL/robots.txt" 2>/dev/null)"
if [ "$robots_status" = "200" ]; then
  robots_body="$(curl -s --max-time 15 "$BASE_URL/robots.txt" 2>/dev/null)"
  if printf '%s' "$robots_body" | grep -qi '^sitemap:'; then
    pass "robots.txt names the sitemap"
  else
    fail "robots.txt has no Sitemap line"
  fi
  if printf '%s' "$robots_body" | grep -qi 'disallow:.*\/api'; then
    pass "robots.txt disallows /api"
  else
    fail "robots.txt does not disallow /api"
  fi
elif [ "$REQUIRE_SEO_ROUTES" = "1" ]; then
  fail "robots.txt returned $robots_status (required on this host)"
else
  warn "robots.txt returned $robots_status (seo-a route not present on this tree/host)"
fi

# --- sitemap.xml ------------------------------------------------------
sitemap_status="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$BASE_URL/sitemap.xml" 2>/dev/null)"
if [ "$sitemap_status" = "200" ]; then
  sitemap_body="$(curl -s --max-time 15 "$BASE_URL/sitemap.xml" 2>/dev/null)"
  if printf '%s' "$sitemap_body" | grep -Eiq '<loc>[^<]*(/me|/search|/admin|/sign-in)'; then
    fail "sitemap lists a private URL"
  else
    pass "sitemap lists no private URLs"
  fi
  if printf '%s' "$sitemap_body" | grep -Eq '<lastmod>[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:'; then
    fail "sitemap lastmod carries time-of-day precision (date only, F13)"
  else
    pass "sitemap lastmod values are date-only"
  fi
elif [ "$REQUIRE_SEO_ROUTES" = "1" ]; then
  fail "sitemap.xml returned $sitemap_status (required on this host)"
else
  warn "sitemap.xml returned $sitemap_status (seo-a route not present on this tree/host)"
fi

# --- host fences (S2/P2/P5): preview and non-canonical hosts ------
for host in preview.vercel.app preview.vercel.app. staging.example.com; do
  expect_header_for_host "$host" "/" "x-robots-tag" "noindex header for Host $host"
done
expect_header_for_host "DEMO.stitchedthoughts.com" "/" "x-robots-tag" "noindex header for Host DEMO.stitchedthoughts.com"

# --- fixture threads/writers (P8) -----------------------------------
if [ -n "$SEO_CHECK_THREAD_ID" ]; then
  thread_status="$(status_for "/t/$SEO_CHECK_THREAD_ID")"
  if [ "$thread_status" = "200" ]; then
    pass "fixture thread /t/$SEO_CHECK_THREAD_ID answers 200"
  else
    fail "fixture thread /t/$SEO_CHECK_THREAD_ID answered $thread_status (expected 200)"
  fi
  # The advertised og:image path must resolve on this origin (P6):
  # a stale hardcoded route hash 404s here instead of in unfurls.
  thread_html="$(curl -s --max-time 15 "$BASE_URL/t/$SEO_CHECK_THREAD_ID" 2>/dev/null)"
  og_tag="$(printf '%s' "$thread_html" | grep -o '<meta[^>]*property="og:image"[^>]*>' | head -1)"
  og_url="$(printf '%s' "$og_tag" | sed -n 's/.*content="\([^"]*\)".*/\1/p')"
  og_path="$(printf '%s' "$og_url" | sed 's|^https\?://[^/]*||')"
  if [ -z "$og_path" ]; then
    fail "fixture thread page carries no og:image (cannot verify the minted path resolves)"
  else
    og_result="$(curl -s -o /dev/null -w '%{http_code} %{content_type}' --max-time 15 "$BASE_URL$og_path" 2>/dev/null)"
    case "$og_result" in
      "200 image/png"|"200 image/png;"*)
        pass "advertised og:image path resolves to a PNG ($og_path)" ;;
      *)
        fail "advertised og:image path $og_path answered '$og_result' (expected 200 image/png)" ;;
    esac
  fi
else
  warn "SEO_CHECK_THREAD_ID not set; visible-thread fixture checks skipped"
fi

if [ -n "$SEO_CHECK_HIDDEN_THREAD_ID" ]; then
  hidden_status="$(status_for "/t/$SEO_CHECK_HIDDEN_THREAD_ID")"
  if [ "$hidden_status" = "404" ]; then
    pass "hidden fixture thread answers 404"
  else
    fail "hidden fixture thread answered $hidden_status (expected 404)"
  fi
  if [ -n "$sitemap_body" ]; then
    if printf '%s' "$sitemap_body" | grep -q "/t/$SEO_CHECK_HIDDEN_THREAD_ID"; then
      fail "sitemap still lists the hidden fixture thread"
    else
      pass "sitemap omits the hidden fixture thread"
    fi
  else
    warn "sitemap unavailable; hidden-thread omission check skipped"
  fi
else
  warn "SEO_CHECK_HIDDEN_THREAD_ID not set; hidden-thread fixture checks skipped"
fi

if [ -n "$SEO_CHECK_ANON_PENNAME" ]; then
  writer_status="$(status_for "/w/$SEO_CHECK_ANON_PENNAME")"
  if [ "$writer_status" = "404" ]; then
    pass "anonymous-only fixture writer answers 404"
  else
    fail "anonymous-only fixture writer answered $writer_status (expected 404)"
  fi
else
  warn "SEO_CHECK_ANON_PENNAME not set; anonymous-writer fixture check skipped"
fi

printf '\n%d failure(s), %d warning(s)\n' "$failures" "$warnings"
[ "$failures" -eq 0 ]
