# 02a — Schema tables: Drizzle tables, FK actions, CHECKs, baseline migration

Outcome: one generated baseline migration creates every public table with
structural anonymity, explicit FK actions, minute-truncation CHECKs, and
per-unit bound CHECKs mirroring plan 04's LIMITS config. The restricted
schema, definer functions, triggers, and grants are plan 02b; plans 03+
depend on 02b, not on this plan alone.

Decisions: D-02–D-08 (columns), D-15 (config values mirrored), D-26–D-30,
D-33/D-36 (indexes), D-39. Rulings R3 (no `mark_hides`), R5 (split),
R6 (age 16+, no region), R7 (deletion FK design), R8 (minute truncation),
R9 (`keep_count` internal only).

## Depends on

01 (harness, driver, migration scripts). Runs parallel with 04 (LIMITS
values copied from 04 §Contract; see regeneration-sync note in Steps).

## Owns (exact paths)

- `src/db/schema/index.ts`, `auth.ts`, `writers.ts`, `threads.ts`,
  `stitches.ts`, `social.ts`, `notifications.ts`, `reads.ts`, `invites.ts`,
  `reports.ts`, `moderation.ts`, `spool.ts`, `seeds.ts`, `tags.ts`,
  `stats.ts`, `jobs.ts`, `audit-log.ts`, `rate-limit.ts`, `email.ts`
- `src/lib/time.ts` — shared time helpers (R8, S23): `truncateToMinute(input: Date): Date`,
  `isMinuteTruncated(input: Date): boolean`, and
  `hourBucket(input: Date): Date` (truncates to the hour; plan 13's PostHog
  timestamp override lives in this same file — one file, one owner, per
  pf-dec handoff). Plans 05/06/08/09/10/11/12/13 import this; no plan keeps
  its own copy, and plan 06 does not re-own it.
- `drizzle/` (generated baseline `0000_*.sql` only — D-27)

No other plan creates tables. Plan 02b owns `drizzle-custom/`; plans 03+
never edit either directory.

## Schema (implement exactly; `timestamptz` everywhere, uuid PKs via
`defaultRandom()` unless noted; ids are random opaque values, never
sequential counters — r3-privacy P5)

Minute truncation (R8, S7): every `timestamptz` column below carries
`CHECK (<col> = date_trunc('minute', <col>))`. App code truncates with
`truncateToMinute` before insert; spool local-date is computed from the
pre-truncation instant inside the publish transaction (plan 05). Columns:
`writer_profiles.{age_attested_at,legal_hold_at,tz_changed_at,created_at,updated_at}`,
`threads.{last_stitch_at,knotted_at,hidden_at,created_at}`,
`stitches.{created_at,hidden_at}`, `hand_marks.{deleted_at,created_at,updated_at}`,
`keeps.created_at`, `invites.{created_at,accepted_at}`,
`notifications.{created_at,read_at}`, `reports.{created_at,decided_at}`,
`moderation_actions.created_at`, `email_log.{sent_at,created_at}`,
`email_suppressions.created_at`,
`passkey.{created_at,last_used_at}`, and
`user`/`session`/`account`/`verification.{created_at,updated_at}`.
Auth `expires_at` deadlines are excluded (computed by better-auth, not
event times); plan 03's adapter truncates the listed auth timestamps on
write so the CHECKs hold. `keeps.created_at` exists for the event-time
snapshot boundary (D-30/P3: plan 09 counts only rows before 00:00 UTC).

FK actions (R7, S6 — stated once here, enforced by the baseline):
`RESTRICT` = delete of the parent row is rejected;
`SET NULL` = child column nulls;
`CASCADE` = child rows delete with the parent (reachable only if a
`user` row is hard-deleted outside the v1 flow, since v1 deletion keeps
the user row scrubbed — see `writer_profiles`).

Auth (copy studio `auth.ts` minus `org_id`/`principal_kind`; **omit**
`session.ip_address`/`user_agent` per D-21; text PKs; `user.name` is
NULL-able — 02b `tombstone_self()` sets it NULL when it scrubs the
kept `user` row (`app_runtime` holds no UPDATE grant on `user.email`
— 02b §Grants; pf-write handoff, pass-3 ruling); `session.token`
stores the sha256 hex of the presented bearer token — plan 03 hashes,
plan 02b definers join on it): `user`, `session`, `account`,
`verification`, plus `passkey` (better-auth passkey plugin table, E10):
`id` text PK, `user_id` text FK→`user.id` ON DELETE CASCADE,
`credential_id` text UNIQUE NOT NULL, `public_key` text NOT NULL,
`counter` bigint NOT NULL default 0, `transports` text NULL,
`created_at`, `last_used_at` NULL. Copy the plugin's exact column names
from the better-auth version pinned in plan 01; the column list above is
the minimum the invariants suite asserts.

