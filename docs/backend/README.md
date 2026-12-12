# Stitched Thoughts backend — plan index, waves, founder steps

Read [`00-decisions.md`](00-decisions.md) first. It binds every plan below:
50 ADRs (47 original plus D-48 legal/retention, D-49 red-team launch gate
from the fix pass, and D-50 daily-line contract additions) resolving all
paper/critique contradictions plus the
marketing §6 gates (A grapheme/NFC/save-failure/atomic deploys, B
safety/stewards, C discovery, H write-first + sim-never-prod, S sound-off,
G CJK counting). Plans 02 and 14 are split (02a/02b, 14a/14b, ruling R5);
the original `02-schema-baseline.md` and `14-ui-migration.md` files are
deleted by the workers who own the splits.

Target repo: `~/projects/stitched-thoughts` (no plan edits this plan folder).
Each numbered plan is one worker session (a few hours), owns disjoint files,
and states its tests against local ephemeral Postgres (plan 01 harness) with
Playwright where UI changes. Pre-launch rule (D-27): one baseline migration,
regenerate freely — no plan ships incremental migrations or compat shims.

## Plans

| Plan | Outcome | Wave |
|---|---|---|
| 01 foundation | DB driver/env, local test Postgres, CI, migration harness | 0 |
| 02a schema-tables | Drizzle tables, FK actions, CHECKs, baseline migration | 1 |
| 02b schema-restricted | Restricted schema, definer functions, triggers, grants, audit, invariants suite | 1 |
| 04 client-contract-sim-counting | Frozen seam (contract freeze), sim lockstep, per-script counting, fixture/copy sweep | 1 |
| 03 auth-penname-passkey | Magic link (5 min), passkey enrolment, pen-name claim | 2a |
| 06 read-paths-cache | Feeds, cached thread body + overlay, profile, /me, read actions | 2a |
| 12 email-resend | Resend magic-link mailer, log, suppression webhook | 2a |
| 13 observability-analytics | Scrubbed Sentry, cookieless aggregates, audit, health | 2a |
| 05 write-paths | Open/stitch/knot/keep/follow/invite/block/report tx | 2b |
| 07 search | pg_trgm groups, snippet ranges, CJK fixtures | 2b |
| 11 handmarks-share | Mark validator/service, `clearMarkPins`, client-generated slip payloads (no OG route in v1, R4) | 2b |
| 09 jobs-seed-stats-rank | Nightly seed/stats/rank/cleanup cron routes, retention jobs (D-48) | 2b |
| 10 moderation-safety-stewards | Queue, global hide, owner reveal, safety page, legal pages (D-48) | 3 |
| 08 notifications-realtime | Single quantised poll endpoint, bell, your-move | 2b |
| 15 product-gates | Write-first gate, sound OFF + offer, script meters | 3 |
| 14a ui-http-client | HTTP client + read actions wiring, IndexedDB drafts, provider switch, demo flag | 4 |
| 14b ui-surfaces | Page/feature migration, auth dialog, copy, gate mounting | 4 |
| 16 deployment-previews | Vercel crons, Neon branch per preview, atomic promote | 4 |
| 17 redteam-hardening | Anonymity linkage suite, abuse, restore drill, `check:redteam` CI wiring | 5 |
| 18 daily-line | Line tables per shard, `daily_line_id` validation, wall + doors queries (D-50 server arm) | 2b |

## Wave order and parallelism

Wave diagram (sequential arrows are hard dependencies; `∥` is parallel):

```
0:  01
1:  02a → 02b        ∥ 04 (contract freeze)
2a: 03 ∥ 06 ∥ 12 ∥ 13
2b: 05 ∥ 07 ∥ 11 ∥ 09 ∥ 08   (after 2a interfaces land)
3:  10 ∥ 15
4:  14a → 14b        ∥ 16
5:  17 (launch gate, D-49)
```

- **Wave 0:** 01 alone. Everything needs its harness, env, and scripts.
- **Wave 1:** 02a → 02b sequential (02b regenerates the baseline once more,
  D-27), ∥ 04. Schema and contract freeze proceed independently; golden feed
  vectors (04) and invariants (02b) cross-check in wave 2.
- **Wave 2a (parallel, disjoint dirs):** 03, 06, 12, 13, implemented against
  the frozen contract and 02b's schema. 12 codes against 03's stated mailer
  interface; its one-line `core.ts` swap is a named post-merge patch in plan
  12's Steps, sequenced after 03 merges (E13) — never edited in parallel.
