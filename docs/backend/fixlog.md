# Fix log — backend plan fix pass

## pf-svc

Owned files revised: 09-jobs-seed-stats-rank.md, 10-moderation-safety-stewards.md, 11-handmarks-share.md, 12-email-resend.md, 13-observability-analytics.md. Cross-file needs are in handoff-pf-svc.md.

- E4 (email_log ownerless) — applied in 12: final `email_log` spec (no `user_id`, HMAC, minute-truncated) created by 02b, stop-and-report kept; creation itself handed to 02b.
- E5 (hidden direct reads) — applied in 10: opening-hide sets `stitches.hidden_at` + `threads.hidden_at` in one transaction; body-loader predicate handed to 06/17.
- E8 (package.json deps) — applied as handoff to 01 (pinned `resend`/`posthog-node`/`@sentry/nextjs`/`tsx`/`fake-indexeddb`); 12/13 consume them, no version invented here.
- E9/R5 (split 14 refs) — applied in 11/13/09: consumer references now 14a/14b; split itself owned by pf-ui.
- E11 (wave 2 sub-waves) — applied in Depends sections: 12/13 wave 2a against contract, 11/09 wave 2b integration, 10 wave 3 after 11 (clearMarkPins seam).
- E13 (env exceptions) — applied in 10/12: authorised env edits deleted, names forward-declared in 01 by handoff; 12's `core.ts` swap resequenced as named post-merge patch (step 5).
- E14 (newest-pin/steward seam) — applied in 11+10: `getMarkForProfile` deleted from 11 (06 owns), `clearMarkPins(markId): Promise<string[]>` added to 11 `service.ts`, 10 calls it unconditionally.
- E15/R3 (mark_hides) — applied in 10+11: `mark_hides` dropped from v1 stated, steward mark-hide nulls pins via `clearMarkPins`; 05/06/04/00 changes handed off.
- E16 (kept_count miscounts) — applied in 09: snapshot `keptCount` computed nightly event-time by definer `public_stats_at` from keeps joined to named-stitch existence, live writer counter never copied; thread `keep_count ±1` internal-only (05/D-30 handoff).
- E19 (reports columns) — applied as handoff to 02b with exact column list; 10 queue built on that spec (S28 buckets).
- E20 (grant matrix) — applied in 10 (moderator-login-only writes; runtime never writes hidden/role/status), 13 (`audit_log` INSERT-only), 09 (cleanup DELETEs) as consumption contracts; matrix itself handed to 02b.
- E26 (producer duties) — applied in 13 (producer-duty table: 05 emits aggregates post-commit, 03/10 call `audit()`, 2a→2b→3 ordering) and 10 (every hide/unhide/ban/role action writes `audit()` + `moderation_actions`); limiter/Turnstile/`setTimezone` steps handed to 03.
- E27 (Playwright config) — applied as handoff to 01; 10's Playwright flows unchanged.
- E30/R4 (OG route vs D-42) — applied in 11: OG route deleted from Owns/Steps/Tests/Acceptance, slips client-generated from payload, D-42 unchanged.
- E31/R5 (split 02 refs) — applied in all five Depends sections: 02 → 02b (tables via 02a); split itself owned by pf-schema/schema worker.
- E37 (rank formula) — applied in 09: sim `threadRank` verbatim (`keeps*3 + continuations*2 + recency*2`, 7-day linear recency), frozen boundary inputs, `RANK_BAND_CONFIG` decile edges in `rank.ts`.
- E41 (hand-mark error mapping) — applied as ruled by R13 instead of the reviewer's `not-allowed` recommendation: bounds ported verbatim, all failures throw new `invalid-hand-mark` via 04 (see S37).
- E42 (actions/helpers split) — applied in 11: `actions.ts` (`"use server"`) vs `service.ts` (server-only internals, sync-capable).
- E43 (fixture seeding) — applied in 09 Out of scope (seed job fills `seeds` only; `scripts/seed-fixtures.ts` handed to 16).
- S1 (definer identity) — applied in 10 reveal (session token hash presented, recent-auth derived in SQL, no trusted app GUC); definer mechanics handed to 02b/03.
- S2 (grants) — applied in 10/13 as above; matrix + forbidden-write tests handed to 02b.
- S3/R14 (preview secrets) — applied in 12 (previews never use prod Resend key; fake/test-mode only); env matrix handed to 16/README.
- S5/R6 (age rule) — applied in 10 safety copy: verbatim "writers here are 16 or older.", region language removed; claim attestation gating handed to 03/02b, D-24 to 00.
- S6/R7 (deletion) — applied in 12 (scrubbed-address HMAC can never block fresh re-registration; no suppression entry for deletions) and 10 Out of scope (legal hold overrides deletion, runbook 16); transaction itself handed to 05/02b with per-table list (handoff).
- S7/R8 (minute-truncated timestamps) — applied in 09/10/11/12/13: every insert specifies `truncateToMinute` from shared `src/lib/time`; CHECKs handed to 02b, helper owned by 06 (handoff).
- S8/R9 (live keepCount) — applied in 09: `threads.keep_count` internal rank/snapshot input only, never serialised (grep-contract test with 06); writer snapshot counts nightly-frozen only; `FeedCard` removal + `keptByMe` handed to 04/06.
- S9 (observer timing) — applied in 10 privacy copy (feed/search minute-learning + metadata clustering disclosed); withholding handed to 06/07/17.
- S11/R11 (owner reveal) — applied in 10: recent-auth in SQL (<10 min), `REVEAL_DAILY_CAP` default 20, founder alert email on every reveal via 12 template, reason ≤280 chars and stitch-text-free; 12 template implemented.
- S12/R11 (reveal audit hash) — applied in 10: HMAC-SHA256 `pair_hmac` under `REVEAL_AUDIT_HMAC_KEY`, no plaintext pair, no unsalted hash; 02b/D-08 columns handed off.
- S13 (silent hide / unaudited roles) — applied in 10: definer-written generic-actor hide notifications, owner-only `unhideStitch`/`unhideThread`/`unbanWriter`, owner-only audited `setWriterRole`, stewards-cannot-reveal stated in queue UI.
- S14/R10 (block semantics) — applied in 10 safety copy verbatim substance (hidden in your reading, not withheld; hide/report is the remedy); D-10 + 17 acceptance handed off.
- S15 (PITR replay) — applied as handoff to 16/17 (full replay list mirroring R7); deliberately not edited here beyond 09 idempotent purges, because plan 16 owns the drill (one-line reason recorded in handoff).
- S16 (mark clear cache/strokes) — applied in 11: OG cache clause moot in v1 by R4 deletion (future-route constraint recorded in Acceptance: max-age ≤3600, content-hash `?v=`); clear sets `strokes = NULL` + hard-deletes unpinned versions, backup-window disclosure added to 10 privacy copy; tests assert strokes absent.
- S18 (private cache headers) — applied in 10: admin moderation page `force-dynamic` + `Cache-Control: private, no-store` with header test; health shaping in 13 covers the shared-cache concern for its route.
- S19 (rate-limit holes) — applied in 12: disposable-domain blocklist (`disposable-domains.ts`, vendored list, monthly founder refresh) on the silent suppressed path; bucket table/numbers handed to 03/05, alias residual to D-23.
- S20 (after() + timing) — applied in 12: send→log→count mandated inside `after()`, suppressed path same-shape `suppressed` log row, no bucket increment; timing test + lockout residual handed to 03/D-23.
- S21 (passkey persistence) — applied in 12: `passkey-added`/`passkey-removed` notice templates + sends; `signOutEverywhere`/listing owned by 03 (handoff), deletion-removes-passkeys in R7 handoff to 05.
- S22 (Sentry scrubber/audit guard) — applied in 13: code+name only (never `err.message`), wholesale client drops on compose/search/auth routes, extended scrub keys incl. `authorization`/`cookie`/`credential`/`handMark`/`strokes`/`mutationId`/`writerId`, audit guard drops silently with `auditDropped` counter and no `console.error`.
- S23 (analytics timestamps) — applied in 13: PostHog timestamps overridden to `hourBucket(now)`, `countBucket(n)` coarsening (1 / 2-10 / 11-25 / 26-50), hour-alignment payload test; vendor disclosure in 10 privacy copy (D-47 handoff).
- S24 (spool/timezone) — applied in 13 (`timezone` is a throwing disallowed analytics key + test) and 10 (queue exposes age buckets only); `my_spool()`/grant exclusion/`setTimezone` handed to 02b/03/06.
- S25 (email_log keys/retention) — applied in 12 (no `user_id`, HMAC under `EMAIL_HMAC_KEY` for log + suppression) and 09 (`email_log` 30-day purge in `cleanup-auth`); retention published in 10 privacy copy.
- S28 (queue reporter exposure) — applied in 10: steward DTO enumerated with weight tiers + age buckets only, reporter identity owner-only via `getReportReporters`; 09 nulls dismissed/actioned `reporter_id` after 90 days; column spec handed to 02b.
- S29 (job cursor/health) — applied in 09 (restart-from-beginning chunking, counts-only `job_runs` stats, header-only secret rejecting query secrets) and 13 (public `{ok, db}`, detail behind `CRON_SECRET` + `?detail=jobs`).
- S30 (legal docs/runbook/retention) — applied in 10 (privacy + terms pages and `legal-content.ts` owned, founder/counsel text) and 09 (retention purge table: rate 48 h, email_log 30 d, job_runs 90 d, reporter links 90 d, audit never purged v1); runbook handed to 16, holds-override-deletion noted in 10.
- S31/R12 (subprocessors/regions) — applied in 10 privacy copy (Neon aws-us-east-1, Vercel iad1, Resend, PostHog US cloud, Sentry, Cloudflare Turnstile) and 13 (`POSTHOG_HOST` US default); founder-step recording handed to README/16, search-URL + log-retention disclosure in 10 privacy copy.
- S33 (mark versions unbounded) — applied in 11 (`HANDMARK_SETS_PER_DAY = 10` → `rate-limited`; `pruneHandMarkVersions` 30-day unpinned-non-current prune on set) and 09 (cleanup-auth calls the prune helper); tests in both.
- S35 (17 coverage) — applied as handoff to 17/01/README listing the 09–13 cases (retention purges, health shaping, reveal HMAC/cap/alert, scrubber message-freedom, strokes-null); `check:redteam` launch gate handed off.
- S36 (continue-page clients) — applied in 13: Sentry/PostHog client events dropped on `/sign-in*` incl. continue; header mechanism handed to 01/03.
- S37/R13 (invalid-hand-mark) — applied in 11: single new code for all validation failures incl. size, via 04 copy (handoff); misleading `too-long`/`unknown` mapping deleted.
- P1 (search projections) — applied in 09 (rank never serialised, band-only ordering input) and 13 (search-route client events dropped); `SearchResults` reshape handed to 04/07.
- P2 (rank/bulk snapshot) — applied in 09 (snapshot internal per-writer rows, nightly frozen, no bulk payload; rank from frozen inputs, decile bands) and 13 (health carries no counts); per-profile fetch handed to 06.
- P3 (frozen snapshot boundary) — applied in 09: `public_stats_at(boundary, …)` event-time cutoff `< boundary`, immutable rows, post-boundary-exclusion integration test, rank inputs frozen at the same boundary.
- P4 (server-side projections) — applied in 10 (queue DTO carries no author id; reading surfaces stay 06's), 11 (slip payload exclusions); monolith removal + block filtering handed to 04/06/07.
- P5 (random ids) — applied in 11 (server-generated UUID mark ids, never pen-derived; test asserts no slug); entity-wide handed to 02b/05.
- P6 (coarse times) — applied in 09 (`as_of` dates, minute-truncated job times), 13 (hour buckets), 10 (minute-truncated queue/audit times); salted feed ordering handed to 06.
- P7 (bell/invite actors) — applied in 10 (hide notifications generic-actor via definer, no steward pen name); inviter/bell rules handed to 05/08.
- P8 (search transport) — applied in 10 (search-URL history/log disclosure despite POST fix) and 13 (search route dropped from client capture); POST/no-store/dialog clearing handed to 07/14b.
- P9 (auth/drafts/owner field) — applied in 11/12/13 (no owner id, writer id, or cross-user data in any payload/template/event; scrub keys incl. `writerId`); auth/draft/cache mechanics handed to 03/14a.
- F18 slip colour (via P4/11) — applied in 11: single-stitch payload carries no colour; neutral-ink rendering handed to 14b.
- F19 fake-mark determinism (via P5) — applied in 11 as above.

Deliberately skipped:

- E41 literal `not-allowed` mapping — superseded by binding ruling R13 (`invalid-hand-mark`); bounds ported verbatim either way.
- S26 (search timeout budget), S27 (invite uniformity), S32 (phantom hands/colour), S34 (text caps), S17 (shared-device client state) — no owned-file surface; each already written as a handoff line in handoff-pf-svc.md (07, 05, 02b/06, 02b/05, 14a respectively) rather than edited here.

## pf-dec

Files owned: `00-decisions.md`, `README.md`, `01-foundation.md`.

Applied:

- R1/E1 — D-12/D-13 in 00-decisions: plan 04 owns the fixture/copy sweep (three copy tables + `Me`/`ClientState` fixtures via `grep -rn "wordsUsedToday"`), `Me.claimed` required.
- R2/E3 — D-34: `FeedCard {seed, handCount, lastStitchAt, openingSnippet}` + bounded per-viewer visible-stitch slice (first visible stitches ≤90 words) assembled per viewer in plan 06 serialize; current card UI preserved.
- R3/E15 — D-31/D-42: `mark_hides` dropped from v1; steward hide calls plan 11 `clearMarkPins(markId): Promise<string[]>`; loaders exclude `deleted_at` marks.
- R4/E30 — D-42: OG image route deferred post-launch (deleted-from-v1 scope written into the ADR; plan 11 deletion is pf-svc's file, handoff not needed as pf-schema/pf-svc already carry R4); v1 slips client-generated; future OG must cap `max-age` 3600 with content-hash `?v=` (S16 terms recorded).
- R5/E9/E31 — D-27 + decision index (02a/02b, 14a/14b throughout); README plan table and wave diagram rewritten with the splits.
- R6/S5 — D-24 rewritten: writers 16+ everywhere, no region field/select, explicit attestation stored as `age_attested_at`, safety-copy sentence recorded verbatim.
- R7/S6 — D-05 extended CHECK (`signature='named'` iff pen name present) and D-07 rewritten with the full deletion list (scrubbed-email user row kept, account/verification/passkey/session rows deleted, tombstone personal columns nulled, signature flipped, counters fixed, reporter ids nulled, invites deleted both sides, explicit FK actions, per-table tests); same email may re-register brand-new, old pen name retired forever.
- R8/S7 — D-37: timestamps stored truncated to the minute at insert with CHECKs, spool date computed pre-truncation, one shared `src/lib/time.ts` helper (`truncateToMinute`, owned by 02a per its §Owns — aligned after cross-worker check).
- R9/S8 — D-34/D-37: no `keepCount` in any payload, `keptByMe` in the per-viewer overlay, `keep_count` internal only (rank + nightly snapshot).
- R10/S14 — D-10: block = "hidden in your reading", not withheld, stated in the ADR with safety-copy duty on plan 10 and accepted-record duty on plan 17 (handoff-pf-dec.md lines).
- R11/S11/S12 — D-08: owner-session-bound reveal, recent-auth <10 min derived in SQL, daily cap `restricted.reveal_limits.daily_cap` (default 5, plan 02b), founder alert email on every reveal, reason ≤500 chars in SQL, audit `hmac_pair` = keyed HMAC-SHA256 under founder-inserted `restricted.reveal_hmac_key` row (aligned to 02b's implemented mechanism; see skipped note on pf-svc's env variant).
- R12/S31 — D-44 founder defaults (Neon `aws-us-east-1` matching Vercel `iad1`, PostHog US cloud, minimum Neon/Vercel log retention); README founder steps 1/3/6/7/9 record region choices, Turnstile subprocessor, search-URL-history and log-retention disclosure.
- R13/S37 — D-13/D-42: `invalid-hand-mark` StitchedErrorCode via plan 04 copy sweep, used for all hand-mark validation failures; validator ported verbatim incl. per-point rules.
- R14/S3 — D-44: previews never hold the owner credential (branch `app_runtime` URL only, migrations in CI, distinct per-env `BETTER_AUTH_SECRET`/`CRON_SECRET`, fake mailer); README steps 1–3 rewritten to match.
- R15/S1/E35 — D-04 rewritten: session-token-hash GUC (`app.session_token_hash`, `SET LOCAL`/`set_config(..., true)`, pool reset), writer + recent-auth derived in SQL from the `session` row, signed-out reads skip definers, the exact 14-function 02b inventory named, `thread_recipients`/`named_participants`/`increment_kept_counters` formally non-existent.
- R15/E32/P4 — D-09 amended with the explicit per-surface list (facade retained: me/notifications/drafts/thread-cache; paged rewrites: feed/profile/search//me keeps+anon), per-surface per-reader projections, `/me` own-endpoint only.
- R15/E16 — D-30 amended: writer `kept_count` nightly-computed from `keeps` ⋈ named existence, only `threads_stitched` maintained at write, `threads.keep_count ±1` internal-only, event-time-frozen snapshot cutoff (also P3).
- R15/S13 — D-31 amended: definer-written hide notification, owner-only unhide/unban with audit, role changes via audited Server Action (founder SQL bootstraps first owner only); README step 11 rewritten accordingly.
- R15/S19/S20 — D-23 amended: trial-publish Turnstile claim-time-only (E26), lockout residual and non-gmail alias residual recorded as accepted.
- R15/S24 — D-26 amended: spool reads via `my_spool()` definer only, `timezone` excluded from general SELECT grants and from all payloads/logs/analytics.
- R15/P1/E22/S26 — D-36 amended: minimal search projections (windowed snippets, no anonymous `matchedStitchId`, no rank/hands/exact times, no `threadCount`), card-carrying domain results (fetch on tap), one-transaction timeout budget, server `limit` clamp ≤50, minimum term length.
- R15/S9 — D-37 amended: current-minute stitches withheld from feed cards and search (`created_at < date_trunc('minute', now())`); D-47 amended with observer-timing/metadata disclosure.
- R15/S10/E25 — D-38 amended: bucket predicate on all kinds + your-move + `unreadCount` (visible delivered only), cursor = last delivered `(created_at, id)`.
- R15/P7 — D-06 amended: invited actor named only when inviter has a named stitch in-thread; bell quotes only the notice's own `stitch_id`, no latest-stitch fallback.
- R15/P6 — D-33 amended: feed-order viewer key HMAC-salted per user server-side, rotated daily.
- R15/S22/S23 — D-45 amended: `captureServerError` sends code+name only (never `message`), wholesale client-event drop on compose/search/auth, extended scrub keys, silent audit-guard drop with counter metric; PostHog timestamps hour-bucketed and `count_bucket` coarsened.
- R15/S30 — new D-48: plan 10 owns privacy/terms pages (founder/counsel text), plan 16 `docs/DEPLOY.md` legal-request runbook (holds override deletion), plan 09 retention table (rate windows 48h, `email_log` 30d, `job_runs` 90d, dismissed-report reporter purge 90d).
- R15/S35 — new D-49: `check:redteam` wired into CI by plan 17 (one authorised edit), launch requires green suite or founder-signed D-47 residuals; README founder step 13 adds the launch gate.
- P1–P9 checklist mapping recorded in 00-decisions "Fix-pass amendments" (P1→D-36, P2→D-34/D-37, P3→D-30/D-37, P4→D-09, P5→D-05, P6→D-33/D-37, P7→D-06, P8→D-36/D-47, P9→D-19/D-21/D-23).
- E11/E12 — README wave diagram redrawn as 0/1/2a/2b/3/4/5 with stub-interface and merge-order rules (05 after 2a interfaces + 06 helpers; 11 needs 05 publish; 07 needs 06 assembly; 12's `core.ts` swap sequenced post-merge), contract-freeze gate paragraph (04 merges before 05; post-freeze changes need a new ADR), critical path `01 → 02a → 02b → 03 → 05 → 08 → 14a → 14b → 17` with 16 parallel to 14.
- E8/E10/E13/E27/E28/S35/S25 — 01-foundation: all later dependencies pre-pinned in 01 (resend, posthog-node, @sentry/nextjs, tsx, fake-indexeddb; Turnstile = plain fetch, no SDK); passkey plugin verification moved into 01 step 1 (pin the shipping version or record deferral ADR before 02a; credential table listed for 02a); env forward-declares `MODERATOR_DATABASE_URL`, `RESEND_WEBHOOK_SECRET`, `EMAIL_HMAC_KEY`, `FOUNDER_ALERT_EMAIL`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `POSTHOG_HOST` (US default) and deletes both authorised-edit exceptions; owns `playwright.config.ts` + `e2e/smoke.spec.ts` skeleton; single harness pattern (run-db-tests boots, `pg_config --bindir` discovery, no vitest global setup), integration include widened to `src/**` + `tests/**` with `tests/harness.integration.test.ts` proof, explicit apt install step in CI, `check:redteam` script pre-created but wired by 17 only.

Deliberately skipped / diverged, with reasons:

- pf-svc's plan-10 reveal env design (`REVEAL_DAILY_CAP` default 20, `REVEAL_AUDIT_HMAC_KEY` env) — conflicts with 02b's implemented SQL-enforced cap (`reveal_limits.daily_cap` = 5) and key-row HMAC; D-08 follows 02b (S12's "key held only by the owner function" is literal there) and handoff-pf-dec.md tells plan 10 to change. `FOUNDER_ALERT_EMAIL` from that design was adopted into 01.
- E41's recommended `not-allowed` hand-mark mapping — superseded by binding ruling R13 (`invalid-hand-mark`); recorded in D-13/D-42.
- P4's server-side block filtering (checklist item 4) — superseded by binding ruling R10/D-10 (block = hidden in your reading); the rest of P4 (per-surface projections, `/me` own-endpoint) is applied in D-09. Recorded explicitly in the 00-decisions checklist mapping.
- S36 `next.config` Referrer-Policy mechanics and all other findings whose only surface is in plans 03/04/05/06/07/08/09/10/11/12/13/14a/14b/15/16/17 — no owned-file surface beyond what D-08/D-10/D-23/D-24/D-26/D-30/D-31/D-36/D-37/D-38/D-44/D-45/D-47/D-48/D-49 already bind; cross-file needs are in handoff-pf-dec.md.

## pf-ship

Split (R5/E9): created 14a-ui-http-client.md (HTTP client, draft store, provider, demo flag; Owns/Steps/Test/Acceptance) and 14b-ui-surfaces.md (pages/features, auth dialog, gate mounting, /me controls; headers-only next.config.ts edit); deleted 14-ui-migration.md. Renumbered 14→14a/14b references in 15/16/17 (E9); 03's rename is in handoff-pf-ship.md.

- E1/R1: 14a/14b consume 04's copy sweep + fixtures (Me.claimed required, rate-limited/offline with copy in 04); 14b keeps zero copy-table ownership. Sweep itself handed to 04 in handoff.
- E2: 14a Consumes rewritten — reads via @/data/read-actions (06 wrappers, 07 search/suggestTags same file), mutations via @/data/actions + 11 actions.ts; feature code never imports loaders. Loader ownership handed to 06/07.
- E3/R2: 14b feed/profile render extended FeedCard {seed, handCount, lastStitchAt, openingSnippet, visibleStitches ≤90 words} through existing card UI; 14a stores the slice as-is. Per-viewer assembly handed to 06.
- E22: 14b search = fetch-on-tap only (no per-result batch fetch), limit 20 client-side; D-36 amendment + 07 clamp default handed off.
- E23: 14a — fetchProfilePage patches single-entry publicStatsSnapshot, fetchSeed/fetchSentInvites hydration, bell history via fetchNotificationsPage cursor, YourMoveHead/InviteCandidate consumed; types+loaders handed to 04/06/08.
- E24: exact seam defined — 04 types SignInGateContextValue {requestSignIn(): Promise<"claimed"|"abandoned">, registerSignInOpener}, 14a provider owns value, 14b dialog registers opener, 15 gate calls useSignInGate().requestSignIn(). Rewrote 15 Exposes + 14b auth/gate steps to that signature.
- E27: 14a e2e/14a/, 14b e2e/14b/*.spec.ts, 15 e2e/15-gates/, 17 e2e/17-redteam/ all in Owns; playwright.config.ts handed to 01.
- E28: 17 Depends/Test plan pin studio-pattern-only harness + widened include handed to 01; run-redteam.sh boots via run-db-tests.
- E29: 14a Step 4 registers HTTP arm and runs full method×arm matrix (setHandMark, draft order/failure, invite uniform, markThreadRead advance-only, setReadLanguages signed-out, getMyStats, suggestTags, claim seam); 14a Acceptance requires both arms green. Matrix definition handed to 04.
- E32: D-09 per-surface list mirrored in 14a Consumes + 14b (facade retained vs paged rewrites enumerated); ADR amendment handed to 00.
- E33: 17 case 4 read-your-own-writes (publish/knot then re-read); 05 updateTag + 06 cacheLife handed off.
- E34: 16 production = CI build → owner migrate precondition → atomic promote → health gate after promotion; rollback = promote-previous + DB reset; schema-first window stated (planned reset pre-launch).
- E43: 16 Owns scripts/seed-fixtures.ts (CI-only, prod-host refusal) + scripts/restore-drill.ts; replay derivation (tombstone writer ids) + step-zero sessions in 16 Exposes/Steps.
- E44: 14b /me hides anon section behind re-auth prompt on anonymousStitches: null (never fabricated 0); 04 type + 06 loader handed off.
- E45: 15 SoundOffer trigger = ever-published (keptDates non-empty, any date); ScriptMeter consumes spoolByUnit pools; 04 unitForText/title rules handed off.
- E7 (via E45 spool): 14a/15 code against Me.spoolByUnit: Record<CountUnit, number> + unit-aware helpers; definition handed to 04.
- S3/R14: 16 env matrix — preview runtime = branch app_runtime URL + distinct preview secrets + MAIL_TRANSPORT=fake only; DATABASE_MIGRATION_URL CI-only; MODERATOR_DATABASE_URL prod-only; CI env-audit grep test added.
- S4: 17 case 6 enumeration-rate test (session+IP/64 10/day, Turnstile, signed-out denied); 03/04 handoff. 14b dialog renders generic availability errors only.
- S5/R6: 14b claim step = required "I am 16 or older." checkbox gating submit, ageAttested:true in claimPenName, copy "writers here are 16 or older."; storage handed to 02/03/04, safety page to 10.
- S6/R7: 17 case 7 per-table deletion-residue assertions (scrubbed email row kept, account/verification/passkeys/sessions deleted, tombstone nulled, signature flip, counters recount, reporter null, invites both sides, re-register-new-writer + pen-retired-forever); 16 replay mirrors the list. Implementation handed to 02/05.
- S7/R8: 17 case 3 scans stored DB timestamps minute-truncated + payloads; 14a consumes minute-only times. CHECKs/shared lib/time handed to 02/05/06.
- S8/R9: 14a stores + 14b rendering carry no keepCount anywhere (recursive-scan tests); keptByMe consumed in overlay (17 case 2). Card field removal handed to 04/06.
- S9: 17 case 3 observer-polling (feed+search invisible until bucket closes); 06/07 withholding + D-47/10 disclosure handed off.
- S10: 17 case 3 yourMove + unreadCount bucket assertions; 08 implementation handed off.
- S11/R11: 17 case 5 reveal denied without recent-auth/session/cap + forged-GUC direct-connection denied; FOUNDER_ALERT_EMAIL in 16 prod env; rotation runbook in 16 DEPLOY.md. Definer+HMAC handed to 02/10/12.
- S12/R11: 17 case 5 HMAC brute-force check + reason cap/scrub assertion; scheme handed to 02 (handoff notes pf-dec/pf-svc naming convergence on REVEAL_AUDIT_HMAC_KEY — 02b is canonical).
- S13: 17 case 5 steward fixtures (hide notification, owner unhide/unban, audited role actions); implementation handed to 10.
- S14/R10: 14b thread copy states block ≠ withholding (hide/report remedy); 17 case 4 asserts payload presence as accepted + case 16 register row. D-10/safety copy handed to 00/10.
- S15: 16 full replay (step-0 sessions, encrypted tombstone export deleted post-drill, no app_runtime cred on restore branch, restore-drill label 48h TTL sweep-exempt, one real Neon PITR drill in 17 window); 17 case 12 gate.
- S16: strokes-null assertion in 17 case 4 + 16 replay; OG header/?v= arm SKIPPED — route deferred by R4 (see Skipped). 11 implementation handed off.
- S17: 14a drafts keyed by accountHash + identity-change wipe of all stores; 15 per-account st-sound:<hash> keys + reset on me.id change; Playwright two-accounts-one-context in 14a + 17 case 8.
- S18: 14b me/page.tsx force-dynamic + next.config private/no-store headers for /me*, export GET handoff to 05; header assertions in 14b me-privacy.spec + 17 case 9.
- S19: 17 case 6 asserts every bucket number (stitches/day, opens/day, burst pre-lock, reports 20/day, poll clamp 100, search clamp 50); tables handed to 03/05, disposable list to 12.
- S20: 17 case 3 banned-vs-normal timing bound; after()+same-shape-write handed to 03/12. Lockout residual row in case 16.
- S21: 14b /me sessions list + signOutEverywhere button + passkey entry points; 17 case 10 enrol→sign-out-everywhere→old-passkey-rejected; actions/templates handed to 03/12.
- S22: 17 case 13 captured-body scans (code/name-only errors, extended keys, silent audit-guard drop); 13 implementation handed off.
- S23: 17 case 13 hour-aligned PostHog timestamps + coarse count_bucket; 13 handed off.
- S24: 14b timezone control wired to 03 setTimezone (monthly+audit); 17 case 5 my_spool-only + case 13 timezone-absent scans; definer/grants handed to 02/06.
- S25: 17 case 13 email_log HMAC/no-user_id/30d-purge assertions; table handed to 02/12/09.
- S26: 17 case 6 single-budget pathological-query test + clamp 50; 07 implementation handed off.
- S27: 17 case 5 invite-uniform + follow-hidden-only assertions; 05/06 predicates handed off.
- S28: 17 case 5 queue reporter-buckets-only assertion; columns/purge handed to 02/10/09.
- S29: 17 case 9 health {ok,db}-only + header-only cron secrets; 09/13 handed off. 16 workflows use bearer header only.
- S30: 16 DEPLOY.md legal-request runbook (holds override deletion, producible set, notify-unless-barred) + retention table (48h/30d/90d; audit/report counsel-set founder values recorded pre-launch); legal pages handed to 10; 17 case 16 checklist row asserted.
- S31/R12: 16 DEPLOY.md settings log — Neon aws-us-east-1, PostHog US cloud (https://us.posthog.com), Cloudflare Turnstile subprocessor, minimum log retention recorded; README steps + 10 privacy copy (search-URL/logs disclosure) handed off; 17 case 16 asserts log presence.
- S32: 17 case 4 colour-parity (seq-rank mod 6 vs color_idx); derivation handed to 06.
- S33: 17 case 4 versions/day cap assertion; cap+prune handed to 11/09.
- S34: 17 case 15 DB CHECK backstop fixtures (per-unit caps, title cap, Cc/bidi); 02/05 handed off.
- S35: 17 cases 3/5/8/9/10/11 added (observer, your-move, shared-device, availability, CORS/CSRF+poll transport, passkey, ban latency; OG arm replaced by absence assert per R4); CI check:redteam step owned in 17 (.github/workflows/check.yml step only, required check); launch gate = green or founder-signed residuals; README step handed off.
- S36: 14b owns next.config.ts headers (Referrer-Policy no-referrer on /sign-in/continue and /search); 14b continue-header.spec + 17 case 9 assert header + token strip. 03 route/analytics-off handed off.
- S37/R13: 14b hand dialog consumes invalid-hand-mark copy; 17 case 1/13 scans + 14b hand-share.spec; code+copy creation handed to 04, server mapping to 11.
- E26 (15/16 surface): 15 gate = claim-time Turnstile only, no resume re-verify; limiter/verifyTurnstile/setTimezone/last_signature duties handed to 03/05 (17 case 6 asserts buckets).
- E21 (17 surface): pooled-connection contamination + tx-local GUC assertions in 17 case 5; 03/06 mechanics handed off.
- P1 (checklist 1): 14b search minimal projections (windowed snippet, no threadCount/matchedId-anon/rank/hands/exact times) + 17 case 1 key scans; 04/07 payload handed off.
- P2 (2): 14a per-profile single-entry stats (no bulk map), no rank/keepCount in stores; 17 case 2 scans + boundary case. Rank/snapshot jobs handed to 09.
- P3 (3): 17 case 2 event-time boundary assertion (00:01 publish absent from same-day asOf snapshot); job handed to 09.
- P4 (4): PARTIAL by ruling — per-surface projections + /me own-endpoint applied (14a synthesis from loaded surfaces only, 14b paged rewrites); server-side block omission for thread body SKIPPED per R10 (see Skipped). Search/feed opening-block exclusion applied via 07/06 handoffs.
- P5 (5): 14a clientMutationId=randomUUID retry-stable, no client-minted sequential ids; 17 case 3 UUID/non-sequential + per-thread hand-id assertions. Server id generation handed to 02/05.
- P6 (6): 17 case 3 stored/payload minute truncation + salted-order non-replication assertion; salt handed to 06.
- P7 (7): 14b bell quote-only-own-stitchId (fallback deleted) + invited-null "someone invited you"; 17 case 14 recreates F12/F16 probes. Server actor rules handed to 08.
- P8 (8): 14b search POST typing, ?q strip-on-mount, dialog clear-on-close, no-store/no-referrer headers; suggestTags scoped consumption; 17 case 1 DOM arm. Server headers/scoping handed to 07.
- P9 (9): 14a per-account drafts + identity wipe, 14b real-auth-only dialog (no skeleton path in HTTP build), 15 per-account sound keys; 17 cases 6 (throttling) + 8 (storage scan) + 10 (passkey). Auth server handed to 03.
- F1/F2/F11/F22 (inside P9/S17): no owner field/cross-user store/backup keys (14a scan tests), header signals own-session-only + router purge on sign-out (14b), covered in 17 case 8.
- F18 (inside P6 grouping): scoped promise + slip-colour note recorded in 17 case 16 register; neutral-knot slip rendering SKIPPED (optional in source; R2 preserve-UI wins).

Skipped deliberately:
- P4 server-side block filtering of the thread body — superseded by binding R10 (block = hidden in your reading; payload ships text, accepted in 17 case 4/16). Search/feed opening-block exclusion still applied.
- S16 OG cache headers/?v= rotation test — OG route deferred post-launch by R4 (also E30); 17 case 4 asserts no OG route in v1 instead. Strokes-nulling arm applied.
- E22 batch-fetchThread-per-result adaptation — chose the reviewer's preferred fetch-on-tap (needs D-36 amendment, handed to 00/04) instead of up-to-limit fetches per search.
- F18 optional neutral-ink single-stitch slips — optional in the audit fix; skipped to preserve current slip UI (R2).
- S30 numeric audit_log/report retention periods — no reviewer number exists; 16's table records them as counsel-set founder values to fill pre-launch (09 enforces once set) rather than inventing periods.

## pf-write

Applied (03 = 03-auth-penname-passkey.md, 05 = 05-write-paths.md):

- E6: 05 Transaction shapes steps 1-2/7 replay-before-checks via `find_stitch_by_mutation`, concurrent-open race path; Test plan openThread + addStitch retry cases.
- E8 (part): 03 `verifyTurnstile` plain fetch, no SDK (Exposes, Acceptance grep); dependency pin itself is 01.
- E9/E31/R5 (part): 03/05 Depends on now point at 02b (split owned by 02 worker).
- E10: 03 Steps 1 rewritten to wiring-only against 01's pin + 02b tables (handoff raised).
- E11: 03 wave 2a, 05 wave 2b in Depends on; 05 post-commit calls to 06 helpers specified.
- E13 (part): 03 exception rewritten as ordered post-merge patch; Turnstile env names declared for 01 (handoff).
- E15/R3: 05 `mark_hides` removed everywhere; report is stitch-only filing, no per-reporter hide.
- E16: 05 `toggleKeep` maintains only `threads.keep_count ±1`; writer `kept_count` nightly (09 handoff); step 9 keeps `threads_stitched` only.
- E17: 05 step 8 sets `threads.opener_hand_id` (02b column handoff).
- E18 (part): 05 step 6 char `word_count=0, grapheme_count=units`; step 3 exact signature-lock check (DB CHECKs are 02b handoff).
- E19 (part): 05 report insert column list matches E19+S28 superset (02b handoff).
- E20 (part): 05 enumerates every DELETE/column-UPDATE it needs for the 02b grant matrix (handoff).
- E21: 03 `setWriterGuc(tx, sessionTokenHash)` with tx-local `set_config(..., true)` inside `sql.begin`, signed-out reads skip definers; pool-contamination test (03 Test plan).
- E26: 03 owns full `RATE_LIMITS` table (publish/invite/report/search rows), `verifyTurnstile`, `setTimezone` monthly+audit; 05 emits `trackAggregate` events, updates `last_signature` (step 9), enforces buckets pre-tx, trial publish does not re-verify Turnstile.
- E27 (part): 03 specs placed at `e2e/03-auth/` with named files; config skeleton stays 01 (handoff).
- E29 (part): 05 Test plan invite matrix, `markThreadRead` advance-only, `setReadLanguages` signed-out; method×arm matrix itself is 04.
- E33: 05 Exposes post-commit `invalidateThreads` on publish/knot inside the action.
- E35 (part): 03/05 spec GUC-only definer calls with no writer arguments (inventory in 02b handoff).
- E36 (part): 05 step 8 writes count-only bucket (`openBucket` ≤2/≥5 boundaries); ageing promotion explicitly read-time in 06.
- E38: 05 step 10 derives `stitch_lead`/`thread_label`/`color_seq` via `quoteLead`/`threadLabel`/`threadColors` with invited/knotted nullability rules.
- E39: 05 invite pending = invitee rows in last 7 days ≥5; "seed writers" struck, eligibility = follows invitee OR named-in-thread.
- E40: 05 export shape specified + integration assert; deletion invalidation moved inside the action post-commit.
- E45 (part): 05 unit from 04 `unitForText` (first letter/digit), per-unit thread caps independent (step 3), title via 04 unit-aware validator (04 handoff for cap constant).
- S1: 03 session-token-hash GUC, SQL-derived writer + recent-auth, old `(userId, recentAuth)` signature deleted; 05 fan-out via write-inside-SQL `fanout_stitch_notifications` returning count only (no `thread_recipients`/`named_participants` to app).
- S2 (part): 03 claim inserts only via `claim_writer_profile` definer, no role/status input fields; forbidden-write tests are 02b's.
- S3/R14 (part): 03 fake-mailer factory with production-init throw (preview env wiring is 16 handoff).
- S4: 03 availability requires signed-in unclaimed session + Turnstile, 10/day session + IP/64 buckets, 300 ms padded answers; claim attempts bucketed + padded likewise.
- S5/R6: 03 claim requires literal `ageAttestation: true`, stores `age_attested_at`, no region input/column anywhere.
- S6/R7: 05 `deleteAccount` rewritten as the full enumerated transaction (scrubbed `@deleted.invalid` email kept user row, account/verification/passkey/session rows deleted, tombstone with every personal column nulled except skeleton, signature flip to anonymous, keep counters fixed, reporter ids nulled, invites deleted both sides, actor pen names scrubbed) with per-table tests; 03 deleted-email re-registration path + skeleton stays reserved.
- S7/R8: 03/05 insert all timestamps pre-truncated via shared `src/lib/time` `truncateToMinute` (06 owns module, handoff); spool local date computed in SQL pre-truncation via `debit_spool`; 05's local 3-line copy deleted.
- S8/R9 (part): 05 returns no keep counters (`void` toggles, counter-free `Thread`); `keptByMe` overlay itself is 06.
- S16 (part): 05 deletion hard-deletes `hand_marks` rows including `strokes` (no soft tombstone).
- S18 (part): 05 export is `GET /api/me/export` route handler, recent-auth, `Cache-Control: private, no-store` (was Server Action).
- S19: 03 bucket table numbers (publish 30/day, opens 10/day, burst 20/min pre-lock, reports 20/day, invite 10/day, search 60/min/IP) + cohort signup caps; disposable-domain blocklist explicitly deferred with cohort compensation; 05 enforcement points in Transaction shapes.
- S20 (part): 03 send/log/count sequence mandated inside `after()`, suppressed path writes same-shape suppressed log row, timing-delta test added (impl split with 12 handoff).
- S21: 03 owns `listMySessions` + `signOutEverywhere` (revokes sessions AND passkeys, recent-auth), passkey enrol/delete notices via mailer contract, enrol→revoke→re-enrol test.
- S24 (part): 03 `setTimezone` (monthly guard, audit without tz value, `getSessionWriter` never returns timezone); 05 spool via `debit_spool`/`my_spool` definers with tz read only in SQL.
- S25 (part): 03 suppression keyed by HMAC(canonical email), `Mailer` result `{sent}` drives success counting (table shape is 02b/12 handoff).
- S27: 05 invite enumerates all silent-success outcomes, states no free-text message column, `toggleFollow` shares 06 profile predicate.
- S28 (part): 05 report insert matches column spec with server-derived `reporter_id` (queue visibility/purge are 02b/09/10 handoffs).
- S30 (part): 03 stamps 48 h window expiry (09 purge handoff); 05 deletion aborts on `legal_hold_at` (02b column + 16 runbook handoff).
- S31/R12 (part): 03 names `NEXT_PUBLIC_TURNSTILE_SITE_KEY`/`TURNSTILE_SECRET_KEY` (01 declares; regions/subprocessors/copy are README/10 handoffs).
- S32: 05 knot + publish checks use lookup-only `my_hand`; only publish step 4 calls `get_or_create_hand` under thread lock.
- S34: 05 pre-tx validation rejects Cc (except newline/tab) + bidi controls in text/title, title caps delegated to 04 validator (DB CHECKs 02b handoff).
- S36: 03 Step 3 moves `Referrer-Policy` to `next.config` headers (01 entry, handoff) + Playwright header assert.
- P5: 05 random UUID ids for threads/stitches (steps 6 + openThread), never sequential.
- P7 (F12/F16): 05 fan-out always stores triggering `stitch_id`, invited rows name inviter only when named in-thread else null.
- P9 (F2/F14, part): 03 credential-based auth with throttled availability/claim (S4); draft/cache purge on identity change is 14 (handoff).

Deliberately skipped (no owned-file change; owner in brackets):

- E1/R1: fixture/copy sweep is plan 04's (04 worker).
- E2: read-action transport ownership is plan 06; 05 Owns only records the exclusion.
- E3/R2, E7 (Me spool fields), E22, E23, E24: contract/read/search/gate surfaces in 04/06/07/14/15.
- E4: `email_log` table creation is 02b/12; 03 references only the HMAC key.
- E5: hidden-read predicates are 06/10; 05 adds only publish-to-hidden rejection.
- E12, E28, E34: README (waves/critical path), 01 (harness), 16 (deploy order).
- E14: `clearMarkPins` service is 11 (steward hide in 10); 05 side covered by E15.
- E25: poll bucket cursor semantics are 08; 05 stores truncated rows only.
- E30/R4: OG route deferral is 11; 05 Out of scope already excludes it.
- E37: rank formula/bands are 09.
- E41/R13: `invalid-hand-mark` code lands via 04/11; no 05 mapping touches it.
- E42, E43, E44: plans 11, 16, 06/04 respectively.
- S9: observer withholding predicate is 06/07; 05 contribution is S7 storage truncation.
- S10, S13, S15, S22, S23, S26, S29, S33, S35: owning plans 08, 10, 16, 13, 13, 07, 09, 11, 01/17 (03/05 supply only interfaces/tests).
- S11/R11, S12: reveal session-binding, daily cap, founder alert, HMAC audit are 02b/10/16; 03's session-hash helper is the enabling seam.
- S14/R10: block-meaning copy is D-10/10/17; 05 `block` action semantics unchanged.
- S17: shared-device draft/cache wipe is 14; 03 `signOutEverywhere` is its server trigger.
- S37: leftover sentences are in 02/11 texts.
- P1, P3, P8: search projections, snapshot job, search transport are 04/07/09/14.
- P4: checklist's server-side block filtering is superseded by ruling R10 (client filtering + disclosure); 06/10 own the text.
- P6 (F20 salt): feed-order salting is 06; coarse timestamps covered via S7/R8.

## pf-read

Owned files revised: 04-client-contract-sim-counting.md, 06-read-paths-cache.md, 07-search.md, 08-notifications-realtime.md. Cross-file needs are in handoff-pf-read.md. Shapes locked cross-worker where neighbours already froze them: `Me.spoolByUnit` + `wordsUsedToday` compat (14a/15), `SignInGateContextValue` with `registerSignInOpener` (14a/14b/15), claim/availability signatures + bucket names (03), `app.session_token_hash` GUC + `my_spool()`/`my_timezone()` signatures (02b), `src/lib/time.ts` owned by 02a.

- R1/E1 (04 fixture/copy sweep) — applied in 04: Owns enumerates the three copy mappings (compose `COMPOSE_ERROR_COPY`, sign-in `serverCopy`, hand `errorCopy`) plus fixture-only `Me`/`ClientState`/`Thread` literals via `grep -rn "wordsUsedToday"`; `Me.claimed` required; Acceptance rewritten to green-including-sweep with `git diff --stat` audit (old "no feature file edited" deleted).
- R2/E3 (FeedCard extension) — applied in 04+06: `FeedCard {seed, handCount, lastStitchAt, openingSnippet, bucket}` + bounded slice `FeedCardStitch[]` (whole visible stitches ≤90 words/≤270 graphemes via pure `cardSliceCount`, first always whole; `colorSeq` not raw hand id), assembled per viewer in 06 `assembleFeedCards` (exported for 07); perf budget restated (20 cards ≈ ≤1,800 slice words/page, one batched mark IN query).
- R3/E15 (`mark_hides` dropped) — applied in 04+06: no `markHides` on `Me`, no mark-report method, loaders exclude `deleted_at` marks (slice `handMarkId`, profile newest-pin fallback, `/me` current mark); steward `clearMarkPins` itself is 11's (done there).
- R4/E30 (OG deferred) — no owned-file surface (11 owned the route; pf-svc deleted it); 04/06 carry no OG or slip-payload duties beyond the client-generated payload already in 11.
- R5/E9/E31 (splits) — applied as references: 04 Depends 02a-parallel/wave-1-feeder; 06/07/08 Depend on 02b (+02a for `src/lib/time.ts`); every "plan 14" consumer reference resolved to 14a (HTTP client, conformance arm, poll loop) or 14b (pages, dialog, headers).
- R6/S5 (16+ everywhere) — applied in 04: `claimPenName({…, acceptTerms, ageAttestation, turnstileToken})` with literal-`true` attestation fields locked verbatim to 03, no `region` field in any input/type, server stores `age_attested_at` via 02b `claim_writer_profile`; safety sentence itself is 10's (done there). 14b field rename (`ageAttested`→`ageAttestation`) handed off.
- R7/S6 (deletion) — applied as read-side consequences in 06/04: deleted (tombstone) writers are indistinguishable not-found in `getWriterProfilePage`; `fetchThread` not-found identity row in 04's matrix; the enumerated delete transaction + per-table tests are 05/02b's (done there), not duplicated here.
- R8/S7 (minute-stored timestamps) — applied in 04+06+08: every serialised time minute-truncated via 02a `truncateToMinute` (single helper, no per-plan copies); 06/08 consume stored-minute semantics (bucket filter, cursor tuples); CHECKs are 02b's.
- R9/S8 (no live keepCount) — applied in 04+06+07: `keepCount` deleted from `FeedCard` and every payload, recursive-scan tests; `keptByMe: boolean` required on domain `Thread` (04) and set by 06 overlay from `keeps`; `threads.keep_count` internal only (rank + nightly snapshot, 05/09).
- R10/S14 (block = hidden in your reading) — applied in 04+06: `fetchThread`/body spec states blocked text ships in the public body payload by accepted decision (display filtering client-side per D-10), while feed slice/search/profile contents are server-filtered per viewer; safety copy (10) and 17 accepted-record carry the sentences (done there).
- R11/S11/S12 (reveal) — no owned-file surface (02b/10/12); 06/07/08 expose no reveal path and never select writer ids those surfaces would need.
- R12/S31 (founder defaults/disclosure) — applied in 07: search-transport residual (deliberate `?q=` links, history, minimum platform-log retention) must be disclosed in 10's privacy copy (done there by pf-svc); region/subprocessor founder steps are README/16's (done there).
- R13/S37 (`invalid-hand-mark`) — applied in 04: new code in `errors.ts` with exact copy in all three sweep tables; §Contract + conformance row state **all** hand-mark validation failures throw it (supersedes E41's `not-allowed` recommendation); 11's server mapping done by pf-svc.
- R14/S3 (preview secrets) — no owned-file surface (16/01); 12's fake-mailer consumption done by pf-write.
- E2 (read transport owner) — applied in 06+07: 06 owns `src/data/read-actions.ts` (`"use server"` wrappers signature-identical to 04, incl. internal `getMeState`), 07 owns `src/lib/search/search-actions.ts` (`search`/`suggestTags`); `'use cache'` body loader stays server-internal, action wrapper external; notifications paging explicitly via 08's poll route, not a read action.
- E5 (hidden direct reads) — applied in 06: single visibility predicate section (opening hidden ⇒ body `null` + excluded everywhere; non-opening hidden excluded from body/profile/snippets, `lastSnippet` = last visible); body-loader hidden case in 06 Test plan; 17 case handed off.
- E7 (per-script spool in `Me`) — applied in 04+06: `spoolByUnit: Record<CountUnit, number>` required + `wordsUsedToday === spoolByUnit.word` compat field (locked with 14a/15; no `charsUsedToday` scalar); unit-aware `spoolLeftToday`/`canAddStitch(thread, me, unit = "word")`/`stitchWordLimit(thread, me, unit = "word")` with `wordsLeftToday` wrapper kept; 06 `getMeData` maps 02b `my_spool()` rows (+ in-tx `my_timezone()` for writer-local today) into `spoolByUnit`.
- E11/E12 (waves/critical path) — applied in Depends sections: 04 wave-1 feeder merging before 05; 06 wave 2a (05/07/11 import its helpers, no stubs), 07/08 wave 2b after 06/05 fan-out respectively.
- E14 (newest-pin single owner) — applied in 06: profile newest-pin resolution owned solely by 06 (`resolveNewestPinMarkIds` exported, 07 consumes for writers group); 11's `getMarkForProfile` deletion is pf-svc's (done).
- E16 (kept_count miscounts) — applied as payload rule in 04/06/07 (no live counters anywhere; snapshot counts consumed read-only from 09); write-side ±1 + nightly computation are 05/09's (done there).
- E17 (opener_hand_id) — applied in 06+07: opening-block + language + hidden filters stated for **all three** feed pages via `threads.opener_hand_id`, and for search/profile contents.
- E18 (count semantics/CHECKs) — applied in 04+06: `countForText` always returns `{words, graphemes}`; DB mapping char stitch `word_count = 0, grapheme_count = units` stated identically as 04's contract for 02a/05/06; 06 serialize recomputes `wordCount`/`charCount` per that mapping.
- E21/S1 (GUC mechanics) — applied in 06+08: every definer call inside `sql.begin` via 03's helper setting `app.session_token_hash` transaction-locally (name verified against 02b), recent-auth derived in SQL, signed-out = zero definer calls; pool-contamination integration case in 06 Test plan.
- E22 (search adaptation/limits) — applied in 04+07: domain `SearchResults` thread entry becomes `{card, snippet, matchedStitchId?}` (D-36 amendment recorded in 04), fetch-on-tap only (no per-result adaptation fetches); `limit` default pinned 20/group in 07.
- E23 (undefined types/loaders) — applied across 04/06/08: `YourMoveHead` exact fields + `InviteCandidate {penName, recentLine}` frozen in 04 `types.ts`; 06 assigned `getInviteCandidates` + `getSeed("en")` loaders and `sentInvites` delivery via `getMeData`; bell history defined as paging the 08 poll cursor (04 `fetchNotificationsPage` maps there).
- E24 (sign-in gate seam) — applied in 04: `SignInGateContextValue {requestSignIn, registerSignInOpener}` frozen verbatim to 14a's implemented shape, `useSignInGate()` from `@/data/provider`, claimed/abandoned resolution semantics incl. no-opener case.
- E25/S10 (poll bucket semantics) — applied in 08: predicate on all kinds + your-move + `unreadCount`; cursor = last delivered `(created_at, id)`, held rows not-yet-visible with no skip logic; bucket-boundary tests extended to `knotted`/`invited` rows, held your-move head, held unread.
- E26 (producer duties, owned slices) — applied: 06 serves `lastSignature` from `writer_profiles` (05 maintains it); 07 enforces 03's `search-ip` bucket from `RATE_LIMITS`; 03/05 tables/events themselves are pf-write's (done there).
- E29 (conformance coverage) — applied in 04: full method×arm matrix (publish retry, knot, `setHandMark` pin/clear + `invalid-hand-mark`, draft call-order/failure, invite uniform-response, `markThreadRead` advance-only, `setReadLanguages` signed-out, `getMyStats`, `suggestTags`, claim/availability divergence, `signOutEverywhere`) with sim/HTTP expectation + match-or-divergence per row; 14a runs the HTTP arm (done there).
- E32 (D-09 per-surface list) — applied in 04 Contract (facade retained: me/notifications/drafts/thread-cache; paged rewrites: feed/profile/search//me keeps+anon) and mirrored in 06/07/08 scopes; ADR amendment was pf-dec's (done).
- E33 (read-your-own-writes) — applied in 06: exact `cacheLife` values (open `{revalidate: 60, expire: 300}`, knotted `{revalidate: 3600, expire: 604800}`) + post-commit `invalidateThreads` contract inside mutation actions + read-your-own-writes integration case; 05 call sites done by pf-write.
- E36 (bucket/cursor drift) — applied in 06: `bucket` = stitch-count thresholds computed at read (≤2/≥5, ageing promotion read-time, stored column never read for ordering); open cursor = `{d, o}` day-order offset with cross-page duplicates explicitly acceptable (page-1 golden parity only).
- E37 (rank terms) — applied in 07 consumption only: ordering reads 09's frozen `rank_band` deciles, never `rank_score`/live rank; formula/band config are 09's (done there).
- E38 (bell derivations) — applied in 08: ports of `quoteLead(text, 6)` / `threadLabel` / first-appearance colour owned in `bell-payload.ts` with parity tests; `colorSeq: number | null` (null invited/knotted, actor-hand colour stitched); 05 fan-out stamping done by pf-write.
- E39 (invite pending/seed writers) — applied in 06 candidate loader (follows ∪ named-in-thread only, no seed writers, profile-existence predicate); pending-cap definition is 05's (done). D-25 "seed writers" strike handed to 00.
- E40 (export/deletion invalidation boundary) — applied in 06: `invalidateThreads`/`invalidateWriter` are server-only helpers called inside actions post-commit, never ids returned to client; export shape is 05's (done there).
- E44 (getMyStats recent-auth) — applied in 04+06: `MyStats.anonymousStitches: number | null` (null without SQL-derived recent-auth, never fabricated 0; signed-out null in both arms); 14b hides the section on null (done there).
- E45 (counting edges) — applied in 04: `unitForText` = first letter/digit grapheme's script; mixed-thread word/char caps independent; `LIMITS.title = {word: 6, char: 30}` with unit-aware `validateTitle` (05 consumes the constant, done there).
- S2 (grant matrix) — applied as consumption contract in 06/08 (no `daily_spool` SELECT, no `timezone`/`keep_count`/`rank_score` selection into payloads, `audit_log` untouched); the matrix + forbidden-write tests are 02b's (done there).
- S4 (availability oracle) — applied in 04 contract side: two-arg `checkPenNameAvailability(penName, turnstileToken)` locked to 03 (signed-in unclaimed session + Turnstile + `availability-session`/`availability-ip` 10/day + 300 ms padding); enumeration-rate test lives in 17 case 6 (done there).
- S9 (observer timing) — applied in 06+07: current-minute stitches withheld from feed cards and search (`created_at < date_trunc('minute', now())`) so counts/snippets/bucket transitions quantise; disclosure copy is 10's (done there), polling case is 17's (done there).
- S17 (shared-device client state) — applied as contract rule in 04 (HTTP draft store keyed by session-user hash, wipe on identity change; sim divergence named); implementation + two-account Playwright case are 14a's (done there).
- S18 (private cache headers) — applied in 06+07+08: `/me` read actions force-dynamic, search POST `no-store`/`no-referrer`, poll `Cache-Control: private, no-cache, no-store` + `Vary: Cookie`, header asserts in 06/07/08 test plans; route-header mechanics are 14b's (done there).
- S19 (rate-limit holes, owned slices) — applied: poll `limit` clamped `[1,100]` (08), search `limit` clamped ≤50 (07); all bucket numbers/tables are 03's `RATE_LIMITS` (done there). Poll deliberately has no bucket — see Skipped.
- S21 (sign-out-everywhere) — applied in 04 contract: `signOutEverywhere()` added to `StitchedClient` (server 03, settings UI 14b, passkey-revocation semantics in 03's test; all done there).
- S24 (spool/tz fingerprint) — applied in 06: spool reads via `my_spool()` only (old "definer-free aggregate is safe" text deleted), `timezone` never selected/serialised/logged (in-tx `my_timezone()` only), payload-scan test; grants + `setTimezone` are 02b/03's (done there).
- S26 (search cost budget) — applied in 07: one transaction with a single 300 ms `statement_timeout` for the whole search, threads-group minimum term ≥2 graphemes, server clamp ≤50, pathological-query single-budget test.
- S27 (invite/follow uniformity) — applied in 04 matrix (uniform-response row) + 06 shared profile-existence predicate statement (claimed-never-named / only-hidden-named indistinguishable); 05 implementation done by pf-write.
- S32 (phantom hands/colour) — applied in 06: overlay `my_hand` lookup-only, `colorSeq` derivation (first-appearance rank mod 6 over visible sequence) + colour-parity integration case vs restricted `color_idx` (test-only access).
- S34 (text caps/controls) — applied in 04 domain side: `hasForbiddenControls` (Cc except `\n`/`\t`, bidi controls) + unit-aware title caps with corpus tests; DB CHECKs are 02b's (done there), server rejection is 05's (done there).
- P1 (checklist 1, search projections) — applied in 04+07: windowed snippets (±4 words / ±30 graphemes, ranges remapped), no `threadCount`, `matchedStitchId` absent for anonymous matches, no rank/hand ids/stitch-level timestamps; payload key-set + recursive-scan tests.
- P2 (checklist 2, rank/bulk map) — applied in 04+06+07: `Thread.rank` and `ClientState.publicStatsSnapshot` deleted; per-profile stats fetch only (04 facade cache populated from single profile responses); rank server-side over frozen snapshot in decile bands (09 computes, 07 consumes band only).
- P3 (checklist 3, frozen snapshot) — applied as consumption in 06+07 (latest boundary-frozen snapshot row only, never live); the event-time job is 09's (done there).
- P4 (checklist 4, per-surface projections) — applied with R10 carve-out: no monolithic HTTP snapshot (04 per-surface list), `/me` own-endpoint only (06 `getMeData`), server-side block filtering for feed slice/search/profile contents; thread-body block omission superseded by R10/D-10 (see Skipped).
- P5 (checklist 5, random ids) — applied in 04 contract (HTTP/server ids UUIDv4 opaque strings, sim sequential ids named divergence; server generation in 02a/05 done there).
- P6 (checklist 6, coarse times + salted order) — applied in 06: minute-truncated times everywhere (R8) + HMAC-salted daily viewer key (`FEED_ORDER_SECRET`, handed to 01) replacing raw account/pen-name hashing, golden parity via injected fixture key.
- P7 (checklist 7, bell/invite actors) — applied in 08: invited `actorPenName` null unless inviter named in-thread at fan-out (pass-through of 05 stamp), bell quotes only the notice's own `stitchId` with hidden/blocked ⇒ `stitchLead: null` (latest-stitch fallback forbidden); stamping is 05's (done there).
- P8 (checklist 8, search transport/suggestions) — applied in 07: POST Server Actions (words in body, no GET route), `no-store`/`no-referrer`, `suggestTags` scoped to reader-visible corpus with alphabetical-after-prefix ordering and no counts; dialog-clear/`?q=` strip mechanics are 14b's (done there).
- P9 (checklist 9, auth/drafts/no owner field) — applied contract-side in 04+06: credential-based auth signatures only (no skeleton sign-in in HTTP arm), per-account draft rule, recursive no-owner-field payload scans in 04/06/07/08 test plans; mechanics in 03/14a (done there).
- F12/F16/F17/F20/F21/F22 (inside P7/P8/P6/P4) — applied respectively in 08 (inviter naming, own-stitch-only quotes), 07 (`suggestTags` scoping), 06 (HMAC order key), 06 (reader-independent profile existence), 06/08 (`no-store` private responses; sign-out purge is 14a's, done there).

Deliberately skipped, with reasons:

- E41's recommended `not-allowed` hand-mark mapping — superseded by binding R13 (`invalid-hand-mark` for all validation failures).
- Poll rate-limit bucket — deliberately none in 08: S19 asks only for the poll `limit` clamp (applied, ≤100) and 03's `RATE_LIMITS` has no poll row; the "search/poll rows" sentence inconsistency in 03 is handed off rather than inventing a bucket number here.
- P4 server-side block filtering of the thread body — superseded by binding R10/D-10 (block = hidden in your reading; body ships public text, accepted record in 17). Feed-slice/search/profile server filtering still applied.
- E4, E8, E10, E13, E19, E20 (matrix itself), E27, E28, E30, E34, E42, E43, S2 (matrix itself), S3, S11, S12, S13, S15, S16, S20, S22, S23, S25, S28, S29, S30, S35, S36 — no surface in 04/06/07/08 beyond the consumption contracts noted above; mechanics/tests owned by 01/02a/02b/03/09/10/11/12/13/16/17 and already applied in those plans by their workers (see fixlog).
- S6/R7 deletion transaction mechanics and per-table tests — owned by 05/02b (applied there); 04/06 carry only the type/visibility consequences so the read paths cannot resurrect a tombstone.

## pf-dec2

Owned files: `00-decisions.md`, `README.md`, `01-foundation.md`. Every handoff
line targeting these files is listed below as edited now, already applied in
pass 1 (verified against current text and owning plans), or rejected with
reason. New cross-file needs are in `handoff2-pf-dec.md`.

From `handoff-pf-read.md`:

- `01-foundation.md` declare `FEED_ORDER_SECRET` — EDITED: env schema
  (server-only, ≥32 chars) + unit-test bullet in 01; founder generation added
  to README step 4. Matches 06 §Exposes HMAC name verbatim.
- `00-decisions.md` D-25 strike "seed writers" — EDITED: D-25 now reads
  "(follows, named-in-thread writers)" (E39/D-43).
- Lines to 14b/03/05/17 — not owned files; no pf-dec edit (05 time-ownership
  note already flagged there; 14b `ageAttestation` rename is 14b's).

From `handoff-pf-schema.md`:

- `00-decisions.md` D-04 → 14 session-token-bound definers — ALREADY APPLIED
  (pass 1) and verified name-by-name against 02b's 14-function inventory
  (`create_writer_profile`, `tombstone_self`, `fanout_stitch_notifications`
  count-only; `thread_recipients`/`named_participants`/
  `increment_kept_counters` non-existent). No edit.
- `00-decisions.md` D-24 single 16+ rule, D-30 nightly `keptCount`, `mark_hides`
  dropped ADR note — ALREADY APPLIED (pass 1, D-24/D-30/D-31+D-42). No edit.
- `README.md` 02a/02b rows, wave 1 sequential, 03+ on 02b — ALREADY APPLIED
  (pass 1 plan table + wave diagram + Wave 1/2a text). No edit.
- Lines to 03/05/06/08/09/10/11/12/16 — not owned files; no pf-dec edit.

From `handoff-pf-ship.md` (§00-decisions):

- D-09 per-surface list — REJECTED as written, kept 04's frozen list: D-09
  already matches plan 04's contract list verbatim (facade: me, notifications,
  drafts, thread cache; paged: feed, profile, search, /me keeps+anon). The
  handoff's "header/bell" is the notifications surface and "invite-candidate
  cache" is a 14a internal store behind facade synthesis, not a migration
  surface; 04 owns the list (step 4 rule). No edit.
- D-10 block meaning, D-23 residuals + claim-time Turnstile, D-30 nightly
  keptCount, D-42 unchanged — ALREADY APPLIED (pass 1). No edit.
- D-36 card+snippet/fetch-on-tap; limit default 20 "here or in 07" — EDITED:
  D-36 now pins group `limit` default 20 (plan 07 owner spelling; 07 already
  claimed "pinned, D-36") and "plan 14 fetches" → "plan 14a fetches" (04's
  spelling). Clamp ≤50 was already there.
- D-47 observer timing + vendor access — ALREADY APPLIED (pass 1, D-47
  S9/S23/R12 amendment). No edit.

From `handoff-pf-ship.md` (§01-foundation):

- Playwright config + `e2e/14a|14b|15-gates|17-redteam` discovery — EDITED:
  01 Exposes now names those four trees explicitly (plus generic
  `e2e/<plan>/` for owners like 03's `e2e/03-auth/`). Config ownership was
  already 01's.
- Widen integration include `src/**` + `tests/**`, studio pattern — ALREADY
  APPLIED in substance (pass 1): both arms included as
  `src/**/*.integration.test.ts` + `tests/**/*.integration.test.ts`,
  run-db-tests booter, `pg_config --bindir`, CI apt step. Narrower glob kept
  deliberately; 17's non-integration suite file flagged in handoff2.
- Pre-pin `resend`/`posthog-node`/`@sentry/nextjs`/`tsx`/`fake-indexeddb` —
  ALREADY APPLIED (pass 1, 01 step 1, versions from studio-stack). No edit.
- Env forward-declares incl. `NEXT_PUBLIC_POSTHOG_HOST`, `MAIL_TRANSPORT`,
  reveal HMAC secret name — PARTIAL: `MAIL_TRANSPORT` EDITED in (optional;
  `fake` preview/dev, unset production) + README step 4 note. `MODERATOR_
  DATABASE_URL`, `RESEND_WEBHOOK_SECRET`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`,
  `FOUNDER_ALERT_EMAIL` already declared (pass 1). REJECTED:
  `NEXT_PUBLIC_POSTHOG_HOST` — plan 13 (owner) locks server-only
  `POSTHOG_HOST` default `https://us.i.posthog.com`, never `NEXT_PUBLIC_`;
  01 keeps `POSTHOG_HOST` only (16 rename in handoff2). REJECTED: any reveal
  HMAC env var — D-08/02b mechanism is the founder-inserted
  `restricted.reveal_hmac_key` row, never env (01 already states this).
- `check:redteam` → `scripts/run-redteam.sh` — EDITED: 01's pre-created
  script now points at 17's `scripts/run-redteam.sh` (was
  `vitest run tests/redteam`, drift vs 17 §Owns). CI step stays 17's (D-49).

From `handoff-pf-ship.md` (§README):

- Wave 2a/2b redraw, critical path, 02a/02b + 14a/14b renames, founder steps
  (Neon `aws-us-east-1`, PostHog US, Turnstile subprocessor, distinct
  per-env secrets, minimum log retention, green-`check:redteam` launch
  gate) — ALREADY APPLIED (pass 1). Critical path kept expanded as
  `01 → 02a → 02b → 03 → 05 → 08 → 14a → 14b → 17` (handoff shorthand
  `02`/`14` not adopted). No edit.

From `handoff-pf-svc.md`:

- `00-decisions.md` D-04 "nine definers" — REJECTED: 02b's binding inventory
  is 14 functions, enumerated in D-04; "nine" matches no owning plan.
- `00-decisions.md` D-08 audit under `REVEAL_AUDIT_HMAC_KEY` — REJECTED:
  conflicts with 02b/D-08 key-row HMAC (`restricted.reveal_hmac_key`,
  `hmac_pair` computed in SQL); env-key variant also weaker (secret in
  every env store). D-08's remaining asks (recent-auth, cap, founder alert)
  already applied (pass 1; cap is `restricted.reveal_limits.daily_cap`
  default 5, not env).
- `00-decisions.md` D-10/D-23/D-24/D-30/D-47 asks — ALREADY APPLIED (pass 1).
  No edit.
- `01-foundation.md` deps/env/playwright/include — applied or rejected as in
  the pf-ship §01 items above. REJECTED: `REVEAL_AUDIT_HMAC_KEY` and
  `REVEAL_DAILY_CAP` (default 20) env vars — superseded by 02b row mechanisms
  above (cap default 5 in `reveal_limits` wins; smaller cap + SQL enforcement
  is the minimal-data choice). `POSTHOG_HOST` default
  `https://us.i.posthog.com` already declared (matches 13).
- `01-foundation.md` `next.config` Referrer-Policy entry — REJECTED for 01,
  EDITED as ownership note: 14b owns the headers-only `next.config.ts` edit
  (§Owns); 01 step 3 now says so explicitly. Adding it in 01 would double-own
  the file.
- `README.md` wave/path/renames/founder steps/step-9 16+/launch gate —
  ALREADY APPLIED (pass 1; step 9 already states writers 16 or older). No edit.
- Lines to 02/03/04/05/06/07/08/14/16/17 — not owned files; no pf-dec edit.

From `handoff-pf-write.md`:

- `01-foundation.md` pin passkey-shipping `better-auth`; declare
  `NEXT_PUBLIC_TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY` — ALREADY APPLIED
  (pass 1: step 1 verification before 02a + deferral-ADR stop; both env names
  declared). No edit.
- `01-foundation.md` `next.config` Referrer-Policy entry — REJECTED for 01
  (14b owns it; see pf-svc item). Ownership note edited in 01 step 3.
- `00-decisions.md` D-24/D-30/D-23/D-04/D-07 + `mark_hides` note — ALREADY
  APPLIED (pass 1, verified incl. D-07 re-registration + pen-name-retired and
  D-31 `clearMarkPins`). No edit. Note: pf-write's proposed definer names
  (`claim_writer_profile`, `debit_spool`, `delete_my_restricted_rows`) were
  NOT adopted into D-04 — 02b's implemented names are canonical; 03/05
  alignment filed in handoff2.
- Lines to 02b/04/06/07/08/09/10/12/14a/16/17 — not owned files; no pf-dec edit.

From `handoff-pf-dec.md` (pass-1 pf-dec asks to other owners) — no edit to
owned files needed; verified our files already state the binding side
(D-08 row HMAC + cap 5, 02a owns `src/lib/time.ts`, D-48/D-49 duties,
02a/02b + 14a/14b references throughout).

Cross-check drift fixes in owned files (step 4, owning-plan spelling):

- D-34 `FeedCard`: added `bucket` + slice field `stitches: FeedCardStitch[]`
  (04 type in `src/data/feed-card.ts`; carrier list previously omitted both).
- D-35: `updateTag` helper → plan 06's exported `invalidateThreads(ids)` /
  `invalidateWriter(penName)` (mechanism noted parenthetically).
- D-37: `src/lib/time.ts` helper list now includes `hourBucket` beside
  `truncateToMinute`/`isMinuteTruncated` (owner 02a; 13 consumes — 02a/13
  file fixes in handoff2).
- D-36 "plan 14" → "plan 14a"; D-43 "by plan 14" → "by plans 14a/14b"
  (14a owns the D-43 `AGENTS.md` amendment, shared with 14b).
- README contract-freeze para: `SignInGateContext` → `SignInGateContextValue`
  (04 frozen type); wave-2b stub text `updateTag` → `invalidateThreads` (06).
- 01 `check:redteam` target and Playwright discovery trees (above).
- Remaining bare "plan 14"/original-filename mentions are historical (R5
  register row, README split note) and intentionally kept.

Deliberately skipped: nothing else — every remaining handoff line targets
files outside pf-dec ownership and is left for its pass-2 owner (several
already restated in `handoff2-pf-dec.md` where pass-1 handoffs conflict).

## pf-read2

Pass 2 over handoff-pf-dec/schema/svc/ship/write/read against 00-decisions (R1–R15) and pf-common. Owned files: 04, 06, 07, 08. Most pass-1 applications re-verified in place; edits below are pass-2 deltas. Persisting/new cross-file needs are in handoff2-pf-read.md.

Applied in owned files (pass 2 edits):

- handoff-pf-ship → 04 `FeedCard.visibleStitches ≤90 words` (R2): renamed `FeedCard` slice field `stitches` → `visibleStitches: FeedCardStitch[]` in 04 (type + semantics), matching 14a/14b's landed spelling; 06's `visibleStitches` reference now unambiguous.
- handoff-pf-ship → 06 `fetchSentInvites()` owner (E23) + 14a Consumes method list: added `fetchSentInvites(): Promise<{threadId, penName}[]>` to 04 paged reads (+ conformance row) and 06 `getSentInvites(viewer)` loader + read-actions wrapper, sharing rows with `getMeData.sentInvites`.
- handoff-pf-ship → 07 wrappers in `src/data/read-actions.ts` (E2) + 14a import path `@/data/read-actions`: moved 07's `search`/`suggestTags` wrappers from `src/lib/search/search-actions.ts` into 06-owned `src/data/read-actions.ts` (07 owns those exports); 06/07 Owns, 07 transport + step 5 updated. Separate file deleted from the plan.
- handoff-pf-schema → 06/08 definer GUC discipline (E21/S1): named plan 03's `setWriterGuc(tx, sessionTokenHash)` explicitly in 06 transaction rule and 08 your-move (was generic "plan-03 helper").
- handoff-pf-svc → 06/09 no-rank selection: added `rank_band` to 06's never-select list (07-only internal ordering input, never serialised).

Applied in pass 1, re-verified present pass 2 (no further edit):

- handoff-pf-dec → 06 `src/lib/time.ts` owned by 02a: 04/06/08 all import from 02a, no re-ownership, no copies.
- handoff-pf-schema → 06 signed-out skips definers, `my_hand` lookup-only, `keptByMe` overlay, read-time bucket ageing, `deleted_at` mark exclusion; 08 `my_active_threads()` session-token-bound. All present.
- handoff-pf-svc → 04 sweep/`invalid-hand-mark`, no `keepCount`, minimal `SearchResults`, no bulk `publicStatsSnapshot`/`rank`, method×arm matrix incl. `setHandMark`; 06 read-actions transport, bounded slice, visibility predicate once, current-minute withholding, salted HMAC order, `cacheLife` + read-your-own-writes, `getMyStats` null-anon; 07 POST/no-store, one-transaction 300 ms budget, min term, clamp ≤50, pre-scoring block filter, frozen `rank_band` ordering, scoped `suggestTags`; 08 bucket on all kinds + your-move + `unreadCount`, invited-actor rule, own-`stitchId`-only quotes. All present.
- handoff-pf-ship → 04 `Me.spoolByUnit` + `wordsUsedToday` compat, `YourMoveHead`/`InviteCandidate` shapes, `SignInGateContextValue`/`useSignInGate`, nullable `MyStats.anonymousStitches`; 06 predicate on all three feeds via `opener_hand_id`, offset cursor, `my_spool()`-only spool reads; 07 limit default 20/clamp 50; 08 cursor = last delivered `(created_at, id)`, `colorSeq: number | null` on `BellRow`. All present.
- handoff-pf-write → 04 `claimPenName({…, ageAttestation, turnstileToken})` + `checkPenNameAvailability(penName, turnstileToken)` locked to 03, char-title cap `LIMITS.title = {word: 6, char: 30}` in `script-limits.ts`, `invalid-hand-mark` code+copy; 06 `my_spool()` projection + salted ordering; 07 `search-ip` bucket 60/min/IP + clamp 50; 08 poll `limit` clamp [1,100] over minute-truncated rows. All present. (`invalid-pen-name` is a pre-existing app code with sign-in copy already; 04 gains exactly the three D-13 codes.)

Rejected, with reasons:

- handoff-pf-svc + handoff-pf-write → "06 owns `src/lib/time.ts`" (incl. `hourBucket` in 06): rejected — 02a owns the file per D-37 and its §Owns (`truncateToMinute`, `isMinuteTruncated`); 04/06/08 already import it. 05's contrary sentence is in handoff2-pf-read.md.
- handoff-pf-ship → 04 claim input `ageAttested`: rejected — owning plan 03 locks `ageAttestation` (literal `true`); 04 already matches 03 verbatim. 14b's stale `ageAttested` is in handoff2-pf-read.md.
- 14a prose `wordsLeftToday(unit)` / `stitchWordLimit(threadId, unit)`: rejected as owner spellings — 04 froze `spoolLeftToday(me, unit)`, `wordsLeftToday(me)`, `stitchWordLimit(thread, me, unit)` matching shipped `src/domain/rules.ts`; keeping 04 forms so existing callers compile. Reword requested in handoff2-pf-read.md.
- handoff-pf-read (pass 1) poll-bucket option: rejected again — 08 has no poll bucket by design (S19 = clamp only); 03's "search/poll rows" sentence fix is in handoff2-pf-read.md.

Cross-check (pass 2): definer inventory vs 02b (`my_spool()`, `my_timezone()`, lookup-only `my_hand(thread_id)`, `my_anonymous_stitches()`, `my_active_threads()`) matches; tables/columns vs 02a (`threads.opener_hand_id`, `stitches.display_pen_name`, `thread_blocks`, `daily_spool`, `public_stats_snapshots`, `keeps`/`invites`/`read_markers`) match; bucket names vs 03 `RATE_LIMITS` (`availability-session`, `availability-ip`, `search-ip`) match; error codes vs D-13 match; no stale unsplit "plan 02"/"plan 14" references remain in owned files; `FEED_ORDER_SECRET` is the only owned env name and 01 still does not declare it (handoff2-pf-read.md).

## pf-write2

Owned files: 03-auth-penname-passkey.md, 05-write-paths.md. Pass-2 job: apply every pass-1 handoff line targeting 03/05; conflicts resolved by 00-decisions (D-04/D-07/D-08/D-15/D-23/D-24/D-30/D-39) and R1–R14, then by the owning plan's landed spelling (02a/02b/04/06/12/13), then minimal-data/strongest-anonymity. New cross-file needs: handoff2-pf-write.md.

handoff-pf-dec.md:
- `src/lib/time.ts` owned by 02a, plans 05/08 import likewise — APPLIED in 03 Consumes + 05 Depends/Consumes (was "plan 06 owns"; now 02a §Owns with `truncateToMinute`/`isMinuteTruncated`). The 06-file half targets 06, not owned here.
- Renumber plan references (03/15/16/17 line; 14→14a contract, 14b surfaces; 02→02a/02b) — APPLIED in 03 (dialog UI ×3 → 14b, `signOutEverywhere` client wipe → 14a, `setTimezone` consumer → 14b, continue-page honoured-by → 13/14b) and 05 (HTTP-client derivation + signed-out language state → 14a). No bare "plan 02"/"plan 14" remains in owned files (grep-verified); 02a/02b refs were already correct after pass 1.

handoff-pf-read.md:
- 14b rename `ageAttested` → `ageAttestation` — NO OWNED-FILE CHANGE (targets 14b); verified 03 already locks literal-`true` `ageAttestation` and 04 matches verbatim. No `ageAttested` input remains in 03/05 (`ageAttestedAt` in 05's export shape is the column field, correct).
- 03 §Owns "search/poll rows enforced by 07/08" vs no poll bucket — APPLIED: "poll" deleted; sentence now states plan 08's poll deliberately has no bucket row (`limit` clamp ≤100 only, S19). Did not invent a `poll-*` bucket (08's design is clamp-only; pf-read's second option rejected for the same reason pf-read recorded).
- 05 `src/lib/time.ts` owned by 02a not 06 — APPLIED (same edit as pf-dec line).
- (01 `FEED_ORDER_SECRET`, 17 hidden-opening case, 00 D-25 seed-writers lines — no 03/05 surface; 05 already strikes seed writers server-side.)

handoff-pf-schema.md:
- 03 store sha256 hex in `session.token` — APPLIED: explicit sentence added to the `setWriterGuc` exposure (02a/02b convention; raw token never reaches SQL).
- 03 `set_config(…, true)` inside `sql.begin`, SET LOCAL only — ALREADY APPLIED pass 1, verified unchanged.
- 03 claim calls `restricted.create_writer_profile(...)` with 16+ attestation — APPLIED as drift fix: pass-1's invented `claim_writer_profile(…, ageAttestedAt)` replaced with 02b #10's exact `create_writer_profile(penName, skeleton, timezone, readLanguages, termsVersion)`; the definer stamps `age_attested_at` itself, gated by 03's literal-`true` `ageAttestation` check (R6). 04's stale `claim_writer_profile` naming → handoff2.
- 03 audited monthly `setTimezone`; availability session auth + Turnstile + numbered buckets — ALREADY APPLIED pass 1, verified.
- 05 publish order thread lock → `find_stitch_by_mutation` replay → hand/spool/insert — ALREADY APPLIED pass 1 (steps 1–2, 4–6); tightened step 2 to name 02b #3's `(stitch_id, thread_id)` return.
- 05 `openThread` checks mutation id before creating thread + sets `threads.opener_hand_id` — ALREADY APPLIED pass 1.
- 05 `get_or_create_hand` only under thread lock — ALREADY APPLIED pass 1 (step 4; now also captures returned hand id for step 10).
- 05 replace `thread_recipients`/`named_participants` with `fanout_stitch_notifications(...)`, keep `threads.keep_count ±1` in `toggleKeep` — APPLIED as drift fix: pass-1's 7-arg invented fanout signature `(threadId, kind, stitchId, actorPenName, stitchLead, threadLabel, colorSeq)` replaced with 02b #4's exact `(stitchId, actorHandId, colorSeq)` (actor pen name derived in SQL); app stamps `stitch_lead`/`thread_label` same-tx by `stitch_id` (no writer ids in app memory). `toggleKeep ±1` already applied pass 1. Knotted-mode gap in 02b #4 → handoff2.
- 05 `deleteAccount` calls `restricted.tombstone_self()`, R7 table list — APPLIED as drift fix: pass-1's invented `delete_my_restricted_rows()` + app-side tombstone UPDATE (columns app_runtime has no grant on) replaced with `tombstone_self()` for restricted purge + profile tombstone + user email scrub; app retains only granted-column counter zeroing. 02b #14 must be extended to the full D-07 list → handoff2.
- 05 import `truncateToMinute` from `src/lib/time.ts`, delete local copy — ALREADY APPLIED pass 1; owner corrected to 02a (above).
- 05 update `last_signature` in publish tx — ALREADY APPLIED pass 1 (step 9).

handoff-pf-ship.md (03 lines):
- Availability signed-in + Turnstile, 10/day session + IP/64, uniform timing; claim retries — ALREADY APPLIED pass 1 with separate `claim-session`/`claim-ip` buckets at identical 10/day numbers (choice recorded: pf-read locked bucket names to 03 as-is; "same bucket" read as same numbers/padding, not shared counters).
- Claim input gains `ageAttested: true` — REJECTED spelling: kept `ageAttestation` (literal `true`). Reason: pf-read pass-1 froze 04's contract verbatim to 03's owned Server Action; ship's spelling is the stale one pf-read already flagged in 14b. Storage `age_attested_at` + no region already applied pass 1.
- Limiter table incl. publish/invite/report/search numbers; export `verifyTurnstile` — ALREADY APPLIED pass 1.
- Fake mailer behind `MAIL_TRANSPORT=fake` — APPLIED as drift fix: factory now selects fake iff `MAIL_TRANSPORT==="fake"` (was NODE_ENV-based selection), production+fake still throws. 01 does not yet declare the env name → handoff2.
- `setTimezone`, `signOutEverywhere` + listing, `after()` send/log/count + same-shape suppressed write, ban re-read — ALREADY APPLIED pass 1; clarified `after()` scheduling owner (03 schedules in `core.ts`, 12 does send+log on invocation) → 12 alignment in handoff2.
- Closing section: 03's "plan 14" references renumber — APPLIED (see pf-dec line).

handoff-pf-ship.md (05 lines):
- Publish order / `toggleKeep` ±1 / `last_signature` / session-token GUC tx-local — ALREADY APPLIED pass 1.
- Deletion per R7 full list, pen name retired forever — APPLIED via the `tombstone_self()` restructure (above).
- Export GET route, recent-auth, `no-store` — ALREADY APPLIED pass 1, verified.
- Invite silent-success all outcomes, no free-text field, pending from existing columns — ALREADY APPLIED pass 1; pending definition tightened to 02a's (`accepted_at IS NULL` AND <7 days) this pass.
- Follow shares 06 visibility predicate; rate buckets per 03 — ALREADY APPLIED pass 1.
- Post-commit `updateTag` + `invalidateThreads` call sites — APPLIED as clarification: 05 keeps calling 06's `invalidateThreads`/`invalidateWriter` helpers, which wrap `updateTag('thread:<id>')`/`updateTag('writer:<pen>')` internally (06 owns `invalidate.ts`); no direct `updateTag` call sites added to 05 (owning-plan spelling wins).

handoff-pf-svc.md (03 lines):
- Bucket table with numbered buckets incl. stitches/day, pre-tx actions/min, opens/day, reports 20/day, search — ALREADY APPLIED pass 1; numbers re-verified against 05's enforcement points this pass.
- `verifyTurnstile` plain fetch + claim-time-only trial publish — ALREADY APPLIED pass 1.
- Availability session + Turnstile + buckets + uniform timing — ALREADY APPLIED pass 1.
- `after()` in 12; 03 owns banned-vs-normal timing test + lockout residual — APPLIED: test renamed to banned-vs-normal (suppressed-vs-valid) with S20 ownership noted; D-23 lockout residual sentence added to Step 4.
- Extend `mailer-contract.ts` with `sendOwnerRevealAlert({to, stitchId, moderatorId, at})`, `sendPasskeyNotice({to, kind})`, export `canonicalEmail` — APPLIED: contract now carries all three (plus `sendMagicLink`); `sendPasskeyNotice` kinds locked to 12's template spelling `"added" | "removed"` (pass-1's `"enrolled" | "deleted"` withdrawn — 12 owns templates); `canonicalEmail` export named explicitly. 12's `Promise<void>` consumption → handoff2.
- Monthly audited `setTimezone` via 13 `audit()`; `signOutEverywhere` + listing; passkey notices via 12; 16+ attestation, no region; preview runtime-only + fake mailer — ALREADY APPLIED pass 1 except fake-mailer selection (applied above).

handoff-pf-svc.md (05 lines):
- Stop live writer `kept_count`; `threads.keep_count ±1` only — ALREADY APPLIED pass 1.
- Emit `thread_opened`/`stitch_published`/`thread_knotted` via 13 `trackAggregate` with `countBucket(n)`, maintain `last_signature` — APPLIED as drift fix: pass-1's inline `w1/w2/w3`+`c1/c2` mapping (edges diverging from 13) replaced with 13's exported `countBucket(units)` (13 owns mapper + edges; char graphemes pass through same edges). `last_signature` already pass 1.
- Deletion R7 + invalidation inside action + same-email/pen-retired — APPLIED via `tombstone_self()` restructure.
- `mark_hides` dropped v1 — ALREADY APPLIED pass 1.
- Invite silent-success, no free-text, follow predicate; buckets from 03 — ALREADY APPLIED pass 1 (pending tightened, above).

handoff-pf-write.md (own pass-1 handoffs to other files): no lines target 03/05. Cross-check REJECTED/WITHDREW pass-1 invented spellings in owned files where owning plans landed differently: `claim_writer_profile` → `create_writer_profile` (02b #10), `debit_spool` definer → `my_timezone()` + D-39 conditional upsert (02b inventory has no spool definer), `delete_my_restricted_rows()` → `tombstone_self()` (02b #14), 7-arg fanout → 02b #4 3-arg, passkey kinds `"enrolled"|"deleted"` → `"added"|"removed"` (12), inline count-bucket mapping → 13 `countBucket`. New drift found in owned files and fixed: `reports.reason_code = NULL` violated 02a NOT NULL → server-set `'unspecified'` (10 ratifies, handoff2); invite pending now matches 02a's `accepted_at IS NULL` definition; export grants now ask for own-row email SELECT (02b gap, handoff2).

Cross-check (pass 2): function names vs 02b (`create_writer_profile`, `find_stitch_by_mutation`, `get_or_create_hand`, `my_hand`, `my_spool`, `my_timezone`, `fanout_stitch_notifications`, `tombstone_self`) match; env names vs 01 (`TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` match; `MAIL_TRANSPORT` consumed by 03/16 but undeclared in 01 → handoff2); table/column names vs 02a (`daily_spool.units_used`, `reports.reason_code` NOT NULL, `invites.accepted_at`, `notifications.stitch_lead/thread_label/color_seq`) match; error codes vs D-13/04 unchanged (`invalid-pen-name`, `rate-limited`, `not-allowed`, `no-words`, `too-long`); claim field `ageAttestation` matches 03/04 locked spelling; plan numbers 02a/02b/14a/14b consistent, no bare split-plan references in owned files.

## pf-ship2

Owned files revised: 14a-ui-http-client.md, 14b-ui-surfaces.md, 15-product-gates.md, 16-deployment-previews.md, 17-redteam-hardening.md. Pass-1 handoff lines applied or rejected per source file; sibling pass-2 handoff2 lines targeting owned files applied where noted. No new cross-file needs found, so handoff2-pf-ship.md was not created.

handoff-pf-dec.md (lines targeting owned files):
- `16-deployment-previews.md` legal runbook (D-48) + preview matrix (D-44/R14) + founder inserts `restricted.reveal_hmac_key` — APPLIED: runbook/replay already landed pass 1; this pass named `legal_hold_at` (02b column, 05 abort check), added the founder key-row insert to the production migrate precondition, removed the dangling reveal-secret env phrase, and stated preview branches carry no key row (reveal unavailable there).
- `17-redteam-hardening.md` wire `check:redteam` into CI (D-49), R10 accepted record, D-49 case list — VERIFIED already applied pass 1 (authorised CI step in Owns/Test plan; case 4 R10 + case 16 register; S1 case 5, S9/S10 case 3, S4 case 6, S17 case 8, S21 case 10, ban latency case 11, rank/keepCount scans cases 1–2).
- Renumber references to split plans (15/16/17 → 14a/14b, 02a/02b) — APPLIED: grep-verified clean for bare `plan 14`/`plan 02`; residual `(02 handoff)`, `(02/01 handoff)`, `02/05 handoffs` rewritten to 02b spellings in 16/17.

handoff-pf-read.md:
- `14b-ui-surfaces.md` rename `ageAttested: true` → `ageAttestation: true` — APPLIED (+ added missing `turnstileToken` to the `claimPenName({...})` call and literal-`true` note per 03/04; same rename in 15 Consumes).
- `17-redteam-hardening.md` add E5 direct-read case — APPLIED: case 4 now asserts hidden-opening `fetchThread`/`/t/<id>` not-found with no text, and hidden non-opening stitch absent with `lastSnippet` from last visible stitch.

handoff-pf-schema.md:
- `16-deployment-previews.md` PITR replay mirrors R7 via `status='deleted'` tombstones/`tombstone_self()` + founder key-row insert — APPLIED: replay verified against D-07 list (pass 1) and now explicitly mirrors `tombstone_self()` (02b) effects; key-row insert added (above).

handoff-pf-svc.md:
- 14a/14b line (renumber, per-account drafts + wipe, search POST + dialog clear, per-profile stats patch, bell poll cursor) — VERIFIED already applied pass 1; APPLIED additions: explicit `signOutEverywhere()`-response wipe trigger in 14a, and `analytics-absence.spec.ts` (zero PostHog/Sentry client beacons on compose/search/sign-in, S22/S36 cross-ref to 13) in 14b Test plan.
- 14a/14b F18 single-stitch slips neutral ink — PARTIALLY REJECTED: payload fact applied (14b states slip payload carries no colour, 11 owns payload); rendering change rejected per binding R2 "preserve the current card UI" (17 case 16 register already defers neutral-ink rendering). Conflict resolved for R2; recorded here as the choice.
- `16-deployment-previews.md` line (preview runtime-only + CI migrations + distinct secrets + fake mailer R14/S3, migrate-then-promote E34, PITR replay S15, legal runbook S30, `seed-fixtures.ts` E43, founder regions R12) — VERIFIED already applied pass 1; drift fixes this pass: `POSTHOG_HOST` spelling, reveal DB row, `MAIL_TRANSPORT=fake`.
- `17-redteam-hardening.md` line (observer, your-move/unread, availability rate, scans, reveal GUC/cap/alert, blocked-text accepted, strokes-null, shared-device, passkey, ban latency, retention purges, health shaping, scrubber, launch gate) — VERIFIED pass 1 except two gaps APPLIED now: successful-reveal founder-alert assertion (case 5, R11) and retention purges for rate windows 48h / `job_runs` 90d / reporter-id 90d (case 13, D-48; `email_log` 30d already present).

handoff-pf-write.md:
- `14a` wipe on `signOutEverywhere` + identity change (S17/S21/P9) — APPLIED (explicit response trigger; draft keying by account hash already pass 1).
- `14a` sign-in copy for `rate-limited` + `invalid-pen-name`, 16+ control — REJECTED as a 14a copy edit: copy tables are 04's per R1 (14a consumes, never adds). Consumption applied in 14b (error enumeration now includes `invalid-pen-name`); 16+ checkbox already in 14b (field renamed above).
- `16-deployment-previews.md` fake mailer + runtime-only URL (R14), legal holds override deletion (S30) — APPLIED with owner-landed spelling (see Conflicts: `MAIL_TRANSPORT=fake`).
- `17-redteam-hardening.md` GUC-spoof + pool-contamination (case 5), availability enumeration (case 6), `keepCount` scan — VERIFIED already applied pass 1, no edit.

handoff-pf-ship.md (pass 1, own): no line targets 14a/14b/15/16/17 (all target 00/01/02/03/04/05/06/07/08/09/10/11/12/13/README); its contract statements were used as cross-check sources only.

Sibling handoff2 lines targeting owned files — APPLIED: handoff2-pf-dec (`16` `POSTHOG_HOST` rename + reveal phrase deletion; `17` explicit `analytics-payload.test.ts` invocation in `run-redteam.sh` Test plan), handoff2-pf-read (`14a` spool helpers to 04 signatures; `14a` `fetchNotificationsPage` clarified as client method over poll cursor, removed from read-actions list; `14b`/`17` duplicates of pass-1 lines above).

Name-drift fixes (owning plan spelling wins): `ageAttestation` (03/04) in 14b/15; `FeedCard.stitches` + full 04 shape + `cardSliceCount` budget replacing invented `visibleStitches` (14a Consumes, 14b rendering + test); `YourMoveHead.actorPenName: string | null`, `colorSeq: number` (04, vs `BellRow` nullable in 08) in 14a; `fetchSeed` returns `{word, gloss}` mapped to snapshot `seed`/`seedGloss` (04) in 14a; `publicStatsByPenName` client-internal cache replacing `publicStatsSnapshot` (04 P2 deletion) in 14a Exposes + test name; `getMeState()` added to 14a Consumes with initial `sentInvites` (06 Exposes); search wrappers owned by 07 in `src/lib/search/search-actions.ts`, re-exported by 06 `read-actions.ts` (14a Depends/Consumes, 14b `suggestTags`); no client search `limit` sent, server default 20 clamp ≤50 (04 `search(query)` + 07) in 14b; spool helpers `spoolLeftToday(me, unit)` / `wordsLeftToday(me)` / `stitchWordLimit(thread, me, unit)` (04) in 14a; conformance rows `signOutEverywhere`/`getInviteCandidates`/`fetchSeed("en")`/`fetchNotificationsPage` cursor added to 14a Step 4 (04 matrix); `POSTHOG_HOST` = `https://us.i.posthog.com` (01/13) in 16 ×2; reveal cap named `restricted.reveal_limits.daily_cap` seeded 5 (02b/D-08) in 17 case 5.

Conflicts resolved: (1) Reveal env design (`REVEAL_DAILY_CAP`/`REVEAL_AUDIT_HMAC_KEY`, pf-svc) vs DB-row mechanism (pf-dec/02b/D-08) — followed D-08/02b; owned files carry no `REVEAL_*` env var (founder-inserted `restricted.reveal_hmac_key` row, `reveal_limits.daily_cap`). (2) `MAIL_TRANSPORT`: initial cross-check found no owner declaration and removed the env name from 16; sibling handoff2 files plus live 01/03 text then showed `MAIL_TRANSPORT` declared by 01 and honored by 03's factory (`fake` iff `MAIL_TRANSPORT==="fake"`) — owning-plan-as-landed wins, so `MAIL_TRANSPORT=fake` was restored in 16 (Depends/Consumes/preview bullet). The production-guard interaction (`NODE_ENV=production` + fake throws, 03) is already filed to 03 in handoff2-pf-dec; 16 only sets the preview env. (3) `truncateToMinute` owner 06 (pf-write assumption) vs 02a (pf-dec/pf-read/D-37) — owned files claim no ownership; verified silent, no edit. (4) F18 rendering — see pf-svc line above (R2 wins).

## pf-schema2

Owned files revised: 02a-schema-tables.md, 02b-schema-restricted.md. Every pass-1 `handoff-*.md` was read; only lines targeting 02a/02b were applied here (lines targeting other files are the owning workers' pass-2 jobs). New cross-file needs found by cross-checking are in handoff2-pf-schema.md.

Applied:

- pf-dec → 06 (`src/lib/time.ts` owned by 02a; 13's `hourBucket` joins the same file, one owner) — applied in 02a §Owns: `truncateToMinute` + `isMinuteTruncated` + new `hourBucket(input: Date): Date` declared there; plan 06 must not re-own.
- pf-dec → 16 (founder inserts `restricted.reveal_hmac_key` after first migrate) — kept: already 02b §Exposes founder step; restated in #15 (key row, never env).
- pf-dec → 10 reveal env removal (02b side) — applied in 02b #15: cap is `restricted.reveal_limits.daily_cap` (seeded 5, in SQL), audit `hmac_pair` computed in SQL from the key row; the strings `REVEAL_DAILY_CAP`/`REVEAL_AUDIT_HMAC_KEY` appear in 02b only as rejected designs. 10's own text is handoff2.
- pf-dec → renumber schema refs 02a (tables) vs 02b (restricted/definers/grants) — applied: sweep shows no stale `plan 02`/`02-schema`/`14-ui` reference in either owned file.
- pf-read → 05 ownership note (`src/lib/time.ts` is 02a's, not 06's) — applied: 02a §Owns is the single declaration; 05's stale attribution forwarded in handoff2.
- pf-ship → 02 (email_log no `user_id`; explicit FK `onDelete` incl. deletion tables; `signature='named'` iff pen name present; minute CHECKs; per-unit CHECKs; title cap; `opener_hand_id`; reports/moderation columns) — applied: all were pass-1 present and kept; edited `reports.reason_code` NOT NULL → NULL (05 inserts NULL in v1), `moderation_actions` action CHECK `unhide` → `unhide_stitch`/`unhide_thread` (10's exact names) and `reason_internal` cap 1000 → 500 (10's cap), title CHECK glossed as 120-codepoint backstop under 04's `LIMITS.title {word: 6, char: 30}` enforced by 05; added FK `writer_profiles.current_hand_mark_id` ON DELETE SET NULL (was unstated).
- pf-ship → 02 grants (role/status definer-only, `hidden_at` moderator-only, `audit_log` INSERT-only, spool via `my_spool()`, `timezone` no general SELECT) — applied with edits: `user` row gained INSERT + UPDATE(`email`, `name`) (05 deletion scrub; pass-1 matrix had no `user` write grant at all), `daily_spool` direct INSERT/UPDATE revoked (writes only via new `debit_spool`), `reports` app UPDATE trimmed to (`reporter_id`) only, `writer_profiles` never-grant list spelled out (`role`/`status`/`pen_name`/`legal_hold_at`), EXECUTE grants rewritten as a named per-function list.
- pf-ship → 02 definers (session-token GUC + SQL recent-auth + SET LOCAL; count-only fan-outs; `find_stitch_by_mutation`; reveal HMAC; `my_spool` caller-only) — applied: kept all; reveal secret naming as an env var REJECTED (see Rejected); fan-out signature replaced with 05's 7-argument form (pf-ship line itself only required count-only returns, which hold).
- pf-svc → 02 (`email_log` as 12's spec; reports/moderation exactly-one CHECK; grant matrix; minute CHECKs on all stored timestamps; `public_stats_at(boundary, afterUserId, limit)`; `notify_writer_of_hide(stitchId)`; session-bound reveal; deletion FK/signature CHECK/tombstone list; `age_attested_at` semantics) — applied: email_log/reports/grants/minute CHECKs kept from pass 1 (with the pf-ship edits above; auth `expires_at` explicitly excluded from minute CHECKs — deadlines, not event times); **added** `public_stats_at` as #12 (event-time `< boundary`, keyset paging, public joins only, returns `(user_id, threads_stitched, kept_count)`) and `notify_writer_of_hide` as #16 (moderator-only, recipient resolved from `author_links` in SQL; 10 must also pass `thread_label` — handoff2); tombstone column list expanded to the full D-07 set in #17; `age_attested_at` nullable-with-CHECK (below).
- pf-write → 02b definers (GUC-derived caller, no `app.writer_id`/`app.recent_auth`; `claim_writer_profile(penName, skeleton, timezone, readLanguages, termsVersion, ageAttestedAt)`; `find_stitch_by_mutation(mutationId)`; `debit_spool(unit, units)` local date from stored tz in SQL; `fanout_stitch_notifications(threadId, kind, stitchId, actorPenName, stitchLead, threadLabel, colorSeq)` count-only; `my_spool()` caller rows; lookup-only `my_hand`; publish-only `get_or_create_hand`; no `thread_recipients`/`named_participants`) — applied except `delete_my_restricted_rows()` (see Rejected): signature list now matches 05's calls verbatim — `claim_writer_profile` six-arg (#10, renamed from pass-1 `create_writer_profile`; `tz_changed_at = NULL`, attestation minute-truncated in SQL), `debit_spool` (#11, tz-local date in SQL, word 100/char 300 mirrored from 04 `LIMITS`, raises `23514` on exhaustion → 05 maps to `no-words`), fan-out (#4) adopts 05's precomputed lead/label/colour parameters. E35 enumeration + named EXECUTE grant list present.
- pf-write → 02b columns (`threads.opener_hand_id`; `reports` superset with exactly-one CHECK + open partial uniques; `invites.created_at`; `writer_profiles.timezone`/`terms_version`/`age_attested_at`/`tz_changed_at` nullable + new `legal_hold_at`; `user.name` nullable; `notifications.read_at` + invited nullables) — applied: `opener_hand_id`/`invites.created_at` already present; `reason_code` made NULL (above); all four writer columns now explicitly NULL-able with `age_attested_at` guarded by CHECK `(age_attested_at IS NOT NULL OR status='deleted')` (tombstone nulls it per 05 step i, live writers always carry it); `legal_hold_at` added (founder-SQL only, no app UPDATE grant; 05 pre-check + `tombstone_self()` both abort while set); `user.name` NULL-able in 02a auth paragraph; `notifications.read_at` added plus `kind` CHECK incl. new `moderation`, invited-row nullables (`stitch_id`, `stitch_lead`, `color_seq`) stated. Also added `keeps.created_at` (not in the handoff wording but required by its own boundary rule: 09's event-time `kept_count`/`public_stats_at` cutoff and rank buckets read keep timestamps; 05 `toggleKeep` insert forwarded in handoff2).
- pf-write → 02b minute CHECKs / D-05 iff CHECK / explicit FK actions (no cascade from `writer_profiles.user_id`) / passkey tables / `email_log` without `user_id` — applied: CHECK list extended to `keeps.created_at`, `notifications.read_at`, `writer_profiles.legal_hold_at` (auth `created_at`/`updated_at` enumerated, `expires_at` excluded with reason); D-05 extended CHECK kept (it is the iff form); FK actions spot-checked complete in 02a plus the new `current_hand_mark_id` SET NULL; passkey table kept; `email_log` kept and its key named as env `EMAIL_HMAC_KEY` (01 declares it; 12 consumes it).
- pf-write → 02b grant matrix vs 05's enumerated list (DELETEs; column UPDATEs incl. `user(email, name)`, `notifications.actor_pen_name`, `reports.reporter_id`; spool reads only via `my_spool()`; `audit_log` INSERT-only; role/status definer-only) — applied: §Grants deletion-support paragraph now enumerates 05's exact DELETE/UPDATE set and the matrix covers it, incl. the new `UPDATE "user"(email, name)` grant and `notifications(read_at)`; tombstone-column UPDATEs are deliberately *not* direct grants — they go through #17 (see Rejected).
- Cross-check drift fixes (owning-plan spellings): function names now match 03/04/05/09/10 call sites (`claim_writer_profile`, 7-arg `fanout_stitch_notifications`, `debit_spool`, `public_stats_at`, `notify_writer_of_hide`, `tombstone_self`); env names: `EMAIL_HMAC_KEY` (01) named in 02a, reveal key correctly *not* an env var; table/column names: `legal_hold_at`, `keeps.created_at`, `notifications.read_at`, `hmac_pair` (D-08 spelling kept over 10's `pair_hmac` — handoff2), moderation action names from 10; error codes: no app error-code surface in schema plans except SQLSTATEs (`42501` unset GUC, `23514` spool exhaustion) — `invalid-hand-mark` stays 04/11's, correctly absent here; plan numbers: no stale 02/14 references in owned files. Also fixed 02b #15's stray `S37` citation → `S11`, and 02a's scrubbed-email format aligned to 05's exact `'deleted-' || sanitisedUserId || '@deleted.invalid'` (was `deleted+<user_id>@invalid`).

Rejected / diverged, with reasons:

- pf-write `delete_my_restricted_rows()` — rejected as a separate definer. D-04 names `tombstone_self()` the deletion core and 02b #17 already deletes `author_links`+`hand_links`; #17 was expanded to do the whole tombstone (all personal columns + counters + `legal_hold_at` abort) so 05's step (f) and manual step (i) collapse into one call (forwarded in handoff2). Granting direct `status`/`pen_name` UPDATEs for 05's manual tombstone instead would break the S2 definer-only rule — stronger-anonymity option chosen.
- pf-ship "name the reveal secret + its env var" (and pf-svc's `REVEAL_AUDIT_HMAC_KEY`/`REVEAL_DAILY_CAP` env design) — rejected per binding D-08/R11 as amended by pf-dec: cap lives in `restricted.reveal_limits.daily_cap` (seeded 5), HMAC key in founder-inserted `restricted.reveal_hmac_key` row; 01-foundation already declares no such env vars. The only HMAC env var in this schema is `email_log`'s `EMAIL_HMAC_KEY`.
- D-04's "exactly 14 functions" vs pf-write `debit_spool` + pf-svc `public_stats_at`/`notify_writer_of_hide` — conflict recorded: D-04 wins on names/mechanism where a mechanism already existed (`tombstone_self`, `fanout` count-only, `create_writer_profile` label yielded to 03/04's locked `claim_writer_profile` — D-04 itself defers binding signatures to 02b), but the three additions were accepted because each consumer's transaction is unimplementable without SQL-side resolution (09's chunked event-time computation, 10/D-31's hide notification whose recipient lives only in `restricted.author_links`, 05's spool debit with tz kept out of app memory). Inventory is now 17; the D-04 amendment is forwarded in handoff2-pf-schema.md (`00-decisions.md` line). `notify_writer_of_hide`'s `kind='moderation'` row is the similarly-recorded choice for 10's unspecified notification kind (null actor/lead/colour = minimal stored data).


## pf-svc2

Owned files revised: 09-jobs-seed-stats-rank.md, 10-moderation-safety-stewards.md, 11-handmarks-share.md, 12-email-resend.md, 13-observability-analytics.md. New cross-file need in handoff2-pf-svc.md (D-04 count).

Applied (handoff source in brackets):

- [pf-dec] 10 reveal env design removed: `REVEAL_DAILY_CAP` (default 20) and `REVEAL_AUDIT_HMAC_KEY` deleted everywhere (Depends, Exposes, Steps, Test); daily cap now `restricted.reveal_limits.daily_cap` seeded 5 enforced inside `restricted.moderator_reveal`; audit `hmac_pair` computed in SQL from founder-inserted `restricted.reveal_hmac_key` row, never env. App-side reason gate (required, ≤280 chars, stitch-text substring rejection) kept above the SQL 500-char cap. Test cap case now 6th reveal at seeded 5 denied. `FOUNDER_ALERT_EMAIL` kept (01 declares it).
- [pf-dec] 10 legal pages confirmed owned (`legal-content.ts`, privacy/terms routes, founder/counsel text) and completed to D-47/D-48: privacy copy gained vendor-access disclosure (PostHog/Sentry hour-bucketed aggregates + scrubbed codes only) and block's accepted meaning; safety copy already carries R6 verbatim "writers here are 16 or older." and R10 block semantics. [also pf-ship/pf-write 10 lines: same copy duties — already present, verified]
- [pf-dec + pf-schema + pf-write] 09 retention confirmed per D-48: `rate_limit_windows` 48h (now named by table), `email_log` 30d, `job_runs` 90d, dismissed/actioned reporter purge 90d (S28), `audit_log` never purged v1.
- [pf-read + pf-dec] `src/lib/time.ts` ownership corrected 06 → 02a in 09 and 13 (11/12 now cite 02a-owned helper); 13 consumes `truncateToMinute`/`hourBucket` from the 02a module with no copy/re-own. 02a pass-2 confirmed `hourBucket` export added there.
- [pf-schema] 09 nightly `keptCount` consumption aligned to 02b's final definer `restricted.public_stats_at(boundary timestamptz, after_user_id text, lim int)` returning `(user_id, threads_stitched, kept_count)`, event-time `< boundary`, chunked 500 restart-from-beginning; `job_runs` counts only, no user-id cursor (S29) verified. [pf-ship/pf-write 09 lines: same duties — verified present]
- [pf-schema] 10: `moderator_reveal(stitch_id, reason)` session-bound/recent-auth/daily-capped in SQL with founder alert on every successful reveal (alert failure → 13 `captureServerError`, never undoes reveal); ban/unban/role now name `restricted.set_writer_status`/`restricted.set_writer_role` (S2/S13); queue/report/action columns respelled exactly as 02a (`reports` incl. `decided_at`, `reason_code` NOT NULL ≤32 with 10-owned v1 code `unspecified` ratified here — 05 pass-2 already inserts it; `moderation_actions` action enum incl. single `unhide`, target CHECKs, `reason_internal` ≤1000). [pf-ship 10 line: opening-hide both columns, `clearMarkPins` on mark hide, owner-only unhide/unban, bucket-only queue — verified present]
- [pf-schema] 11: `clearMarkPins(markId): Promise<string[]>` verified; clear nulls `strokes` verified; explicit "no `mark_hides` table in v1" sentence added. [pf-ship 11 line: OG route absent, actions.ts/service.ts split, `invalid-hand-mark` for all validation failures, day cap 10 + 30d prune — verified present from pass 1]
- [pf-schema] 12: `email_log` final shape respelled to 02a `email.ts` exactly (owner 02a, not 02b): `email_hmac`, no `user_id`, `attempts` CHECK ≥0 default 0, `(email_hmac, created_at desc)` index, 30d purge in 09.
- [pf-write] 12 mailer contract aligned to 03 owner: `sendMagicLink({to,url}): Promise<{sent: boolean}>`, `sendPasskeyNotice({to, kind: "added"|"removed"})` locked to 12's `passkey-added`/`passkey-removed` templates, `sendOwnerRevealAlert({to, stitchId, moderatorId, at}): Promise<void>` (03 pass-2 added it to the contract; fake mailer asserted in 10 tests). `after()` ownership picked per 03: core.ts schedules, mailer schedules nothing (Acceptance grep: no `after(` under `src/lib/email/**`); bucket recorded by 03 only on `sent:true`; suppressed path same-shape `status='suppressed'` row, `{sent:false}`. Deleted-email format aligned to 05/02a `'deleted-' || sanitisedUserId || '@deleted.invalid'`. [pf-ship 12 line: disposable list named source + monthly cadence, passkey/reveal templates — verified present]
- [pf-ship] 13 verified/applied: `captureServerError` code+name only never `message`, extended scrub keys, wholesale client drops on compose/search/auth incl. `/sign-in/continue` (S36), silent audit guard with `auditDropped` counter and no `console.error`; PostHog timestamps overridden to `hourBucket(now)`; public `/api/health` exactly `{ok, db}`, detail behind bearer. `countBucket(n)` kept as the single-arg mapper (05 pass-2 imports it; edges 1/2-10/11-25/26-50, top bucket open-ended) — see Rejected for the brief w/c variant.
- [pf-write2 handoff2] 12 deleted-email format + 10 `unspecified` ratification + 13 time-owner wording: all applied above.

Cross-check (pass 2) in owned files: env names vs 01 (`CRON_SECRET`, `EMAIL_HMAC_KEY`, `FOUNDER_ALERT_EMAIL`, `MODERATOR_DATABASE_URL`, `POSTHOG_API_KEY`/`POSTHOG_HOST` default `https://us.i.posthog.com`, `RESEND_WEBHOOK_SECRET`, `SENTRY_DSN` — all declared; no reveal env var remains); function names vs owners (`audit(db, entry)` 13, `trackAggregate`/`captureServerError` 13, `invalidateThreads`/`invalidateWriter` 06, `clearMarkPins`/`pruneHandMarkVersions(db)` 11, `set_writer_status`/`set_writer_role`/`moderator_reveal`/`public_stats_at`/`notify_writer_of_hide(stitch_id, thread_label)` 02b final pass-2 spellings); table/column names vs 02a (`email_log`, `reports`, `moderation_actions`, `hand_marks`, `rate_limit_windows`, `job_runs`, snapshots); error codes (`invalid-hand-mark`, `rate-limited`, `not-allowed`, `signed-out` — D-13/04 unchanged); plan numbers 02a/02b + 14a/14b consistent, tables credited to 02a and grants/definers to 02b in all Depends/Consumes sections. Concurrent pass-2 edits by pf-dec/pf-schema/pf-write/pf-ship were re-read at the end and owned files re-aligned to them (03 kinds `"added"|"removed"`, 05 `countBucket(units)` delegation, 02b 17-definer inventory, 02a `hourBucket`).

Rejected / superseded, with reasons:

- Pass-1 pf-svc reveal env design (`REVEAL_DAILY_CAP` default 20, `REVEAL_AUDIT_HMAC_KEY` env, `pair_hmac` name) — rejected per pf-dec handoff + D-08 + 02b implemented SQL mechanism (cap row seeded 5, `reveal_hmac_key` row, `hmac_pair` in SQL). Stricter ≤280 app reason gate kept as the only surviving piece.
- Pass-1/pf-svc handoff claim that 06 owns `src/lib/time.ts` — rejected: 02a owns it (02a §Owns, D-37, pf-read/pf-dec handoffs); 06/13/09 import only.
- Mid-pass variant `countBucket(unit, n)` with w1/w2/w3/c1/c2 edges (drafted from stale 05 text) — withdrawn within this pass when 05 pass-2 landed `countBucket(units)` delegating to 13's original edges; final 13 keeps single-arg `countBucket(n)` so producer and helper match.
- Direct-GROUP-BY snapshot variant drafted mid-pass — withdrawn when 02b pass-2 added `public_stats_at` (#12); final 09 consumes the definer. D-04's "exactly 14" count is now stale vs 02b's 17 — recorded in handoff2-pf-svc.md for the 00 owner (anonymity-strongest choice: definer-written hide notification + public-table-only snapshot definer, author id never reaches app code).
- E41 `not-allowed` hand-mark mapping — still rejected per binding R13 (unchanged from pass 1).

## pf-schema3

Owned files: `02a-schema-tables.md`, `02b-schema-restricted.md`. Pass-3 job: apply pass-2 (`handoff2-*.md`) lines targeting 02a/02b; conflicts resolved by 00-decisions (D-04/D-07/D-15/D-24/D-26/D-30/D-31/D-39) and R1–R14, then owning-plan landed spelling (03 claim call, 05 publish/deletion, 09/10 consumers as landed), then minimal-data/strongest-anonymity. Pass-2 owners had diverged (pf-schema2's 02b vs pf-write2/pf-svc2 consumers), so several pass-2 02b forms are reversed here with reasons. New needs appended to `handoff2-pf-schema.md`.

handoff2-pf-dec.md:
- `02a` §Owns `src/lib/time.ts` add `hourBucket` — ALREADY APPLIED (pass 2): `truncateToMinute`/`isMinuteTruncated`/`hourBucket` all declared in 02a §Owns, matching D-37. Verified, no edit.
- Lines to 16/13/03/05/17 — not owned files; no pf-schema3 edit. (Their 02b-side premises — `create_writer_profile` canonical, no `debit_spool` definer, 3-arg fanout — were acted on under handoff2-pf-write below; the 3-arg premise is incomplete for knotted rows, see fanout choice.)

handoff2-pf-read.md:
- No line targets 02a/02b (01 `FEED_ORDER_SECRET`, 00 D-25, 03, 05 time ownership, 14a, 14b, 17). Verified 02a's single `src/lib/time.ts` ownership declaration already satisfies the 05-attribution line's 02a side; 05's own sentence is 05's edit (already filed pass 2).

handoff2-pf-schema.md (pf-schema2's own pass-2 handoffs):
- Lines to 00/05/10/08/04/09/03 — not owned files, no pf-schema3 edit. Two premises REVERSED in 02b (see Choices): its D-04 amendment text (17 = D-04's 14 + `debit_spool`/`public_stats_at`/`notify_writer_of_hide`, `claim_writer_profile` rename, 7-arg fanout) is superseded by the pass-3 composition appended to that file; its "`claim_writer_profile` now matches 02b #10" statement for 03 is likewise reversed (03 landed `create_writer_profile`). 02a-side facts it asserted were verified present: `moderation` notification kind + `read_at`, `keeps.created_at`, `legal_hold_at`, auth minute CHECKs with `expires_at` excluded.

handoff2-pf-svc.md:
- `00-decisions.md` D-04 "exactly 14" → 17 — not an owned file; 02b inventory kept at 17 with corrected composition (Choices) and the amendment text corrected by append to `handoff2-pf-schema.md` (the file pf-svc2 noted as missing in pass 2 exists as pf-schema2's handoff2; pf-schema3 appends to it per brief).

handoff2-pf-write.md (every 02b/02a line):
- `02b` extend `tombstone_self()` to full D-07 list + scrub kept user row in definer — APPLIED: full personal-column list (incl. `terms_version`/`age_attested_at`/`tz_changed_at`, counters zeroed) was already #17's pass-2 text and is kept; pass 3 adds the user scrub inside #17 (`email='deleted-'||sanitisedUserId||'@deleted.invalid'`, `name=NULL`, truncated `updated_at`). Premise corrected: pass-2 grants *did* give `app_runtime` UPDATE(`email`,`name`); pass 3 revokes `email` (takeover primitive, see Choices) so the definer scrub is now the only path, matching plan 05's landed step (f). 02a's two scrub sentences updated to definer-owned.
- `02b` `fanout_stitch_notifications` knotted mode + confirm same-tx lead/label stamping — APPLIED: #4 is now one unified 5-arg definer `(thread_id, kind, stitch_id, actor_hand_id, color_seq)` covering `stitched` and `knotted` (recipients from `hand_links` in SQL both modes); app-side same-tx `stitch_lead`/`thread_label` stamping by `stitch_id` / `thread_id`+kind CONFIRMED acceptable (keeps `quoteLead`/`threadLabel` single-sourced in TS with 08's ports; touches no writer ids). 05's call-site update filed in handoff2 append.
- `02b` export own-email access — APPLIED via the handoff's definer option: new `my_email()` #12 (GUC-derived, recent-auth) for plan 05 export. The own-row `SELECT(email)` grant option REJECTED (a column grant reads every row; email↔pen-name bulk mapping is exactly the D-02 SQLi/leaked-credential class). Companion `user_by_email` #11 added so the pre-auth adapter lookup works without any email SELECT grant (see Choices).
- `04` claim name `claim_writer_profile` → `create_writer_profile` — targets 04, not owned; root cause fixed in 02b #10 (renamed back, 5-arg, attestation stamped in SQL) so 04's pending fix now lands on the canonical name. 03 already calls `create_writer_profile(...)` verbatim (verified).
- `10`/`02a` ratify `reason_code='unspecified'` — APPLIED in 02a: `reason_code` is now NOT NULL (≤32 CHECK kept), server-set `'unspecified'` in v1, code list owned by plan 10. Pass-2 NULL form rejected (violated 05's landed insert + 10's owned list). Test-plan generation check updated.
- Lines to 01/12/13 — not owned files; no pf-schema3 edit (13's time-owner wording: 02a ownership verified correct here).

Choices where handoffs conflicted (recorded per brief step 3):
- Claim definer: `create_writer_profile(pen_name, skeleton, timezone, read_languages, terms_version)` (5-arg, definer stamps `age_attested_at`) CHOSEN over pf-schema2's `claim_writer_profile` 6-arg. D-04 binds the `create_` name; plan 03 (action owner) landed the 5-arg call; a caller-supplied attestation timestamp could be backdated. Minimal-data/strongest: no caller timestamp at all.
- Fanout: unified 5-arg CHOSEN over pf-schema2's 7-arg (app-supplied `actor_pen_name` is spoofable; now derived in SQL from the stitch row) and over pf-write's pure 3-arg (cannot express knotted rows, as its own handoff states).
- `debit_spool` REMOVED (was pass-2 #11): D-39 binds the app-side conditional upsert, D-04's enumeration has no spool definer, and plan 05 landed step 5 (`my_timezone()` + upsert). `daily_spool` INSERT/UPDATE granted for that upsert; SELECT stays definer-only via `my_spool()`.
- `public_stats_at` REMOVED (was pass-2 #12): public-tables-only computation, no restricted data or caller identity, so no anonymity gain over plan 09's direct keyset query. 09 rewrite filed in handoff2 append.
- `user_by_email` #11 + `my_email` #12 ADDED; `app_runtime` UPDATE on `user.email` REVOKED (kept `updated_at`/`email_verified`/`name`/`image` for adapter bookkeeping). Inventory therefore stays 17 with corrected composition: D-04's 14 + `notify_writer_of_hide` (D-31-mandated definer-written hide notice; recipient lives only in `restricted.author_links`) + the two email definers. D-04 amendment text corrected in handoff2 append (supersedes pf-schema2's forwarded version).

Cross-check drift (owning-plan spelling): definers vs 03/05/06/09/10 (`create_writer_profile`, `get_or_create_hand` #1, `find_stitch_by_mutation` #3, `fanout_stitch_notifications` #4, `my_hand`/`my_spool`/`my_timezone`/`my_anonymous_stitches`/`my_active_threads`, `tombstone_self` #17, `notify_writer_of_hide` (stitch_id, thread_label)) match; env names in owned files (`EMAIL_HMAC_KEY` — declared by 01, verified) match, no reveal env var anywhere; tables/columns vs consumers (`legal_hold_at`, `keeps.created_at`, `notifications.read_at`/`moderation` kind, `opener_hand_id`, `hmac_pair`, `reveal_limits.daily_cap`) match (08's `BellRow` moderation kind and 05's `keeps.created_at` insert remain those owners' already-filed pass-2 edits); no app error-code surface in schema plans (SQLSTATE `23514` references removed with `debit_spool` — spool exhaustion is now 05's no-row → `no-words`); no bare `plan 02`/`plan 14` references in owned files. Numbering preserved where consumers cite it (#1/#3/#4/#10/#17 unchanged; #11/#12 slots reused by the email definers, #13–#16 unchanged).

## pf-dec3

Owned files: `00-decisions.md`, `README.md`, `01-foundation.md`. Pass-3 job: apply every `handoff2-*.md` line targeting owned files; conflicts resolved by 00-decisions/R1–R14, then the owning plan's landed spelling (step 4), then minimal-data/strongest-anonymity. New cross-file needs appended to `handoff2-pf-dec.md`.

Conflict resolved (the pass-3 crux): pass-2 handoffs disagreed on the definer inventory — `handoff2-pf-schema.md`/`handoff2-pf-svc.md` (02b landed at 17: `claim_writer_profile` 6-arg, 7-arg `fanout_stitch_notifications`, `debit_spool` #11, `public_stats_at` #12, `notify_writer_of_hide` #16, `tombstone_self` #17) vs `handoff2-pf-dec.md`/`handoff2-pf-write.md` (written against the pre-renumber 14-function 02b: `create_writer_profile` 5-arg, 3-arg fanout, no spool definer). Verified against landed `02b-schema-restricted.md` §Schema/§Grants directly: the 17-function inventory is what's in the owning plan now, and D-04 itself defers binding signatures to 02b. D-04 therefore follows 02b; the pf-dec/pf-write variants are rejected as stale (their consumers 03/05 still code to the old spellings — new handoff lines filed). Anonymity re-checked: `debit_spool` keeps tz in SQL, `public_stats_at` reads public tables only, `notify_writer_of_hide` resolves the recipient in SQL with null actor/lead/colour — all minimal-data, so no D-04/R-rule block.

From `handoff2-pf-schema.md`:
- `00-decisions.md` D-04 amend 14 → 17 (`debit_spool`, `public_stats_at`, `notify_writer_of_hide`; `claim_writer_profile(pen_name, skeleton, timezone, read_languages, terms_version, age_attested_at)`; fanout 7-arg thread-first) — APPLIED: D-04 rewritten to enumerate all 17 with 02b's snake_case signatures and the `app_runtime`/`app_moderator` EXECUTE split from 02b §Grants; superseded names recorded as non-existent.
- Lines to 05/10/08/04/09/03 — not owned files; no pf-dec edit (08/04 `moderation` kind union already filed there by pf-schema; owned-file halves applied as drift fixes below).

From `handoff2-pf-svc.md`:
- `00-decisions.md` D-04 "exactly the 14" → 17 matching 02b — APPLIED (same D-04 rewrite). Its note that `handoff2-pf-schema.md` did not exist was pass-2 timing; the file exists and was read in pass 3.

From `handoff2-pf-read.md`:
- `01-foundation.md` declare `FEED_ORDER_SECRET` — ALREADY APPLIED in pass 2 (pf-dec2), verified present this pass (env schema ≥32 chars server-only + unit-test bullet; README step 4). No edit.
- `00-decisions.md` D-25 strike "seed writers" — ALREADY APPLIED in pass 2, verified ("(follows, named-in-thread writers)"). No edit.
- Lines to 03/05/14a/14b/17 — not owned; verified landed by their pass-2 owners (03 poll sentence deleted, 14b `ageAttestation: true`, 17 E5 direct-read case). No pf-dec edit.

From `handoff2-pf-write.md`:
- `01-foundation.md` declare `MAIL_TRANSPORT` (+ `FEED_ORDER_SECRET`) — ALREADY DECLARED in pass 2; wording EDITED this pass to mirror plan 03's landed rule verbatim (fake mailer iff `MAIL_TRANSPORT=fake`; init throws if fake selected in production).
- Lines to 02b/04/12/10/02a/13 — not owned files; no pf-dec edit. Its `create_writer_profile` canonical claim is REJECTED for D-04 (see Conflict above).

From `handoff2-pf-dec.md` (pass-2 pf-dec handoffs to other owners):
- `16` `POSTHOG_HOST` rename + reveal-phrase deletion — not owned; verified landed in 16 (server-only `POSTHOG_HOST=https://us.i.posthog.com`). Plan 01 already declared `POSTHOG_HOST` only. No edit.
- `02a` add `hourBucket` — not owned; verified landed (02a §Owns). D-37 already names it beside `truncateToMinute`/`isMinuteTruncated`. No edit.
- `13` time-owner parenthetical — not owned (13 now cites the 02a module without re-owning). No edit.
- `03` rename claim call to `create_writer_profile(...)` 5-arg — REJECTED for D-04: landed 02b #10 is `claim_writer_profile(...)` 6-arg. 03's own stale call filed as a new handoff line.
- `05` align to `tombstone_self()` / 3-arg fanout / inline spool (no `debit_spool`) — `tombstone_self()` already D-04's deletion core; 3-arg fanout and no-`debit_spool` REJECTED for D-04 per landed 02b #4/#11. 05's stale calls filed as a new handoff line.
- `03` fake-mailer combined rule — targets 03; verified landed there as fake-iff-`MAIL_TRANSPORT=fake` + production throw (its `NODE_ENV=production` condition, not pf-dec's Resend-key variant). The production-mode-preview interaction remains open — restated as a new handoff line. 01's declaration mirrors 03's landed rule.
- `17` confirm `analytics-payload.test.ts` invocation — not owned; 01's integration include verified unchanged (`src/**` + `tests/**`, `.integration.` suffix); invocation is 17's script (pf-ship2 fixed it there). No edit.

Cross-check drift fixes in owned files (step 4, owning-plan spelling):
- D-04: moderator-definers carve-out added ("No definer takes a caller-identity writer argument — the moderator definers take a *target* writer id"), matching 02b's identity convention.
- D-06: `actor_pen_name` null clause extended to `moderation` rows (02a kind CHECK, 02b #16 nulls).
- D-34: slice field `stitches:` → `visibleStitches: FeedCardStitch[]` (04's frozen type; pass-2 rename pf-read2/14a/14b already use).
- D-38: poll bucket predicate kind list gains `moderation` (02a kind CHECK).
- D-39: spool debit now names plan 02b's `debit_spool(unit, units)` definer executing the conditional upsert.
- README: two bare "parallel with 14" → "14a/14b". Remaining bare mentions are historical (R5 register, split note), kept deliberately as in pass 2.
- Env names re-verified against owners: `POSTHOG_HOST` default `https://us.i.posthog.com` (13) ✓; no `NEXT_PUBLIC_POSTHOG_HOST`, no reveal env var anywhere in owned files ✓. Error codes unchanged (D-13). Plan numbers 02a/02b/14a/14b consistent.

Deliberately skipped: every handoff2 line targeting files outside pf-dec ownership (no owned-file surface beyond above); handoff files themselves not edited except appending NEW needs to `handoff2-pf-dec.md` (03/05 definer realignment to landed 02b; 03 production-mode-preview mailer guard still open).

## pf-ship3

Owned files: `14a-ui-http-client.md`, `14b-ui-surfaces.md`, `15-product-gates.md`, `16-deployment-previews.md`, `17-redteam-hardening.md`. Pass-3 job: apply every `handoff2-*.md` line targeting owned files (most already applied by pf-ship2 in pass 2 — re-verified line-by-line this pass), then cross-check name drift against owning plans as landed (04/06/07/08 pass-2 renames, 02a/02b 17-definer inventory, D-04 as rewritten by pf-dec3). Edits below are pass-3 deltas; no new cross-file need found, so `handoff2-pf-ship.md` was not created.

From `handoff2-pf-dec.md`:
- `16` rename `NEXT_PUBLIC_POSTHOG_HOST` → `POSTHOG_HOST` (Production bullet + settings log) — ALREADY APPLIED (pf-ship2), verified: both mentions now server-only `POSTHOG_HOST` / `POSTHOG_HOST=https://us.i.posthog.com` (01/13); grep finds no `NEXT_PUBLIC_POSTHOG_HOST` in owned files. No edit.
- `16` delete "reveal HMAC secret name (02/01 handoff)" dangling phrase — ALREADY APPLIED (pf-ship2), verified: env matrix states the key is the founder-inserted `restricted.reveal_hmac_key` row (02b/D-08), never an env var. No edit.
- `17` confirm `run-redteam.sh` runs `tests/redteam/analytics-payload.test.ts` outside the `.integration.` include — ALREADY APPLIED (pf-ship2), verified: 17 Test plan states explicit-path invocation. No edit.
- pf-dec3 additions (03 claim/fanout definer realignment; 03 production-mode-preview mailer guard) — target 03/05, not owned files. Verified 03 has since landed the combined mailer rule pf-dec2 proposed (fake iff `MAIL_TRANSPORT==="fake"`, init throws only when a production `RESEND_API_KEY` is also present; production-mode previews without the key select fake cleanly), so the pf-dec3 guard concern is resolved by its owner; 16 aligned to that rule as a drift fix below.

From `handoff2-pf-read.md`:
- `14a` spool helpers to 04 signatures (`spoolLeftToday(me, unit)`, `wordsLeftToday(me)`, `stitchWordLimit(thread, me, unit)`) — ALREADY APPLIED (pf-ship2), verified verbatim against 04. No edit.
- `14a` clarify `fetchNotificationsPage` as client method over 08's poll cursor, not a read action — ALREADY APPLIED (pf-ship2), verified. No edit.
- `14b` rename `ageAttested: true` → `ageAttestation: true` — ALREADY APPLIED (pf-ship2), verified (03/04 locked spelling; also in 15 Consumes). No edit.
- `17` add E5 hidden-opening direct-read case — ALREADY APPLIED (pf-ship2), verified in case 4 (`fetchThread`/`/t/<id>` not-found; hidden non-opening absent, `lastSnippet` from last visible). No edit.
- Lines to 01/00/03/05 — not owned files; verified landed by their owners (01 declares `FEED_ORDER_SECRET` + `MAIL_TRANSPORT`, D-25 seed-writers struck, 03 poll sentence deleted per pf-write2, 05 time ownership → 02a). No pf-ship edit.

From `handoff2-pf-schema.md`:
- No line targets owned files (00/05/10/08/04/09/03). Its 08/04 `moderation` kind-union line is already filed there with those owners — not duplicated in a new handoff; owned-file consequence (14b bell rendering of moderation rows) applied as a drift fix below.

From `handoff2-pf-svc.md`:
- `00-decisions.md` D-04 14 → 17 — pf-dec3 applied (D-04 now enumerates landed 02b's 17). No owned-file line; no pf-ship edit. Its "no such file exists" note was pass-2 timing (file exists; pf-dec3 recorded).

From `handoff2-pf-write.md`:
- No line targets owned files (02b/04/01/12/10/02a/13). Its "`create_writer_profile` is canonical" claim REJECTED for cross-check purposes per pf-dec3: D-04/landed 02b #10 lock `claim_writer_profile(...)` 6-arg; 14a/14b/15/16/17 carry no claim-definer call, so no owned text changes either way.

Cross-check drift fixes in owned files (step 4, owning-plan spelling as landed):
- `FeedCard.stitches` → `visibleStitches: FeedCardStitch[]` (04 frozen type, pf-read2 rename; D-34 as amended by pf-dec3) — edited in 14a Consumes shape and 14b rendering + Test plan. Stores/rendering semantics unchanged.
- Search wrappers location (pf-read2 moved 07's wrappers into 06-owned `src/data/read-actions.ts`; 07 §Owns: "No `search-actions.ts` file exists") — edited 14a Depends/Consumes and 14b `suggestTags` parenthetical; the only remaining `search-actions.ts` mentions in owned files are the negated ones stating it does not exist.
- Snippet window ±6 words → ±4 words / ±30 graphemes char-unit (07 landed window) — edited in 14b Search and 17 case 1.
- Bell `moderation` kind (02a kind CHECK; 02b `notify_writer_of_hide`; D-06 null actor/lead/colour, D-38 bucket list as amended by pf-dec3) — added one 14b bell bullet: moderation rows render with no quote and no actor name. 08/04 type-union spelling remains those owners' filed handoff.
- Deleted-email placeholder → `deleted-<sanitisedUserId>@deleted.invalid` (02a/05/12 exact format) — edited in 16 PITR replay and 17 case 7 (was `<user_id>` / `<id>` placeholders).
- `MAIL_TRANSPORT` factory rule completed to 03's landed combined rule (throw only when fake + production `RESEND_API_KEY` present; previews carry none) — edited in 16 Depends; preview bullet already stated the production key is never present, so the matrix is now self-consistent for production-mode preview builds.

Verified correct, no edit (owning-plan spelling already matches): `POSTHOG_HOST=https://us.i.posthog.com` server-only (01/13, no `NEXT_PUBLIC_` form); reveal key/cap as DB rows (`restricted.reveal_hmac_key`, `restricted.reveal_limits.daily_cap` seeded 5 — D-08/02b, no `REVEAL_*` env var in owned files); 17 case 15 caps = 02a per-unit CHECKs (word 1..50/grapheme ≤400, char ≤120) under 04 `LIMITS`; 16 cron Consumes = 09 schedule table (`0 0`/`5 0`/`20 0`/`30 0`, weekly prune/idle); 15 `me.keptDates` ever-published trigger (06 `getMeData`); `SignInGateContextValue`/`useSignInGate()` (04/14a); spool helpers (04); error codes (`invalid-hand-mark`, `rate-limited`, `offline`, `invalid-pen-name`); plan numbers 02a/02b/14a/14b clean (grep: no bare `plan 02`/`plan 14` in owned files); owned files claim no `src/lib/time.ts` ownership (02a owns; silent is correct).

Rejected: nothing in owned files — every handoff2 line targeting owned files was already applied by pf-ship2 and re-verified; the two stale-spelling handoff claims reaching owned files indirectly (`create_writer_profile` canonical, 3-arg fanout/no-`debit_spool` in the pre-renumber pf-dec/pf-write variants) were rejected per D-04's pf-dec3 resolution following landed 02b, recorded above. New cross-file needs: none (moderation type union already filed to 08/04 in `handoff2-pf-schema.md`; 03 mailer guard landed by its owner).

## pf-write3

Owned files: `03-auth-penname-passkey.md`, `05-write-paths.md`. Pass-3 job: apply every `handoff2-*.md` line targeting 03/05, then cross-check names against owning plans as landed (02a/02b after pf-schema2, 01 after pf-dec2, 04/06/08 after pf-read2, 12/13 after pf-svc2, 14b after pf-ship2). Conflicts resolved per 00-decisions/R1–R14, then owning-plan-as-landed spelling, then minimal data / strongest anonymity; choices recorded below. New persisting needs appended to `handoff2-pf-write.md`.

`handoff2-pf-dec.md`:

- `03` rename `claim_writer_profile(...)` → `restricted.create_writer_profile(pen_name, skeleton, tz, read_languages, terms_version)` (5 args) — REJECTED as written, applied in landed-02b form: 03 now calls `claim_writer_profile(penName, skeleton, timezone, readLanguages, termsVersion, ageAttestedAt)` (02b #10 exact 6-arg signature as landed by pf-schema2; `ageAttestedAt = truncateToMinute(now)`, gated by the literal-`true` `ageAttestation` check, truncated again in SQL). Reason: pf-dec2's premise (02b = 14 definers, `create_writer_profile` canonical) was superseded by pf-schema2's 02b rewrite in the same pass; 02b is the owning plan and D-04 defers binding signatures to it. The D-04 count/name amendment (14 → 17) is already filed to the 00 owner in `handoff2-pf-schema.md`/`handoff2-pf-svc.md`; not re-filed here.
- `05` align definers to "canonical 14" (`tombstone_self()`; 3-arg `fanout_stitch_notifications(stitch_id, actor_hand_id, color_seq)`; `debit_spool` has no definer — inline upsert or ask for a 15th) — APPLIED in landed-02b form, premise superseded: (a) `tombstone_self()` kept, renumbered #14 → #17, now the single restricted-purge + full-tombstone call (step f; counters zeroed inside; old app-side step h deleted); (b) fanout aligned to 02b #4's landed 7-arg thread-first signature `fanout_stitch_notifications(threadId, kind, stitchId, actorPenName, stitchLead, threadLabel, colorSeq)` with app-precomputed quote columns (plan 08 derivations) — the 3-arg form pf-write2 landed is withdrawn; recipients still resolved in SQL, no writer id reaches app memory, so anonymity is unchanged; (c) `debit_spool(unit, units)` now exists as 02b #11 — step 5 calls the definer instead of the pf-dec2 inline-upsert fallback (timezone never reaches app memory, S24 — the stronger-anonymity option, and the one 02b landed). Knotted mode also landed in #4, so step 10/knot no longer carry "handoff2 extension" language.
- `03` fake-mailer combined rule (`MAIL_TRANSPORT=fake`; throw only if fake + production Resend key present) — APPLIED: Exposes, Step 3, Test plan (two-case guard: fake+key throws; `NODE_ENV=production`+fake without key selects fake) and Acceptance rewritten from the old `NODE_ENV`-only throw, which would have broken production-mode previews (16 sets `MAIL_TRANSPORT=fake`, no production key).

`handoff2-pf-read.md`:

- `03` §Owns delete "poll" from "search/poll rows enforced by 07/08" — ALREADY APPLIED (pf-write2): current text states plan 08's poll deliberately has no bucket row (`limit` clamp ≤100 only). Verified, no edit.
- `05` `src/lib/time.ts` owned by 02a not 06 — ALREADY APPLIED (pf-write2): Depends + Consumes already credit 02a §Owns. Verified, no edit.
- Lines to 01/00/14a/14b/17 — not owned files; the 01 half (`MAIL_TRANSPORT`, `FEED_ORDER_SECRET`) is verified landed in 01 by pf-dec2, so no append needed.

`handoff2-pf-schema.md`:

- `05` deleteAccount: replace `delete_my_restricted_rows()` step (f) + manual tombstone step (i) with single `restricted.tombstone_self()` — APPLIED: step f is now solely that call (02b #17, incl. `legal_hold_at` refusal + counter zeroing); the manual tombstone and pf-write2's granted-column counter zeroing (old step h) are deleted. One recorded divergence from the handoff's premise: the kept-user email/name scrub is NOT inside the definer — pf-schema2 instead granted `app_runtime` `UPDATE "user"(email, name)` (02b §Grants deletion-support; 02a `writer_profiles` text describes the same split), so 05 does it as step f2 under that grant (own row only). Owning-plan-as-landed wins over pf-write2's earlier "scrub inside definer" ask.
- `05` `toggleKeep` INSERT keeps must include `created_at = truncateToMinute(now)` — APPLIED (insert spelled with the column; Test plan asserts minute truncation).
- `05` `markNotificationsRead` sets `notifications.read_at` — APPLIED (spelled `UPDATE … SET read_at = truncateToMinute(now) WHERE recipient_id = caller AND read_at IS NULL`).
- `05` Depends `src/lib/time` attribution → 02a — ALREADY APPLIED (pf-write2), verified.
- `03` better-auth adapter writes minute-truncated `created_at`/`updated_at` (+ passkey `created_at`/`last_used_at`); `expires_at` excluded — APPLIED: Exposes `auth` bullet, Step 3, and an integration assert (adapter-created rows pass 02a CHECKs).
- `03` claim call name `claim_writer_profile` matches 02b #10 — APPLIED (see pf-dec line above; 03 was the remaining `create_writer_profile` caller).

`handoff2-pf-svc.md`: no line targets 03/05 (00-decisions D-04 count only) — no edit; its pending D-04 17-amendment is the same item filed by pf-schema2.

`handoff2-pf-write.md` (own pass-2 file; verified against landed owners, no owned-file edits beyond the pf-dec/schema lines above):

- 02b `tombstone_self()` extension + user scrub inside definer — RESOLVED differently by pf-schema2 (full D-07 list + zeroing landed in #17; scrub via new `UPDATE "user"(email, name)` grant, used by 05 step f2). No append; narrowed remainder is the export email SELECT only (appended).
- 02b fanout knotted mode — LANDED in 02b #4 (kind param); 05 step 10/knot now call it directly. No append.
- 02b export own-row `SELECT(email)` — STILL OPEN (02b grants `user` SELECT except `email`): restated, narrowed, in `handoff2-pf-write.md` pass-3 addenda.
- 04 `claim_writer_profile` → `create_writer_profile` — OBSOLETE: 04 now matches landed 02b #10 (`claim_writer_profile`); 03 was aligned instead. No append.
- 01 declare `MAIL_TRANSPORT`/`FEED_ORDER_SECRET` — LANDED (pf-dec2 declared both); 03 already consumes `MAIL_TRANSPORT`. No append.
- 12 `sendMagicLink` returns `{sent}`, `after()` owner in 03 `core.ts`, deleted-email format — LANDED (pf-svc2 aligned 12 to 03's contract). No append.
- 10/02a ratify `reason_code='unspecified'` — KEPT the insert, fixed only 05's justification: 02a landed NULL-able ≤32 (pf-schema2) while 10 still claims NOT NULL + owns the single v1 code `unspecified` (pf-svc2). Choice recorded: `'unspecified'` is the only runtime value satisfying both landed texts (a constant, no personal data); DDL ownership stays 02a's. 10's NOT NULL wording → appended to `handoff2-pf-write.md`.
- 13 `src/lib/time` "(plan 06 helper)" wording — LANDED (pf-svc2 corrected to 02a). No append.

Cross-check drift fixes in owned files (owning-plan spelling wins):

- Definer names/signatures vs 02b landed inventory (17): `claim_writer_profile` 6-arg (03), `debit_spool(unit, units)` + `23514`→`no-words` (05 step 5, `errors-map` unit — was `spool_exhausted`), `fanout_stitch_notifications` 7-arg incl. knotted mode (05 step 10/knot; stale step-4 `actor_hand_id` capture deleted), `tombstone_self()` #17 (05 step f/grants/tests — was #14), `my_timezone` removed from 05 Depends (publish path no longer calls it; 06 consumes it), Acceptance forbidden-names list now bars only superseded `delete_my_restricted_rows`/`create_writer_profile`.
- Env names vs 01: `MAIL_TRANSPORT`, `RESEND_API_KEY` (new guard condition), `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` — all declared by 01; no `FEED_ORDER_SECRET` use in owned files.
- Table/column names vs 02a: `keeps.created_at`, `notifications.read_at`, `reports.reason_code` NULL-able, `invites.created_at` truncation spelled in the invite insert; export grants paragraph updated (`notifications(actor_pen_name, read_at)`, `"user"(email, name)` step-f2-only).
- Plan numbers: `next.config` header entry 01 → 14b in 03 (§Owns exception, Step 3, Out of scope — 14b owns the headers-only edit, 01 owns none); bare "(14 owns flows)"/"fixtures 14 reuses" → 14a/14b in 05 Test plan. No bare `plan 02`/`plan 14` remains in owned files (grep-verified).
- `countBucket` edges vs 13: added "(values above 50 stay in the top bucket)" to 05's delegation sentence; invite pending/created_at and spool test sentences aligned to `debit_spool` (tz-boundary test is 02b's; 23514 mapping + boundary race stay 05's).

Conflicts recorded: (1) claim definer create(5-arg, pf-dec2) vs claim(6-arg, landed 02b/pf-schema2) — landed 02b wins. (2) fanout 3-arg (pf-dec2/pf-write2) vs 7-arg (landed 02b #4) — landed 02b wins; anonymity intact (recipients in SQL). (3) spool inline-upsert (pf-dec2 fallback) vs `debit_spool` definer (landed 02b #11) — definer wins (tz stays in SQL). (4) user scrub inside definer (pf-write2 ask) vs granted app-side UPDATE (landed 02a/02b) — landed grants win. (5) `reason_code` NULL (02a) vs `'unspecified'` NOT NULL text (10) — kept `'unspecified'` insert under 02a's NULL-able DDL; 10 wording filed in handoff2. (6) D-04 "exactly 14" vs 02b's 17 — owned files follow 02b's names; count amendment already filed to pf-dec by pf-schema/pf-svc handoff2 lines.

## pf-svc3

Owned files: 09-jobs-seed-stats-rank.md, 10-moderation-safety-stewards.md, 11-handmarks-share.md, 12-email-resend.md, 13-observability-analytics.md. Pass-3 job: apply every `handoff2-*.md` line targeting owned files; conflicts per 00-decisions + R1–R14, then owning-plan spelling, then minimal-data/strongest-anonymity. Edits this pass in 09/10/11/12; 13 verified drift-free (no edit). New needs appended to handoff2-pf-svc.md.

handoff2-pf-dec.md:
- `13` time-owner parenthetical (plan 06 → 02a) — ALREADY APPLIED pass 2, verified: Consumes now reads "(plan 02a-owned module, R8)". No pass-3 edit.
- Lines to 16 (`POSTHOG_HOST` ×2, reveal phrase), 02a (`hourBucket`), 03 (claim definer, `MAIL_TRANSPORT`), 05 (definers), 17 (redteam invocation) — not owned; no edit. Verified pass 3: `hourBucket` now in 02a §Owns; `MAIL_TRANSPORT` now declared in 01; claim-definer 5-arg spelling superseded by 02b current (see Conflicts).

handoff2-pf-read.md: no line targets 09–13. Verified resolved by owners: 01 `FEED_ORDER_SECRET` declared; 00 D-25 "seed writers" struck; 03 poll sentence deleted; 05 time owner corrected to 02a; 14a spool-helper prose + `fetchNotificationsPage` clarification; 14b `ageAttestation`; 17 E5 direct-read case. No edit.

handoff2-pf-schema.md:
- `10` reveal block (`pair_hmac`→`hmac_pair`, delete `REVEAL_DAILY_CAP`/`REVEAL_AUDIT_HMAC_KEY` env designs, cap-row-seeded-5 test, `notify_writer_of_hide(stitchId, threadLabel)`) — ALREADY APPLIED pass 2, verified: zero `REVEAL_*` env names and zero `pair_hmac` in 10; 6th-reveal-at-cap-5 test present. No edit.
- `09` `public_stats_at` definition + `src/lib/time` attribution to 02a — ALREADY APPLIED pass 2, verified against 02b #12 signature verbatim. No edit for this line (separate cross-check edits below).
- Lines to 00 (D-04 → 17), 05 (`tombstone_self()`, `keeps.created_at`, `notifications.read_at`, time owner), 08/04 (`moderation` kind), 03 (auth-table truncation) — not owned. Still open at pass-3 check: D-04 still enumerates 14 with `create_writer_profile`; 08/04 still have no `moderation` kind (grep empty). Left to owners' pass 3; already filed, not duplicated.

handoff2-pf-svc.md (own pass-2 file): the 00 D-04 count line — not owned, still open as above. Its aside that `handoff2-pf-schema.md` does not exist is superseded (the file now exists with the same ask). No edit; either filing suffices for the 00 owner.

handoff2-pf-write.md:
- `12` contract block (`Promise<{sent: boolean}>`, single `after()` scheduling owner in 03 `core.ts`, deleted-email format) — ALREADY APPLIED pass 2, verified in Consumes/Exposes/Acceptance (incl. no-`after(` grep under `src/lib/email/**`). No edit.
- `10`/`02a` `reason_code='unspecified'` ratification — APPLIED this pass in 10 (see Cross-check): ratified as the single v1 code under 02a's NULL-able column.
- `13` time-owner wording — ALREADY APPLIED pass 2, verified. No edit.
- Lines to 02b (`tombstone_self()` extension, fanout knotted mode, export email SELECT), 04 (claim name), 01 (`MAIL_TRANSPORT`, `FEED_ORDER_SECRET`) — not owned. Verified pass 3: fanout knotted mode exists in 02b #4 (`kind` param, 7-arg; 05's calls already match); 01 declares both env names; 04's claim name now matches 02b current. Tombstone/export items left to 02b owner (already filed there).

Conflicts resolved: (1) Claim definer `create_writer_profile` 5-arg (pf-dec2/pf-write) vs `claim_writer_profile` 6-arg (pf-schema2/02b current #10) — followed owning plan 02b current; owned files call neither, no edit; D-04's stale name is the 00 owner's fix. (2) Fanout 3-arg vs 7-arg — followed 02b current #4 (7-arg, `kind` covers knotted); owned files never call fanout. (3) `reason_code` NOT NULL (05 parenthetical, pf-svc2 text) vs NULL-able (02a current) — followed owner 02a nullability, kept server-set `'unspecified'` (matches 05's insert; stores zero client text — minimal-data tie-break, same choice recorded in pf-write3 above; 10 wording now done here). (4) `moderation_actions` single `unhide` + `reason_internal` ≤1000 (pf-svc2 text) vs split `unhide_stitch`/`unhide_thread` + ≤500 (02a current) — followed owner 02a; edited 10. (5) Slip neutral-ink rendering (11) vs preserved rendering per R2 (14b owner of rendering) — followed R2/14b; payload fact (no colour) unchanged; edited 11 parenthetical. (6) Reveal env design vs DB-row cap/key — D-08/02b win (already in 10 from pass 2); unchanged.

Cross-check drift fixes this pass (owning-plan spelling wins): 10 `reports` — `reason_code` NOT NULL → NULL-able CHECK ≤32, intake stated as plan 05 server-setting `'unspecified'` with `note=NULL` (02a/05). 10 `moderation_actions` — action enum split to `unhide_stitch`/`unhide_thread`, `dismiss` added to the all-targets-NULL list, `reason_internal` cap 1000 → 500 (02a). 09 — rate purge now names the `expires_at` predicate (03 stamps `expires_at = window_end + 48 h`; 17 asserts "expired over 48 h") and its test row reworded to `expires_at` 47/49 h past window end; job-times sentence no longer claims a `job_runs` minute CHECK (none in 02a's list; truncation kept belt-and-braces); stray "(handoff)" residue deleted. 11 — slip parenthetical aligned to 14b/R2 preserved rendering. 12 — schema note gained suppression-storage stop-and-report (no suppression storage exists in 02a; see handoff2). 13 — no edit: `hourBucket`/`truncateToMinute` 02a-owned, `POSTHOG_HOST` default `https://us.i.posthog.com`, single-arg `countBucket(n)` (05 delegates), `audit`/`captureServerError`/health shapes all verified against 01/03/05/10/16/17. Also verified unchanged: env names vs 01 (`CRON_SECRET`, `EMAIL_HMAC_KEY`, `FOUNDER_ALERT_EMAIL`, `MODERATOR_DATABASE_URL`, `POSTHOG_API_KEY`/`POSTHOG_HOST`, `RESEND_WEBHOOK_SECRET`, `SENTRY_DSN`); functions vs owners (`public_stats_at` #12, `notify_writer_of_hide` #16, `set_writer_status`/`set_writer_role` #13/#14, `moderator_reveal` #15, `clearMarkPins`/`pruneHandMarkVersions(db)` in 11, `audit(db, entry)`/`trackAggregate`/`countBucket`/`captureServerError` in 13, `invalidateThreads`/`invalidateWriter` in 06, mailer contract in 03); tables/columns vs 02a (`email_log` shape, snapshots, counts-only `job_runs`); error codes (`invalid-hand-mark`, `rate-limited`, `not-allowed` per D-13/04); plan numbers (grep: no bare `plan 02`/`plan 14` in owned files). `mark_hides` mentions in 10/11 are intentional R3 absence statements, kept.

Rejected: no owned-file handoff line rejected outright. Superseded spellings rejected for owning-plan current text: claim-definer 5-arg, fanout 3-arg, NOT NULL `reason_code`, single `unhide`/≤1000 cap. E41 `not-allowed` hand-mark mapping remains rejected per binding R13 (unchanged).

New cross-file needs appended to handoff2-pf-svc.md: suppression storage in 02a; `tags_daily_counts` count column in 02a; `reason_code` sentence harmonization in 02a/05.

## pf-read3

Owned files: `04-client-contract-sim-counting.md`, `06-read-paths-cache.md`, `07-search.md`, `08-notifications-realtime.md`. Pass-3 job: apply every `handoff2-*.md` line targeting owned files; conflicts resolved by 00-decisions/R1–R14, then the owning plan's landed spelling, then minimal-data/strongest-anonymity. New cross-file need appended to `handoff2-pf-read.md`. Only two handoff2 lines target owned files by filename (both below); every other line was checked and has no owned-file surface.

Conflict resolved (the pass-3 crux for owned files): definer signatures disagree three ways — current D-04 + landed 03/05 (`claim_writer_profile` 6-arg; 7-arg `fanout_stitch_notifications`; `debit_spool` #11; `public_stats_at` #12) vs landed 02b §Schema body + pf-schema3 corrections (`create_writer_profile` 5-arg #10; unified 5-arg fan-out #4 with `actor_pen_name` derived in SQL; `debit_spool`/`public_stats_at` removed; `user_by_email` #11/`my_email` #12 added) vs handoff2-pf-write's 04 line (create 5-arg). Per step 3, current 00-decisions wins until its owner lands the pf-schema3 correction — 04 therefore keeps `claim_writer_profile` (now with D-04's exact 6-arg signature spelled) and 08 pins no fan-out argument list, stating only the substance both fan-out forms share (`actor_pen_name` from the stitch row at fan-out, `stitch_lead`/`thread_label` stamped same-tx by 05 from the `bell-payload.ts` derivations as single source, recipients resolved in SQL — the anonymity-strongest reading, and the pf-dec2 "confirm lead/label owner against 08" answer). 06/07 are unaffected either way (`my_*` definers #5–#9 and `rank_band`/snapshot consumption keep their spellings in both 02b versions). Reconciliation filed in `handoff2-pf-read.md`.

From `handoff2-pf-schema.md`:
- `08`/`04`: `BellRow`/`Notification` kind union gains `moderation` (02a kind CHECK; 02b `notify_writer_of_hide` #16 writes it; `actorPenName`/`stitchLead`/`colorSeq` always null, no stitch quoted) — APPLIED: 08 `BellRow` kind union + Response note + bucket predicate kind list + pass-through nulls (actor/lead/colour) + Decisions (D-31) + producer attribution (05 via #4, moderation via #16) + bucket-boundary and generic-null test cases + Acceptance; 04 `Notification.kind` contract sentence + conformance-row clause. `stitchId` pass-through kept as stored (handoff lists only the three nulls); quoting remains forbidden for moderation rows.
- Lines to 00/05/10/09/03 — not owned files; no pf-read edit. Pass-3 corrections section (D-04 composition; 05 fan-out 5-arg + `my_email()`; 03 `user_by_email`; 09 direct snapshot query) — no line targets 04/06/07/08; recorded in the Conflict above.

From `handoff2-pf-write.md`:
- `04` line ~65: rename `claim_writer_profile` → `create_writer_profile` (5-arg, definer stamps attestation) — REJECTED for now, superseded twice over: pf-write3 marked this line OBSOLETE (04 matches then-landed 02b #10 `claim_writer_profile`, 03 aligned to it), and current D-04 enumerates the 6-arg `claim_writer_profile` with 03's landed call at that signature. EDITED instead: 04 now spells the full D-04 signature `claim_writer_profile(pen_name, skeleton, timezone, read_languages, terms_version, age_attested_at)`. If the 00 owner lands pf-schema3's corrected D-04 (create 5-arg), 04's parenthetical flips with it — filed in `handoff2-pf-read.md`.
- Lines to 02b (`tombstone_self` extension, knotted fan-out mode, export email grant) / 01 (`MAIL_TRANSPORT`, `FEED_ORDER_SECRET`) / 12 / 10 / 02a / 13 — not owned files; no pf-read edit. The knotted-mode sub-ask is answered in substance by 08's producer edit (kind-scoped fan-out via 02b #4, lead/label derivations single-sourced in `bell-payload.ts`).

From `handoff2-pf-dec.md` (incl. pf-dec3 additions):
- `03` claim rename / `05` definer alignment / `03` fake-mailer guard — target 03/05; no owned-file surface beyond the Conflict above (08's producer sentence now names 02b #4/#16 without an argument list). `16`/`02a`/`13`/`17` lines — not owned files; verified 02a `hourBucket` landed and 01 declares no `NEXT_PUBLIC_POSTHOG_HOST`. No edit.

From `handoff2-pf-read.md` (own pass-2 file): lines to 01/00/03/05/14a/14b/17 — none target owned files; verified landed by their owners this pass (01 declares `FEED_ORDER_SECRET`; 00 D-25 struck "seed writers"; 03 poll sentence deleted; 05 credits 02a for `src/lib/time.ts`; 14a current text uses 04's spool-helper signatures, hosts search wrappers in 06-owned `read-actions.ts`, and clarifies `fetchNotificationsPage` as a client method over the poll cursor; 14b `ageAttestation: true`; 17 E5 direct-read case). 04/06 already state `fetchNotificationsPage` that way. No edit.

From `handoff2-pf-svc.md`: `00` D-04 count line — not owned; already applied by pf-dec3 (17 enumerated in current D-04). Pass-3 additions (02a suppression storage, `tags_daily_counts` column, `reason_code` harmonization) — no owned surface (07 reads no tag counts by design). No edit.

Cross-check drift fixes (step 4, owning-plan spelling):
- 08: `BellRow.read` derivation spelled `read_at IS NOT NULL` (02a column; 08 Step 5 already consumed `read_at`); producer attribution aligned to 02b #4/#16 in Consumes, producer paragraph and pass-through heading.
- 04: claim-definer signature spelled per D-04 (above).
- Verified unchanged, no edit: env `FEED_ORDER_SECRET` (06) declared by 01 ✓; search/`suggestTags` wrappers in 06-owned `src/data/read-actions.ts` match current 14a ✓; `tags_daily_counts` name matches 02a/09 and 07 never reads counts ✓; definer signatures consumed by 06/08 (`my_hand` #7 lookup-only, `my_spool()` #8 `(local_date, unit, units_used)`, `my_timezone()` #9, `my_anonymous_stitches()` #5, `my_active_threads()` #6) match 02b in both pass-3 versions ✓; error codes (`invalid-hand-mark`, `rate-limited`, `not-allowed` per D-13/04) unchanged ✓; no bare `plan 02`/`plan 14` references in owned files (grep-verified) ✓; 06/07 needed no edits.

Deliberately skipped: every handoff2 line targeting files outside pf-read ownership (listed above, owners verified landed where checkable); handoff2-pf-write's `create_writer_profile` rename for 04 (rejected above, pending D-04 reconciliation).

## pf-edit

Single-editor consistency pass over the full set (00-decisions, README, fixlog, all `handoff2-*.md` incl. pass-3 additions, rulings R1–R14 in `briefs/pf-common.md`; every plan 01–17 read in current landed form). Conflicts resolved rulings > 00-decisions > owning plan, then minimal data / strongest anonymity. Files edited: `00-decisions.md`, `01-foundation.md`, `02a-schema-tables.md`, `02b-schema-restricted.md`, `03-auth-penname-passkey.md`, `04-client-contract-sim-counting.md`, `05-write-paths.md`, `09-jobs-seed-stats-rank.md`, `10-moderation-safety-stewards.md`, `11-handmarks-share.md`, `12-email-resend.md`, `14a-ui-http-client.md`, `14b-ui-surfaces.md`, `15-product-gates.md`, `16-deployment-previews.md`, `README.md`. Verified drift-free, no edit: 06, 07, 08, 13, 17 (plus all `review-*.md`/`handoff*.md` untouched per brief).

The definer crux (handoff2-pf-read pass-3 reconciliation; pf-schema2 vs pf-schema3 vs pf-dec3): FINALISED on pf-schema3's composition as landed in owning plan 02b — 17 functions: `get_or_create_hand` #1, `insert_author_link` #2, `find_stitch_by_mutation` #3, unified 5-arg `fanout_stitch_notifications(thread_id, kind, stitch_id, actor_hand_id, color_seq)` #4 (actor derived in SQL), `my_anonymous_stitches` #5, `my_active_threads` #6, lookup-only `my_hand` #7, `my_spool` #8, `my_timezone` #9, 5-arg `create_writer_profile` #10 (definer stamps `age_attested_at`), `user_by_email` #11, `my_email` #12, `set_writer_status` #13, `set_writer_role` #14, `moderator_reveal` #15, `notify_writer_of_hide` #16, `tombstone_self` #17 (scrubs kept `user` row in-definer; no `user.email` SELECT/UPDATE grant exists). D-04 defers binding signatures to 02b, so the owning plan wins on signatures; D-04/D-39 amended to match. Rationale per function: claim 5-arg removes backdatable caller timestamp; fan-out 5-arg removes app-spoofable `actor_pen_name` (lead/label stamped same-tx by 05, single-sourced with 08's ports); `debit_spool` removed (D-39 app upsert, limits single-sourced in 04 `LIMITS`, tz in-tx via `my_timezone()` never logged/serialised per S24/D-26); `public_stats_at` removed (public tables only, no anonymity gain over 09's direct query); email definers close the adapter/export gaps with no bulk-readable grant (strongest-anonymity option both prior compositions left open).

Applied in this pass:

- `00-decisions.md` D-04 rewritten to the final 17 above (superseded non-existent list now `claim_writer_profile`/`debit_spool`/`public_stats_at`/`delete_my_restricted_rows` + `thread_recipients`/`named_participants`/`increment_kept_counters`; EXECUTE split 13 runtime / 4 moderator) and D-39 spool/fan-out sentences rewritten (in-tx `my_timezone()` + conditional upsert; fan-out count-only + same-tx stamp). This lands the pf-schema3 CORRECTED D-04 from `handoff2-pf-schema.md` (superseding its pass-2 14→17 text and pf-dec3's claim/debit/public_stats variant).
- `03-auth-penname-passkey.md`: claim call `claim_writer_profile(..., ageAttestedAt)` 6-arg → `create_writer_profile(penName, skeleton, timezone, readLanguages, termsVersion)` 5-arg (definer stamps attestation); adapter `findUserByEmail` now specified via `restricted.user_by_email(canonicalEmail(email))` #11 with storage/lookup canonicalisation matched and never-UPDATE-`email` stated (Exposes + integration assert). Resolves handoff2-pf-dec/pf-read/pf-schema 03 lines in final form.
- `04-client-contract-sim-counting.md`: claim parenthetical → `create_writer_profile(...)` 5-arg definer-stamped form (was pf-read3's D-04-following 6-arg; flips as pf-read3's filed contingency prescribed).
- `05-write-paths.md`: Depends definer list (`debit_spool` out, `my_timezone` in); Exposes spool sentence; step 5 → `my_timezone()` + D-39 conditional upsert (no-row → `no-words`, no `23514`); step 10/knot → 5-arg fan-out + same-tx lead/label stamp UPDATEs; `deleteAccount` step f2 app scrub DELETED (scrub inside `tombstone_self()` step f; grants paragraph: `daily_spool` INSERT/UPDATE for step 5, export email via `my_email()` #12, no `user(email,name)` grant); `reason_code` parenthetical NULL-able → NOT NULL; Test plan (no-row mapping, step-5 tz derivation, scrub-by-definer, export `my_email()`), Acceptance superseded-names list. Resolves handoff2-pf-dec/pf-schema/pf-write 05 lines in final form (incl. pass-3 fan-out 5-arg + `my_email()` export).
- `09-jobs-seed-stats-rank.md`: `public_stats_at` calls → direct event-time keyset query (chunk over `writer_profiles WHERE status <> 'deleted'`, per-chunk aggregates `created_at < boundary` over visible stitches/keeps, upsert unchanged); `tags_daily_counts` writes now name `thread_count`; cleanup explicitly never deletes `email_suppressions`. Resolves handoff2-pf-schema pass-3 09 line.
- `02a-schema-tables.md`: NEW `email_suppressions` table (`email_hmac` PK, `reason` bounce/complaint, minute-truncated `created_at`; no purge v1) + minute-CHECK list + generation asserts; `tags_daily_counts.thread_count int NOT NULL CHECK >= 0` named (no v1 reader — 07 never reads counts). Resolves handoff2-pf-svc pass-3 additions (suppression storage, count column) in 02a as owner.
- `02b-schema-restricted.md`: grants row for `email_suppressions` (runtime SELECT/INSERT, moderator none); stale present-tense fixes (#4 landed-calls sentence, #10 plans-03/04 sentence, #17 no-separate-scrub sentence, Removed `public_stats_at` sentence). Inventory/signatures/grants otherwise already final — no renumbering (#11/#12 email definers, #16 notify, #17 tombstone preserved).
- `12-email-resend.md`: Depends + schema note + webhook step now name `email_suppressions` storage (stop-and-report for suppression removed; webhook inserts ON CONFLICT DO NOTHING). `isSuppressed` reads unchanged.
- `10-moderation-safety-stewards.md`: `reason_code` NULL-able → NOT NULL (02a owner spelling; server-set `'unspecified'` unchanged). Resolves handoff2-pf-write pass-3 10 line in final (post-pf-schema3) direction.
- `01-foundation.md`: `MAIL_TRANSPORT` declaration aligned verbatim to 03's landed rule (throw only when fake + production `RESEND_API_KEY` present; production-mode previews without the key select fake cleanly — closes handoff2-pf-dec pass-3 guard item at the declaration site; 03/16 already state the rule); forward-declared `NEXT_PUBLIC_ENABLE_SIM` (14a/16 used it undeclared — sweep find).
- `11-handmarks-share.md`: clear invalidation wording → 06 helper names `invalidateThreads(...)`/`invalidateWriter(penName)`.
- `14a-ui-http-client.md` / `14b-ui-surfaces.md` / `15-product-gates.md`: `SignInGateContext` → `SignInGateContextValue` wherever the 04-frozen type/fake is meant (grep-clean now).
- `15-product-gates.md` Depends: Wave 3 stated (parallel 10, may start 2a on frozen type + fake context; 14a provider interface-only until 14b mount) — was "Parallel with 05" (wave contradiction).
- `README.md`: plan 08 wave 3 → 2b (table, diagram, Wave-2b stub text incl. stamped-column contract, Wave-3 text) matching 08 §Depends on ("Wave 2b… parallel with 07"); Wave-3 text for 15 updated to the interface-only formulation. Critical path unchanged (`…05 → 08 → 14a…`).
- `16-deployment-previews.md`: replay suppression wording → named `email_suppressions` table (discoverability only).

Already applied before this pass (verified in current text, no edit — handoff2 lines needing nothing):

- `01` `FEED_ORDER_SECRET` + `MAIL_TRANSPORT` declarations; 00 D-25 "(follows, named-in-thread writers)" seed-writers struck; 03 poll-bucket sentence deleted (08 clamp-only); 05/06/09/13 `src/lib/time.ts` → 02a ownership (+ `hourBucket` in 02a §Owns); 14a spool-helper signatures + `fetchNotificationsPage` clarification; 14b `ageAttestation: true`; 17 E5 hidden-opening direct-read case (case 4) + explicit `analytics-payload.test.ts` invocation; 16 `POSTHOG_HOST` (no `NEXT_PUBLIC_POSTHOG_HOST` anywhere in plans) + reveal-row-not-env matrix; 10 reveal block (`hmac_pair`, `reveal_limits.daily_cap` seeded 5, no `REVEAL_*` env vars in plans — 02b mentions are rejection records only — `notify_writer_of_hide(stitchId, threadLabel)`); 08/04 `moderation` kind union (null actor/lead/colour); 02b `tombstone_self()` full D-07 list; 12 `{sent}` contract / single `after()` owner in 03 / deleted-email format; 03/05 token-hash GUC + adapter truncation; `keeps.created_at` / `notifications.read_at` inserts in 05.

Rejected / superseded in this pass, with reasons: pf-dec3's D-04 composition in full (`claim_writer_profile` 6-arg, 7-arg fan-out, `debit_spool` #11, `public_stats_at` #12, scrub via granted `UPDATE "user"(email,name)`, export own-row `SELECT(email)` ask) — superseded by finalising on owning plan 02b per D-04's own deference, on the minimal-data/strongest-anonymity merits recorded above; handoff2-pf-svc's NULL-able `reason_code` harmonisation direction — rejected, kept 02a's landed NOT NULL (every report carries the explicit code; `'unspecified'` satisfies both DDLs, 10/05 wording aligned to owner); handoff2-pf-dec's original create-5-arg/mailer items AS WRITTEN against the pre-renumber 14-function 02b — premises stale, outcomes landed in final form above (claim 5-arg yes; fan-out 5-arg unified, not 3-arg; spool via upsert, not definer).

Whole-set sweep (step 3, grep-verified this pass): every definer call site now spells a 02b function with 02b's signature (remaining `claim_writer_profile`/`debit_spool`/`public_stats_at` mentions are deletion/superseded records only, same status as `mark_hides` absence statements); env names used anywhere are all declared in 01 (`DATABASE_URL`, `DATABASE_MIGRATION_URL`, `BETTER_AUTH_SECRET`, `CRON_SECRET`, `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `POSTHOG_API_KEY`, `POSTHOG_HOST`, `SENTRY_DSN`, `MODERATOR_DATABASE_URL`, `EMAIL_HMAC_KEY`, `FOUNDER_ALERT_EMAIL`, `FEED_ORDER_SECRET`, `MAIL_TRANSPORT`, `NEXT_PUBLIC_ENABLE_SIM`, plus harness `PLAYWRIGHT_BASE_URL` defined in 01 itself); tables/columns match owners incl. new `email_suppressions`/`thread_count`; error codes unchanged (`invalid-hand-mark` via 04/11, `rate-limited`/`offline`/`invalid-pen-name`/`no-words`/`too-long`/`signed-out`/`not-allowed`/`not-found`/`invalid-tags` — no `23514`/`spool_exhausted` app surface remains); routes unchanged (no `/api/share/*`, `/api/notifications`, `/api/your-move`, or GET search route exists in v1 — negated mentions only); no bare `plan 02`/`plan 14` call sites remain (R5-register/split-note historical mentions kept); README table/diagram/text waves now match every plan's §Depends on (0:01; 1:02a→02b ∥04; 2a:03/06/12/13; 2b:05/07/08/09/11; 3:10/15; 4:14a→14b ∥16; 5:17); each plan reviewed for one-session buildability — no further split: 05/02b/17 are the largest but each is one cohesive concern with enumerable steps (02/14 splits per R5 already landed), and interface-only dependencies (08←05 stamp contract, 15←14a type) are explicitly fake/interface-testable within the owning session.

Deliberately skipped: editing any `review-*.md`/`handoff*.md` (brief forbids; their stale premises are recorded as rejected above instead); inventing retention periods beyond those already bound (suppression no-purge stated explicitly rather than a guessed period — see Open questions); renumbering definers (preserved #1–#17 as cited across plans).

Open questions for Opus:

1. Confirm the finalised 17-definer composition (create-5-arg claim, unified 5-arg fan-out with SQL-derived actor, no `debit_spool`/`public_stats_at`, `user_by_email`/`my_email` added, scrub-in-definer) over pf-dec3's set — the one bundled judgment this pass had to make; if Opus prefers timezone-never-in-app-memory, re-adding a spool definer (#18) is the single-function reversal, all other items stand alone.
2. Suppression retention: `email_suppressions` is never purged in v1 (HMACs only, outlives the 30-day `email_log` purge by design) — confirm indefinite-vs-bounded retention as a founder/legal call before launch.
3. Snapshot semantics: the direct query counts visible (`hidden_at IS NULL`) named-stitch existence only — the superseded definer spec never stated the hidden-stitch case explicitly; confirm visible-only is intended.
4. `tags_daily_counts.thread_count` is write-only in v1 (07 must not read/order by counts per D-36) — confirm keeping the nightly write for post-launch suggestions vs dropping the scan until a reader exists.
5. Wave placement: plan 08 taken as wave 2b (its §Depends on) over README's wave 3 — confirm, since it puts the poll endpoint's integration test inside 2b merge order after 05.
- [x] Opus answered the five open questions: see 00-decisions F-1..F-5.
