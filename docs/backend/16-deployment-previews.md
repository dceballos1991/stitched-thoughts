# 16 — Deployment: Vercel + Neon branches per preview, atomic promotion

Outcome: every PR deploys a preview on its own empty Neon branch holding
**runtime credentials only**, production migrates first then promotes
behind a health gate, and rollback pre-launch is promote-previous **plus**
DB reset — with preview lifecycle, PITR-restore replay, credential
rotation, and legal-request runbooks written here and drilled via 17.

Decisions: D-27, D-28, D-40 (schedule consumed), D-44, D-45 (health source).
Rulings: R4 (no OG route/cache config to deploy), R12 (region/subprocessor/
log-retention defaults recorded below), R14 (previews never hold the owner
credential). Runs in parallel with 14a/14b (E12 — no build dependency on
14; the Playwright smoke subset consumes 14b's suite by URL at promotion
time only).

## Depends on

09 (cron schedule table), 13 (`/api/health`), 01 (env names), 02b
(migrate-on-preview commands incl. custom SQL; 02a alone is not enough),
03 (fake mailer for previews via `MAIL_TRANSPORT=fake`, 01-declared env;
03's factory selects the fake iff `MAIL_TRANSPORT==="fake"` and throws
only if a production `RESEND_API_KEY` is also present — previews carry
none, so production-mode preview builds select fake cleanly, R14).

## Owns (exact paths)

- `vercel.json` (created here: cron schedules from 09 + function config; no
  other plan edits this file)
- `.github/workflows/deploy-preview.yml`, `.github/workflows/promote.yml`
  (or Vercel Git integration config if the founder connects it — scripts below
  are the portable path; pick one and state it)
- `scripts/neon-branch-create.sh`, `scripts/neon-branch-delete.sh`,
  `scripts/preview-migrate.sh`, `scripts/assert-no-prod-rows.ts`,
  `scripts/seed-fixtures.ts`, `scripts/restore-drill.ts`,
  `scripts/weekly-branch-sweep.sh`
- `docs/DEPLOY.md` (runbooks: preview lifecycle, migrate-then-promote,
  rollback-with-reset, PITR restore + deletion replay algorithm,
  credential rotation, legal requests, subprocessor/region/log-retention
  settings log)

Founder-owned (README steps, never scripted with assumed secrets): Neon/Vercel
account linking, env vars per environment, branch protection. Scripts read
tokens from env only.

## Consumes / exposes

Consumes: 09 schedules (`0 0` stats, `5 0` seed, `20 0` rank, `30 0`
cleanup-auth, weekly prune/idle); 13 health shape; 02b migrate commands
(owner URL in **CI only**, then custom SQL); 03 fake mailer via
`MAIL_TRANSPORT=fake` (01-declared; 03 factory rule above).

Exposes/process:

- PR open → create Neon branch from schema-only template branch (empty:
  migrations applied, zero user rows — founder creates template once per
  D-27 regeneration) → CI job runs `preview-migrate.sh` with
  `DATABASE_MIGRATION_URL` from **GitHub CI secrets scoped to the branch
  job, never the Vercel preview runtime env** (R14/S3) → `assert-no-prod-rows`
  must pass (zero rows in `writer_profiles`/`restricted.*`/auth tables) →
  `scripts/seed-fixtures.ts` inserts deterministic `fixture-*` writers/
  threads via the owner URL in CI only (E43; hard-refuses when the target
  host is the production branch) → Vercel preview deploy carrying runtime
  env only (below). PR-controlled code can read its own runtime env and
  finds no owner credential, no moderator credential, no production mail
  key.
- PR close → delete branch; weekly sweep deletes branches without open PR
  older than 7 days (script + GitHub schedule; dry-run flag default on)
  **except** branches labelled `restore-drill`, which carry a 48-hour TTL
  from creation (S15 — a drill branch is sweep-exempt from the 7-day rule
  and deleted by TTL, never silently collected mid-drill).
- Production (E34, migrate-then-promote — the old deploy-then-migrate
  order and its broken rollback are deleted): merge to `main` → CI builds
  the deployment → **owner migrate prod as a precondition step**
  (`db:migrate` + custom SQL; on the first production migrate the founder
  inserts the `restricted.reveal_hmac_key` row, 02b/D-08 — a DB row, never
  an env var) → Vercel promotes the already-built
  deployment atomically → `/api/health` gate **after** promotion (db up,
  last job ok within 36 h) → announce. Honest window: between migrate and
  promote, previous code runs on the new schema; pre-launch every schema
  change is a baseline regeneration-and-reset (D-27), so the window is a
  planned reset, not a migration on live data. Rollback pre-launch =
  promote previous deployment **plus** DB reset to the previous baseline
  (prod data loss accepted/documented until go-live); promoting previous
  code alone against a reset schema is never sufficient.
