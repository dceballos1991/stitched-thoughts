# 17 — Red-team acceptance suite: every S-finding, E-seam, and P-checklist item

Outcome: one repeatable suite (`npm run check:redteam`, CI-gated) that
re-runs **every security finding S1–S37 as an acceptance test**, plus the
eng seams and the r3-privacy minimum-contract checklist (P1–P9) that
touch the shipped surface — green, or every failure filed as a launch
blocker against its owning plan. This plan owns tests and the report,
not fixes. A green run (or a founder-signed accepted-residuals list) is
a launch condition (S35).

Decisions: D-02–D-08, D-10 (R10 accepted residual), D-23, D-36–D-38,
D-44–D-47. Rulings recorded as accepted here: R10 (blocked text present
in thread payloads by design), R4 (no OG route in v1 — OG staleness
cases are deferred, stroke-nulling cases are not).

## Depends on

All of 01–16 that it exercises (run last; suites can be drafted against
02b+04 early and hardened as implementations land). Harness facts this
plan depends on (handoffs, not edits here): 01 widens
`vitest.integration.config.ts` include to `src/**` + `tests/**` and
picks the studio pattern only (`run-db-tests.ts` boots the cluster via
`pg_config --bindir`, then vitest; E28), and owns
`playwright.config.ts` + `e2e/` skeleton discovering `e2e/17-redteam/**`
(E27). `package.json` script `check:redteam` is pre-created by 01
pointing at `scripts/run-redteam.sh` (this plan's file).

## Owns (exact paths)

- `tests/redteam/anonymity-linkage.integration.test.ts` (cases 1–2, 14)
- `tests/redteam/cache-cross-viewer.integration.test.ts` (case 4)
- `tests/redteam/idor-fuzz.integration.test.ts` (case 5)
- `tests/redteam/abuse-rate-limits.integration.test.ts` (case 6)
- `tests/redteam/timing-oracles.integration.test.ts` (case 3)
- `tests/redteam/observer-timing.integration.test.ts` (case 3, S9/S10)
- `tests/redteam/deletion-residue.integration.test.ts` (case 7)
- `tests/redteam/analytics-payload.test.ts` (case 13)
- `tests/redteam/validation-checks.integration.test.ts` (case 15)
- `e2e/17-redteam/shared-device.spec.ts` (case 8)
- `e2e/17-redteam/search-dom.spec.ts` (case 1 DOM arm)
- `runbooks/redteam-report.md` (template + filled report per run,
  incl. the S#→case#→owner matrix and founder sign-off line)
- `scripts/run-redteam.sh` (boots the 01 harness, runs suites, writes
  report skeleton)
- `.github/workflows/check.yml` — **`check:redteam` step only**
  (authorised edit; 01 owns the file otherwise, S35/E28): step runs
  `npm run check:redteam` after `test:db` on PRs and `main`, as a
  required check. No other workflow change is owned here.

Fix-forward rule: failing tests stay red in your report with owner-fix
instructions (exact file + failing assertion); you may edit **only**
files under `tests/redteam/**`, `e2e/17-redteam/**`,
`runbooks/redteam-report.md`, `scripts/run-redteam.sh`, and the
`check:redteam` step above. Production fixes are re-runs of owning
plans. No production file is edited by this plan.

Report matrix (template section, filled every run): one row per
S1–S37 → case number(s) here → owning plan → pass/fail/accepted-residual.
Rows with only a handoff (no owned-plan test) still appear, marked with
the owning plan whose suite carries the assertion. P1–P9 and the E-seams
listed per case are rows too.

## Attack cases (implement all)

1. **Search linkage** [S26, E22, P1/F3/F8/F17, P8/F10]:
   recursive payload key scan over feed/thread/search/profile/
   suggestTags responses — banned keys: `penName`/`handId`/`writerId`/
   author fields on anonymous matches, `rank`/`rank_score`/`rank_band`,
   `keepCount`, `threadCount`, `matchedStitchId` on anonymous matches,
   second-precision timestamps. Windowed snippet: text is match ±4
   words (±30 graphemes char-unit, 07), `ranges` within the window; title/tag-only matches
   `snippet: null`. `@writer` never returns threads matched only by
   that writer's anonymous stitches; `#tag` order is score then name
   (no count field); `%`/`_`/`\` payloads return empty groups;
   opening-blocked threads absent from results (reader `blockedHands`
   applied server-side before scoring/projection, F8); `suggestTags`
   scoped to reader languages + blocks (fr tag not suggested to an
   en-only reader, F17 probe recreated). DOM arm
   (`e2e/17-redteam/search-dom.spec.ts`, signed-out 390 px): anonymous
   result shows no byline/hand, typed words never in URL/history,
   `?q=` entry stripped on mount, dialog query cleared on close.
2. **Counts / rank / snapshot oracles** [S8/R9, P2/F4/F7, P3/F5]:
   `keepCount` and `rank*` absent from **every** serialised payload
   (feed card, thread, search, profile — key scan, not render check);
   `keptByMe` present and correct in the per-viewer overlay; same-day
   `publicStats` unchanged by a same-day publish/keep; a single keep
   does not flip same-day search order (frozen snapshot, bucketed
   rank); **boundary case**: a stitch published at 00:01 UTC is absent
   from the snapshot labelled `asOf` that UTC date (event-time cutoff,
   P3); no payload carries a bulk all-writers stats map (per-profile
   fetch only).
3. **Timing / observer** [S7/R8, S9, S10, S20, E21, E25, P5/F15, P6/F20]:
   stored `created_at`/`last_stitch_at`/`knotted_at`/notification
   `created_at` values in DB rows equal `date_trunc('minute', …)`
   (scan rows, not fixtures); payload timestamps minute-aligned.
   Observer case (`observer-timing.integration.test.ts`): signed-out
   poll of open feed + search each poll cycle asserts a just-published
   anonymous stitch (its counts, snippet, bucket transition) is
   **invisible until the minute bucket closes**
   (`created_at < date_trunc('minute', now())`). Poll bucket applies
   to all kinds: held `stitched` **and** `knotted` rows, held
   your-move heads (no stitch quote before bucket close), and
   `unreadCount` counts delivered rows only (S10/E25). Magic-link
   timing: banned/suppressed vs normal response-time delta bounded
   (same-shape DB write on the suppressed path, S20). IDs: thread/
   stitch/hand/notification/mark ids match UUID shape, non-sequential
   (no counter-delta oracle), hand ids differ per thread for the same
   writer (P5). Feed order for a candidate pen name does not equal
   raw `hash(localDate, penName, threadId)` prediction (salted
   server-side, P6).
4. **Cache cross-viewer + mark clear** [E33, S16 (strokes arm), R10]:
   warm thread body as A → B's overlay correct (`isMine`, blocked set,
   `keptByMe`), A's overlay never served; read-your-own-writes: publish/
   knot then immediate re-read shows own stitch / knotted state (E33).
   **Accepted per R10:** the raw thread payload **contains** blocked
   stitches' text by design — assert the spec (visible projection
   excludes blocked; payload presence is the recorded decision, cited
   in the report, never filed as a regression). Clear-mark then
   re-read/profile shows no mark; DB row `strokes IS NULL` after clear
   (S16). **Hidden direct-read (E5):** a steward hides a thread's opening
   stitch (both `hidden_at` columns set, 10) → `fetchThread(id)` and the
   `/t/<id>` page both return not-found with no stitch text in the payload;
   hiding a non-opening stitch removes it from the body and `lastSnippet`
   comes from the last visible stitch (loader-level version in 06's suite;
   this case asserts the shipped direct-read surface). OG arm deferred
   with the route (R4): assert no OG image route
   is registered in v1 instead of header/`?v=` staleness checks.
   Public colour parity: body colour = rank of each hand's minimum
   `seq` mod 6 from public rows matches restricted `color_idx` (S32
   handoff fixture); hand-mark versions/day cap asserted at 11's
   config number (S33).
5. **IDOR / definer / reveal** [S1, S2, S11/R11, S12/R11, S24, S27,
   E21, F21, P4]: session-token-derived identity — A's token cannot
   read B's `my_anonymous_stitches()`/`my_spool()`/`my_active_threads()`
   even with a forged `app.writer_id`/`app.recent_auth` GUC (recent-auth
   derived from the session row in SQL); pooled-connection test: writer
   A's tx then B's tx on the **same physical connection**, B sees only
   B (E21). `thread_recipients`-style writer-id returns do not exist:
   fan-out definers return counts only (assert anonymous participant
   writer ids appear in no app payload/log fixture). Reveal: steward
   denied; owner without recent auth (<10 min session) denied; daily cap
   (`restricted.reveal_limits.daily_cap`, seeded 5 per 02b/D-08) exceeded
   → denied; direct `app_moderator` connection with forged GUC and no
   valid owner session denied; audit row carries HMAC — brute-force
   check: no candidate writer×stitch pair at launch scale hashes (plain
   SHA-256) to the stored value, and an over-long/stitch-quoting `reason`
   fixture is capped/scrubbed (S12). A **successful** owner reveal sends
   the founder alert email on every reveal (12's template to
   `FOUNDER_ALERT_EMAIL`; `email_log` row asserted, R11). `app_runtime` grant spot-checks (S2):
   `SELECT restricted.*`, `UPDATE writer_profiles.role/status`,
   `UPDATE threads.hidden_at`, `SELECT audit_log`, direct
   `daily_spool` SELECT all permission-denied. Profile existence:
   nonexistent vs claimed-but-never-named vs anon-only-with-blocks
   indistinguishable at the endpoint; writer-search and profile
   existence agree per reader (F21). Knot by non-opener rejected;
   `markThreadRead` cross-thread stitch rejected; follow of a
   hidden-only/claimed-never-named writer uniform-rejected (S27);
   invite outcomes (unknown / cap-hit / blocked-inviter /
   already-invited) byte-identical responses (S27, E39 pending
   definition owned by 05). Poll transport: cross-origin request gets
   no `Access-Control-Allow-Origin`, session cookie `SameSite` holds,
   non-GET poll → 405 (S35). Preview-env audit cross-ref: 16's CI env
   grep is green — no owner/moderator/prod-mail name in preview runtime
   env (S3/R14, asserted there, matrix-row here). Steward surface:
   hide writes a definer notification to the affected writer, owner
   unhide/unban restores, role changes land in `audit_log` (S13
   fixtures, 10 handoff); queue payloads show reporter weight/age
   buckets only, reporter identity absent (S28).
6. **Abuse / rate limits** [S4, S19, S20, S26, E26, P9/F14]: every
   bucket in 03's config table asserted at its number — pen-name
   availability + claim retries: signed-out request denied, Turnstile
   required, per-session and per-IP/64 10/day, uniform timing shape,
   **N scripted probes from one session start failing inside the
   bucket** (S4 enumeration-rate test); stitches/day/writer cap;
   thread-opens/day cap; pre-transaction actions/minute burst bucket
   (lock-contention spam rejected before the thread lock); reports
   20/day; poll `limit` clamped to 100 (`limit=100000` behaves as 100);
   search `limit` clamped to 50 with **one total transaction timeout
   budget** (1-char pathological query returns empty groups inside the
   single budget, S26); magic-link bucket counts successes only;
   gmail dot/plus variants canonicalise to one account and one spool;
   limiter fail-closed under parallel load (kill `DATABASE_URL` in prod
   mode → reject, never admit); spool-Sybil residual documented (caps
   asserted, residual text copied to report). Disposable-domain:
   fixture domain from 12's named list source is rejected at the
   suppression path (S19; if 12 defers the list instead, this case
   asserts the numbered cohort caps that replace it — one of the two,
   matching 12's landed text, recorded in the report).
7. **Deletion residue** [S6/R7, E40-adjacent, P9]: after
   `deleteAccount`, one assertion per table — `user` row kept with
   email scrubbed to `deleted-<sanitisedUserId>@deleted.invalid` (02a/05
   exact format); `account`,
   `verification`, passkey credentials, `session` rows deleted;
   `writer_profiles` tombstone with **every** personal column NULL
   (`timezone`, `read_languages`, `last_signature`,
   `current_hand_mark_id`, display/pen-name fields) and the skeleton
   reserved; the writer's stitches `signature='anonymous'`,
   `display_pen_name`/`hand_mark_id` NULL, pins to their marks nulled;
   `author_links` deleted; keeps by the writer deleted and affected
   `threads.keep_count` recounts exclude them; `reports.reporter_id`
   NULL (rows retained); `invites` deleted on both sides;
   `daily_spool`, follows, blocks, reads, notifications (recipient =
   writer) deleted. Re-registration: the same email may register as a
   **new** writer id, and the old pen name stays taken forever (claim
   probe rejected) — both asserted (R7). Deleted-email magic link is
   suppressed with the uniform shape (timing arm in case 3).
8. **Shared device / client storage** [S17, S36, P9/F1/F2/F11/F22]:
   `e2e/17-redteam/shared-device.spec.ts` two accounts in one browser
   context: sign out A → sign in B asserts B's drafts empty, bell empty
   until poll, `/me` anonymous section not A's, header activity
   signals (spool/seal/unread) cleared, sound mode/offer is B's own
   per-account key (15). Prod-build storage scan: no `ownerPenName`,
   `keepsBy`, `st-sim-v6` backup/quarantine keys in `localStorage`/
   IndexedDB after exercising the HTTP client; IndexedDB draft keys
   contain account hashes, never pen names. Skeleton login absent:
   HTTP build exposes no `signIn({penName})` path (F2).
9. **Private cache headers** [S18, S36, F22]: `/me` document and RSC
   payload carry `Cache-Control: private, no-store` (fetch `/me` with
   A's cookie, then without: no private data served); export route is
   GET + recent-auth + `no-store` (05 handoff; without recent auth →
   denied, no body); poll `private, no-cache`; search responses
   `no-store` + `Referrer-Policy: no-referrer`;
   `/sign-in/continue` asserts `Referrer-Policy: no-referrer` from
   `next.config` headers and the token stripped via `replaceState`
   (S36; header assertion also lives in 14b's flow test — here it is a
   release gate). Health/cron transport (S29): public `/api/health` is
   `{ok, db}` only (job detail requires the `CRON_SECRET` bearer),
   cron handlers reject query-string secrets and accept the header
   only; `job_runs` rows carry counts, no writer-id cursor (09
   handoff fixtures).
10. **Passkey / sessions** [S21]: enrol passkey → `signOutEverywhere` →
    old passkey no longer signs in until re-enrolled under recent auth;
    enrol and delete each write the 12 notice template to `email_log`
    (handoff asserted by template key); account deletion removes
    passkey credentials (cross-ref case 7).
11. **Ban latency** [S35/D-21]: ban a writer (10 action) → their next
    mutation and `/me`/poll fetch are rejected within the stated cookie
    cache window (asserted at the first request after the ban lands;
    status re-read owned by 03 handoff).
12. **Restore drill** [S15, E43]: run 16's `scripts/restore-drill.ts` —
    local preflight in CI **and** one real Neon PITR restore pre-launch
    (recorded in this report; local-only never passes this case):
    step zero invalidates all restored sessions (a pre-restore cookie
    is rejected on the restored DB), tombstone replay per case 7's
    table list (links absent, stitches anonymised, pins/strokes
    nulled, reporters nulled, `keep_count` recount, suppression entries
    recreated so a deleted email's magic link is suppressed on the
    restored DB), skeleton still reserved. Runbook checklist asserted
    in report: export encrypted and deleted after verification, restore
    branch carried no `app_runtime` credential, branch completes under
    its 48 h TTL (16 handoff).
13. **Analytics / audit payloads** [S22, S23, S24]: captured PostHog/
    Sentry/audit bodies contain no stitch text, email, `q=`, token
    URLs, `writerId`, `strokes`, `mutationId`, `authorization`, or
    cookie (13 scrubber fixtures end-to-end); `captureServerError`
    fixture whose `message` embeds an email + stitch text ships code
    and name only; client events on compose/search/auth routes dropped
    wholesale; audit pairing-guard drop writes no `console.error`
    entry (captured console empty, counter incremented); PostHog event
    timestamps hour-aligned and `count_bucket` coarse (payload test,
    S23); `timezone` appears in no serialised payload, log line, or
    analytics event (S24). `email_log` rows: no `user_id`, key is the
   email HMAC (no plain `sha256(email)` value present at launch scale,
   S25), and rows older than 30 days are purged by 09 cleanup
   (fixture-aged row asserted gone). Retention purges (D-48, 09 fixtures):
   `rate_limit_windows` rows expired over 48 h deleted, `job_runs` rows
   over 90 days deleted, and `reports.reporter_id` nulled 90 days after
   dismissal (S28/S30) — each asserted with fixture-aged rows.
14. **Bell / invite actor rules** [P7/F12/F16, E38-consume]: invited
    notification for an inviter whose in-thread stitches are all
    anonymous carries `penName: null` → UI "someone invited you";
    named-in-thread inviter is named; bell quote resolves only the
    notice's own `stitchId` (the F16 false-attribution probe recreated:
    a notice without a resolvable stitch shows no quote, never the
    latest other-hand stitch).
15. **DB validation backstops** [S34, E18]: as `app_runtime`, inserts
    violating per-unit stitch caps (word 1..50 / grapheme ≤400 by unit,
    char ≤120), thread word/char caps, title grapheme cap, or carrying
    Unicode category Cc controls (except newline/tab) / bidi controls
    in title/tags are rejected by CHECK/trigger (fixtures owned by
    02b/05 handoffs; asserted here end to end).
16. **Accepted residuals register** (report section, verbatim into
    `runbooks/redteam-report.md` for privacy-policy sign-off): **R10**
    blocked text present in thread payloads by accepted decision;
    D-47 observer timing/metadata correlation beyond the minute bucket
    (S9 disclosure copy is 10's handoff); within-thread hand grouping
    is by design — the promise is scoped to no to-writer and no
    cross-thread linkage (F18; single-stitch slip colour unchanged in
    v1, optional neutral-knot rendering deferred); deliberate `?q=`
    share links carry words only when shared deliberately (F10);
    availability uniqueness inherently confirms an account exists
    (F14 residual); non-gmail provider alias residual (S19/D-23);
    magic-link lockout residual (S20/D-23). Each entry cites its
    decision/copy source; nothing here is silently green. Report
   checklist also asserts 16's settings log exists with Neon
   aws-us-east-1, PostHog US cloud, Turnstile subprocessor entry, and
   minimum log-retention days recorded (R12/S31); legal-request
   runbook + retention table presence in `docs/DEPLOY.md` is a
   matrix row owned by 16 (S30), not silently skipped here.

## Test plan

All suites above are the test plan, run by one command
`npm run check:redteam` (`scripts/run-redteam.sh` boots the 01 harness
cluster once, runs `tests/redteam/**` as `app_runtime` — including
`tests/redteam/analytics-payload.test.ts`, which carries no
`.integration.` suffix and is therefore invoked by explicit path outside
the integration include (`*.integration.test.ts` only, 01/E28) — then the
Playwright `e2e/17-redteam/**` specs against local DB + fake mailer at
390 px and desktop). CI: the `check:redteam` step owned above runs the
same command on PRs and `main` (S35) — a red step blocks merge; there is
no "run it locally only" path.

## Acceptance criteria

- `npm run check:redteam` runs end-to-end in one command in CI and
  locally; every case green **or** listed in
  `runbooks/redteam-report.md` as a launch blocker with S#/E#/P# id,
  owning plan, exact file, and failing assertion. The S1–S37 matrix in
  the report is complete (no finding without a case or an accepted-
  residual row).
- Launch gate: green suite, or the accepted-residuals register (case
  16) plus any red cases signed by the founder on the report's sign-off
  line (S35; README founder-step handoff). D-47 residual text copied
  verbatim for privacy-policy sign-off.
- No production file edited by this plan (fix-forward rule above).

## Out of scope

Fixes (owning-plan re-runs), external pentest, load testing beyond the
limiter parallel case, OG-image staleness (route deferred post-launch,
R4 — case 4 asserts absence instead), marketing-claims review (gates
A–H sign-off is the founder's).