Public tables:

- `writer_profiles` — `user_id` text PK FK→`user.id` ON DELETE RESTRICT
  (no cascade from the kept user row — pf-write handoff; the user row is
  never hard-deleted in v1: 02b `tombstone_self()` scrubs `user.email`
  to `'deleted-' || sanitisedUserId || '@deleted.invalid'` and
  `user.name = NULL` and tombstones this row in one call (pass-3
  ruling — `app_runtime` holds no UPDATE grant on `user.email`/`name`
  for deletion, 02b §Grants); plan 05 deletion deletes `account` /
  `verification` / `passkey` / `session` rows in its own public-table
  steps),
  `pen_name` (NULL only when `status='deleted'`),
  `pen_name_skeleton` text NOT NULL UNIQUE (retained on the tombstone
  forever — a deleted pen name is never reusable, R7),
  `read_languages text[] '{}'`, `last_signature`,
  `current_hand_mark_id` FK→`hand_marks.id` ON DELETE SET NULL (the FK
  action past this forward reference; plan 11 clear also nulls it
  explicitly),
  `timezone` text NULL (set at claim by the claim definer; no general
  SELECT grant — 02b grant matrix, S24; tombstone nulls it),
  `status active|banned|deleted`, `role writer|steward|owner` default
  `writer`, `terms_version` text NULL (tombstone nulls it),
  `age_attested_at` timestamptz NULL (set by the claim definer; writers
  are 16+, no region column — R6; NULL only on the tombstone, see CHECK),
  `legal_hold_at` timestamptz NULL (founder-SQL-set only; plan 05
  deletion and 02b `tombstone_self()` abort while set — pf-write
  handoff, D-48 runbook in plan 16),
  `threads_stitched int 0`, `kept_count int 0` (**internal only**:
  written by plan 09's nightly snapshot job, never serialised live —
  R9), `tz_changed_at` timestamptz NULL (claim leaves it NULL so the
  first `setTimezone` always passes the 30-day guard — plan 03),
  timestamps.
  CHECK `(pen_name IS NOT NULL OR status = 'deleted')`;
  CHECK `(age_attested_at IS NOT NULL OR status = 'deleted')` (every
  live writer carries the 16+ attestation; only the tombstone nulls it).
- `threads` — `form` CHECK IN (`story`,`poem`,`lyric`,`fragment`),
  `title` (CHECK `length(title) <= 120` codepoints — a backstop only; the
  exact per-unit caps are plan 04's `LIMITS.title {word: 6, char: 30}`
  enforced by plan 05's unit-aware validator, since a title's unit is
  derived from its text and no DB column carries it — S34/E45; and no Cc
  controls except tab/newline and no bidi controls
  `U+200E/U+200F/U+061C/U+202A–202E/U+2066–2069` — S34),
  `lang` CHECK `^[a-z]{2,3}(-[A-Za-z0-9]+)*$|^und$`, `seed_word`,
  `opener_hand_id uuid` NOT NULL (public, safe; set by plan 05
  `openThread` — E17), `stitch_count` CHECK 0..8, `word_count`
  CHECK 0..500, `char_count` CHECK 0..1500 (thread caps mirror LIMITS;
  `word_count` sums word-unit stitches, `char_count` sums char-unit
  graphemes — E18/E45), `keep_count` (**internal only**: rank input and
  nightly snapshot source, never in any payload — R9),
  `bucket just-opened|moving|nearly-knotted` CHECK (stitch-count bucket
  only, maintained at write; ageing promotion is computed at read in
  plan 06 — E36), `rank_score`, `rank_band` (quantised, internal-only
  like `keep_count`), `rank_dirty bool`, `last_stitch_at`, `knotted_at`,
  `hidden_at`, `created_at`. Indexes: partial
  `(lang,last_stitch_at desc,id) WHERE knotted_at IS NULL AND hidden_at IS NULL`
  with `INCLUDE(title,form,stitch_count,word_count,char_count,keep_count,bucket)`;
  mirror partial for knotted; `(opener_hand_id)`; GIN trgm(title). (D-33)
