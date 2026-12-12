# 12 — Email via Resend: magic links and security notices, suppressed correctly

Outcome: Resend sends magic-link and security-notice email through a
logged, deduped, suppression-aware path run inside the caller's
`after()`. No
digest, no invite email in v1.

Decisions: D-20, D-21 (send counting), D-23 (successful-send counting), D-41.

## Depends on

02a (`email_log` + `email_suppressions` tables in `email.ts` — specified
here, created by 02a; 02b grants only), 03 (rate limits +
`mailer-contract.ts` interface + canonical-email function). Wave 2a: build
against 03's contract in parallel; the `core.ts` wiring swap is a named
post-merge patch (step 5), never a parallel edit. `EMAIL_HMAC_KEY` is
forward-declared in plan 01 — this plan edits no env file.

## Owns (exact paths)

- `src/lib/email/mailer.ts` (Resend impl of 03's `Mailer` interface)
- `src/lib/email/templates.ts` (magic-link, `owner-reveal-alert`,
  `passkey-added`, `passkey-removed` templates)
- `src/lib/email/log.ts` (`email_log` insert/dedupe/status writes)
- `src/lib/email/suppression.ts` (bounce/complaint checks + disposable-domain blocklist)
- `src/lib/email/disposable-domains.ts` (vendored domain list as data; founder refreshes monthly — founder step)
- `src/app/api/webhooks/resend/route.ts` (bounce/complaint → suppressed)

Schema note: `email_log` columns exactly as 02a spells them (`id` uuid PK,
`template_key` text NOT NULL, `dedupe_key` text NOT NULL UNIQUE,
`email_hmac` text NOT NULL, `status` CHECK IN
(`queued`,`sent`,`failed`,`suppressed`), `provider_id` NULL, `attempts`
int CHECK >=0 default 0, `sent_at` NULL, `created_at`; index
`(email_hmac, created_at desc)`; 30-day purge by plan 09) are created by
plan 02a (`email.ts`) from this spec — if absent there, stop and report
(do not add tables here). Suppression storage is 02a's `email_suppressions`
table (`email_hmac` text PK, `reason` CHECK IN (`bounce`,`complaint`),
`created_at` minute-truncated; no email/`user_id` columns; never purged
in v1) behind `isSuppressed` reads and webhook inserts — `app_runtime`
holds SELECT/INSERT per 02b's matrix; absent there, stop and report
likewise. There is
**no `user_id` column** and no raw email anywhere in the table:
`email_hmac` = hex HMAC-SHA256 of the canonical email under
`EMAIL_HMAC_KEY` (server-only secret, never logged), the same key as the
suppression list (S25/E4). `sent_at`/`created_at` are minute-truncated at
insert via `src/lib/time` (02a-owned helper, R8; 02a CHECK).

## Consumes / exposes

Consumes: 03 `Mailer` contract (`mailer-contract.ts`) exactly as 03
spells it — `sendMagicLink({to, url}): Promise<{sent: boolean}>`
(`sent:false` = suppressed path or provider failure, no success counted)
and `sendPasskeyNotice({to, kind: "added" | "removed"}): Promise<void>`
(kind spelling locked to this plan's `passkey-added`/`passkey-removed`
templates) and `sendOwnerRevealAlert({to, stitchId, moderatorId, at}):
Promise<void>` — implemented here against the same log/dedupe path; 03's
`canonicalEmail` applied before every HMAC; 03 rate-limit decision
(only `sent:true` counted by 03 — sequence below).

Exposes: `createResendMailer()`; webhook handler verifying Resend
signature (`RESEND_WEBHOOK_SECRET`, forward-declared in 01);
`isSuppressed(emailHmac): Promise<boolean>`; `isDisposableDomain(domain)`.
This mailer schedules nothing itself: callers run it inside `after()`
from `next/server` (03 `core.ts` for magic links; 10/03 post-commit for
notices and the reveal alert) so sends survive the response on
serverless. Magic-link sequence inside the caller's `after()`
(suppression → send → log → bucket-record callback in 03): canonicalise
(`canonicalEmail`) → HMAC → suppression/disposable check → Resend send
(`Idempotency-Key` = dedupe key) → log row `sent` with provider id →
return `{sent: true}` (03 increments the successful-send bucket only on
`sent:true`). A suppressed or disposable-domain send performs the
same-shape database write instead (one `email_log` row, `status
'suppressed'`, `attempts 1`, `provider_id` null, no Resend call) and
returns `{sent: false}`, so suppressed vs normal paths differ by no
observable write shape; a failed send logs `failed`, returns
`{sent: false}`, and never increments the bucket (security #6, S20).
Preview deployments never use this mailer with the
production key: previews run 03's fake mailer or a dedicated test-mode
Resend key (R14, plan 16 env).

Account deletion interacts as follows (R7): 05 scrubs the deleted user row
to plan 05's exact `'deleted-' || sanitisedUserId || '@deleted.invalid'`
value whose HMAC can never
equal a real canonical email's HMAC, so suppression never blocks the same
human re-registering fresh; this plan adds no suppression entry for
deletions. The retired pen name stays reserved forever (03/05 handoff).

Templates (quiet voice, DESIGN copy rules — lowercase, terminal period, no
exclamation): magic link subject `your link to stitched thoughts.`, body
states the 5-minute life (D-20 — copy must match config), continue URL
only (never a bare verify URL), no stitch text/thread titles/actor names
ever. `owner-reveal-alert` (to founder only): stitch id, moderator id,
timestamp — no writer id, stitch text, or reason. `passkey-added` (kind `"added"`) / `passkey-removed` (kind
`"removed"`): security notice naming only the event and time, no
credential data.

## Steps

1. Log/dedupe write path (dedupe key `magic:<email_hmac>:<tokenHash>` for
   magic links, `<template>:<email_hmac>:<eventHash>` for notices — never
   raw email, never `user_id`).
2. Resend send via SDK, `Idempotency-Key` header = dedupe key; send→log
   runs inside the caller's `after()` (03 core), bucket recorded by 03
   only on `{sent: true}`.
3. Suppression + disposable-domain checks before send (silent same-shape
   suppressed write; disposable list snapshot from the
   disposable-email-domains project vendored into
   `disposable-domains.ts`, refreshed monthly by the founder).
4. Webhook: bounce/complaint → mark log row by `provider_id` + insert
   `email_suppressions(email_hmac, reason, created_at)` ON CONFLICT DO
   NOTHING (`created_at = truncateToMinute(now)`); `isSuppressed` then
   blocks every later send to that HMAC; signature failure → 401.
5. Post-merge patch (after 03 merges, flagged in report): replace the
   dev-transport import in `src/lib/auth/core.ts` with
   `createResendMailer` (one line + import) and delegate its
   `sendMagicLink` to `log.ts` dedupe. All four templates live here from
   the start; 10's reveal alert and 03's passkey notices call them through
   the extended contract.

## Test plan

- Unit: template snapshots (magic 5-minute copy and no token in subject;
  reveal alert carries stitch id but no writer id/stitch text/reason;
  passkey notices carry no credential data); dedupe key + HMAC derivation
  (raw email and unsalted hash absent from every row; two canonical
  forms of one address — gmail dots/plus — dedupe to one HMAC);
  `isDisposableDomain` on listed/unlisted domains.
- Integration (local Postgres + fake Resend transport injected):
  `sendMagicLink` returns `{sent: true}`, writes log row `sent` with
  provider id (03 bucket increment on `sent:true` asserted via 03 limiter
  rows through core's `after()` in 03's test); duplicate dedupe key → one
  send; suppressed address → no Resend call, same-shape `suppressed` log
  row, returns `{sent: false}`, no bucket increment; disposable-domain
  address → identical suppressed path; failed provider send → `failed`
  log row, `{sent: false}`; webhook bounce → suppression blocks next
  send; bad signature → 401; schema assertion: `email_log` has no
  `user_id` column. Response-before-send timing is 03's `after()` test,
  not this mailer's.
- Playwright: none (03/14a flows use fake mailer; note Resend test-mode
  domain requirement for founder in report).

## Acceptance criteria

- Integration green; `grep` shows Resend SDK only under `src/lib/email/**`
  and no `after(` call anywhere in `src/lib/email/**` (callers schedule);
  no digest template/job/setting anywhere in the diff.

## Out of scope

Digest/invite email (D-41), unsubscribe surface (no digest to unsubscribe
from), SMS/Twilio (studio-only, never here), passkey enrolment and
sign-out-everywhere themselves (03 — this plan owns only the notice
templates/sends), reveal decision and cap (10 — this plan owns only the
alert template/send), deletion scrub mechanics (05).