- PITR restore drill (runbook + `scripts/restore-drill.ts`, S15/E43/R7):
  export tombstoned writer ids from prod `writer_profiles
  status='deleted'` **before** the restore window (deleted link rows are
  gone by definition — the derivable source is the tombstone row, E43;
  replay below mirrors the `tombstone_self()` definer's effects, 02b/R7);
  export file holds writer ids + skeleton `created_at` only (no emails),
  encrypted (age with the founder key), deleted after the drill verifies.
  Restore to a **new** branch labelled `restore-drill` (48 h TTL, owner
  access only, **no `app_runtime` credential issued for it**). Replay
  algorithm, in order, per tombstoned writer: **(0) invalidate every
  session in the restored DB** (delete `session` + `verification` rows —
  restored sessions must never resurrect accounts) → delete `account`,
  passkey credentials; scrub `user.email` to
  `deleted-<sanitisedUserId>@deleted.invalid` (02a/05 exact format); delete `author_links`; flip the
  writer's stitches `signature='anonymous'`, `display_pen_name` and
  `hand_mark_id` NULL, null every pin to their marks and null/erase mark
  `strokes`; delete `daily_spool`, notifications (recipient = writer),
  invites on both sides, keeps/follows/blocks/reads by the writer;
  recount `threads.keep_count` from surviving keeps; set
  `reports.reporter_id` NULL (rows kept); tombstone the profile with
  every personal column nulled (`timezone`, `read_languages`,
  `last_signature`, `current_hand_mark_id`, pen-name fields per 05/R7);
  recreate `email_suppressions` entries for the scrubbed emails (02a table, 12 webhook path) →
  `restore-drill.ts` asserts each table → only then may the branch be
  promoted or opened to traffic. Local-Postgres preflight runs in CI;
  one drill against a **real Neon PITR restore** runs once pre-launch in
  plan 17's window and is recorded in 17's report (S15).
- Credential rotation runbook (`docs/DEPLOY.md`, S11): revoke in the
  provider → update Vercel production env (and CI secret where named) →
  redeploy/promote → verify `/api/health`. Covers
  `MODERATOR_DATABASE_URL` (rotate on any app-env disclosure; production
  runtime env only, never preview/demo), `DATABASE_MIGRATION_URL`,
  `BETTER_AUTH_SECRET`, `restricted.reveal_hmac_key` row (02b/D-08 — DB
  row rotation by the founder, never an env var), `CRON_SECRET`,
  `RESEND_API_KEY`, Turnstile/PostHog/Sentry keys.
- Legal-request runbook (`docs/DEPLOY.md`, S30): intake at the founder
  address; **a preservation hold overrides self-deletion** — writers with
  `legal_hold_at` set (02b column; 05's `deleteAccount` aborts when set)
  are excluded from deletion and from PITR replay until released
  (05/16 checklist step, counsel-owned); challenge overbroad demands with
  counsel; notify
  the writer unless legally barred; producible set is what prod holds
  (`user` emails, owner-reachable links via `restricted.*`, no IPs beyond
  short-lived platform logs). Retention table lives here: rate windows
  48 h, `email_log` 30 days, `job_runs` 90 days (09 cleanup handoffs);
  `audit_log` and report-reporter periods are counsel-set founder values
  recorded in this table before launch (09 enforces once set).

Env matrix (names only — R14/S3, distinct secret values per environment
is a README founder step, handoff):

- **Production:** `DATABASE_URL`, `DATABASE_MIGRATION_URL` (CI migrate job
  only, not app runtime), `BETTER_AUTH_SECRET`, `CRON_SECRET`,
  `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `TURNSTILE_SECRET_KEY`,
  `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `POSTHOG_API_KEY`, `POSTHOG_HOST`,
  `SENTRY_DSN`, `MODERATOR_DATABASE_URL`, `FOUNDER_ALERT_EMAIL` (reveal
  alerts, R11). The reveal audit HMAC key is **not** an env var in any
  environment (01 env schema, 02b/D-08): the founder inserts the
  `restricted.reveal_hmac_key` row on production after the first migrate.
- **Preview:** branch `DATABASE_URL` (`app_runtime` only), distinct
  preview `BETTER_AUTH_SECRET` + `CRON_SECRET`, `TURNSTILE_SECRET_KEY` +
  site key, preview-scoped `POSTHOG_API_KEY`, `SENTRY_DSN` tagged
  preview, `MAIL_TRANSPORT=fake` (01-declared optional env; selects 03's
  fake mailer — production `RESEND_API_KEY` never present, test-mode key
  only if the founder opts in, recorded in `docs/DEPLOY.md`). Preview branches
  carry **no** `restricted.reveal_hmac_key` row, so `moderator_reveal` is
  unavailable there by construction (exercised in 17's harness instead).
  **Never:** `DATABASE_MIGRATION_URL`, `MODERATOR_DATABASE_URL` at runtime.
- **Development/demo:** local `DATABASE_URL`, fake mailer,
  `NEXT_PUBLIC_ENABLE_SIM=1` on the demo host project only (never in
  prod/preview, D-43).

Founder settings recorded in `docs/DEPLOY.md` (R12/S31; README steps are
the handoff): Neon region **aws-us-east-1** (matches Vercel iad1),
PostHog **US cloud** (`POSTHOG_HOST=https://us.i.posthog.com` default,
01/13), Cloudflare Turnstile listed as a subprocessor, Neon and
Vercel log retention set to the minimum available at the account tier
(chosen days + date recorded in the settings log; search-URL history and
platform-log retention disclosure itself is 10's privacy-copy handoff).

## Steps

1. Create `vercel.json` from 09's table (no OG/share cache entries — R4);
   validate with `vercel build` locally if available.
2. Branch scripts (create/delete/migrate/assert/seed-fixtures) against a
   throwaway Neon branch you create and delete; `seed-fixtures.ts`
   production-refusal unit test; sweep script dry-run incl. `restore-drill`
   label exemption.
3. GitHub workflows: preview lifecycle with CI-only migrate step and
   runtime-only Vercel env (audit step below), migrate-then-promote
   production workflow with post-promotion health gate, orphan TTL docs.
4. `docs/DEPLOY.md`: preview lifecycle, migrate-then-promote checklist,
   rollback-with-reset, PITR replay algorithm (step zero = sessions
   invalidated; tombstone-derived export, encrypted, deleted after drill;
   traffic gate sentence verbatim), credential rotation, legal requests +
   retention table, subprocessor/region/log-retention settings log (R12).
5. `restore-drill.ts`: per-table assertions mirroring the replay list
   (no prod writes; local preflight in CI, real Neon PITR run in 17).

## Test plan

- Script tests: `assert-no-prod-rows` against local Postgres seeded with a
  fake prod row → exits non-zero; empty → zero. `seed-fixtures.ts`
  refuses the production host (unit). Sweep dry-run lists only stale
  branches and excludes `restore-drill`-labelled branches (mock `neon`
  CLI on PATH). Workflow env audit: CI greps `deploy-preview.yml` runtime
  env block — any `DATABASE_MIGRATION_URL`/`MODERATOR_DATABASE_URL`/
  production `RESEND_API_KEY` name there fails the build (R14).
- Integration: one real preview cycle on a throwaway PR branch (create →
  CI migrate → assert → seed fixtures → smoke fetch `/api/health` →
  delete) — founder account required; if unavailable, mark acceptance
  partial with exact manual steps left. One real Neon PITR restore drill
  pre-launch in 17's window (recorded in 17's report; local snapshot
  preflight alone never counts as the drill, S15).
- Playwright: preview smoke subset is 14b's suite run against the
  preview URL (`PLAYWRIGHT_BASE_URL` env, 01 config handoff; document
  command in `docs/DEPLOY.md`).

## Acceptance criteria

- Preview cycle demonstrated or explicitly blocked on founder accounts with
  steps enumerated; env-audit green (no owner/moderator/prod-mail name in
  any preview runtime env); `vercel.json` schedules match 09's table
  byte-for-byte (diff in report); no script contains a secret value or
  assumes a token name beyond this plan's env list.
- `docs/DEPLOY.md` contains all five runbooks above; `restore-drill.ts`
  local preflight green and the real-Neon drill scheduled into 17's
  report (not silently passed).

## Out of scope

App code, cron handlers (09), Neon account provisioning (founder), custom
domains/DNS (founder, README), OG-image serving/cache config (deferred
post-launch, R4), post-launch migration policy (D-27 ends at go-live).
