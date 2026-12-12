# Deployment runbook (plan 16)

Everything here runs from GitHub Actions plus the Vercel CLI. This
plan chose the portable GitHub-workflows path over Vercel Git
integration: workflows own the Neon branch lifecycle, production
env lives in the Vercel project (founder-managed), and preview
runtime env is injected by CI because the branch database URL is
dynamic per pull request. No script or workflow in this repo holds
a secret value; every credential arrives by environment variable
name (see the inventory below). Account creation, token creation,
and every value entry are founder steps (docs/backend/README.md);
workers never perform them.

Decisions this implements: D-27 (one baseline migration), D-28
(pooled runtime URL, direct owner URL for migrations), D-40/D-44
(cron schedule, schema-only previews, atomic promotion), D-45
(`/api/health` gate source), R4 (no OG route or cache config to
deploy), R12 (region/subprocessor/log-retention defaults), R14
(previews never hold the owner or moderator credential).

## Founder prerequisites (one time, accounts only)

1. Neon project in `aws-us-east-1` with PITR enabled (30-day
   window) and log retention at the minimum the tier allows.
   Record the choices in the settings log at the end of this file.
2. Schema template branch: create an empty branch, run
   `npm run db:migrate` against its owner URL, confirm
   `scripts/assert-no-prod-rows.ts` passes, and ensure the
   `app_runtime` LOGIN role exists on it with a generated password
   (the migration creates the NOLOGIN shell; login creation is the
   README founder step). Store the template branch id as the
   `NEON_TEMPLATE_BRANCH_ID` CI secret. Recreate the template
   branch at every baseline regeneration (D-27) and update the
   secret; previews clone it, so a stale template previews stale
   schema. Production branch id likewise goes to
   `NEON_PRODUCTION_BRANCH_ID` (the sweep and delete scripts
   refuse it).
3. Vercel project linked (`iad1` functions), with project id and
   org id stored as CI secrets. Production env vars set in the
   Vercel dashboard per the matrix below, secrets distinct per
   environment. Cron schedules in `vercel.json` run on production
   deployments only; confirm the plan tier allows several cron
   runs per day before relying on the nightly stagger (upgrade
   to Pro per README founder step 3).
4. Resend sending domain verified (SPF/DKIM/DMARC), webhook
   pointing at `/api/webhooks/resend`. Turnstile site allowlists
   production and preview hosts. PostHog US-cloud project with
   cookieless/autocapture-off settings (plan 13 assumes them).
5. First production migrate only: after `db:migrate` succeeds,
   insert the `restricted.reveal_hmac_key` row (id 1, generated
   key bytes) by founder SQL. It is a database row, never an env
   var, and it must never appear in preview or template branches.

## CI secret and variable inventory (names only)

GitHub secrets (values live in the repo secret store and in
`~/.config/remote-secrets/env`, never in git): `NEON_API_TOKEN`,
`NEON_PROJECT_ID`, `NEON_TEMPLATE_BRANCH_ID`,
`NEON_PRODUCTION_BRANCH_ID`, `VERCEL_TOKEN`, `VERCEL_ORG_ID`,
`VERCEL_PROJECT_ID`, `PROD_DATABASE_MIGRATION_URL`,
`PROD_CRON_SECRET`, `PREVIEW_BETTER_AUTH_SECRET`,
`PREVIEW_CRON_SECRET`, `PREVIEW_EMAIL_HMAC_KEY`,
`PREVIEW_FEED_ORDER_SECRET`, `PREVIEW_TURNSTILE_SECRET_KEY`,
`PREVIEW_POSTHOG_API_KEY`, `PREVIEW_SENTRY_DSN`.

