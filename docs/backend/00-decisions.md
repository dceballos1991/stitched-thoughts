# Stitched Thoughts backend — decisions (ADR list)

Status: binding for plans 01–17. Sources: `paper-data.md`, `paper-privacy.md`,
`paper-ops.md`; `critique-security.md`, `critique-perf.md`, `critique-frontend.md`;
`stitched-thoughts` at `main` (round 3 landed, see D-01); `studio-stack` conventions
(D-12 stack, D-33 baseline rule, `app_runtime` grants, append-only audit);
marketing gates `master-v2.md` §6 (A, B, C, H, S, G). Founder rule: pre-launch there
are no incremental migrations — one baseline, regenerate freely (see D-27).

Each ADR states the decision and one-line reason. Where papers or critiques
disagreed, the losing position is named so a builder does not re-litigate it.

## Fix-pass amendments (binding rulings R1–R15)

Engineering review (`review-eng.md`, E1–E45), security review
(`review-sec.md`, S1–S37) and the `r3-privacy.md` minimum-contract checklist
(P1–P9 below) were applied to this file in place; the amendment register is:

| Ruling | Amends |
|---|---|
| R1 (E1) plan 04 fixture/copy sweep, `Me.claimed` required | D-12, D-13 |
| R2 (E3) extended `FeedCard` + bounded visible slice | D-34 |
| R3 (E15) drop `mark_hides`; steward hide calls `clearMarkPins` | D-31, D-42 |
| R4 (E30) OG image route deferred post-launch | D-42 |
| R5 (E9, E31) plan 02 split 02a/02b, plan 14 split 14a/14b | D-27, index |
| R6 (S5) one age rule: writers 16+, no region, `age_attested_at` | D-24 |
| R7 (S6) deletion mechanics, re-registration, pen name retired | D-05, D-07 |
| R8 (S7) timestamps stored truncated to the minute | D-37 |
| R9 (S8) no live `keepCount`; `keptByMe` overlay | D-30, D-34, D-37 |
| R10 (S14) block = hidden in your reading, not withheld | D-10, D-47 |
| R11 (S11, S12) reveal: recent-auth, daily cap, founder alert, HMAC audit | D-08 |
| R12 (S31) founder defaults: Neon `aws-us-east-1`, PostHog US, Turnstile subprocessor | D-44, D-47 |
| R13 (S37) `invalid-hand-mark` error code via plan 04 | D-13, D-42 |
| R14 (S3) previews never hold the owner credential | D-44 |
| R15 reviewer fix as written | D-04 (S1, E35), D-09 (E32), D-23 (S19, S20), D-26 (S24), D-30 (E16), D-31 (S13), D-36 (P1, E22, S26), D-37 (P2, P3, S9), D-38 (S10, E25), D-45 (S22, S23), D-47 (S9, S23) |

New decisions from the fix pass: **D-48** legal pages, legal-request runbook
and retention table (S30); **D-49** red-team launch gate (S35).

