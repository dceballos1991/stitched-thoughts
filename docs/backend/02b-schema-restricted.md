# 02b — Schema restricted: restricted schema, definer functions, triggers, grants

Outcome: idempotent custom SQL adds the restricted link schema the app
cannot read, session-bound definer functions, invariant triggers, and a
least-privilege column-grant matrix. After this plan the baseline is
frozen: plans 03+ consume these names verbatim and create no tables.

Decisions: D-02–D-08, D-15 (spool limits in plan 04 config; debit is
plan 05's D-39 conditional upsert, no spool definer), D-26–D-31,
D-33/D-36 (indexes), D-39.
Rulings R3 (`mark_hides` dropped), R5 (split), R7 (deletion FK design),
R8 (minute truncation), R9 (`keep_count` internal), R11 (owner reveal).

## Depends on

02a (tables, FK actions, CHECKs, generated baseline). Sequential after
02a — no other plan depends on 02a alone.

## Owns (exact paths)

- `drizzle-custom/0001_extensions_guards.sql`,
  `0002_restricted_schema.sql`, `0003_triggers_immutability.sql`,
  `0004_app_runtime_role.sql`, `0005_audit_append_only.sql`
- `src/db/schema-invariants.integration.test.ts`

No other plan creates tables, edits `drizzle-custom/`, or grants.

## Restricted schema and definer functions (implement exactly)

`0001`: extensions `pg_trgm` (also in baseline), `pgcrypto` (HMAC for
reveal audit — R11); helper `app.session_writer_id()` (see identity
convention below).

Identity convention (S1/E21 — replaces the old writer-id GUC): callers
set the transaction-local GUC `app.session_token_hash` via
`set_config('app.session_token_hash', $1, true)` inside `sql.begin`
(`SET LOCAL` semantics only — never session-level `SET`; signed-out
reads skip definer calls entirely). The value is the sha256 hex of the
presented bearer token; `session.token` stores that hash (02a). Every
writer-bound definer derives the writer in SQL:

```sql
SELECT s.user_id FROM session s
WHERE s.token = current_setting('app.session_token_hash', true)
  AND s.expires_at > now()
```

No definer takes a caller-identity writer-id argument (the moderator
definers below take a *target* writer id as their explicit subject —
that is the operation, not the caller's identity), and no definer
returns another writer's id to app memory except `moderator_reveal`
(owner-only, D-08) and `user_by_email` #11 (pre-auth adapter lookup:
returns at most the one row matching the caller-supplied email, so
bulk email reads stay impossible) (S1). Recent-auth in SQL:
`my_anonymous_stitches()`, `moderator_reveal()` and `tombstone_self()`
additionally require the joined session row's
`created_at > now() - interval '10 minutes'` — derived from the session
row, never from a second app-set GUC.

Restricted tables (`0002`; no FKs — integrity via definers + invariants
suite; only the migration owner can read these):
`restricted.author_links` (stitch_id uuid PK, writer_id text,
client_mutation_id text NULL + partial UNIQUE(writer_id,
client_mutation_id) WHERE client_mutation_id IS NOT NULL);
`restricted.hand_links` PK(thread_id, hand_id), UNIQUE(thread_id,
writer_id), `first_seq int`, `color_idx int`;
`restricted.reveal_audit` (id uuid PK, stitch_id uuid, moderator_id
text, hmac_pair text, reason text, created_at) — append-only, no
writer reference in plain form (S12/R11);
`restricted.reveal_limits` (id int PK CHECK id=1, daily_cap int NOT
NULL default 5) — single row seeded by `0002`, owner-updatable only;
`restricted.reveal_hmac_key` (id int PK CHECK id=1, key bytea NOT NULL)
— inserted by a founder manual step (`INSERT … decode('<hex>','hex')`
from `openssl rand -hex 32`; the value never enters the repo, R11/S12).

Definer functions (`0002`; all SECURITY DEFINER, owner-run,
`SET search_path = restricted, public, pg_temp` pinned; each raises
`42501` when the GUC is unset or matches no live session — except
`user_by_email` #11, which is pre-auth and takes no GUC). Complete
inventory — 17 functions (E35; D-04's 14 as amended in pass 3: minus
nothing, plus `notify_writer_of_hide` #16 (D-31 requires a
definer-written hide notification), `user_by_email` #11 and
`my_email` #12 (the `user.email` column carries no `app_runtime`
SELECT/UPDATE grant — see §Grants), and minus pass 2's `debit_spool`
and `public_stats_at`, both removed in pass 3 (see Removed below);
the D-04 amendment to this exact list is filed in
handoff2-pf-schema.md); grants in §Grants below:

