# 10 — Moderation queue, global hide, steward roles, safety page

Outcome: stewards triage reports in a queue and hide content globally; the
owner alone can break-glass reveal a writer id under recent auth, a daily
cap, a founder alert, and an HMAC audit; public safety, privacy, and terms
pages state the rules. This closes marketing Gate B's backend half.

Decisions: D-08 as amended (HMAC reveal audit), D-10 as amended (block =
hidden in your reading), D-25 (report intake is 05), D-31, D-35
(invalidation), D-45, D-46, D-47.

## Depends on

02a (`reports`, `moderation_actions` tables), 02b (grants, restricted
reveal, `set_writer_status`/`set_writer_role` definers,
`notify_writer_of_hide` definer — see Consumes), 03 (`requireWriter`,
role checks), 05 (report intake rows), 06
`invalidateThreads`/`invalidateWriter` helpers, 11 merged first
(`clearMarkPins` — this plan is wave 3, after wave-2b 11), 12 mailer for
the reveal alert. Env names `MODERATOR_DATABASE_URL`,
`FOUNDER_ALERT_EMAIL` are forward-declared in plan 01 — this plan edits
no env file. There is no reveal env var: the daily cap is
`restricted.reveal_limits.daily_cap` (seeded 5, enforced inside
`restricted.moderator_reveal`) and the audit HMAC key is the
founder-inserted `restricted.reveal_hmac_key` row (D-08/R11).

## Owns (exact paths)

- `src/lib/moderation/queue.ts` (grouped-by-stitch queue reads, reporter-weight tiers)
- `src/lib/moderation/actions.ts` (steward-only `hideStitch`, `hideThread`,
  `hideHandMark`, `dismissReports`; owner-only `unhideStitch`, `unhideThread`,
  `unbanWriter`, `setWriterRole`, `getReportReporters`)
- `src/lib/moderation/reveal-client.ts` (owner reveal via `MODERATOR_DATABASE_URL`)
- `src/lib/moderation/safety-content.ts` (all public safety copy as data;
  also owns the v1 `reports.reason_code` list: `unspecified` only)
- `src/lib/moderation/legal-content.ts` (privacy + terms copy as data;
  founder/counsel supply final text before launch — founder step)
- `src/app/(app)/safety/page.tsx` (public safety page)
- `src/app/(app)/privacy/page.tsx`, `src/app/(app)/terms/page.tsx` (public legal pages)
- `src/app/(app)/admin/moderation/page.tsx` + `.../admin/moderation/queue-client.tsx`
  (steward/owner-gated queue UI, built from `@/ui` per `AGENTS.md`;
  `force-dynamic` with `Cache-Control: private, no-store`)

The moderator login is used only inside this plan (`actions.ts` hide/unhide/
ban transactions and `reveal-client.ts`), each on its own pooled connection
(`max:1`, never logged URL); the web app runtime login never writes
`hidden_at`, `role`, or `status` (02b grant matrix).

## Consumes / exposes

