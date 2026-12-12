# 03 — Auth: Better Auth magic link + passkey, pen-name lifecycle

Outcome: a visitor signs in by email link (5-minute hashed tokens, continue
page), optionally enrols a passkey, claims an immutable pen name atomically,
and lands in a clear claimed/unclaimed state the whole app can gate on.

Decisions: D-12, D-16 (tz at claim), D-20, D-21, D-22, D-23, D-24 as amended
here (writers are 16 or older everywhere; no region select, no region column),
D-25, D-46. Deletion mechanics live in plan 05 (D-07); this plan supplies
`requireRecentAuth`, the skeleton-tombstone rule, and session revocation.

## Depends on

02b (restricted schema, definer functions, passkey credential tables; 02a
tables land first inside the 02 sequence). Wave 2a with 06, 12, 13: this plan
merges against the frozen contracts — 12's Resend impl and `core.ts` swap land
after this plan (see exception below), 04's domain validators are consumed
read-only.

## Owns (exact paths)

- `src/lib/auth/core.ts`, `magic-link-continue.ts` (copied from studio-stack,
  tenancy stripped), `canonical-email.ts`, `mailer-contract.ts` (interface
  only), `require-writer.ts`, `recent-auth.ts`, `passkey.ts`, `cleanup.ts`,
  `turnstile.ts` (plain-`fetch` verifier, no SDK), `fake-mailer.ts`
  (dev/preview `Mailer` impl, unreachable in production)
- `src/lib/auth/claim-action.ts` — **owns `claimPenName` +
  `checkPenNameAvailability` Server Actions** (plan 05 must not redefine them)
- `src/lib/auth/sessions.ts` — owns `listMySessions` + `signOutEverywhere`
  Server Actions (nobody else revokes sessions or passkeys)
- `src/lib/auth/set-timezone.ts` — owns the `setTimezone` Server Action
  (monthly guard + audit; plans 05/14b must not redefine it)
- `src/app/api/auth/[...all]/route.ts`
- `src/app/(app)/sign-in/continue/page.tsx`, `src/app/(app)/sign-in/page.tsx`
  (server pages only; dialog UI is plan 14b)
- `src/lib/rate-limit.ts`, `src/lib/rate-limit-postgres.ts` (studio copy,
  Postgres-only in production per D-23). `rate-limit.ts` owns the `RATE_LIMITS`
  bucket table — every limit number in plans 03/05 (and the search row
  enforced by 07) is a constant there, never a literal in an action. Plan
  08's poll deliberately has no bucket row (client cadence + `limit` clamp
  ≤100 only, per S19 — pf-read handoff).