GitHub repo variables (non-secret config): `PRODUCTION_URL`,
`NEON_OWNER_ROLE_NAME` (default `neondb_owner`),
`NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `SWEEP_APPLY` (unset or empty
means the weekly sweep only prints its plan; set to `1` to let it
delete after reviewing dry-run logs).

Scripts read tokens from env only: `NEON_API_TOKEN`,
`NEON_PROJECT_ID`, `NEON_TEMPLATE_BRANCH_ID`,
`NEON_PRODUCTION_BRANCH_ID`. `NEON_API_BASE` overrides the Neon
API base URL (used by tests against a stub; leave unset in CI).

## Environment matrix (names only, R14/S3)

Distinct secret values per environment is a founder step. The
reveal audit HMAC key is not an env var in any environment.

Production (Vercel dashboard env; owner URL in CI only):

- `DATABASE_URL`, `BETTER_AUTH_SECRET`, `CRON_SECRET`,
  `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`,
  `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`,
  `POSTHOG_API_KEY`, `POSTHOG_HOST`, `SENTRY_DSN`,
  `MODERATOR_DATABASE_URL`, `FOUNDER_ALERT_EMAIL`, plus the
  plan-01 server keys `EMAIL_HMAC_KEY` and `FEED_ORDER_SECRET`.
- `DATABASE_MIGRATION_URL` exists only as the CI secret
  `PROD_DATABASE_MIGRATION_URL` for the promote workflow migrate
  step; it is not app runtime env.
- `MAIL_TRANSPORT` unset (Resend mailer, plan 12).
  `NEXT_PUBLIC_ENABLE_SIM` never set here.
- AI moderation (plan 20): `MODERATION_MODEL_T1`, `MODERATION_MODEL_T2`,
  `MODERATION_MODE` (set `observe` at first deploy), and
  `MODERATION_MONTHLY_BUDGET_USD`, plus whichever provider keys the
  configured model ids need — `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
  `DEEPINFRA_API_KEY`, `GROQ_API_KEY`, `MISTRAL_API_KEY`, `META_API_KEY`
  (names only here; values are founder-entered, production only).
  Unset `MODERATION_MODEL_T1` means moderation is off and is the safe
  first deploy. `OPENROUTER_API_KEY` is never production env: it exists
  for founder-run evals only (plan 20 founder steps below).

Preview (injected by `deploy-preview.yml` from CI secrets; the
workflow audits this block on every run):

- Branch `DATABASE_URL` (`app_runtime` role only), distinct
  preview `BETTER_AUTH_SECRET` and `CRON_SECRET`, preview
  `EMAIL_HMAC_KEY` and `FEED_ORDER_SECRET`,
  `TURNSTILE_SECRET_KEY` + site key, preview-scoped
  `POSTHOG_API_KEY`, `SENTRY_DSN` tagged preview,
  `MAIL_TRANSPORT=fake` (plan 03 fake mailer; no production
  `RESEND_API_KEY` is present, and a test-mode Resend key is
  founder opt-in only).
- Never: `DATABASE_MIGRATION_URL`, `MODERATOR_DATABASE_URL`.
- Never: any `MODERATION_MODEL_*` id or AI provider API key (plan 20,
  R14 pattern). Preview publishes run with moderation off and tier-2
  drains nothing; no provider key value exists in preview env.
- Preview branches carry no `restricted.reveal_hmac_key` row, so
  `moderator_reveal` is unavailable there by construction.

Development/demo: local `DATABASE_URL`, fake mailer, and
`NEXT_PUBLIC_ENABLE_SIM=1` on the demo host project only (never
in production or preview, D-43).

## Preview lifecycle

Branch names carry the lifecycle label (Neon branches have no
label field): `preview-pr-<number>` per pull request,
`restore-drill-*` for PITR drills. The delete and sweep scripts
refuse protected names (`schema-template`, `main`, `production`,
`prod`) and the configured template/production branch ids.

1. PR opened/synchronized/reopened (same-repo branches only;
   fork PRs get no preview because PR-controlled code must never
   reach the Neon token or a branch owner URL):
   `scripts/neon-branch-create.sh` creates the branch from the
   template (or reuses it on synchronize), `scripts/preview-migrate.sh`
   applies the baseline plus custom SQL with the CI-only owner
   URL, `scripts/assert-no-prod-rows.ts` must pass on a fresh
   branch (zero rows in `writer_profiles`, restricted link/audit
   tables, and auth tables), and `scripts/seed-fixtures.ts`
   inserts deterministic `fixture-*` writers/threads through the
   owner URL in CI only. Fixture accounts are content only (no
   account/session rows; nobody can sign in as them). Re-runs are
   idempotent: migrate is a no-op and assert/seed run only when
   the branch was just created.
2. The deploy step builds and deploys with the runtime env block
   above, then smoke-checks `/api/health`. The preview URL lands
   in the job summary. PR-controlled code can read its own
   runtime env and finds no owner credential, no moderator
   credential, and no production mail key.
3. PR closed: `scripts/neon-branch-delete.sh` deletes the branch
   (idempotent; an already-deleted branch exits 0).