Privacy-checklist mapping (`reviews/r3-privacy.md`, "Minimum backend contract
checklist"): P1 search projections → D-36; P2 no `rank`/bulk stats map → D-34,
D-37; P3 event-time frozen snapshot → D-30, D-37; P4 per-surface projections →
D-09 (server-side block filtering is superseded by R10/D-10: block filters in
the reader's view, the thread text itself is not withheld); P5 random ids →
D-05; P6 coarse timestamps + salted feed order → D-37, D-33; P7 bell/invite
actor rules → D-06; P8 search transport disclosure → D-36, D-47; P9 auth,
throttling, per-account drafts, cache purge → D-19, D-21, D-23.

## Premise correction

**D-01 Round 3 is already landed; build on the shipped contract.**
`Thread.tags/lang/rank`, `Me.readLanguages`, `search`/`suggestTags`/`getMyStats`,
`THREAD_MAX_STITCHES = 8`, and the search/profile/`/me` UI are in the tree
(`src/domain/types.ts`, `src/domain/rules.ts`, `src/sim/search.ts`, `docs/CONCEPT.md`
round-3 sections). The papers' "round 3 not yet coded" premise and the frontend
critique's "no tags/lang yet" are stale. Reason: verified in tree; backend plans
consume the shipped contract and add only the extensions in D-15, D-22, D-24.

## Anonymity storage

**D-02 No author column on public tables; restricted link schema wins.**
`stitches` carries no `authorUserId`; `threadHands.userId` (data paper) and Ops'
"sole join" are rejected. The only writer↔stitch join is
`restricted.author_links(stitch_id PK, writer_id, created_at)` in its own schema
with no grant to `app_runtime`. Reason: an app-readable join turns any SQLi, admin
bug, or leaked runtime credential into total de-anonymisation (security #1, C1).

**D-03 Hand ids are random stored values in the restricted schema, not HMAC.**
`restricted.hand_links(thread_id, hand_id, writer_id, first_seq, color_idx)`;
`hand_id` is a random 128-bit value created once per writer per thread.
Privacy's `HMAC(thread:writer)` is rejected despite perf appeal. Reason: a leaked
HMAC key plus a writer list retroactively links every published hand and rotation
cannot unlink them, while publish already needs a definer call for D-04.

**D-04 Definer functions derive the caller in SQL; no caller-supplied ids.**
Every `SECURITY DEFINER` function reads a session-token-hash GUC
(`app.session_token_hash`, set transaction-locally with `SET LOCAL` /
`set_config(..., true)` at the start of every `sql.begin` that calls a definer,
with pool reset on return) and derives the writer in SQL by joining the
`session` table on the stored token hash — callers present the unguessable
token, never a writer id, and never a second GUC. Recent-auth is derived in
SQL from that session row's `created_at` (<10 minutes), never from an
app-set GUC. Signed-out reads skip definer calls entirely. The definer set is
exactly the 17 functions enumerated with binding signatures in plan 02b
(finalized in the pf-edit pass from the original 14: plus
`notify_writer_of_hide` (D-31 — the hide-notification recipient lives only
in `restricted.author_links`, so it is resolved in SQL) and
`user_by_email`/`my_email` (the `user.email` column carries no
`app_runtime` SELECT/UPDATE grant at all — adapter lookup and export read
email only through SQL identity derivation, never a bulk-readable grant);
minus pass 2's `debit_spool` and `public_stats_at`, removed because the
spool debit is plan 05's D-39 conditional upsert with limits from plan
04's single-source `LIMITS` (local date via in-tx `my_timezone()`, never
logged or serialised, S24) and the nightly snapshot is plan 09's direct
event-time keyset query over public tables (no restricted data, no
caller identity, so a definer bought no anonymity). Binding signatures
follow plan 02b, the owning plan, per this ADR's deference): `get_or_create_hand(thread_id)`,
`insert_author_link(stitch_id, mutation_id)`,
`find_stitch_by_mutation(mutation_id)`,
`fanout_stitch_notifications(thread_id, kind, stitch_id, actor_hand_id,
color_seq)` (the write-inside-SQL replacement for `thread_recipients`:
unified `stitched`/`knotted` modes, `actor_pen_name` derived in SQL from
the stitch row so app code can never stamp another writer's pen name,
`stitch_lead`/`thread_label` stamped by plan 05 in the same transaction
after the call; returns a recipient count only, so writer ids for
anonymous participants never reach app memory, logs, or caches),
`my_anonymous_stitches()`, `my_active_threads()`, `my_hand(thread_id)`
(lookup-only; only the publish transaction creates hands), `my_spool()`
(caller's own spool rows only, D-26), `my_timezone()`,
`create_writer_profile(pen_name, skeleton, timezone, read_languages,
terms_version)` (claim inserts only its own profile; the definer stamps
`age_attested_at` itself, minute-truncated — no caller-supplied
attestation timestamp that could be backdated),
`user_by_email(email)` (pre-auth adapter lookup, the one definer exempt
from the unset-GUC rule; returns at most the one matching row),
`my_email()` (caller's own email, recent-auth in SQL; plan 05 export's
only email read),
`set_writer_status(target_user_id, new_status)` and
`set_writer_role(target_user_id, new_role)` (moderator-login only, role
checked in SQL, S2/S13), `moderator_reveal(stitch_id, reason)` under the
separate `app_moderator` login, bound to the owner session token hash
(D-08), `notify_writer_of_hide(stitch_id, thread_label)`
(moderator-login only; writes the `kind='moderation'` row with null
actor/lead/colour, D-31), and `tombstone_self()` (D-07 deletion core).
`thread_recipients`, `named_participants` and
`increment_kept_counters` do not exist (S1, E16), nor do the superseded
names `claim_writer_profile`, `debit_spool`, `public_stats_at` and
`delete_my_restricted_rows` (plan 02b superseded them; `tombstone_self()`
covers the restricted-delete half and scrubs the kept `user` row inside
the definer — no `user.email` grant exists for app code to scrub with).
No definer takes a caller-identity writer
argument — the moderator definers take a *target* writer id as their
explicit subject. EXECUTE is granted per function in plan 02b's grant
matrix: `app_runtime` gets the thirteen non-moderator definers;
`app_moderator` gets only `set_writer_status`, `set_writer_role`,
`moderator_reveal` and `notify_writer_of_hide`. Reason: an
app-asserted writer-id GUC is a confused deputy callable by any IDOR, SQLi,
or pooled-connection reuse, and definers that hand writer ids back to the
app reopen the link D-02 closed (security S1, eng E35).

**D-05 Public projection is structural.**
CHECK on `stitches`: anonymous implies `display_pen_name IS NULL AND
hand_mark_id IS NULL AND signature = 'anonymous'`; named implies
`display_pen_name IS NOT NULL AND signature = 'named'` — i.e.
`signature = 'named'` iff `display_pen_name IS NOT NULL` (amended per S6 so
deletion cannot leave `signature='named'` with a null pen name). Thread and
stitch ids are random 128-bit opaque values (sim sequential ids rejected;
every hand id is random per thread, never derived from account or pen name,
P5). Reason: anonymity must be a database property, not a serializer habit
ported from the sim's `ownerPenName` (security #1 bottom line).

**D-06 Notifications store a pen-name snapshot, never an actor id.**
`notifications.actor_pen_name` (null when anonymous, knotted, or
`moderation`) is the only actor
field; data's `actorUserId` and ops' `actorProfileId` are rejected. Rows are
quote-ready at fan-out: thread label, stitch lead, colour seq, `stitch_id`.
Amended (P7): an `invited` row names the inviter only when the inviter has a
named stitch in that thread (otherwise null → "someone invited you"), and
the bell quotes only the notice's own `stitch_id` resolved in the visible
thread — there is no latest-stitch fallback for unrecorded notices.
Reason: a stored actor id on anonymous rows is a join waiting for a reader, and
the bell needs no thread fetch (security C2, frontend #9).

**D-07 Deletion and pen-name fate follow privacy, fully.**
Self-delete runs one enumerated transaction (explicit FK actions stated in
plan 02a/02b; per-table tests in plan 05): the `user` row is **kept** with
`email` scrubbed to a non-deliverable deleted value; `account`,
`verification`, passkey-credential and `session` rows are deleted;
anonymous stitches keep text and lose `author_links` and `hand_links`;
named stitches become anonymous (`display_pen_name → NULL`,
`hand_mark_id → NULL`, `signature → 'anonymous'` per D-05); `threads.keep_count`
is decremented for every thread the writer kept; `reports.reporter_id` is
nulled; `invites` rows are deleted on both sides; spool, follows, keeps,
blocks, reads and notifications are deleted; hand marks are hard-deleted;
and the `writer_profiles` tombstone keeps only `user_id`,
`pen_name_skeleton` and timestamps — every personal column (`timezone`,
`read_languages`, `last_signature`, `current_hand_mark_id`, terms/age
fields, counters) is nulled. The same email may later register as a
brand-new writer with a new pen name; the old pen name is retired forever
and is never reusable, and a deleted user's magic link is suppressed like a
banned user's. Data's `'deleted'` byline and "freed after hold" are
rejected. Reason: a `deleted` byline marks a distinguishable class, a freed
skeleton lets a new account wear a deleted writer's name, and a cascade
would kill the tombstone the skeleton guarantee rests on (security C6, S6;
frontend C4).

**D-08 Reveal is minimised and separately audited.**
`moderator_reveal(stitch_id, reason)` runs under the separate
`app_moderator` login bound to the owner session token hash (D-04): the
caller must be the owner (`role = 'owner'` checked in SQL against the
session-derived writer, never a GUC role), recent-auth is required
(session `created_at` <10 minutes, same derivation as D-04), reveals are
capped per day by `restricted.reveal_limits.daily_cap` (seeded default 5,
owner-updatable only, plan 02b), every reveal sends the founder an alert
email, and `reason` is required, capped at 500 characters in SQL (plan 10
additionally caps/scrubs free text so no stitch text enters it). It returns
the writer id only — never email; email needs a separate owner break-glass.
The audit row lives in the restricted schema storing `hmac_pair` =
HMAC-SHA256 over `writer_id || ':' || stitch_id` under the key row
`restricted.reveal_hmac_key` (founder-inserted after first migrate, value
never in the repo or env) — a keyed HMAC held only by the definer, never a
plain hash over an enumerable pair (S12). Queue priority weights established reporters;
Sybil reports never auto-hide a stitch. Reason: reveal must not ship a
readable log of who was de-anonymised, and must not be callable by app code
holding only the moderator credential (security #10, S11, S12).

## Client contract and UI seam

**D-09 Freeze the `useStitched` facade; paginate inside the HTTP client.**
Every feature consumes one whole `ClientState` via `useStitched(select)` today.
Data §4's wholesale keyed-query replacement and Ops §1.3's snapshot-patching are
both rejected as the surface design; the HTTP client internally holds per-kind
page caches plus a `me` store and synthesises the `ClientState` selectors ask
for. Amended (E32, P4) with an explicit per-surface list so D-34's projections
do not silently break the facade: the facade is **retained** for `me`,
notifications, drafts and the thread cache; **paged-hook rewrites** own feed,
profile, search, and the `/me` keeps and anonymous sections (plan 14a/14b
Steps enumerate exactly these surfaces; no other feature is rewritten).
Per-surface payloads are per-reader projections (D-34), never a monolithic
snapshot of every thread; `/me` data comes from the own-authenticated
endpoint only. The one exception to server-side filtering is block, which
stays client-side per D-10/R10. Reason: eleven test files and every feature
assume the facade; RSC seeding becomes an optional enhancement, not a
prerequisite (frontend #1, perf C3 reconciled).

**D-10 Block filtering stays client-side on whole threads.**
Server ships the whole thread (≤8 stitches) plus `me.blockedHands`; domain
`visibleStitches` filters. The server excludes opening-blocked threads from
feeds only (`openingBlocked`). Privacy's serialize-time filtering is rejected.
Block means "hidden in your reading", not withheld: a blocked hand's text is
present in the network payload and readable via a signed-out fetch of the
same thread. Safety copy (plan 10) says exactly this — block hides a hand in
your reading and does not delete or withhold the text; hide/report is the
remedy for abuse — and plan 17 records blocked text in payloads as an
accepted decision, not a regression (R10, S14). Reason: thread colours, read
anchors, bell quotes, and colophons all assume the unfiltered list
(frontend #2); withholding would need a new ADR with placeholder stitches.

**D-11 Publishing is pessimistic in v1; `clientMutationId` is retry-safety only.**
No optimistic insertion and no optimistic `openThread` navigation. The composer
keeps its await-then-append flow; the idempotency key only deduplicates retries.
Reason: optimistic insertion double-appends against the existing preview list
and rollback must restore draft text under call-order guarantees (frontend #6).

**D-12 Auth leaves the old seam.**
`signIn({penName})` is sim-only divergence (documented, never contract-tested).
The real seam adds `requestMagicLink`, `claimPenName`,
`checkPenNameAvailability`; `Me` gains `claimed: boolean` (**required**, not
optional). Signed-in-but-unclaimed is read-only and resumable at any later
sign-in. Plan 04 owns the fixture/copy sweep that makes the required field
compile everywhere (R1): the three exhaustive copy tables (compose, sign-in,
hand) plus every `Me`/`ClientState` fixture in feature tests, enumerated by
`grep -rn "wordsUsedToday"`. Reason: the pen name is no longer a credential
and the dialog becomes a multi-step flow with a state the UI must name
(frontend #3).

**D-13 Error codes are closed and copied everywhere.**
Add `rate-limited`, `offline` and `invalid-hand-mark` to
`StitchedErrorCode` (with existing `invalid-tags`); HTTP client maps fetch
failure → `offline`, 429 → `rate-limited`, never leaks `message`. All
hand-mark validation failures throw `invalid-hand-mark` (R13, S37 — never
`too-long`/`unknown`/`not-allowed` for a mark the validator rejected). Every
exhaustive copy table (compose, sign-in, hand) gains the new codes in the
same change, owned by plan 04's fixture/copy sweep (R1) so the contract
freeze compiles with no feature edits outstanding. Reason: an addition is a
compile error everywhere until quiet copy exists (frontend #7).

**D-14 Loading states are per-surface; `ready` semantics survive.**
Migrated surfaces keep today's binary `ready` behaviour through the facade.
New paged surfaces (feed appends, profile/threads under pagination) use
`{status: loading | ready | error | not-found, data}`; only definitive
not-found maps to existing `notFound()` boundaries. Reason: async reads add
pending/error states the binary contract cannot express (frontend #5).

## Counting, spool, and product gates

**D-15 Counting is per-script configurable; CJK counts characters.**
A pure shared config (`src/domain/script-limits.ts`, owned by plan 04) maps each
counting mode to limits: word-mode (spaced scripts) spool 100/day, stitch 50,
thread cap 500; character-mode (`ja`, `zh`; `ko` stays word-mode as it is
spaced) spool 300/day, stitch 120, thread cap proportional. The mode is chosen
by the stitch text's leading script, not `thread.lang`. Stitches store
`word_count`, `grapheme_count`, and `count_unit`; spool rows key by
`(user, local_date, unit)` so mixed-script days hold independent pools;
thread auto-knot checks its own unit counter. Reason: `Intl` word segmentation
returns a whole Japanese string as one mega-token and the current
`ceil(len/12)` hack miscounts it (Gate G; `rules.ts` `countWords`).

**D-16 Spool timezone is claimed once, changed monthly at most.**
`writer_profiles.timezone` (IANA, validated server-side) is set at pen-name
claim; changes are allowed at most monthly and audited. The server derives
`localDate` from the stored tz and sends `wordsUsedToday`/`keptDates` on `me`;
no client-supplied date or per-session tz is trusted. Data's "accept ±14h abuse"
and privacy's anytime-editable tz are both rejected in their loose forms.
Reason: tz-flipping mints two to three spools per UTC day (security C4).

**D-17 Write first, name at publish (Gate H).**
No server trial table. A signed-out visitor composes and reads back freely
(draft rests in IndexedDB); publish interrupts to magic-link sign-in plus
pen-name claim, then publishes through the normal write transaction carrying
the trial's `clientMutationId`. Abandoning auth leaves the resting draft.
Reason: no unattributed stitch storage or spam surface, and marketing's
"continue before opening, no one is counting" promise becomes literally true.

**D-18 Sound is OFF by default with a first-stitch offer (Gate S).**
Fresh installs start silent (all sound off, no `AudioContext` built); after the
first published stitch the desk offers once — "the desk has sounds. turn them
on?" — and only an explicit on enters the existing off → sounds → sounds+music
cycle persisted under `st-sound`. This reverses `docs/SOUND.md`'s current
sounds-on default. Reason: default-off evidence (~60% mute) and the quiet-house
test (marketing §6 Gate S, §10 risk 6).

**D-19 Drafts never leave the device; save failure is visible (Gate A).**
The HTTP client stores drafts in IndexedDB behind the existing
`saveDraft`/`discardDraft` methods with per-`DraftKey` call-order queues; the
first ready snapshot carries resting drafts. A rejected write toasts in words
(sim parity) — silent loss is a defect. No drafts table. Reason: product rule
("drafts never leave") plus the localStorage blob ceiling (frontend #10, Gate A).

## Auth and abuse

**D-20 Magic-link only in closed beta; tokens live 5 minutes.**
Copy studio-stack's continue-page flow verbatim: hashed single-use tokens,
`magicLinkCallbackPath` validation, server-side callback storage keyed by token
hash, GET consumes nothing, send-after-response, `Referrer-Policy: no-referrer`
and no analytics on `/sign-in/continue`, token stripped via `replaceState` on
load. Lifetime is pinned at 5 minutes in one config constant. Ops' 1-hour
tokens and raw-callback sketch are rejected. Reason: mail scanners prefetch
GETs and forwarded links must decay fast (security #4, C3/C5, perf C9).

**D-21 Sessions: explicit config, 5-minute cookie cache, no ip/ua stored.**
Drop `ip_address`/`user_agent` columns by DDL (studio stores them; we do not).
Session life 30 days refreshed daily is stated as new config, not a copy.
A 5-minute cookie cache bounds ban staleness; mutations re-read writer `status`
inside their transaction regardless. Recent-auth step-up (session authenticated
<10 minutes) gates the anonymous-stitch list, self-export, and deletion.
Reason: no-cache costs a session lookup per poll (perf #3) and claimed copies
that hide new choices rot (security #5).

**D-22 Passkey is optional enrolment at launch, never the only way in.**
The brief mandates passkey; privacy's deferral reason (device loss) is met by
keeping magic link as permanent recovery. Plan 03 first verifies passkey plugin
availability against the pinned `better-auth@1.7.12` bundle (privacy notes it
exports none) and upgrades the dependency if needed — never hand-rolled WebAuthn.
Google/Apple social sign-in is deferred to public launch (both together, iOS
parity) behind a later plan; data's launch-day social is rejected. Reason:
phishing resistance without stranding writers who lose a device (brief; security C7).

**D-23 Rate limiting fails closed; email canonicalisation stops spool Sybils.**
The Postgres fixed-window store (studio schema verbatim, hashed buckets) is
mandatory in production — the per-process memory fallback is forbidden on
Vercel. Canonical email: NFC, trim, lowercase, `googlemail→gmail`, and dot/`+tag`
stripping for gmail domains only. Only successful sends count against the
per-email bucket (5/15 min); per-IP and per-domain cohort caps apply at
invite-only launch; Turnstile gates magic-link request, pen-name claim, and
trial publish. Trial-publish Turnstile is verified at claim time only and
not re-verified at publish resume (amended per E26). Accepted residuals,
stated here and in privacy copy: the 5-per-15-min per-email bucket lets an
attacker who solves Turnstile lock a victim's sign-in and fill their inbox
(S20); gmail-only dot/`+tag` stripping leaves other major providers' aliases
as fresh spools (S19). Reason: spool is per-account while abuse is
per-human, and four Sybils can fill and knot a thread (security #6).

**D-24 Age and terms attestation, no date of birth.**
One age rule everywhere: writers must be 16 or older. There is no region
field and no region select (R6, S5 — the 13+/region rule is withdrawn
everywhere, including safety copy). Claim requires an explicit 16+
attestation and stores `age_attested_at` + terms version; claim refuses
without the attestation. Safety copy reads: "writers here are 16 or older."
Terms text is counsel-checked pre-launch (founder step, see README).
Reason: minimise collected data while stating one gate honestly that the
schema, the claim inputs, and the safety page all implement identically
(privacy §6).

**D-25 Invites are uniform-response and known-name only.**
The sim's known-name rule is enforced server-side (follows,
named-in-thread writers). Unknown or ineligible names still answer "invited."
and drop silently; per-invitee pending cap; a blocked inviter's fan-out is
suppressed; there is no decline notification. `toggleFollow` of an unknown or
publicly invisible pen name returns generic `not-allowed` with no oracle text.
Reason: invite/follow endpoints must not enumerate anonymous-only writers
(security #11, #13).

## Schema, reads, search, time

**D-26 Writer identity is one table keyed by the auth user id.**
`writer_profiles.user_id` (text PK → `user.id`) carries `status`
(`active|banned|deleted`), `role` (`writer|steward|owner`, see D-31),
`pen_name`, `pen_name_skeleton` (unique, confusable-folded), `read_languages`,
`last_signature`, `current_hand_mark_id`, `timezone`, terms/age fields.
Privacy's separate `writers.id` row is rejected. Amended (S24): spool reads
go through the `my_spool()` definer (D-04) returning only the caller's
today units and kept dates — never a direct `daily_spool` aggregate — and
`timezone` is excluded from general profile SELECT grants (claim and
publish transactions read it inside SQL or through a definer); `timezone`
appears in no serialised payload, log, or analytics event. Reason: one app,
one account per person — an extra hop per request buys nothing (perf C6
reconciled).

**D-27 One baseline migration until go-live.**
Exactly one generated migration in `drizzle/` plus idempotent `drizzle-custom/`
(applied after, name order), guarded by a `check:migrations` gate copied from
studio-stack. Pre-launch schema changes wipe and regenerate; they never stack.
Plan 02 is split (R5): **02a** owns the Drizzle tables, FK actions, CHECKs and
the baseline generation; **02b** owns the restricted schema, definer
functions, triggers, grants, audit triggers and the invariants suite, and
the baseline is regenerated once more after 02b lands — still one baseline.
Reason: founder rule and studio D-33 — regeneration is free while no real
writers exist.

**D-28 Driver is `postgres.js` with pooled runtime and direct migration URLs.**
`prepare: false`, pool `max: 4` with explicit connect/idle timeouts (studio's
unset timeouts and `max: 10` are rejected). The Neon HTTP driver is forbidden
for any transactional path. Reason: the write transaction holds `FOR UPDATE`
across dependent statements and studio defaults multiply across Vercel
instances (perf #2).

**D-29 Tags and seeds are normalised and per-language.**
`tags(name PK)` + `thread_tags(thread_id, tag_id, position 0..2)` with a
`(tag_id, thread_id)` reverse index; `seeds(date, lang)` PK. Privacy's
`threads.tags text[]` and Ops' date-only seeds with unique word are rejected.
Reason: counts, suggestions, and `#tag` search need the reverse index, and
per-language seeds must not need a migration (perf C5/C7, frontend C6).

**D-30 Counters are maintained in write transactions; snapshots copy them.**
Amended (E16, R9, P3): only the increment-only `threads_stitched` counter is
maintained at write time (first named stitch in a thread, inside the publish
transaction via a D-04 definer). Writer `kept_count` is **not** maintained at
write time — the old `named_participants` increment miscounted by
construction (own keeps counted, late joiners missed earlier keeps,
untoggle used today's participant set). The nightly job computes snapshot
`keptCount` from `keeps` joined to named-stitch existence (one chunked
`GROUP BY` over keeps) and copies counters into dated
`public_stats_snapshots` rows (`ON CONFLICT DO NOTHING`, chunked by writer
id). `threads.keep_count` is maintained `±1` in `toggleKeep` (plan 05, under
02b's grant matrix) and stays **internal only** — rank and the
nightly snapshot consume it; it appears in no payload (D-34/D-37). The
nightly snapshot is event-time frozen: counts include only rows with
timestamp before the 00:00 UTC boundary (cutoff/watermark taken at the
boundary), never whatever a post-midnight commit happened to include (P3).
Reason: O(all history) nightly jobs outgrow cron caps at a midnight pile-up
(perf #7), and a lazy post-boundary recompute leaks the boundary itself.

**D-31 Moderation roles and global hide exist from v1 (Gate B).**
`writer_profiles.role` ∈ `writer|steward|owner`. Stewards (founder-appointed,
handful scale) work the queue and can set `hidden_at` on a stitch, thread, or
hand mark (global hide; opening hidden hides the thread). Stewards cannot
reveal identity — reveal is owner-only via D-08. Block stays per-hand per-thread
for writers. Amended (R3, S13): there is no `mark_hides` in v1 — steward
hide of a hand mark calls plan 11's `clearMarkPins(markId)` service so pins
null exactly like a writer clear, and every loader excludes
`deleted_at`-hidden marks as belt-and-braces. Hiding a stitch or thread
notifies the affected writer through a definer-written notification (the
author id never reaches app code), hide is reversible by an owner-only
unhide/unban with the same audit pattern, and every role change is a Server
Action writing `audit_log` (founder SQL bootstraps only the first owner).
Reason: the safety gate blocks launch and partner letters, and a
founder-only queue does not survive cohort scale (marketing Gate B).

**D-32 Profile hand mark: newest pin publicly, current for self.**
Public profiles serve the mark pinned on the writer's newest named stitch;
`/me` serves `current_hand_mark_id`. Data's current-on-profiles is rejected.
Reason: sim parity and colophon consistency, with no extra join (security C9,
frontend #12).

**D-33 Feeds use bounded candidates plus shared pure ordering.**
SQL fetches ≤150 candidate rows per page through partial indexes
(`(lang, last_stitch_at desc, id) WHERE knotted_at IS NULL`, mirrored knotted
index), bucketised by a denormalised `threads.bucket` maintained at write time
(`just-opened|moving|nearly-knotted` from stitch count, ageing from
`last_stitch_at`). The shared pure `openFeed` rotation (FNV-1a hash, bucket
interleave) runs in app memory over those candidates; knotted and following
feeds use keyset pagination. Golden-vector tests pin sim/server parity.
Amended (P6): the viewer key is salted server-side with a per-user secret
(HMAC, rotated daily) — the raw account id or pen name is never hashed
client-side, so a screenshot of feed order cannot be dictionary-matched
against candidate pen names. Reason: per-viewer hash order has no SQL
keyset (perf #1, frontend #4).

**D-34 Feed/profile/search payloads are projections, never stitch dumps.**
A `FeedCard` projection serves feeds, profiles, and search rows; distinct
hand marks resolve in one batched `IN` query per page. Whole threads (≤8
stitches) ship only on the thread page. Profiles page by latest named stitch
(`stitches(display_pen_name, created_at desc, thread_id)` keyset over distinct
threads). Amended (R2/E3): `FeedCard` (plan 04 type) carries `{seed, handCount,
lastStitchAt, openingSnippet, bucket}` plus a bounded per-viewer visible-stitch
slice `visibleStitches: FeedCardStitch[]` (first visible stitches up to 90 words) so
the current card UI renders
unchanged; the slice, `handCount` and `lastSnippet` are assembled per viewer
in plan 06's serialize step (block-visible set), with the perf budget
restated there. Amended (R9/S8, P2): `FeedCard` carries **no** `keepCount`
and no thread payload anywhere carries live `keep_count` or `rank`;
`threads.keep_count` and `rank_score` stay internal (rank + nightly snapshot
only, D-30/D-37), there is no bulk `publicStatsSnapshot` map in any payload
(stats are fetched per profile), and the per-viewer overlay carries
`keptByMe: boolean`. Reason: 20 cards × 8 stitches × ≤12 KB marks is fatal
(perf #4), and a live per-thread keep count is a timing oracle that defeats
the nightly freeze (S8).

**D-35 Shared cache holds viewer-independent bodies only.**
`'use cache'` + `cacheTag('thread:<id>')` covers the public thread body with
no `isMine` and no block filtering baked in; knotted bodies are immutable and
cache long. Per-viewer overlays (`isMine`, read seq, blocked hands) are
uncached per request. Open/following feeds, `me`, and notifications are never
shared-cached, and no broad `feed` tag is invalidated per write. Mark clearing
and account deletion collect affected thread ids and call plan 06's
`invalidateThreads(ids)` / `invalidateWriter(penName)` helpers (each
`updateTag('thread:<id>')` plus `writer:<penName>`) after commit. Reason: a thread-keyed shared cache serves
one viewer's fields to another and broad tags stampede (security #3, perf #8/#9).

**D-36 Search is trigram-first with no `tsvector` in v1.**
GIN trigram indexes on `stitches.text`, `threads.title`, `tags.name`,
`writer_profiles.pen_name` only. Queries are parameterised, LIKE-wildcards
escaped, `q` capped at 100 chars, `statement_timeout` 300 ms, candidates
filtered with `<%` then ranked in app memory (relevance tiers from shared
domain `tokenMatchScore`, then quantised rank bands, then newest). Snippets
return `{text, ranges}` rendered as segmented React text — never
`dangerouslySetInnerHTML`. Thread results carry snippet + `FeedCard`
(extended per D-34). Amended (P1, E22): search payloads are minimal
projections — windowed snippets (match ± a few words, ranges recomputed on
the window), never the full stitch text as a snippet fallback; no
`matchedStitchId` for anonymous matches (`matchedStitchId` exists only on
named matches, for the byline lookup); no `rank`, no hand ids, no exact
timestamps, and no tag `threadCount` anywhere in search payloads. The domain
`SearchResults` thread entry carries the card + snippet + `matchedStitchId?`
(named only) as a plan-04 contract change, so plan 14a fetches the thread on
tap instead of adapting up to `limit` extra fetches per search. Amended
(S26): one transaction with a single timeout budget for the whole search,
group `limit` default 20 (plan 07), clamped server-side to ≤50, minimum term
length for the threads group. Data's trigger-maintained `searchVector` is rejected for v1. Reason:
`word_similarity` ranking cannot drive GIN anyway, FTS dictionaries are weak
for CJK on Neon, and headline markup is a stored-XSS surface (perf #6,
security #7).

**D-37 Everything public is nightly or quantised; nothing live.**
Tag counts come from a nightly snapshot table (the round-3 UI shows no counts;
the field exists for suggestions), rank recomputes nightly over dirty threads
only and orders search in coarse bands, and public stats are the daily
snapshot. Data's live tag counts and Ops' hourly rank are rejected.
Amended (R8/S7): timestamps are **stored** truncated to the minute at insert
— `created_at`, `last_stitch_at`, `knotted_at` and notification `created_at`
go in already truncated, guarded by CHECKs
(`created_at = date_trunc('minute', created_at)`); the spool local date is
computed pre-truncation inside the publish transaction. Serialisation uses
one shared helper module, `src/lib/time.ts` (owned by plan 02a:
`truncateToMinute`, `isMinuteTruncated`, and `hourBucket` for plan 13's
hour-bucketed PostHog timestamps, D-45; plans 05/06/08 import it, no
per-plan copies). Amended (R9/S8, P2, P3): no
live `keepCount` and no `rank` in any payload (D-34); the nightly snapshot
and rank bands are event-time frozen at the 00:00 UTC boundary (D-30).
Amended (S9): current-minute stitches are withheld from feed cards and
search (`created_at < date_trunc('minute', now())`, the same bucket as the
bell) so counts, snippets and bucket transitions quantise with everything
else. Reason: live counts, hourly rank velocity, and second-precision times
— at rest, in logs, or in PITR backups — are timing oracles at launch scale
(security #8/#9, C5, S7; perf #13c).

**D-38 One poll endpoint, 30 s backing off to 60 s.**
`GET /api/poll` returns bell rows, your-move heads, and a delta cursor in one
query set with `Cache-Control: private, no-cache`. Foreground interval 30 s
backing off to 60 s idle, paused while hidden, refetch on focus; delivery is
quantised to minute buckets. Two-endpoint ETag polling (Ops) and flat 60 s
(Data) are both rejected; SSE and hosted realtime are deferred until sustained
polls/sec demands them (escape hatch is a transport swap behind the same
`notifications` table). Amended (S10, E25): the minute-bucket visibility
predicate applies to **all** kinds (`stitched`, `knotted`, `invited`,
`moderation`), to
your-move derivation, and to `unreadCount` (visible delivered rows only);
the cursor is the last *delivered* row's `(created_at, id)` and held rows
are simply not yet visible (no skip logic). Reason: invocation cost
dominates bytes, and 15 s delivery with precise times leaks publish
instants (perf #11/C4, security C8).

## Writes, jobs, email, files

**D-39 The stitch transaction is short, precomputed, and retry-safe.**
Domain counts are computed before `BEGIN`; the spool debit is one conditional
upsert (`INSERT … ON CONFLICT DO UPDATE … WHERE units + $n <= limit RETURNING`)
executed by plan 05 in the publish transaction — writer-local date derived
in-tx from the stored timezone via plan 02b's `my_timezone()` definer using
the pre-truncation instant, limit from plan 04's `LIMITS` (single source);
the timezone value stays inside the transaction and never reaches a
payload, log, or analytics event (S24);
fan-out is the write-inside-SQL `fanout_stitch_notifications` definer (D-04,
returns a count only; plan 05 stamps `stitch_lead`/`thread_label` on the
just-inserted rows in the same transaction) inside the same transaction;
`lock_timeout`/`statement_timeout` are set per transaction.
On `clientMutationId` conflict the transaction re-selects and returns the
existing stitch instead of surfacing a false failure. Lock order is always
thread row → hand (definer) → spool. Reason: holding `FOR UPDATE` across ~8
network round trips sets tail latency for every concurrent stitcher (perf #10).

**D-40 Jobs are nightly, staggered, chunked, and advisory-locked.**
00:00 UTC stats snapshot, 00:05 seed upsert (precomputed ±2 days, fail-soft to
yesterday), nightly rank over `rank_dirty` threads, daily auth cleanup, weekly
read-notification prune (>12 months). Each run writes a `job_runs` row keyed by
run id plus a per-job advisory lock — the `unique(job, started_at)` pair is
rejected. `*/15` email-flush exists only with a future digest and requires
Vercel Pro, stated wherever schedules appear. Reason: midnight pile-up,
same-second double-run collisions, and unstated plan requirements (perf #7/#12).

**D-41 Email v1 is magic-link only; there is no digest at launch.**
Resend sends magic links (dedicated subdomain, SPF/DKIM before launch). In-app
invites notify through the bell only. Ops' opt-in daily digest, flush cron, and
unsubscribe surface are deferred post-launch; any future digest is text-free
("a thread moved"), weekly, opt-in. Reason: sender reputation and a settings
surface buy nothing while the bell covers the need (privacy §7, frontend C7,
security C7).

**D-42 Hand marks are Postgres `jsonb` with a ported validator; R2 is deferred.**
Marks validate server-side with the sim's `validateHandMarkInput` ported
verbatim — function body and constants, including the per-point rules
(stroke ≥6 numbers, points within box ±0.05), finite numbers, 1–6 strokes,
box and aspect bounds, ≤12 KB — because DB checks cannot police `jsonb`
stroke content; rendering stays numeric paths, never raw SVG. Every
validation failure throws `invalid-hand-mark` (D-13, R13). Clearing a mark
nulls pins retroactively in one transaction (column-level
`UPDATE(hand_mark_id)` grant) and invalidates affected caches (D-35);
plan 11 exposes the internal `clearMarkPins(markId): Promise<string[]>`
service (affected thread ids) that both the writer clear and steward hide
call (R3, D-31). R2 is reserved for future server-rendered OG/share images
only and is **not built in v1**: the `/api/share/[threadId]` OG route is
deferred to a post-launch follow-up plan (R4, E30 — D-42's v1 scope wins);
v1 share slips are client-generated, unchanged. When the OG
route is eventually built it must cap `max-age` at 3600 with `?v=` derived
from a content hash including mark ids and hidden state (S16). Reason:
≤12 KB marks in Postgres keep colophons one join away and avoid a bucket
to secure (security #13, ops §4).

**D-43 The simulator never ships in production.**
Sim code, farm writers, and `SimPanel` are excluded from the production bundle
by build flag; the sim survives as (a) contract-test double and (b) a labelled
demo on its own host/branch with a persistent "not real writers" line.
Production seed assertion: zero fake users in CI. `AGENTS.md`'s "will be
deleted" line is amended to "deleted from the production bundle; retained for
tests/demo" by plans 14a/14b. Reason: Gate H honesty plus bundle hygiene (ops §6,
frontend #8).

**D-44 Previews are schema-only and deploys are atomic (Gates A/B).**
Each PR gets a Neon branch created empty (schema template, fixture seed by CI)
— production data is never copied, enforced by a CI assertion of zero
production rows rather than policy alone. Production promotion is a single
atomic Vercel deployment; rollback promotes the previous deployment (database
changes pre-launch are regenerate-and-reset per D-27, never downgrade scripts).
Amended (R14, S3): preview deployments **never** hold the database owner
credential — preview env holds only the branch `app_runtime` URL (no
`DATABASE_MIGRATION_URL`, no `MODERATOR_DATABASE_URL`), migrations run in CI
with owner secrets and never inside the deployment, `BETTER_AUTH_SECRET` and
`CRON_SECRET` values are distinct per environment (README founder steps),
and previews send mail through a fake mailer (plan 03 dev transport) or a
dedicated test-mode Resend key, never the production key. Founder region
defaults (R12, S31): Neon project region `aws-us-east-1` (matches Vercel
`iad1`), PostHog US cloud; Neon and Vercel log retention set to the minimum
the plans allow. Reason: a copied production branch exports the author-link
schema to a shareable URL, a preview holding the owner URL hands PR-controlled
code the keys to production, and partial deploys break the spool/feed
contracts (Gate A).

**D-45 Observability never carries stitch content or identities.**
PostHog cookieless, server-side aggregate events only (`thread_opened`,
`stitch_published {signature, form, lang, count_bucket}`), no autocapture, no
pageviews, no `identify()`; honoured `Sec-GPC` suppresses PostHog. Sentry uses
allowlist contexts with breadcrumbs dropped for compose/search/auth surfaces
and scrubs stitch text, queries, tokens, and emails. Audit rows never pair a
writer id with an anonymous stitch id outside the restricted schema (D-08).
Amended (S22, S23): `captureServerError` sends error code and name only —
never `err.message` (provider/Drizzle messages embed emails, stitch text and
SQL parameters); client events are dropped wholesale on compose/search/auth
routes; scrub keys extend to `authorization`, `cookie`, `credential`,
`handMark`, `strokes`, `mutationId`, `writerId`; the audit-pairing guard
drops silently with a counter metric and no `console.error` of the entry.
PostHog event timestamps are overridden to the hour bucket (or flush delayed
≥1 hour) and `count_bucket` is coarsened so timestamp + form + lang cannot
fingerprint a stitch at launch scale. Reason: platform logs and autocapture
bypass app-level scrubbers (security #12).

**D-46 IDOR rules are enumerated per mutation, not asserted globally.**
Profile lookup returns identical not-found for nonexistent and
claimed-but-never-named pen names. `markThreadRead` requires the stitch to
belong to the thread and advance by `seq` only. `knot` checks opener-ship via
the candidate hand (D-04). `block` refuses nonexistent and own hands with
generic codes. All mutations are Server Actions (Next origin-checks them);
any future Route Handler POST needs an explicit origin check. Reason: the sim's
checks are concrete and the server equivalents were specified nowhere
(security #13).

**D-47 Residual timing leaks are disclosed, not claimed away.**
Participant bell timing, thread colour grouping, and daily-snapshot deltas at
launch scale can still correlate under sustained observation; the privacy
policy says "anonymous to other writers, forever; held under restricted
access" and never "unlinkable by anyone," and discloses the court-order
pathway. Amended (S9, S10, S23, R10, R12): the disclosure also covers
non-participant observer timing and metadata correlation (polling public
feeds/search learns the minute an anonymous stitch landed; form, lang, rare
tags, title style and exact counts cluster one writer's threads), the
accepted ~90-second participant delivery residual inside the minute bucket,
vendor-side access (PostHog/Sentry receive hour-bucketed aggregates; search
URLs `/search?q=…` land in browser history and Vercel request logs, with log
retention set to the minimum — P8, S31), and block's accepted meaning
(D-10/R10: blocked text is present in payloads by decision). This list is
the accepted-residuals annex the D-49 launch gate signs against. Reason:
D-02/D-37/D-38 bound the leaks; honesty bounds the promise (security
#8/#9, privacy §3/§5).

**D-48 Legal pages, legal-request path, and retention table (S30).**
Plan 10 owns the privacy-policy and terms pages (founder/counsel-owned
text; no worker invents legal wording) alongside the safety page. Plan 16's
`docs/DEPLOY.md` carries the legal-request runbook: who receives a subpoena,
what production can actually hand over (emails via `user`, links via owner
access, no IPs beyond short-lived platform logs), how overbroad demands are
challenged, whether the writer is notified, and that a preservation/legal
hold overrides self-deletion until released (D-07). Retention is a table in
plan 09's cleanup jobs: rate-limit windows 48 hours, `email_log` 30 days,
`job_runs` 90 days, dismissed-report reporter links purged at 90 days
(S28), and `audit_log`/report periods set with counsel and recorded in the
privacy copy. Reason: wording no file holds cannot be counsel-checked, and
an unowned legal path becomes an improvised one under deadline.

**D-49 Red-team suite gates launch (S35).**
`npm run check:redteam` (script pre-created by plan 01) is wired into CI by
plan 17 — an authorised edit to plan 01's workflow, the only CI exception
this plan set allows. Launch requires a green `check:redteam` run or a
founder-signed list of accepted residuals copied from D-47 (README founder
launch checklist). Plan 17's cases must cover the fix-pass regressions:
GUC-spoof denial (S1), observer feed/search polling (S9), your-move/unread
quantisation (S10), availability enumeration rate (S4), shared-device draft
purge (S17), passkey persistence (S21), ban latency inside the cookie cache
(D-21), and payload scans for `rank`/`keepCount` (S8). Reason: a suite that
passes against the defects it exists to catch is worse than no suite,
because it manufactures confidence.

**D-50 Daily line contract additions (post-freeze, by ADR per plan 04 freeze rule).**
The daily-line prototype (binding plan `docs/plans/daily-line.md`, rulings
T1–T7) landed on the simulator after the plan 04 freeze. Its contract
additions are frozen here as of the dl/all merge into wave 1; backend
support is the follow-up plan 18 (`docs/backend/18-daily-line.md`, one
worker session). Every addition, exactly as shipped in the merge:

- `Thread.dailyLineId: string | null` (required): the id of the shard line
  the thread was opened on (`<shard>-NNN`), or null for an ordinary thread.
  Threads store the id only, never a copy of the words.
- `Thread.dailyLineHead: string | null` (required): the head words
  resolved from the shard line table by `dailyLineId` at serve time —
  derived, never stored — and null exactly when the id is null or no
  longer resolves. The head has no hand: no colour, no colophon place, no
  byline, and it counts toward neither the 8-stitch cap nor the per-unit
  thread caps (500 words / 1500 chars) nor the spool in either unit.
- `FeedCard.dailyLineId: string | null` and `FeedCard.dailyLineHead:
  string | null` (both required, D-50): the same two fields on every card
  projection (feed pages, writer profiles, search rows), assembled by
  `feedCardForThread` from the thread beside the counts. Card
  stitch/word/char counts and the visible slice derive from stitches only.
- `DailyLine = { id; text; date; lang }` and `ClientState.dailyLine?:
  DailyLine | null`: today's line for the reader's shard (first language
  read, else browser/cookie list, else English — `dailyLineShard`); `date`
  is the reader-local spool day. Null or absent hides the line card.
  Signed-out readers receive it too (the line card and its sign-in door
  are visible signed out, as the seed is).
- `DailyWallCard = { threadId; text }` and `StitchedClient.getDailyWall?
  (lineId: string): Promise<DailyWallCard[]>`: at most six other
  continuations of one line as words only — no bylines, times, counts,
  colours, hands or owner fields cross this seam. Order is shuffled with
  a stable per-viewer-per-day seed (ruling T3), so reopening never
  reshuffles; an unknown line id returns no cards; the viewer's own
  continuations and threads opened by a hand the viewer blocked never
  appear. Optional in the seam: a client without it has no wall. Gating
  behind a publish today is the caller's (the seam only serves words).
- `StitchedClient.openThread` input gains optional `dailyLineId?: string`,
  checked server/sim-side against today's line for the opener's shard
  (opener-local spool day): a stale, wrong-shard or unknown id opens an
  ordinary headless thread (`dailyLineId: null` on the result) and never
  blocks publishing. Head words spend no spool in either unit. A retry
  with the same `clientMutationId` returns the existing thread unchanged,
  head included, with no double debit.
- `NewThreadDraft.dailyLineId?: string | null` (drafts only): a resting
  line draft is the new-thread draft plus this id; restore revalidates it
  against today's line exactly like a fresh opening id.
- Search: a daily-line head scores as title-like text. A thread matched
  only by its head carries `snippet: null` and no `matchedStitchId` key
  (absent, never null — D-36 unchanged); the card still carries the head
  fields above. No snippet, byline or hand is ever taken from the head.
- Domain helpers shipped beside the seam (pure, shared by sim and any
  server port): `DAILY_WALL_MAX = 6`, `dailyLineShard(langs, browserLangs?)`,
  `dailyLineIndex(date, shard, count)` (per-shard permutation, no repeat
  within fourteen days at table sizes 28+), `dailyDoors(state,
  excludeThreadIds?)` (at most one thread per Open stretch, longest-waiting
  first, stable per local date and shard; plumbing only — no name, count
  or reason for a door ever reaches the reader), and `seedPlacement(text,
  seed)` (whole-word bucket for the share clause only; fails open; never
  surfaced as a verdict).

Safe degradation until plan 18 lands: an HTTP client may omit
`getDailyWall` (no wall), serve `dailyLine: null` (no card), and ignore
`dailyLineId` on open (every thread headless). The conformance suite
(`src/test/contract/stitch-conformance.test.ts`) gained must-match sim-arm
rows for each addition above plus golden vectors (`dailyCard` in
`golden-feeds.json`, plan 06 consumes them unchanged); plan 14a's HTTP arm
must run the same rows. Reason: the freeze rule exists so contract growth
is deliberate and reviewed; the daily line is a shipped prototype surface,
so its growth is recorded here rather than smuggled past the freeze.

**D-51 Hand-mark lookup read (additive; `FeedCard` unchanged).**
The frozen `FeedCard` (D-34) carries hand-mark ids only, so HTTP-mode
feed/profile cards cannot draw marks from the card alone. A cached
public read — `fetchHandMarksByIds(markIds)` (`src/lib/reads/hand-marks.ts`
behind `src/data/read-actions.ts`) — resolves stroke bodies for a set
of ids, and card surfaces attach them to the synthesized thread
exactly as the whole-thread read does. Public only: a mark resolves
while `deleted_at IS NULL`, its strokes survive, and a named,
non-hidden stitch in a non-hidden thread pins it; deleted, hidden,
unpinned, and unknown ids resolve to nothing. The payload is the
domain `HandMark` (`id`, `width`, `height`, `strokes`, `createdAt`)
only — no writer id ever leaves the server. It caches like other
public reads (`'use cache'`, one `mark:<markId>` tag per id, 60 s
revalidate / 300 s expire, D-35) and the writer clear (plan 11) and
steward hide (plan 10) invalidate those tags post-commit alongside
`invalidateThreads`. The HTTP client primes the lookup for each
visible card slice in one batched call; the sim and fake arms
resolve the same pinned marks from their snapshots. This is an
addition beside the contract, not a change to `FeedCard`: the type
gains no field and no card payload changes shape. Reason: colophon
marks are product-visible on knotted cards (sim parity), and only
the lookup keeps the frozen projection frozen while serving them.

**D-53 AI moderation: two refusal codes, a system actor, observe before enforce.**
Plan 20 (`docs/backend/20-ai-moderation.md`; binding policy and rulings
M1–M10 in `docs/moderation/plan.md`, prompt and 440-item eval in
`docs/moderation/`) adds automated moderation behind one provider seam.
Error codes: `not-a-stitch` ("this one doesn't read as a stitch yet. your
words are kept.") for a corroborated tier-1 reject — confidence ≥ 0.9,
reason in {keyboard mash, spam, near-duplicate repeat}, deterministic
corroboration fired — and `second-read` ("this one is waiting for a second
read. your words are kept.") for the plan's one unpublished state,
quarantine of suspected legal-floor content (erotic content involving
minors, credible threat or doxxing of a real person, targeted harassment
of an identifiable real person) pending a priority tier-2 read.
Reusing `not-allowed` for rejects is rejected (its copy accuses;
classifier reasons are never shown to writers). The AI acts as a **system
actor**: `moderation_actions.actor_id` NULL with `actor_kind='ai'`,
authority from the moderator login and the `ai_notify_writer_of_hide`
definer arm only (D-04 shape; never a forged steward session or a
caller-supplied flag). AI hides are **provisional** — any steward may
reverse one, audited — while a human-made hide stays owner-only to
reverse (D-31 unchanged for human hides; the losing position, "every AI
hide needs steward confirmation before it takes effect", is rejected in
favour of provisional-and-reversible with a stitch-first queue). Modes:
production runs `MODERATION_MODE=observe` (verdicts, attempts, and jobs
recorded, suggested to stewards; low-effort rejects publish and AI
hides do not take effect) until the held-out eval gate passes on the
test split; `enforce` then activates reject and hide. **Legal-floor
quarantine applies in both modes** (review fix F-6, Opus ruling: M1
fail-closed for the legal floor overrides observe; a tier-2 keep
publishes a quarantined stitch in either mode). Absent mode ⇒ observe.
Unset `MODERATION_MODEL_T1` is the master off-switch for every AI
effect — tier 2, report intake, and second reads included (F-7). Reason: a reasonless terminal reject with no second-read path
punishes exactly the writers the policy protects (second-language,
dialect, testimony, short-form), forged steward authority breaks the
restricted-schema guarantees, and an un-gated enforce launch cannot prove
its false-reject bound — so the codes keep the draft, the actor stays
honest, and observe earns enforce.
**D-52 Strands contract additions (ST0; binding rules/plan in
`docs/plans/strands-rules.md` / `strands-plan.md`).** A thread may
split: every stitch records the stitch it continues. The frozen
contract grows, each field required on served values:
`Stitch.parentStitchId: string | null` (the opening's is null);
`Thread.strands: StrandRef[]` (`{ endStitchId, length, knotted }`,
one per end, in creation order — the original strand first, then
each later sibling's strand after its split stitch published;
derived from parent links, never stored separately);
`FeedCard.strands` / `strandCount` / `defaultStrandEndId`, and
`FeedCardStitch.parentStitchId`. A card shows the default strand
(the strand of the most recent visible stitch): its slice and its
stitch/word/char counts are that path's, while `handCount` and
colour ranks stay whole-thread over the visible set. On an unsplit
thread every value is exactly the pre-strand one. The publish seam
gains two optional inputs, kept optional so pre-strand composers
keep working unchanged: `addStitch({ afterStitchId, startStrand })`
— omitted `afterStitchId` continues the default strand's end, and
strand-aware composers always pass it. Two verdicts guard a moved
target, in this publish order (sim is the reference; plan 19 mirrors
it server-side): mutation retry first (a `thread-moved` verdict
records no mutation, so the composer's resolved retry with the same
key can publish); signature lock; then, when an explicit
`afterStitchId` already has a continuation and `startStrand` is not
set, `thread-moved` carrying `newStitches` (the unseen descendants
in publish order; nothing publishes, nothing debits); then the
targeted gates (`canAddStitch` along the target's path — twice-in-
row follows the path, caps are per strand at 8 stitches / 500 words
/ 1500 graphemes, max-per-hand stays per thread); then the split
limits as new gate reasons `continuation-limit` (a stitch takes at
most 2 continuations) and `strand-limit` (a thread takes at most 3
strands); then word validation against the target path's room.
`knot(threadId, endStitchId?)` knots one strand (the default strand
when omitted, i.e. the whole thread when unsplit); a strand knots
at its cap or by this flow, `Thread.knottedAt` sets only when every
strand is knotted, and only that final knot notifies. Pure helpers
land in `src/domain/strands.ts` (re-exported from `rules.ts`):
`strandOf`, `strandPaths`, `strandDepth`, `defaultStrand`,
`deriveStrands`, `childrenMap`, `descendantStitches`,
`sharedPrefixLength`, `parentIdOf`, plus `canSplitFrom` in
`rules.ts` (the deliberate-split door: signed in, open thread,
stitch with 1 continuation, under 3 strands, not mine, under my
2-per-thread; spool and word room stay publish-time). Notifications
follow the path (rules §7): a stitch notifies writers on its own
path only. `unseenStitches` keeps its whole-thread publish-order
meaning for now; strand-scoped reading is ST2's. Safe degradation
until plan 19 lands the column: server reads/writes derive parents
linearly (previous stitch by seq) and serve one strand per thread,
the Server Action wire carries `thread-moved`'s payload only in
process (plan 19 shapes the real wire), and the http client's cache
recomputes strands over merged stitches preserving known knots.
Sim: storage v8 (`st-sim-v8`), v4–v7 payloads migrate with linear
parent backfill (a recorded parent naming an earlier stitch
survives), per-strand knot store, two strand seeds and the
"someone stitches while i write" panel action. The conformance
suite gains must-match strand rows on both arms plus a `strandCard`
golden case (the shared `golden.threads` fixture stays linear, so
plan 06 parity over it is untouched apart from the new fields).
Reason: recorded here per the freeze rule, as D-50 was — strands
change what a stitch, a cap, a knot and a card mean, so the growth
is deliberate, reviewed, and pinned by vectors before any surface
draws it.

**D-54 Lifecycle email program (amends D-41, D-45 narrowly; plan 21).**
Opt-in lifecycle letters exist as their own program on plan 12's rails
(own lifecycle From on an aligned subdomain, never `sign-in@`; HMAC
suppression and the dedupe `email_log` reused; bell rows translated
text-free by plan 21 WP-E). Amends D-41: a digest now exists — weekly
by default, one coalesced lifecycle mail per writer per local spool
day at most, quiet-hours deferred, `List-Unsubscribe` (RFC 8058) plus
footer link plus postal address on every send — and it stays
text-free at launch exactly as D-41 required of any future digest.
The named-quote tier (body-only stitch leads behind a separate
toggle) is **not** adopted: it needs its own D-41 amendment and
founder sign-off before it may be built, and it never reaches
anonymous strands under any tier. Amends D-45 narrowly: PostHog's
allowlist gains exactly one event, `preference_changed {kind}`,
hour-bucketed like every aggregate; email send/click counters stay
in `email_log` and nightly SQL (WP-G), never duplicated into
PostHog, and no per-writer mail behaviour is tracked anywhere.
Consent is an append-only ledger (`email_consents`, partial-unique
open row per stream) retained for account life plus counsel's tail
(D-48) and deleted inside `tombstone_self()` (D-07); preferences
mirror it row-for-row through one writer function so the two never
diverge. Scheduling deviates from D-40's `*/15` sketch to the
Hobby-safe shape (ruling G4): a daily cron enqueues per claimed
timezone (D-16/D-26), normal traffic drains opportunistically, and
hourly granularity arrives only with Vercel Pro behind
`LIFECYCLE_CRON_GRANULARITY`. The master switch
`LIFECYCLE_EMAIL_ENABLED` (unset = nothing sends; ledger and
preference UI still work) and per-stream kill switches gate every
lifecycle send; transactional mail is unaffected. Contract additions
recorded here per the freeze rule (D-50/D-52 precedent):
`ClientState.emailPreferences?` and the optional
`getEmailPreferences`/`setEmailPreferences` seam methods, with the
`EmailPreferences` shape frozen in plan 21. Reason: answering and
the daily-line ritual are the retention levers, but a digest that
quotes hands or a tracker that follows writers would spend the
scoped anonymity promise (PRIVACY.md) for clicks — so mail carries
the memory of the bell, never its words.

## Decision index

| ADR | Subject | Plans |
|---|---|---|
| D-01 | Round 3 already landed | 04, 14a, 14b |
| D-02–D-08 | Anonymity storage, hands, definer, deletion, reveal | 02a, 02b, 03, 05, 06, 10 |
| D-09–D-14 | Facade seam, pessimistic publish, auth seam, errors | 04, 05, 06, 14a, 14b |
| D-15–D-19 | CJK counting, spool tz, write-first, sound, drafts | 04, 05, 14a, 14b, 15 |
| D-20–D-25 | Magic link, sessions, passkey, rate limits, invites | 03, 12 |
| D-26–D-31 | Writer table, baseline, driver, counters, steward roles | 01, 02a, 02b, 09, 10 |
| D-32–D-38 | Pins, feeds, projections, cache, search, time, poll | 02a, 02b, 06, 07, 08 |
| D-39–D-42 | Write tx, jobs, email, hand marks/R2 | 05, 09, 11, 12 |
| D-43–D-47 | Sim/demo, previews/atomic deploys, observability, IDOR | 13, 14a, 14b, 16, 17 |
| D-48 | Legal pages, legal-request runbook, retention | 09, 10, 16 |
| D-49 | Red-team launch gate | 01, 17 |
| D-50 | Daily line contract additions | 05, 06, 18 |
| D-51 | Hand-mark lookup read (additive) | 06, 10, 11, 14a, 14b, 14c |
| D-53 | AI moderation codes, system actor, observe/enforce | 05, 08, 09, 10, 20 |
| D-52 | Strands contract additions | 04, 05, 06, 08, 19 |
| D-54 | Lifecycle email program (amends D-41, D-45 narrowly) | 12, 13, 21 (WP-A–H, S) |




## Opus final rulings on the consistency pass (2026-12-12)

- F-1 The 17-definer composition from pf-edit is confirmed. The spool date stays computed inside the publish transaction; no #18 definer.
- F-2 `email_suppressions` (HMAC only) is kept indefinitely; a suppression list that expires stops protecting people. Disclosed in the privacy copy.
- F-3 Public snapshots count visible named stitches only (`hidden_at IS NULL`). A hidden stitch never adds to anyone's public numbers.
- F-4 Keep the nightly `tags_daily_counts` write. It is aggregate-only, cheap, and avoids a schema change when tag suggestions by popularity arrive post-launch. Plan 07 still never orders by it in v1.
- F-5 Plan 08 is wave 2b, per its Depends on.
