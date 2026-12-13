# 21 — Lifecycle email: consent ledger, text-free letters, one mail a day

Outcome: opted-in writers receive at most one lifecycle letter per writer
per local spool day — the Today's Line letter first, otherwise the newest
move of the bell since they last read, coerced into one coalesced digest —
sent from an owned lifecycle identity on its own aligned subdomain, never
from `sign-in@`, never quoting stitch words. Every lifecycle stream is
off by default, unticked at claim, and separately withdrawable by footer
link, RFC 8058 one-click, or the preference centre on `/me`, without a
login wall. Consent is an append-only ledger tied to the account, kept
for the life of the account, and dies with deletion; suppression stays
HMAC-only and permanent (F-2). The bell stays instant and in-app; email
is the morning memory of the bell, capped at one per writer per day,
deferred through quiet hours (21:00–07:00 writer-local), and switched
off entirely unless the founder sets `LIFECYCLE_EMAIL_ENABLED` (G2).
Transactional mail (magic link, passkey notices, reveal and budget
alerts) is unchanged and unaffected by every switch in this plan.

Decisions: D-04 (identity derives in SQL; lifecycle jobs read the
recipient's own consent and timezone server-side, never a
caller-supplied writer id), D-16/D-26 (the claimed IANA timezone is the
only send clock; it is never serialised, logged, or emailed), D-23
(canonical email + HMAC suppression, fail-closed rate limits on the
unsubscribe surface), D-27 (one baseline migration, regenerate),
D-40/D-54 (cron shape: Hobby-safe daily fan-out with opportunistic
drain; hourly only behind Vercel Pro), D-41 as amended by **D-54**
(digest exists now, text-free at launch; the named-quote tier is not
built and needs its own amendment plus founder sign-off before any
quote ships), D-43 (the simulator shows preferences and a fake outbox;
it sends nothing), D-45 as amended narrowly by **D-54** (PostHog gains
exactly one event, `preference_changed {kind}`, hour-bucketed; email
counters stay in `email_log` and SQL, never in PostHog), D-47 (residual
timing disclosure extends to send windows), D-48 (retention: the
consent ledger is retained for account life plus counsel's tail and is
never purged with the 30-day `email_log`). Binding growth synthesis:
`growth/plan.md` §§2, 6, 8 and the Opus rulings G1–G6 at its end —
this plan implements them and contradicts them nowhere.

## Rulings applied (G1–G6)

G1 adopts the chair's recommendations: text-free at launch with the
named-quote tier not built now (§7.1B); weekly is the ticked default
when a writer ticks the line letter, daily is a one-tap upgrade, and
neither is preselected (§7.2A); the writer chooses morning or evening
with no preselected window (§7.3A).
**G1 amended 2026-12-12 by founder: weekly pre-checked at signup.**
At the pen-name claim screen (and nowhere else) the weekly letter
box starts pre-checked and the daily line box unticked; submitting
the pen name records the chosen cadence through the consent ledger
as source `signup`, stamped with metadata marking the
default-checked weekly box (`defaultCheckedWeekly`), so EU consent
from that box can be treated differently later.
**W13 (founder, same day): the weekly box starts unchecked in the
EU/EEA, UK and Switzerland**, where pre-ticked boxes are not valid
consent; daily stays unchecked everywhere. The region resolves
server-side from Vercel's `x-vercel-ip-country` header
(`prechecksWeeklyLetter` in `src/lib/email/signup-region.ts`: the
27 EU states + IS/LI/NO + GB + CH), with the browser timezone as
the client fallback when no header arrived (`Europe/*` plus
Atlantic/Reykjavik, Atlantic/Canary, Atlantic/Madeira and
Atlantic/Faroe count as the region; neither signal starts
unchecked). The grant row stamps `defaultChecked` + `regionBasis`
(`"ip" | "timezone" | "unknown"`, country code on the ip basis)
in place of `defaultCheckedWeekly`, so consent from a pre-checked
box can be told apart from consent actively ticked. The boxes are a
pair over the single-cadence model: ticking daily keeps weekly
ticked, unticking weekly unticks daily, and both ticked records
`daily` (daily includes the weekly letter; never two sends).
Unticking both records nothing. The signup grant carries no window
(no pickers at claim); the writer chooses morning or evening on
/me, where the preference centre already refuses windowless saves.
A knotted thread rides the digest,
never a standalone mail (§7.4A); at most two capacity-gated return
touches, day 14 factual and day 30 a downgrade offer, then silence,
with the day-14 kill switch (§7.5A); SQL cohorts are the measurement
truth and PostHog adds only `preference_changed` (§7.6A); bound-month
is a link to `/me` only, kept-only threads never
earn mail, invite prompts stay silent for digest-off writers, and no
new indexing in v1 (§7.10). G2: master switch
`LIFECYCLE_EMAIL_ENABLED` (unset = no lifecycle sends anywhere;
preference UI and ledger still work) plus per-stream kill switches;
transactional mail unaffected. G3: sender identity comes from env —
`LIFECYCLE_FROM` (placeholder default
`letters@mail.stitchedthoughts.com`), `LIFECYCLE_REPLY_TO`,
`LIFECYCLE_POSTAL_ADDRESS` — and missing reply-to or postal address
refuses the send and logs it, never a silent substitution. G4:
Hobby-safe scheduling — one daily cron fans out per-timezone windows
by enqueueing rows, an `after()`/opportunistic drain on normal traffic
plus the daily cron delivers them, and `LIFECYCLE_CRON_GRANULARITY=
hourly` (after Vercel Pro) drains precisely; `vercel.json` stays
daily-only. G5: ES/JA lifecycle templates exist in the catalogue but
are gated off (`LIFECYCLE_LOCALES=en` default) until native sign-off.
G6: the simulator grows a preferences surface and a fake outbox in the
panel ("letters sent") so the demo shows the ritual and sends nothing
(WP-S).