- `stitches` — `thread_id` FK→`threads.id` ON DELETE RESTRICT,
  `hand_id uuid` (no FK: hands live in `restricted.hand_links`, 02b),
  `seq` CHECK 1..8 UNIQUE(thread,seq), `signature` CHECK IN
  (`named`,`anonymous`), `display_pen_name`, `hand_mark_id` FK→
  `hand_marks.id` ON DELETE SET NULL, `text` (same Cc/bidi CHECK as
  `threads.title`, newline/tab allowed — S34), `word_count`,
  `grapheme_count`, `count_unit word|char` CHECK IN (`word`,`char`),
  `created_at`, `hidden_at`.
  Per-unit CHECK (mirrors LIMITS — E18/S34):
  `(count_unit='word' AND word_count BETWEEN 1 AND 50 AND grapheme_count BETWEEN 1 AND 400)
  OR (count_unit='char' AND word_count = 0 AND grapheme_count BETWEEN 1 AND 120)`.
  Anonymity CHECK (D-05 extended per S6/R7 — covers tombstoned writers):
  `(signature='named' AND display_pen_name IS NOT NULL)
  OR (signature='anonymous' AND display_pen_name IS NULL AND hand_mark_id IS NULL)`.
  GIN trgm(text); `(display_pen_name, created_at desc, thread_id)` for
  profiles (D-34). Idempotency uniqueness needs the writer, which public
  rows must not carry — enforced via `restricted.author_links`
  UNIQUE(writer_id, client_mutation_id) partial, checked inside the
  definer insert (02b, plan 05).
- `hand_marks` — `user_id` FK→`user.id` ON DELETE CASCADE (row-per-version;
  plan 05 hard-deletes a deleted writer's mark rows explicitly — the
  cascade is belt-and-braces only), `version` CHECK >=1, `width`/`height`
  CHECK >0, `strokes jsonb` NULL (nulled on clear — S16; non-null must
  satisfy `jsonb_typeof(strokes)='array'` and
  `pg_column_size(strokes) <= 12288`), UNIQUE(user,version),
  `deleted_at`. **No `mark_hides` table in v1 (R3/E15b)** — steward
  hide of a mark calls plan 11's `clearMarkPins(markId)`; loaders exclude
  `deleted_at` marks (plan 06).
- `daily_spool` PK(user_id FK→`user.id` ON DELETE CASCADE, local_date,
  unit CHECK IN (`word`,`char`)), `units_used` (limit applied in app per
  D-15 config; CHECK `>=0` — per-unit caps live in domain config).
- `seeds` PK(date, lang), `word`, `gloss`. `tags` PK(name) GIN trgm;
  `thread_tags` PK(thread FK→`threads.id` ON DELETE RESTRICT,
  tag FK→`tags.name` ON DELETE RESTRICT), `position` CHECK 0..2, reverse
  index (tag,thread).
- `keeps` PK(user FK→`user.id` CASCADE, thread FK→`threads.id`
  RESTRICT), `created_at` timestamptz NOT NULL (minute-truncated at
  insert by plan 05 `toggleKeep`; the event-time snapshot cutoff reads
  it — D-30/P3) + index `(thread_id)` (nightly kept-count `GROUP BY` —
  E16/R9); `follows` PK(follower FK→`user.id` CASCADE, following
  FK→`user.id` CASCADE) CHECK follower ≠ following;
  `thread_blocks` PK(blocker FK→`user.id` CASCADE, thread FK→`threads.id`
  RESTRICT, hand_id).
- `invites` — `thread_id` FK→`threads.id` RESTRICT, `inviter_id`
  FK→`user.id` CASCADE, `invitee_id` FK→`user.id` CASCADE,
  UNIQUE(thread,inviter,invitee), `created_at`,
  `accepted_at` NULL (pending = `accepted_at IS NULL` AND row younger
  than 7 days — plan 05 cap definition, E39). No free-text message
  column in v1 (S27).
- `read_markers` PK(user FK→`user.id` CASCADE, thread FK→`threads.id`
  RESTRICT) `(last_stitch_id, seq)` advance-only enforced in plan 05.