4. Weekly sweep (Mondays 03:17 UTC, default branch workflow):
   `scripts/weekly-branch-sweep.sh` prints its plan in dry-run
   until the founder sets repo variable `SWEEP_APPLY=1`. It
   deletes branches without an open PR older than 7 days, except
   template/production branches always, and except
   `restore-drill-*` branches, which carry a 48-hour TTL from
   creation and are deleted by TTL after it expires, never
   silently collected mid-drill.

Preview smoke with Playwright (plan 14b suite by URL):

```
PLAYWRIGHT_BASE_URL=<preview-url> npx playwright test e2e/smoke.spec.ts
```

Run the broader 14b suite the same way against the preview URL
at promotion time; `PLAYWRIGHT_BASE_URL` is the plan-01 config
seam (setting it also disables the local dev-server spawn).

## Production: migrate, then promote

Merge to `main` triggers `promote.yml` in this order:

1. Build the production deployment (`vercel build --prod` with
   production env pulled from the Vercel project).
2. Migrate production as a precondition step (`db:migrate` plus
   custom SQL, owner URL from the CI secret only). On the first
   production migrate the founder inserts the
   `restricted.reveal_hmac_key` row (prerequisite 5 above).
3. Promote the already-built deployment atomically
   (`vercel deploy --prebuilt --prod`).
4. Health gate after promotion: `/api/health` must answer
   `{ok: true, db: true}` (retried for about 5 minutes), and the
   detail shape (`?detail=jobs` with the cron bearer) must show
   each recorded job's last ok within 36 hours. While no job has
   ever run (first deploy) the detail check warns instead of
   failing; a down database always fails. A red gate after
   promotion means roll back (next section), not re-promote.
5. Announce: confirm the homepage and `/api/health` by hand and
   note the deployment URL in the release log.

Honest window: between migrate and promote, the previous code
runs on the new schema. Pre-launch every schema change is a
baseline regeneration-and-reset (D-27), so the window is a
planned reset, not a migration on live data. Do not widen the
window by hand-editing the order.

## Rollback with reset (pre-launch)

Promoting previous code alone against a reset schema is never
sufficient. Rollback is promote-previous **plus** DB reset:

1. Run `promote.yml` with action `rollback` and the previous
   deployment URL (full URL from the Vercel dashboard). This
   promotes that deployment and warns in the log; the health
   check after it passes against whatever schema is live.
2. Reset the database to the previous baseline: restore the
   production branch from the pre-promote point (Neon PITR or
   branch reset to the previous baseline snapshot), or wipe and
   re-migrate the previous baseline with `db:migrate`. Production
   data loss is accepted and documented until go-live; there are
   no downgrade scripts (D-27/D-44).
3. Confirm `/api/health` and the homepage, then re-run the
   promote workflow from `main` to return to the current
   baseline when ready (that re-migrates, so step 2 data loss
   repeats; do the reset once, deliberately).

## PITR restore and deletion replay

A point-in-time restore to before a writer deleted their account
resurrects that writer whole, links included. The drill rebuilds
the deletion on the restored branch before anything may serve
from it. Local preflight (below) never counts as the drill; one
drill against a real Neon PITR restore runs pre-launch in plan
17's window and is recorded in plan 17's report.

Export (production owner connection, founder machine):

1. Before choosing the restore window, export the tombstoned
   writer ids: deleted link rows are gone by definition, so the
   derivable source is the tombstone row itself.
   `npx tsx scripts/restore-drill.ts export <file>` writes writer
   ids plus skeleton `created_at` only (no emails; writers under
   a legal hold are excluded), mode 0600.
2. Encrypt before the file moves or rests anywhere:
   `age -r <founder-public-key> -o <file>.age <file>`. Delete the
   plaintext with `shred -u <file>` after the drill verifies.
   Never commit the file or its contents.

Restore: create a new Neon branch from the PITR point named
`restore-drill-<name>` (48-hour TTL from creation, owner access
only, no `app_runtime` credential issued for it). Decrypt the
export on the founder machine.

Replay (restored branch owner connection):

```
RESTORE_DRILL=1 RESTORE_TARGET_CONFIRM_HOST=<restored-host> \
EMAIL_HMAC_KEY=<from secret store, never committed> \
DATABASE_MIGRATION_URL=<restored-branch-owner-url> \
npx tsx scripts/restore-drill.ts replay <export-file>
EMAIL_HMAC_KEY=<same> DATABASE_MIGRATION_URL=<same> \
npx tsx scripts/restore-drill.ts assert <export-file>
```