- **Wave 2b (parallel, after 2a):** 05, 07, 11, 09, 08 (integration). Merge order
  inside 2b is irrelevant (disjoint dirs) but the stub interfaces are fixed:
  05 needs 03's `requireWriter` and session-GUC helper (D-04), 06's `invalidateThreads`
  invalidation helper and read actions; 07 needs 06's `FeedCard` assembly (D-34); 11's
  publish-pins test needs 05's publish transaction and 06's invalidation
  helpers; 09's profile-parity tests need snapshot rows (tables from 02b
  suffice to code against in 2a; filled tables exist once 09 lands in 2b);
  08 codes against 05's stamped-column contract (D-06 notification columns)
  and its fan-out integration test runs after 05 merges (08 §Depends on).
  05 also emits plan 13's aggregate events — 13 lands in 2a first (E26).
- **Wave 3 (parallel):** 10 (needs 02b+03+05+11's
  `clearMarkPins`), 15 (04 type frozen in wave 1, fake-context tests in 2a —
  interface-only 14a dependency, real provider at 14b mount; §Depends on).
- **Wave 4:** 14a → 14b sequential (14a: HTTP client, draft store, provider
  switch, demo flag; 14b: surface migration, auth dialog, copy, gate
  mounting). 16 runs **in parallel with 14a/14b** (wave 4a/4b): it depends only on
  01, 02b, 09 schedules and 13 health, so it starts once wave 2 lands (E12).
- **Wave 5:** 17 against the integrated build. Draft its suites against
  02b+04 earlier; the acceptance run is last, because it exercises other
  plans' code. Findings are blockers filed back to owning plans (17 owns
  tests only, plus its one authorised CI edit, D-49).

**Contract freeze (wave 1 gate):** plan 04 freezes the client contract —
`Me.claimed` required, per-unit spool fields, extended `FeedCard` (D-34),
`YourMoveHead`/`InviteCandidate` types, `SignInGateContextValue`, and the
`rate-limited`/`offline`/`invalid-hand-mark` codes — and owns the
fixture/copy sweep (R1) so the freeze compiles. **04 must merge before 05
starts**; any contract change after the freeze needs a new ADR in
`00-decisions.md` first.

**Critical path:** 01 → 02a → 02b → 03 → 05 → 08 → 14a → 14b → 17.
(04 is a wave-1 feeder that must merge before 05 starts — a 04 slip slips
the path even when 02b lands; 06→14a is near-critical; 16 is off the
critical path, parallel with 14a/14b. Protect the contract freeze.)

## Founder manual steps (exact; no secret is assumed or printed)

Workers never create accounts, hold secrets in git, or guess values. Do these
by hand, in order. Store every generated value in
`~/.config/remote-secrets/env` **and** via `vercel env add` for the right
environment; workers only ever see variable *names* (plan 01 `.env.example`).

1. **Neon:** create the project in region **`aws-us-east-1`** (matches the
   Vercel `iad1` function region, R12/S31 — record this choice in the privacy
   copy's subprocessor list); create a schema-template branch (empty,
   migrated) for previews per plan 16; save pooled `DATABASE_URL`
   (app_runtime role) and direct `DATABASE_MIGRATION_URL` (owner) for
   **production only** — previews get the branch **runtime URL only** (R14:
   preview env never holds the owner credential, the moderator URL, or any
   production secret). Enable PITR (30-day window, D-47 disclosure) and set
   Neon log retention to the minimum the project allows (S31).
2. **Database roles:** ensure login `app_runtime` (app) exists; create
   `app_moderator` LOGIN with a generated password → `MODERATOR_DATABASE_URL`
   (production only, never in preview env, R14). The migration SQL (plan
   02b) creates NOLOGIN shells and grants; you set the passwords/logins in
   Neon. Bootstrap the first owner by SQL once; every later role change goes
   through plan 10's audited role-change action (S13).
3. **Vercel:** link the repo (function region `iad1`); upgrade to **Pro**
   before cron schedules shorter than daily are needed and before any public
   traffic (Hobby is non-commercial). Add env vars per environment (names in
   plan 01/16) with **distinct `BETTER_AUTH_SECRET` and `CRON_SECRET` values
   per environment** — production, preview and demo never share a value
   (R14/S3). Set Vercel log retention to the minimum the plan allows (S31).