- `notifications` — `recipient_id` FK→`user.id` CASCADE, `kind`
  CHECK IN (`stitched`,`knotted`,`invited`,`moderation`),
  `actor_pen_name` nullable, `stitch_id` FK→`stitches.id` RESTRICT
  nullable, `thread_id` FK→`threads.id` RESTRICT, `stitch_lead`
  nullable, `thread_label`, `color_seq` nullable, `read_at` timestamptz
  NULL (minute-truncated; plan 05 `markNotificationsRead` sets it, plan
  08's `BellRow.read` and plan 05's export `readAt` derive from it —
  pf-write handoff); partial UNIQUE(recipient,kind,thread_id)
  for `knotted`, partial UNIQUE(recipient,thread_id,invitee) for
  `invited`, UNIQUE(recipient,kind,stitch_id) for `stitched` (perf #13b;
  `moderation` rows are exempt from the dedupe uniques — one row per
  hide action, written by 02b `notify_writer_of_hide` with
  `actor_pen_name = stitch_lead = color_seq = NULL`);
  index `(recipient, created_at desc, id)`, partial unread index
  (`WHERE read_at IS NULL`).
  D-06 columns (no actor writer id, ever). Invited rows: `stitch_id`,
  `stitch_lead`, `color_seq` all NULL (plan 05 invite insert).