Replay algorithm, in order, mirroring the `tombstone_self()`
definer's effects (02b/R7) plus plan 05's deletion transaction:

- (0) invalidate every session in the restored DB (delete
  `session` + `verification` rows — restored sessions must never
  resurrect accounts);
- per tombstoned writer: delete `account` and passkey
  credentials; scrub `user.email` to
  `deleted-<sanitisedUserId>@deleted.invalid` (02b exact format)
  and null `user.name`; delete `restricted.author_links` and
  `restricted.hand_links` (stitch ids are collected from the
  links first); flip the writer's stitches to
  `signature='anonymous'` with `display_pen_name` and
  `hand_mark_id` null; null every pin to the writer's marks and
  erase mark `strokes` (with `deleted_at` set); delete
  `daily_spool`, notifications where the writer is recipient,
  and null `actor_pen_name` where the writer was actor; delete
  invites on both sides; delete keeps, follows (both sides),
  thread blocks, and read markers by the writer; recount
  `threads.keep_count` from surviving keeps; set
  `reports.reporter_id` null (rows kept); tombstone the profile
  with every personal column nulled (`timezone`,
  `read_languages`, `last_signature`, `current_hand_mark_id`,
  terms/age fields, counters) keeping only `user_id`,
  `pen_name_skeleton`, and timestamps; recreate
  `email_suppressions` entries for the scrubbed emails (02a
  table, plan 12 webhook path; reason `bounce`, the closest
  value the 02a CHECK allows for a non-deliverable address).
- Writers with `legal_hold_at` set in the restored database are
  skipped and counted; they stay excluded until the hold is
  released (D-48). A writer in the export but absent from the
  restored database aborts the whole replay with a rollback.

`restore-drill.ts` asserts each table → only then may the branch
be promoted or opened to traffic. Assert covers: sessions and
verifications empty; per-writer account, passkey, author/hand
links, spool, notifications, invites, keeps, follows, blocks,
read markers gone; reporters nulled; mark pins nulled and strokes
erased; user emails scrubbed; profile tombstone shape; global
`keep_count` recount; recreations present in
`email_suppressions`. Stdout carries counts and check names
only, never ids or emails. Delete the branch at TTL end
(`scripts/neon-branch-delete.sh restore-drill-<name>`; the
weekly sweep also collects it after 48 hours).

Local preflight (no Neon account; plan 16 ran it against
throwaway local Postgres on port 54216, migrated fresh): seed a
pre-deletion footprint for a live writer (user, profile, hand
mark with pin, hand/author links, thread with named stitch,
session, verification, account, passkey, spool, notifications,
invite, keeps, follow, block, read marker, report), plus one
already-tombstoned writer and one legally held tombstone. Then:
export excludes the held tombstone; assert before replay fails;
replay (with `RESTORE_DRILL=1` and the confirm host set to the
local host) rebuilds the deletion; assert passes every table.
That preflight proves the tool, never the drill: only the real
Neon PITR run in plan 17's window counts as the drill (S15).

Close-out re-check (seo-c): before the restored branch is
promoted or opened to traffic, run the search/archive removal
re-check in "Search, archive and unfurler removal" below against
it. Rows the replayed deletions hid or anonymised must serve the
same fenced responses as production (noindex head, absent from
the sitemap, generic social card); a restored copy that
re-advertises a removed thread or writer blocks promotion until
the replay is fixed.

## Credential rotation

Same order for every credential: revoke or mint in the provider,
update every store that holds it (Vercel production env, CI
secret where the inventory above names one, secret store),
redeploy or promote, verify `/api/health`. Never rotate during
an incident without noting the old value is burned.