1. `restricted.get_or_create_hand(thread_id uuid) RETURNS uuid` —
   GUC-derived writer; returns the existing `hand_id` from
   `hand_links`, else inserts a new hand (`first_seq` = current
   `threads.stitch_count` + 1 read inside the caller's publish
   transaction — plan 05 calls this only under the thread lock, S32;
   `color_idx` = (count of existing hands in the thread) mod 6, the
   first-appearance rank the S32 parity test checks).
2. `restricted.insert_author_link(stitch_id uuid, mutation_id text)
   RETURNS boolean` — GUC-derived writer; `INSERT … ON CONFLICT DO
   NOTHING` on the partial unique; `false` on idempotent replay.
3. `restricted.find_stitch_by_mutation(mutation_id text)
   RETURNS TABLE(stitch_id uuid, thread_id uuid)` — GUC writer's own
   stitch only (E6; plan 05 replay lookup runs before hand/spool checks).
4. `restricted.fanout_stitch_notifications(thread_id uuid, kind text,
   stitch_id uuid, actor_hand_id uuid, color_seq int) RETURNS int` —
   write-inside-SQL fan-out (S1 replaces `thread_recipients`). Unified
   stitched + knotted modes (pass-3 ruling: pass 2's 7-argument
   app-supplied `actor_pen_name`/`stitch_lead`/`thread_label` form is
   rejected — `actor_pen_name` is derived in SQL from the stitch row
   (`stitched` + `signature='named'` → that row's `display_pen_name`,
   else NULL), so app code can never stamp another writer's pen name;
   `stitch_lead`/`thread_label` are stamped by the app in the same
   transaction after this call, keyed by `stitch_id` (`stitched`) or
   `thread_id`+kind (`knotted`) — plan 05 publish step 10 / knot,
   confirmed acceptable: same-tx stamping keeps `quoteLead`/
   `threadLabel` logic in TypeScript (single source with plan 08's
   `bell-payload.ts` ports) instead of a divergent SQL copy, and
   touches no writer ids). Rules: `kind` must be
   `stitched`|`knotted` (raised otherwise); `stitched` requires a
   non-null `stitch_id` belonging to `thread_id` and a non-null
   `actor_hand_id`; `knotted` requires `stitch_id`/`actor_hand_id`/
   `color_seq` all NULL (raised otherwise) — recipients for both
   kinds are the thread's distinct `hand_links` writers except the
   GUC writer; inserts `notifications` rows (`recipient_id` from
   `hand_links`, `actor_pen_name` as derived, `stitch_lead`/
   `thread_label` NULL pending the app stamp, `color_seq` as passed
   or NULL for `knotted`, `created_at` =
   `date_trunc('minute', now())`, `read_at` NULL, `ON CONFLICT DO
   NOTHING` against the 02a partial uniques); returns the inserted
   count only. No writer id leaves SQL. Plan 05 publish step 10 and knot
   call this exact 5-argument signature and stamp lead/label same-tx.
5. `restricted.my_anonymous_stitches() RETURNS SETOF uuid` — stitch ids
   of the GUC writer's anonymous stitches; empty without recent-auth.
6. `restricted.my_active_threads() RETURNS SETOF uuid` — distinct open
   thread ids (`knotted_at IS NULL AND hidden_at IS NULL`) where the
   GUC writer has a `hand_links` row (plan 08 your-move).
