# 01 — Foundation: Neon/Drizzle setup, env, local Postgres, CI

Outcome: the repo can connect to Postgres (local ephemeral for tests, Neon for
previews/prod), run migrations as owner and the app as `app_runtime`, and pass
one CI gate — before any feature code exists.

Decisions: D-27 (one baseline), D-28 (`postgres.js`, `prepare:false`, pool bounds),
D-44 as amended (preview env names), D-49 (this plan pre-creates the
`check:redteam` script; plan 17 alone wires it into CI). The shared
`src/lib/time.ts` minute-truncation helper is owned by plan 02a (D-37/R8),
not here — this plan only guarantees the harness can run its tests.

## Depends on

Nothing. First plan. Package manager stays **npm** (repo lockfile is npm;
do not introduce bun).

## Owns (exact paths — no other plan edits these)

- `package.json` (dependencies + scripts only; every later plan's script and
  dependency is pre-created here, see Scripts — no later plan edits this file,
  E8/E13)
- `drizzle.config.ts`
- `src/db/client.ts`
- `src/lib/env.ts`
- `.env.example` (names and placeholders only — never real values)
- `scripts/test-db.sh`, `scripts/run-db-tests.ts`, `scripts/apply-custom-sql.ts`,
  `scripts/check-migrations.ts` (copied/adapted from `studio-stack/app/scripts/`)
- `vitest.integration.config.ts`
- `playwright.config.ts` + `e2e/smoke.spec.ts` skeleton (E27; each UI plan
  adds specs under `e2e/<plan>/` in its own §Owns)
- `.github/workflows/check.yml`

## Consumes / exposes

Consumes: founder-provisioned Neon URLs via env (README founder steps); nothing
in code. Exposes to all later plans:

- `createDbClient(url)` / `getDbClientFromEnv()` returning `{db, sql}`
  (`postgres.js`, `prepare:false`, `max:4`, connect/idle timeouts set);
  `db` is `null` when `DATABASE_URL` is unset (build-safe), matching studio.
- `env` schema (zod, fail-closed in production): `DATABASE_URL` (pooled,
  `app_runtime`), `DATABASE_MIGRATION_URL` (direct, owner — production/CI
  only, never preview env per D-44/R14), `BETTER_AUTH_SECRET`
  (≥32 chars, non-placeholder), `CRON_SECRET`, `RESEND_API_KEY`,
  `RESEND_WEBHOOK_SECRET`, `TURNSTILE_SECRET_KEY`,
  `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (public site key, E26),
  `POSTHOG_API_KEY`, `POSTHOG_HOST` (optional; default
  `https://us.i.posthog.com`, PostHog US cloud per R12), `SENTRY_DSN`,
  `MODERATOR_DATABASE_URL` (production only), `EMAIL_HMAC_KEY`
  (≥32 chars, non-placeholder, server-only; keys plan 12's `email_log`
  HMAC, S25), `FOUNDER_ALERT_EMAIL` (recipient of plan 10 reveal alerts,
  R11 — config, not a secret), `FEED_ORDER_SECRET`
  (≥32 chars, non-placeholder, server-only; keys plan 06's salted
  feed-order HMAC, P6), `MAIL_TRANSPORT` (optional, not a secret; plan 03's
  mailer factory selects the fake mailer iff `MAIL_TRANSPORT=fake` —
  preview/dev env per plan 16's matrix — and throws at init only when
  fake is selected together with a production `RESEND_API_KEY` present
  (03's landed rule; production-mode previews without the key select fake
  cleanly); unset in production where plan 12's Resend mailer is
  selected), `NEXT_PUBLIC_ENABLE_SIM` (optional public flag; `"1"` selects
  the labelled demo/sim on the demo host project only, plan 14a/D-43 —
  never set in production or preview app env). The reveal-audit HMAC key is **not** an env var: it is the
  founder-inserted `restricted.reveal_hmac_key` row (plan 02b, D-08/R11).
  **All names are forward-declared here from
  day one (E13): no later plan edits `src/lib/env.ts` or `.env.example`** —
  the deleted exceptions (plan 10 moderator URL, plan 12 webhook secret)
  are gone.
- `test:db` harness (studio pattern only, E28): `scripts/run-db-tests.ts`
  boots one ephemeral cluster (`initdb` discovered via `pg_config --bindir`,
  never a hardcoded path, on a random port), creates the `app_runtime`
  LOGIN role, applies migrate + `drizzle-custom/`, then runs vitest
  integration as `app_runtime`; cluster torn down. Vitest configures
  discovery only — no vitest global-setup cluster.