## Depends on

00-decisions (D-04, D-16, D-23, D-26, D-27, D-40, D-41/D-54, D-43,
D-45/D-54, D-47, D-48); 02b (`writer_profiles.timezone` with no general
SELECT grant, `users.email` with no runtime grant — lifecycle recipient
addresses resolve inside SQL, never through a bulk-readable grant);
03 (`requireWriter`, session-GUC helper, `RATE_LIMITS` allow/record);
06 (thread reads for digest landing, `dailyDoors` inputs); 08 (bell
rows — the digest translator reads their stored shape, never edits
`bell-payload.ts`); 09 (`handleCronJob`/`runJob` wrapper, `job_runs`
recording); 12 (Resend mailer, `email_log` dedupe, HMAC suppression,
webhook verify); 13 (`audit()`, `captureServerError` code-and-name-only);
14a/14b (HTTP client arms, `/me` surface, claim screen); 18 (daily
line resolution by `dailyLineId`); plan 20's WP-shape precedent
(`docs/backend/20-ai-moderation.md` — frozen contracts first, disjoint
work packages after). Wave: an amendment wave over the shipped
backend. Nothing here reopens the plan 04 freeze except the two
optional client methods in §Consumes/exposes, recorded in D-54.
Founder steps (postal address, legal owner, native approvers, DNS,
budget) gate the first send, never the build (§Founder steps).

## Frozen contracts

WP-A freezes every name below. Later packages implement against them
and do not rename; a rename needs an ADR first (the plan 04 freeze
rule). `node_modules` surfaces (Resend headers, Next `after()`, cron
route conventions) are re-verified against the installed packages at
implementation time (AGENTS.md rule).

### Streams, cadence, windows (domain, `src/domain/types.ts`)

```ts
export type LifecycleStream =
  | "line" | "digest" | "invites" | "bound-month" | "product-notes";
export type LineCadence = "off" | "weekly" | "daily";
export type LifecycleWindow = "morning" | "evening";
export type EmailPreferences = {
  lineCadence: LineCadence;             // weekly = ticked default once opted in (G1)
  lineWindow: LifecycleWindow | null;   // chosen at opt-in; null while cadence is off
  digest: boolean;
  invites: boolean;
  boundMonth: boolean;
  productNotes: boolean;
  pausedUntil: string | null;           // YYYY-MM-DD local spool day; pause, not withdrawal
};
export const DEFAULT_EMAIL_PREFERENCES: EmailPreferences = {
  lineCadence: "off", lineWindow: null, digest: false, invites: false,
  boundMonth: false, productNotes: false, pausedUntil: null,
};
```