| Credential | Stores to update | Notes |
|---|---|---|
| `MODERATOR_DATABASE_URL` | Vercel production env only | Rotate on any app-env disclosure. Never in preview/demo (R14). |
| `DATABASE_MIGRATION_URL` (CI `PROD_DATABASE_MIGRATION_URL`) | CI secret | Owner credential; migrate/promote jobs only. |
| `DATABASE_URL` | Vercel production env; preview CI uses branch URLs | Pooling endpoint password rotation in Neon console. |
| `BETTER_AUTH_SECRET` | Vercel production env; preview CI secret | Rotation invalidates every session; expect re-sign-in. Distinct per environment. |
| `restricted.reveal_hmac_key` row | Database row only (founder SQL `UPDATE ... WHERE id = 1`) | Never an env var. Row rotation orphans prior `reveal_audit` HMAC pairs for verification; record the rotation date in the settings log. |
| `CRON_SECRET` | Vercel production env + CI `PROD_CRON_SECRET` | The health detail gate and cron routes share this bearer. |
| `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET` | Vercel production env | Webhook secret rotation must match the Resend dashboard webhook. |
| `EMAIL_HMAC_KEY`, `FEED_ORDER_SECRET` | Vercel production env (+ preview CI secrets) | Rotating `EMAIL_HMAC_KEY` orphans stored `email_log`/suppression HMACs; rotate only with a suppression re-derivation plan. |
| `TURNSTILE_SECRET_KEY`, `POSTHOG_API_KEY`, `SENTRY_DSN` | Dashboard env (+ preview CI secrets where named) | Preview values stay preview-scoped and distinct. |
| `NEON_API_TOKEN` | CI secret + secret store | Revoke in Neon console; branch scripts read env only. |
| `VERCEL_TOKEN` | CI secret | Revoke in Vercel account tokens. |
| AI provider API keys: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `DEEPINFRA_API_KEY`, `GROQ_API_KEY`, `MISTRAL_API_KEY`, `META_API_KEY` | Vercel production env only | Mint/revoke in each provider console. A configured model id whose key is missing resolves to unavailable, never a substitute model. Never preview/demo env (R14). `OPENROUTER_API_KEY` is eval-only: founder shell only, never any Vercel env. |

## Legal requests and retention

Intake: the founder address (`FOUNDER_ALERT_EMAIL` names the
config; the mailbox itself is founder-owned, never a shared
inbox credential in env). Counsel owns demand handling from
intake onward; this runbook is the operational half.

- A preservation/legal hold overrides self-deletion: a writer
  with `legal_hold_at` set cannot self-delete (plan 05 aborts,
  the `tombstone_self()` definer refuses), is excluded from
  export and PITR replay until released, and is excluded from
  retention purges that would destroy held material. Setting or
  releasing a hold is founder/counsel SQL on
  `writer_profiles.legal_hold_at` (minute-truncated), recorded
  with counsel; no app surface sets it in v1.
- Challenge overbroad demands with counsel before producing.
- Notify the writer unless legally barred from doing so.
- Producible set is what production holds: `user` emails,
  owner-reachable links via `restricted.*`, appeal/audit rows;
  there are no IPs beyond short-lived platform logs (Neon and
  Vercel retention below). Nothing else exists to hand over.
- Record each request, hold, production, and release through
  counsel's log; the app audit trail (`audit_log`) is never
  purged in v1.

Retention enforced by plan 09's cleanup jobs (production):

| Rows | Rule |
|---|---|
| `session` / `verification` | deleted once `expires_at` has passed |
| `email_log` | deleted when older than 30 days |
| `job_runs` | deleted when older than 90 days |
| `rate_limit_windows` | deleted once `expires_at` passes (window end + 48 h) |
| `reports` | `reporter_id` set NULL 90 days after a dismissed/actioned report; the row is kept; open reports untouched |
| `moderation_attempts` | deleted when older than 90 days; text is never stored, and a turned-away attempt carries no writer link |
| `moderation_verdicts` | kept while the stitch stands; purged with the stitch or when their writer deletes their account |
| `moderation_review_jobs` | deleted when older than 90 days after finishing; a live job for a standing stitch is kept |
| `moderation_text_cache` | hash-only entries with no text; stale prompt-version entries purged by cleanup |
| `moderation_review_texts` (second-read submissions) | deleted when older than 90 days; the only moderation rows that hold submitted words, moderator-only |
| rejected-at-write text | never stored server-side; the turned-away words stay on the writer's device |
| `hand_marks` versions | deleted when older than 30 days, not any writer's current mark, and pinned by no stitch |
| `notifications` | deleted when read more than 12 months ago; unread rows kept |
| `audit_log` | never purged in v1 |
| `email_suppressions` | never deleted (must outlive the 30-day `email_log` purge) |

The `audit_log` period and any report-row period beyond the
reporter unlink above are counsel-set founder values: record
the chosen values in the settings log before launch. Changing
them later is a code change in plan 09's cleanup job plus a
baseline note, not an env tweak.

## Search, archive and unfurler removal

Hiding a thread, its opening stitch, or an account (ban or
self-deletion) purges the app's own caches only. Search engines,
web archives, and link unfurlers hold their own copies, and a
hidden stitch's words can outlive the hide in a cached snippet
or social card. This section is the manual half of removal; the
app half (visibility-gated metadata, sitemap omission,
content-versioned social images) is seo-a/seo-b's.

