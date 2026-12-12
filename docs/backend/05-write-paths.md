# 05 — Server write paths: open/stitch/knot/keep/follow/invite/block/report

Outcome: every mutation runs as a Server Action in a short transaction that
re-validates with shared domain rules, serialises on the thread row, debits
the per-script spool, fans out notifications atomically, and returns the
existing `StitchedError` codes. This is the critical-path plan.

Decisions: D-04 (as amended here: session-token-hash GUC, write-inside-SQL
fan-out), D-05, D-06, D-11, D-13, D-15, D-16, D-25, D-30 as amended here
(`threads_stitched` maintained at write; writer `kept_count` computed
nightly by plan 09, never at write), D-33 (count bucket only; ageing promotion
is read-time in plan 06), D-39, D-46. `mark_hides` does not exist in v1.

## Depends on

02b (tables incl. `threads.opener_hand_id`, definer fns incl.
`find_stitch_by_mutation`, `fanout_stitch_notifications`, `my_timezone`,
`my_spool`, `tombstone_self`), 03 (`requireWriter`,
`requireRecentAuth`, `setWriterGuc(tx, sessionTokenHash)`, `RATE_LIMITS` +
allow/record — trial-publish resume does not re-run Turnstile, claim consumed
it), 04 (contract, counting, domain validators), 06 (`invalidateThreads` /
`invalidateWriter` helpers — code against 06's wave-2a interface), 02a
(`src/lib/time` `truncateToMinute` — plan 02a owns the module, 02a §Owns;
06/05/08 import it alike). Wave 2b: starts after 03 + 06 contracts merge.

## Owns (exact paths)

- `src/data/actions.ts` (all mutation Server Actions **except**
  claim/availability/timezone/sessions — plan 03 owns those; read actions are
  plan 06's `src/data/read-actions.ts`, never defined here)
- `src/lib/writes/open-thread.ts`, `stitch.ts`, `knot.ts`, `keep-follow.ts`,
  `invite.ts`, `block-report.ts`, `read-markers.ts`, `account.ts`
  (self-delete action + export builder), `errors-map.ts` (DB/trigger
  failures → `StitchBlock` codes)
- `src/app/api/me/export/route.ts` (GET export handler; logic in
  `account.ts`, route is a thin recent-auth + `no-store` wrapper)

No other plan writes stitches. Plan 10 owns moderation *actions on reports*;
your `report` action only files the report row. There is no per-reporter
mark hide in v1: no code in this plan reads or writes `mark_hides`, and a
mark-addressed abuse reaches stewards through the pinned stitch's report.

## Consumes / exposes

Consumes: 02b definer fns via the session-token-hash GUC (03's
`setWriterGuc(tx, sessionTokenHash)` first in every transaction; definer
signatures take no writer id — SQL derives the writer and recent-auth from
the `session` row); 03 `requireWriter`/`requireRecentAuth`/`RATE_LIMITS`
(`rateLimitAllow`/`rateLimitRecord`); 04 `countForText`, `canAddStitch`
semantics, `validateTags`, `detectLanguage`, unit-aware title validator (see
Transaction shapes); `src/lib/time` `truncateToMinute` owned by plan 02a —
import it for every timestamp this plan inserts; never copy a local
truncation. 06 `invalidateThreads(ids)` / `invalidateWriter(penName)`;
13 `trackAggregate(event, props)` + `countBucket(n)` (post-commit only, see
below).

Exposes: Server Actions matching `StitchedClient` mutations (names and return
types exactly as frozen in `src/data/client.ts` / `src/domain/types.ts`) —
`openThread`, `addStitch`, `knot`, `invite`, `toggleKeep`, `toggleFollow`,
`block`, `report`, `markNotificationsRead`, `markThreadRead`,
`setReadLanguages`, `deleteAccount`. Returns follow the frozen types:
`openThread` → `Thread`, `addStitch` → `Stitch` (built from public rows;
the `Thread` carries no keep counter — see next sentence), everything else
`void` (toggles included — the HTTP client derives the new kept/following
state from its prior `me` state plus success, plan 14a).
No action return contains a keep counter: `keepCount`/`kept_count` never
leaves the server in any payload this plan builds (`threads.keep_count`
stays internal for plan 09 rank/snapshot only; `keptByMe` is plan 06's
overlay field, derived from `keeps`, never set here). Every timestamp this
plan inserts (stitch/thread/notification/`knotted_at`/`last_stitch_at`)
is stored already truncated to the minute via `truncateToMinute`; the spool
debit derives the writer-local date in-tx from the stored timezone via 02b
`my_timezone()` using the pre-truncation instant (step 5) — a truncated
value is never used for it, and the timezone never leaves the transaction.
`exportMyData` is not a Server Action: `GET /api/me/export` (Owned above)
requires recent auth, returns the JSON shape in Transaction shapes with
`Cache-Control: private, no-store`, and maps failures as JSON
(`401 {code:"signed-out"}`, `403 {code:"not-allowed"}`) since route handlers
cannot throw `StitchedError` to a caller.

Post-commit duties (every publish/knot/delete, after `COMMIT`, inside the
action — never delegated to the client): cache invalidation via 06 helpers
(`invalidateThreads` on publish/knot; threads + writer on delete — the
helpers wrap `updateTag('thread:<id>')` / `updateTag('writer:<pen>')`
internally, 06 `invalidate.ts`) and
aggregate events via 13 `trackAggregate` — `thread_opened {form, lang}` on
open, `stitch_published {signature, form, lang, count_bucket}` on every
publish (`count_bucket = countBucket(units)` from plan 13 — 13 owns the
mapper and its edges `1 → "1"`, `2–10`, `11–25`, `26–50` (values above 50
stay in the top bucket); char stitches pass
grapheme units through the same edges; no local bucket mapping here),
`thread_knotted {auto}` on knot and
auto-knot. No timestamp is passed (13 stamps the hour bucket). Event or
invalidation failure is caught, reported via 13 `captureServerError`, and
never fails or rolls back the action. Audit/event payloads never contain
stitch text, titles, emails, timezone values, or token hashes.

## Transaction shapes (implement exactly)

Shared pre-transaction validation (before `BEGIN`, no DB writes on failure):
`requireWriter()` (fresh status read); rate buckets — record `publish-burst`
attempt (full → `rate-limited` before any lock is taken), allow-check
`publish-writer` daily successes and, for `openThread`, `thread-open-writer`
(full → `rate-limited`); `countForText(text)` → `{units, unit, graphemes}`
(unit = 04's `unitForText`: script of the first letter/digit); stitch caps
from 04 `LIMITS` (word ≤50, char ≤120; over → `too-long`); forbidden
characters in text and title — Unicode `Cc` except `\n`/`\t`, plus bidi
controls `U+061C, U+200E, U+200F, U+202A–U+202E, U+2066–U+2069` (present →
`not-allowed`); zero letter/digit content → `no-words`. No Turnstile check
here (claim already verified it, including the trial-publish resume path).

Publish (`addStitch`/`openThread`), exact order. `lock_timeout 2s`,
`statement_timeout 5s` set transaction-locally; `setWriterGuc` is the first
statement after `BEGIN`:
1. `addStitch`: `SELECT … threads FOR UPDATE` (missing → `not-found`;
   `hidden_at` set → `not-allowed`). `openThread`: no thread row exists yet,
   so no lock at this step.
2. **Replay lookup before any check that could reject the caller's own first
   stitch:** call 02b definer `find_stitch_by_mutation(clientMutationId)`
   (GUC writer only; 02b #3 returns `(stitch_id, thread_id)` of the caller's
   stitch for that mutation id, or null). Hit → return the existing stitch
   (`addStitch` → `Stitch`;
   `openThread` → that stitch's `Thread`, built from public rows) and
   `COMMIT` with zero writes — no spool debit, no hand creation, no
   counters, no events. Miss → continue.
3. Re-checks against public rows (locked thread for `addStitch`): not knotted,
   not hidden, `stitch_count < 8`; twice-in-row and max-2 and signature-lock
   against the caller's **lookup-only** hand from `my_hand(threadId)` (null =
   no hand yet, all three pass): last stitch's hand ≠ caller hand
   (`twice-in-row`), caller-hand stitch count <2 (`max-per-hand`), and if a
   caller hand exists the new `signature` must equal that hand's first stitch
   signature (`SELECT signature … ORDER BY seq LIMIT 1`; mismatch →
   `not-allowed`); per-unit thread caps independently — word-unit adds to
   `threads.word_count` (cap 500), char-unit adds to `threads.char_count`
   (cap 1500), exceeding either → `too-long` (mixed-unit threads cap each
   unit separately).
4. Hand: publish-only `get_or_create_hand(threadId)` (02b #1 returns the
   `hand_id` uuid; creates with
   `first_seq = locked stitch_count + 1` under the thread lock; never called
   by knot/overlay/any non-publish path — those use `my_hand` only).
5. Spool (D-39 conditional upsert, no spool definer): call 02b
   `my_timezone()` (#9) in-tx; derive `localDate` from the pre-truncation
   instant in the stored timezone; upsert
   `INSERT INTO daily_spool (user_id, local_date, unit, units_used)
   VALUES (caller, localDate, unit, units) ON CONFLICT (user_id,
   local_date, unit) DO UPDATE SET units_used = units_used +
   EXCLUDED.units_used WHERE units_used + EXCLUDED.units_used <=
   LIMITS[unit].spool RETURNING units_used` (limits from 04 `LIMITS`,
   single source — word 100/day, char 300/day). No row returned (pool
   exhausted) → rollback, mapped to `no-words` via `errors-map`. The
   timezone value stays inside the transaction — never logged, returned,
   or put in any payload (S24). Also record this success in
   `publish-writer` (+ `thread-open-writer` for opens) inside the same tx.
6. Insert stitch: random UUID id (DB `defaultRandom`, never sequential);
   counts stored as word unit → `word_count = units`,
   `grapheme_count = graphemes`; char unit → `word_count = 0`,
   `grapheme_count = units`; `count_unit = unit`;
   `created_at = truncateToMinute(now)` via `src/lib/time`;
   `display_pen_name` = caller's pen name iff signature is `named` (read from
   own profile row in-tx; in-tx status re-read also happens here — banned →
   rollback `not-allowed`), else `NULL`; `hand_mark_id` = caller's
   `current_hand_mark_id` iff named, else `NULL`.
7. `insert_author_link(stitchId, clientMutationId)` (GUC-only definer;
   `UNIQUE(writer_id, client_mutation_id)` in `restricted.author_links`).
   Concurrent duplicate `openThread` race (two txs both miss step 2): the
   loser's insert hits the unique → rollback → action re-runs step 2 in a
   fresh tx and returns the winner's `Thread` (via `errors-map`).
8. Thread counters in the same tx: `stitch_count + 1`, per-unit
   `word_count`/`char_count` += stored counts, `last_stitch_at =
   truncateToMinute(now)`, `bucket` = domain count-bucket helper
   (`openBucket` boundaries in `rules.ts`: ≤2 `just-opened`, ≥5
   `nearly-knotted`, else `moving` — stitch count only; ageing promotion is
   computed at read time by plan 06, never written), `rank_dirty = true`;
   `openThread` also sets `opener_hand_id` = opener hand. Auto-knot when
   `stitch_count = 8` or the stitch's unit total reaches its cap:
   `knotted_at = truncateToMinute(now)`.
9. Author rows: first named stitch by this writer in this thread (no prior
   public stitch with `display_pen_name` = caller pen name in thread) →
   `threads_stitched + 1` (the only writer counter maintained at write);
   `last_signature = signature` on every publish; advance author's
   `read_markers` to the new `seq`.
10. Fan-out inside SQL (02b #4 exact 5-argument signature): call definer
    `fanout_stitch_notifications(threadId, kind, stitchId, actorHandId,
    colorSeq)` returning the inserted count only. For `stitched`:
    `stitchId` = the new stitch, `actorHandId` = step 4's hand, `colorSeq`
    = the author's hand rank in `threadColors` first-appearance order over
    public stitches (derivations as in plan 08's ports); the definer
    derives `actor_pen_name` in SQL from the stitch row (named → pen
    name, anonymous → NULL), resolves every participant (`hand_links`
    writers except the GUC author), and inserts the rows with
    `stitch_lead`/`thread_label` NULL pending the stamp below — recipient
    writer ids never reach app memory. Same-tx stamp (before commit):
    `UPDATE notifications SET stitch_lead = quoteLead(text, 6).text,
    thread_label = title ?? opening stitch's quoteLead(·, 6) WHERE
    stitch_id = newStitch AND kind = 'stitched'` over the just-inserted
    rows (no writer ids touched). Auto-knot (step 8): second call in the
    same tx — `(threadId, 'knotted', NULL, NULL, NULL)` — then stamp
    `thread_label` (`title ?? opening quoteLead`) on its rows
    (`WHERE thread_id = threadId AND kind = 'knotted'`; lead/colour stay
    NULL).
11. `COMMIT`, then post-commit duties (Exposes): invalidation, events,
    return projection.

`openThread` additionally, before step 6: title via 04's unit-aware title
validator (word titles ≤ `TITLE_MAX_WORDS` = 6 words; char titles ≤ the
grapheme cap constant 04 defines in `script-limits`; over → `too-long`,
forbidden chars → `not-allowed`); `form` domain-enum validated; `lang` =
validated override else `detectLanguage(text)`; tags via `validateTags`
(normalised, ≤3, `duplicate`/`invalid-tag` → `invalid-tags`,
`too-many` → `invalid-tags`) inserted once into `thread_tags` (immutable);
`seed_word` copied from `seeds` for `(today UTC, lang)` (missing row → `NULL`;
plan 09 precomputes ±2 days); thread id random UUID; step 8 sets
`opener_hand_id`.

Others (each: `requireWriter` + burst-appropriate bucket record first, then
`BEGIN` + `setWriterGuc` + tx-local timeouts unless stated):
- `knot(threadId)`: record `publish-burst`; thread `FOR UPDATE` (missing →
  `not-found`, hidden/knotted → `not-allowed`); opener check via lookup-only
  `my_hand(threadId)` — null or ≠ `threads.opener_hand_id` → `not-allowed`;
  ≥3 stitches else `not-allowed`; set `knotted_at = truncateToMinute(now)`;
  fan-out `knotted` rows via the definer's knotted mode (step 10: one
  `fanout_stitch_notifications(threadId, 'knotted', NULL, NULL, NULL)`
  call, then the same-tx `thread_label` stamp; recipients resolved in
  SQL from `hand_links`);
  commit → invalidate + `thread_knotted {auto:false}`.
- `toggleKeep(threadId)`: thread exists and not hidden else `not-found`;
  `INSERT INTO keeps (user_id, thread_id, created_at) VALUES (caller,
  threadId, truncateToMinute(now)) ON CONFLICT DO NOTHING RETURNING` →
  inserted: `threads.keep_count + 1` (`created_at` is the event-time row
  plan 09's frozen snapshot reads, D-30/P3); conflict: `DELETE keeps`
  returning → count −1.
  Return `void`. `writer_profiles.kept_count` is
  never written here (plan 09 computes it nightly from `keeps` joined to
  named-stitch existence); no invalidation, no event (counts never ship).
- `toggleFollow(penName)`: target predicate identical to plan 06's profile
  visibility — profile exists with that pen name, `status='active'`, and ≥1
  named visible stitch (`display_pen_name = penName AND hidden_at IS NULL`);
  nonexistent / never-named / hidden-only / banned / deleted / self →
  identical generic `not-allowed`. Toggle `follows` row (session user →
  target `user_id`); return `void`.
- `invite({threadId, penName})`: record `invite-burst` + `invite-writer`
  attempts first (daily full → `rate-limited` — the sender's own bucket only).
  Every other outcome returns identical `void` success with no row: unknown
  name, ineligible, self-invite, inviter not a thread participant
  (`my_hand` null), thread knotted/hidden, already invited
  (`UNIQUE(thread, inviter, invitee)`), pending cap (invitee has ≥5 pending
  invite rows — `accepted_at IS NULL` AND created in the last 7 days, the
  02a `invites` pending definition), blocked inviter (invitee has a
  `thread_blocks` row for inviter's hand in this thread). Eligible iff
  inviter follows invitee OR invitee has a named stitch in this thread (no
  seed writers server-side; v1 invites carry **no** free-text message —
  insert columns are exactly `(thread_id, inviter_id, invitee_id,
  created_at)` with `created_at = truncateToMinute(now)`). Success inserts
  the invite row plus one `invited`
  notification for the invitee: `actor_pen_name` = inviter pen name only if
  the inviter has a named stitch in this thread, else `NULL` ("someone
  invited you"); `stitch_id = NULL`, `stitch_lead = NULL`,
  `color_seq = NULL`, `thread_label` computed as in step 10.
- `block({threadId, handId})`: hand must appear in that thread's public
  stitches and ≠ caller's `my_hand` (own/nonexistent → generic
  `not-allowed`, D-46); add-only `INSERT thread_blocks ON CONFLICT DO
  NOTHING` (repeat block is silent success). No unblock in v1.
- `report(stitchId)`: record `report-burst` + `report-writer` (full →
  `rate-limited`); stitch must exist as a public row else `not-found`;
  insert `reports(reporter_id = session user — server-derived, never a
  client-supplied field, stitch_id, hand_mark_id = NULL,
  reason_code = 'unspecified', note = NULL, status = 'open',
  created_at = truncateToMinute(now))` (02a: `reason_code` NOT NULL
  ≤32 chars, code list owned by plan 10 — `'unspecified'` is plan 10's
  single v1 code, inserted server-side since the v1 client sends no
  reason/note). Duplicate open
  report by same reporter+stitch (partial unique) → `not-allowed`. No
  notification, no event, no `mark_hides` write anywhere.
- `markNotificationsRead()`: `UPDATE notifications SET read_at =
  truncateToMinute(now) WHERE recipient_id = caller AND read_at IS NULL`
  (02a `read_at` column; plan 08's `BellRow.read` derives from it).
- `markThreadRead(threadId)`: thread exists else `not-found`; upsert
  `read_markers` advance-only to the thread's current max `seq`
  (`GREATEST` semantics — a stale call never moves the marker backwards).
- `setReadLanguages({readLanguages})`: claimed writer only (signed-out →
  `signed-out`; signed-out language choice is client-local state in plan 14a,
  never a server write); every entry ∈ domain language list, deduped, else
  `not-allowed`; update own `writer_profiles.read_languages` only.
- `deleteAccount()`: `requireRecentAuth()`; one tx, `setWriterGuc` first
  (all SQL identity derivation happens before session rows are deleted at
  the end). Reads own profile (`pen_name`) first, then in order:
  (a) `UPDATE threads SET keep_count = keep_count − 1` for every thread in
  caller's `keeps`; (b) collect distinct thread ids of caller's named
  stitches; (c) anonymise: `UPDATE stitches SET signature='anonymous',
  display_pen_name=NULL, hand_mark_id=NULL WHERE display_pen_name = penName`
  (satisfies the extended CHECK `signature='named'` iff pen name present);
  (d) `UPDATE notifications SET actor_pen_name=NULL WHERE actor_pen_name =
  penName`; (e) `UPDATE reports SET reporter_id=NULL WHERE
  reporter_id = caller`; (f) definer `tombstone_self()` (02b #17 —
  GUC-derived writer, recent-auth in SQL, refuses while `legal_hold_at`
  is set; app holds no `restricted` grants and no UPDATE grant on
  `writer_profiles(pen_name, status, terms_version, age_attested_at)`, so
  the restricted purge and profile tombstone run inside the definer):
  deletes caller's `restricted.author_links` + `hand_links`; tombstones
  the profile per D-07 (`status='deleted'`,
  `pen_name`/`timezone`/`read_languages`/`last_signature`/
  `current_hand_mark_id`/`terms_version`/`age_attested_at`/`tz_changed_at`
  nulled/emptied, `threads_stitched=0`, `kept_count=0`,
  `pen_name_skeleton` retained — sole retained personal
  column besides PK/status, permanent reservation) and scrubs the kept
  `user` row in the same call (`email = 'deleted-' || sanitisedUserId ||
  '@deleted.invalid'`, `name = NULL` — non-`[A-Za-z0-9_-]` → `-`; RFC 2606
  `.invalid` never delivers; `app_runtime` holds no UPDATE grant on
  `user.email`/`user.name`, so no app-side scrub step exists);
  (g) direct deletes: `daily_spool`, `follows` (both
  directions), `keeps`, `thread_blocks`, `read_markers`, `notifications`
  (recipient = caller), `invites` (inviter or invitee = caller),
  `hand_marks` (hard-delete every version row incl. `strokes`; no soft
  `deleted_at` tombstone for marks), passkey credential rows, `account` rows,
  `verification` rows for caller's email/canonical email, `session` rows for
  caller (including current). The same email may re-register later as a
  brand-new writer; the old pen name never (R7). Legal hold: if 02b's
  `writer_profiles.legal_hold_at` is set, abort `not-allowed` before any
  write (pre-check here; the definer also refuses — hold overrides
  self-deletion until released by owner). `COMMIT` →
  `invalidateThreads(collectedIds)` + `invalidateWriter(formerPenName)`
  inside the action; return `void`. Rate-window rows are hashed buckets
  left to expire (48 h), never rewritten.
- Export (`GET /api/me/export`, recent auth): tx-local read returning exactly
  `{profile: {penName, status, readLanguages, timezone, lastSignature,
  currentHandMarkId, termsVersion, ageAttestedAt, createdAt}, email,
  stitches: [{id, threadId, seq, signature, text, wordCount, graphemeCount,
  countUnit, handMarkId, createdAt}] (all own stitches incl. anonymous via
  `my_anonymous_stitches()` union own named), spool: [{localDate, unit,
  unitsUsed}] (via `my_spool()`), handMarks: [{id, version, width, height, strokes,
  deletedAt}], follows: [penName…], keeps: [threadId…], blocks:
  [{threadId, handId}], invitesSent: [{threadId, inviteePenName,
  createdAt}], invitesReceived: [{threadId, inviterPenName, createdAt}],
  notifications: [{kind, threadId, stitchId, actorPenName, createdAt,
  readAt}]}` (counterparty pen names resolve to `NULL` for deleted writers).
  Required grants for this plan (02b matrix covers): `DELETE` on
  `daily_spool`/`follows`/`keeps`/`thread_blocks`/`read_markers`/
  `notifications`/`invites`/`hand_marks`/`session`/`account`/`verification`/
  passkey table; `INSERT`/`UPDATE` on `daily_spool` (step 5 upsert, own
  rows); column `UPDATE` on `stitches(signature, display_pen_name,
  hand_mark_id)`, `threads(keep_count, counters, bucket, rank_dirty,
  knotted_at, last_stitch_at, opener_hand_id)`, `writer_profiles` own-row
  columns (`read_languages`, `last_signature`, `current_hand_mark_id`,
  `timezone`, `tz_changed_at`, `threads_stitched`, `kept_count` — tombstone
  columns `pen_name`/`status`/`terms_version`/`age_attested_at` are
  definer-only via `tombstone_self()`, step (f), which also scrubs the
  kept `user` row — no `user(email, name)` grant exists),
  `notifications(actor_pen_name, read_at)`, `reports(reporter_id)`;
  export's `email` field reads only through definer `my_email()` (#12,
  recent-auth — no `SELECT(email)` grant exists); spool reads only
  through definer `my_spool()`
  (returns the caller's own rows — Me projects today-units + kept dates,
  export reads full history; no general `daily_spool` SELECT, and
  `timezone` never appears in general profile SELECTs).

## Test plan

- Unit: `errors-map` (each trigger/constraint failure → expected code incl.
  spool upsert no-row → `no-words`, author-link unique → replay
  re-select);
  forbidden-character corpus (Cc control in text/title, bidi-override title →
  `not-allowed`; `\n`/`\t` allowed); `countBucket` delegation (13's edges
  1/2/10/11/25/26/50 pass through unchanged for word and char units — mapper
  itself is 13's unit test); title validator
  delegation (word 7 words → `too-long`; char over 04's cap → `too-long`).
  Spool tz-boundary derivation is step 5's in-tx `my_timezone()` + upsert
  (02b's suite covers `my_timezone()`; here covered: no-row → `no-words`
  mapping and the boundary race below); claim-tz monthly rule lives in 03.
- Integration (local Postgres, parallel clients): two writers stitch one
  thread concurrently → seqs unique, loser gets `twice-in-row`/`max-per-hand`;
  spool race at boundary (100th word) → exactly one succeeds; `addStitch`
  retry with same `clientMutationId` after lost response → same stitch id,
  spool debited once, no `twice-in-row` (replay precedes hand checks);
  `openThread` retry with same `clientMutationId` → same `threadId`, exactly
  one thread row; concurrent duplicate `openThread` (both miss lookup) →
  one thread survives, loser returns winner's ids; knot vs stitch race;
  auto-knot notifies; publish to hidden thread → `not-allowed`; signature
  lock (named after anonymous in same hand → `not-allowed`); char stitch
  stores `word_count=0, grapheme_count=units` and debits char spool 120-max,
  rejects 121; `bucket` values at stitch counts 2/3/5 =
  just-opened/moving/nearly-knotted; `last_signature` updated on publish;
  `toggleKeep`: thread `keep_count` ±1 exactly (incl. untoggle after a new
  participant joined), writer `kept_count` unchanged, return carries no
  counter, inserted `keeps.created_at` minute-truncated; invite matrix — unknown name / ineligible / self / non-participant
  / already-invited / pending-cap-hit (5 in 7 days) / blocked inviter all →
  identical `void` success with zero new rows, eligible invite → one row +
  notification, anon-in-thread inviter → `actor_pen_name` null, named →
  pen name; `toggleFollow` of hidden-only writer → generic `not-allowed`
  identical to nonexistent; `markThreadRead` second call never moves marker
  backwards; `setReadLanguages` signed-out → `signed-out`; `report` duplicate
  open → `not-allowed`, row shape exactly as specified, `mark_hides` absent
  (grep-clean is acceptance, row-count assert here); events captured from a
  fake `trackAggregate` (open/stitch/knot incl. auto) and
  `invalidateThreads` spy called post-commit on publish/knot.
- Deletion (per-table asserts, local Postgres): named stitches anonymised
  (`signature='anonymous'`, pen/mark null, text kept) and anon text preserved;
  `threads.keep_count` decremented per kept thread; notifications with
  deleted pen name as actor nulled; `reports.reporter_id` nulled;
  zero rows remain for caller in `daily_spool`, `follows` (both directions),
  `keeps`, `thread_blocks`, `read_markers`, recipient `notifications`,
  `invites` (both sides), `hand_marks` (all versions), passkey table,
  `verification`, `session`, `account`, and via `tombstone_self()` in
  `restricted.author_links`/`hand_links` + profile tombstone (counters
  zeroed); user row kept scrubbed by `tombstone_self()` step (f) with
  `@deleted.invalid` email; profile tombstone fully nulled except
  `pen_name_skeleton`/`status`; same email re-registers as new unclaimed
  user (plan 03 flow) while old skeleton still rejects at claim;
  `legal_hold_at` set → `not-allowed`, zero writes.
- Export: `GET /api/me/export` shape keys exactly as specified (anon stitch
  present via definer, email via `my_email()`, spool via `my_spool()`,
  marks JSON incl. strokes),
  `Cache-Control: private, no-store` present, stale-auth → 403.
- Playwright: none here (14a/14b own flows); provide integration fixtures
  14a/14b reuse.

## Acceptance criteria

- Integration suite green incl. concurrency, retry, deletion, export cases;
  `grep` proves no `author_links`/`hand_links` SELECT outside definer calls
  in `src/lib/writes`, no `thread_recipients`/`named_participants`
  references, no `mark_hides`, no `app.writer_id`/`app.recent_auth`, no
  `delete_my_restricted_rows`/`claim_writer_profile`/`debit_spool`/
  `public_stats_at` (superseded names — 02b's inventory is canonical:
  `create_writer_profile`, `tombstone_self`), no local
  truncation copy (minute truncation only via `src/lib/time`), no
  `kept_count` write outside deletion zeroing + `toggleKeep`'s
  `threads.keep_count ±1`;
  every action re-reads writer `status` in-tx (test: banned mid-session → next
  stitch rejects within the transaction, not just cookie cache).

## Out of scope

Reads/feeds + read Server Actions (06 owns `src/data/read-actions.ts`), poll
delivery (08 consumes your notification rows), job snapshots (09 computes
writer `kept_count` nightly and copies `threads_stitched`), moderation queue
actions (10), OG share route (deferred post-launch), `mark_hides` (dropped
in v1).