7. `restricted.my_hand(thread_id uuid) RETURNS uuid` — lookup only,
   never creates (S32; plan 06 overlay `isMine`).
8. `restricted.my_spool() RETURNS TABLE(local_date date, unit text,
   units_used int)` — GUC writer's own `daily_spool` rows only, all
   dates `ORDER BY local_date DESC, unit` (plan 06 filters to
   writer-local today for `spoolByUnit` + `keptDates`; plan 05 export
   reads full history) (S2/S24; aggregate spool reads are forbidden
   by grants).
9. `restricted.my_timezone() RETURNS text` — GUC writer's own
   `writer_profiles.timezone` (S24: the column carries no general
   SELECT grant, so in-transaction tz reads go through here — plan
   06's writer-local-today computation and plan 05 publish step 5's
   spool local-date derivation both call it in-tx; the tz value
   itself never reaches a payload, log, or analytics event).
10. `restricted.create_writer_profile(pen_name text, skeleton text,
    timezone text, read_languages text[], terms_version text)
    RETURNS void` — GUC-derived writer inserts only its own profile
    row (`status='active'`, `role='writer'`, `tz_changed_at = NULL`,
    `age_attested_at = date_trunc('minute', now())` stamped by the
    definer itself). This is D-04's enumerated name and plan 03's
    landed claim-transaction call (plan 03's `claimPenName` gates on
    the literal-`true` `ageAttestation` input, then calls exactly
    these five arguments; no attestation timestamp is caller-supplied
    — pass 2's six-argument `claim_writer_profile` form is rejected:
    a caller-passed timestamp could be backdated, and D-04 binds the
    `create_writer_profile` name). Plans 03/04 call exactly these five
    arguments (pf-edit finalization).
    UNIQUE(skeleton) violation propagates to plan 03 claim handling.
11. `restricted.user_by_email(email text) RETURNS SETOF "user"` —
    pre-auth adapter lookup (no GUC; the one definer exempt from the
    unset-GUC `42501` rule): returns the single `user` row whose
    stored `email` exactly equals the parameter, or no rows. Plan
    03's custom better-auth adapter implements `findUserByEmail`
    through this function (handoff2-pf-schema: canonicalisation must
    match between sign-up storage and lookup — plan 03 owns both).
    Exists because `app_runtime` holds no SELECT grant on
    `user.email` (§Grants): bulk email reads are impossible, while
    the magic-link flow still finds its one account. EXECUTE
    `app_runtime` only.