- `e2e/03-auth/` (Playwright specs; `playwright.config.ts` + `e2e/` skeleton
  are plan 01's)

Authorised exception (ordered, not parallel): after this plan merges, plan 12
makes the one-line mailer import swap in `core.ts` as a named post-merge patch
(12 §Steps step 5). Nobody else edits `core.ts`; nobody edits `next.config.ts`
here (the `/sign-in/continue` response header entry is plan 14b's — see Steps).

## Consumes / exposes

Consumes: 02b tables + definer functions (all caller identity derived in SQL
from the session-token-hash GUC below); 12's `Mailer` implementation behind
`mailer-contract.ts`; 04's `validatePenName`/`normalizePenName`/
`penNameSkeleton` (domain, pure); 13's `audit(db, entry)` helper (interface
only — 13 lands in the same wave); `src/lib/time` `truncateToMinute` (plan 02a
owns the module per 02a §Owns, with `isMinuteTruncated`; this plan imports
it, never copies it); env declared by
plan 01: `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`,
`MAIL_TRANSPORT` (`fake` selects `fake-mailer.ts` in dev/previews, R14).

Exposes:

- `auth` (Better Auth instance): `emailAndPassword` disabled, magic-link plugin
  (`storeToken:"hashed"`, 5-min life from one `MAGIC_LINK_TTL_MS` constant,
  `disableSignUp:false` — sign-up rides the link), passkey plugin from the
  `better-auth` version pinned by plan 01 (this plan changes no dependencies
  and performs no plugin-availability check — see Steps), cookie cache 5 min,
  session 30 d / `updateAge` 1 d, secure cookies tied to base URL. No ip/ua
  written (columns absent, D-21). The adapter writes minute-truncated
  `created_at`/`updated_at` on `user`/`session`/`account`/`verification` and
  passkey `created_at`/`last_used_at` (via `src/lib/time` `truncateToMinute`,
  so the 02a CHECKs hold); `expires_at` deadlines are written as
  better-auth computes them, excluded from those CHECKs. The adapter's
  `findUserByEmail` calls 02b `restricted.user_by_email(canonical)` (#11,
  exact stored-email match, no GUC) with `canonical = canonicalEmail(email)`
  — sign-up stores that same canonical form (Step 4), so storage and lookup
  canonicalisation agree; the adapter never SELECTs `user.email` directly
  (no grant exists) and never UPDATEs `user.email` (the deletion scrub is
  `tombstone_self()` #17's, plan 05).
- `Mailer` contract (`mailer-contract.ts`, this plan owns the interface;
  plan 12 owns the Resend impl + templates): `sendMagicLink({to, url}):
  Promise<{sent: boolean}>` (`sent:false` = suppressed path taken, no provider
  call — core counts the success buckets only on `sent:true`),
  `sendPasskeyNotice({to, kind: "added" | "removed"}): Promise<void>` (kind
  spelling locked to plan 12's `passkey-added`/`passkey-removed` templates),
  and `sendOwnerRevealAlert({to, stitchId, moderatorId, at}):
  Promise<void>` (plan 10 calls it on every successful reveal, R11; plan 12
  implements it against the same log/dedupe path). `canonical-email.ts`
  exports `canonicalEmail(email): string` — plan 12 applies it before every
  HMAC (svc handoff). `fake-mailer.ts` implements all three (captures to an
  in-memory outbox readable by Playwright); the factory in `core.ts` selects
  it iff `MAIL_TRANSPORT==="fake"` (16 preview/dev transport, R14 — env name
  declared by plan 01) and throws at init only when fake is selected
  together with a production `RESEND_API_KEY` present (production-mode
  preview builds set `MAIL_TRANSPORT=fake` with no production key — fake
  must select cleanly there). Plan 12's
  post-merge patch swaps the production factory to `createResendMailer`.
- `getSessionWriter()`: `{userId, claimed, status, role} | null` — re-reads
  `writer_profiles.status` fresh (cookie cache never satisfies a mutation).
  Returns exactly those four fields: never `timezone`, never `email`.
- `requireWriter()` (throws `signed-out` for no session, `not-allowed` for
  unclaimed/banned/deleted), `requireRecentAuth()` (forces a fresh DB-backed
  session read bypassing the cookie cache; session `createdAt` <10 min else
  `not-allowed`), `sessionTokenHash()` (SHA-256 hex of the raw session token
  from the verified server-side session), and
  `setWriterGuc(tx, sessionTokenHash)` — plans 05/06 call it as the first
  statement of every definer-touching transaction:
  `await tx`set_config('app.session_token_hash', ${hash}, true)``.
  Transaction-local only (`true`): session-level `SET` is forbidden, every
  definer call runs inside `sql.begin`, and signed-out reads skip definer
  calls entirely. There is no writer-id parameter and no `app.recent_auth`
  GUC anymore: definers join the `session` table on the token hash and derive
  both the writer and recent-auth (`session.created_at` <10 min) in SQL. The
  old `(tx, userId, recentAuth)` signature is deleted wherever cited.
  `session.token` stores exactly this sha256 hex (02a/02b identity
  convention); the raw token never reaches SQL (pf-schema handoff).
- `verifyTurnstile(token: string): Promise<boolean>` (`turnstile.ts`): plain
  `fetch` POST to `https://challenges.cloudflare.com/turnstile/v0/siteverify`
  with `secret=TURNSTILE_SECRET_KEY`, `response=token`. Returns `true` only on
  HTTP 200 with `success:true`; network error, timeout (5 s `AbortSignal`),
  or any other shape returns `false` (fail closed). No Turnstile SDK anywhere.
- `RATE_LIMITS` + `rateLimitAllow(bucket, subject)` /
  `rateLimitRecord(bucket, subject)` (`rate-limit.ts`). `Allow` never writes;
  `Record` writes one window hit. Attempt buckets record synchronously before
  work; success buckets record only on success. Table (bucket: limit/window/
  subject — all enforced fail-closed on Postgres):
  `magic-link-email` 5 successful sends/15 min/canonical email;
  `magic-link-ip` 30 attempts/1 min/IP /64;
  `cohort-signup-ip` 5 successful sends/1 day/IP /64;
  `cohort-signup-domain` 20 successful sends/1 day/registrable domain;
  `availability-session` 10 attempts/1 day/session;
  `availability-ip` 10 attempts/1 day/IP /64;
  `claim-session` 10 attempts/1 day/session; `claim-ip` 10 attempts/1 day/IP /64;
  `publish-burst` 20 attempts/1 min/writer (enforced by 05);
  `publish-writer` 30 successful publishes/1 day/writer (05);
  `thread-open-writer` 10 successful opens/1 day/writer (05);
  `invite-burst` 10 attempts/1 min/writer (05);
  `invite-writer` 10 attempts/1 day/writer (05);
  `report-burst` 10 attempts/1 min/writer (05);
  `report-writer` 20 attempts/1 day/writer (05);
  `search-ip` 60 attempts/1 min/IP /64 (enforced by 07);
  `set-timezone` 10 attempts/1 day/session.
  Every window row carries `expires_at = window_end + 48 h`; plan 09 cleanup
  deletes expired rows (this plan owns the stamps, 09 owns the purge).
- `claimPenName({penName, timezone, readLanguages, acceptTerms,
  ageAttestation, turnstileToken})`: requires a signed-in unclaimed session
  (already claimed → `not-allowed`); `ageAttestation` must be the literal
  `true` — `false`/missing → `not-allowed` and no row is created (the attested
  rule is 16-or-older everywhere; there is no region input). Records
  `claim-session` + `claim-ip` attempts; `verifyTurnstile` false →
  `rate-limited`; bucket full → `rate-limited`. Validates the pen name
  (3–20 graphemes, NFC, reserved/profanity/skeleton via domain; taken,
  reserved, and confusable all → `invalid-pen-name`), `timezone` via
  `Intl.supportedValuesOf("timeZone")`, `readLanguages` against the domain
  language list. Failure responses (taken/invalid/turnstile/bucket) are padded
  to `RESPONSE_PAD_MS = 300` minimum elapsed before returning. Success path is
  one transaction calling 02b definer `create_writer_profile(penName,
  skeleton, timezone, readLanguages, termsVersion)` (02b §Schema #10 exact
  5-argument signature — the definer derives the writer from the
  session-hash GUC, inserts only that writer's `writer_profiles` row with
  `status='active'`/`role='writer'`, and stamps
  `age_attested_at = date_trunc('minute', now())` itself: no
  caller-supplied timestamp exists to backdate, and the checked call,
  gated by this action's literal-`true` `ageAttestation` check above, is
  the 16+ attestation (R6). The action input has no role/status fields.
  `terms_version = TERMS_VERSION` (constant in
  `claim-action.ts`, `"v1"`, passed as `termsVersion`), `tz_changed_at = NULL`. Skeleton
  UNIQUE (query includes `status='deleted'` tombstones) is the race guard;
  unique violation → `invalid-pen-name`. Immutable thereafter; no rename path.
  Turnstile is verified here only: the resumed trial publish in plan 05 does
  not re-verify.
- `checkPenNameAvailability(penName, turnstileToken)`: requires a signed-in
  unclaimed session (no session → `signed-out`; already claimed →
  `not-allowed`); records `availability-session` + `availability-ip`;
  Turnstile false or either bucket full → `rate-limited`. Both answers padded
  to the same 300 ms floor. Returns only `{available: boolean}` (D-25 oracle
  bound). Skeleton lookup includes deleted tombstones.
- `setTimezone({timezone})` (`set-timezone.ts`): claimed writer only; records
  `set-timezone` attempts (full → `rate-limited`); IANA-validates; guard —
  `tz_changed_at` set and <30 days old → `not-allowed` (claim leaves it
  `NULL`, so the first change is always allowed). One transaction updates only
  the caller's own row (`WHERE user_id = sessionUserId`): `timezone`,
  `tz_changed_at = truncateToMinute(now)`; then `audit(db, {actorUserId,
  action: "set_timezone"})` — the audit entry never contains the timezone
  value, an email, or any stitch id.
- Passkey: `registerPasskey`/`listPasskeys`/`deletePasskey` via plugin routes
  under `/api/auth/passkey/*`; enrol and delete require recent auth; on
  enrol/delete commit, `sendPasskeyNotice` fires (failure logged/metered,
  never fails the action); magic link always remains available.
- `listMySessions()`: fresh DB read of the caller's own sessions →
  `Array<{id, createdAt, expiresAt, current: boolean}>` (`current` = token-hash
  match; token and hash never returned).
- `signOutEverywhere()`: recent auth required; one transaction deletes all of
  the caller's `session` rows and all passkey credential rows (revoking
  passkeys too — a passkey enrolled by anyone with a fresh session must not
  survive this action; the writer re-enrols after the next magic-link
  sign-in). Returns `{sessionsRevoked, passkeysRevoked}` counts. Client-store
  wiping on this response is plan 14a's (draft keying, cache purge).

## Steps

1. **Passkey wiring only:** import the passkey plugin from the `better-auth`
   version pinned by plan 01 (plan 01's §Steps owns the plugin-availability
   verification and the pin; 02b owns the credential tables). This plan edits
   no dependency and runs no version inspection. Wire plugin routes +
   enrol/delete recent-auth + post-commit `sendPasskeyNotice`. Never
   hand-roll WebAuthn (D-22).
2. Copy `magic-link-continue.ts` callback validation/storage + tests from
   studio (reject `//evil`, `%2F%2F`, backslashes, controls, dot segments);
   strip studio tenancy/org hashing.
3. Wire `core.ts`: the whole send sequence (suppression check → mailer call →
   `email_log` write in 12 → success-bucket recording) runs under Next
   `after()` scheduled here in `core.ts` (plan 12's impl performs send+log
   when invoked; this plan records the success buckets on `sent:true`) so
   the response never waits on it and identical responses hold
   for known/new/banned/deleted emails (a previously deleted email simply
   has no user row after plan 05's scrub — the request takes the new-sign-up
   path and the writer re-registers as a brand-new unclaimed account; the old
   pen name stays skeleton-reserved forever). Suppression key is
   `HMAC(canonicalEmail)` via plan 12's `isSuppressed` (no `user_id` join).
   The suppressed path performs the same-shape `email_log` write
   (`status='suppressed'`) with no provider call and records no success
   bucket. Continue URL rewrite as copied. `Referrer-Policy: no-referrer` for
   `/sign-in/continue` is set via `next.config` `headers()` — plan 14b owns
   that headers-only entry; do not add `headers()` to the page file.
   Fake-mailer factory wiring here (fake selected iff
   `MAIL_TRANSPORT==="fake"`; init throws only when fake is selected
   together with a production `RESEND_API_KEY` present). Adapter timestamp
   writes truncated per Exposes (auth `expires_at` excluded).
4. Canonical email (D-23) at request + storage — gmail dot/`+tag` stripping
   only; non-gmail aliases stay distinct accounts (accepted residual; cohort
   buckets above bound them). Implement `RATE_LIMITS` + allow/record in
   `rate-limit.ts` (Postgres store only, fail closed: missing `DATABASE_URL`
   in production throws, never falls back to memory; every window row stamped
   `expires_at = window_end + 48 h`). Synchronous pre-response: record
   `magic-link-ip` attempts and check `magic-link-email` + both cohort buckets
   (full → suppressed path, identical response). In the `after()` sequence,
   on `sent:true` record `magic-link-email` + `cohort-signup-ip` +
   `cohort-signup-domain`. Per-IP subjects hash the /64 network (IPv6) or the
   address (IPv4) before storage; plaintext IPs are never stored. The
   disposable-domain blocklist is deferred post-launch (no list source adopted
   in v1; the two cohort buckets are the compensation). Accepted lockout
   residual (D-23, S20 — stated in plan 10's privacy copy): an attacker who
   solves Turnstile can fill the 5-per-15-min per-email bucket and lock a
   victim's sign-in while filling their inbox.
5. Claim + availability + `setTimezone` actions exactly as exposed above
   (definer insert, literal-`true` age attestation, Turnstile, buckets,
   300 ms padding, truncated stamps, audit without tz value). Skeleton
   tombstone rule: availability and claim race checks query
   `writer_profiles` including `status='deleted'` rows — deletion keeps the
   row and its skeleton forever (plan 05).
6. `setWriterGuc` + `sessionTokenHash` helpers; `listMySessions` +
   `signOutEverywhere` (sessions file).
7. Continue page: renders Continue button, POSTs verify, `replaceState`
   strips token, no analytics/Sentry client script on this route (plans 13/14b
   must honour — noted; asserted by the Playwright header check below).

## Test plan

- Unit: canonical-email table (gmail dots/plus, googlemail, non-gmail plus
  preserved, NFC); callback validation corpus copied from studio; tz
  validation; `RATE_LIMITS` snapshot (every bucket named above exists with
  its limit/window; unknown bucket throws); `verifyTurnstile` against mocked
  `fetch` (200+`success:true` → true; `success:false`, non-200, reject,
  abort → false); age-attestation gate (`ageAttestation !== true` →
  `not-allowed`, no insert attempted).
- Integration (local Postgres): request link → token stored hashed, 5-min
  expiry → continue GET does not consume → POST verifies once, replay fails;
  claim race (two concurrent same-skeleton claims, one wins, loser →
  `invalid-pen-name`); claim with reserved/confusable name rejects; claim
  without attestation rejects and leaves no `writer_profiles` row; claimed
  row has `role='writer'`, `status='active'`, minute-truncated
  `age_attested_at`, `tz_changed_at IS NULL`; unclaimed user reads but
  `requireWriter` rejects writes; banned user's link response identical, no
  send, same-shape suppressed `email_log` row written (assert via 12's table
  once landed, else limiter rows show no success recorded); banned-vs-normal
  (suppressed-vs-valid) response-time delta bounded (<100 ms p95 over 20
  samples each — S20 timing test owned here);
  availability: signed-out → `signed-out`, claimed session → `not-allowed`,
  missing/bad Turnstile → `rate-limited`, 11th probe in a day (session
  bucket) → `rate-limited`, taken and free answers both ≥300 ms elapsed;
  claim Turnstile failure → `rate-limited` with no profile row;
  GUC pool-contamination: writer A's definer tx then writer B's definer tx on
  the same physical pooled connection — B's `my_anonymous_stitches()`-equivalent
  definer call sees only B's rows (forged writer-id GUC has no effect: only
  `app.session_token_hash` is honoured); fake-mailer production guard
  (`MAIL_TRANSPORT=fake` + production `RESEND_API_KEY` present → auth init
  throws; `NODE_ENV=production` + `MAIL_TRANSPORT=fake` without the key →
  fake selects and captures); adapter-written auth/passkey timestamps are
  minute-truncated (adapter-created rows pass the 02a CHECKs, `expires_at`
  untouched); adapter `findUserByEmail` finds the account by canonical
  email (incl. a gmail dot/plus variant) through `user_by_email` #11;
  cohort caps
  (6th successful send for distinct emails from one IP /64 in a day →
  suppressed path: identical response, no provider call, no success bucket);
  `setTimezone`: first change succeeds, second within 30 days →
  `not-allowed`, audit row contains no timezone value;
  passkey: enrol → `signOutEverywhere` → old passkey sign-in rejected →
  magic-link sign-in → re-enrol under recent auth succeeds; enrolment notice
  captured by mailer (fake in test).
- Playwright (`e2e/03-auth/`, config by 01; with 14b's dialog; local DB + fake
  mailer outbox): `claim-flow.spec.ts` — full email → continue → claim →
  signed-in flow at 390 px, link read from the fake outbox (never Resend);
  expired-link copy; `continue-headers.spec.ts` — `/sign-in/continue`
  response carries `Referrer-Policy: no-referrer`.

## Acceptance criteria

- Integration + Playwright suites above green; `grep` shows no ip/user_agent
  writes, no in-memory rate-limit fallback reachable in production mode, no
  Turnstile SDK import (`turnstile` package absent), no session-level GUC
  (`set_config(..., false)` and `SET app.` absent under `src/lib/auth` and
  `src/lib/writes`), `app.writer_id`/`app.recent_auth` absent everywhere,
  fake mailer throws at init only when `MAIL_TRANSPORT=fake` is selected
  together with a production `RESEND_API_KEY` present (production-mode
  previews without the key select fake cleanly; guard tests green).
- Passkey enrol-after-sign-in works in a real browser test (plugin + tables
  pinned by 01/02b before this plan starts; no silent omission path remains).

## Out of scope

Social sign-in (deferred, D-22), email templates/sending (12; this plan owns
only the `Mailer` contract + fake impl), dialog UI (14b), account deletion
transaction (05 owns; 03 supplies `requireRecentAuth`), `next.config.ts`
headers entry (14b owns), disposable-domain blocklist (deferred post-launch;
cohort buckets above compensate), legal pages/copy (10).