Stream consent map (frozen): `line` consent is granted exactly when
`lineCadence !== "off"`; onboarding letters (`onboarding-door`,
`onboarding-read`) ride `line` consent; return touches
(`return-touch`) ride `digest` consent and only ever reach
digest consenters; `invites` consent gates the 48h invite prompt;
`bound-month` and `product-notes` gate their own letters. Pausing
(`pausedUntil`) defers sends without touching the ledger.

### Consent ledger shapes (`src/lib/email/consent.ts`, WP-A)

```ts
export type ConsentSource =
  | "claim" | "signup" | "preference-centre" | "unsubscribe-link" | "one-click";
  // "signup" added 2026-12-12 with the G1 amendment above: the
  // claim-screen boxes, written by the claim action through
  // setPreferences with metadata { signup, defaultChecked,
  // regionBasis, country?, weekly, daily } on the grant row
  // (email_consents.metadata, jsonb, null elsewhere; W13
  // replaced defaultCheckedWeekly with the region verdict).
export const CONSENT_COPY_VERSION = "lifecycle-v1";
export type ConsentEvent = {
  stream: LifecycleStream;
  granted: boolean;
  source: ConsentSource;
  copyVersion: string;        // CONSENT_COPY_VERSION at the moment of the event
  locale: string;             // BCP-47 primary subtag of the shard/copy shown
  window: LifecycleWindow | null; // line stream only; null elsewhere
  at: string;                 // minute-truncated ISO instant
};
export function grantConsent(deps, input: {
  userId: string; emailHmac: string; stream: LifecycleStream;
  source: ConsentSource; locale: string;
  window?: LifecycleWindow | null; at?: Date;
}): Promise<ConsentEvent>;    // idempotent: an open row for the stream is returned as-is
export function withdrawConsent(deps, input: {
  userId: string; stream: LifecycleStream;
  source: Extract<ConsentSource, "unsubscribe-link" | "one-click" | "preference-centre">;
  at?: Date;
}): Promise<boolean>;         // false when nothing was open (already withdrawn)
export function readConsent(deps, userId: string, stream: LifecycleStream): Promise<boolean>;
export function getPreferences(deps, userId: string): Promise<EmailPreferences>;
export function setPreferences(deps, userId: string, next: EmailPreferences, meta: {
  source: ConsentSource; locale: string; emailHmac: string; at?: Date;
}): Promise<EmailPreferences>; // diffs streams through grant/withdraw so ledger and prefs never diverge; emits WP-G's event via the caller's hook, not here. emailHmac added at WP-A build (grants stamp it); recorded in build-notes.
export function mintUnsubscribeToken(userId: string, stream: LifecycleStream, secret: string): string;
export function verifyUnsubscribeToken(token: string, userId: string, stream: LifecycleStream, secret: string): boolean;
```

`deps` is `{ sql?: Sql; now?: () => Date }` exactly as plan 12's mailer
deps are shaped. `emailHmac` is computed by the caller through plan
12's `computeEmailHmac` (the ledger stores the HMAC, never the address;
the address itself is read only inside SQL for the send — see
§Schema). Tokens are `HMAC-SHA256(LIFECYCLE_TOKEN_SECRET,
"lifecycle-unsub:v1:<userId>:<stream>")` hex, verified with
`timingSafeEqual`; they carry no expiry and no writer id in clear.

### Client seam additions (`src/domain/types.ts`, `src/data/client.ts`)

`ClientState.emailPreferences?: EmailPreferences | null` (optional
while clients grow into it; null signed out). Two optional methods,
following the `getDailyWall`/`getPublicStats` precedent:

```ts
getEmailPreferences?(): Promise<EmailPreferences>;
setEmailPreferences?(prefs: EmailPreferences): Promise<void>;
```

Signed out, `getEmailPreferences` resolves the all-off defaults and
`setEmailPreferences` rejects `not-allowed`. WP-A ships the sim stub
(in-memory defaults, get/set in-session) and the HTTP arm against
WP-D's routes; WP-S replaces the sim stub with the panel surface.

### Template keys (`src/lib/email/templates.ts`, WP-B)

Frozen catalogue. Transactional keys (`magic-link`, `passkey-added`,
`passkey-removed`, `owner-reveal-alert`, `moderation-budget-alert`)
are unchanged.

