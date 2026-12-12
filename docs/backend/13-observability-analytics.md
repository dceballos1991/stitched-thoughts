# 13 — Observability and analytics without breaking anonymity

Outcome: Sentry (scrubbed, allowlist contexts, error codes only),
cookieless server-side PostHog aggregates with hour-bucketed timestamps,
append-only audit helper whose pairing guard fails silently, and a health
endpoint that is public-minimal — none of which can carry stitch text,
search queries, tokens, exact publish times, or writer↔stitch pairings.

Decisions: D-08 (audit pairing ban), D-40 (`job_runs` alerting consumer), D-45.

## Depends on

01 (env), 02a (`audit_log` table), 02b (INSERT-only grant for
`app_runtime`). Wave 2a:
helpers land against contract; producers call them from wave 2b/3 (see
producer duties below — ordering is 13 helpers first, call sites after).

## Owns (exact paths)

- `instrumentation.ts`, `sentry.server.config.ts`, `sentry.client.config.ts`,
  `sentry.edge.config.ts` (root, per current Next.js docs — check
  `node_modules/next/dist/docs/` before writing, per repo `AGENTS.md`)
- `src/lib/observability.ts` (capture helpers), `src/lib/sentry-scrub.ts`,
  `src/lib/analytics.ts` (server events), `src/lib/audit.ts`
- `src/app/api/health/route.ts`

No other plan adds Sentry/PostHog calls; they call your helpers.
Producer duties (steps owned by producers, signatures owned here): 05
emits `thread_opened`/`stitch_published`/`thread_knotted` via
`trackAggregate` after its publish transactions commit; 03 calls `audit()`
for timezone changes (its `setTimezone`) and role-relevant auth events;
10 calls `audit()` inside every hide/unhide/ban/unban/role transaction
and `trackAggregate` never. Wave order supports this: 13 (2a) → 05 (2b) →
10 (3).

## Consumes / exposes

Consumes: 01 env (`SENTRY_DSN`, `POSTHOG_API_KEY` — server-only, never
`NEXT_PUBLIC_`; `POSTHOG_HOST` default `https://us.i.posthog.com`, US
cloud per R12); 09 `job_runs` reads for alert thresholds and the health
detail (read-only); `truncateToMinute`/`hourBucket` from `src/lib/time`
(plan 02a-owned module, R8; this plan never copies or re-owns it).

Exposes:

- `captureServerError(err, context)` — sends error **code and name only,
  never `err.message`** (provider/DB messages embed emails, stitch text,
  and SQL parameters), context allowlist: route/job names and error codes
  only. `beforeSend` + scrubber in `sentry-scrub.ts`: drop client events
  wholesale on `/compose*`, `/search*`, and `/sign-in*` routes (including
  `/sign-in/continue` — no analytics or Sentry client event fires there);
  strip `request.data`, `extra`, and headers `authorization`/`cookie`;
  scrub URL query strings entirely and every key matching
  `q|token|email|penName|text|stitch|query|authorization|cookie|credential|handMark|strokes|mutationId|writerId`
  recursively. Never attach user-supplied text.
- `trackAggregate(event, props)`: only `thread_opened {form, lang}`,
  `stitch_published {signature, form, lang, count_bucket}`, `thread_knotted
  {auto: boolean}`, `digest_sent` (future — do not emit in v1). Runtime
  throws on any prop key outside the allowlist (tests enforce; `timezone`,
  `threadId`, `userId`, `stitchId` all throw). `count_bucket` comes from
  the exported `countBucket(n)` mapper in this module (plan 05 imports it
  and keeps no local mapping): `1 → "1"`, `2–10 → "2-10"`, `11–25 →
  "11-25"`, `26–50 → "26-50"` (values above 50 stay in the top bucket;
  char stitches pass grapheme counts through the same edges). Every
  event's
  PostHog timestamp is overridden to `hourBucket(now)` — never the send
  instant — so timestamp + form + lang cannot fingerprint a stitch (S23).
  Cookieless PostHog (`persistence: 'memory'`, autocapture false,
  pageviews manual-off) against `POSTHOG_HOST`; `Sec-GPC: 1` → no-op.
  Never `identify()`, never user id, thread id, email.
- `audit(db, entry)`: append-only insert into `audit_log` (no org/ip/ua;
  `app_runtime` holds INSERT only, no SELECT — 02b). **Refuses** entries
  whose `data` contains both a writer identifier (`writerId`, `userId`,
  `penName`, `email`) and a `stitchId` (pairing guard, D-08/D-45): throws
  in dev/test; in production drops silently, increments the exported
  `observabilityCounters.auditDropped` counter, and writes nothing to any
  log (no `console.error` of the entry, ever).
- `GET /api/health`: public shape exactly `{ok, db: boolean}` — no
  versions, no counts. Job detail `{jobs: {lastOkByJob}}` (minute-truncated
  timestamps from 09 `job_runs`) is returned only when the request carries
  `?detail=jobs` **and** a valid `CRON_SECRET` bearer header; any other
  request gets the public shape with 200. Used by 16 promotion gates.

## Steps

1. Sentry configs + scrubber (code/name-only capture, wholesale route
   drops, extended key list); verify with a forced-error route in test only.
2. Analytics helper + allowlist throw + `countBucket(n)` + hour-bucket
   timestamp override; PostHog server client singleton against
   `POSTHOG_HOST` (flush on Vercel via `posthog-node` await/flush pattern).
3. Audit helper + pairing guard (silent drop + counter in production).
4. Health route with public/detail shaping.

## Test plan

- Unit: scrubber corpus (token URL, `q=` search URL, stitch text and email
  inside `err.message` → captured event carries code+name only, both
  absent; `authorization`/`cookie` headers, `credential`/`handMark`/
  `strokes`/`mutationId`/`writerId` keys → all absent after scrub; client
  event on `/compose`, `/search`, `/sign-in/continue` → dropped whole);
  analytics allowlist (extra keys `threadId`/`userId`/`timezone` throw;
  `Sec-GPC` no-op); `countBucket` edges (1, 2, 10, 11, 25, 26, 50, 120);
  payload capture with fake PostHog asserts every event timestamp is
  hour-aligned (`minutes/seconds/ms` zero); audit pairing guard (paired
  entry refused in dev, allowed unpaired; in production mode paired entry
  dropped, `auditDropped` increments, `console.error` spy never called).
- Integration: health endpoint against local Postgres up/down, public
  shape without secret, detail shape with `?detail=jobs` + bearer, public
  shape when detail requested without/with wrong secret; audit insert
  append-only (UPDATE and SELECT as `app_runtime` rejected by 02b grants —
  assert error surfaces).
- Playwright: none. Browser check: no client Sentry/PostHog event fires on
  `/sign-in/continue`, `/compose`, or `/search` (assert in 14b's flow
  test — cross-ref).

## Acceptance criteria

- Scrubber + allowlist + pairing + hour-bucket tests green; `grep` for
  `posthog.capture` outside `src/lib/analytics.ts` empty; `grep` for
  `err.message` in `observability.ts` empty; health route returns no
  sensitive fields in public shape.

## Out of scope

Dashboards/alerts config in vendor UIs (founder, README steps record
PostHog US cloud and minimum log retention), log aggregation platform
(Vercel logs + `job_runs` suffice v1), session replay (never), producer
call sites themselves (03/05/10 steps consume these signatures).