- `reports` (E19/S28) — `id` uuid PK, `reporter_id` text FK→`user.id`
  ON DELETE SET NULL (nulled by plan 05 deletion and by the 90-day
  dismissed-report purge in plan 09), `stitch_id` FK→`stitches.id`
  ON DELETE RESTRICT NULL, `hand_mark_id` FK→`hand_marks.id`
  ON DELETE SET NULL NULL, CHECK exactly one of `stitch_id` /
  `hand_mark_id` is non-null, `reason_code` text NOT NULL
  CHECK `length(reason_code) <= 32` (server-set constant, never
  client-supplied in v1: plan 05 inserts `'unspecified'` — code list
  owned by plan 10, whose v1 list is `unspecified` only; pf-write
  handoff ratified in pass 3 — pass 2's NULL form violated plan 05's
  landed insert and plan 10's owned list),
  `note` text NULL CHECK `length(note) <= 280`,
  `status` CHECK IN (`open`,`dismissed`,`actioned`),
  `created_at`, `decided_at` NULL. Partial UNIQUE(reporter_id, stitch_id)
  WHERE `status='open' AND stitch_id IS NOT NULL`; mirror partial for
  marks. Index `(status, created_at)`.
- `moderation_actions` (E19/S28) — `id` uuid PK, `actor_id` text
  FK→`user.id` ON DELETE SET NULL, `action` CHECK IN (`hide_stitch`,
  `hide_thread`, `hide_mark`, `dismiss`, `ban`, `unban`,
  `unhide_stitch`, `unhide_thread`) (plan 10's exact action names;
  the pass-1 bare `unhide` is deleted), `stitch_id` / `thread_id` /
  `hand_mark_id` FKs ON DELETE SET NULL
  (nullable; CHECK: `hide_stitch`/`unhide_stitch`→only `stitch_id`,
  `hide_thread`/`unhide_thread`→only `thread_id`,
  `hide_mark`→only `hand_mark_id`, `ban`/`unban`/`dismiss`→all three
  NULL with ban/unban target writer in `reason_internal` prefix
  `writer:<id>:` — no writer-target column in the public schema),
  `reason_internal` text NOT NULL CHECK `length(reason_internal) <= 500`
  (plan 10's cap), `created_at`.
- `public_stats_snapshots` PK(user_id FK→`user.id` ON DELETE RESTRICT,
  as_of date), `threads_stitched int`, `kept_count int` — nightly,
  event-time-frozen rows (plan 09); immutable after insert (02b trigger).
- `tags_daily_counts` PK(tag, as_of), `thread_count int NOT NULL
  CHECK thread_count >= 0` (nightly count of threads carrying the tag with
  `created_at < boundary`, written by plan 09; no v1 reader orders by it —
  plan 07 explicitly never reads counts, D-37/D-36 — the column exists so
  the nightly write is specified, not invented downstream);
  `job_runs` (run id PK, job, status, stats jsonb **counts only, never a
  user_id cursor** — S29, `started_at`, `finished_at`).
- `email_log` (`email.ts`; E4/S25) — `id` uuid PK, `template_key` text
  NOT NULL, `dedupe_key` text NOT NULL UNIQUE, `email_hmac` text NOT
  NULL (hex HMAC-SHA256 of the canonical email under env
  `EMAIL_HMAC_KEY`, declared in plan 01 — the one HMAC key that *is* an
  env var; the reveal-audit key in 02b is a DB row, not an env var),
  `status` CHECK IN (`queued`,`sent`,`failed`,
  `suppressed`), `provider_id` NULL, `attempts int` CHECK >=0 default 0,
  `sent_at` NULL, `created_at`. **No `user_id` column** (S25: the table
  is not an email-to-account link). Index `(email_hmac, created_at desc)`.
  30-day purge by plan 09.
- `email_suppressions` (`email.ts`; plan 12 storage, pf-edit) —
  `email_hmac` text PK (same hex HMAC-SHA256 of the canonical email under
  `EMAIL_HMAC_KEY` as `email_log.email_hmac`), `reason` CHECK IN
  (`bounce`,`complaint`), `created_at` minute-truncated. **No email,
  `user_id`, or provider columns.** Written only by plan 12's Resend
  webhook (bounce/complaint); read by plan 12's `isSuppressed(emailHmac)`
  before every send and by plan 03's `core.ts` suppression check through
  it. Disposable-domain sends insert no rows (list check per send).
  **Never purged in v1** — plan 09's cleanup deletes `email_log` rows at
  30 days but suppression entries persist (a purged suppression would
  re-admit a bounced address); founder reviews retention post-launch.
- `audit_log` studio shape minus `org_id`/`ip`/`user_agent`, no FKs
  (survives account deletion; append-only per 02b `0005`);
  `rate_limit_windows` studio verbatim.

Regeneration-sync note (E18): the bound CHECKs above duplicate LIMITS
values from plan 04 §Contract (word stitch 50, graphemes 400, char
stitch/thread-char 120/1500, thread words 500). Changing a LIMITS value
requires updating these CHECKs and regenerating the baseline in the same
change — baseline regeneration is the only permitted schema evolution
(D-27); there are no incremental migrations.

## Exposes

Table names and column names above (consumed verbatim by 02b, 03/05/06/
07/08/09/10/11/12); `src/lib/time.ts` helper. Until 02b lands,
`npm run db:migrate` applies the generated baseline only.

## Steps

1. Write Drizzle schema files (19 files in §Owns); `db:generate`;
   eyeball the generated SQL for every CHECK, FK action, and index above.
2. Confirm `passkey` columns against the pinned better-auth passkey
   plugin schema (plan 01 pin); adjust Drizzle field mapping only —
   the baseline is generated after this check, never patched by hand.
3. Wipe-and-regenerate drill: drop DB, re-migrate, re-run `db:generate`
   and confirm no diff (D-27).

## Test plan

Covered by the invariants suite in plan 02b (02a acceptance is the
generated SQL only). 02a adds two generation checks:

- Generated SQL contains every CHECK named above (anon CHECK extended,
  attestation CHECK `(age_attested_at IS NOT NULL OR status='deleted')`,
  per-unit stitch CHECK, minute-truncation CHECKs incl. `keeps.created_at`
  and `notifications.read_at`, notifications kind CHECK, exactly-one report
  target CHECK, `reports.reason_code` NOT NULL) — assert by test over
  `pg_get_constraintdef`, not by eyeballing. `\d notifications` shows
  `read_at`; `\d writer_profiles` shows `legal_hold_at` and NULL-able
  `timezone`/`terms_version`; `\d reports` shows `reason_code` NOT NULL.
- `grep -R "author_user_id\|actor_user_id" src/db/schema` returns
  nothing (D-02/D-06 guard); `\d email_log` shows no `user_id` (S25);
  `\d email_suppressions` shows `email_hmac` PK + `reason`/`created_at`
  only (no email/`user_id`); `\d tags_daily_counts` shows `thread_count`;
  `\d writer_profiles` shows no region column (R6).

## Acceptance criteria

- Empty DB → `db:migrate` → all tables above exist with the stated FK
  actions; re-running `db:generate` produces no diff.
- `npm run check` green.

## Out of scope

Restricted schema, definer functions, triggers, grants, audit triggers
(plan 02b); any application query logic (05–12); auth code (03); seed
data beyond an empty `seeds` table (09 inserts rows).