12. `restricted.my_email() RETURNS text` — GUC-derived writer's own
    `user.email`; requires a recent-auth session (same 10-minute SQL
    check as #5 — plan 05's export is its only caller). Exists for
    the same reason as #11: export reads the caller's own email
    through SQL identity derivation, never a general email SELECT
    grant (§Grants) (pf-write handoff option B; the own-row SELECT
    grant option is rejected — a column grant can read every row).
13. `restricted.set_writer_status(target_user_id text, new_status text)
    RETURNS void` — EXECUTE `app_moderator` only; GUC session's writer
    must have `role IN ('steward','owner')` in SQL; updates
    `writer_profiles.status` (plan 10's `banWriter`/`unbanWriter`).
14. `restricted.set_writer_role(target_user_id text, new_role text)
    RETURNS void` — EXECUTE `app_moderator` only; GUC writer must have
    `role='owner'` in SQL (S2/S13; plan 10's role-change action writes
    `audit_log` in the same transaction).
15. `restricted.moderator_reveal(stitch_id uuid, reason text)
    RETURNS uuid` — EXECUTE `app_moderator` only (owner-only per D-08,
    S11). Requires: GUC session resolves to a writer with
    `role='owner'` AND session `created_at` within 10 minutes (R11);
    today's `reveal_audit` count < `reveal_limits.daily_cap` (the SQL
    row seeded default 5 — there is **no** env var for this; pf-svc's
    `REVEAL_DAILY_CAP` env design is rejected per D-08/pf-dec);
    `length(reason) <= 500` (plan 10 additionally caps at 280/scrubs
    free text). Inserts `reveal_audit` with
    `hmac_pair = encode(hmac(writer_id || ':' || stitch_id::text,
    (SELECT key FROM restricted.reveal_hmac_key WHERE id=1),
    'sha256'), 'hex')` and `created_at` minute-truncated; returns
    `writer_id` to the caller **server-side only** (plan 10 mails the
    founder alert on every successful reveal — R11). The HMAC key is
    the founder-inserted `restricted.reveal_hmac_key` row, **never an
    env var** (pf-svc's `REVEAL_AUDIT_HMAC_KEY` rejected per D-08). A
    direct `app_moderator` connection with a forged GUC and no valid
    owner session is denied (S11 test below).
16. `restricted.notify_writer_of_hide(stitch_id uuid, thread_label
    text) RETURNS int` — EXECUTE `app_moderator` only (pf-svc handoff;
    plan 10 hide actions; D-31 requires a definer-written notification
    so the author id never reaches app code). GUC session's writer
    must have `role IN ('steward','owner')` in SQL. Resolves the
    recipient from `author_links` for `stitch_id` (no row → returns 0,
    no insert) and inserts one `notifications` row: `kind='moderation'`,
    `actor_pen_name = stitch_lead = color_seq = NULL`,
    `stitch_id`/`thread_id` from the stitch row, `thread_label` as
    passed (plan 10 computes it from the thread row it already
    selected under the moderator login), `read_at` NULL,
    `created_at` minute-truncated; returns the inserted count (1).
17. `restricted.tombstone_self() RETURNS void` — GUC-derived writer,
    recent-auth session required (same 10-minute SQL check as #5);
    refuses (raises) while the writer's `legal_hold_at` is set (D-48;
    plan 05 also pre-checks and aborts `not-allowed`). Deletes the
    writer's `author_links` and `hand_links` rows and tombstones the
    profile in one call — the full D-07 personal-column list:
    `status='deleted'`, `pen_name`/`timezone`/`terms_version`/
    `age_attested_at`/`tz_changed_at`/`last_signature`/
    `current_hand_mark_id` NULL, `read_languages='{}'`,
    `threads_stitched=0`, `kept_count=0`, `pen_name_skeleton`
    retained (R7) — and scrubs the kept `user` row in the same call:
    `email = 'deleted-' || sanitisedUserId || '@deleted.invalid'`
    (non-`[A-Za-z0-9_-]` → `-`; RFC 2606 `.invalid` never delivers),
    `name = NULL`, `updated_at` minute-truncated (pf-write handoff;
    `app_runtime` holds no UPDATE grant on `user.email`/`user.name`
    for deletion — §Grants — so the scrub can only happen here; plan 05
    performs no separate app-side scrub or counter step for these
    columns). This covers plan 05's requested
    `delete_my_restricted_rows()` semantics; that name is **not**
    provided (D-04 names `tombstone_self()` the deletion core — see
    fixlog pf-schema2) and plan 05's manual profile-tombstone step is
    replaced by this call (handoff2). Plan 05 `deleteAccount` calls
    this inside its transaction alongside the public-table steps in
    §Grants, before any `session` rows are deleted.

Removed functions (do not re-add): `thread_recipients` and
`named_participants` returned writer ids to app memory (S1) — fan-out
writes inside SQL (#4), and nightly kept-counts are computed by plan 09
from `keeps` with a direct keyset-paged query over public tables
(E16/R9), so no participant-listing definer exists.
`increment_kept_counters` is likewise not added (E16).
`delete_my_restricted_rows` (pf-write's name for the restricted-delete
half of deletion) is not added — #17 `tombstone_self()` covers it.
`claim_writer_profile` (pass 2's name) is superseded by #10
`create_writer_profile` (D-04's name; plan 03's landed call).
`debit_spool` (pass 2's #11) is removed in pass 3: D-39 binds the
app-side conditional upsert and plan 05's landed publish step 5
already codes it via `my_timezone()` #9 + granted `daily_spool`
INSERT/UPDATE (§Grants); a spool definer would contradict D-04's
enumeration for no anonymity gain (tz-via-`my_timezone()` in-tx is
already the sanctioned S24 path, used by plan 06).
`public_stats_at` (pass 2's #12) is removed in pass 3: it touched
public tables only (no restricted access, no caller identity), so
it bought no anonymity over plan 09's direct event-time-frozen
keyset query; plan 09 calls that query directly.

Colour note (S32): `hand_links.color_idx` is written at hand creation;
the public colour readers see is derived by plan 06 from public rows
(rank of each hand's minimum `seq` modulo 6). The parity test below
asserts the two never disagree for a seeded thread.

## Triggers (`0003`)

- Stitch insert guards (BEFORE INSERT on `stitches`, public rows only;
  thread-row locking and counter checks remain plan 05 transaction
  duties): reject when the thread is knotted/hidden or `stitch_count`
  is already 8 (read the locked `threads` row); reject twice-in-row
  (new `hand_id` equals the hand of `seq = stitch_count`);
  reject a third stitch by the same hand (`COUNT` for `hand_id` >= 2);
  **signature lock (E18)**: reject when the hand already has a stitch
  in this thread with a different `signature`.
- Stitch immutability (BEFORE UPDATE on `stitches`): reject any UPDATE
  that changes a column other than `hidden_at`, `hand_mark_id`,
  `display_pen_name`, `signature`; `signature` may only change
  `named`→`anonymous` in the same UPDATE that nulls
  `display_pen_name`/`hand_mark_id` (plan 05 deletion flip, S6/R7).
  Column grants (§Grants) enforce the same split per role. No DELETE
  grant on `stitches` for any app role.
- Thread immutability (BEFORE UPDATE on `threads`): once
  `stitch_count > 0`, reject changes to `form`, `title`, `lang`.
- `thread_tags` guard (BEFORE UPDATE/DELETE on `thread_tags`): reject
  when the parent thread has `stitch_count > 0` (E18).
- Timezone guard (BEFORE UPDATE OF `timezone` on `writer_profiles`):
  reject when `tz_changed_at` is within the last 30 days, unless
  `current_setting('app.session_token_hash', true)` resolves to an
  owner (founder override path is plan 03's audited action — S24/E26).
- Snapshot immutability (BEFORE UPDATE/DELETE on
  `public_stats_snapshots`, `restricted.reveal_audit`): reject always
  for app roles (no grants below make this reachable; trigger is
  belt-and-braces).

## Grants (`0004` — column-grant matrix, E20/S2)

Roles: `app_runtime` (web app login), `app_moderator` (NOLOGIN shell;
the moderator connection logs in as a dedicated login role member —
plan 10/16 own the credential), migration owner (everything).
`REVOKE ALL` on every table first, then grant per matrix. `restricted`
schema: no table grants to any app role; EXECUTE as listed.

| Table | `app_runtime` | `app_moderator` |
|---|---|---|
| `user` | SELECT (all cols **except `email`** — adapter lookup via `user_by_email` #11, own email via `my_email` #12); INSERT (better-auth adapter); UPDATE (`updated_at`, `email_verified`, `name`, `image`) — adapter bookkeeping only, **never `email`** (an `email` UPDATE grant is an account-takeover primitive: rewrite a victim's email, request a magic link to it; the deletion scrub is definer-only via #17) | SELECT (all cols incl. `email`) |
| `session` | SELECT, INSERT, UPDATE, DELETE | SELECT |
| `account`, `verification` | SELECT, INSERT, UPDATE, DELETE | SELECT |
| `passkey` | SELECT, INSERT, UPDATE, DELETE | none |
| `writer_profiles` | SELECT (all cols **except `timezone`** — incl. `legal_hold_at`, which plan 05's deletion pre-check reads); INSERT **none** (claim goes through `create_writer_profile` #10); UPDATE (`read_languages`, `last_signature`, `current_hand_mark_id`, `timezone`, `tz_changed_at`, `threads_stitched`, `kept_count`) — **never** `role`/`status`/`pen_name`/`pen_name_skeleton`/`legal_hold_at` (definers / founder SQL only; tombstone writes go through #17); DELETE none | SELECT (all cols); UPDATE (`status`) only via `set_writer_status` definer — no direct table UPDATE grant |
| `threads` | SELECT, INSERT; UPDATE (`stitch_count`, `word_count`, `char_count`, `keep_count`, `bucket`, `rank_score`, `rank_band`, `rank_dirty`, `last_stitch_at`, `knotted_at`, `opener_hand_id`); DELETE none | SELECT; UPDATE (`hidden_at`) |
| `stitches` | SELECT, INSERT; UPDATE (`signature`, `hand_mark_id`, `display_pen_name`); DELETE none | SELECT; UPDATE (`hidden_at`) |
| `hand_marks` | SELECT, INSERT, UPDATE, DELETE | SELECT; UPDATE (`deleted_at`) |
| `daily_spool` | INSERT, UPDATE (plan 05's D-39 conditional upsert keyed by the session writer inside the publish transaction — no spool definer, D-39; the upsert's `WHERE units + $n <= limit` is the enforcement, limits from plan 04 config); SELECT **none** (reads only via `my_spool()` #8, so no aggregate spool SELECT exists); DELETE (own rows, plan 05 deletion) | none |
| `seeds`, `tags`, `thread_tags` | SELECT; INSERT (thread_tags at open) | SELECT, INSERT |
| `keeps`, `follows`, `thread_blocks`, `read_markers` | SELECT, INSERT, DELETE | SELECT |
| `invites` | SELECT, INSERT, UPDATE (`accepted_at`), DELETE (both sides, plan 05 deletion) | SELECT |
| `notifications` | SELECT, INSERT, UPDATE, DELETE | SELECT |
| `reports` | SELECT, INSERT, UPDATE (`reporter_id`) only (plan 05 deletion null + plan 09 90-day purge); DELETE none | SELECT, UPDATE (`status`, `decided_at`) |
| `moderation_actions` | INSERT, SELECT | INSERT, SELECT |
| `public_stats_snapshots`, `tags_daily_counts` | SELECT; INSERT (plan 09 nightly, appended by cron runtime) | SELECT |
| `job_runs` | SELECT, INSERT, UPDATE | SELECT |
| `email_log` | SELECT, INSERT, UPDATE | none |
| `email_suppressions` | SELECT, INSERT (plan 12 `isSuppressed` reads + webhook inserts; no DELETE grant — never purged v1) | none |
| `audit_log` | INSERT only (**no SELECT** — S2); UPDATE/DELETE none | INSERT, SELECT |
| `rate_limit_windows` | SELECT, INSERT, UPDATE, DELETE | none |

EXECUTE grants (per function, named — `REVOKE ALL ON ALL FUNCTIONS`
first): `app_runtime` gets #1 `get_or_create_hand`, #2
`insert_author_link`, #3 `find_stitch_by_mutation`, #4
`fanout_stitch_notifications`, #5 `my_anonymous_stitches`, #6
`my_active_threads`, #7 `my_hand`, #8 `my_spool`, #9 `my_timezone`, #10
`create_writer_profile`, #11 `user_by_email`, #12 `my_email`, #17
`tombstone_self`; `app_moderator` gets #13 `set_writer_status`, #14
`set_writer_role`, #15 `moderator_reveal`, #16
`notify_writer_of_hide` only. `0005`: audit append-only triggers copied from studio
`0004` (reject UPDATE/DELETE on `audit_log`; owner purge path is a
documented manual step, not a grant).

Deletion support (R7/S6; plan 05's enumerated list, pf-write handoff):
the matrix above grants every DELETE plan 05's transaction needs as
`app_runtime` (`session`, `account`, `verification`, `passkey`,
`daily_spool`, `follows` both directions, `keeps`, `thread_blocks`,
`read_markers`, `invites` both sides, `notifications`, `hand_marks`
hard-delete incl. `strokes`), every column UPDATE it needs
(`stitches(signature, display_pen_name, hand_mark_id)`,
`threads(keep_count, counters, bucket, rank_dirty, knotted_at,
last_stitch_at, opener_hand_id)`, `writer_profiles` own-row columns,
`notifications(actor_pen_name, read_at)`, `reports(reporter_id)`),
the `user` email/name scrub (definer-only via #17 — no `user(email)`
grant exists), spool writes via the granted D-39 upsert, spool reads
only through `my_spool()` (#8), and export's own email only through
`my_email()` (#12).
`reports.reporter_id` nulls via UPDATE(`reporter_id`) (grant above;
the FK `SET NULL` is the belt-and-braces path). Counters
(`threads.keep_count` −1 per kept thread, signature flip to
`anonymous`) are ordinary UPDATEs under the grants above, plus
`restricted.tombstone_self()` (#17) for the restricted rows and the
profile tombstone itself (incl. the `legal_hold_at` abort) — no direct
`restricted` table access exists to fake it with, and no direct
`status`/`pen_name` UPDATE grant exists to tombstone around it.

## Exposes

Restricted schema, the 17 definer functions with the exact signatures
above, trigger behaviour, and the grant matrix (consumed by
03/05/06/08/09/10/11/12). `npm run db:migrate` = generated baseline (02a)
then custom SQL, idempotent on re-run. Founder manual step after first
migrate: insert `restricted.reveal_limits` cap review + the
`reveal_hmac_key` row (value generated by the founder, never committed).

## Steps

1. Write `0001` (extensions `pg_trgm`, `pgcrypto`; `app.session_writer_id()`
   helper implementing the identity convention above).
2. Write `0002` (restricted tables, `reveal_limits` seed row, all 17
   definer functions with GUC/session derivation and recent-auth checks).
3. Write `0003` (triggers), `0004` (roles + grant matrix + EXECUTE
   grants), `0005` (audit append-only). Every file idempotent
   (`CREATE OR REPLACE FUNCTION`, `DROP TRIGGER IF EXISTS`, grant
   re-runs safe).
4. Invariants suite (below); wipe-and-regenerate drill: drop DB,
   re-migrate (02a baseline then custom), suite green again.

## Test plan

Integration (local Postgres via 01 harness, as `app_runtime` unless
stated):

- Anon CHECK rejects named-with-null-pen / anon-with-mark (02a);
  extended CHECK rejects `signature='named'` with null pen name after
  the deletion flip shape (S6); skeleton UNIQUE rejects confusable pair
  (use `rules.penNameSkeleton` fixtures from 04 units).
- Minute CHECKs reject any sub-minute `created_at` insert (S7/R8).
- `app_runtime` SELECT on `restricted.*` → permission denied; every
  writer-bound definer with an unset GUC → `42501`; with writer B's
  token hash → sees only B's rows (`my_anonymous_stitches`,
  `my_active_threads`, `my_spool` empty for B) (S1). Pool-reuse case:
  writer A's transaction then writer B's on the same physical
  connection — B never sees A's GUC-derived rows (E21).
- Grant denials as `app_runtime` (S2/E20): `UPDATE writer_profiles SET
  role='owner'`, `SET status='banned'`, `SET legal_hold_at=…`,
  `UPDATE threads SET hidden_at=…`, `SELECT email FROM "user"`,
  `UPDATE "user" SET email=…` (deletion scrub is definer-only #17),
  `SELECT timezone FROM writer_profiles`, `SELECT FROM audit_log`,
  `SELECT FROM daily_spool` (aggregate; reads only via `my_spool()`),
  direct `INSERT INTO writer_profiles`,
  `UPDATE reports SET status=…` — all permission denied. `hidden_at`
  UPDATE succeeds only as `app_moderator`. The granted `daily_spool`
  INSERT/UPDATE shape (plan 05's D-39 conditional upsert) succeeds
  for the session writer's own `(user_id, local_date, unit)` row.
- `moderator_reveal` as `app_runtime` → denied; as `app_moderator`
  with steward session → denied; with owner session older than
  10 minutes → denied; with forged GUC (no session) → denied (S11);
  at daily cap → denied; happy path writes a `reveal_audit` row with
  `hmac_pair` set, no writer column, and returns the writer id (S12/R11).
- `create_writer_profile(pen_name, skeleton, timezone,
  read_languages, terms_version)` inserts only the GUC writer's row
  with `role='writer'`, `tz_changed_at` NULL and definer-stamped
  minute-truncated `age_attested_at` ≈ now (S2/R6); second call for
  same writer fails PK.
- `user_by_email` (#11) with no GUC set returns the one matching
  `user` row for a known email and zero rows for an unknown email;
  `my_email` (#12) returns only the GUC writer's email, `42501`
  without a live session and denied without recent auth (stale
  session → raises); neither is callable as `app_moderator`.
- Spool debit shape (D-39, plan 05's upsert under the §Grants
  INSERT/UPDATE grant): word and char pools debit independently;
  the local date follows the stored timezone across a UTC boundary
  (seed a writer in `Pacific/Kiritimati` vs `US/Hawaii`, local date
  computed in-tx from `my_timezone()`); an upsert past the per-unit
  limit returns no row and writes nothing (plan 05 maps it to
  `no-words`).
- `notify_writer_of_hide` as `app_moderator` with a steward GUC
  session inserts one `moderation` row addressed to the stitch's
  author with `actor_pen_name`/`stitch_lead`/`color_seq` NULL and
  returns 1; as `app_runtime` → EXECUTE denied; with a writer-role
  GUC session → denied; for a stitch with no `author_links` row →
  returns 0, no insert.
- `find_stitch_by_mutation` returns the caller's own stitch and nothing
  for another writer's mutation id (E6); `insert_author_link` replay
  returns `false`; `fanout_stitch_notifications(thread_id, kind,
  stitch_id, actor_hand_id, color_seq)` returns the inserted count:
  `stitched` inserts rows with `actor_pen_name` derived in SQL from
  the stitch row (named → pen name, anonymous → NULL) and lead/label
  NULL pending the same-tx app stamp; `knotted` (NULL stitch/hand/
  colour) inserts rows with NULL actor/colour/lead; wrong-kind or
  knotted-with-stitch calls raise; matches the partial-unique dedupe
  on replay; never returns a writer id (S1).
- Triggers reject: third stitch by one hand, twice-in-row, signature
  mixing within a hand (E18), stitch UPDATE of `text`, `thread_tags`
  DELETE after first stitch, thread `title` UPDATE after first stitch,
  `timezone` UPDATE inside 30 days, audit UPDATE/DELETE.
- Colour parity (S32): seeded 3-hand thread — `color_idx` per hand
  equals rank-of-min-`seq` mod 6 derived from public rows.
- Deletion FK shape (R7/S6): `DELETE FROM "user"` for a tombstoned
  writer → RESTRICT denied; `tombstone_self()` purges restricted links,
  nulls every personal column (`timezone`, `terms_version`,
  `age_attested_at`, `tz_changed_at`, counters zeroed) while skeleton
  survives, scrubs the kept `user` row (`email` =
  `deleted-<sanitised>@deleted.invalid`, `name` NULL), and refuses
  while `legal_hold_at` is set.
- Migration idempotency: run `db:migrate` twice; `check:migrations`
  green; partial uniques dedupe knotted/invited notifications.

## Acceptance criteria

- Empty DB → `db:migrate` (02a baseline + 0001–0005) → invariants suite
  green; re-run is a no-op.
- `grep -R "author_user_id\|actor_user_id" src/db/schema src/db/schema-invariants.integration.test.ts`
  returns nothing (D-02/D-06 guard). `npm run check` green.

## Out of scope

Any application query logic (05–12), auth code (03), seed data beyond an
empty `seeds` table (09 inserts rows), the founder HMAC-key insert
(manual step in §Exposes).