| Key | Stream | Subject (en) | Notes |
|---|---|---|---|
| `line-letter` | line | `today's line.` | Daily and weekly variants; line in body only, never subject or preview |
| `thread-digest` | digest | `a thread you are in moved.` | ≤3 lines, text-free; knotted lines ride here (G1/§7.4) |
| `invite-prompt` | invites | `you were invited to add a stitch.` | 48h unvisited, once (§7.5/G1) |
| `onboarding-door` | line | `today's line is still there.` | 48h after claim, unpublished only |
| `onboarding-read` | line | `there is time to read first.` | Day 7, unpublished only |
| `return-touch` | digest | `a thread you are in has moved.` | Day 14 factual or day 30 downgrade; capacity-gated (G1) |
| `bound-month` | bound-month | `your month, bound.` | Link to `/me` only; nothing attached |
| `product-note` | product-notes | material change, plain words | ≤ quarterly |

ES/JA keys mirror these names with a `-es`/`-ja` suffix in the
catalogue (WP-B) but are gated off by `LIFECYCLE_LOCALES` (G5) and
never send before native sign-off.

### Send queue (`email_send_queue`, WP-A schema / WP-C jobs)

```ts
type SendQueueRow = {
  id: string;                 // uuid
  userId: string;             // FK users.id cascade (queue dies with the account row's screens; tombstone deletes explicitly, §Schema)
  stream: LifecycleStream;
  templateKey: string;
  dedupeKey: string;          // UNIQUE; moves into email_log at send time
  scheduledFor: string;       // minute-truncated instant at/after which the row may send
  status: "queued" | "sent" | "failed" | "suppressed" | "skipped";
  attempts: number;
  providerId: string | null;
  sentAt: string | null;      // minute-truncated
  createdAt: string;          // minute-truncated
};
```

Index `(status, scheduled_for)` for the drain. The one-mail-per-day
hard cap is enforced in WP-C's selection (a writer with any lifecycle
row `sent` for the local spool day is skipped; the line letter wins
the slot and digest lines roll to the next slot) and backed by the
`email_log` dedupe key shape WP-B freezes.

### Cron paths (`src/app/api/cron/*`, WP-C; `vercel.json` daily-only, G4)

- `POST /api/cron/lifecycle-enqueue` — daily, fanned out per claimed
  timezone: selects due windows, defers quiet hours, enqueues rows.
- `POST /api/cron/lifecycle-send` — daily on Hobby; hourly once
  `LIFECYCLE_CRON_GRANULARITY=hourly` (Vercel Pro, founder step).
  Also drained opportunistically via `after()` on normal traffic.
- Both run under plan 09's `handleCronJob` wrapper (advisory lock,
  `job_runs` row, `CRON_SECRET` guard per D-40).

### Env names (`src/lib/env.ts`, WP-A)

All optional and leniently parsed (an invalid value never fails boot;
it reads as off/default and WP-C logs the refusal). Master-switch semantics live in helpers, never inline:

```ts
lifecycleEnabledOf(env): boolean        // LIFECYCLE_EMAIL_ENABLED === "1" (G2)
lifecycleStreamEnabledOf(env, stream): boolean  // master && per-stream kill switch unset or "1"
lifecycleLocalesOf(env): string[]       // LIFECYCLE_LOCALES ?? "en" split on "," (G5)
lifecycleGranularityOf(env): "daily" | "hourly"
```

Names: `LIFECYCLE_EMAIL_ENABLED`, `LIFECYCLE_LINE_ENABLED`,
`LIFECYCLE_DIGEST_ENABLED`, `LIFECYCLE_INVITES_ENABLED`,
`LIFECYCLE_BOUND_MONTH_ENABLED`, `LIFECYCLE_PRODUCT_NOTES_ENABLED`,
`LIFECYCLE_FROM`, `LIFECYCLE_REPLY_TO`, `LIFECYCLE_POSTAL_ADDRESS`,
`LIFECYCLE_LOCALES`, `LIFECYCLE_CRON_GRANULARITY`,
`LIFECYCLE_TOKEN_SECRET` (≥32 random chars, secret rule, distinct per
environment per D-44/R14). `LIFECYCLE_FROM` defaults to the placeholder
`Stitched Thoughts <letters@mail.stitchedthoughts.com>` in code (G3);
the founder's DNS step replaces it. Missing `LIFECYCLE_REPLY_TO` or
`LIFECYCLE_POSTAL_ADDRESS` refuses sends (WP-C logs, sends nothing).

## Schema (WP-A; one baseline regeneration per D-27)