Consumes: 05 `reports` rows exactly as 02a spells them (`id` uuid,
`reporter_id` FK→`user`, `stitch_id` FK, `hand_mark_id` FK NULL,
exactly-one-of `stitch_id`/`hand_mark_id` CHECK, `reason_code`
NOT NULL CHECK ≤32 chars, `note` NULL ≤280, `status` IN
(`open`,`dismissed`,`actioned`), `created_at`, `decided_at` NULL; v1
intake is stitch-only: plan 05 server-sets `reason_code='unspecified'`,
`note=NULL` — `'unspecified'` is the single v1 code in this plan's owned
code list in `safety-content.ts`, ratified here (the v1 client sends no
reason, and no client reason text is stored); 02b
`restricted.moderator_reveal(stitch_id uuid, reason text) RETURNS uuid`
(owner session token hash in via the `app.session_token_hash` GUC,
writer id out; owner role, recent-auth <10 min, daily cap and audit
`hmac_pair` all enforced/computed in SQL); 02b
`restricted.notify_writer_of_hide(stitch_id uuid, thread_label text)
RETURNS int` definer (moderator EXECUTE, steward/owner role checked in
SQL; resolves the author from `restricted.author_links` inside SQL and
inserts one generic `kind='moderation'` notification, returns the count
only — the author id never reaches app code, D-31); 11
`clearMarkPins(markId)`; 06
`invalidateThreads`/`invalidateWriter` helpers (call after hide/unhide
commits); 13 `audit(db, entry)` for every action below; 12 mailer for the
reveal alert template.

Exposes:

- Queue: open reports grouped by stitch. Steward DTO per row is exactly
  `{stitchId, stitchText, threadTitle, signature, reportCount, weightTier,
  reporterAgeBucket, oldestAt}` — `weightTier` is `new|established|trusted`
  (Σ reporter weights by account age bucketed: new accounts weight ~0,
  D-08) and `reporterAgeBucket` is `0-7d|8-30d|31-365d|365d+` for the
  highest-weight reporter. No author `user_id`, email, reporter pen name
  or note ever appears in the steward DTO or the steward UI. Reporter
  identity is owner-only via `getReportReporters(stitchId)` (owner role
  re-read in-tx). Ordered weight desc then oldest (`oldestAt` is the
  minute-truncated stored `created_at`, R8). The queue UI states plainly:
  stewards cannot reveal writer ids.
- Actions: role `steward|owner` is enforced inside SQL by the 02b
  definers behind the moderator login — `restricted.set_writer_status(
  target_user_id, new_status)` for ban/unban, `restricted.
  set_writer_role(target_user_id, new_role)` for role changes (an
  app-layer re-read alone never suffices; no direct `role`/`status`
  UPDATE grant exists) — every action writes a `moderation_actions` row
  exactly as 02a spells it (`actor_id`, `action` IN (`hide_stitch`,
  `hide_thread`, `hide_mark`, `dismiss`, `ban`, `unban`,
  `unhide_stitch`, `unhide_thread`) — `stitch_id`/`thread_id`/
  `hand_mark_id` per 02a's target CHECKs (`ban`/`unban`/`dismiss`: all
  three NULL, ban/unban target writer only in the `writer:<id>:` prefix
  of `reason_internal`), `reason_internal` NOT NULL ≤500 chars (02a
  CHECK; app requires non-empty), `created_at` minute-truncated) plus a 13 `audit(db, entry)`
  entry in the same transaction. `dismissReports` sets
  `status='dismissed'` and `decided_at = truncateToMinute(now)`.
  `hideStitch`
  sets `stitches.hidden_at` and calls
  `notify_writer_of_hide(stitchId, threadLabel)` in the same tx
  (`threadLabel` computed here from the thread row already selected
  under the moderator login; generic moderation actor text, no steward
  pen name);
  hiding an opening stitch sets both `stitches.hidden_at` and
  `threads.hidden_at` in one transaction so the thread leaves
  feeds/search/profile/body reads (06 predicate). `hideThread` sets
  `threads.hidden_at` (and the opening stitch's `hidden_at`). `hideHandMark`
  sets `hand_marks.deleted_at` and then calls 11's
  `clearMarkPins(markId): Promise<string[]>` unconditionally — pins null
  exactly like a writer clear, returned thread ids invalidated (R3; there
  is no per-reporter `mark_hides` in v1). Owner-only reversals:
  `unhideStitch`/`unhideThread` clear the matching `hidden_at` columns,
  `unbanWriter(userId)` calls `restricted.set_writer_status(userId,
  'active')`, same audit + notification pattern.
  `banWriter(userId, reasonInternal)` is owner-only and calls
  `restricted.set_writer_status(userId, 'banned')`.
  `setWriterRole(userId, role: 'writer'|'steward')` is the owner-only
  Server Action for steward appointment, calling
  `restricted.set_writer_role(userId, role)` (the only supported path —
  direct owner SQL role grants are forbidden because they bypass
  `audit_log`).
  After any hide/unhide commits, invalidate thread/writer caches (D-35).
- Reveal (owner only): `revealWriter(stitchId, reason)` connects as
  `app_moderator` and calls `restricted.moderator_reveal(stitch_id,
  reason)` presenting the owner's session token hash via the
  `app.session_token_hash` GUC; SQL derives the caller, checks
  `role='owner'`, recent-auth (session `created_at` <10 minutes), the
  daily cap (`restricted.reveal_limits.daily_cap`, seeded 5) and
  `length(reason) <= 500`, and writes the `restricted.reveal_audit` row
  with `hmac_pair` = HMAC-SHA256 over `writer_id || ':' || stitch_id`
  computed in SQL from the founder-inserted
  `restricted.reveal_hmac_key` row (`moderator_id, stitch_id, hmac_pair,
  reason, created_at` — never a plain hash, never a plaintext pair,
  never an env var) (D-08/R11, S1). App-side gate before the call
  (stricter, stays): `reason` required, ≤280 chars, rejected if it
  contains the target stitch's text as a substring. Every successful
  reveal then sends the founder alert email (12 `sendOwnerRevealAlert`
  to `FOUNDER_ALERT_EMAIL`: stitch id, moderator id, timestamp — no
  writer id, stitch text, or reason); an alert-send failure is reported
  via 13 `captureServerError` and never undoes the reveal or its audit
  row. Returns writer id **only** (no email — email needs founder's
  separate owner-console step, README). Steward callers get
  `not-allowed` before any DB touch; a direct `app_moderator` connection
  with a forged GUC and no valid owner session is denied by 02b
  (integration test below).
- Safety page content (from `safety-content.ts`): who moderates (founder +
  named stewards, roles not pen-name doxxing), same-day target, hide vs
  "anonymous forever" explainer (restricted-access wording per D-47),
  age rule verbatim: "writers here are 16 or older.", block semantics
  verbatim substance: blocking hides a hand in your reading — it does not
  delete or withhold the text, and hide/report is the remedy for abuse
  (R10), no DMs, how to report/block, court-order posture one line. Quiet
  lowercase voice per DESIGN.
- Privacy page content (from `legal-content.ts`, founder/counsel text):
  subprocessors and regions verbatim — Neon (aws-us-east-1), Vercel
  (iad1), Resend, PostHog US cloud, Sentry, Cloudflare Turnstile (R12);
  search words in entry URLs (`/search?q=…`) persist in browser history
  and platform request logs, with retention set to the minimum the
  platforms allow; observer timing disclosure — anyone can watch public
  feeds/search and learn the minute a stitch landed, and metadata
  (form, language, tags, counts, minute) can cluster one writer's threads
  (S9/D-47); vendor access — PostHog and Sentry receive only
  hour-bucketed aggregate events and scrubbed error codes/names, never
  stitch text, search queries, or writer↔stitch pairings (S23/D-47);
  block's accepted meaning — blocking hides a hand in your reading only,
  the text remains in thread payloads, and hide/report is the abuse
  remedy (R10/D-47); hand-mark strokes persist in backups until the backup window
  expires even after a clear (S16); retention table verbatim from plan 09
  (`email_log` 30 days, `job_runs` 90 days, rate-limit rows 48 hours,
  dismissed-report reporter links 90 days, read notifications 12 months,
  `audit_log` retained pending counsel direction); legal-request contact
  (founder step). Terms page from the same data file.

## Steps

1. Queue query with tier/age buckets (no author or reporter identity in the
   steward DTO) + owner-only `getReportReporters`.
2. Hide/unhide/dismiss/ban/unban/`setWriterRole` actions on the moderator
   login: definer role checks (`set_writer_status`/`set_writer_role`),
   `moderation_actions` + 13 `audit(db, entry)` rows,
   `notify_writer_of_hide` on hide, opening-hide sets both columns,
   `clearMarkPins` for mark hide, invalidation calls after commit.
3. Reveal client on separate pooled connection (own pool `max:1`, never
   logged URL): session-token-hash GUC, owner + recent-auth + daily cap
   (`reveal_limits.daily_cap`) + SQL `hmac_pair` inside
   `moderator_reveal`, app-side reason gate (≤280, stitch-text-free),
   founder alert via 12 on every success.
4. Safety, privacy, and terms routes + content data; queue UI (tier/age
   buckets, stewards-cannot-reveal notice, owner reporter view, hide/
   dismiss with reason field required to enable hide); admin
   `Cache-Control: private, no-store` headers.

## Test plan

- Unit: reporter weighting (Sybil burst of new accounts scores tier `new`
  below one `established` report); queue DTO scan (no `userId`/`email`/
  reporter fields); reveal reason validation (>280 chars and
  stitch-text-containing reasons reject); safety/privacy content snapshots
  assert the verbatim 16+ sentence, block semantics, subprocessor list,
  and retention numbers.
- Integration (local Postgres): steward hides stitch → `hidden_at` set,
  notification row written with generic actor, `moderation_actions` +
  audit rows written, thread cache invalidated (06 test seam); opening
  hide sets both `stitches.hidden_at` and `threads.hidden_at`; steward
  `hideHandMark` → pins NULL via `clearMarkPins` and affected threads
  invalidated; owner unhide restores visibility + audit row; owner unban
  via `set_writer_status` clears `status`; `setWriterRole` via
  `set_writer_role` writes `audit_log` entry; steward reveal attempt →
  `not-allowed`, zero reveal-audit rows; reveal without recent auth →
  denied; 6th successful reveal in a day at seeded
  `reveal_limits.daily_cap = 5` → denied; successful reveal returns id
  only, writes `reveal_audit` row with SQL-computed `hmac_pair` (no
  plaintext pair or writer column), and sends exactly one founder alert
  (fake mailer asserted); forged-GUC direct moderator connection denied;
  writer-role hide attempt → rejected.
- Playwright: steward queue flow (report seeded → queue shows tiers and
  buckets only → hide → thread page shows hidden state quietly; owner
  reporter view visible, steward view has no reporter control); safety,
  privacy, and terms pages render signed-out at 390 px; admin route
  asserts `Cache-Control: private, no-store`.

## Acceptance criteria

- Integration + Playwright green; `grep` proves `MODERATOR_DATABASE_URL`
  used only in `reveal-client.ts` and `moderation/actions.ts`; reveal
  audit contains the SQL-computed `hmac_pair` only (no plaintext
  writer+stitch pair, no unsalted hash, no reveal env var in the diff);
  steward queue payload carries no author id, email, or
  reporter identity (DTO scan test).

## Out of scope

Report filing (05), per-reporter mark hide (`mark_hides` dropped from v1,
R3), legal review/final text of copy (founder/counsel, README),
legal-request runbook and preservation-hold handling (16 — a legal hold
overrides self-deletion until released), PITR replay (16).