Run this on: hide of an opening stitch, whole-thread hide,
writer ban, and account deletion. Record each step's date,
URL, service, and receipt in counsel's log (the same log as
legal requests above).

1. Verify the live URL is fenced. Fetch the thread or writer
   URL and confirm the initial HTML carries `noindex` (a hidden
   or missing thread/writer answers the generic not-found head,
   never stitch text or the pen name) and that the URL is absent
   from `/sitemap.xml`. Scripted form:
   `BASE_URL=https://www.stitchedthoughts.com REQUIRE_SEO_ROUTES=1 bash scripts/check-seo-privacy.sh`
   — it asserts the security/noindex headers, the robots and
   sitemap contents when present, and date-only sitemap
   timestamps. The hide itself is a steward action in the app;
   the script never mutates anything.
2. Search engines: submit a URL removal for the exact
   `/t/<id>` or `/w/<penName>` URL in Google Search Console
   (removals + cached-page refresh) and Bing Webmaster Tools
   (URL removal). The pre-launch production host is the www
   apex; preview hosts are noindexed and need no removal.
3. Archives: file an exclusion request with archive.org for
   the URL (and the host pattern if Console shows captures).
   Existing snapshots are not deleted by robots.txt — the
   exclusion request is the mechanism; keep the receipt.
4. Unfurlers: rescrape through the Facebook and X/Twitter
   debug tools and request a Slack unfurl refresh. Social
   images are content-versioned by URL, so a hide yields a new
   image URL; confirm the rescrape shows the generic card, not
   the thread's words. Other unfurlers cache for days — note
   their TTLs honestly in the run log rather than claiming the
   copy is gone everywhere at once.
5. `unavailable_after` is reserved for permanent legal
   takedown of a whole thread, dated, on counsel's instruction
   only. Never use it for ordinary reversible hides (stewards
   can unhide; an expiry date cannot be un-expired).

Simulator and preview hosts serve X-Robots-Tag noindex
sitewide and an empty sitemap, so nothing there needs removal
— but never submit their URLs to Search Console; indexing
only ever happens on the production host in http mode.

## Cron schedule (vercel.json, UTC)

Created from plan 09's table verbatim (job name = route segment
= `job_runs.job` = health-detail key). Order within the day:
stats at midnight first, then seed, rank, cleanup-auth; the two
weekly jobs Monday. No OG/share cache entries exist (R4).

| Job | Route | Cron |
|---|---|---|
| stats | `/api/cron/stats` | `0 0 * * *` |
| seed | `/api/cron/seed` | `5 0 * * *` |
| rank | `/api/cron/rank` | `20 0 * * *` |
| cleanup-auth | `/api/cron/cleanup-auth` | `30 0 * * *` |
| prune | `/api/cron/prune` | `40 0 * * 1` |
| idle-expiry | `/api/cron/idle-expiry` | `50 0 * * 1` |
| ai-review | `/api/cron/ai-review` | `10 1 * * *` daily backstop on Hobby (the `after()` kick does the real-time work); switch to `* * * * *` after the Vercel Pro upgrade (plan 20 WP-D, M13.4) |

Routes are GET-only with a header Bearer `CRON_SECRET` (query
secrets are rejected). A lock loser returns `{skipped: true}`.
Vercel cron-only-fires-on-production applies: previews never run
these schedules.

## Subprocessor, region, and log-retention settings log

Founder fills the last column at account setup (R12/S31; the
README founder steps are the handoff). Search-URL history and
platform-log retention disclosure in privacy copy is plan 10's.

| Setting | Required value | Founder records (chosen value + date) |
|---|---|---|
| Neon project region | `aws-us-east-1` (matches Vercel `iad1`) | |
| Neon PITR window | 30 days (D-47 disclosure basis) | |
| Neon log retention | minimum the tier allows | ___ days, set ___ |
| Vercel function region | `iad1` (also in `vercel.json`) | |
| Vercel log retention | minimum the plan allows | ___ days, set ___ |
| PostHog cloud | US (`POSTHOG_HOST=https://us.i.posthog.com`) | |
| Cloudflare Turnstile | subprocessor (listed in privacy copy) | |
| Reveal HMAC key rotation dates | n/a (record each rotation, see above) | |
| AI moderation vendors + zero-retention terms | one row per configured `MODERATION_MODEL_T1`/`T2` vendor, requested before enforce (M9/M11/M14) | vendor: ___ terms: ___ requested ___ granted ___ |
| Configured moderation models | registry ids in production env only | T1: ___ T2: ___ set ___ |
| Eval gate record (enforce prerequisite) | green on the test split for the configured ids, prompt version recorded (M8/M12) | date: ___ prompt version: ___ models: ___ result: ___ |
| Moderation mode flips | `observe` until the gate record above is green; `enforce` only on that record | observe set ___ enforce set ___ |
| Provider console spend limits | monthly limit set per provider as the backstop behind the budget alarm | vendor: ___ limit: ___ set ___ |