All in `src/db/schema/email.ts`; grants land in a new
`drizzle-custom/0007_lifecycle_email.sql` following `0006`'s pattern
(custom SQL applied after the baseline, name order).

- **`email_consents`** — append-only ledger, one row per event:
  `id` uuid PK, `user_id` text FK `users.id` cascade, `stream` text
  with the closed CHECK over the five streams, `email_hmac` text (plan
  12 HMAC of the canonical address at grant time; counts join on this,
  never on a writer id), `source` text with closed CHECK, `copy_version`
  text, `locale` text, `window` text CHECK (`morning|evening` or null,
  non-null only for `line`), `granted_at` minute-truncated,
  `withdrawn_at` minute-truncated or null. Partial unique index on
  `(user_id, stream) WHERE withdrawn_at IS NULL` — at most one open
  consent per stream per writer, enforced by the database.
  Grants: `app_runtime` gets `INSERT` (all columns except `id`/
  `withdrawn_at` are defaulted or app-set; `withdrawn_at` inserts
  null), column `UPDATE (withdrawn_at)` only, `SELECT` for own-row
  reads filtered by the session-derived writer in app code (the house
  pattern), and **no `DELETE`** — append-only is a grant property, not
  a habit. Retention: account life plus counsel's tail (D-48); plan
  09's cleanup never selects this table.
- **`email_preferences`** — `user_id` text PK FK cascade,
  `line_cadence` CHECK (`off|weekly|daily`), `line_window` CHECK,
  `digest`/`invites`/`bound_month`/`product_notes` booleans default
  false, `paused_until` date or null, `updated_at` minute-truncated.
  Grants: `SELECT, INSERT, UPDATE` to `app_runtime`; no `DELETE`.
- **`email_send_queue`** — §Send queue above. Grants: `SELECT,
  INSERT, UPDATE` to `app_runtime`; `DELETE` only through plan 09's
  retention job for terminal rows past counsel's tail (queue rows are
  operational, unlike the ledger).
- **Deletion:** `restricted.tombstone_self()` (D-07) gains three
  deletes — `email_consents`, `email_preferences`, and queued
  `email_send_queue` rows for the writer — inside its existing
  transaction, via a `CREATE OR REPLACE` in `0007` carrying the 0002
  body plus the deletes (the `0006` precedent for amending 0002
  definers post-baseline). Suppressions (`email_suppressions`, HMAC
  only) persist by design (F-2); consent joins to them never survive
  deletion because the ledger rows are gone.

No new definer (the D-04 set stays at 17): consent reads and writes
are own-account rows filtered by the session-derived writer, and the
send job's recipient address resolves through the existing `my_email`
pattern in SQL at enqueue time inside WP-C's transaction (a small
enqueue-side query, not a new definer — WP-C records the exact shape
in its build note if it must differ).

## Privacy invariants (every package; inherited, not optional)

- **Text-free.** No stitch text, thread titles, actor names, tallies,
  or kept-days counts in any lifecycle subject, preview, or body at
  launch (D-54 amends D-41 only to admit the digest's existence). The
  one quotable text is the daily line head itself — a handless given
  of the day — in the line letter's body only. The bell's six-word
  lead is never reused in mail; WP-E's translator drops it by
  construction and a test pins the drop.
- **Never an anonymous actor.** Copy never names who moved a thread;
  the digest says "a thread you are in moved." Invite prompts name
  the inviter only under the bell's F12 rule (a named stitch in that
  thread), else "someone invited you." — and say nothing at all when
  the inviter's stitch is now hidden or blocked for the recipient.
- **No pixels, no tokens in links.** No open-tracking pixel (opens
  are Apple-MPP fiction); no login token, magic-link token, or
  session material in any lifecycle link (scanners prefetch). Deep
  links carry at most a `dailyLineId` or thread id. No UTM on
  anonymous paths. Success is measured in SQL (composer-landed →
  kept ≤48h, aggregated by template and shard), never per-writer
  behaviour tracking and never per-anonymous-hand (§6.6/G1).
- **One mail a day, quiet hours respected.** Hard cap one lifecycle
  mail per writer per local spool day; 21:00–07:00 writer-local
  defers to the next window, never bursts; DST-gap days skip, never
  double-send; travelling writers mail at their claimed timezone
  (D-16) and the preference page says so.
- **Timezone and address stay server-side.** `writer_profiles.timezone`
  and `users.email` keep their no-general-grant status (S24/D-04);
  no payload, log line, audit row, or analytics event carries either.