- Playwright: `playwright.config.ts` reads `PLAYWRIGHT_BASE_URL`
  (default `http://127.0.0.1:3100`), `webServer` runs
  `npm run dev -- --port 3100` against that URL with env passed through
  (`DATABASE_URL` from the CI step's harness cluster); `e2e/smoke.spec.ts`
  asserts the home page responds 200. Discovery covers `e2e/14a/**`,
  `e2e/14b/**`, `e2e/15-gates/**` and `e2e/17-redteam/**` (E27) plus each
  other plan's `e2e/<plan>/` specs in its own §Owns (e.g. `e2e/03-auth/`).

Scripts pre-created in `package.json` (later plans create the files they name,
never edit `package.json`): `db:generate`, `db:migrate`, `db:reset`,
`test:db`, `check:migrations`, `e2e`, `check:redteam`
(`check:redteam` runs `scripts/run-redteam.sh`, plan 17's file — it boots
this plan's harness cluster once and runs `tests/redteam/**` plus the
`e2e/17-redteam/**` specs; the suite and its CI wiring are plan 17's
alone, D-49).

## Steps

1. Add deps, **all pinned here so no later plan edits `package.json` (E8)**:
   `drizzle-orm`, `postgres`, `server-only`, `zod`, `better-auth`, `resend`,
   `posthog-node`, `@sentry/nextjs`; dev: `drizzle-kit`, `@playwright/test`,
   `tsx`, `fake-indexeddb`. Copy pinned versions from
   `~/projects/studio-stack/app/package.json` where they exist (`resend`,
   `posthog-node`, `@sentry/nextjs`, `tsx`, `fake-indexeddb` likewise pinned,
   never fetched unpinned via `npx`). Do not add the Neon HTTP driver (D-28).
   Turnstile verification needs no SDK — plan 03 uses plain `fetch` (E8).
   **Passkey verification lives here, before the schema freeze (E10):**
   verify whether the pinned `better-auth` bundle (`^1.7.12` from studio)
   exports a passkey plugin; if it does not, upgrade the pin here to the
   version that ships one and record the exact version in `package.json`.
   If no released version ships a passkey plugin, stop and record a
   "passkey deferred to post-launch ADR" decision in `00-decisions.md`
   before 02a starts — never let plan 03 discover it in wave 2. Any passkey
   credential table the shipped plugin requires is listed for plan 02a.
2. Write `drizzle.config.ts` from studio's (schema `./src/db/schema/index.ts`,
   out `./drizzle`, migration URL fallback chain, `strict:true`).
3. Write `src/db/client.ts` + `src/lib/env.ts` per above; keep
   `cacheComponents` untouched in `next.config.ts` (not owned here;
   `headers()` entries — including `Referrer-Policy: no-referrer` for
   `/sign-in/continue` — are plan 14b's headers-only edit, S36).
4. Copy and adapt `test-db.sh` (cluster lifecycle, `app_runtime` creation,
   JSON output mode), `run-db-tests.ts` (the one cluster booter, E28),
   `apply-custom-sql.ts` (idempotent, name order, runs after generated
   migrations), `check-migrations.ts` (exactly one baseline + drift check)
   from studio-stack; replace `bun`/`Bun` invocations with `tsx`/`node`
   equivalents from step 1 and verify each runs. Replace any hardcoded
   `/usr/bin/initdb` with `pg_config --bindir` discovery (E28).
5. `vitest.integration.config.ts`: node environment, includes
   `src/**/*.integration.test.ts` **and** `tests/**/*.integration.test.ts`
   (E28 — plan 17's `tests/redteam/` suites must be discoverable by
   `test:db`); no global setup (the cluster booter is `run-db-tests.ts`).
   Own `tests/harness.integration.test.ts` as the permanent discovery proof
   for the `tests/**` arm.
6. CI workflow (`.github/workflows/check.yml`): apt step first
   (`apt-get update && apt-get install -y postgresql` — provides `initdb` /
   `pg_config` on the runner, E28), then `npm ci`, typecheck, lint,
   `check:tokens`, unit tests, `check:migrations`, `test:db`. `check:redteam`
   is **not** in this workflow (D-49: plan 17 adds it by its one authorised
   edit; the script exists from this plan).
7. `.env.example` with every variable name from §Exposes, fake placeholder
   values only.
8. `playwright.config.ts` + `e2e/smoke.spec.ts` per §Exposes (E27); verify
   `npx playwright test --list` discovers the smoke spec.

## Test plan

- Unit: env schema rejects short/placeholder `BETTER_AUTH_SECRET` and
  short/placeholder `FEED_ORDER_SECRET`, accepts
  the full valid set including the forward-declared
  `MODERATOR_DATABASE_URL`, `RESEND_WEBHOOK_SECRET`,
  `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and optional `MAIL_TRANSPORT`; pool options object asserts
  `prepare:false`, `max:4`. (`truncateToMinute` unit tests belong to plan
  02a, which owns `src/lib/time.ts`.)
- Integration (local Postgres): harness boots a cluster via
  `pg_config --bindir` discovery, `app_runtime` can connect via
  `DATABASE_URL`, owner via `DATABASE_MIGRATION_URL`, a trivial `select 1`
  round-trips, teardown leaves no process. Placeholders
  `src/db/smoke.integration.test.ts` (plan 02a replaces it) and
  `tests/harness.integration.test.ts` (permanent `tests/**` discovery
  proof, E28) both run under `test:db`.
- CI: workflow run green on a branch containing only this plan, apt step
  included; `npx playwright test --list` discovers `e2e/smoke.spec.ts`.

## Acceptance criteria

- `npm run test:db` green twice consecutively (no leaked clusters/ports).
- `npm run check` still green; `check:migrations` runs (fails soft until plan
  02a lands the baseline, then must pass — record which state you leave).
- Passkey verification outcome recorded: pinned `better-auth` version in
  `package.json` ships the plugin (and 02a's table list names its credential
  table), or the deferral ADR is recorded in `00-decisions.md` (E10).
- No secret values anywhere in the diff; `.env.example` placeholders only.

## Out of scope

Schema (02a/02b), auth tables, any `src/app` change, Vercel project settings
(16), the red-team suite and its CI wiring (17, D-49).