4. **Generate secrets:** `BETTER_AUTH_SECRET` (≥32 random chars),
   `CRON_SECRET`, `RESEND_WEBHOOK_SECRET`, `EMAIL_HMAC_KEY` (≥32 random
   chars; keys `email_log` HMACs, plan 12), `FEED_ORDER_SECRET` (≥32 random
   chars; server-only key for plan 06's salted feed-order HMAC, P6) —
   generate locally, store as above, never commit. `MAIL_TRANSPORT` is not
   a secret: set it to `fake` in preview/dev env only (plan 16 matrix);
   production leaves it unset (Resend mailer, plan 12). Hand workers nothing but names. Separately, generate the
   reveal-audit HMAC key locally and, after the first production migration,
   insert it yourself into `restricted.reveal_hmac_key` (plan 02b, D-08/R11)
   — it lives only in that row, never in env or git.
5. **Resend:** verify sending domain with SPF/DKIM/DMARC records (plan 16
   `docs/DEPLOY.md` lists hosts); create API key → `RESEND_API_KEY`; create
   the bounce/complaint webhook pointing at `/api/webhooks/resend` →
   `RESEND_WEBHOOK_SECRET`. Warm with magic links only (no digest exists).
6. **Turnstile:** create the site, allowlist production + preview hosts,
   store secret key → `TURNSTILE_SECRET_KEY` (site key is public →
   `NEXT_PUBLIC_TURNSTILE_SITE_KEY` in Vercel env, named by plan 01 for plan
   14a). Cloudflare is a subprocessor (it receives IP and browser signals on
   auth pages) — step 9 lists it (R12/S31).
7. **PostHog + Sentry:** create projects on **PostHog US cloud** (R12 choice;
   record it in the subprocessor list); store server keys →
   `POSTHOG_API_KEY`, `SENTRY_DSN`. Confirm cookieless + autocapture-off in
   PostHog project settings (plan 13 assumes it).
8. **Domain:** confirm `stitchedthoughts.com` DNS in Cloudflare points at the
   Vercel project (CNAME, proxy off); decide demo host (e.g.
   `demo.stitchedthoughts.com`, plan 14a flag) — never production.
9. **Legal (before launch claims):** counsel-check the single age rule —
   writers 16 or older, no region field (D-24/R6) — terms version text, and
   privacy policy wording, which lives on the pages plan 10 owns (D-48):
   restricted-access disclosure (D-47, including observer-timing, block's
   accepted meaning, and vendor access), the retention table (D-48),
   disclosure that search URLs (`/search?q=…`) land in browser history and
   Vercel request logs with log retention set to the minimum (R12/S31), and
   the subprocessor list: Neon (`aws-us-east-1`), Vercel (`iad1`), Resend,
   PostHog (US cloud), Sentry, **Cloudflare Turnstile**. Also approve the
   safety-page copy (plan 10), the legal-request runbook in plan 16's
   `docs/DEPLOY.md` (D-48: legal hold overrides self-deletion), and the
   trademark search (marketing §8). Name the legal owner for Gate B.
10. **Content:** confirm Japanese limits (300/day, 120/stitch starting values,
    D-15) with a JST steward; supply per-language seed words/glosses beyond
    English when those shelves open (plan 09 file shape already allows it).
11. **Stewards:** appoint 2–3 stewards via plan 10's audited role-change
    action after their pen names are claimed (direct owner SQL bootstraps
    only the first owner, S13); they complete the safety page rota before
    Gate B passes.
12. **R2 / OG images (post-launch only):** the OG image route is deferred
    past launch (R4/E30, D-42) — no bucket exists in v1 and v1 share slips
    are client-generated. Only if a post-launch OG plan is approved: dedicated
    bucket + scoped token in `.env.local`/Vercel env like studio-stack —
    never reuse shared buckets.
13. **Launch gate (red team, D-49/S35):** before launch, either a green
    `npm run check:redteam` from plan 17's suite, or a signed list of
    accepted residuals copied from D-47. No public launch claims without one
    of the two. The same checklist confirms steps 1–9 values are recorded
    (Neon `aws-us-east-1`, PostHog US, minimum log retention, Turnstile in
    the subprocessor list).

## Coverage check

Foundation 01 · schema tables 02a · restricted schema/definer/grants 02b ·
auth 03 · contract+sim 04 · writes 05 · reads/cache 06 · search 07 ·
notifications/realtime 08 · jobs 09 · moderation/safety/stewards/legal pages
10 · hand marks + client share slips 11 (OG route deferred post-launch) ·
email 12 · observability 13 · HTTP client/drafts 14a · UI surfaces/auth
dialog/demo flag 14b · gates (write-first, sound, CJK) 15 (+04 counting) ·
deployment 16 · red-team launch gate 17. Gates A–C, G, H, S map to ADRs in
`00-decisions.md` decision index.