Subprocessors to list in privacy copy: Neon (`aws-us-east-1`),
Vercel (`iad1`), Resend, PostHog (US cloud), Sentry, Cloudflare
Turnstile — plus, whenever a moderation model is configured, the
vendor(s) behind the configured model ids, derived from the registry
ids (never a hard-coded vendor name, M14; excluded vendors per M15
never appear).

## AI moderation founder steps (plan 20, PENDING-FOUNDER)

Written by WP-F; the founder executes every step. No worker performs
account, key, retention, or mode work. Until step 5 records a green
gate, production runs `MODERATION_MODE=observe` (verdicts recorded as
suggestions; low-effort rejects publish and AI hides do not take
effect, but suspected legal-floor content still quarantines in both
modes, F-6) or moderation off (unset `MODERATION_MODEL_T1`, the safe
first deploy — T1 unset turns every AI path off, F-7).

1. Provider keys. Create the API key(s) the configured models need in
   each provider console and set them in production env only
   (`vercel env add <KEY>` per key name in the env matrix above).
   Never preview or demo env (R14: previews hold no provider keys).
   Rotation follows the credential-rotation table above, which now
   names every provider key.
2. Zero retention. Before enforce, request zero data retention (or
   the best available equivalent) from each configured vendor and
   record the answer and date in the settings log above. Privacy copy
   states standard retention until then and is finalised only after
   (plan 20 §Privacy copy); confirm the privacy page lists each
   configured vendor by its registry-derived name (M14).
3. Console spend limits. Set the monthly spend limit in each
   provider console as the hard backstop behind the in-app budget
   alarm (`MODERATION_MONTHLY_BUDGET_USD`).
4. First-deploy env. Set `MODERATION_MODEL_T1`, `MODERATION_MODEL_T2`,
   `MODERATION_MONTHLY_BUDGET_USD`, and `MODERATION_MODE=observe` in
   production. Unset model ids are the safe first deploy (moderation
   off, sim unaffected).
5. Eval gate. Approve the spend envelope, then run the gate across
   candidates with the founder's own keys (manual `tsx` only; never
   CI — the script hard-refuses without `--spend` and without the
   keys its `--models` need, and prints its estimate first):
   `npx tsx scripts/moderation-eval.ts --models <id1>,<id2> --split test --spend --prompt-version <version> --out <report.json> --jsonl <items.jsonl>`.
   Record the winning model ids, prompt version, and test-split
   result in the settings log (eval gate record row) beside plan 17's
   checklists below. `MODERATION_MODE=enforce` flips only on a green
   record for the configured ids (pooled sincere false-reject at most
   1%, worst-slice guard, troll and injection catch at least 90%,
   failure-path routing 100%, tier-1 p95 under 1.5 s; provisional
   slices excluded until step 6). Re-derive money figures from the
   measured usage in the run report before approving the envelope
   (M13.4); prompt changes need a fresh dev run before merge and a
   test run before any enforce decision.
6. Native-speaker review. The Japanese, Spanish, dialect/L2, and
   other-scripts slices are provisional (M10/M13.5) and do not count
   toward the gate until a native speaker reviews them. Record the
   reviewer and date here when done: slices reviewed ___ date ___.
7. Cron tier. Confirm the Vercel plan tier allows minute crons
   (Pro). On Hobby, ship the plan-20 fallback instead: the `after()`
   kick from publish/report intake is primary and the slowest allowed
   cron (daily sweep) is the backstop; the database queue drains
   identically either way (M13.4). Record the tier here: plan ___
   confirmed ___.

Terms note: the AI-processing clause bumps the claimed terms version
from `v1` to the `v2` slot stated in `legal-content.ts`
(`TERMS_VERSION_WITH_AI_CLAUSE`) at counsel adoption; that bump is
founder/counsel-owned and is not done by WP-F.

## Local verification commands