- **Moderation never mails.** `moderation` bell rows stay bell-only;
  a hidden stitch's thread-move produces no digest line for its
  author beyond the hide notice itself, and WP-E re-validates every
  candidate line through the bell's own suppression rules before it
  may enter a digest.
- **Reply-To takes no stitches.** `Reply-To` is a monitored steward
  inbox (G3/founder steps); replies are discarded as input with one
  auto-reply ("this desk does not take stitches by post. the line is
  one tap away."), never delivered into spool, counting, or threads.

## Steps (work packages; disjoint Owns lists)

Contracts first: WP-A freezes the names above and lands schema,
ledger, env, and the client-seam stubs. B–H and S then build in
parallel against the freeze; none edits another's files. Every
package runs `npm run check` and its plan-defined db tests, and
records deviations in `docs/backend/build-notes.md` under
`## lifecycle WP-<x>`.

### WP-A — Consent ledger + schema (this build)

Owns: `src/db/schema/email.ts` (consents, preferences, send queue),
`drizzle-custom/0007_lifecycle_email.sql` (grants + tombstone
amendment), baseline regeneration, `src/lib/email/consent.ts` (new),
`src/lib/env.ts` + `.env.example` (lifecycle names and helpers),
`src/domain/types.ts` + `src/domain/rules.ts` (preference types and
defaults), `src/data/client.ts` (optional methods + snapshot field),
sim/http stubs for the two methods (`src/sim/client.ts` in-memory
stub; `src/data/http-client.ts` arm against WP-D's routes). Depends
on: nothing. Blocks B–H, S.

### WP-B — Mailer + templates + headers

Owns: `src/lib/email/templates.ts` (lifecycle catalogue, text-first
with minimal HTML twin, subject rules per §Template keys),
`src/lib/email/mailer.ts` (lifecycle `From`/`Reply-To` from env,
RFC 8058 `List-Unsubscribe` + `List-Unsubscribe-Post` headers on
every lifecycle send, bounce-class split permanent vs transient),
`src/lib/email/log.ts` (queue-row → `email_log` handoff at send).
Depends on A.

### WP-C — Send jobs + cron

Owns: `src/app/api/cron/lifecycle-enqueue/route.ts`,
`src/app/api/cron/lifecycle-send/route.ts` (new),
`src/lib/email/send-jobs.ts` (new: due-window selection in claimed
timezones, quiet-hours deferral, ±20-minute hash jitter, DST-gap
skip, one-per-day coalescing with line-wins precedence, 90/180-day
sunset, `after()` opportunistic drain, master/per-stream switch
checks, G3 refusal logging), `vercel.json` (daily schedules only,
G4). Depends on A, B.

### WP-D — Preference centre UI + claim offer

Owns: `src/features/me/*` (the `/me` letters section: line cadence
and window, digest, invites, bound month, product notes, pause;
claim-screen checkboxes through its props contract only — WP-D is
the only package allowed to touch the claim screen), and the server
actions/routes under `src/app/**/preferences/**` (new; session-
derived writer only, diffs routed through WP-A's `setPreferences`).
Depends on A.

### WP-E — Digest translator

Owns: `src/lib/notifications/digest.ts` (new: bell rows → coalesced
text-free lines, newest move per thread, ≤3 lines, knotted once,
`invited` excluded to WP-C's 48h prompt, `moderation` excluded
always; reads `bell-payload.ts`, never edits it),
`src/lib/email/digest-build.ts` (new: builds `thread-digest` queue
rows from translator output). Depends on A, B; reads 08's rows.

### WP-F — Unsubscribe endpoints

Owns: `src/app/api/email/unsubscribe/**` (new: `GET` confirm page
quoting the stream in plain words, `POST` one-click per RFC 8058,
rate-limited via plan 03's store, tokens verified through WP-A,
withdrawal routed through `withdrawConsent` with source
`one-click`/`unsubscribe-link`, already-withdrawn answers the same
shape as a fresh withdrawal). Depends on A.

### WP-G — Metrics

Owns: `src/lib/analytics.ts` (allowlist gains `preference_changed
{kind}` and nothing else; the `digest_sent` rejection test is updated
deliberately and visibly), `src/lib/metrics/cohorts.ts` (new nightly
SQL: A1/A2/A3, real-writer share, D1/D7/D30, click→kept ≤48h by
template and shard; cells under 20 suppressed; consent joins by
HMAC counts only). Depends on A.

### WP-H — Webhook hardening

Owns: `src/app/api/webhooks/resend/route.ts` (permanent vs transient
bounce classes, complaint handling across streams, pause-trigger
counters feeding WP-C's >0.1% complaint / >2% hard-bounce /
>0.5%-unsubscribe brakes). Depends on B.

### WP-S — Simulator surface (G6)

Owns: `src/sim/panel.tsx` (preferences toggles for the demo writer
plus a "letters sent" fake outbox listing what WP-C would have
queued, deep links inert), and the sim-side wiring in
`src/sim/client.ts` that replaces WP-A's in-memory stub (persisted
with the sim state; explicitly disposable with `src/sim` per D-43).
No `if simulated` branch anywhere outside `src/sim` and
`src/app/providers.tsx`. Depends on A.

## Test plan

Unit (vitest, colocated): consent grant/withdraw idempotence and
ledger-diff correctness in `setPreferences`; token mint/verify
including tamper, wrong-stream, and wrong-secret cases; env helpers
(master off, per-stream off, locale gating, granularity fallback);
domain defaults (all-off, pause does not grant); sim stub get/set
and signed-out `not-allowed`. DB integration (`test:db`, throwaway
Postgres on the plan port): partial-unique open-consent invariant,
minute-truncation CHECKs, grant shape (no `DELETE` on the ledger for
`app_runtime`), tombstone deleting consents/preferences/queued rows
while `email_suppressions` survives, queue dedupe uniqueness.
Template tests (WP-B): subject/preview carry no line text, no stitch
lead ever reaches a rendered lifecycle body, footer carries postal
address + one-click + preference link. Digest tests (WP-E):
`moderation` rows and hidden/blocked stitches produce no lines;
leads and actor names are dropped even when present in storage.
Unsubscribe tests (WP-F): valid token withdraws exactly one stream;
bad token 4xx with no write; replayed one-click is a no-op success.
Red-team additions (plan 17's suite, filed not built here): token
enumeration rate on the unsubscribe surface, unsubscribe-as-oracle
(a token probe must not confirm account existence), and a payload
scan that no lifecycle template output matches live stitch text.

## Acceptance criteria

- `npm run check` green with zero warnings; `test:db` green on the
  plan port; `check:migrations` reports exactly one baseline.
- With `LIFECYCLE_EMAIL_ENABLED` unset, no lifecycle code path sends:
  enqueue is a recorded no-op, drain returns without provider calls,
  and the preference centre still reads and writes consent (G2).
- A writer who ticks nothing receives nothing; every stream defaults
  off in schema, domain defaults, and the claim screen (unticked).
- Footer unsubscribe, one-click POST, and the preference centre all
  withdraw through the ledger with the right `source`, honour
  immediately (≤48h outer bound), and never require login.
- No lifecycle artefact (subject, preview, body, header, log row,
  analytics event) contains stitch text, a thread title, an actor
  name for an anonymous move, a kept-days count, a tracking pixel,
  or a credential token.
- Deleting an account removes its consent rows, preferences, and
  queued sends in the tombstone transaction; its HMAC suppression,
  if any, remains and is the only trace.
- `vercel.json` schedules stay daily-frequency (G4); the hourly
  granularity env exists but no schedule depends on it until the
  founder funds Pro.

## Founder steps (outside the swarm; nothing sends without them)

From `growth/plan.md` §8 and README's founder list: name the postal
(or agent) address for footers and the legal owner; confirm
single-opt-in with the ledger in writing (counsel, by the week-12
gate) and the ES/JA consent wording with native approvers; pick the
sending word and create the aligned `mail.` subdomain DNS with
SPF/DKIM/DMARC (G3/G5); generate `LIFECYCLE_TOKEN_SECRET` (≥32
random chars, per environment) and store it like every other secret;
fund Resend Pro from cohort 1 and Vercel Pro if hourly buckets are
chosen, and state it on `/keeping`; staff the steward `Reply-To`
inbox through launch weeks; sign D-54; run the Sunday review (SQL
cohorts + PostHog pulse + email counters) with pause authority over
cohorts and streams. The named-quote tier (§6.1) additionally needs
its own D-41 amendment signed by the founder before WP-B may build
it — it is not in this plan's catalogue.