```
npm ci
npm run check
npx vitest run --config scripts/vitest.config.ts
TEST_DB_PORT=54216 npm run test:db
npm run check:migrations
```

A production build with no env vars must still succeed (the
simulator-default tree): `env -i HOME=$HOME PATH=$PATH
NODE_ENV=production npx next build`. Never run a build while a
dev server is up. Throwaway Postgres for manual probes uses
`scripts/test-db.sh` (see its header); stop every cluster and
server started by hand before finishing.

## Troubleshooting

- Orphan branch the sweep missed: run dry-run first
  (`bash scripts/weekly-branch-sweep.sh`), read the plan, then
  `SWEEP_APPLY=1 bash scripts/weekly-branch-sweep.sh`, or delete
  one branch with `scripts/neon-branch-delete.sh <name> --dry-run`
  followed by the same call without the flag. Protected names and
  the template/production ids refuse (exit 2) by design.
- Preview workflow red at assert: the branch was not cloned from
  an empty template (or fixtures were seeded by a racing run).
  Delete the branch and reopen/re-run the PR; never relax the
  assert to make a dirty branch pass.
- Preview workflow red at seed-fixtures confirm-host: the
  workflow derives the host from the owner URL; a failure here
  means the branch create step returned no owner URL (check
  `NEON_OWNER_ROLE_NAME` against the Neon console role name).
- Health gate red after promotion: roll back per above; do not
  re-promote over a red gate. Check `/api/health?detail=jobs`
  with the cron bearer for which job is stale.

## Plan 17 founder checklists (PENDING-FOUNDER)

Added by plan 17 per the S35 launch gate. Both drills need founder
accounts (Neon/Vercel) and were NOT run by the build: no local result
below may be read as a pass. Check items off only with real output
pasted into runbooks/redteam-report.md §Run record.

### PENDING-FOUNDER: real Neon PITR drill (case 12 real arm)

Prereqs: prod branch with at least one real deletion tombstone +
one live writer with sessions; `age` installed; EMAIL_HMAC_KEY from
prod env (never committed).

- [ ] On prod owner: `npx tsx scripts/restore-drill.ts export --out /tmp/tombstones.json`
- [ ] Encrypt the export (`age -r <founder-key> -o /tmp/tombstones.json.age /tmp/tombstones.json`), delete the plaintext.
- [ ] In Neon console: restore the prod branch to a point BEFORE the known deletion; note the restore point timestamp here: ______
- [ ] Decrypt on the restored branch only; point DATABASE_MIGRATION_URL at the restored branch.
- [ ] `npx tsx scripts/restore-drill.ts assert --in /tmp/tombstones.json` — expect FAIL listing the resurrected writer's tables (this failure is the drill working).
- [ ] `npx tsx scripts/restore-drill.ts replay --in /tmp/tombstones.json` — expect per-writer summaries; sessions_invalidated > 0.
- [ ] `npx tsx scripts/restore-drill.ts assert --in /tmp/tombstones.json` — expect every check at 0 failures.
- [ ] Spot-check with a pre-restore session cookie for the deleted writer: request must answer signed-out (401), never the old account.
- [ ] Spot-check deletion replay: stitches anonymous, profile tombstone, keep_count recounts, no spool/follows/invites residue for the writer.
- [ ] Delete the restored branch and the encrypted export; record branch name, restore point, and assert output in the red-team report.

### PENDING-FOUNDER: real preview cycle (R14 live proof)

Prereqs: GitHub PR against main; Vercel Git-connected preview
project with branch-scoped Neon database (plan 16 wiring).

- [ ] Open a throwaway PR; wait for the preview deployment to go ready.
- [ ] Confirm the branch database was created by CI and migrated (preview logs show `db:migrate` + `seed-fixtures` green; health `/api/health` reports `db:true`).
- [ ] In Vercel project settings for the PREVIEW environment only: confirm runtime env has NO `DATABASE_MIGRATION_URL` and NO `MODERATOR_DATABASE_URL` (names absent, not just empty).
- [ ] Run the browser smoke against the preview URL: `PLAYWRIGHT_BASE_URL=https://<preview-host> npx playwright test e2e/14b/search.spec.ts` (or the repo's preview smoke equivalent) — expect pass with no DATABASE_URL override tricks.
- [ ] Close the PR; confirm the branch database is deleted by the lifecycle workflow and the preview environment variables are unchanged.
- [ ] Record preview host, smoke output, and lifecycle deletion confirmation in the red-team report.
