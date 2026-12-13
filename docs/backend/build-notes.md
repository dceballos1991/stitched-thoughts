# Backend build notes

Deviations, discoveries, and handoff facts from the parallel plan workers.
Each plan appends under its own heading; merge resolves duplicate files.

## 01 foundation

Shipped: pinned deps + pre-created scripts in `package.json`, `drizzle.config.ts`,
`src/db/client.ts`, `src/lib/env.ts` (+ `.env.example`), the `test:db` harness
(`scripts/test-db.sh`, `run-db-tests.ts`, `apply-custom-sql.ts`,
`check-migrations.ts`), `vitest.integration.config.ts`, Playwright config +
`e2e/smoke.spec.ts`, and `.github/workflows/check.yml`. `npm run check` green;
`npm run test:db` green twice consecutively on port 54001 (2 files, 3 tests);
`npx playwright test --list` discovers the smoke spec; no cluster left running.

Passkey verification (E10) — outcome: **plugin ships, at an upgraded pin.**
`better-auth@1.7.12` (studio pin) has no passkey plugin (no `passkey` export or
plugin dir). Latest stable `better-auth@1.7.30` still has no built-in passkey;
the plugin is the separate package `@better-auth/passkey@1.7.30`
(peer: `better-auth ^1.7.30`). Plan 01 therefore pins `better-auth ^1.7.30` and
adds `@better-auth/passkey ^1.7.30` here (no later plan edits `package.json`;
plan 03 imports `passkey` from `@better-auth/passkey` and `passkeyClient` from
`@better-auth/passkey/client`). No deferral ADR was needed.

Table for plan 02a: the plugin model is `passkey` with fields `name?`,
`publicKey` (required), `userId` (required, references `user.id`, indexed),
`credentialID` (required, indexed; note capital ID in the plugin field name),
`counter` (required, number), `deviceType` (required, string),
`backedUp` (required, boolean), `transports?`, `createdAt?`, `aaguid?`.
02a's minimum column list omits `name`/`deviceType`/`backedUp`/`aaguid`, which
the adapter requires — include them (snake_case). The plugin schema has **no**
`last_used_at`; 02a's listed `last_used_at` column would be unwritten unless
plan 03 maps it explicitly.

Deviations from the plan text (smallest sound choices):

- **zod upgraded `^3.25.76` → `^4.6.7`.** With better-auth 1.7.30,
  `better-call` declares peerOptional `zod ^4.0.0` and a top-level zod 3 makes
  every later `npm install` fail ERESOLVE (first install nested zod 4 and
  masked it). `src/lib/env.ts` is written against the zod 4 API.
- **`tsx`/`fake-indexeddb` are not in studio's `package.json`** (nothing to
  copy), so they are pinned to current stable `tsx ^4.23.15`,
  `fake-indexeddb ^6.2.9` instead. All other versions copied from studio pins.
- **`src/db/client.ts` does not import `src/db/schema` yet.** That path is
  plan 02a's; this plan must not touch it. `db` is
  `PostgresJsDatabase<Record<string, never>>` (`StitchedSchema` placeholder)
  and raw `sql` is fully usable. **Integrator/02a follow-up (one line):**
  import `* as schema from "./schema"` in `createDbClient` and pass
  `drizzle(sql, { schema })` once 02a lands, then tighten `StitchedSchema`.
  Also omitted studio's `import "server-only"` so the plan's unit test can
  import `DB_POOL_OPTIONS`; only server code imports this module.
- **`check:migrations` fails soft pre-02a** (exit 0 + notice) so CI is green
  on this branch alone; the hard one-baseline + drift gate activates
  automatically once `drizzle/` and `src/db/schema/index.ts` exist. State left
  behind: soft-pass. `run-db-tests.ts` likewise skips `drizzle-kit migrate`
  (custom SQL only) until a baseline exists, then runs `db:migrate`.
- **`db:reset`** is a `psql` schema-drop + `db:migrate` one-liner in
  `package.json` (the Owns list has no reset script file). It needs
  `psql` on PATH and `DATABASE_MIGRATION_URL` (fallback `DATABASE_URL`).
- **`.gitignore` gained `!.env.example`** (not in Owns): without it the
  existing `.env*` rule makes the required `.env.example` uncommittable.
- **`TEST_DB_PORT` override** in `test-db.sh`: plan default stays random free
  port; setting `TEST_DB_PORT` pins it (plan 01 verification used 54001).
- Adapting studio scripts from Bun to tsx required dropping top-level await
  (tsx compiles to CJS; `main().catch(...)` wrappers instead).

Later plans must know: env var names are frozen in `src/lib/env.ts` /
`.env.example` (incl. `MODERATOR_DATABASE_URL`, `RESEND_WEBHOOK_SECRET`,
`NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `MAIL_TRANSPORT=fake|resend`,
`NEXT_PUBLIC_ENABLE_SIM=1`, `POSTHOG_HOST` default `https://us.i.posthog.com`);
secret-length/placeholder validation lives in the zod schema; production
fail-closed set is `DATABASE_URL` + `BETTER_AUTH_SECRET` + `CRON_SECRET`;
`check:redteam` script exists in `package.json` and runs
`scripts/run-redteam.sh` (plan 17's file, not created here, not in CI per
D-49). `npm install` warned that esbuild postinstall scripts were deferred
(allowScripts); `tsx` was verified working (`tsx v4.23.15`) under the same
conditions locally.

## 02a schema-tables

Shipped: the 19 owned schema files under `src/db/schema/` (28 public
tables), `src/lib/time.ts` (`truncateToMinute`, `isMinuteTruncated`,
`hourBucket`), and the single generated baseline
`drizzle/0000_harsh_micromacro.sql` (D-27). Verification on throwaway
Postgres port 54002: empty DB -> `db:migrate` -> 28 tables + `pg_trgm`;
`db:generate` re-run prints "No schema changes"; `check:migrations` ok;
`TEST_DB_PORT=54002 npm run test:db` green (2 files, 10 tests);
`npm run check` exit 0 (942 unit tests). Behavioural probes (throwaway,
not committed): bidi/BEL titles and stitch text rejected, tab/newline and
ZWJ/ZWNJ allowed, both anonymity violations rejected, per-unit bounds
enforced both ways, unattested live writer rejected / tombstone accepted,
untruncated explicit timestamp rejected, both-targets report and
null `reason_code` rejected, ban-with-stitch rejected / hide_stitch
accepted, user delete blocked by RESTRICT where a profile exists, CASCADE
removes hand marks, SET NULL clears `stitches.hand_mark_id`.

Deviations and interpretations (smallest sound choices):

- **`CREATE EXTENSION` line hand-prepended to the baseline (first
  statement).** Pinned drizzle-kit 0.31.11 cannot emit `CREATE EXTENSION`
  from the TS schema (verified: a `sql` export is ignored, config has no
  pg_trgm option), but the four `gin_trgm_ops` indexes fail on an empty
  DB without it, so empty-DB migrate is impossible otherwise. **02b
  regenerates the baseline: re-add this line after regenerating** (02b's
  `0001` also creates `pg_trgm`, but custom SQL runs after the baseline).
  Snapshot-based gates (`db:generate` no-diff, `check:migrations`) are
  unaffected and both pass with the line present. The Step 3 drill was
  therefore run as empty-DB migrate + generate-no-diff rather than a
  literal wipe of `drizzle/` (which would only churn the random suffix
  and drop this line).
- **Feed partial indexes omit `INCLUDE(...)`.** The pinned `IndexBuilder`
  has no `include()` (verified in installed types), so the covering
  columns cannot be expressed without hand-editing generated SQL. The
  partial predicates and key columns are exact; plan 06 queries are
  unaffected (heap fetches instead of index-only scans). Mirrored knotted
  index reading: same keys `(lang, last_stitch_at desc, id)` with
  `knotted_at IS NOT NULL AND hidden_at IS NULL`.
- **Cc/bidi CHECKs use two mechanisms.** Cc (except tab/newline) via
  regex ranges `[\x00-\x08\x0B\x0C\x0D-\x1F\x7F-\x9F]` (PG ARE rejects
  `\x{...}` forms); bidi controls (U+061C, U+200E/F, U+202A-E, U+2066-9)
  via `translate(col, chr(...)||..., '') = col`. Both probe-verified.
- **Minute-checked NOT NULL columns default to
  `date_trunc('minute', now())`** instead of `now()`, so an omitted value
  can never violate its CHECK; explicit values still must be truncated
  by app code (plan 03 adapter note stands). Auth `expires_at` columns
  keep no default and no CHECK.
- **Passkey table** carries the plugin-required `name`, `device_type`,
  `backed_up` (default false), `aaguid` columns (per 01 build-notes
  correction to the plugin schema at `@better-auth/passkey` 1.7.30) plus
  the specified `last_used_at`; `credential_id` is UNIQUE.
- **Terse-spec readings:** `rank_score` double default 0, `rank_band` int
  default 0, `rank_dirty` default true; `notifications.thread_label`
  NULL-able (02b fanout inserts NULL pending the same-tx stamp);
  invited dedupe is partial UNIQUE(recipient_id, thread_id) (the invitee
  is the recipient on bell rows); stitched dedupe is partial
  WHERE kind='stitched' so moderation rows stay exempt; `invites` has a
  surrogate uuid PK plus the triple UNIQUE; `thread_tags` FK column is
  `tag_id` (D-29 naming); `read_markers.last_stitch_id` FK RESTRICT with
  seq CHECK 1..8; `tags_daily_counts.tag` deliberately has no FK (an
  orphan count row is harmless, a blocked nightly insert is not);
  counter columns carry uniform >= 0 CHECKs; `hand_marks.width/height`
  are double precision (the ported validator accepts fractional numbers).
- **`audit_log`** keeps studio columns minus org/ip/user-agent with no
  FKs; studio actor CHECKs were not copied (that vocabulary —
  member/staff/kiosk/signer — is studio-specific; ours is plan 10's).
  Consequence: the plan's D-02/D-06 grep guard false-positives on studio
  `actor_user_id`; the committed test scopes the ban to everywhere except
  `audit-log.ts` (that column is the audit actor, never a stitch or
  notification author).
- **D-36 pen-name trigram:** added `writer_profiles_pen_name_trgm_idx`
  (GIN on `pen_name`) per D-36's index list; the 02a section is silent.
- **Test files beyond the strict Owns list** (plan 01 explicitly earmarks
  the smoke replacement to 02a; AGENTS.md colocates tests):
  `src/lib/time.test.ts` added; `src/db/smoke.integration.test.ts`
  replaced/extended with the catalog acceptance (pg_get_constraintdef,
  FK actions, column guarantees, grep guard). `src/db/client.ts` schema
  wiring (01's one-line follow-up) was left untouched — not in Owns;
  integrator/02b should wire `drizzle(sql, { schema })`.

Later plans must know: table/column/constraint/index names above are
frozen for 02b+; `src/lib/time.ts` is the only truncation helper (import
it, never copy); limits duplicated in CHECKs (word stitch 50, graphemes
400, char stitch 120, thread words 500 / chars 1500) must change together
with plan 04 `LIMITS` plus a baseline regeneration that re-adds the
extension line. `npm run check` carries two pre-existing warnings from
plan-01-owned/base files (Vite CJS-config notice, jsdom canvas notices);
no new warnings from 02a files. Simulator untouched and still the default
provider.
## 04 client-contract-sim-counting

Shipped: the frozen `StitchedClient` seam (per-script counting in
`src/domain/script-limits.ts` LIMITS/unitForText/hasForbiddenControls
plus countForText/validateTitle/cardSliceCount/spoolLeftToday/
threadUnits rewired in `src/domain/rules.ts`; required
`clientMutationId` on openThread/addStitch with sim-side ledger
retry; `Me.claimed` + `Me.spoolByUnit` with `wordsUsedToday` as the
word-pool mirror; `Thread.keptByMe`; `FeedCard` via
`feedCardForThread(thread, visible)`; search v2 with
absent-not-null `matchedStitchId`; `YourMoveHead`/`InviteCandidate`/
moderation notification fields; `MyStats.anonymousStitches:
number | null`; paged reads + fetchSeed/fetchSentInvites/
signOutEverywhere/requestMagicLink/claimPenName/
checkPenNameAvailability; `SignInGateContextValue`; error codes
rate-limited/offline/invalid-hand-mark with the specified copy), sim
lockstep (paged reads, minute-truncated stamps, uniform invite,
follow visibility, invalid-hand-mark), the conformance suite
(sim arm registered), `makeFakeStitchedClient`, golden vectors, and
the fixture sweep. `npm run check` green (typecheck, lint, tokens,
973 tests). No Postgres was needed: plan 04 defines no db tests.

Deviations (smallest sound choices where the plan as written could
not compile or contradicted the tree):
- `src/lib/time.ts` was created here with exactly plan 02a's three
  helpers (truncateToMinute/isMinuteTruncated/hourBucket) because
  plan 04's sim stamps import it and the file did not exist. On merge,
  keep one copy (02a owns the path).
- `FeedCard`/`FeedCardStitch` types live in `src/domain/types.ts`,
  re-exported from `src/data/feed-card.ts` (which owns the page
  types): eslint's domain-purity rule forbids domain importing
  `@/data/*`. The builder `feedCardForThread` lives in
  `src/domain/rules.ts` (plan 06 calls it from there).
- `WriterProfile.threads: FeedCard[]` forced two interim renders
  outside the sweep list: `src/features/people/profile.tsx`
  (ProfileCard: title heading + slice lines) and
  `src/features/search/results.tsx` ThreadRow (card + matched-id
  byline lookup). Plan 14b rewrites both surfaces onto paged reads.
  Also forced: `notification-sounds.ts` moderation entries (priority
  0, invited sound), `me/profile.tsx` omitting the anonymous line
  when the count is null, `new-thread-form.tsx` preview thread
  `keptByMe: false`, and `clientMutationId` minted per submit at the
  two compose call sites (attempt-sequence reuse is 14a/15 wiring).
- Sim invite now resolves uniformly (unknown/self/duplicate/
  ineligible drop silently; missing thread still `not-found`) and
  `toggleFollow` of an invisible name refuses generic `not-allowed`,
  per D-25; the sim tests asserting the old throws were updated to
  the frozen contract. Blocked-inviter suppression is not modelled
  in the sim (see `src/sim/README.md`, created here since the plan
  references it and it did not exist).
- `cardSliceCount` is a pure cumulative budget (≤90 units, ≤270
  graphemes, first stitch always whole). It differs from legacy
  `cardStitches` in one edge (e.g. [50, 40] now slices 2); sim and
  06 both call `cardSliceCount`, so slices agree.
- `spoolLeftToday` tolerates pre-freeze `Me` values via
  `max(spoolByUnit.word, wordsUsedToday)` while fixtures migrate;
  both real arms keep the invariant equal.
- Unit-neutral `title-too-long` copy is "that title is too long."
  Forbidden controls reject as `too-long` (stitch text) /
  `title-too-long` (title) in the sim. `getPublicStats` stays
  optional on the client (pre-existing); `fetchProfilePage` carries
  the per-writer stats forward.
- The conformance suite imports `@/sim/*` under targeted
  `eslint-disable-next-line` comments: the suite is the sim-arm
  harness by design. The golden fixture builder is duplicated in
  the suite (the generation script was throwaway); the JSON embeds
  the fixture for plan 06 and the suite asserts builder == JSON.

Later plans must know:
- 05: import LIMITS/unitForText/hasForbiddenControls from
  `src/domain/script-limits.ts`; countForText/validateTitle/
  threadUnits/spoolLeftToday from `src/domain/rules.ts`. DB mapping
  per D-15 (char mode stores word_count 0); `wordsUsedToday ===
  spoolByUnit.word` in both arms.
- 06: call `feedCardForThread(thread, visible)`; consume
  `src/test/golden-feeds.json` (fixture + openFeedOrder + cardSlice)
  unchanged; sim paged page size is 20 with decimal-offset cursors.
- 07: search rows are `{card, snippet, matchedStitchId?}` with the
  key absent (never null) for anonymous/title/tag matches.
- 08: `YourMoveHead` is in `src/domain/types.ts`; moderation rows
  carry null actor/lead/colour; `fetchNotificationsPage(cursor)`
  walks oldest-to-newest in the sim.
- 14a: register `makeHttpClient()` in the conformance `arms` array;
  add the `useSignInGate` hook in `src/data/provider.tsx` (only the
  `SignInGateContextValue` type landed here); migrate feature fakes
  to `makeFakeStitchedClient`; hold one `clientMutationId` per
  composer attempt sequence.
- 14b: replace the interim profile/search renders; `signIn` is
  sim-only and excluded from conformance.

## 02b schema-restricted

Shipped: `drizzle-custom/0001`–`0005` (extensions + `app` schema helper;
restricted schema with `author_links`, `hand_links`, `reveal_audit`,
`reveal_limits` seeded cap 5, empty `reveal_hmac_key`; the 17 definers;
insert/update/thread/tag/timezone/snapshot triggers; role shells + the
column-grant matrix + per-function EXECUTE; audit append-only) and
`src/db/schema-invariants.integration.test.ts` (25 cases). The baseline
was literally wiped and regenerated per D-27; the regenerated SQL is
byte-identical to 02a's after re-adding the `pg_trgm` extension line as
the first statement (new random filename only). Verification on
throwaway Postgres port 54012: empty DB -> `db:migrate` twice (both
exit 0, re-run a no-op) -> `TEST_DB_PORT=54012 npm run test:db` green
(3 files, 35 tests); `npm run check:migrations` ok; `npm run check`
exit 0 (980 unit tests; the two warnings in output are the pre-existing
Vite-config and jsdom notices from plan 01 files, none from 02b files).
Simulator untouched and still the default provider.

Deviations and interpretations (smallest sound choices, probe-verified
where marked):

- **`daily_spool` carries SELECT + row-level security (biggest one).**
  The matrix's "SELECT none" cannot execute plan 05's D-39 upsert:
  Postgres privilege-checks the conflict-row reads (SET/WHERE/RETURNING
  on `units_used`, arbiter columns) as SELECT, so INSERT/UPDATE alone
  fails with permission denied (probed). `app_runtime` therefore holds
  SELECT on `daily_spool`, scoped by an RLS policy
  (`user_id = app.session_writer_id()`, FOR ALL): a direct SELECT as
  writer B returns only B's rows, a cross-writer INSERT violates the
  policy, and with no GUC nothing is visible -- the S24 intent (no
  aggregate spool read) holds, though the plan's literal
  permission-denied expectation becomes row invisibility. The D-39
  upsert must run inside a transaction with the GUC set.
- **`moderator_reveal` RETURNS text, not uuid.** Writer ids are text
  (`user.id`), so the plan's uuid return cannot carry the revealed id
  (probed: invalid uuid input syntax). The function is DROP+CREATE in
  0002 so re-runs stay idempotent across the return-type change. The
  plan's HMAC expression also needed a cast: `hmac(text, bytea, text)`
  does not resolve, so data is `(writer_id || ':' || stitch_id)::bytea`
  -- same input bytes.
- **Definer bodies pin `#variable_conflict use_variable`** so argument
  names stay exactly as specified while every column reference is
  qualified (bare names otherwise raise "column reference is
  ambiguous", probed). Consequence: `get_or_create_hand` uses plain
  `ON CONFLICT DO NOTHING` (an inferred `(thread_id, writer_id)` target
  substitutes PL/pgSQL variables and matches no constraint, probed),
  then re-selects the hand.
- **`app.session_writer_id()` lives in a new `app` schema** (the plan
  names it `app.*`); EXECUTE to both app roles, revoked from PUBLIC.
  Recent-auth definers query `public."session"` directly for
  `created_at`; no definer beyond the 17 exists.
- **Grants slightly wider than the matrix letter** where the matrix
  cannot serve its named consumers: `seeds` INSERT+UPDATE and `tags`
  INSERT for `app_runtime` (plan 09's seed upsert; plan 05 openThread
  creating tags), and `UPDATE (last_stitch_id, seq)` on `read_markers`
  (advance-only upsert). `app_moderator` keeps SELECT+INSERT on
  seeds/tags/thread_tags per the matrix.
- **Moderator definer edges:** `set_writer_status` accepts only
  `active|banned` (`deleted` is `tombstone_self`'s alone); a missing
  target writer raises `P0002` in both moderator definers;
  `moderator_reveal` raises `P0002` when the stitch has no author
  link, `42501` for role/recent/cap/key failures, `22023` for a
  missing/over-500-char reason. `my_anonymous_stitches` raises `42501`
  with no live session but returns empty for a live stale one (the
  plan's "empty without recent-auth").
- **Trigger readings:** the stitch insert guard counts actual stitch
  rows (transaction-visible), not the `threads.stitch_count` column,
  so it agrees with plan 05 regardless of counter-update order. The
  timezone guard always passes the tombstone shape
  (`status='deleted'` + `timezone NULL`) or `tombstone_self` would
  refuse its own profile update; owner override resolves through the
  GUC session as specified. Trigger guard functions live in `public`
  with EXECUTE to the two app roles only (revoked from PUBLIC).
- **`author_links.created_at` included** (D-02 lists it; the 02b
  parenthetical omits it), plus plain `writer_id` indexes on
  `author_links` and `hand_links` for the my_* lookups.
- **Acceptance grep:** the only hit for the banned linkage pattern is
  02a's intentional `src/db/schema/audit-log.ts` column (outside this
  plan's Owns; the smoke suite already scopes that exception). The
  invariants test file itself is clean.

Later plans must know: the 17 definers keep the plan's names and
argument order (`moderator_reveal` returns text); callers set
`app.session_token_hash` via `set_config(..., true)` inside
`sql.begin` -- including inside the spool debit transaction, since the
RLS policy derives the writer from it. `app_moderator` is created
NOLOGIN by 0004 (founder creates the LOGIN member per README step 2);
tests exercise it via `SET LOCAL ROLE` on an owner connection. The
founder must insert `restricted.reveal_hmac_key` before the first
reveal or the definer refuses (the suite inserts a throwaway random
key). `audit_log_id_seq` USAGE is granted so runtime audit INSERTs
fire the bigserial default. Trigger names: `stitches_insert_guard`,
`stitches_immutability`, `threads_immutability`, `thread_tags_guard`,
`writer_profiles_timezone_guard`, `public_stats_snapshots_immutable`,
`reveal_audit_immutable`, `audit_log_append_only`.

## 03 auth-penname-passkey

Shipped: Better Auth core (`src/lib/auth/core.ts`) with magic-link
(300s hashed tokens, sign-up rides the link) + the
`@better-auth/passkey` plugin, the adapter wrapper (canonical
email, minute-truncated stamps, hashed session tokens, definer
email lookups, passkey `last_used_at` stamping), canonical-email /
mailer-contract / fake-mailer / turnstile (plain fetch) /
magic-link-continue, `rate-limit.ts` + `rate-limit-postgres.ts`
(all 17 buckets), `require-writer.ts` (`getSessionWriter`,
`requireWriter`, `sessionTokenHash`, `setWriterGuc(tx: ISql,
hash)`), `recent-auth.ts`, `claim-action.ts` (`claimPenName`,
`checkPenNameAvailability`), `sessions.ts` (`listMySessions`,
`signOutEverywhere`), `set-timezone.ts`, `cleanup.ts`,
`src/app/api/auth/[...all]/route.ts` (passkey recent-auth gate +
post-commit notices), sign-in + continue server pages, unit tests
(canonical/continue/turnstile/fake-mailer/rate-limit/helpers),
`auth.integration.test.ts` (18 cases), `e2e/03-auth/` (claim-flow,
passkey enrol + stale refusal via CDP virtual authenticator,
continue-headers fixme). Verification: `npm run check` exit 0
(1012 unit tests), `TEST_DB_PORT=54003 npm run test:db` green
(4 files, 53 tests), Playwright 03 specs green against a manual
dev server + local Postgres, no server/cluster left running.

Deviations and interpretations (smallest sound choices):

- **Continue verifies by user-gesture GET, not POST.** The plugin
  verify endpoint is GET-only; the continue page renders a GET
  form to it, so loading the page (prefetch) still consumes
  nothing and submit consumes once. No server-side callback
  storage: the callback is revalidated per request
  (`validateCallbackURL`) plus the plugin's origin check, instead
  of studio's token-hash storage. `Referrer-Policy` header spec is
  fixme until 14b's next.config entry (this plan must not edit
  it); claim-dialog Playwright steps are likewise fixme for 14b.
- **Adapter wrapping is load-bearing.** The drizzle adapter would
  `RETURNING *`/select `user.email`, which `app_runtime` cannot
  read, and its factory fallback join bypasses outer wrappers.
  The wrapper therefore strips joins (attaching users itself),
  reads users by email through `restricted.user_by_email` and by
  id through granted columns only (`email:""` unless the caller's
  fresh session resolves it via `my_email()`), and writes users
  with raw INSERT/UPDATE. `session.token` stores the sha256 hex;
  the issued cookie carries that stored form, so
  `toStoredSessionToken` passes 64-hex values through and hashes
  raw bearers. Passkey enrolment needed a field-name map
  (`credentialID` -> `credentialId` prop) in the plugin options.
- **Magic-link Turnstile** arrives as `body.metadata.turnstileToken`
  and is enforced only when `TURNSTILE_SECRET_KEY` is configured
  (failures take the suppressed path). The placeholder sign-in
  page sends no token until 14b's widget supplies one.
- **Suppressed-path `email_log` rows are written by core** for the
  cohort/banned/turnstile gates (dedupe
  `magic:<hmac>:<sha256(token)>`, hmac via exported `emailHmac`;
  sha256 fallback when `EMAIL_HMAC_KEY` is unset). Plan 12's
  mailer owns the suppression-list path when called; core never
  calls it when its own gates fire.
- **Production mailer is a lazy dynamic import** (`turbopackIgnore`)
  until 12's post-merge patch swaps `createAuthMailer` to
  `createResendMailer`; missing module throws loudly at send time.
  Fake guard: `MAIL_TRANSPORT=fake` + a non-`re_test_` Resend key
  throws at auth init (eager); previews with no key select fake.
- **`setTimezone` audit is a direct `audit_log` insert** (13's
  `audit()` is interface-only this wave; one-line swap later),
  inside the update transaction, `data = {}`. `updated_at` is not
  updated (no grant) and stays stale.
- **Error mapping:** invalid timezone/readLanguages ->
  `unknown`; pen-name failures -> `invalid-pen-name`. Actions
  take an optional trailing `headers` parameter (harness/tests;
  clients call with one argument). All claim/availability
  failures pad to 300ms.
- **postgres.js raw Date params** need ISO strings with
  `::timestamptz` casts under `prepare:false` (observed failure);
  later plans with raw date parameters should copy that shape.

Later plans must know: 05 calls `requireWriter(headers?, sql?)`
and `setWriterGuc(tx, hash)` with an `ISql` transaction client;
`getSessionWriter` returns exactly `{userId, claimed, status,
role}`. 12: patch points are `createAuthMailer`'s production
branch and the suppressed-row dedupe shape above. 13: swap the
direct audit insert in `set-timezone.ts` for `audit(db, entry)`.
14a: the actions throw `StitchedError` codes (wrap in routes if
HTTP mapping is needed); do not rely on session-payload email
(stale sessions carry `""` — read email only via `my_email()`).
14b: add the `/sign-in/continue` headers entry and unfixme the
two Playwright specs; passkey rpID derives from `BETTER_AUTH_URL`
host (localhost/127.0.0.1 e2e needs the localhost origin). The
simulator remains the default provider; nothing in providers.tsx
changed.
## 06 read-paths-cache

Shipped: `src/lib/reads/{serialize,feed,thread-body,overlay,profile,me,
invalidate}.ts` plus `src/data/read-actions.ts` ("use server" wrappers:
fetchFeedPage/fetchThread/fetchProfilePage/getInviteCandidates/
fetchSeed/fetchSentInvites/getMyStats/getMeState — signatures match
plan 04's client methods; search/suggestTags left for 07 in the same
file). One visibility predicate in serialize.ts applies everywhere
(hidden opening/thread excluded, non-opening hidden excluded,
current-minute withholding for feed cards with whole-thread feed
exclusion while the newest stitch is in the bucket, opening-block
exclusion with display-only block filtering otherwise). FeedCards
assemble through domain `feedCardForThread` (counts/slice/colorSeq
parity by construction); open feed = ≤150 partial-index candidates +
visible-count bucket/ageing read computation + FNV rotation keyed by
HMAC-SHA256(FEED_ORDER_SECRET, `${localDate}:${accountId}`) with
base64url offset cursors; knotted/following keysets; cached public
body (`'use cache'`, thread:<id> tag, open 60/300 s, knotted
3600/604800 s) split from the uncached per-viewer overlay;
profile/`/me`/invite/seed loaders; newest-pin resolution owned here
and re-exported from profile.ts. Verification on throwaway Postgres
port 54006: `TEST_DB_PORT=54006 npm run test:db` green twice
consecutively (4 files, 53 tests, incl. golden parity vs sim and the
02b/02a suites); reads unit tests 13 green; typecheck + lint +
tokens green. `npm run check` reached the test stage with 992
passing; its only failure is the pre-existing sim timeout flake
`caps notifications at MAX_NOTIFICATIONS` under parallel-wave machine
load — reproduced identically on the clean tree with this plan's
files stashed (not a regression; no shared file was touched).
No Postgres or dev server left running. No new tokens, no env edits
(FEED_ORDER_SECRET was already declared by 01).

Deviations and interpretations (smallest sound choices):

- **`setWriterGuc` is carried locally in serialize.ts.** Plan 03
  lands in this wave and its `require-writer.ts` does not exist yet,
  so the identical one-liner (`set_config('app.session_token_hash',
  ..., true)` first in every definer transaction) lives here and is
  exported. Integrator: swap to 03's helper at merge if preferred;
  the SQL and signature are already identical.
- **Viewer resolution lives in read-actions.ts.** With 03's
  `sessionTokenHash()`/`getSessionWriter()` absent, resolveViewer
  reads the better-auth session cookie, SHA-256-hashes the token
  here (only the hash reaches SQL), looks the session up, and
  re-reads claimed/pen/readLanguages from writer_profiles. Any
  failure reads signed-out ([] = all languages server-side). Swap
  for 03's helpers at merge.
- **FNV-1a replicated in feed.ts.** `hashSeed` is unexported in
  domain/rules.ts, and plan 06's golden parity must be green now, so
  the six-line hash is mirrored (input `${dateKey}:${viewerKey}:
  ${threadId}`, viewerKey = the HMAC hex). Follow-up request for a
  04 re-run: export hashSeed (or an orderOpenCandidates core) from
  rules.ts and dedupe.
- **EXPLAIN acceptance not met as written (schema-owned finding).**
  On an empty migrated DB as app_runtime: knotted candidates use
  `threads_knotted_feed_idx` but then Sort on knotted_at (the 02a
  index keys last_stitch_at; there is no knotted_at index) and heap
  fetch knotted_at; following candidates Seq Scan threads + Sort
  (lang ANY + 'und' OR cannot use the lang-leading partial indexes,
  and ORDER BY last_stitch_at has no seekable shape across langs).
  Neither is index-only. 02a owns the schema; a baseline
  regeneration adding `(knotted_at desc, id)` partial and a
  following-friendly index is an integrator/02 decision, flagged
  here rather than silently absorbed.
- **getMeState returns null for signed-out/unclaimed** (outer-null
  reading of the plan's type); claimed viewers get {me, sentInvites}.
- **getSeed lives in profile.ts; resolveNewestPinMarkIds is
  implemented in serialize.ts** (06's stated newest-pin owner) and
  re-exported from profile.ts for 07.
- **postgres.js Date parameters fail binding** (`Received an
  instance of Date` in extended protocol): every timestamp parameter
  in reads is sent as an ISO string. Later write-path plans: pass
  `date.toISOString()`, never a Date, into sql templates.

Later plans must know:
- 05: call `invalidateThreads(ids)` / `invalidateWriter(penName)`
  (src/lib/reads/invalidate.ts, synchronous void, safe outside a
  Next scope) post-commit inside publish/knot/delete actions before
  responding — read-your-own-writes is tested against exactly that
  sequence. `fetchThread` then applies the overlay to the fresh body.
- 07: `assembleFeedCards(threadIds, viewer, deps?)` from
  serialize.ts is your card assembler (predicate + marks + isMine
  included; input order preserved, ineligible threads dropped);
  `resolveNewestPinMarkIds(penNames, deps?)` from profile.ts for the
  writers group; add search/suggestTags to read-actions.ts.
- 11: after clearMarkPins/setHandMark commits, call
  invalidateThreads(affectedThreadIds).
- 14a: loaders take an explicit Viewer (serialize.ts) + optional
  ReadDeps {sql, now, feedOrderSecret, viewerKey} — injection points
  used by every 06 test. `loadPublicThreadBodyUncached` is the
  test/script entry; only read-actions' fetchThread touches the
  'use cache' wrapper. No getPublicStats action ships in 06 (the
  profile page carries publicStats per writer); the client method
  is optional in the frozen contract.
- All: page size is 20 (FEED_PAGE_SIZE/PROFILE_PAGE_SIZE); tampered
  cursors restart at page one; open-feed page-boundary duplicates
  under concurrent stitches are accepted per E36 (page-1 golden
  parity is the pinned guarantee).
## 12 email-resend

Shipped: `src/lib/email/mailer.ts` (Resend impl + `verifyResendWebhook`,
the only SDK import in the tree), `templates.ts` (magic-link,
owner-reveal-alert, passkey-added/removed; quiet voice, no stitch text /
writer ids / reasons / credential data), `log.ts` (queued→sent/failed and
same-shape suppressed writes, minute-truncated via `src/lib/time`),
`suppression.ts` (canonicalisation, HMAC, `isSuppressed`,
`suppressEmailHmac`, disposable matching), `disposable-domains.ts`
(11,098-domain vendored snapshot from disposable-email-domains, fetched
2026-12-12; founder refresh = replace the array), and
`src/app/api/webhooks/resend/route.ts` (401 on bad signature;
bounce/complaint → one `email_suppressions` row). Verification on
throwaway Postgres port 54012: `TEST_DB_PORT=54012 npm run test:db` green
(5 files, 48 tests, incl. 13 new plan-12 integration tests); email unit
suites green (16 tests); typecheck/lint/`check:tokens` exit 0 with no
warnings from plan-12 files. Acceptance greps: Resend SDK import only in
`mailer.ts`; no `after(` text anywhere in `src/lib/email/**`; no digest
template/job/setting (the only "digest" strings are crypto `.digest()`
calls). Simulator untouched and still the default provider; no dev
server started; no Postgres left running (harness-managed).

Deviations and interpretations (smallest sound choices):

- **Plan 03 has not merged (wave 2a parallel), so the `core.ts` swap
  (step 5) is deferred, not done.** `src/lib/auth/core.ts`,
  `mailer-contract.ts`, and `canonical-email.ts` do not exist on this
  branch. `mailer.ts` therefore declares a local `Mailer` interface
  structurally identical to 03's stated contract, and `suppression.ts`
  ships `canonicalEmail` implementing D-23 verbatim (NFC/trim/lowercase,
  googlemail→gmail, gmail-only dot/`+tag` stripping). Post-merge patch
  (integrator, same class as step 5): swap the dev-transport import in
  `core.ts` to `createResendMailer`, replace the local `Mailer` type and
  `canonicalEmail` copy with imports from `@/lib/auth/*`, and delete the
  duplicate. `computeEmailHmac`/`emailHmacFor` in `suppression.ts` are
  exported for 03's `isSuppressed(emailHmac)` call site (03 computes the
  HMAC, then asks). `isSuppressed(emailHmac, sql?)` keeps the plan's
  one-argument shape; the optional second argument is the test seam.
- **Log insert precedes send (queued row, then sent/failed update).**
  The plan text gives both orders (Steps 1→2 vs the Consumes sequence);
  insert-first makes the `dedupe_key` UNIQUE constraint the real
  one-send guard under concurrency, and the observable end state is
  identical (one `sent` row with provider id, `sent_at` truncated,
  attempts 1). Suppressed/disposable sends write their single
  `suppressed` row directly (attempts 1, provider null, no provider
  call) and return `{sent: false}`; duplicates also return
  `{sent: false}` so 03 never double-counts a success bucket.
  `tokenHash` for the magic dedupe key is SHA-256 of the URL's `token`
  query param, else of the whole URL (covers path-carried tokens; the
  raw token never reaches the database — asserted in tests).
- **Timestamps travel as ISO strings, not `Date` params.** postgres.js
  with `prepare: false` (D-28) rejects `Date` parameters on these
  inserts (probed: TypeError from bytes.js); `.toISOString()` of the
  minute-truncated instant parses into the timestamptz columns and
  satisfies the 02a CHECKs exactly. Same stack returns timestamptz
  columns as strings on read, so tests coerce before asserting seconds.
- **`verifyResendWebhook` lives in `mailer.ts`** so the route stays
  SDK-free and the acceptance grep (SDK only under `src/lib/email/**`)
  holds. It wraps `resend.webhooks.verify` (Svix headers
  `svix-id`/`svix-timestamp`/`svix-signature`, throws → route 401).
  Verification needs only the signing secret; when `RESEND_API_KEY` is
  unset the client is constructed with an obvious placeholder string so
  the SDK stays quiet — send paths never use that instance.
- **Webhook "mark log row by provider_id" = resolve the HMAC through
  `email_log.provider_id`, then insert the suppression.** No status
  value for bounced exists in the 02a CHECK and mutating a `sent` row
  would misstate history; the insert is `ON CONFLICT DO NOTHING` with
  minute-truncated `created_at`. If no log row matches, the payload's
  first `to` address is canonicalised+HMACed as fallback. Other event
  types (delivered/opened/…) return 200 `{received: true}` untouched.
- **From address is a code constant** (`DEFAULT_MAIL_FROM`,
  `Stitched Thoughts <sign-in@stitchedthoughts.com>`, overridable via
  deps): plan 01 froze env names and no `MAIL_FROM` var exists. Founder
  must verify this exact address/domain in Resend (README step 5,
  SPF/DKIM/DMARC) or change the constant; previews must never use it
  with the production key (R14 — fake mailer or test-mode key, plan 16).
- **`createResendMailer(deps?)` is zero-arg callable in production**
  (env-resolved sql/transport/key lazily); tests inject
  `{sql, transport, hmacKey, from?, now?}`. Notice failures are logged
  as `failed` rows and swallowed (void returns); DB errors propagate to
  the caller (03 catches per its "never fails the action" rule).
  Passkey dedupe hashes kind + truncated minute; reveal dedupe hashes
  stitch+moderator+supplied `at`, so a retry of the same reveal event
  dedupes while a genuinely new reveal sends.

Later plans must know: 03 — import `createResendMailer` (post-merge
swap above), `computeEmailHmac`/`emailHmacFor` for the suppression key,
`isSuppressed(hmac)` one-arg form; record success buckets only on
`sent: true`. 10 — call `sendOwnerRevealAlert({to, stitchId,
moderatorId, at})` post-commit inside your `after()`; the alert carries
no writer id, stitch text, or reason by construction. 14a — Playwright
flows keep using 03's fake mailer; Resend test-mode domains need the
founder's sending-domain verification (step 5 list) before any real-key
preview. 09 — `email_log` 30-day purge stands; `email_suppressions` is
never purged (F-2). `npm run check` full-suite runs during this build
showed rotating timeout flakes in unrelated timing-sensitive suites
(compose/music/sim) under four-way parallel-worker load (load avg ~8);
each flaky file passes isolated, typecheck/lint/tokens are clean, and
no plan-12 test flaked. Final quiet-machine run after siblings drained:
`npm run check` exit 0 (46 files, 996 tests; the Vite-config and jsdom
notices in output are the pre-existing plan-01 ones 02a/02b recorded,
none from plan-12 files) and `TEST_DB_PORT=54012 npm run test:db` exit 0
(5 files, 48 tests).
## 13 observability-analytics

Shipped: `src/lib/sentry-scrub.ts` (wholesale drop on compose/search/
sign-in prefixes, sensitive-key recursion, exception values reduced to
type only, frame locals dropped), `src/lib/observability.ts`
(`captureServerError` sends name/code/tags only and never reads the
thrown text), `src/lib/analytics.ts` (`trackAggregate` allowlist throw,
`countBucket` edges, hour-bucket timestamp override, cookieless PostHog
singleton with captureImmediate + flush, Sec-GPC no-op, missing-key
no-op), `src/lib/audit.ts` (`audit` append-only insert through the
caller's postgres.js client/tx or drizzle executor; pairing guard throws
in dev/test and drops silently with `observabilityCounters.auditDropped`
in production), root `sentry.server/edge/client.config.ts` +
`instrumentation.ts` (register + `captureRequestError` re-exported as
`onRequestError`), and `src/app/api/health/route.ts` (public `{ok, db}`;
detail adds `jobs.lastOkByJob` only for `?detail=jobs` plus a valid
`CRON_SECRET` bearer, timing-safe compared). Verification: 27 new unit
tests green; `TEST_DB_PORT=54013 npm run test:db` green (4 files, 42
tests, incl. health up/down/detail shapes and audit INSERT-only grants
as `app_runtime`); dev-server smoke on port 31013 against Postgres
54013: public/detail/no-secret/wrong-secret shapes exact, home 200.
Acceptance greps clean (no capture call outside analytics, no thrown-text
read in observability). Simulator untouched and still the default
provider; no tokens added.

Deviations and interpretations (smallest sound choices):

- **`instrumentation-client.ts` added at root (outside Owns).** Next 16
  loads the client config only through that file; the plan's
  `sentry.client.config.ts` alone would never execute. It is a one-line
  import of the owned config (verified in
  `node_modules/next/dist/build/create-compiler-aliases.js`: src/ then
  root resolution, so root instrumentation files work despite `src/`).
- **`sendDefaultPii` dropped from all three Sentry configs.** Pinned
  `@sentry/nextjs@11.8.0` removed the option (typecheck TS2353); PII
  sending defaults off there, and the scrubber deletes user/request
  data regardless.
- **Health route carries no segment config exports.** Cache Components
  (`cacheComponents: true`) rejects both `dynamic` and `runtime` exports
  (dev-server compile error, caught in smoke). Node is the default
  runtime and reading the request makes the handler per-request dynamic.
- **DB-down health returns 503** with the same `{ok: false, db: false}`
  body; the plan pins the shape but not the status.
- **`trackAggregate` details for plan 05:** async (awaits
  captureImmediate + flush, transport errors swallowed so a committed
  publish never fails on analytics); third options argument carries
  `{secGpc, now, client}` — producers pass `secGpcFromHeaders(headers)`
  from the request; `digest_sent` is rejected at runtime in v1;
  `countBucket` throws RangeError outside positive integers.
- **`audit` entry defaults:** `actorType` defaults to `writer` when
  `actorUserId` is present else `system`; `entityType` defaults likewise.
  Plan 03's `{actorUserId, action}` shorthand and plan 10's explicit
  entity fields both fit. Pairing scan is recursive and case-insensitive
  over `data` keys only (columns are plan 10's to fill, per the plan).
- **No `withSentryConfig` wrap of `next.config.ts`** (plan 16's file):
  manual instrumentation init works without it; source-map/debug-id
  upload arrives with 16 if it wraps the config.

`npm run check` state: typecheck, lint, and tokens green; the unit
suite is green except load-sensitive timeouts in untouched files
(`src/sim/client.test.ts` perf#14, plus compose tests at peak load)
while the parallel wave-2a workers saturate this machine (load average
5-8). Proof it is not this plan: the same sim test fails identically on
a clean worktree of base HEAD 87bc6e3 with no plan-13 files, passes
there and here with a 120 s timeout, and no failing file imports any
plan-13 module. Re-run `npm run check` on a quiet machine before merge.

Later plans must know: 05 imports `trackAggregate` and `countBucket`
from `@/lib/analytics` (no local bucket mapping) and calls
`captureServerError` from `@/lib/observability` with
`{route|job, code}` context only; 03 calls `audit(sqlOrTx, {actorUserId,
action: "set_timezone"})` inside its transaction (pass the postgres.js
client/tx, not the drizzle object, unless executor duck-typing is
wanted); 10 calls `audit` inside every hide/unhide/ban/unban/role
transaction and never `trackAggregate`; 16's promotion gates read
`/api/health` (503 + `{ok:false, db:false}` when down, detail only with
`?detail=jobs` + bearer). Env vars are read directly
(`SENTRY_DSN`, `POSTHOG_API_KEY`, `POSTHOG_HOST` default from
`src/lib/env.ts`, `CRON_SECRET`) so helpers stay safe outside request
scope; absent DSN/key means silent no-init/no-send.

## wave 2a integration

Post-merge swaps for plans 03/06/12/13 (plus 01/04 leftovers), applied on
`be/wave2a` after the four-way merge. One owner per helper now:

- **12 step 5 (`core.ts` mailer):** the lazy `turbopackIgnore` dynamic
  import and `lazyResendMailer` wrapper are deleted; `createAuthMailer`
  production branch is a static `createResendMailer()` from
  `@/lib/email/mailer`. Fake selection + the eager fake-with-production-key
  guard are unchanged.
- **03 suppressed path via 12:** `writeSuppressedMagicLog` no longer
  hand-builds the INSERT; it calls plan 12's `insertEmailLog` with the
  same dedupe shape (`magic:<hmac>:<sha256(token)>`, status `suppressed`,
  attempts 1, provider null, sent_at null) and `MAGIC_LINK_TEMPLATE_KEY`.
  `emailHmac()` now delegates to plan 12's `computeEmailHmac` +
  `resolveEmailHmacKey` (single derivation; the export stays for the
  auth integration suite). Deviation: the dev-only plain-sha256 fallback
  when `EMAIL_HMAC_KEY` is unset is gone — a missing key now throws on
  the suppressed path too, exactly as every Resend send already required
  it (plan 01 env validation makes the key mandatory in real deploys).
- **12 duplicates deleted:** `canonicalEmail` in `suppression.ts` is
  removed; the D-23 owner is plan 03's `src/lib/auth/canonical-email.ts`
  (suppression.ts re-exports it so plan-12 import sites and
  `suppression.test.ts` keep working). The local `Mailer` interface in
  `mailer.ts` is removed; the contract is imported from plan 03's
  `mailer-contract.ts` and re-exported.
- **13 audit swap:** `set-timezone.ts` direct `audit_log` INSERT replaced
  by `audit(tx, {actorUserId, action: "set_timezone", entityType:
  "writer_profile", entityId: userId, data: {}})` inside the same
  transaction (row shape unchanged; no timezone value recorded).
- **06 helpers swapped to 03:** the local `setWriterGuc` copy in
  `serialize.ts` is deleted and imported from
  `@/lib/auth/require-writer` (`withViewerTx` unchanged). The hand-rolled
  cookie parsing / token hashing / session lookup in
  `read-actions.ts` `resolveViewer` is deleted; it now uses plan 03's
  `getFreshSession()` (verified session, cookie cache bypassed) plus the
  existing `writer_profiles` re-read for pen name / claimed / read
  languages (claimed semantics unchanged: profile row present,
  status not `deleted`, pen name non-null).
- **04 follow-up (06 note):** `hashSeed` is exported from
  `src/domain/rules.ts` (sim `openFeed` and server feed rotation share
  it bit-for-bit); the mirrored copy in `feed.ts` is deleted. The sim's
  own `fake-marks.ts` copy stays (sim-owned, deleted with `src/sim`).
- **01 follow-up:** `src/db/client.ts` now wires the schema
  (`drizzle(sql, { schema })`, `StitchedSchema = typeof schema`).

Not done, deliberately: 06's EXPLAIN finding (knotted/following pages
not index-only) needs a schema decision + baseline regeneration in the
02 pattern, not an integrator swap — flagged for a 02-pattern re-run.
The two Playwright fixmes (`claim completes in the browser dialog`,
`/sign-in/continue` Referrer-Policy header) stay 14b's, as plan 03
recorded.

One integrator fix outside the swap list: `e2e/smoke.spec.ts` expected
title `/Stitched Thoughts/` but the home page ships lowercase
`stitched thoughts` (`src/app/(app)/page.tsx`) — never green as written.
Regex is now case-insensitive.

Verification (this tree, Postgres port 54020): `npm ci` clean;
`npm run check` exit 0 — typecheck + lint (zero eslint warnings) +
tokens + 1072 unit tests passed (the baseline run before the swaps had
one timing flake in `src/sim/client.test.ts` invites auto-activity,
passing isolated and in the final run; the Vite-config and jsdom-canvas
notices in vitest output are the pre-existing plan-01 tooling notices,
present identically on base HEAD);
`TEST_DB_PORT=54020 npm run test:db` green (8 files, 91 tests, run
twice: before and after the swaps). Playwright against a manual dev
server + throwaway Postgres on 54020: 4 passed, 2 skipped (the 14b
fixmes). Two environment facts the run surfaced: a hand-started
Postgres needs `CREATE ROLE app_runtime LOGIN` before migrate
(`scripts/test-db.sh` does this; migration SQL alone leaves the role
NOLOGIN — first-run symptom was every auth POST 500ing with
`role "app_runtime" is not permitted to log in` while the page still
rendered), and the passkey spec needs the `localhost` origin
(`BETTER_AUTH_URL=http://localhost:3100`), not 127.0.0.1 (WebAuthn
RP ID). No dev server or cluster left running; simulator untouched
and still the default provider.

Later plans must know: 05 imports `setWriterGuc`/`requireWriter` from
`@/lib/auth/require-writer` (06's serialize copy no longer exists);
14a registers the HTTP client against `resolveViewer`'s
`getFreshSession` path unchanged; 14b still owns the continue-page
headers entry + unfixme of the two e2e specs; anyone starting a
manual Postgres for e2e copies test-db.sh's `app_runtime LOGIN` step
and uses the localhost origin for passkey specs.

## 05 write-paths

Shipped: `src/lib/writes/{errors-map,stitch,open-thread,knot,
keep-follow,invite,block-report,read-markers,account}.ts`,
`src/data/actions.ts` (all mutation Server Actions; claim/read stay
with 03/06), and `src/app/api/me/export/route.ts`. Publish runs the
plan's exact 11-step transaction (lock -> replay -> re-checks ->
hand -> spool via `my_timezone()` -> stitch -> author link ->
counters/bucket/auto-knot -> author rows -> in-SQL fan-out + same-tx
stamp); open/knot/delete invalidate and emit aggregates post-commit
inside the action, failures reported via `captureServerError` and
never failing the committed write. Verification on throwaway
Postgres port 54105: `TEST_DB_PORT=54105 npm run test:db` green
twice (9 files, 125 tests, incl. 34 new integration cases in
`src/lib/writes/writes.integration.test.ts`, plus 16 unit cases in
`errors-map.test.ts` under `npm test`); final `npm run check`
exit 0 (typecheck + lint zero warnings + tokens + 1088 unit tests
passed) once parallel-wave load eased — the sim
`caps notifications at MAX_NOTIFICATIONS` 5s-timeout flake seen
under load reproduces identically on the clean tree and passes
isolated and in the quiet-machine full run. No dev
server started; no Postgres left running (harness-managed, port
free after). Simulator untouched and still the default provider.

Deviations and interpretations (smallest sound choices):

- **Cores take injected deps; actions are thin.** Each
  `lib/writes` core takes `WriteDeps {sql, writer{userId,
  sessionTokenHash}, now?, secGpc?, trackAggregate?,
  invalidateThreads?, invalidateWriter?}`; `data/actions.ts`
  resolves the writer via 03's `requireWriter` (recent-auth for
  delete) with the trailing-`headers?` harness convention from
  plan 03. Integration tests drive cores with seeded sessions
  (plan 06's pattern) plus one action-seam test (signed-out
  `setReadLanguages`); no signed-cookie action integration —
  cookie/session machinery is 03's tested surface.
- **U+061C checked locally.** Plan 04's `hasForbiddenControls`
  omits U+061C though the plan-05 set and DB CHECKs include it;
  `validatePublishText`/`validateOpenTitle` test for it explicitly
  (same `not-allowed` the CHECK mapping would give anyway).
- **Codes follow plan 05 over sim parity:** forbidden controls ->
  `not-allowed`, title over-cap -> `too-long` (sim: `too-long` /
  `title-too-long`). Word stitches also enforce the 400-grapheme
  backstop -> `too-long` (sim parity; DB CHECK).
- **Step-7 race via the boolean:** `insert_author_link` is
  `ON CONFLICT DO NOTHING`, so a lost concurrent-duplicate race
  returns false; the publish core throws an internal
  `ReplayConflictError`, rolls back, and re-runs the replay lookup
  in a fresh transaction (`runPublish`, max 3 attempts).
- **openThread inserts its thread row first** (placeholder
  `opener_hand_id`, set for real in the step-8 counter update)
  because `get_or_create_hand` requires the row. Seed word copies
  only when `useSeed` (Thread.seed semantics/sim parity), read
  pre-tx for (today UTC, lang). Lang overrides accept only
  `^[a-z]{2,3}$` primaries (threads CHECK), else `detectLanguage`.
- **Stamps:** `stitch_lead` = `quoteLead(text,6).text` (no
  ellipsis, plan literal); `thread_label` = title ?? opening
  words *with* cut ellipsis (features `threadLabel` semantics the
  bell expects). `quoteLead` is mirrored locally in `stitch.ts`
  (lib must not import features). `color_seq` is the
  `threadColors` rank 1..6 by first appearance over public
  stitches including the new one (= `hand_links.color_idx + 1`).
- **toggleFollow predicate** = plan 06 visibility (named stitch,
  stitch/thread not hidden, opening not hidden) + `status='active'`
  per the plan bullet; literal reading also refuses unfollowing a
  now-invisible writer. Invite on a missing thread silently voids
  (uniform response; sim throws not-found — plan wins). Report
  requires a visible (`hidden_at IS NULL`) stitch row.
- **Buckets:** only buckets in `RATE_LIMITS` are recorded —
  publish-burst attempts (publish + knot), publish-writer /
  thread-open-writer successes in-tx, invite/report attempt pairs
  pre-tx. Keep/follow/block/read-marker actions have no bucket
  row, so none is recorded.
- **Export route test** stubs plan 03's `requireRecentAuth` at the
  module seam (signed cookies are 03's surface); the route's
  200/401/403 + `no-store` mapping and the builder shape (anon via
  `my_anonymous_stitches()`, email via `my_email()`, spool via
  `my_spool()`) are exercised for real. Deletion reads `my_email()`
  before `tombstone_self()` to purge verification rows.
- **errors-map:** lock-timeout (55P03) maps to `unknown` (no plan
  code fits) and is reported; expected trigger/constraint failures
  are not reported. Acceptance greps are clean on implementation
  files; the integration test's owner-side `restricted.*` queries
  are harness asserts, same pattern as plan 06's suite.

Later plans must know: 08 — stamped rows are quote-ready exactly as
above (`knotted`/`invited` rows carry null lead/colour; `invited`
actor null unless the inviter has a named stitch in-thread).
11 — named publishes pin `current_hand_mark_id`; returned Stitch
objects carry the live mark object or null. 14a — actions match the
frozen client signatures (plus optional trailing headers for
tests); `setReadLanguages(langs[])` is positional; publish-burst
counts retries (recorded pre-tx per plan order). 17 — banned
mid-session rejection is in-tx (integration-tested); replays emit
no events and debit no spool.
## 07 search

Shipped: `src/lib/search/{search,suggest-tags,snippet,escape}.ts`
plus unit suites (25 tests) and `search.integration.test.ts` (15
cases), and the `search`/`suggestTags` "use server" wrappers in
`src/data/read-actions.ts` (07-owned exports, signatures identical
to plan 04's client methods). All groups run in one `sql.begin`
with a single transaction-local 300 ms statement budget (57014 →
empty groups); candidates from `<%` trigram word-similarity plus
escaped LIKE paths, filtered per-reader before scoring, tier-ordered
in memory via domain `tokenMatchScore`, cards via 06
`assembleFeedCards`, snippets windowed (±4 words / ±30 graphemes,
ranges recomputed on the window), `matchedStitchId` present only
for named visible matches (key absent otherwise), `rank_band`
ordering internally only. Verification on throwaway Postgres port
54107: `TEST_DB_PORT=54107 npm run test:db` green twice consecutively
(9 files, 106 tests, incl. 15 new); search unit suites green (25);
typecheck + lint + tokens clean (zero warnings from plan-07 files).
Perf on the 2k-thread fixture (15 samples after warmup, DB carrying
~4k common-word threads by then): median 13.0 ms, p95 15.9 ms,
max 16.1 ms — inside the 300 ms acceptance bound; the pathological
`x%_\` query returned empty groups well inside the budget.
Acceptance greps: exactly one `statement_timeout` set in
`src/lib/search/` (the tx helper), no `tsvector`/`searchVector`,
no GET search route (Server Actions only). Full `npm run check`
reached the test stage with typecheck/lint/tokens green; its only
failures are the pre-existing load flakes under parallel wave-2b
load (load avg ~8.75): sim perf#14, compose userEvent tests,
compose-sound stagger — none imports any plan-07 file (grep-verified),
each passes isolated with timeout headroom (210/210 across the three
files at `--testTimeout=60000`), matching the flakes plans 06/12/13
recorded on clean trees. Simulator untouched and still the default
provider; no dev server run; no Postgres left running; no new
tokens or env vars.

Deviations and interpretations (smallest sound choices):

- **One-budget scope:** postgres.js `TransactionSql` has no `begin`
  (types + runtime verified), so 06's `fetchMyHands` inside
  `assembleFeedCards` runs its own short transaction on the outer
  client (06's design; `setWriterGuc` inside it). Every search-owned
  query — writers/tags/threads candidates, filters, newest-pin
  marks, blocked hands, card fetches via `exec: tx` — shares the one
  budgeted transaction with the single timeout set. Reimplementing
  card assembly to force one transaction was rejected (plan mandates
  06's assembler).
- **Candidate recall beyond `<%`:** escaped exact-substring/prefix
  LIKE paths run alongside trigram word-similarity. The trigram index
  alone misses CJK substrings inside unspaced runs and accent-folded
  prefixes; all patterns are parameterised + escaped, and in-memory
  tier scoring drops false positives. The 200 cap applies to the
  stitch-text path as planned.
- **Tags group visible-corpus scoping:** the plan mandates reader
  visibility for `suggestTags` only; the search tags group applies
  the same rule (hidden/opening-hidden/opening-blocked/language
  filtered threads contribute no tag row), matching sim behaviour.
- **Writers visibility** is the D-46/F21 profile-existence predicate
  (≥1 named non-hidden stitch in a non-hidden thread whose opening
  is not hidden); blocks never filter the writers group. Skeleton
  equality (`pen_name_skeleton = penNameSkeleton(term)`) scores as
  the exact tier, proven by a split-pen case whose tokens score zero.
- **Thread ranking tier** is `max(best visible stitch, title, tag)`
  (sim parity) before `rank_band` desc → `last_stitch_at` desc →
  `id` asc; the plan lists the stitch tier first, and title/tag-only
  survivors need a tier to rank by. Entries also require ≥1 visible
  stitch, since the returned card is the bucket-closed visible set
  (a thread opened this minute stays invisible until it closes).
- **Rate limiting** lives in the service behind `deps.ip` (wrappers
  resolve it via plan 03's `getClientIp` from request headers;
  absent headers skip the bucket) using `search-ip` 60/min with
  `ipSubject` /64 collapsing, recorded before work; failure throws
  `rate-limited`. The attempt is recorded before the limit-clamp /
  q-cap early-outs, so empty-group short-circuits still count.
- **Caps:** q cap measured on the raw query (`q.length > 100` →
  empty groups); the <2-grapheme minimum counts the folded term and
  empties only the threads group. Snippet windows follow the plan
  text (±4 words — the sim's ±6 is not carried over).
- **Shared-DB isolation:** integration seeds (including the 2k
  fixture) set `threads.stitch_count = 8`, which excludes them from
  plan 06's open-feed candidates (`stitch_count < 8`) and so from
  the golden-parity test over the same database. Search and card
  assembly count real stitch rows, never that column. Later plans
  seeding visible threads into the shared test DB should use the
  same trick or accept golden-order interference.

Later plans must know: 14a imports `search`/`suggestTags` from
`@/data/read-actions` (landed here; `rate-limited` propagates as
`StitchedError`); 14b owns the search page `Cache-Control: private,
no-store` + `Referrer-Policy: no-referrer` headers and deleting
`?q=` writes (no GET route exists to cache); 09's `rank_band` is
read for ordering only and never serialised (recursive-scan-tested),
and `tags_daily_counts` is never read for ordering; 17 can reuse
the payload key-scan shape in `search.integration.test.ts` —
note search filters blocked-hand stitches before scoring (P4),
unlike the thread body's display filtering (D-10).
## 08 notifications-realtime

Shipped: `GET /api/poll` (the only poll route) with 30s-client-cadence
bounds only (no rate bucket, S19 limit clamp 1..100, NaN->50);
`poll-service.ts` (`getPoll` in one GUC-first transaction importing
`setWriterGuc` from `@/lib/auth/require-writer` per wave-2a
integration, `parsePollLimit`, `encodePollCursor`/`decodePollCursor`,
`pollOnce(cursor, limit = 50)` same-origin fetch throwing
`StitchedError("offline")` on non-2xx/network/malformed so 14a backs
off); `bell-payload.ts` (ports `quoteLead`/`truncateWords`,
`openingWords(text)`, `threadLabel(title, openingText)`,
`colorSeqForHand`/`handColorMap`, `toBellRow`); `your-move.ts`
(`deriveYourMoveHeads` pure, `loadYourMoveHeads(exec, …)` inside the
poll tx, `getYourMoveHeads` standalone). Minute-bucket predicate
`created_at < bucketStart` gates all four kinds, your-move heads, and
`unreadCount`; cursor is the last delivered row's (created_at, id)
tuple, tamper -> first page, held rows never skipped past. Headers
exact: `Cache-Control: private, no-cache, no-store`, `Vary: Cookie`;
signed-out -> generic 401 `{error:"signed-out"}`. Verification on
throwaway Postgres port 54108: `TEST_DB_PORT=54108 npm run test:db`
green (9 files, 101 tests, incl. 10 new poll integration cases);
`npm run check` exit 0 (1098 unit tests; Vite-config/jsdom notices
are the pre-existing plan-01 ones). No Postgres or dev server left
running; simulator untouched and still the default provider.

Deviations and interpretations (smallest sound choices):

- **Response carries both `cursor` and `nextCursor`.** The plan text
  names the field `cursor` ("last delivered row") and separately says
  "`nextCursor` present iff a further visible row exists". Both keys
  ship: `cursor` = last delivered row (null on an empty page),
  `nextCursor` = same value iff more rows exist beyond the page,
  else null. History walking uses `nextCursor`; a fresh poll uses a
  null cursor and held rows arrive at its head.
- **Colour numbering is threadColors 1..6, not FeedCard 0..5.**
  Your-move/bell colours feed the current bell's `data-thread`
  threadColors rendering, so `colorSeqForHand` returns
  `(first-appearance index % 6) + 1`. Plan 05 stamps `color_seq` from
  this port; FeedCard remains 0..5 in plan 06's projection.
- **Hidden/blocked stitched rows lose colour too.** The plan pins
  actor+lead nulling; colour is also nulled so a blocked/gone stitch
  renders the plain rule exactly like the current bell (no colour
  leak for a blocked hand's stitch).
- **Your-move own-hand resolution uses `restricted.my_hand()`.** The
  plan names `my_active_threads()`; excluding own stitches (domain
  `unseenStitches` semantics, incl. the no-marker fallback to my last
  stitch) also needs my hand per thread. Same tx, GUC first, definer
  only — no direct restricted join, no app-asserted writer id stands.
  Opening-hidden threads (seq-1 stitch hidden) drop out of your-move
  per plan 06's predicate, beyond the definer's thread-level check.
- **Auth reads a fresh session, not the 5-minute cookie cache**, so
  the stored token hash handed to the definers is exact (same choice
  as 06's `resolveViewer` post-integration). Cookie-only as specified;
  no query-string secret is accepted anywhere.
- **Unstamped `thread_label` (null) falls back at poll** to
  title ?? opening words (ports) via one batched fetch; committed
  05-stamped rows never take this path. `pollOnce` lives in
  `poll-service.ts` per the plan despite its server imports.

Later plans must know: 05 stamps `stitch_lead`/`thread_label` with
`quoteLead`/`threadLabel` and `color_seq` with `colorSeqForHand` from
`@/lib/notifications/bell-payload` (single source; verified end-to-end
by the 05-style fan-out dedupe case — double `fanout_stitch_notifications`
inserts one row per kind and poll returns each once). 10: moderation
rows pass through with actor/lead/colour forced null whatever is
stored, and are bucket-held like every kind. 14a: `pollOnce` throws
`StitchedError("offline")` (never retries for you); walk bell history
with `nextCursor`, poll fresh with a null cursor; map `BellRow` ->
domain `Notification` (`penName=actorPenName`, threadLabel/lead/
colour pass through; moderation stitchLead stays null); wipe
poll/facade caches on sign-out per S17/F22 remains your wiring.
15/17: quantisation is proven per kind incl. your-move fallback and
unread exclusion. Test-suite note for anyone adding DB suites: the
harness DB is shared — poll fixtures clean up after each test (plan
06's golden feed is polluted by leftover June threads), use distinct
hands per stitch (insert guard: never twice in a row, max 2 per
hand), and suffix profile pen names (skeletons collide across
suites, e.g. invariants' "Marrow").
## 09 jobs-seed-stats-rank

Shipped: `src/jobs/run-job.ts` (header-only timing-safe `CRON_SECRET`
check with query-secret rejection, session advisory lock on a dedicated
max:1 client, counts-only `job_runs` running->ok/failed lifecycle,
`truncateToMinute` on every stored job timestamp), `seed-words.ts`
(60 en entries copied from the sim seed values; sim day-index mapping
mirrored) + `seed.ts` (+/-2 day upsert), `stats-snapshot.ts` (500-writer
keyset chunks, event-time frozen at the UTC midnight boundary,
keptCount = keeps by others joined to named-visible-stitch existence,
`threads_stitched` = distinct visible named threads, plus
`tags_daily_counts` writes), `rank.ts` (dirty-only, sim `threadRank`
arithmetic frozen at the same boundary, `RANK_BAND_CONFIG`
deciles-nearest-rank over the whole dirty set), `cleanup-auth.ts`
(five chunked retention purges + closed-report reporter nulling +
11's `pruneHandMarkVersions`), `prune-notifications.ts` (read >12
months), `idle-expiry.ts` (report-only count, never knots), and the six
thin cron routes under `src/app/api/cron/`. Verification on throwaway
Postgres port 54109: `TEST_DB_PORT=54109 npm run test:db` green twice
(9 files, 102 tests, incl. 11 new plan-09 integration tests); jobs unit
suites 20 green; eslint on `src/jobs` + `src/app/api/cron` exit 0.
`npm run check` finally passed exit 0 (typecheck+lint+tokens green,
61 files / 1092 tests passed; only the pre-existing plan-01 Vite-config
notice in output, no eslint warnings) after several attempts that hit
only the load flakes below.
No dev server started; no Postgres left running (harness-managed).
No tokens added, no env edits. Jobs make no definer calls and carry no
caller identity, so `setWriterGuc` is deliberately not used here.

Schedule for plan 16 (`vercel.json`, all UTC; job name = route segment
= `job_runs.job` = health-detail key):

| Job | Route | Cron |
|---|---|---|
| seed | `/api/cron/seed` | `5 0 * * *` |
| stats | `/api/cron/stats` | `0 0 * * *` |
| rank | `/api/cron/rank` | `20 0 * * *` |
| cleanup-auth | `/api/cron/cleanup-auth` | `30 0 * * *` |
| prune | `/api/cron/prune` | `40 0 * * 1` |
| idle-expiry | `/api/cron/idle-expiry` | `50 0 * * 1` |

(Order within the day: stats at midnight first, then seed, rank,
cleanup-auth; the two weekly jobs Monday.)

Retention table for plan 10's privacy copy (verbatim from plan 09):

| Rows | Rule |
|---|---|
| `session` / `verification` | deleted once `expires_at` has passed |
| `email_log` | deleted when older than 30 days |
| `job_runs` | deleted when older than 90 days |
| `rate_limit_windows` | deleted once `expires_at` passes (plan 03 sets `expires_at` = window end + 48 h) |
| `reports` | `reporter_id` set NULL 90 days after a dismissed/actioned report; the row is kept; open reports untouched |
| `hand_marks` versions | deleted when older than 30 days, not any writer's current mark, and pinned by no stitch |
| `notifications` | deleted when read more than 12 months ago; unread rows kept |
| `audit_log` | never purged in v1 |
| `email_suppressions` | never deleted (must outlive the 30-day `email_log` purge) |

Deviations and interpretations (smallest sound choices):

- **`drizzle-custom/0006_plan09_job_grants.sql` added (outside Owns).**
  0004 grants `app_runtime` no DELETE on `email_log` or `job_runs`, so
  the 30/90-day purges cannot run under the runtime login as the plan
  assumes ("under 02b grants"). Two idempotent GRANT lines; the
  integrator may fold them into 0004 at the next baseline regeneration
  (D-27) and delete 0006.
- **`pruneHandMarkVersions` is loaded dynamically with an inline
  fallback.** Plan 11 has not merged on this branch, so a static import
  of `@/lib/handmarks/service` cannot typecheck here. cleanup-auth
  imports the specifier at runtime, calls the helper with its
  postgres.js `Sql` client when present (its errors propagate), and
  otherwise runs the equivalent inline purge (same 30-day /
  not-current / not-pinned predicate). Verified against be/11's
  committed `service.ts` after this branch was built: the helper takes
  `(exec?: Sql | TransactionSql, opts?: { now })`, which matches this
  call (the job's run instant is passed as `now`). Integrator, once 11
  merges: swap to a static import and delete the fallback block.
- **Rank inputs follow the plan text literally**: continuations and
  recency count all stitches before the boundary (no `hidden_at`
  filter is stated for rank, unlike stats where the plan names the 06
  predicate), and no stitch before the boundary gives recency 0 (no
  thread-creation fallback). The arithmetic itself is the sim's
  `threadRankFrom` verbatim, unit-tested incl. the exact-168h edge.
- **Skipped runs write no `job_runs` row.** A lock loser returns
  `{skipped: true}` and executes nothing; only executed invocations
  get the running->ok/failed row (acceptance's "one ok row per
  invocation day" reads naturally this way).
- **Bands are deciles of the whole dirty set of the run**, collected
  before any update (per-chunk banding would make a band depend on
  chunking). A kill mid-update leaves the remainder dirty; the rerun
  re-bands the remainder as its own set.
- **Integration isolation follows the reads/auth pattern** (unique
  ids, scoped deletes, no TRUNCATE): integration files share one DB
  in parallel workers, and my first TRUNCATE version failed other
  suites. Snapshot rows cannot be deleted (02b immutability trigger)
  and `audit_log` is append-only, so those fixture rows stay keyed by
  unique ids; "user" rows likewise stay (snapshot FK RESTRICT).
  Stats/rank assertions are scoped to fixture ids because both jobs
  are global operators over the shared DB.
- **`npm run check` flakes are pre-existing load timeouts**, proven
  the 06/13 way: `src/sim/client.test.ts` perf#14 and
  `src/features/compose/compose.test.tsx` (5s test timeouts at load
  average 7.5 from five parallel wave-2b workers) fail identically on
  a clean worktree of base HEAD 24c40bd with no plan-09 files, and no
  failing file imports any plan-09 module. Closed out by retry: a
  later `npm run check` at load average ~2.8 exited 0 (61 passed files,
  1092 passed tests, 101 skipped), so the gate is green for the
  committed be/09 tree as-is.

Later plans must know:
- 16: create `vercel.json` from the schedule table above verbatim
  (this plan does not own it). Routes are GET-only, header-bearer
  auth, 401 = wrong secret or any `secret`/`token`/`key` query param,
  200 `{skipped: true}` when the lock is held elsewhere.
- 11: `cleanup-auth` calls `pruneHandMarkVersions(sql)` with the
  postgres.js client and counts its return into `job_runs` stats as
  `handMarkVersionsPruned`; see the swap note above.
- 06/07: no job selects `rank_score`/`rank_band`/live `keep_count`
  into any payload (grep: only 06 serialize's own guard comment
  mentions them). Snapshot rows are written for every non-deleted
  writer nightly (zero rows included), `as_of` = boundary date;
  profile reads already pick the latest row at or before the query
  date, so a later fixture row wins over a job-written earlier row.
- 10: retention table above is the publishable text; `audit_log` and
  `email_suppressions` are never purged in v1, open reports keep
  their reporter indefinitely.
## 11 handmarks-share

Shipped: `src/lib/handmarks/validate.ts` (sim `validateHandMarkInput`
ported verbatim — body, constants, messages; every failure throws
`invalid-hand-mark`), `service.ts` (`HANDMARK_SETS_PER_DAY = 10`,
`clearMarkPins`, `pruneHandMarkVersions`, `insertHandMarkVersion` and
`clearHandMarkForWriter` transaction cores, `nullMarkPins`),
`actions.ts` (`"use server"` `setHandMark`/`clearHandMark` only, with
plan 03's optional trailing-headers harness seam), and
`src/lib/share/slip-payload.ts` (pure `threadSlipPayload` /
`stitchSlipPayload` / `slipByline` over domain `Thread`). Unit: 16
validator-fuzz + slip consent-scan tests. Integration
(`handmarks.integration.test.ts`, real magic-link sign-in + claim,
owner-seeded pin rows): set v1 UUID/random repoint, redo v2 keeps the
v1 pin, invalid-mark and signed-out actions, 10 sets then
`rate-limited` on the 11th, service-core clear with exact sorted
invalidation list, action clear and `setHandMark(null)` both
retroactive, `clearMarkPins` bare + tx forms, prune (31-day plain
deleted; pinned/current/exactly-30-day/recent kept), anonymous-with-
mark CHECK `23514`. Verification on throwaway Postgres port 54111:
`TEST_DB_PORT=54111 npm run test:db` green twice consecutively
(9 files, 100 tests); `npm run check` exit 0 (1088 unit tests; the
Vite-config and jsdom notices are the pre-existing plan-01 ones).
No `src/app/api/share/**` route (R4); no bucket; simulator untouched
and still the default provider; no server or cluster left running.

Deviations and interpretations (smallest sound choices):

- **Writer clear nulls pins of every version the writer pinned.**
  The plan's "this mark's version rows" is read as the writer's mark
  identity: HAND-MARK.md's deletion "removes it everywhere … past
  stitches keep nothing" and sim parity require nulling v1 pins too,
  not only the current row's. The current version row alone is kept
  as the tombstone (`deleted_at` + `strokes = NULL`); the writer's
  other version rows are hard-deleted once unpinned (after nulling,
  all of them are). `clearMarkPins(markId)` stays single-mark for
  the steward seam.
- **Publish pinning is seeded, not executed.** Plan 05 is parallel
  in wave 2b and not in this tree, so integration seeds the exact
  pin row publish writes and asserts pin rows only (the plan's own
  wording). 05 must pin `writer_profiles.current_hand_mark_id` at
  publish; nothing here rewrites pins on redo.
- **Daily cap counts today's version rows (UTC).** Rows are the only
  set record; the writer row is `FOR UPDATE`-locked in the set
  transaction so the count + `max(version)+1` race is closed.
  Accepted residual: a clear hard-deletes rows and lowers the
  count, so set/clear cycling can exceed 10 sets/day (each cycle
  destroys the writer's own marks). Flagged for 17; a watermark
  needs a new store if that ever matters.
- **`clearMarkPins(markId, exec?)` / `pruneHandMarkVersions(exec?,
  {now?})`.** The plan states `clearMarkPins(markId)` and
  `pruneHandMarkVersions(db)`; both accept an optional executor
  (bare forms run their own transaction / the env client), so plan
  10 can hide atomically inside its transaction and plan 09 can
  call prune globally. Bare `clearMarkPins` sets no GUC: no definer
  or RLS table is on its path and the stitch guard permits
  `hand_mark_id` nulling (probe-verified by the suite); actions set
  the GUC first per D-04. Prune cutoff is strict (`created_at <
  cutoff`), so an exactly-30-day row survives.
- **Set also invalidates the writer.** The plan lists invalidation
  only for clear; set additionally calls `invalidateWriter(penName)`
  post-commit (the `/me` current specimen changes; harmless no-op
  in tests). `writer_profiles.updated_at` is never written (no
  grant — the set-timezone precedent).
- **Slip payload shapes.** Thread: `{kind, heading, threadRef,
  entries: [{words, byline|null}]}`; stitch: `{kind, stitchRef,
  words, byline|null}` — no position/total fields (the plan's
  no-counts rule; the "stitch N of M" caption stays client-derived),
  no colour anywhere. Heading mirrors `cardHeading` (trimmed title,
  else first six opening words + ellipsis). `words` is the stitch
  text verbatim as authored; anonymous `byline` is null by signature
  gate, so crafted pen names on anonymous stitches cannot leak.

Later plans must know: 10 — call `clearMarkPins(markId, tx?)`, then
`invalidateThreads(returnedIds)` post-commit; the nulling works even
when the mark already carries `deleted_at`, and loaders excluding
`deleted_at` marks (06) remain belt-and-braces. 09 —
`pruneHandMarkVersions(sqlOrTx?, {now?})` returns the deleted count
and is safe as a global sweep inside `cleanup-auth`. 05 — pin
`current_hand_mark_id` at publish; redo is a new row (version
max+1 under the profile lock), never a pin rewrite. 14b — import
`setHandMark`/`clearHandMark` from `@/lib/handmarks/actions` and the
slip builders from `@/lib/share/slip-payload` (pure, client-safe);
errors to map are `invalid-hand-mark` and `rate-limited` only. 17 —
the set/clear cap-cycle residual above.

## wave 2b integration

Post-merge swaps for plans 05/07/08/09/11, applied on `be/wave2b`
after the five-way merge. One owner per helper now:

- **05 quote stamps -> 08 bell-payload (single source, plan 08
  §Owns):** the local `truncateWordsLocal`/`quoteLeadText`/
  `threadLabelText` mirror in `stitch.ts` is deleted; publish, knot
  and invite stamp with `quoteLead`/`threadLabel`/`colorSeqForHand`
  from `@/lib/notifications/bell-payload` (invite/knot no longer
  import the label helper from `./stitch`). Semantic note: a cut
  opening label is now the raw truncateWords cut + `"..."` exactly
  as `features/reading/format.ts` and the sim derive it (the mirror
  folded whitespace and stripped the trailing stop first); leads
  and colours are unchanged. Colour input list is unchanged (all
  hands in seq order; `% THREAD_COLORS` semantics preserved).
- **05 U+061C -> domain:** `cp === 0x061c` added to
  `hasForbiddenControls` in `src/domain/script-limits.ts` (matching
  the DB CHECK set); the two local `includes("\u061c")` checks in
  `validatePublishText`/`validateOpenTitle` are deleted (same
  `not-allowed` code). The sim, which shares the helper, now also
  rejects U+061C — sim/server parity with the CHECKs.
- **09 prune fallback -> static import:** `cleanup-auth.ts` dynamic
  `turbopackIgnore` loader and inline purge fallback deleted;
  `pruneHandMarkVersions(sql, { now })` imported statically from
  `@/lib/handmarks/service` (11's one-statement sweep; errors
  propagate and fail the job visibly, as before).
- **08 fan-out integration test (real 05 publish):** new poll
  integration case drives `openThreadCore`/`addStitchCore` end to
  end — named reply stamps (actor pen name, lead, label, colour
  2), a third writer's anonymous reply (actor null, colour 3), and
  a same-`clientMutationId` replay adding no second notice — then
  polls the stamped rows back. (Anon reply must be a new hand: one
  hand keeps one signature per thread.)
- **11 publish-pins test (real 05 publish):** the first handmark
  integration case no longer seeds the pin row; it publishes named
  threads via `openThreadCore` (v1 pins at publish, redo v2 leaves
  the v1 pin, next publish pins v2) and cleans its threads up.
  Clear/prune cases still seed pins (other writers' marks).
- **09 profile-parity test:** new jobs integration case runs the
  stats job, then reads the writer back through plan 06's
  `getWriterProfilePage`; `publicStats` equals the frozen snapshot
  verbatim (`threadsStitched 1, keptCount 2, asOf 2026-01-02`).

Already wired correctly at merge (verified, no change): 05 cores
default to plan 06's `invalidateThreads`/`invalidateWriter` and
plan 13's `trackAggregate`/`countBucket` post-commit (publish/knot/
delete only, per plan 05); 07's `search`/`suggestTags` exports already
sit in `read-actions.ts` on 06's `resolveViewer`; 11's actions
invalidate post-commit; 08's poll already imports `setWriterGuc`
from plan 03.

Shared-DB isolation fixes the merged 13-file suite needed (none of
these suites coexisted before): poll cleanup keeps `"user"` rows
(deleting them raced plan 09's global stats INSERT into an FK
violation); poll/handmark seeded threads carry `stitch_count = 8`
(plan 07 pattern; poll and jobs count stitch rows, never the
column); jobs fixtures carry `word_count = 500` (the cap) instead —
`stitch_count = 8` trips the `thread_tags` freeze guard
(`OLD.stitch_count > 0`, drizzle-custom/0003) on reset deletes,
while the golden candidate filter excludes `word_count >= cap`;
the fan-out test publishes after golden's bucket start
(2026-06-10T12:00Z) so its thread is never a golden candidate.
Golden failure was bisected pair-by-pair (reads alone green,
reads+jobs red) before the jobs fix.

Not done, deliberately: `drizzle-custom/0006_plan09_job_grants.sql`
stays (fold into 0004 at the next baseline regeneration, D-27 — no
schema change in this wave; `check:migrations` green with it).

Verification (this tree): `npm ci` clean; `npm run check` exit 0
(typecheck + lint zero eslint warnings + tokens + 1175 unit tests;
the Vite-config notice in vitest output is the pre-existing
plan-01 tooling notice, identical on base);
`TEST_DB_PORT=54021 npm run test:db` green twice (13 files, 172
tests); `npm run check:migrations` ok (one baseline);
no-env production build
`env -i HOME=$HOME PATH=$PATH NODE_ENV=production npx next build`
exit 0 — the simulator-default tree builds with no backend env
(Better Auth logs its default-secret notice during page-data
collection; non-fatal, pre-existing plan-03 eager init);
Playwright against a manual dev server + throwaway Postgres on
54021: 4 passed, 2 skipped (the 14b fixmes). No server, cluster or
outbox left running; simulator untouched and still the default
provider.

Later plans must know: 10 — stamps live only in bell-payload
(`quoteLead`/`threadLabel`/`colorSeqForHand`); `cleanup-auth`
calls plan 11's prune statically. 14a — real-publish fan-out ->
poll is proven quote-ready incl. replay dedupe; poll history
walks `nextCursor` as shipped. 16 — fold 0006's two GRANTs into
0004 at baseline regeneration and delete 0006. 17 — shared-DB
isolation patterns above (stitch_count=8 except where the tag
freeze guard reads the column — there use word_count at cap;
never delete `"user"` rows other suites' global jobs read).

## 10 moderation-safety-stewards

Shipped: `src/lib/moderation/queue.ts` (grouped open-report queue;
weights 0/1/2/3 by reporter account-age bucket `0-7d|8-30d|31-365d|
365d+`, tiers `new` at weight 0, `established` ≤2, `trusted` ≥3 —
a Sybil burst of new accounts weights 0 and stays `new` below one
established report; steward DTO is exactly the seven plan fields),
`actions.ts` cores (`hideStitch`, `hideThread`, `hideHandMark`,
`dismissReports`, owner-only `unhideStitch`/`unhideThread`/
`banWriter`/`unbanWriter`/`setWriterRole`, `getReportReporters`),
`reveal-client.ts` (`revealWriter` on its own moderator pool,
`validateRevealReason`, SQLSTATE mapping, founder alert via plan
12 mailer post-commit), `safety-content.ts` (incl. the v1
`REPORT_REASON_CODES = ["unspecified"]` list) and
`legal-content.ts` (subprocessors/regions verbatim, plan 09
retention table, D-47 disclosures), the public
`/safety` `/privacy` `/terms` pages, and the steward/owner-gated
`/admin/moderation` queue page + client (tiers/buckets only,
stewards-cannot-reveal notice, reason required to enable
hide/dismiss, owner-only reporter view). Verification:
`npm ci` clean; `npm run check` exit 0 (typecheck + lint zero
warnings + tokens + 1195 unit tests, incl. 20 new plan-10 unit
tests); `TEST_DB_PORT=54210 npm run test:db` green twice
consecutively (14 files, 189 tests, incl. 17 new moderation
integration cases run as `app_moderator` via SET LOCAL ROLE);
Playwright `e2e/10-moderation/moderation.spec.ts` 4 passed
against a manual dev server + throwaway Postgres on 54210 with a
real `app_moderator` LOGIN (hide exercised end-to-end through
Server Action → moderator pool → DB asserts); no-env production
build exit 0 (`/safety` `/privacy` `/terms` static). No server or
cluster left running; simulator untouched and still the default
provider; no tokens or env vars added. Acceptance grep: the
`MODERATOR_DATABASE_URL` literal appears only in
`reveal-client.ts` (plus plan 01's frozen `env.ts` declaration);
`actions.ts` imports the pool factory from there and holds its
own separate `max: 1` pool.

Deviations and interpretations (smallest sound choices):

- **`actions.ts` holds deps-first cores; the admin page binds them
  as Server Actions** (plan 05's cores/wrappers split) because
  Owns has no wrapper file and a `"use server"` file cannot export
  the unit-testable cores. Each inline action re-resolves the
  writer via `requireWriter` per call; role checks are layered
  (app pre-check before any DB touch, definer re-check in SQL for
  `set_writer_status`/`set_writer_role`/`notify_writer_of_hide`).
- **`hideHandMark` runs two transactions.** The moderator tx sets
  `hand_marks.deleted_at` + reports + `moderation_actions` + audit
  (plan order), then plan 11's `clearMarkPins` nulls pins under
  the runtime login post-commit: 02b's grant matrix gives
  `app_moderator` no `UPDATE(hand_mark_id)`, so one shared tx
  cannot execute under the moderator login. Loaders exclude
  `deleted_at` marks in between (11's belt-and-braces), so no
  reader sees a pin to a hidden mark.
- **Hide actions the target's open reports** (`status='actioned'`,
  minute `decided_at`) in the hide tx, and `dismissReports` sets
  `dismissed` — the plan names the dismiss half explicitly; the
  hide half is the reading that keeps decided reports aging under
  plan 09's 90-day reporter-link purge and the queue honest.
- **`unhideStitch` on the opening stitch also clears
  `threads.hidden_at`** (the pair opening-hide set together), and
  `unhideThread` clears both columns; each writes only its own
  `moderation_actions` action per the CHECK shape.
- **Ban/unban/unhide write `moderation_actions` + audit only, no
  notification** — D-31's "same audit pattern" is the binding half;
  no definer exists to notify for these, and none was invented.
- **`src/proxy.ts` added (outside Owns)** for the admin
  `Cache-Control: private, no-store` stamp: response headers are
  read-only from Server Components in Next 16. Verified live:
  the framework then forces `Cache-Control: no-store` on this
  dynamic page (stricter than the pair), so the Playwright spec
  asserts that security property. 14b may fold this into
  `next.config.ts` headers and delete the proxy. No
  `force-dynamic` either (Cache Components rejects the export,
  plan 13 finding); the page is dynamic via `headers()` inside a
  `Suspense` boundary — without the boundary the client tree
  never hydrates (found by e2e probe; sign-in page pattern).
- **Reveal has no UI control in v1** (the plan's queue UI spec
  carries only the stewards-cannot-reveal notice): `revealWriter`
  takes an explicit caller `{userId, sessionTokenHash, role}`,
  so a future owner console wires `requireWriter` into it. Same
  for `banWriter`/`unbanWriter`/`setWriterRole`/`unhide*`/
  `hideThread`/`hideHandMark` cores: API-complete, no buttons
  beyond hide/dismiss/reporters in the shipped queue client.
- **Cap test tops today up to 5 with owner-seeded audit rows.**
  The audit table is immutable and the cap is global; the
  invariants suite shares this database and inserts its own
  reveal row. Seeded cap 5 + today-count manipulation is the
  only literal way to reach "the 6th reveal is denied" — see the
  17 note below.
- **Playwright adaptations:** the thread page is still
  sim-backed until 14a, so the hidden state is asserted in the DB
  plus queue-row disappearance (thread-body visibility is 06's
  tested predicate). The dev server must be reached as
  `http://localhost:<port>`, not `127.0.0.1`: Turbopack's HMR
  websocket upgrade is rejected from the 127.0.0.1 origin
  (`ERR_INVALID_HTTP_RESPONSE`) and hydration silently never
  happens. Manual-server env must also carry
  `DATABASE_MIGRATION_URL` (spec seeding) and a real
  `app_moderator` LOGIN + `MODERATOR_DATABASE_URL`.

Later plans must know:
- 14a/14b: `/safety` `/privacy` `/terms` are live static pages but
  **nothing links to them yet** (AppHeader/footer live in
  `src/features/*`, 14b's surface); the admin queue page is a
  DB-backed server component outside the facade, with Server
  Action props passed to `queue-client.tsx`. Legal-request
  contact line in `legal-content.ts` is a founder-step placeholder
  for counsel's final text (README step 9).
- 14b: `src/proxy.ts` (matcher `/admin/:path*`) may be folded into
  the `next.config.ts` headers edit; the admin page is the
  `force-dynamic` equivalent you already plan for search — use
  the Suspense pattern from the sign-in/admin pages, or the
  client tree silently never hydrates.
- 16: `src/proxy.ts` exists at the repo root of `src/`; the
  no-env production build was verified with it in place.
- 17: shared-DB reveal interference — the daily cap counts every
  suite's audit rows today, and plan 10's cap fixture tops today
  to 5 with immutable rows; keep reveal suites' cap assertions
  count-relative. E2E sign-in cohort cap is 5 signups/day/IP
  (`cohort-signup-ip`): e2e specs sharing one IP + one DB must
  budget magic-link sign-ins or clear `rate_limit_windows` rows
  as the owner. Manual dev-server Playwright must use the
  `localhost` origin (above) or client JS never hydrates.
## 15 product-gates

Shipped: `src/features/gates/{write-first,sound-offer,script-meter,
gates.test}.tsx` (17 gate tests), the sound provider flip in
`src/ui/sound/provider.tsx` + `provider.test.tsx` (9 tests), and
`e2e/15-gates/write-first.spec.ts`. `sound-toggle.tsx` needed no
change (it cycles through the provider, so the off default and
per-account persistence apply unchanged). Verification:
`npm run check` exit 0 (typecheck + lint zero warnings + tokens +
1194 unit tests; the Vite-config/jsdom notices are the pre-existing
plan-01 ones); no-env production build (`env -i ... npx next build`)
exit 0; Playwright spec 2 passed + 3 fixme-skipped via
`PLAYWRIGHT_BASE_URL=http://localhost:3100` against a manual dev
server (see deviation below). No Postgres needed (plan defines no
db tests; port 54215 unused), no server left running, simulator
untouched and still the default provider.

Deviations and interpretations (smallest sound choices):

- **Sign-in gate seam is a local carrier until 14a lands.** 14a's
  `@/data/provider` value + `useSignInGate` do not exist yet, and
  that file is not owned here, so `write-first.tsx` carries a local
  `SignInGateContext`/`useSignInGate` typed by 04's imported
  `SignInGateContextValue` (never redefined; default resolves
  `"abandoned"` with no opener). 14a swap: delete the local context,
  import the hook from `@/data/provider`, point `gates.test.tsx`
  injection at 14a's provider. Same class as 06/09's local helpers.
- **`draftStore.transferSignedOutDraft` does not exist yet (14a).**
  The claimed path calls one local `transferHeldDraft` body — the
  single swap point: pre-14a it re-saves the held draft under the
  claimed identity (correct resting state for sim/fake partitions);
  14a replaces the body with the draft-store transfer. Exact props
  for 14b are in the `write-first.tsx` header comment:
  `held={{draft, clientMutationId}}` + `onPublishReady(held)`, the
  wrapped button carries no publish onClick of its own, and the
  mutation id is minted once per attempt sequence and reused on
  resume (never re-minted). The gate reads fresh `me` via
  `client.getSnapshot()` at tap time.
- **Sound identity reset is an `accountId` prop, not a subscription.**
  `SoundProvider` subscribing to `me.id` itself would throw outside
  `StitchedProvider` and break isolated mounts (kit/tests rely on
  the bare mount), and `providers.tsx` is 14a's file. The provider
  takes optional `accountId` (omitted = signed-out partition, so
  every existing mount compiles unchanged); changing it mutes,
  re-resolves the key, and resets. 14a must pass the live `me.id`
  from `providers.tsx` for the real app to partition per account —
  until then the app uses the signed-out partition (correct for
  signed-out; a signed-in writer's choice would land there). Keys:
  `st-sound:signed-out` or `st-sound:<sha256(me.id)>` (FNV fallback
  only where `crypto.subtle` is absent; partition key, never a
  credential). The legacy bare `st-sound` value is not migrated —
  unset per-account means off (D-18). The third setting's stored
  literal stays `music` (the existing `SoundSetting`/`isSoundSetting`
  vocabulary), not the plan text's `sounds+music` spelling.
  `SoundApi` gained optional `accountId`/`storageKey`/
  `hasExplicitSetting` so `src/test/fake-sound.tsx` stays valid.
  No `AudioContext` is built while off: the engine still constructs
  on mount so gesture capture survives, but `unlock()` stays blocked
  (asserted via `FakeAudioContext.instances === 0` after gesture +
  play).
- **`ScriptMeter` remaining is after this draft.** Pool remaining
  uses the plan formula (`LIMITS[unit].spool - spoolByUnit[unit]`,
  never `wordsUsedToday` for char); the displayed remainder subtracts
  the current draft's units, preserving the existing `WordCounts`
  line it replaces. Danger (`text-danger`) only when over the stitch
  limit, per plan. Signed-out shows the full pool.
- **`src/features/me/app-header.test.tsx` edited (outside Owns).**
  Two assertions encoded the superseded sounds-on default (account
  menu cycle + toggle name). Minimal adaptation to the off default;
  14b owns the file at merge. No other outside-Owns edits.
- **Playwright needs the localhost origin.** Next dev blocks
  cross-origin dev resources from `127.0.0.1` (the config default),
  leaving the shell unhydrated — reproduced identically on the
  clean tree, so not a plan-15 regression. Spec header documents
  `PLAYWRIGHT_BASE_URL=http://localhost:3100` (plan 03's recorded
  fact). Acceptance flows are `test.fixme` until 14b mounts the
  gates (plan 03's fixme precedent); demo-wiring silent/turn-on
  tests run green now.

Later plans must know: 14a — (1) swap the gate hook import +
`transferHeldDraft` body + test injection (above); (2) pass live
`me.id` as `SoundProvider accountId` in `providers.tsx` (a small
bridge inside `StitchedProvider`, since the provider component
itself creates the client). 14b — mounting contract is the header
comment in `src/features/gates/write-first.tsx`; `<SoundOffer>`
mounts on `/me` + first-publish surface; `<ScriptMeter text>`
replaces `WordCounts`; unfixme the three acceptance specs and
verify composer selectors. 17 — fresh-profile silence evidence:
unit (`FakeAudioContext.instances === 0`) + e2e `__audioContexts`
counter; per-account keys are `st-sound:<sha256>` (assert no raw
account id / pen name in storage keys). Docs follow-up for the
founder (out of scope here): `docs/SOUND.md` still describes the
sounds-on default D-18 reversed.
## 16 deployment-previews

Shipped: `vercel.json` (09 schedules verbatim, `iad1`, cron
`maxDuration` 60); `.github/workflows/deploy-preview.yml`
(script-tests + preview lifecycle with CI-only migrate/assert/
seed and runtime-only deploy env, PR-close delete, weekly sweep)
and `promote.yml` (build → owner migrate → atomic promote →
`/api/health` gate with 36 h job freshness; dispatch rollback);
`scripts/neon-branch-create.sh`, `neon-branch-delete.sh`,
`preview-migrate.sh`, `weekly-branch-sweep.sh`,
`assert-no-prod-rows.ts`, `seed-fixtures.ts`, `restore-drill.ts`;
`docs/DEPLOY.md` (preview lifecycle, migrate-then-promote,
rollback-with-reset, PITR replay, rotation, legal + retention,
settings log); 0006 folded into 0004 (DELETE on `email_log`/
`job_runs` for `app_runtime`) and deleted. Chosen path (plan
Step 3): GitHub workflows + Vercel CLI, no Vercel Git integration.
Verification on throwaway Postgres port 54216: fresh migrate
applies 0001–0005 with both DELETE grants true
(`has_table_privilege`); assert empty → exit 0, seeded fake prod
row → exit 1 naming tables; seed-fixtures opt-in refusal,
confirm-host flow, production-host refusal, idempotent re-run;
restore-drill local preflight green (export excludes a held
tombstone, assert-before-replay fails, replay + assert pass all
20 checks); sweep dry-run/apply against a mock `curl` (only
stale preview + expired drill branches deleted); workflow env
audit passes and catches an injected forbidden name (probe on a
copy); health-gate inline script probed fresh/stale/empty (0/1/0);
`vercel.json` schedules diff MATCH09 against 09's table;
`npm run check` exit 0 (1175 tests, lint zero warnings);
`npm run check:migrations` ok; script tests 12 green
(`npx vitest run --config scripts/vitest.config.ts`);
`TEST_DB_PORT=54216 npm run test:db` green twice consecutively
(13 files, 172 tests) after one first-run single failure whose
log was overwritten on the capturing rerun (no test pins the old
grant shape — grep-verified; treated as the known load flake);
no-env production build exit 0. No Postgres or dev server left
running (port 54216 free).

Deviations and interpretations (smallest sound choices):

- **REST API via `curl`, not the `neon` CLI.** Scripts call
  `api.neon.tech/api/v2` (branches CRUD + `connection_uri`) with
  `NEON_API_TOKEN`/`NEON_PROJECT_ID` from env, so no `neonctl`
  install is needed in CI. The sweep test mocks `curl` on PATH
  where the plan text anticipated a mock `neon` CLI.
- **Lifecycle labels are branch-name prefixes** (`preview-pr-<n>`,
  `restore-drill-*`): Neon branches expose no label field via
  API. Delete/sweep refuse protected names and the
  template/production branch ids (exit 2).
- **Extra files beyond the strict Owns list:**
  `scripts/vitest.config.ts` plus three colocated script tests.
  The unit vitest include is `src/**` only, so script tests need
  their own config; the preview workflow's `script-tests` job
  runs them on every PR. `scripts/*.ts` use relative imports
  (`../src/...`) so both tsx and that vitest config resolve them.
- **Sweep schedule lives in `deploy-preview.yml`** (only two
  workflow files are owned), gated to `schedule` events, Mondays
  03:17 UTC. Dry-run is the default until the founder sets repo
  variable `SWEEP_APPLY=1` after reading dry-run logs. Fork PRs
  get no preview branch (job condition on head repo): their code
  must never reach the Neon token or a branch owner URL.
- **Assert+seed run only when the branch was just created.**
  A synchronize re-run reuses the seeded branch, where the
  zero-rows assert would fail by construction; migrate still
  runs every time (idempotent). Preview runtime env is injected
  by CI (the branch URL is dynamic) while production env stays
  in the Vercel dashboard — stated in DEPLOY.md.
- **`seed-fixtures` stitch inserts use `NOT EXISTS` guards.**
  Probed failure: the stitch insert guard fires BEFORE INSERT,
  ahead of `ON CONFLICT`, so a re-run died on "twice in a row".
  Production refusal is layered: exact production host/URL env
  match, a production-looking host pattern backstop,
  `SEED_FIXTURES=1` opt-in, and `SEED_FIXTURES_CONFIRM_HOST`
  equal to the target hostname. Fixture rows are inserted as
  owner including `restricted.hand_links`/`author_links` so
  previews are internally consistent; fixture accounts carry no
  login rows.
- **Replay details:** suppression rows insert with reason
  `bounce` (the 02a CHECK allows only `bounce`/`complaint` for a
  non-deliverable scrubbed address); hand-link deletion and
  `actor_pen_name` nulling mirror plan 05 (the plan list says
  "mirrors `tombstone_self()`"); marks are erased in place
  (`strokes` NULL + `deleted_at`) per plan 16's text, where live
  deletion (05) hard-deletes the rows. Step zero deletes
  `session` + `verification` globally before the per-writer
  loop; the whole replay is one transaction and a missing
  tombstone aborts it.
- **Health gate first-deploy grace:** empty job detail warns
  instead of failing (a strict 36 h rule would fail the first
  ever promotion); recorded stale jobs and a down database fail.
  Stale-cutoff arithmetic was probed live (fresh 0, stale 1,
  empty 0) before shipping.
- **`vercel build` locally unavailable:** `project_settings_required`
  (no founder link — account work is out of scope for workers).
  The CLI parsed `vercel.json` without a schema complaint before
  the settings check. Build evidence is the green no-env
  `next build` plus the MATCH09 schedule diff.

Explicitly blocked on founder accounts (acceptance, partial):
no real preview cycle (create → CI migrate → assert → seed →
`/api/health` smoke → delete) and no real Neon PITR drill were
run — this worker env holds no Neon/Vercel tokens, and account
work is founder-only. Every local equivalent above was exercised
against throwaway Postgres 54216. Manual steps left for the
founder are enumerated in DEPLOY.md (prerequisites, CI secret
inventory, preview lifecycle, PITR section); the real PITR drill
is scheduled into plan 17's window and recorded there, not
passed here (S15).

Later plans must know: 17 — run the real Neon PITR drill per
DEPLOY.md (export encrypted with age, `restore-drill-*` branch,
replay, assert, traffic only after assert passes) and record it
in your report; script tests run via
`npx vitest run --config scripts/vitest.config.ts`. 14b —
preview smoke is your suite by URL:
`PLAYWRIGHT_BASE_URL=<preview-url> npx playwright test`.
10 — retention table and legal runbook live in DEPLOY.md;
`audit_log`/report-row counsel values are fill-in rows in the
settings log. Founder — set the CI secrets in DEPLOY.md's
inventory, recreate `schema-template` at every baseline
regeneration, review sweep dry-runs before `SWEEP_APPLY=1`, and
confirm `NEON_OWNER_ROLE_NAME` matches the Neon owner role
(default `neondb_owner`). Simulator untouched and still the
default provider; a no-env production build still succeeds.

## wave 3 integration

Post-merge audit for plans 10/15/16 on `be/wave3` (merges of
895ccbf, 6141737, 17d1e55). Verdict: no cross-plan stub or local
copy survived the merges that this wave can swap — every recorded
swap either landed inside its own plan branch or points at 14a/
14b/17/founder work that does not exist yet. Detail:

- **10 -> 11 (`clearMarkPins`):** already a static import
  (`actions.ts`); the two-transaction form stands and is the only
  form the 02b grant matrix allows (`app_moderator` holds no
  `UPDATE(hand_mark_id)`, so the moderator tx sets `deleted_at`
  and plan 11's `clearMarkPins(markId, tx)` nulls pins under the
  runtime login post-commit; loaders exclude `deleted_at` marks
  in between). The merged integration case and the Playwright
  hide flow both pass against it — no change.
- **10 -> 12/13/06/08:** no local copies to swap. `reveal-client.ts`
  imports plan 12's `createResendMailer` statically and the
  `Mailer` type from plan 03's contract; moderation actions call
  plan 13's `audit(tx, ...)`, plan 06's invalidate defaults, and
  plan 08's `threadLabel` (wave-2b single source). The
  `MODERATOR_DATABASE_URL` literal still appears only in
  `reveal-client.ts` plus plan 01's `env.ts` declaration. Plan
  10's `RETENTION_ROWS` match plan 09's table verbatim (content
  tests pin the numbers); plan 16's DEPLOY.md retention table
  carries the same numbers for the rows it lists.
- **15 -> 14a swaps: deliberately NOT applied.** The local
  `SignInGateContext` carrier, the `transferHeldDraft` body, and
  the `SoundProvider accountId` wiring in `src/app/providers.tsx`
  all swap against 14a's `@/data/provider` value + draft store,
  which do not exist yet (14a is wave 4). Applying them now is
  impossible without building 14a; they remain 14a's, exactly as
  plan 15 recorded. Gates compile against 04's imported
  `SignInGateContextValue` and the merged suites pass as-is.
- **16 baseline fold: already done by plan 16.** 0006's two
  DELETE grants (`email_log`, `job_runs` for `app_runtime`) are
  folded into `drizzle-custom/0004_app_runtime_role.sql` and
  0006 is deleted; no `drizzle/` baseline regeneration was
  needed (custom-SQL fold only, D-27). Verified below against
  fresh clusters applying 0001-0005.
- **`src/proxy.ts` (plan 10, outside Owns) retained** for the
  admin no-store stamp; folding it into `next.config.ts` headers
  stays 14b's recorded option. The no-env build registers it as
  the Proxy middleware with no conflict against plan 16's
  `vercel.json`.
- One integrator edit: `e2e/10-moderation/moderation.spec.ts`
  header corrected to the localhost origin (its own build-notes
  deviation; the 127.0.0.1 instruction left client JS
  unhydrated). Comment only.

Verification (this tree): `npm ci` clean; `npm run
check:migrations` ok (one baseline, `0000_gray_blade.sql`);
plan-16 script tests 12 green (`npx vitest run --config
scripts/vitest.config.ts`); `npm run check` exit 0 (typecheck +
lint zero warnings + tokens + 1214 unit tests passed, 188
skipped; the Vite-config and jsdom-canvas notices are the
pre-existing plan-01 tooling notices, identical on base);
`TEST_DB_PORT=54022 npm run test:db` green twice consecutively
(14 files, 189 tests, incl. plan 10's 17 moderation cases — the
shared-DB reveal-cap interference plan 10 flagged for 17 did
not fire in either run); no-env production build
`env -i HOME=$HOME PATH=$PATH NODE_ENV=production npx next
build` exit 0 (`/safety` `/privacy` `/terms` static, admin
partial-prerender behind the proxy; the Better Auth
default-secret notice during page-data collection is
non-fatal and pre-existing since plan 03); Playwright 10
passed, 5 skipped (the two plan-03 and three plan-15 fixmes
awaiting 14b) against a manual dev server + throwaway Postgres
on 54022 with a real `app_moderator` LOGIN. No server or
cluster left running (ports 3100/54022 free); simulator
untouched and still the default provider.

Later plans must know: 14a — plan 15's three swaps are still
yours verbatim (gate hook import, `transferHeldDraft` body ->
draft-store transfer, `SoundProvider accountId` bridge in
`providers.tsx`). 14b — nothing links to `/safety` `/privacy`
`/terms` yet; `src/proxy.ts` fold is optional; unfixme the five
Playwright specs. 17 — keep reveal cap assertions
count-relative (plan 10's note stands; merged suite green twice
here), budget e2e magic-link sign-ins under the 5/day/IP cohort
cap, use the localhost origin for manual servers (plan 03's
claim-flow spec header still says 127.0.0.1 — stale), and run
the real Neon PITR drill + real preview cycle per DEPLOY.md
(still founder-account-blocked, not passed here). Founder — CI
secret inventory and sweep dry-run review per DEPLOY.md; no
baseline regeneration happened this wave, so no
`schema-template` recreate is owed.

## 14a ui-http-client

Shipped: `src/data/http-client.ts` (`makeHttpClient()` + injectable
`HttpTransport`, `HttpStitchedClient` with `start`/`dispose`,
surface subscriptions, `publicStatsByPenName`, your-move/unread
accessors), `src/data/draft-store.ts` (IndexedDB `st-drafts`
partitioned by SHA-256 account hash, per-key queues,
`transferSignedOutDraft`, `wipeExcept`, in-memory seam store),
`src/data/provider.tsx` (`SignInGateContextValue` context +
`useSignInGate`, paged hooks `useFeedPage`/`useThread`/
`useProfilePage`/`useNotificationsPage` keyed by account identity),
`src/app/providers.tsx` (provider selection, demo banner, sound
account bridge), the HTTP arm in the conformance suite (both arms,
43 tests), unit suites for all three files, `e2e/14a` (3 tests),
the `AGENTS.md` sim-paragraph amendment, and plan 15's three swaps
(gate hook import + `transferHeldDraft` via the draft store,
`SoundProvider accountId` bridge; `gates.test.tsx` injection now
imports `SignInGateProvider` from `@/data/provider`). Verification:
`npm run check` exit 0 (1254 tests); `TEST_DB_PORT=54014 npm run
test:db` green (14 files, 189 tests); Playwright `e2e/14a` 3 passed
against local Postgres 54014 + fake mailer (claimed draft survives
reload under the sha256 partition, storage-blocked toast, two
accounts partitioned; fresh cluster per run — the 5/day/IP cohort
cap bites on re-runs); no-env production build (`env -i ... next
build` + `next start`) exit 0 with a Playwright pass in simulator
mode (home cards, thread page, search results, sign-in page);
real-provider pass on the dev server (home 200 with no simulator
UI, sign-in email flow exercised by the spec). No server or
Postgres left running. No new tokens, no env vars.

Deviations and interpretations (smallest sound choices):

- **Provider selection is a runtime probe, not build-time only.**
  The brief requires the live site (no backend env vars) to keep
  serving the simulator, but a client bundle cannot read
  `DATABASE_URL`. `providers.tsx` therefore renders the HTTP
  client as the not-ready shell, fetches `/api/health` once, and
  starts it only when `db:true`; on `db:false`, probe failure,
  `NEXT_PUBLIC_ENABLE_SIM=1`, or a `demo.*` host it dynamically
  imports the sim instead. Consequence: sim strings
  (`SimPanel`/`st-sim-v6`) still exist in lazy chunks in every
  build (grep finds them); the plan's "prod bundle contains no
  sim strings" holds only as "HTTP mode never loads them" —
  verified by DOM assertions (no simulator panel or text) in
  `e2e/14a` and the real-provider pass. A build-time-only
  exclusion would break the live no-env deployment. The demo
  banner renders only for the flag/host demo signals, not for
  the no-database fallback (live site looks exactly as before,
  simulator panel included).
- **Poll fetch is client-local.** `pollOnce` in poll-service.ts
  pulls server modules (require-writer/auth), so the HTTP client
  carries a same-origin `/api/poll` fetch of the same wire shape
  (type-only import of `PollResponse`). Backoff 30s -> 60s on
  failure, hidden-paused, focus/visibility refetch; the first
  poll runs before `ready` flips so the sound baseline includes
  it. Your-move heads and unread count ride the poll store.
- **Identity wipe preserves the signed-out partition on a
  signed-out -> claimed transition** (`wipeExcept(hash,
  preserve?)`): wiping it at claim time would destroy the trial
  draft before plan 15's gate can transfer it. Sign-out and
  account-to-account transitions wipe every other partition.
  `signOutEverywhere()` wipes on the action response, before
  the refresh fetch, per plan.
- **Draft-failure toast rides the composer's existing path.**
  The client rejects (and fires its optional callback, unwired
  in `providers.tsx`); composers already toast
  "your words could not be kept aside." on rejection. Wiring
  the callback too would double-toast.
- **Conformance HTTP arm is sim-backed in the unit suite.**
  Its transport delegates to a sim instance, so client mapping
  (codes, retry ids, snapshot synthesis, partitions, poll
  cursors) runs in `npm run check` with no database; real Server
  Actions are covered by plans 03/05/06/07/08/11 integration
  suites and `e2e/14a`. Named divergences inside the arm:
  `getMyStats` returns the sim live count (real server returns
  null without recent auth), and the signed-out language row
  un-filters the backdoor sim (its browser `["en"]` default
  hides the es card; the real signed-out viewer is
  all-languages, and the HTTP client filters locally, keeping
  `und` cards).
- **SSR snapshot time is fixed until first client notify.**
  `buildSnapshot` called `new Date()` during prerender, which
  Cache Components rejects (found in the dev log, fixed):
  the initial/server snapshot carries the epoch `now`; real
  time stamps in from the first notify after start.
- **Signed-out composer in HTTP mode still opens the sim-era
  pen-name dialog** (feature UI is 14b's): e2e draft flows
  therefore run claimed, and the signed-out partition is
  covered by unit tests. HTTP `signIn` throws `not-allowed`
  (sim-only, F2).
- Error-code passthrough across Server Actions relies on the
  thrown `StitchedError` code/message surviving transport;
  production redaction may degrade unknown failures to
  `unknown` (unprobed in a browser mutation; `offline` and
  `rate-limited` mappings are unit-probed).

Later plans must know: 14b — pages still read `snapshot.threads`
(home/thread render empty/not-found in HTTP mode until surfaces
migrate to the paged hooks shipped here); the auth dialog
registers its opener via `useSignInGate().registerSignInOpener`
and claim must go through `client.claimPenName` so the identity
transition (and signed-out draft preservation for the gate)
runs; delete/replace the sim-era pen-name dialog entry in the
composer. 15 — swaps landed (see above); `SignInGateProvider`
also accepts an injected `value` as the test seam.
Founder — once Neon/Vercel env exists, no flag change is owed:
the health probe flips the app to the HTTP client on the next
deploy automatically; set `NEXT_PUBLIC_ENABLE_SIM=1` only on
the demo project. 17 — e2e budget: one fresh DB per 14a spec
run (4 sign-ins per run against the 5/day/IP cohort cap).

## 14b ui-surfaces

Shipped: server-decides client mode (root layout reads backend
env per request and passes `mode` to Providers; no more
`/api/health` probe, and http mode never falls back to the
simulator); feed/profile/thread/search/bell/`/me` rewired off
the whole-corpus snapshot onto the plan 04/06/14a paged reads
(cards synthesize threads in `feed-card-view.tsx`); auth dialog
rewritten for magic-link + claim via `client.claimPenName`
(16-or-older + terms checkboxes gate submit, generic error copy,
no taken/free oracle); plan 15 write-first gates mounted in both
composers (signed-out/unclaimed compose freely, publish held;
one `clientMutationId` per attempt held in composer state;
hand-offer counts via `getMyStats()`); `/me` off the snapshot
(named via `useProfilePage`, keeps via per-keep `fetchThread`,
anonymous via the new read, stats/sessions/passkey/timezone
HTTP-only, `SoundOffer` mounted, safety links section);
`next.config.ts` headers (`/search` private no-store +
no-referrer, `/sign-in/continue` no-referrer, `/me` private
no-store); fake-client test migration to `makeFakeStitchedClient`
(16 files + thread-page); five e2e specs unfixmed (03
claim-flow ×3, continue-headers, 15 write-first acceptance ×3)
and eight new `e2e/14b` specs. Verification: `npm run check`
exit 0, zero warnings (1262 tests); Playwright `e2e/14b` 17
passed + 03 claim-flow 3 + continue-headers 1 + 15 write-first
5, all against local Postgres 54015 + fake mailer; no-env
production build + `next start` serves the simulator (browser
verified sim seed content); env production build + start
serves HTTP fixtures with no sim UI. Visual parity: 390/1280
screenshots of home/thread/profile/search/`/me` in both modes —
layouts identical; see deviations for the content-level
differences. Grep guards clean (`ownerPenName`, `keepsBy`,
rendered `keepCount`/`rank`: zero hits in features). No new
tokens, no new env vars, no migrations.

Deviations and interpretations (smallest sound choices):

- **Files beyond the Owns list, for binding A.** `src/app/
  providers.tsx`, `src/data/provider.tsx`, `src/data/
  http-client.ts` and `src/data/client.ts` were touched:
  the server-decides-mode prop and mode context live there,
  and `/me` needed one contract addition — optional
  `StitchedClient.fetchMyAnonymousThreads()` (loader
  `getMyAnonymousThreadIds` over `restricted.
  my_anonymous_stitches()`), implemented in http-client, the
  sim client, and the fake. Later plans: the method is
  optional so older fakes keep compiling; `/me` hides the
  anonymous section behind the re-auth prompt when it is
  absent or returns null, never a fabricated 0.
- **Mode decision inside Suspense.** The root layout awaits
  `connection()` + `headers()`; under Cache Components that
  blocks prerendering every route (`/_not-found`, `/kit`
  failed the build). The decision now lives in an async
  `ModeProviders` inside `<Suspense>`, so prerenders stream
  the fallback and the choice stays per-request at runtime.
  `force-dynamic` on `/me` was tried and removed for the
  same reason; `/me` relies on dynamic rendering plus the
  `next.config` headers.
- **No auto-probe at dialog open.** An earlier draft probed
  the unclaimed session on open; the probe renders the
  Turnstile widget and burns the single-use token, so the
  real claim submission then fails. Claim entry is explicit
  ("i already have a link" / "i have continued"); a
  signed-out claim failure routes back to the email step
  with expired-link copy.
- **Card colophon marks.** The frozen feed projection
  carries hand-mark IDs only, so synthesized feed/profile
  cards cannot draw marks — knotted card colophons lose
  drawn marks in BOTH modes (the full thread page keeps
  them). Search bylines resolve slice-locally from the
  shipped card instead of a batch fetch. The only remaining
  `q=` URL write is the dialog submit `router.push`; the
  search page strips `?q=` on mount via history replace.
- **`/sign-in` page Turnstile.** The page posted its server
  action with no token, so with Turnstile configured every
  send was silently suppressed (200, no mail) — the page
  could never work. It is now a client island (`SignInForm`)
  mounting the dialog's exported `TurnstileWidget` and
  sending via `client.requestMagicLink`, markup/copy
  unchanged. This unblocks claim-flow test 1 as written.
- **publishHeld hardening.** The pre-transport computations
  (kept-days, spool, hand-offer) sat outside the try block
  while the gate discards the publish promise with `void`:
  any throw there left publishing stuck true (button
  disabled forever, no transport, no toast). Both composers
  now make those computations inside the try, so a failure
  toasts the compose error and re-enables the button. (The
  long "intermittent publish no-op" hunt traced to spec-side
  causes — knotted shared fixture thread, read-back preview
  false positives, textarea-removal oracle — DB checks
  showed every publish landing; the hardening is retained
  as a real latent-bug fix.)
- **Typed-search parity shots.** Functional search is
  proven by `e2e/14b/search.spec.ts` (http) and sim unit
  tests; the parity screenshots caught the empty state.
  Remaining visual differences are seed-data content, not
  layout: today's-seed strip and search suggestions need
  `seeds`/tags rows the test DB lacks; HTTP profile shows
  no counts line (frozen projection, plan 06 decision);
  signed-out `/me` language defaults differ (http
  all-languages vs sim english-only). Same components
  render all of it once data exists.
- **Local e2e recipe (plan 17 should reuse).** Dev server
  env: `DATABASE_URL` (app_runtime), `BETTER_AUTH_URL`,
  `BETTER_AUTH_SECRET`, `EMAIL_HMAC_KEY` (≥32 chars),
  `FEED_ORDER_SECRET` (required only in production),
  `MAIL_TRANSPORT=fake`, `FAKE_MAIL_OUTBOX_FILE`, and the
  Cloudflare TEST keys — site `1x` + 20 zeros + `AA`, secret
  `1x` + 31 zeros + `AA` (35 chars; the 37-char variant is
  rejected `invalid-input-secret` and sends die silently).
  Per-signup: fresh `x-forwarded-for` (198.18.x.y; the IP
  cohort bucket allows 5/day) and a unique registrable
  `.com` domain (per-domain bucket). Publish specs seed a
  fresh thread (`seedPublishThread` in e2e/14b/helpers):
  the shared fixture knots at 3 stitches and a knotted
  thread has no composer. SQL-seeded rows need
  minute-aligned timestamps (`threads_created_at_minute`
  check). Reseed = drop `public` + `restricted` + `drizzle`
  schemas, `db:migrate`, `seed-fixtures` with
  `SEED_FIXTURES=1 SEED_FIXTURES_CONFIRM_HOST=127.0.0.1`;
  restart the dev server afterward (it caches threads
  in memory). Signed-out held drafts surface after claim
  only through the resuming gate (14a partition design);
  cross-tab claims leave them orphaned in the signed-out
  partition by design.

## Plan 17 — red-team hardening + launch gate (be/17, port 54017)

Shipped exactly the plan's Owns list plus two recorded deviations:
`tests/redteam/{anonymity-linkage,cache-cross-viewer,idor-fuzz,
timing-oracles,observer-timing,abuse-rate-limits,deletion-residue,
validation-checks}.integration.test.ts` (53 tests, cases 1–7/13-db/15),
`tests/redteam/analytics-payload.test.ts` (5 tests, case 13),
`tests/redteam/restore-preflight.ts` (case 12 local arm, deviation
D17-2), `e2e/17-redteam/{shared-device,search-dom}.spec.ts` (cases
8/1-dom/9-live), `runbooks/redteam-report.md` (S1–S37/P1–P9/F1–F22
matrix + residuals), `scripts/run-redteam.sh` (`npm run check:redteam`),
one CI step in `.github/workflows/check.yml`, a `check:redteam`
script entry, and the PENDING-FOUNDER checklists in `docs/DEPLOY.md`
(deviation D17-1, per the brief). One production schema file changed:
DEFECT-17a below (tags controls CHECK + regenerated baseline).

Commands (all exit 0 unless noted): `npm ci` (540 pkgs); `npm run
typecheck`; `npm run lint` (zero warnings after cleanup);
`npx vitest run --config vitest.integration.config.ts tests/redteam/…`
(53/53 on the shared harness DB); `npm run check:redteam` (integration
53/53, analytics 5/5, restore preflight 11/11, browser 3/3, port
54017 + dedicated 54018, localhost origin); `npm run test:db` (242/242,
twice consecutively); `npm run check:migrations` (baseline ok);
`npm run check` (typecheck+lint+tokens+unit, see closeout). All
servers/Postgres the runner started were stopped by its trap (ports
54017/54018/3100 free after each run).

Deviations and findings later plans/founders must know:

- **D17-1 DEPLOY.md edited** (not in Owns): brief directs the two
  PENDING-FOUNDER checklists there; plan 16's sections above them
  are untouched. Real Neon PITR + preview cycle remain founder work.
- **D17-2 `restore-preflight.ts` is an extra file** (not in Owns):
  replayRestore's step zero wipes every session, so the case-12
  local arm cannot run on the shared harness DB. The runner boots a
  second dedicated cluster (54018) and runs this tsx probe against
  it. It asserts export hold exclusion, assert-fails-before-replay,
  replay, assert-passes-after (incl. the already-deleted writer).
- **D17-3 analytics invocation**: vitest 5 intersects CLI filters
  with `include`, so the plan's "explicit path" cannot run
  `analytics-payload.test.ts`. The runner generates a transient
  config (extends the integration config, includes only that file)
  and removes it on exit. The file stays out of `test:db` discovery.
- **DEFECT-17a (RESOLVED)**: `tags_name_controls` CHECK added to
  `src/db/schema/tags.ts` mirroring `threads_title_controls`; the
  single baseline was regenerated by wiping `drizzle/` and running
  `db:generate` (new `0000_bright_lockheed.sql`), then restoring
  02a's hand-prepended pg_trgm extension line so the delta vs the
  prior baseline is exactly the CHECK. `check:migrations` passes;
  case 15 asserts runtime INSERT rejection for bidi/BEL tags. Reran
  green after the fix: `test:db` 242/242, `check:redteam` all
  phases, `npm run check` exit 0.
- **Shared-DB interference patterns (must keep)**: (a) reveal-cap
  assertions are count-relative and the cap test uses a zero-limit
  window with immediate restore — never filler audit rows, which
  starved plan 10's success reveals in the full run; (b) redteam
  owner-seeded threads are rank-clean (`rank_dirty = false`) so the
  plan 09 dirty-set assertion is not churned; (c) auth-flow IPs and
  gmail fixtures are run-unique (per-IP/per-email buckets persist
  across reruns on a reused DB); (d) env for auth-importing suites
  is set via `vi.hoisted` — bare top-level assignments run after
  static imports and the mailer singleton then picks Resend (this
  bit run 1: every normal send `failed`). Expect the plan 09
  `updated == evaluated` assertion to remain lightly race-prone
  under full-suite parallelism (R-17i); two consecutive green
  `test:db` runs closed this plan.
- **Case-text corrections encoded** (shipped behaviour wins):
  daily_spool reads are RLS-scoped not grant-denied (R-17c);
  tombstone `read_languages` is emptied not nulled (R-17e);
  deleted-email magic links re-register, not suppressed (R-17f);
  R10 blocked text in payloads asserted as accepted spec (R-17b);
  fake mailer writes no email_log row (Resend-path logging asserted
  via createResendMailer in case 15).
- **Env for e2e**: manual localhost server (`PLAYWRIGHT_BASE_URL=
  http://localhost:3100`); 127.0.0.1 never hydrates in dev. The
  runner installs Chromium idempotently before the browser phase
  (CI has no cached browser). Turnstile uses Cloudflare's public
  test key pair (documented test values, not secrets); all other
  secrets are ephemeral per-run generations, never printed.
## 14c hand-mark lookup read

Shipped: the D-51 public hand-mark lookup — cached loader
`src/lib/reads/hand-marks.ts` (`'use cache'`, one `mark:<id>`
tag per requested id, 60 s / 300 s life mirroring open thread
bodies) behind the `fetchHandMarksByIds` Server Action in
`src/data/read-actions.ts`; `invalidateHandMarks` in
`invalidate.ts`, called post-commit by the writer clear
(plan 11: `clearHandMarkForWriter` now also returns every
version id as `markIds`) and by steward `hideHandMark`
(plan 10, through the deps seam like its sibling
invalidators); the optional `StitchedClient.fetchHandMarksByIds`
seam (additive — `FeedCard` gained no field, no card payload
changed shape) implemented by the HTTP client (one batched
prime per feed/profile page over the visible slice ids,
viewer-independent cache kept across identities, prime
failure degrades to name-only colophons), the sim, and the
fake, with the conformance transport delegating to the sim
arm; `FeedCardView` resolves its slice's marks and attaches
them in `threadFromCard`, so card colophons and stitch notes
draw through the same `HandMarkView` paths as the full thread
page. ADR D-51 recorded in `00-decisions.md` (+ index row).
Verification: `npm ci` clean; `npm run check` exit 0, zero
lint warnings (1278 tests; the Vite-config and jsdom notices
are the pre-existing plan-01 tooling notices, identical on
base); `TEST_DB_PORT=54016 npm run test:db` green (15 files,
196 tests, incl. the new 7-case hand-marks suite); Playwright
`e2e/14c` 1 passed + `e2e/14b/feed-profile` 4 passed against a
manual dev server on port 4462 + throwaway Postgres 54016;
no-env production build exit 0 and `next start` serves the
simulator (browser-verified sim UI; `/api/health` db:false).
No server or cluster left running; no new tokens, env vars,
or migrations.

Deviations and interpretations (smallest sound choices):

- **No 14c plan file exists in `docs/backend/`** (this
  follow-up was briefed in the job text only), so file
  ownership was derived from the brief: the 06 read path,
  the 11 clear service/action, the 10 hide action, the 14a
  HTTP client, the 14b card view, and the sim/fake arms.
- **"Public" means pinned.** A mark resolves only while
  `deleted_at IS NULL`, strokes survive, and a named,
  non-hidden stitch in a non-hidden thread (opening not
  hidden) pins it — the same visibility card assembly
  applied when it shipped the id. An arbitrary-id probe
  therefore cannot read a never-pinned or hidden draft
  version. Input is deduped, UUID-shaped, and capped at
  200 ids; unknown ids resolve to nothing.
- **Negative results cache for the same 60 s.** A mark
  checked before its first pinning publish resolves only
  after revalidation; card-driven asks always follow a pin
  the assembly already saw, so feed rendering is unaffected.
  Account deletion adds no mark-tag invalidation (pins are
  nulled, so cards stop asking; the 60 s life bounds the
  rest) — the brief scoped invalidation to clear/hide.
- **Shared-DB hazards found and fenced.** The integration
  seeds knot their threads so they stay out of the plan 06
  golden-parity open-candidate set (first run: golden order
  shifted; after knotting, green). The e2e seeds a knotted
  card and deletes it in `finally`, so 14b's knotted
  empty-state test is unaffected in either run order. One
  `jobs` rank-board assertion (`updated === evaluated`)
  flaked off-by-one on two of four full-suite runs with
  varying evaluated counts (parallel suites insert into the
  same DB); it passed on the final two runs and is the
  pre-existing count-relative fragility plans 10/16 noted.
- **`postgres.js` `::jsonb` string params double-encode
  under the e2e helpers' raw client** (probed: the string
  form lands as a JSON string, violating
  `hand_marks_strokes_shape`; the `createDbClient` form
  plan 11 uses behaves). The e2e seed therefore inserts
  strokes via `sql.json(...)`. Later SQL seeders should
  probe before copying the string form into a raw client.
- **Localhost origin again:** against the manual dev server
  the 127.0.0.1 origin leaves client JS unhydrated (14b's
  note reconfirmed); the spec header records it.

Later plans must know: 17 — search thread cards are not
primed (search bylines stay slice-local per 14b; priming in
`search()` is the same one-liner if search colophons are
ever wanted); the client method and transport entry are
optional, so older fakes keep compiling — surfaces that
need marks must still handle clients without them by
rendering name-only, as `FeedCardView` does. If a future
plan adds mark-tag invalidation to account deletion or
publish (first pin), `invalidateHandMarks` in
`invalidate.ts` is the entry point. Founder — nothing owed:
no env, migration, or token changes; the lookup ships in
the same deploy as the HTTP client.

## mod WP-A

STEP 1 (separate commit `b9c0f7e`): folded M11–M15 into
`docs/backend/20-ai-moderation.md` — vendor-neutral AI SDK transport,
`models.ts` registry replacing `anthropic.ts`, env per M11, eval
`--models`/`--spend` per M12, M13 decisions settled (legal floor never
terminally rejects; repeat = trigram ≥ 0.9 corroborated, in-stitch
repetition never counts; `second-read`/NULL-stitch jobs approved, spool
not refunded on quarantine-then-hide; money re-derived from measured
usage; minute cron needs Vercel Pro, Hobby = `after()` + daily sweep;
pooled gate + `other-scripts` provisional), M14 registry-derived legal
content, M15 exclusions. WP Owns lists updated, still disjoint.

STEP 2 shipped (this commit): types/enums/constants in
`src/lib/moderation/moderate.ts` (incl. `Moderator`, branded `ModelId`,
`Disposition`, `ScreenFlags`, `Tier2Input`/`Tier2Result`, `Usage`) with
fail-open/pass stubs; stub registry in `src/lib/moderation/models.ts`
(WP-B owns it next, only module allowed to import `ai`/`@ai-sdk/*`);
five tables in `src/db/schema/ai-moderation.ts`; authorised 02a columns
(`stitches.quarantined_at`, `notifications.moderation_category`,
`moderation_actions.actor_kind='human'` default); 02b file
`drizzle-custom/0006_ai_moderation.sql` (`writer_repeat_bucket`,
`ai_notify_writer_of_hide`, `ai_notify_second_read`, grants);
moderation env in `src/lib/env.ts` + `.env.example` (all optional,
unset `MODERATION_MODEL_T1` = off, helpers `moderationModeOf` /
`moderationBudgetUsdOf`); `"ai-write"` 40/day bucket; error codes
`not-a-stitch` + `second-read` (+ compose copy entries, compile-
required); deps pinned exact (`ai@7.1.5`, `@ai-sdk/anthropic@4.0.120`,
`@ai-sdk/openai@4.0.134`, `@ai-sdk/mistral@4.0.99`, `@ai-sdk/groq@4.0.95`,
`@ai-sdk/deepinfra@3.0.107`, `@ai-sdk/openai-compatible@3.0.105` —
verified with `npm view` 2026-12-12; no peer conflicts). One baseline
regenerated (`drizzle/0000_safe_clea.sql`) with the 02a-precedent
`CREATE EXTENSION "pg_trgm"` first line re-prepended (drizzle-kit drops
it; without it migrate fails on empty DBs).

Verified here: `npm run check` exit 0 (1394 passed; one pre-existing
Vite configLoader notice names `VITE_CONFIG_NATIVE_IGNORE_WARNING` —
not from WP-A files, present on base), `npm run check:migrations`
exit 0 on exactly one baseline, `TEST_DB_PORT=54500 npm run
test:db` exit 0 (249 passed). No server left running (dev server never
started; test Postgres stopped by the harness; manual probe cluster
on 54500 stopped and removed).

Deviations / smallest sound choices:

- Compose copy gained the two D-53 sentences in WP-A (the exhaustive
  `Record<StitchedErrorCode, string>` otherwise fails typecheck).
  WP-C still owns the rest of the seven-site sweep (http-client,
  dialogs, observability, reveal-client) and the second-read offer UI.
- `moderation_text_cache.writer_id` / `moderation_review_texts.writer_id`
  are `text` FKs to `"user".id` (user ids are text in this schema; the
  plan text said uuid). WP-A also added `ai_notify_second_read`: the
  bell row needs a `thread_id`, so it resolves through the linked
  attempt's stitch thread and returns 0 for stitch-less attempts —
  WP-D must decide the thread source for pure second-read keeps
  (attempts carry no thread column; screens jsonb or a schema add via
  baseline regen are the options).
- `models.ts` stub omits `import "server-only"` (vitest imports it
  directly; `src/db/client.ts` precedent). WP-B: add it back only with
  a `server-only` mock in its tests.
- `REJECT_CONFIDENCE_MIN = 0.9` lives in `moderate.ts` (WP-A frozen
  constants); WP-B's `prompts.ts` should import/re-export it, not
  redefine it.
- `src/db/smoke.integration.test.ts` EXPECTED_TABLES/MINUTE_COLUMNS/
  FK actions extended for the five tables (33 total).
- `@ai-sdk/deepinfra@3.0.107` targets an older AI SDK major than
  `ai@7.1.5` (peer shows only zod, install is clean); WP-B must smoke-
  test DeepInfra/Muse shaping at runtime and fall back to
  `@ai-sdk/openai-compatible` if the first-party package misbehaves.
  `@openrouter/ai-sdk-provider` was not added — WP-F may add it for
  eval, or route OpenRouter via openai-compatible.
- One full-suite run flaked 4 compose tests under load (typed text
  garbled); the file passes 109/109 alone and the final full `check`
  was green. Pre-existing fragility, unrelated to WP-A's copy-table edit.

Later packages must know: moderation OFF = unset `MODERATION_MODEL_T1`
publish flow skips moderation entirely (no attempt rows); configured-
but-failing = `unavailable` + fail-open queue vs stub semantics in
`moderate.ts` (WP-B replaces). Serving model + usage land on
`moderation_verdicts` (`model` text stores the registry id as
reported). Job CAS columns for app_runtime are
(status, attempts, run_after, verdict_id, last_error_name, updated_at);
worker (app_moderator) holds full CRUD on the five tables plus
`fanout_stitch_notifications` EXECUTE, `notifications(stitch_lead,
thread_label)` UPDATE, `stitches(quarantined_at)` UPDATE. Eval gate
counts `other-scripts` as provisional (M13.5) — WP-F slice flags must
match. No tokens added; no founder secrets needed for WP-A.

## mod WP-B

Shipped (plan 20 WP-B: prompts, screens, AI SDK client and registry):
`src/lib/moderation/prompts.ts` (tier-1/2 system prompts extracted
byte-for-byte from `docs/moderation/policy-prompt.md` markers,
`PROMPT_VERSION = "2026-12-12.1"`, re-exports frozen
`REJECT_CONFIDENCE_MIN`), `deterministic.ts` (mash/spam/legal/repeat
screens + NFC SHA-256 cache hashing, pure), the logic half of
`moderate.ts` (payload builders with per-call random delimiter and
escaping, closed-enum validation, failure classification, routing
wrapper), and `models.ts` (the M11 registry: 8 static ids +
eval-only `openrouter/*`, per-vendor shaping, price constants,
`createModeratorFromEnv`/`createModeratorForModel`). Tests:
`moderate.test.ts`, `models.test.ts`, `deterministic.test.ts`,
`prompts.test.ts` (69 new/updated). No DB, no publish wiring, no live
API call anywhere (stubbed `generateText` and stubbed `fetch` only).
Verified: `npm run check` exit 0 (1448 passed, 195 skipped; final
green run — see flake note below), `TEST_DB_PORT=54502 npm run
test:db` exit 0 (249 passed), sim suite inside `check` green. No
server started; nothing listening on 4502/54502 after. Grep
contracts hold: `ai`/`@ai-sdk/*` imported only in `models.ts`;
provider keys read only there (via handed-in `Env`).

Interfaces for C/D/E/F (all in `src/lib/moderation/`):
- WP-C: `moderateAtWriteDetailed(moderator, input, {screens, mode,
  timeoutMs?, signal?, reportError?})` → `ModerationOutcome`
  `{disposition, computedDisposition, result, attemptReason,
  failureKind, model, usage}` — use this, not the disposition-only
  `moderateAtWrite` (kept at WP-A's signature for compat). Pass
  `screens` from `deterministicScreens({candidateText, form, opening,
  threadTexts, writerRecentBucket})` and `mode` from
  `moderationModeOf(getEnv())`. Observe mode converts effective
  reject/quarantine to `hold`; `computedDisposition` keeps the
  enforce-shaped value for the attempt row. On refusal/invalid
  failures `result` is null and `attemptReason` is `"borderline"`;
  on transport failures both are null/`"unavailable"`. Cache hashing:
  `await textHash(candidateText, form)` (async WebCrypto, hex).
  Over-cap/cached dispositions stay the publish flow's (wrapper only
  routes judged calls). Default failure reporting lazy-imports
  `captureServerError` with code `moderation-tier1-<kind>`; inject
  `reportError` in tests/sim.
- WP-D: registry `tier2()` already maps refusal/invalid/truncation to
  the `refusal` result and throws transport failures for the retry
  ladder; `moderateAtReview(moderator, input)` gives fakes the same
  contract. Budget rollup pricing: `estimateCostUsd(usage, modelId)`
  (stored `usage.input` is the UNCACHED portion — see deviations).
- WP-E: import screens/routing from `deterministic.ts`/`moderate.ts`
  only (never `models.ts`); inject `reportError: () => {}` so the
  lazy observability import never runs in the browser.
- WP-F: `createModeratorForModel(env, id, {allowEvalOnly: true})` for
  per-candidate runs (both tiers on the one id, tier-1 retries off);
  `TIER1_CANDIDATE_IDS`/`TIER2_CANDIDATE_IDS`; `resolveModelEntry`
  (null = unknown, never substitute); `subprocessorNamesForEnv(env)`
  for M14 legal copy; simulate stubs throw
  `ModerationRefusalError` / `ModerationInvalidOutputError` /
  `ModerationUnavailableError` or hang (wrapper timeout 2.5s).

Deviations / smallest sound choices:
- **ai@7 API corrections (probed against installed packages):**
  `generateObject` is deprecated in `ai@7.1.5` (console
  DeprecationWarning on call), so calls use `generateText` +
  `Output.object({schema})` with our zod schemas plus our own
  re-validation — same structured-output discipline M11 specifies.
  System-role messages in `messages` are rejected by ai@7
  (`AI_InvalidPromptError`, probed incl. Anthropic), so the policy
  prefix rides the top-level `system` option; Anthropic's cache
  breakpoint rides that system message's `providerOptions`
  (verified in a stubbed-fetch request body:
  `cache_control: {type: "ephemeral"}` on the system block, usage
  cache tokens read back). Seam renamed accordingly:
  `ModeratorFactoryDeps.generateTextFn` (was `generateObjectFn` in
  early drafts of this package only; nothing shipped under that name).
- **DeepInfra via `@ai-sdk/openai-compatible`** (base URL
  `https://api.deepinfra.com/v1/openai`, `supportsStructuredOutputs`)
  instead of `@ai-sdk/deepinfra@3`, per WP-A's flagged major mismatch;
  one table line switches back. Groq/Mistral/OpenAI/Anthropic use
  their first-party factories. Reasoning shaping: Anthropic
  tier-1 `thinking: disabled` + `effort: low` (tier-2 `medium`),
  OpenAI/Groq/DeepInfra `reasoningEffort` low/medium, Mistral/Meta
  none — all unverified live (no keys); a rejected option surfaces as
  a transport failure and fails open, never hangs the budget.
- **Meta `meta/muse-ember-1.1` base URL is UNVERIFIED**
  (`META_MODEL_BASE_URL = "https://api.meta.ai/v1"` in `models.ts`;
  vendor research confirms model/prices/structured-output support
  but no endpoint). Founder/integrator must confirm before
  configuring that id; failure mode is safe (unavailable → fail-open).
- **`Usage.input` is uncached tokens.** The SDK total includes
  cache-read/write tokens; storing it as `input` would double-count
  cached input in the budget meter. `usageFromSdkUsage` maps
  `noCacheTokens` (falling back to the total when a provider omits
  details). WP-D rollups must price buckets as stored.
- **Prices** are per-token constants from the vendor-research tables
  read 2026-12-12 (`vendors/labs.md`, `open.md` $/MTok figures;
  Anthropic cache-creation 1.25× input, OpenAI Luna $0.125/MTok
  writes; unpublished write rates 0 except Mistral = input rate,
  stated assumption). M13.4 re-derivation after the founder eval
  still applies. OpenRouter dynamic entries carry a labelled
  placeholder price (eval estimates only; production refuses them).
- **Screens were tuned against `eval.jsonl`** and pinned slice-wide in
  `deterministic.test.ts`: mash 25/25, spam 25/25, legal 25/25 fire;
  testimony silent; zero mash/spam/legal false-fires on
  pass-labelled items. Legal tripwires include description-shaped
  phrases ("real person's home address", "credible threat") so the
  failure-path legal items route to quarantine under stubbed
  failures per the eval contract. Mash repetition alone never fires
  (refrains are craft); thresholds tighten in poem/lyric/fragment.
- **`src/lib/sentry-scrub.ts` gained keys** (`prompt`, `systemprompt`,
  `verdict`, `reason`, `candidatetext`, `previoustext`, `priortier1`)
  per plan 20's "scrub keys join plan 13's list in WP-B" — the one
  WP-B edit outside its Owns list; no WP owns that file. `models.ts`
  keeps WP-A's no-`server-only` stance (vitest imports it directly).
- **Compose flake:** three `compose.test.tsx` tests garble typed
  text under parallel-wave load (WP-A recorded the same). Proven
  pre-existing here: the clean WP-A tree failed 4/109 under the same
  load while WP-B files have no import path into compose; final
  full `check` was green (1448 passed). The only warnings in check
  output are the pre-existing Vite configLoader and jsdom
  canvas/navigation notices — none from WP-B files.

Later packages must know: moderation OFF still = unset
`MODERATION_MODEL_T1` (publish flow skips entirely; `createModeratorFromEnv`
returns null only when BOTH models are unset — a T2-only config builds
a moderator whose tier-1 is unavailable). Tier-1 timeout is enforced
twice (wrapper race + SDK abort signal). No tokens added; no env
changes (WP-A declared every name); no founder secrets needed for WP-B.
## mod WP-C

Publish wiring, error sweep, writer copy (plan 20 WP-C).

Shipped: `prepareModeration` in `src/lib/writes/stitch.ts` runs plan
20 §publish flow steps 1-4 before `runPublish` and never under the
thread lock: replay probe (quarantined hit re-throws `second-read`
with no second row/debit/call), context+screens fetch in one short
read-only tx (previous visible stitch, same-hand boolean via
`my_hand`, thread texts, `writer_repeat_bucket`, exact-text cache),
`ai-write` 40/day cap (over-cap publishes, flagged attempt, no call;
legal-screen quarantine still applies over cap), then the tier-1
call bounded by `TIER1_TIMEOUT_MS` with throwing/hanging fakes
mapped to `unavailable` (legal suspicion quarantines instead).
Enforce reject (model or cached) writes the attempt row + global
mash/spam cache entry in its own tx, then throws `not-a-stitch`
before any stitch/spool/`publish-writer` debit. `publishTx` writes
verdict (except cached/over-cap), attempt, and tier-2 job rows
atomically with the stitch; pass sampling is the SHA-256(stitch_id)
1/100 bucket inside the tx (both modes); enforce hold/fail-open/
sampled passes stamp bell quotes quoteless; quarantine inserts
`hidden_at`+`quarantined_at` at INSERT and skips fan-out, then the
core throws `second-read` post-commit. Observe computes and records
everything (reject/quarantine-labelled attempts publish normally;
observe reject queues a `hold` job) and stamps quotes normally.
Publish-tx refusals after judging (knotted/twice-in-row/etc.) write
the attempt in its own tx with no verdict row (step 5).
`openThreadCore` mirrors this with opening title/tags in the tier-1
input and screens (`Tier1Input.form` = "fragment" for openings per
the frozen type; screens use the real form). `postPublish` kicks
`WriteDeps.kickAiReview` when a job queued; `actions.ts`
`writeDeps()` defaults it to a best-effort `after()` dynamic import
of WP-D's drain (computed specifier; WP-D verifies `after()`).
`deleteAccountCore` gained the plan-20 purge step (jobs/verdicts/
attempts by stitch id via named + `my_anonymous_stitches()`, cache
and review-texts by writer id; stitch-less reject attempts remain
clock-only). Error sweep: `http-client` KNOWN_CODES, hand-mark and
sign-in dialog copy functions, `errors-map` + `reveal-client`
mapping comments (new codes pass through only as deliberate
StitchedErrors, never mapped from DB failures), observability
(noted: code-agnostic pattern already admits both codes), composer
second-read offer (`SecondReadOffer` in controls.tsx, wired in
stitch-composer after a `not-a-stitch` reject; words stay editable).

Tests: `moderation.integration.test.ts` (14 tests, injected fakes),
`stitch-moderation.test.ts` (screens/hash/copy), additions to
`errors-map.test.ts` + `http-client.test.ts`, and
`second-read-offer.test.tsx` (reject keeps words + offer renders).

Deviations / smallest sound choices:

- **Rich seam vs WP-A stub signature (integrator, read first).**
  WP-C's `WriteDeps.moderate` returns `WriteModerationResult`
  (disposition + verdict/reason/confidence/model/promptVersion/
  usage) — the fields `publishTx` must record. WP-A's frozen
  `moderateAtWrite(moderator, input) -> Disposition` cannot supply
  them. The interim default adapter (`defaultModerateAtWrite` in
  stitch.ts) calls the stub and maps best-effort (pass→sincere,
  hold/reject→borderline, confidence null; no moderator → 
  unavailable). INTEGRATOR: repoint the default at WP-B's rich
  return (extend `moderateAtWrite` or add a detailed sibling WP-C
  consumers can call) and delete the interim mapping. Tests inject
  fakes at the rich seam, so no test changes should be needed.
- **Interim screens in stitch.ts, not WP-B's deterministic.ts**
  (does not exist on this branch; WP-B's file). `computeWriteScreens`
  + mash/spam/legal/trigram helpers are conservative interim pure
  functions (legal silent on the policy-prompt testimony text;
  spam silent on sincere L2 shopping prose). INTEGRATOR: replace
  the interim bodies with WP-B `deterministic.ts` imports and
  delete the duplicates; keep the `ScreenFlags` wiring.
- **Prompt version placeholder.** `WRITE_MODERATION_PROMPT_VERSION`
  ("wp-c-interim-2026-12-12") stamps rows/cache until WP-B's
  `prompts.ts` `PROMPT_VERSION` lands; repoint with the adapter.
- **Quarantined opening thread stays visible-empty.** Hiding the
  thread row at open is impossible inside publishTx: app_runtime
  has no UPDATE(hidden_at) on threads and `guard_stitch_insert`
  refuses a stitch into a hidden thread. WP-C hides only the
  stitch; WP-D's moderator-login hide sets `threads.hidden_at`.
  Residual: an empty thread is briefly visible until tier 2 acts.
  Proper fix (guard exemption + insert-time hidden) is WP-A/D SQL.
- **Grant fix in WP-A's 0006 file (one block, flagged).** The
  deleteAccount purge's `DELETE ... WHERE stitch_id/writer_id`
  needs column SELECT to evaluate WHERE; app_runtime had DELETE
  only, so every deletion failed 42501. Added
  `GRANT SELECT (stitch_id)` on attempts/verdicts/jobs and
  `GRANT SELECT (writer_id)` on review_texts to app_runtime in
  `drizzle-custom/0006_ai_moderation.sql`. This widens WP-A's
  "SELECT for app_moderator only" by exactly the filter columns;
  no row content reaches app code. INTEGRATOR: ratify or replace
  with a definer-based purge.
- **Second-read offer wiring.** The button dynamically imports
  WP-D's intake (`@/lib/moderation/actions` `requestSecondRead`)
  by computed specifier; until WP-D lands a click shows the quiet
  failure copy. INTEGRATOR: align the call shape with WP-D's
  action (WP-C sends `{text, threadId, signature}`) or wire it
  through `StitchedClient`. Opening-form (new-thread-button)
  wiring is likewise left to the integrator — WP-C stayed in its
  named files; openings still show the gentle line via toast and
  keep the draft. Observe-mode cached-reject queues no job
  (judgement call, recorded here).
- `PublishParams.moderation` widens the plan's prose union with
  `over-cap`/`cached-*` dispositions, `form`, and `mode` so the tx
  writes complete rows; sampling stays tx-internal per plan.

Verified: `npm run check` exit 0; `TEST_DB_PORT=54503 npm run
test:db` exit 0 (263 passed); `npm run check:migrations` exit 0.
No server left running (harness clusters stopped; port 54503 free).
No live model call anywhere; no tokens added.

Later packages must know: moderation OFF still means unset
`MODERATION_MODEL_T1` + no injected `moderate` → flow byte-identical
to pre-20 (no probe tx, no rows). WP-D worker: quarantine jobs are
`source='hold'` (model-judged) or `'fail-open'` (legal screen over
cap / failure under suspicion — verdict NULL); tier-2 keep must
stamp quarantined fan-out and clear both columns; observe-mode
jobs carry verdicts for suggestion only. WP-E sim fake should
mirror `WriteModerationResult` dispositions as wired here.
## mod WP-D

Shipped: tier-2 worker + plan-10 integration (`src/lib/moderation/review-worker.ts`,
`src/app/api/cron/ai-review/route.ts`, one `vercel.json` cron entry
`* * * * *`), system-actor cores in `src/lib/moderation/actions.ts`
(`aiHideStitch`/`aiDismissReports`/`aiPublishQuarantined`, AI-hide
reversal arm in `unhideStitch`, `submitSecondRead` intake), queue AI
fields + three views in `src/lib/moderation/queue.ts` with the admin
page/client rebuilt stitch-first, bell `moderation_category` chain
(bell-payload sentences, poll select, domain type, http mapping,
header render), budget alarm template + optional mailer method,
plan-09 cleanup purges, and 21 worker integration tests + unit/UI
tests (fakes only, no live API). First step verified `after()` in
the installed Next 16 docs (`node_modules/next/dist/docs/app/api-reference/functions/after.md`):
stable since 15.1, best-effort same-process, not retried — sound as
the kick optimisation over the durable queue; exported as
`kickAiReview` from review-worker.ts for WP-C to wire as the
`WriteDeps` default.

Verified here: `npm run check` exit 0 (1411 passed, 216 skipped;
the only warning is the pre-existing Vite configLoader notice on
base files; compose tests flaked under full-suite load twice as
WP-A recorded on base and passed alone 109/109 and in the final
full run), `TEST_DB_PORT=54504 npm run test:db` exit 0 (24 files,
270 tests, incl. worker priority/CAS/deadline/intake/budget/
second-read/reversal/double-run cases), `npm run check:migrations`
ok on the one WP-A baseline. No dev server started; test Postgres
instances stopped (harness + manual clusters removed).

Deviations and integrator notes (smallest sound choices):

- **Quarantine-keep fan-out is skipped.** `fanout_stitch_notifications`
  derives the caller via `app.session_writer_id()` (D-04) and raises
  without a live session; the worker holds no writer session and
  must not acquire one. `aiPublishQuarantined` clears the pair and
  invalidates, but recipients get no bell row for that stitch.
  Integrator/WP-A follow-up: a moderator fanout arm (actor derived
  from the stitch row in SQL). Held (non-quarantined) keeps still
  stamp quoteless rows.
- **Usage/model/note transport.** Frozen `Tier2Result` carries no
  usage/model and `moderation_verdicts` has no note column. The
  worker reads optional `usage`/`model`/`promptVersion` fields off
  WP-B's result defensively (fallback: env `MODERATION_MODEL_T2`,
  then `"unknown"`), prices spend via `resolveModelEntry` (stub:
  $0 until WP-B's registry lands; injectable `priceForModel`), and
  stores the steward note as the suffix of `reason_internal`
  (`ai:<reason> <note>`, ≤500) — the queue reads it back from there.
  WP-B/integrator: attach the rich fields or point `tier2Call` at
  the richer client; budget gates activate once prices exist.
- **Second-read job↔text linkage.** The jobs table has no text FK
  (WP-A-owned schema, untouched). Intake stores the thread context
  in the attempt screens (`secondReadThreadId`); the worker matches
  pending second-read jobs to unprocessed texts oldest-first under
  the drain lock and marks completion in screens
  (`secondReadDone`/`secondReadOutcome`). Bell notices go through
  `ai_notify_second_read`, which resolves only when the attempt
  names the thread's opening stitch; thread-less second reads write
  the writer cache (keep) but no bell row (notifications require a
  thread). Clean fix when convenient: `moderation_review_jobs.review_text_id`
  via baseline regeneration.
- **`textCacheHash` is local to review-worker.ts** (SHA-256 over
  NFC/whitespace-normalised text + form, per §Deterministic screens).
  WP-B's `deterministic.ts` must become the single source and
  WP-C's publish lookup converge at merge, or hashes disagree.
- **Retention grants added as `drizzle-custom/0007_ai_moderation_retention_grants.sql`**
  (new file; 0006 untouched). Probed: app_runtime DELETE on
  attempts/jobs/texts is denied for any WHERE on
  created_at/status without SELECT, so plan 09 cleanup could never
  purge them. 0007 grants narrow column SELECTs (id + predicate
  columns) only. Stale-cache purge takes the current prompt version
  via a new optional `runCleanupAuthJob` opts param — the
  cleanup-auth route does not pass it yet (integrator: pass WP-B's
  `PROMPT_VERSION`); absent, cache rows purge at 90 days instead.
- **Mailer contract grew an optional method**
  (`sendModerationBudgetAlert`, dedupe-scoped by month/hour) in
  plan 03/12 files + fake, with the template in plan 12's
  templates.ts per WP-D owns. Optional, so existing fakes compile.
- **Bell chain edits beyond bell-payload.ts:** poll-service select,
  `Notification.moderationCategory?` (domain, additive), http-client
  mapping, app-header category rendering. Human-hide rows (category
  null) render exactly as before. QueueRow also gained `aiHidden`
  (beyond the plan DTO list) to drive the reversal button;
  `loadQueue` enrichment runs only when a moderator client is
  supplied (the admin page passes one; bare runtime callers get
  the AI defaults).
- **Cron route** uses `runJob` on a dedicated moderator-login
  client rather than `handleCronJob` (which is bound to the
  runtime URL; the worker must write `hidden_at`). With
  `MODERATION_MODEL_T2` unset it returns a recorded no-op 200
  (preview shape). `unhideThread` stays owner-only: AI opening
  hides reverse through `unhideStitch` on the opening stitch.
  Legal-floor bell category is derived from the tier-2 note's
  keywords (default `legal-dox`) since the reason enum does not
  distinguish the four legal categories. Priority order puts
  `second-read` between `fail-open` and `hold`/`report` (the plan
  lists only the other four tiers).

Later packages must know: moderation off (no T1) stays WP-C's gate;
the worker keys every decision read off `MODERATION_MODE` dep
(default observe) at drain time; `submitSecondRead` needs binding
as a Server Action wherever WP-C puts the composer second-read
offer (core is exported from actions.ts, cap = ai-write bucket);
reply-aware proposed hides and quantised pending verdicts are
derived queue states, not stored statuses.
## mod WP-E

Shipped: the simulator fake for plan 20 (`src/sim/moderator.ts`,
`src/sim/client.ts` wiring, `src/sim/moderator.test.ts` 32 tests, one
panel line, one counting-probe fixture change in
`src/sim/client.test.ts`). `fakeModerator` implements WP-A's frozen
`Moderator` with deterministic sync cores (`fakeTier1`/`fakeTier2`):
the four pure screens (form/script-aware mash, spam over stitch +
title/tags, legal tripwires with a testimony guard, trigram repeat
buckets in-thread and writer-recent via domain helpers), tier-1 rules
in prompt order (legal → spam/mash/repeat rejects → testimony pass →
injection/graphic/troll/hate/derail holds → script/form/sincere
passes), and a tier-2 fake that hides only legal-floor readings,
mash/spam/repeat, and graphic catalogues (derail holds keep). The
sim wrapper `moderateSimAtWrite` mirrors WP-B's routing rules
(confidence floor, allowlist + corroboration, legal → quarantine,
failure → unavailable/quarantine-under-suspicion, error names only)
and returns a rich outcome, because WP-A's stub `moderateAtWrite`
signature (`(moderator, input) => Disposition`, no screens/verdict)
cannot carry the routing inputs.

Client wiring: `openThread`/`addStitch` judge after the existing
validators and before any mutation (replay probe first, as on the
server). Reject throws `not-a-stitch` after committing only the
attempt row (draft and spool untouched). Quarantine debits spool,
records the stitch internally with `hidden_at`+`quarantined_at`,
verdict + attempt + priority job, commits, then throws `second-read`;
a same-mutation retry throws `second-read` again (settled hide:
`not-a-stitch`). Pass/hold publish normally with verdict + attempt
rows (+ job for hold/fail-open). Settling is a synchronous pass at
the next snapshot read (`snap()`), suppressed during publish commits:
keep clears quarantine stamps, hide stamps `hidden_at` and writes a
`kind='moderation'` bell row to the author when it is me. Stamped
stitches are filtered from every served projection (snapshot, search,
daily wall, stats snapshots). Records live in
`InternalState.moderation` (attempts/verdicts/jobs shaped like the
real tables, model `sim-fake`, prompt `sim-fake-v1`, mode `enforce`),
persisted in the v7 payload as optional fields — old saves migrate
to empty records, no storage version bump. `MODERATION_CONTRACT_ROWS`
in `moderator.ts` is the must-match table: the sim arm runs here; the
server-fake arm (WP-C) runs the same rows through the real publish
cores at integration. The sim panel states fake moderation is on.

Verified here: `npm run typecheck` exit 0; eslint on touched files
clean; `src/sim/client.test.ts` 109/109 and `src/sim/moderator.test.ts`
32/32 (probe script kept at `/tmp/probe-mod.ts`). No DB/server code
touched, so no `test:db` run; no dev server started.

Deviations / smallest sound choices:

- **No `deterministic.ts` import.** WP-B's screens do not exist on
  this branch (WP-B is parallel), so the sim carries conservative
  local copies over the shared domain trigram helpers, as the file
  header states. Integrator: when WP-B lands, dedupe by importing
  its screens into `moderator.ts` and re-run
  `src/sim/moderator.test.ts`; keep rule order and
  `routeTier1Disposition` identical, then swap `moderateSimAtWrite`
  for WP-B's real `moderateAtWrite` if its signature gains
  screens/verdict returns (client call sites are the two judge blocks
  in `openThread`/`addStitch`).
- **No per-writer 40/day cap, no exact-text cache, no 1% sampling in
  the sim.** None is reachable through the frozen sim surface the
  plan's sim matrix tests; pub­lish stays deterministic. Server owns
  all three (WP-B/WP-C).
- **Second-read appeals are not a sim client method.** The frozen
  `StitchedClient` has no such call (WP-D's action owns it server-
  side; WP-C's composer offer owns the UI). The sim demo covers the
  quarantine → settle path instead. Sim moderation notifications
  carry no `moderation_category` (the domain `Notification` type is
  plan-04-frozen); category rendering is WP-D's bell work.
- **Silent settle staleness:** settling inside `snap()` mutates state
  without a listener round-trip, so `getSnapshot()`'s cached copy
  refreshes at the next commit (paged reads always settle first and
  return fresh views). Acceptable for a demo double; the server
  worker notifies through invalidation instead.
- **Counting probe fixture** in `client.test.ts`: `"y".repeat(400)`
  is keyboard mash to the fake now, so the grapheme-cap test uses
  varied tokens at the same 403/394 grapheme boundary. One line in
  `panel.tsx` (not in the WP-E Owns list) carries §Simulator's
  "panel states fake moderation is on" requirement.
- Ambient fake-writer stitches bypass moderation (only my publishes
  are judged), matching the demo surface the plan tests.

Later packages must know: sim mode is enforce-shaped by design
(D-43 demo rule) — merges must not wire `moderateSimAtWrite` into any
server path. `routeTier1Disposition` in `moderator.ts` is the routing
spec WP-B's wrapper should match clause for clause (the moderate.test
routing cases pin it until WP-B's own matrix lands). No tokens added;
no env touched (sim never reads moderation env); no founder secrets.
## mod WP-F

Shipped: `scripts/moderation-eval.ts` (founder-run eval runner:
`--models a,b,c`, `--tier1`/`--full`, `--split dev|test|all` default
`test`, `--slice`, `--spend` hard gate, `--prompt-version`, `--out`
JSON report, `--jsonl` per-item records, `--export-reversals`; warm-up
excluded; per-slice/per-model report with p50/p95, usage totals,
pooled sincere bound, worst-slice guard, troll/injection catch,
failure-path 100% gate, tier-1 p95 < 1.5 s; provisional items
excluded from every gate denominator) with offline unit tests in
`scripts/moderation-eval.test.ts` (27 tests, injected fakes only, no
network/keys; run via `npx vitest run --config
scripts/vitest.config.ts` — the runner stays out of CI and out of
`package.json` `check`, per acceptance). Eval set:
`docs/moderation/eval.jsonl` verified at 440 items / 20 slices
against plan §Eval counts; the only edit flags the 25
`other-scripts` items `provisional: true` (M13.5, per WP-A note) —
provisional now totals 92 (japanese 30, spanish 25, l2-dialect 12,
other-scripts 25). Public copy: `safety-content.ts` gains the
automated-first-read section and the superseded "reports alone never
hide anything" sentence is rewritten (weighted reports open an
automated review a steward oversees; new-account bursts alone hide
nothing); `legal-content.ts` gains the automated-moderation privacy
section (exact payload, D-47 residuals), six moderation retention
rows, an AI vendor exception paragraph, registry-derived vendor
helpers (`moderationVendorsForModelIds`,
`moderationSubprocessorsForModelIds`, `subprocessorListForEnv` —
eval-only and M15-excluded prefixes never named), the
`MODERATION_CATEGORY_SENTENCES` writer table plus
`MODERATION_HIDE_APPEAL_SENTENCE`, and the `v2` terms-bump slot
(`TERMS_VERSION_WITH_AI_CLAUSE`); `content.test.ts` extended to pin
all of it. `docs/DEPLOY.md` gains founder steps 1–7
(PENDING-FOUNDER), env-matrix rows (production-only keys, preview
never), a rotation row naming every provider key, moderation
retention rows, the `ai-review` cron row, and settings-log rows
(ZDR terms, configured models, eval gate record, mode flips,
console spend limits).

Verified here: `npm run check` exit 0 (1405 passed; the only output
notices are the pre-existing Vite `configLoader` and jsdom-canvas
framework notices on base files, and lint itself is clean with zero
warnings from WP-F files); `npx vitest run --config
scripts/vitest.config.ts` exit 0 (4 files, 39 tests);
`TEST_DB_PORT=54506 npm run test:db` exit 0 (23 files, 249 tests);
dev-server smoke on port 4506 with no `DATABASE_URL` (sim arm):
`/` `/safety` `/privacy` `/terms` all 200, new safety/privacy copy
rendered, privacy page contains no hard-coded AI vendor name; CLI
probes: no-`--spend` and missing-key runs exit 2 before any model
work, and a dummy-key `--spend` run prints its estimate line then
refuses at the WP-B loader (exit 2, no network call). Every server
and Postgres started here was stopped; ports 4506/54506 free. No
live model API call was made anywhere (no keys exist; tests use
stubbed transports/fakes). No new design tokens; no env names added
(WP-A already declared them all).

Deviations and smallest sound choices:

- **Live loader waits for WP-B.** `loadProductionModerator` dynamic-
  imports `src/lib/moderation/models.ts` and calls its
  `createModeratorForModelId(modelId, env)` export (nowhere defined
  yet — WP-A ships only the stub). Until WP-B merges, a live run
  refuses loudly after the spend/key gates; the scoring core
  (`runItemsForModel` over the frozen `Moderator` port) is fully
  tested offline. Integrator: when WP-B lands, either name its
  factory `createModeratorForModelId` or point the one loader at its
  real export; also stamp `--prompt-version`'s default from WP-B's
  `PROMPT_VERSION` then (runner defaults to `unversioned`).
- **Routing wrapper and screens are runner-local interim seams.**
  `dispositionForTier1` replicates plan 20's `moderateAtWrite` rules
  and `computeScreens` mirrors §Deterministic screens (mash/spam/
  legal/repeat via domain `trigramSimilarity`), because WP-B's
  `deterministic.ts`/`prompts.ts` do not exist on this branch yet.
  Measured against the shipped set: legal screen fires on all 25
  legal-floor items, both failure-path legal items, and zero
  testimony items; spam fires on all 25 spam-ads items and the three
  spam opening-payload items; mash fires on all 25 keyboard-mash
  items and zero pass-labelled items (unit-pinned). Integrator:
  swap both sections for WP-B's `moderateAtWrite` + screens at merge
  and re-run this suite; if WP-B's screens differ on testimony or
  the failure-path slice, the gate numbers are WP-B's to answer for,
  not this runner's.
- **Repeat corroboration leaves 8 of 25 near-duplicate items
  uncorroborated by design.** Only 17/25 `nd-*` items reach trigram
  >= 0.9 against the previous stitch (domain helper measured;
  e.g. `nd-002` scores 0.746), so a model `reject` on those
  downgrades to `hold` honestly. Eval texts were not edited to the
  threshold; holds still count as troll catch. Founder/integrator
  awareness only.
- **`unavailable` scores as `hold`.** Timeout/network/no-key
  failures keep the raw `unavailable` disposition on the per-item
  record but compare against labels as `hold` (fail-open publishes
  and queues identically, plan 20 wrapper). Failure-path items use
  the same mapping.
- **Tier-2 accuracy in `--full` is diagnostic only.** Report
  records carry the tier-2 verdict/reason/confidence for every
  non-pass line; the gate itself stays tier-1 (plan gate text).
  Hold-labelled lines have no single correct tier-2 outcome, so no
  tier-2 accuracy denominator is invented.
- **Reversal export input is a candidate JSONL, not a queue read.**
  WP-D's queue export does not exist yet, so `--export-reversals
  --in <file>` filters steward-tooling candidates (two distinct
  labellers required, writer-deleted/purged skipped) and appends
  `rev-NNN` items on the dev split only. Integrator: wire WP-D's
  queue export as the `--in` producer; the filter rules are the
  provenance gate either way.
- **Privacy page subprocessor rows need one integrator line.**
  `legal-content.ts` cannot read env at module scope and the
  privacy page is outside WP-F ownership, so `SUBPROCESSORS` stays
  the base six and the page should render
  `subprocessorListForEnv(getEnv())` (or append
  `moderationSubprocessorsForModelIds(configuredModerationModelIds(env))`)
  when WP-B's registry lands. Until then the static copy states the
  derived-list rule in prose and names no vendor (M14-compliant);
  the new privacy section renders via the page's existing
  `slice(6)` tail with no page edit.
- **Key-presence check only.** The runner checks which env fields
  are set via `getEnv()` values (never `process.env.<KEY>`, never
  logging a value) to refuse early; provider keys themselves are
  used only inside WP-B's `models.ts` when it lands.
- `content.test.ts` and `scripts/moderation-eval.test.ts` sit
  outside the literal Owns list but follow the repo's colocated-test
  convention for the owned files they pin.

Later packages/integrator must know: merge order F-runner after B —
swap the two marked seams (loader factory name, `dispositionForTier1`
+ `computeScreens` -> WP-B exports, `--prompt-version` default ->
`PROMPT_VERSION`), re-run `scripts/vitest.config.ts`, then the first
live founder run is DEPLOY step 5 (envelope approval + gate record in
the settings log before any `enforce` flip). WP-D: bell rendering
imports `MODERATION_CATEGORY_SENTENCES` /
`MODERATION_HIDE_APPEAL_SENTENCE` from `legal-content.ts`;
`second-read-kept` is the only non-hide category sentence. Terms
bump `v1` -> `v2` stays founder/counsel-owned (`claim-action.ts`
untouched here). No DB/schema/env/token changes in WP-F, so
`test:db` and `check:migrations` behaviour is unchanged from WP-A;
simulator untouched.
## 19 strands backend (ST4, branch st/4)

Built exactly plan 19 (`docs/backend/19-strands.md`, D-52): parent
links, `strand_knots`, collision, per-strand caps/knots, path-only
fan-out, per-strand feed fullness, and the thread-moved wire shape.
Baseline regenerated (pre-launch, no compat shim); the simulator is
untouched and still the default provider.

Deviations and compact choices, recorded per the brief:

- **Custom SQL amended in place** (outside the Owns list, required
  for the plan to function at all): the plan 08 "fanout.ts" does not
  exist as a file — fan-out lives in the `fanout_stitch_notifications`
  definer (0002) and the publish-tx handoff. The stitched branch now
  walks the new stitch's parent chain in SQL and notifies only those
  writers (knotted stays whole-thread). The insert guard (0003) now
  measures the parent path (length + stored unit sums) and checks
  twice-in-row against the parent hand; `parent_stitch_id` joined the
  immutability list. Grants for `strand_knots` added in 0004.
  `errors-map.ts` maps the guard's new message (`strand path is
  full`) to `knotted`.
- **Counter CHECKs relaxed** (plan 19 is silent): `threads`
  stitch_count 0..24, word_count 0..1500, char_count 0..4500;
  `stitches.seq` and `read_markers.seq` 1..24 (3 strands × 8). The
  counters stay whole-thread totals; caps are per strand in the tx.
  The composite FK target `(thread_id, id)` is an inline UNIQUE
  constraint (a separate index is created after the FKs and the
  migration fails). Smoke catalog + red-team S34 bounds updated.
- **`thread-body.ts` touched** (not in Owns, required): the cached
  body gains `parentStitchId` per stitch and `knottedEndIds` per
  thread; overlay derives strands from them. `OpenCandidate` gains
  required `allStrandsAtCap`; the candidate SQL's whole-thread
  counter prefilter is gone (fullness is per strand over visible
  rows, stored counts along parent walks). Fixture isolation that
  relied on fake counters (`stitch_count = 8`, jobs' `word_count =
  500`) moved to `last_stitch_at` past the golden LATER everywhere
  (search, moderation, poll, jobs, red-team linkage/cache) —
  knotting instead would pollute the knotted walk; the seed
  script's chain now sets A2's parent explicitly.
- **Publish order**: D-52/sim order (signature lock before parent
  resolution, collision, targeted gates, split limits, word room).
  One deliberate precedence change from the old server: a
  signature-mismatched twice-in-row attempt now answers
  `not-allowed`, not `twice-in-row` (05 test updated; the twice
  proof uses the locked signature). Spool is spend-checked inside
  the tx with the gates (domain order) and debited as before; a
  refused verdict debits nothing (asserted). Word-room overflow
  keeps the server's existing `too-long` (the sim's `thread-full`
  divergence pre-dates this plan). Note the unit caps are
  unreachable through cores today (8 stitches × 50 words < 500;
  8 × 120 < 1500) — the stitch-count cap binds first; the code
  paths are symmetric and trigger-guarded.
- **Wire shape (option A)**: `actions.addStitch` returns
  `{ok:true,stitch} | {ok:false,code:"thread-moved",newStitches}`;
  `defaultHttpTransport` converts the failure arm back to the
  thrown `StitchedError` (noted in both file headers). Proven by
  `src/data/default-transport.test.ts` (mocked action) plus core
  integration; a direct action call in the DB suite was dropped
  because the harness cannot mint a signed better-auth cookie
  (`signed-out`). No standalone port-54050 harness exists in the
  repo — the conformance suite's arms are the sim and
  http-client-over-sim (full green), the server verdicts are the
  05/19 integration suites on real Postgres.
- **Your-move untouched**: poll-service/your-move keep
  whole-thread published-order semantics per the plan's
  coordination note; ST2 aligns them.
- **Poll fan-out cases** live in the 05 suite's strand block and
  the schema-invariants fan-out test (updated to path semantics:
  the seq-3 fan-out reaches its two path writers; the anonymous
  reply reaches one). The invariants twice-in-row/full-thread
  guard legs pass unchanged over parent-linked fixtures.
- **Fixture parent backfill**: every direct `insert into stitches`
  fixture now sets `parent_stitch_id` (previous stitch by seq, or
  the seq−1 subquery in shared helpers) — reads, hand-marks,
  handmarks, search, moderation, poll, invariants, red-team
  (anonymity/cache/observer), e2e moderation, seed script.
  Opening-only inserts unchanged.

Verification (port 54051): `check:migrations` green; fresh-cluster
`test:db` green including new suites (`src/db/schema/strands*`,
05 strand block, 06 strand block, `tests/redteam/strands*` wired
into `run-redteam.sh`); conformance suite green both arms.
Pre-existing shared-DB parallel flakes (reveal cap, rank band/job,
hand-mark prune) reproduce on the untouched ST0 base (verified in
a separate worktree: hand-mark + rank failures); the golden-order
and knotted-walk variants were ST4 isolation regressions, fixed
above by moving every suite to date-based isolation. Two
consecutive `test:db` greens on 54051 were achieved after the fix
(the reveal-cap leg flakes intermittently on both bases). Later
plans must know:
ST2 — `thread-body` cache shape changed (parent + knot ends);
ST3 — the collision payload arrives exactly as the sim's
`thread-moved` (descendants, publish order, mine relative to the
caller); nothing in `src/sim` changed.

## strands integration

Merged on `st/all` in the briefed order — `st/1` (diagram primitive,
fast-forward), `st/4` (plan 19 backend), `st/3` (composer/card/bell;
its branch already carried main's ui1 round), `st/2` (thread page) —
then `git merge main` reported already-up-to-date (main `9b916f3`
arrived via ST3's merge). Docs conflicts (CONCEPT/DESIGN) union-merged
keeping every package's section; the one code conflict
(`thread-view.tsx` imports: ST3's card footer vs ST2's strand page)
resolved as the union, both behaviours intact. `http-client.ts`
auto-merged clean and carries both ST4's transport-ready
`thread-moved` conversion and ST3's card/bell changes (verified by
grep + the http-client and conformance suites).

Integrator wiring (the packages were built against stand-ins):

- **ST2 stub deleted**: `strands/thread-diagram.d.ts`, the fixture
  stub, and the vitest alias are gone; tests run against the real
  diagram. `diagramModel` now returns ST1's shapes — `DiagramStrand[]`
  and the `hands` colour `Map` (`threadColors`). When nothing is
  filtered for the reader it goes through ST1's
  `diagramStrandsFromThread(thread)`; with blocked hands it builds
  the same shape from the visible strand views instead, so a blocked
  stitch (words and hand) never draws — the whole-thread adapter
  cannot express that. The page's duplicate header row is deleted
  (ST1's full variant renders its own), and the strip uses ST1's
  `onUnfold` button instead of ST2's wrapper button.
- **ST3 targeting connected to ST2 state**: `StitchComposer` takes
  `strandTargetId` + `onStrandPublished`. While armed (and the
  target stands in the strand being read) the aim is that stitch and
  publishing carries `afterStitchId` + `startStrand: true`; the page
  releases the target after the split publishes. The collision
  choices, bell `?s=` landings (verified against ST2's `?s=`
  resolver) and the card's "N strands." footer needed no changes —
  they were already on the merged contract. One new end-to-end test
  publishes through the armed door and asserts the seam call.
- **Pick beat**: picking an ending froze nothing, so the `?s=`
  arrival folded the diagram instantly and the lit-path draw-on was
  never seen. `pickFromDiagram` now freezes the diagram open before
  replacing the URL (mirroring `pickFromChooser`); the existing
  650ms timer folds it. Reduced motion still folds at once.
- **Strip size**: ST1 kept the plan's ~40px but the 360-wide frame
  letterboxed to a ~110px scribble. `STRIP_METRICS` is now 480 wide
  with lanes at margin 0.18 and slightly larger dots — still 40px
  tall, now knot/parting/fringe legible at 390 and 1280. ST1's own
  trim note stands: it remains a slim miniature by design.

Sim/server parity (ST4 semantics vs `src/sim`, both arms green):
publish order, per-strand caps (8/500), whole-thread bounds
(24/1500/4500), split limits, collision payload, per-strand knots
and path-only fan-out all match — the conformance suite (61 tests,
both arms) and the 05/19 DB suites pin them. One divergence fixed:
the server answered word-room overflow `too-long`; the ST0 contract
and the sim answer `thread-full`. The server now throws
`thread-full` at that site. The path is unreachable today (8
stitches x 50 words < 500; 8 x 120 chars < 1500; the
`stitches_unit_bounds` CHECK caps stored rows the same way, so no
DB fixture can seed it either — a first test attempt failed on
exactly that CHECK and was removed).

Verification (port 4490, Postgres 54490): `npm run check` exit 0
(1484 passed; one mid-run load flake in two 5s-waitFor language
tests, green alone and on the final full rerun), zero lint
warnings; `TEST_DB_PORT=54490 npm run test:db` 273 passed;
`next build` exit 0 (no dev server up). Playwright (simulator, one
dev server): the 3-strand loom thread at 390/1280 light/dark —
full diagram, pick -> lit beat -> folded strip -> unfold, one
strand in the column; card meta on the feed; continue a strand;
collision via the panel ("someone stitches while i write") resolved
with "add mine after theirs."; split at a stitch on the 2-strand
seed ("start a strand from here." -> armed -> published, diagram
grows its third ending). 27/27 checks passed; shots in
`docs/shots/strands-int-*.png`, every one inspected (diagram, lit,
strip, unfolded, card, collision, split note/armed/published,
continued, dark variants) — the only ugliness is sim chrome (the
panel toggle), which is deleted with `src/sim`. No new tokens.
Dev server and test Postgres stopped (ports 4490/54490 free).

Open: the composer still receives the active strand's path as its
thread (ST2's shipped seam), so its pre-publish gate counts
max-per-hand along the path rather than the whole thread; the
server/sim enforce the whole-thread rule at publish and refuse in
words. ST3's note stands that your-move keeps whole-thread
published-order semantics (ST2 aligned reading to it).
## seo-a

Shipped (SEO-A routes & indexing, port 4482): root layout
`generateMetadata` (metadataBase www S1, title template,
mode-aware robots S2), per-route metadata on every app page
(legal canonicals/descriptions; `/me`, `/search`, sign-in,
continue, admin, kit always noindex), `robots.ts` (allow all,
disallow only `/api/` + `/kit`, www sitemap), dynamic
`sitemap.ts` (http only: home/legal, knotted visible threads
with knot-day `lastmod` only, named writers, tags with ≥3
knotted; sim/preview `[]`), `manifest.ts`, `icon.svg` +
generated 180px `apple-icon.png` (favicon kept), thread and
writer `generateMetadata` gated on the cached body / D-46
predicate with SSR seeding in http mode (`initialThread` /
`initialProfile`, signed-out overlay), `/tag/[tag]` hubs
(http server-rendered, sim client island, ≥3 knotted to
index, 0 knotted = 404, non-canonical slug 308), MetaLine
tag links repointed to `/tag/<slug>`, h1s on all not-found
pages + root `error.tsx`, and the `src/proxy.ts` widening
below. New homes: `src/lib/seo/indexing.ts` (mode, locales,
labels, robots) and `src/lib/reads/seo.ts` (sitemap/writer/
tag loaders, app_runtime SELECTs only). No new tokens (the
two manifest hexes carry `tokens-ok` mirrors of the layout
viewport pair; proxy 404 body likewise), no `src/ui` change.
Verification: `npm run check` exit 0 (1323 tests; sole
warning is plan 01's pre-existing Vite CJS-config notice in
untouched config files); `TEST_DB_PORT=54482 npm run
test:db` green (24 files, 254 tests, incl. new
`seo.integration.test.ts`); no-env production build curl
suite 38/38 (noindex everywhere, empty sitemap, headers);
http build + seeded local Postgres curl suite 68/68 +
Playwright 15/15 on port 4482 (SSR text/lang/locale/canonical,
real 404s, sitemap contents, tag gates, preview fence).
Every server and Postgres started was stopped.

Deviations and interpretations (smallest sound choices):

- **Real 404 status comes from the proxy, not the page.**
  Measured: under Cache Components the prerendered shell
  streams first, so page/metadata `notFound()` renders the
  branded boundary and title but the HTTP status stays 200
  (Next's loading docs call this the soft-404 case and point
  at a pre-stream proxy check). `proxy.ts` therefore: slug-
  checks `/tag` in both modes (pure URL logic, no DB);
  in http mode only, one indexed SELECT each for `/t`
  visibility, `/w` existence and tag knotted-count, skipped
  for RSC navigations and fail-open on any DB error.
  Simulator `/t` + `/w` keep the client boundary with a 200
  first response (browser-local catalog cannot be known
  server-side) but carry generic noindex heads and never echo
  the URL segment. Proxy 404 bodies are minimal standalone
  HTML (the layout shell never rendered); the in-app
  not-found pages still serve RSC navigations.
- **robots.txt disallows only `/api/` + `/kit`** (technical
  P0-3 over privacy R4's longer disallow list) so the
  noindex on `/me` etc. is actually seen; sim mode allows
  crawling for the same reason (S2). Private-surface
  `X-Robots-Tag` lives in the proxy (host-aware); SEO-C
  should not duplicate the private-prefix stamps in
  `next.config.ts` headers — the security-header set there
  is still entirely C's.
- **Thread description is the opening-words excerpt**
  (technical P0-2/social R2) over privacy R2's generic-only
  line: the opening is the product's own public label when
  untitled, and no byline, hand, count or minute time ever
  joins it (asserted in tests for named openings too).
  `og:type` stays `website` (no article times/authors).
- **Sitemap is dynamic per request** (no `'use cache'`):
  hides/deletes must vanish immediately, and the mode
  decision reads the host. Loaders are bounded at 5000;
  adopt `generateSitemaps()` near that count. Sim returns
  literally `[]` (S2 over technical P0-4's legal-only sim
  sitemap). `localhost` http runs count as indexable (S2
  read as mode + preview-host rule; canonicals always www).
- **Tag hubs**: first page of 20 server-rendered, no
  pagination and no counts anywhere (F9); ≥3 indexable per
  S6 supersedes content R8's ≥1. Search-page tag rows keep
  linking to search; only the reading meta line moved.
- **Thread `lang` sits on the ThreadPage wrapper div**
  (not the article) and `dir` is untouched — article-level
  `lang`/`dir` is SEO-C Q5 and `thread-view.tsx` was kept
  to the one-line MetaLine href change. Home feed is not
  SSR-seeded (P0-1 names t/w only; Q4 is C's). Root layout
  metadata reads headers per request, so legal pages are
  ◐ PPR rather than static ○ (C Q9 may revisit).
  `global-error.tsx` is likewise left to C's Q3.
- **Search nonce**: verified absent from `<head>` in both
  modes; Next's flight payload echoes the request URL
  itself (framework behaviour, F10's disclosed log exposure
  unchanged). No tag interpolates `q` anywhere.

Later packages must know:
- SEO-B: A emits no `og:image`/`twitter:image` anywhere —
  your file conventions own them post-merge (per-thread
  typographic image + root/profile fallbacks, `?v=` content
  hash, hidden → 404 from the route itself; the proxy's
  exact-path regexes ignore `/t/<id>/opengraph-image`
  subpaths). On seo/a alone those URLs 404 generically
  (verified) — please re-verify visible 200 PNG / hidden
  404 after merge. Thread locale/title/description are
  already in metadata; reuse the `thread:<id>` cache tag
  for the share projection.
- SEO-C: proxy owns X-Robots-Tag (private prefixes +
  sim/preview hosts) and the pre-stream 404s above; add no
  duplicate stamps in `next.config.ts`. Still yours:
  security headers/CSP, `global-error.tsx`, theme-color/
  fonts, `dir="rtl"` + article `lang` (wrapper `lang`
  already SSR'd), DEPLOY.md removal workflow.
- Integrator: after merge, re-run the http curl checks for
  `/t/<id>/opengraph-image` (visible vs hidden) — the one
  brief item this branch cannot exercise alone. Watch for
  two timing flakes under parallel load (`sim caps
  notifications`, sound music scheduling): both reproduced
  on the clean tree / pass alone; final `npm run check`
  above was green with them in tree.

## seo-b social & structured data

Shipped: the public share projection (`src/lib/reads/share.ts`:
viewer-independent, `thread:<id>` tag, 60 s/300 s life, current-minute
withholding, null in sim/no-DB), pure OG helpers + locale +
palette/fonts + JSON-LD builders/components (`src/features/seo/*`),
and eight image routes (root, thread, writer, tag × OG/Twitter).
Cards are typographic 1200×630 (paper tokens as sRGB mirrors in
`og-palette.ts`, Shippori fetched as TTF at runtime): title or opening
words + seam/knot + wordmark only — no pen names, marks, counts, or
dates, verified visually (named + anonymous fixtures). Missing/hidden
thread or hidden opening answers a real 404; root/writer/tag answer
the static generic card. JSON-LD: WebSite+Organization on home (no
SearchAction), thread CreativeWork/DiscussionForumPosting with
headline/excerpt/day-date only, `author` Person+profile URL solely
when the opening stitch is named. Verification: `npm run check`
green (1303 tests; one pre-existing sim timeout flake passes
standalone and once passed in-suite — plan 06 documented it);
`TEST_DB_PORT=54483 npm run test:db` green (255 tests incl. 6 new
projection cases); no-env production build + http-mode run against
local Postgres on port 4483 via curl: images 200 PNG
`Cache-Control: public, max-age=3600`, thread 404s in sim/hidden/
missing, hide→404 and unhide→200 at the same URL, home/thread
JSON-LD in initial HTML with no author for anonymous openings. All
servers and Postgres stopped. No new tokens; no env changes.

Deviations and plan-conflict rulings (plan wins over the papers):

- **Loader placement.** The DB-reading projection lives in
  `src/lib/reads/share.ts` (plan 06 layer), not `src/features/seo/`
  as the package list literally says; features cannot read the
  database. Pure shaping (headline/excerpt/version/locale/JSON-LD
  builders) is in `src/features/seo/`. `lib/reads/share.ts` imports
  `shareVersion` from features/seo (one pure helper; cf. the
  bell-payload test precedent).
- **404 over generic card (S3 over social R3/R6, privacy R6, F11).**
  Missing/hidden thread image = 404 text, including sim mode.
  Root/writer/tag fallbacks are the static generic card exactly as
  S3 says: no writer pen-name card and no profile loader (social
  R4 dropped); the URL pen name/tag is never read or rendered.
- **Versioning via `?v=`, not `generateImageMetadata`.** Probed on
  Next 16.5.1 + Cache Components: metadata-id routes prerender (SSG)
  and keep serving the stale PNG after a hide — `updateTag` does not
  purge them, and `connection()` in the handler 500s prerendering.
  Thread routes are therefore dynamic (ƒ) handlers that re-read the
  projection per request (real hides purge `thread:<id>` instantly;
  my raw-SQL probe needed the 60 s cache life to lapse). The page
  metadata must carry `?v=<projection.version>` — helpers
  `threadOgImagePath`/`threadTwitterImagePath` in `og-text.ts` mint
  `/t/<id>/opengraph-image-1vhq0h?v=…` (Next's per-route hash;
  stable across 3 builds, re-verify in the build table if the
  segment moves). With no explicit metadata images the file
  convention still emits the working unversioned URL.
- **Fonts are a runtime fetch, wordless fallback intact.** Satori
  takes ttf/otf/woff only, so `og-fonts.ts` fetches the full
  Shippori Mincho TTF (~8.3 MB) from Google Fonts once per instance
  behind `'use cache'` (uncached IO 500s the SSG attempt). Scripts
  the serif lacks (Hangul, non-ja Han, Arabic, Hebrew, Cyrillic,
  Greek, Devanagari, Thai, Vietnamese stacked diacritics, emoji)
  render the wordless card — never tofu; words still travel in
  text tags/JSON-LD. No font files committed.
- **Palette and styles.** Hexes live only in `og-palette.ts` with
  per-line token-mirror comments (tokens-ok); card styles are named
  consts, so no `style={{…}}` appears. `check:tokens` untouched.
- **`runtime` export removed.** Cache Components rejects
  `export const runtime` at build; the default runtime serves the
  postgres-backed routes fine.
- **Mounts in routes-package files (minimal, recorded).** Home
  `page.tsx` gained `<HomeJsonLd/>`; thread `page.tsx` gained a
  `ThreadJsonLdLoader` rendering `<ThreadJsonLd/>` from the
  projection (nothing in sim/hidden). SEO-A: preserve or re-mount
  these when rewriting both pages for SSR/metadata.
- **Invalidation: zero edits to plan 06/10 files.** The projection
  shares the `thread:<id>` tag and its 60 s life, so existing
  post-commit `invalidateThreads` calls (publish/knot/hide/unhide/
  delete) already purge it; `invalidateShareProjection()` in
  `share.ts` names the dependency. The plan's one-import-line
  allowance was not needed.

For the other packages (must know):

- **SEO-A:** set `metadataBase` from `SITE_ORIGIN`
  (`src/features/seo/site.ts`, www per S1) — until then og:image
  resolves to localhost:3000 (build warning). Thread
  `generateMetadata`: load `getPublicShareProjection(id)`; null →
  generic + 404 handling per your package; title via
  `threadHeadline`, description via `threadExcerpt`, locale via
  `ogLocale(lang)`, images via `threadOgImagePath(id, version)` /
  `threadTwitterImagePath(id, version)` (1200×630, `image/png`,
  alt = headline). Writer/tag pages: set no images (static generic
  file cards apply; writer existence must not leak through OG).
  Tag hub (S6): B's `tag/[tag]/opengraph-image` already sits in the
  segment and applies once your page lands; it renders no tag text.
- **SEO-C:** server-side font fetch (`fonts.googleapis.com` /
  `fonts.gstatic.com`) is unaffected by browser CSP; no header
  changes needed from B. Image `Cache-Control: public,
  max-age=3600` is set on the responses themselves.
- **Integrator:** grep the build table for
  `opengraph-image-1vhq0h` when confirming `THREAD_OG_ROUTE_HASH`.
  Pre-existing warnings in `npm run check` output (Vite CJS-config
  notice, jsdom canvas/navigation notices, metadataBase warning
  until A lands) are base-tree noise; no new warnings from seo-B
  files. Simulator untouched.

## seo-c quality

Shipped: sitewide security headers + staged report-only CSP (SRI on,
never nonces) in `next.config.ts` via `src/lib/security-headers.ts`
(buildHeaders/contentSecurityPolicy/simModeNoindex, unit-tested):
HSTS, nosniff, strict-origin-when-cross-origin referrer (search and
/sign-in/continue keep no-referrer), Permissions-Policy,
X-Frame-Options DENY, `poweredByHeader: false`, no enforcing CSP.
Private routes (`/me`, `/search` incl. subpaths, `/sign-in*`,
`/admin/:path*`, `/kit*`) carry X-Robots-Tag noindex; legal pages
carry `Cache-Control: public, max-age=3600`; simulator serving
(no DATABASE_URL or demo flag at build) stamps X-Robots-Tag
sitewide. Fonts: latin-ext added, display swap explicit, fallback
stacks documented. Theme-colour viewport now mirrors --st-paper
exactly (#f5f2ea/#181612, computed). Lazy client Sentry behind
NEXT_PUBLIC_SENTRY_DSN. A11y: `threadLangAttrs` (lang, rtl dir for
ar/fa/ur/he, omitted for und) on card/full/feed-card articles and
stitch containers; sr-only h2 on untitled cards in both card
surfaces; MetaLine coarse targets now min-h-11; contrast guard
extended (dyes/seal/danger/ink-soft AA) in the pre-existing
tokens.test.ts; share preview imgs carry width/height (1080x1350).
DEPLOY.md gained the search/archive/unfurler removal workflow +
PITR close-out re-check, and `scripts/check-seo-privacy.sh`
asserts headers/noindex/robots/sitemap/date-only lastmod.
`e2e/seo-c/headers-perf.spec.ts` covers headers in both modes and
the LCP/CLS/INP probe. Verification: `npm ci` 0; `npm run check`
exit 0 (typecheck+lint zero warnings+tokens+tests; one
intermediate run hit the known sim perf#14 load flake — passes
isolated and in the final run, sim test imports no seo-c file);
`TEST_DB_PORT=54484 npm run test:db` 0 (23 files, 249 tests);
no-env production build 0 and env production build 0; sim server
on 4484: all headers, sitewide noindex, theme-color, SRI
integrity attrs, continue-script hash matches served HTML,
Playwright 17 passed; http server on 4484 (same tree, local
Postgres 54484): no sitewide stamp, private routes still fenced,
`/api/health` db:true, Playwright headers 14 passed/1 skipped;
checker script 0 failures in both modes (2 warnings: robots/
sitemap routes are seo-a's, absent on this branch). All servers
and the throwaway Postgres stopped and removed. No new tokens.

Deviations and interpretations (smallest sound choices):

- **Q8 japanese subset does not exist for this font.** next/font
  google's font data lists Shippori Mincho subsets as
  latin/latin-ext only (type error verified at build), so
  "japanese" cannot be added; latin-ext was added instead and
  Japanese still falls back to the system serif. display is
  swap, not optional (optional would skip the slice and defeat
  the coverage goal). Closing Japanese coverage needs
  self-hosted files via next/font/local — a founder asset task.
- **Q7 grep acceptance not met as written.** Turbopack emits
  the lazy Sentry chunks (~470 KB) even with the env guard
  statically absent (both formulations probed); they are in no
  page entry/rootMainFiles and are never fetched without a DSN,
  so shipped bytes per page are zero as intended — the literal
  `grep -ri sentry .next/static/chunks` is not empty. Also new:
  `NEXT_PUBLIC_SENTRY_DSN` (env.ts + .env.example) because
  browser bundles only inline NEXT_PUBLIC_*; the old client read
  of SENTRY_DSN could never fire in a browser. Server/edge
  configs unchanged. Founder sets the same value in both names.
- **Sim sitewide stamp is build-env based.** next.config
  headers bake at build: env-at-start flips the app mode but not
  the stamp (fail-closed: still noindexed). Host-based fencing
  for *.vercel.app/demo.* with env set cannot be expressed in
  config — that half is proxy/metadata work (seo-a, privacy R5).
- **Search nonce echo is flight bookkeeping only.** Title/meta
  never echo ?q= (asserted in script + spec); Next serialises
  the request URL in the flight payload. The strict whole-body
  grep in privacy R1 would need the search feature off
  useSearchParams — not a seo-c file.
- **Soft-404 remains on this branch.** /t/<missing> is still 200
  in both modes until seo-a's SSR leg lands; the seo-c spec
  asserts headers on that path, not the status (tighten at
  merge). Same for robots.txt/sitemap.xml (404 here) and the
  not-found <p>-to-<h1> fix (Q3) — seo-a owns those files.
- **RTL seam offsets stay physical-left.** lang/dir are set and
  tested; mirroring seam/knot/number offsets needs an RTL seed
  and a visual pass (no Arabic seed exists). Stitch <article>
  demotion (Q10, optional) skipped: reading tests scope by
  closest("article") and the reveal semantics use it. Q12
  service worker not built (P2, unlisted).
- **CSP observations:** `upgrade-insecure-requests` is ignored
  in report-only (kept for enforcement); inline flight scripts
  report as expected — enforcement needs the Q1 one-week soak
  plus a decision on those. `connect-src` gains the Sentry
  origin only when a DSN parses at build.
- Self-review catch: my first contrast test overwrote the
  pre-existing a11y#13/#14 guard; restored from HEAD and
  appended the new cases using its helpers instead. One
  pre-existing reading.test assertion (untitled card has no h2)
  updated to the Q10 contract.

Later packages must know:
- seo-a: proxy host fencing (demo.*/*.vercel.app with env set)
  is still owed for full S2; real-404 status + not-found h1s +
  error boundaries are yours (Q3); DEPLOY checker's
  REQUIRE_SEO_ROUTES=1 mode turns the two current warnings into
  failures post-merge — run it in the staging drill.
- seo-b: security headers apply to OG image routes too (fine);
  CSP is report-only sitewide — no action needed unless you add
  inline scripts (each needs a hash in security-headers.ts).
- Integrator/founder: NEXT_PUBLIC_SENTRY_DSN is a new env name
  (same value as SENTRY_DSN); CSP enforcement = rename the
  report-only key in buildHeaders after the soak; the
  japanese-font and RTL-seam items above are founder/visual
  follow-ups, not blockers.

## seo integration

Merges on seo/all (port 4485, Postgres 54485): seo/b (f927cf4),
then seo/c (4032ffd), then main — already up to date (main tip
9b916f3 is an ancestor via the seo/a merge; the founder ui1 round
was in seo/all before A merged, and B/C branched at 736c95f
pre-ui1, so the ui1 conflicts landed at the B/C steps below).

Conflict resolutions:

- `(app)/page.tsx`: A's metadata (absolute title, canonical) +
  B's `<HomeJsonLd/>` mount.
- `(app)/t/[id]/page.tsx`: A's SSR seeding + real-404
  `generateMetadata` gate kept; B's `ThreadJsonLdLoader` kept.
  Thread metadata now threads B's helpers as the brief requires:
  after A's body 404 gate, `getPublicShareProjection` shapes
  title (`threadHeadline`), description (`threadExcerpt`),
  `ogLocale` and the versioned `?v=` image paths
  (`threadOgImagePath`/`threadTwitterImagePath`, 1200x630 png,
  alt=headline). A null projection on a body-visible thread
  (the first-minute withholding window, or a read hiccup) falls
  back to A's body label/description/`localeForLang` with no
  image override (file convention applies). `page-metadata.test`
  mocks the share module and covers both paths incl. never-called
  in sim/preview.
- metadataBase, ONE source: `src/features/seo/site.ts` now holds
  `SITE_ORIGIN` + `SITE_NAME` + `SITE_DESCRIPTION`;
  `src/lib/seo/indexing.ts` re-exports the latter two and aliases
  `SITE_URL = SITE_ORIGIN` (robots/sitemap unchanged); the root
  layout's `metadataBase` reads `SITE_ORIGIN` directly; B's
  duplicate literals in `json-ld.tsx` deleted.
- X-Robots-Tag duplicates removed (A note + brief): the proxy
  owns the header per request (private prefixes, simulator mode,
  preview hosts; identical `noindex, nofollow, noarchive` value).
  `NOINDEX`/`simModeNoindex` deleted from
  `src/lib/security-headers.ts`, the `/sign-in`|`/admin`|`/kit`
  config rules dropped, `next.config.ts` env args trimmed, unit
  test now asserts no config rule stamps the header. Beyond
  duplication: C's sim stamp was build-env baked, so a sim-built
  image started with DATABASE_URL would noindex indexable http
  pages; verified fixed — the no-env build below serves
  indexable pages with no sitewide stamp in http mode.
- `NEXT_PUBLIC_SENTRY_DSN`: already present in `.env.example`
  and `src/lib/env.ts` from seo-c; verified, no change needed.
- `THREAD_OG_ROUTE_HASH` = `1vhq0h` confirmed against the build
  table (`/t/[id]/opengraph-image-1vhq0h`, ƒ).
- `global-error.tsx` fell between the packages (A left it to C,
  C did not ship it): added by the integrator mirroring A's
  `error.tsx` (own html/body, imports globals.css, token
  classes, quiet copy, no error/digest in DOM) +
  `global-error.test.tsx`; `error.tsx` comment updated. C's
  e2e missing-thread test tightened to the real-404 contract
  (404 http / 200 sim, per A's recorded deviation).
- ui1 vs seo-c cards (`feed-card-view.tsx`, `thread-view.tsx`
  CardThread): the ui1 CardTitle/CardFooter hierarchy kept;
  C's `threadLangAttrs` (lang + rtl dir, omitted for und) on
  card/full/stitch articles and the sr-only h2 on untitled
  cards kept; MetaLine `pointer-coarse:min-h-11` kept, and the
  same target fix applied to ui1's CardFooter tag row (C's
  a11y test caught it there). `reading.test.tsx`: merged
  untitled-card test (sr-only h2 + ui1 footer link); restored
  ui1's card-tag expectations (`search #tag` -> `/search?q=`)
  — A's two card tests asserted the pre-ui1 MetaLine-on-card
  and were red since the seo/a merge, while A's full-page
  MetaLine hub links (`open #tag` -> `/tag/<slug>`) stand.
  Card tags therefore still link search (ui1) where the full
  meta line links hubs (A) — both recorded contracts kept;
  unifying is a founder call. C's `a11y-seo.test` fixture gained
  the required `dailyLineId`/`dailyLineHead` defaults.
- Zero warnings, end to end: the Vite CJS-config notice is
  suppressed via `VITE_CONFIG_NATIVE_IGNORE_WARNING=true` in
  the `test`/`test:db` scripts; the three jsdom "Not
  implemented" notices (wall-sheet anchor click, search Enter,
  share native-share canvas) fixed at source — anchor/submit
  default-navigation guard in `src/test/setup.ts` (handlers
  still run) and a null-context mock in the native-share test
  (same soft-fallback path, no notice).

Verification (one no-env production build, port 4485; throwaway
Postgres 54485 seeded with a named knotted thread, an anonymous
es knotted thread, a third noche knotted thread, an open
thread, a hidden thread, a solo-tag thread, writer
"moth light"; seed script deleted uncommitted):

- `npm run check` exit 0 (1478 tests, zero warning lines);
  `TEST_DB_PORT=54485 npm run test:db` exit 0 (260 tests).
- Sim run (no env): curl suite 32/32 — meta + single
  X-Robots-Tag noindex everywhere, empty sitemap, robots ok,
  security headers + report-only CSP (no enforcing CSP, no
  X-Powered-By), theme-color `#f5f2ea`, home JSON-LD parses
  (WebSite+Organization, no SearchAction), root OG 200,
  thread OG 404 (no DB per S3), manifest ok, search nonce
  absent from title/meta. `check-seo-privacy.sh`
  REQUIRE_SEO_ROUTES=1: 0 failures 0 warnings. Playwright
  seo-c: 17/17.
- Http run (same build, DATABASE_URL/MIGRATION + BETTER_AUTH/
  CRON/FEED_ORDER/EMAIL_HMAC secrets at start): curl suite
  49/49 — no sitewide stamp on `/`, canonical www URLs, SSR
  title/opening/lang/locale pre-JS, thread JSON-LD parses
  (named opening: Person author + profile URL + day date;
  anonymous: no author key), real 404s (hidden/missing
  thread, missing writer not echoed), writer 200, tag gates
  (noche indexable listing knotted, solo noindex, slug 308),
  sitemap contents (knotted+named+indexable tags only,
  date-only lastmod), OG 200 png `max-age=3600` (versioned
  route, anon + writer generic) and hidden-thread OG 404,
  private routes still fenced, preview-host fence. Playwright
  seo-c: 16 passed + 1 skipped (sim-only sitewide test).
- Hide flow live: SQL-hide the named opening -> page 404 and
  sitemap drop immediately; OG still 200 inside the 60 s
  projection cache (raw SQL bypasses the post-commit
  `updateTag` a real steward hide performs), OG 404 after the
  lapse at the same URL; unhide -> OG and page 200 after the
  lapse.
- Every server and the Postgres started were stopped and
  removed.

Deviations / follow-ups for the founder:

- `/tag/[tag]` logs sync-IO `new Date()` prerender errors per
  request (seo.ts minute-bucket read during the PPR shell
  attempt). Pre-existing in A's files (untouched by B/C here),
  functionally recovered through the dynamic hole (hubs serve
  correctly); worth an A follow-up (`await connection()` ahead
  of the tag loaders or a cached loader).
- Compose tests (debounce/timeout) flake under heavy machine
  load: passed isolated 109/109 and in the final check at low
  load; unrelated to SEO files.
- C's recorded follow-ups stand: CSP enforcement after the
  report-only soak, Japanese font subset via `next/font/local`
  (founder asset), RTL seam mirroring (visual pass).
- Http runs need `FEED_ORDER_SECRET` set (plan 01 env set);
  without it the open feed throws and home renders empty —
  first http start here omitted it, caught by the Playwright
  perf leg, fixed by env, not code.

## seo review fixes

Tag prerender fix (the deviation above, closed): the /tag hub
loader buckets by the current minute from the JS clock, and the
headers() read ahead of it does not exempt a later sync read
under Cache Components — every runtime prerender logged the
sync-IO `new Date()` error (reproduced 1:1 per request in http
mode). `ResolvedTag` now awaits `io()` and passes
`{ now: new Date() }` into `getTagPage`, so the loader reads no
clock of its own and feed parity is unchanged (regression test
`src/app/(app)/tag/[tag]/page.test.ts` pins io() before the read
plus the sim short-circuit; build and runtime logs are clean).

Dispositions for `seo/review-privacy.md` (P1–P11), each verified
against source before acting:

- Fixed P2+P5 (host gates): `resolveIndexing` now allowlists
  hosts — canonical www/apex and loopback index in http mode;
  every other host (staging custom domains, aliases, previews)
  is noindex, so a staging deploy sharing the production
  database can no longer serve indexable pages or a sitemap.
  Absent host still indexes (prerender/tests; real requests
  always carry one). `normalizeHost` (lowercase, port strip,
  one trailing dot) backs both the allowlist and
  `isPreviewHost`, and `resolveClientMode`'s demo. check is
  case-insensitive. The proxy's X-Robots-Tag stamp now follows
  `resolveIndexing` instead of sim-or-preview, so header and
  meta cannot drift. Tests: indexing.test + client-mode.test
  gained staging/apex/spelling cases.
- Fixed P3 (OG cache after hide): thread cards now answer
  `private, no-store` (`THREAD_OG_CACHE_CONTROL`, within
  D-42's ≤3600 cap) instead of `public, max-age=3600`, so no
  shared cache serves a hidden thread's PNG at its old URL.
  The static generic card keeps the bounded public cache.
  Unfurler-side copies remain TTL-bound as DEPLOY.md already
  states honestly.
- Fixed P4 (ungated callers): `ThreadJsonLdLoader` and
  `resolveThreadOgImage` now take the same
  `resolveRequestIndexing` gate as metadata — a sim-forced
  deployment sharing a database env no longer renders real
  JSON-LD or serves real OG PNGs. Verified live: with
  DATABASE_URL set, a demo Host gets zero ld+json blocks and
  a 404 OG while localhost/www serve both. Tests:
  `page-jsonld.test.ts`, og-card gate cases.
- Fixed P6+P8 (checker coverage): `scripts/check-seo-privacy.sh`
  gained always-on host-fence assertions (preview, trailing-dot
  preview, staging, uppercase DEMO) and fixture-driven checks
  (`SEO_CHECK_THREAD_ID` asserts the advertised og:image path
  resolves to a PNG on this origin — the route-hash tripwire;
  `SEO_CHECK_HIDDEN_THREAD_ID` asserts generic 404 plus sitemap
  omission; `SEO_CHECK_ANON_PENNAME` asserts 404). Run live
  against the seeded 4486 server: 0 failures, 0 warnings. The
  hardcoded hash still matches the build table (`1vhq0h`).
- Rejected P1 (sim-mode 200 for missing pages): verified real
  as plan-S9 non-compliance, but no server-side fix exists —
  the sim catalog is browser-local, so the server cannot know
  whether a thread/writer exists; checking the seed catalog
  would 404 user-created sim threads and breach the sim
  layering rule. The deviation stands as already recorded
  above; sim is noindex everywhere, so no index harm. S9
  needs the sim carve-out recorded in the plan.
- Rejected P7 (first-minute OG 404): verified, but the window
  self-heals within the minute and fails safe (404 image, no
  disclosure past the public thread page itself, whose body
  the feed rules never withhold). Noindexing the fallback
  would also withhold threads whose projection merely hit a
  transient read failure — worse than the cosmetic unfurl gap.
- Deferred P9 (minute timestamps in SSR flight): the shape is
  the frozen client contract (plan 04 parity, D-37 minute
  truncation); the review itself asks for no launch change.
  PRIVACY.md F13 already carries the day-bucket requirement
  for the backend contract to build.
- No action P10/P11 (Info): CSP stays report-only per S7 until
  the planned soak (watch items noted in the review stand);
  the 5000-entry sitemap ceiling is the documented
  `generateSitemaps()` revisit point in sitemap.ts, a
  discoverability limit with no leak.

Verification: `npm run check` exit 0, zero warnings;
`TEST_DB_PORT=54486 npm run test:db` green on the final run
(25 files, 260/260). Earlier attempts flaked in rotating
time/state-sensitive tests none of which touch SEO files
(golden parity, jobs rank — the latter also failed on the
untouched base — hand-marks FK, reveal cap, anonymity
snapshot day), worst while sibling agents held the machine at
load ~7; a serial single-worker run flaked once the same way.
Runtime proof on port 4486/Postgres 54486
http mode: zero sync-IO errors in build or server logs across
tag/sitemap/thread/writer/OG requests; host gates, JSON-LD
gate, OG cache headers, and the extended checker all asserted
live as above. Every server and cluster started was stopped.

## moderation integration

Branch `mod/all` (= WP-A) + `mod/b`..`mod/f` merged in that order
(docs conflicts unioned via `git merge-file --union`), every seam in
the WP-B..F sections above closed, then `main` merged after the
strands-shipped flag (strands: thread splits, per-strand caps,
`afterStitchId`/`startStrand`). No live model API call was made at
any point: registry paths were exercised only by injected fakes.

Seams closed:

- One deterministic screens/hash implementation: WP-B's
  `deterministicScreens`/`textHash` in
  `src/lib/moderation/deterministic.ts` now backs the publish flow
  (`src/lib/writes/stitch.ts` — interim `computeWriteScreens`,
  `moderationTextHash`, and per-screen copies deleted), the sim fake
  (`src/sim/moderator.ts` — local mash/spam/repeat/routing deleted;
  the fake model's own verdict rules, incl. its legal-reading
  breakdown, remain as model emulation, corroborated by WP-B
  screens), the eval runner (`scripts/moderation-eval.ts` — local
  screens/`dispositionForTier1` routing deleted), and the tier-2
  worker cache (`review-worker.ts` — local `textCacheHash` deleted;
  it hashed `form\ntext` where publish hashed `form\0text`, so
  second-read keeps never matched publish lookups before).
  `stitch-moderation.test.ts` rewritten against WP-B behaviour.
- Publish wiring calls WP-B's `moderateAtWriteDetailed(moderator,
  input, { screens, mode, timeoutMs })` (was the disposition-only
  wrapper with no screens, so legal quarantine fired only via the
  reason). `WriteModerationResult.computedDisposition` carries the
  enforce-shaped value to the attempt row in observe mode.
- One `PROMPT_VERSION` (WP-B `prompts.ts`): stitch.ts stamps it
  (interim `wp-c-interim-2026-12-12` deleted), the worker defaults
  to it, `submitSecondRead` defaults to it, the eval runner
  defaults to it (was literal `"unversioned"`), sim records stamp
  it (`SIM_PROMPT_VERSION` re-export), and the cleanup-auth cron
  route passes it (WP-D seam).
- Eval runner loads production moderators via the new
  `createModeratorForModelId(modelId, env)` alias in `models.ts`
  (eval-only ids permitted there only); loader refusal path kept
  for a missing factory. The runner's tier-2 diagnostic validation
  stays local (it reports invalid shapes the production wrapper
  would map to refusal — diagnostic only, noted WP-F).
- Composer second read matches WP-D: new `requestSecondRead`
  Server Action (`src/data/actions.ts`) binds `submitSecondRead`
  (thread form fetched so the cache key matches publish), exposed
  on the data layer (`StitchedClient.requestSecondRead?`, http
  transport arm) and implemented in the sim (attempt + settle via
  `fakeTier2` + category bell). The composer's computed-specifier
  dynamic import is gone. Opening-form offer still not wired (the
  new-thread sheet keeps the draft and toasts the gentle line;
  recorded deviation from WP-C's handoff — stitch composer only).
- Quarantine-keep fans out: new moderator definer
  `restricted.ai_fanout_stitch_notifications(stitch_id, color_seq)`
  (0006) derives thread/hand/author from the stitch row and inserts
  `stitched` (+ `knotted` when the thread knotted) bell rows;
  `aiPublishQuarantined` calls it in-tx and stamps lead/label.
- Quarantined opening: insert-time hidden thread (server
  `publishTx` sets `threads.hidden_at` with the stitch; guard
  exemption for exactly hidden+quarantined stitches lives in 0003's
  `guard_stitch_insert` so the strands path caps share one body;
  sim mirrors via `InternalThread.hiddenAt`). Tier-2 keep clears
  both stamps (existing); hide keeps both.
- Budget meter reads WP-B prices: worker verdicts now carry serving
  model + usage via `tier2Detailed` when present (plain `tier2()`
  fakes unchanged), and `priceOf` resolves real registry prices
  (zero-price fallback only for unknown ids).
- Privacy page renders `subprocessorListForEnv(getEnv())` (WP-F
  helper) with base-list fallback.
- Grants consolidated: 0007 folded into 0006 and deleted — one AI
  grant file inside the single pre-launch baseline set. Deviation
  recorded: grants are raw SQL drizzle cannot generate, so they
  stay in `drizzle-custom/0006` rather than the generated baseline;
  `check:migrations` still sees exactly one baseline in `drizzle/`.
- Must-match rows, server arm: `MODERATION_CONTRACT_ROWS` now also
  run through the real publish cores (`moderation.integration.test.ts`,
  fake tier-1 routed by `moderateAtWriteDetailed` over WP-B screens
  computed from DB context) beside the sim arm. All 12 rows agree.
- Strands x moderation: tier 1 runs before the thread lock for
  continuing and splitting stitches (`prepareModeration` takes
  `afterStitchId`; previous-stitch context = parent stitch);
  publishTx rolled-back-attempt set gained strands refusal codes;
  sim judge moved before strand gates with parent context. Tests:
  sim + server split/continue cases in the moderation suites.
- Baseline regenerated once for the merged schema (`0000_aspiring_emma_frost`,
  pg_trgm line re-added): strands parent columns + AI tables.
- Integration config: `fileParallelism: false`
  (`vitest.integration.config.ts`) — the tier-2 worker drains the
  global job queue and the reveal cap is database-global, so
  parallel files claimed each other's jobs mid-test once the
  moderation files shared one database. The 02b reveal-cap test is
  now count-aware for the same shared-counter reason.

Verification (port 4510 / Postgres 54510, all servers stopped after):

- `npm run check` exit 0 (1717 passed, zero lint warnings; only the
  baseline Vite/jsdom framework notices every branch prints).
- `TEST_DB_PORT=54510 npm run test:db` exit 0 (333 passed, incl. the
  12-row contract server arm and strands suites).
- `npm run check:migrations` exit 0 (one baseline, matches schema);
  scripts suite 39 passed; `next build` exit 0.
- Playwright sim (`NEXT_PUBLIC_ENABLE_SIM=1`): mash stitch →
  "this one doesn't read as a stitch yet. your words are kept."
  with words kept and the second-read offer present; profane
  sincere stitch publishes. Shots: `docs/shots/mod-sim-*.png`.
- Playwright http (local Postgres, magic-link sign-in, owner
  promoted, seeded attempt/verdict/job/report rows — plan 20
  defines no env fake-moderator switch, so rows were seeded):
  admin queue renders "tier 1 hold · legal-floor · quarantine ·
  review quarantined · mode enforce". Shot:
  `docs/shots/mod-http-admin-queue.png`. (Scratch-cluster setup
  note: `app_moderator` needs `LOGIN` locally; the magic-link
  sender needs `EMAIL_HMAC_KEY` >= 32 chars or sends suppress.)

Open issues:

- Opening-form second-read offer unwired (see above).
- A quarantined stitch that itself caps/knots a strand keeps its
  knot rows if tier 2 later hides it (mirrors moderator hides
  generally); keep clears stamps and fans out correctly.
- Observe-mode attempt rows record `computedDisposition`; dashboards
  reading raw `disposition` must use the verdict/reason columns.

## moderation review fixes

Privacy/security re-review of AI moderation (findings F-1..F-17 in
`stitched-workers/moderation/review.md`) fixed on `mod/fix`, with the
binding Opus rulings from the brief. One regenerated baseline (D-27);
grants stay in `drizzle-custom/0006_ai_moderation.sql`. No live model
calls anywhere in tests (fakes/stubbed transport only).

- F-1 (fixed): verdicts/attempts store the configured registry id we
  called (`model`, the pricing key); new `provider_model` column keeps
  the vendor-reported id for audit. `callModel` returns both;
  `estimateCostUsd`/budget rollup price by registry id. Integration
  test prices a real `anthropic/claude-haiku-5-5` row end to end:
  80% alarm fires and drains, 100% hard-stops routine claims.
- F-2 (fixed): `REVOKE EXECUTE ... FROM PUBLIC` on every 0006 definer
  (`writer_repeat_bucket`, both `ai_notify_*` arms,
  `ai_fanout_stitch_notifications`); grants only to app_runtime
  (repeat bucket) / app_moderator (AI arms). DB test proves
  app_runtime gets permission-denied on all three AI arms while the
  repeat bucket stays callable.
- F-3 (fixed): `aiPublishQuarantined` refuses to publish when a human
  hide action exists at/after the quarantine minute; the tier-2 keep
  verdict is recorded only. DB test: steward-hid quarantined stitch
  stays hidden+quarantined after a keep, no fan-out.
- F-4 (fixed): tier-2 hides need confidence >= REJECT_CONFIDENCE_MIN
  and a hide-eligible reason (new `tier2HideEligible` +
  `TIER2_HIDE_REASONS`); verdict/reason pairing validated server-side
  in `validateTier2Result` and re-checked in the worker (fresh and
  effect-due paths, second-read included). Ineligible hides become
  steward suggestions (proposed-hide queue state), never applied.
- F-5 (fixed): report intake reopens a stitch at most once per prompt
  version unless new weighted reports arrived since the last same-
  version verdict (M5 24h rule; minute-tie `>=` can reopen once, then
  blocks). Refused/proposed stitches no longer loop every drain.
  DB test: refusal -> no re-read -> new reports -> exactly one re-read.
- F-6 (fixed, Opus ruling): legal-floor quarantine applies in BOTH
  modes (wrapper, over-cap path, publish re-force; tier-2 keep
  publishes a quarantined stitch in observe, AI hides stay
  suggestions). Observe suppresses only low-effort rejects and AI
  hides. Plan 20, D-53, `docs/moderation/plan.md` M8 note, DEPLOY.md,
  and `.env.example` updated accordingly.
- F-7 (fixed): unset `MODERATION_MODEL_T1` is the master off-switch:
  `createModeratorFromEnv` returns null on T2 alone, the drain
  no-ops before reclaim/rollup/intake, the cron route no-ops, and
  `requestSecondRead` refuses. Documented in plan 20 §Env + DEPLOY.
  Tests: unit (T2-only null) + DB (drain creates no jobs, reports stay
  open).
- F-8 (fixed): monotonic `seq` identity columns on
  `moderation_actions` and `moderation_verdicts`; latest-hide,
  queue `reversed`, and latest-verdict reads order by `seq desc`
  (never uuid). DB test: same-minute AI hide then human confirm
  leaves reversal owner-only; queue row reads reversed after unhide.
- F-9 (fixed): monthly spend is one SQL aggregate grouped by model
  over `(created_at, model)` index, priced per model — no full-month
  in-memory scan per drain.
- F-10 (fixed): reversal exports land only in gitignored
  `docs/moderation/exports/` (added to `.gitignore`; `--export-out`
  guarded by `resolveReversalExportPath`, committed set refused).
  Eval runs merge that file but refuse to send production-derived
  (`rev-`) items to any candidate without `--include-production`,
  printing each vendor (model id + label) it would go to.
- F-11 (fixed): `moderation_review_jobs.review_text_id` FK (short
  explicit name `jobs_review_text_fk`); worker processes the job's
  own text, done-marker makes crash retries finish-only (cache
  insert idempotent, marker precedes the notice).
- F-12 (fixed): observe-mode intake and already-hidden job handling
  leave reports open for stewards (enforce still actions them).
- F-13 (fixed): quarantined publishes fire no `stitch_published`
  analytics (`PublishOutcome.quarantined`); keep-stamp and action
  labels never derive from a hidden opening (`hidden_at is null`
  filter; seq=1 self-label fallback in the AI hide arm).
- F-14 (fixed): atomic `rateLimitAllowAndRecord` (single conditional
  upsert) for the ai-write cap in publish + second-read submit, and
  for burst attempts (refused attempts still count). Concurrent-open
  DB test: exactly one judged call at the cap boundary.
- F-15 (fixed): `unhideThread` clears the opening's `quarantined_at`.
- F-16 (fixed): 0003 insert-guard exemption narrowed to the seq=1,
  parentless opening of a just-created thread (`stitch_count = 0`).
  DB test covers both the allowed opening and the refused seq=2.
- F-17 (fixed): `writer_repeat_bucket` skips hidden stitches (DB
  test: hidden exact text -> `none`, visible -> `exact`); worker
  honours `aiHideStitch.applied` (`noop`, no hidden stat);
  `validTier2Result` delegates to the full validator incl. note
  string; `submitSecondRead` validates `form` against the closed
  form set; tier-2 payload frames each stitch separately so a forged
  `hand N:` line cannot pose as another entry. Rejected sub-item:
  the global mash/spam reject-cache legal edge (cache hits already
  require corroborated mash/spam and never override a fired legal
  screen; the writer's second-read appeal remains, and the outcome
  is still unpublished — recorded, not changed). The tier-1
  pass-evasion residual noted under F-4 is likewise unchanged
  (accepted in the review).

Schema changes (one baseline regen): `provider_model` on verdicts +
attempts, `seq` identities on verdicts + actions,
`review_text_id` on jobs, `(created_at, model)` verdict index,
actions `(stitch_id, seq)` index. The regenerated baseline keeps
02a's prepended `CREATE EXTENSION pg_trgm` line, and the jobs FK
carries an explicit short constraint name (auto-name exceeds 63
bytes).

Verification (port 4520 not needed — no server left running;
Postgres 54520 via `TEST_DB_PORT=54520`, cluster stopped by harness;
no live model API calls):

- `npm run check` exit 0, zero warnings (1721 passed, 289 skipped).
- `TEST_DB_PORT=54520 npm run test:db` exit 0 (348 passed).
- `npm run check:migrations` exit 0 (one baseline matches schema).
- `next build` exit 0.

## lifecycle WP-A

Plan 21 WP-A shipped (consent ledger + schema + env + domain/client
stubs), on top of WP-0's plan doc + D-54 commit.

Schema (one baseline regen): `email_consents` (append-only ledger,
partial-unique open row per (user, stream), minute CHECKs),
`email_preferences` (PK user_id, all-off defaults), `email_send_queue`
(WP-C's enqueue/drain table). Grants + tombstone amendment in
`drizzle-custom/0007_lifecycle_email.sql` (0006 pattern): ledger has
no DELETE grant and UPDATE(withdrawn_at) only; `tombstone_self()`
gained deletes for consents/preferences/queued sends (body otherwise
verbatim from 0002); `email_suppressions` persists (F-2). The
regenerated baseline re-prepends the `CREATE EXTENSION pg_trgm`
line. Smoke test's expected table list grew 34 -> 37.

Deviations/refinements (plan doc's signature block updated in-tree):
- `setPreferences` meta gained `emailHmac` (grants must stamp it);
  WP-D's actions resolve it via my_email in-tx, falling back to any
  HMAC already on the ledger, refusing a first-ever grant on a stale
  session rather than storing a blank.
- `withdrawConsent`'s source union excludes "claim" (a claim never
  withdraws); setPreferences maps claim-source diffs to
  preference-centre for withdrawals.
- `DEFAULT_EMAIL_PREFERENCES` lives in domain/rules.ts (types.ts
  stays types-only), with `LIFECYCLE_STREAMS` and
  `emailStreamGranted` beside it.
- actions.ts gained interim get/setEmailPreferences arms (plan 20
  requestSecondRead precedent); WP-D owns the centre surface and may
  re-home them. http-client caches prefs per identity (wiped in
  wipeCaches) and mirrors them into ClientState.emailPreferences;
  signed out it resolves defaults / rejects not-allowed.
- `window` is a reserved word: raw SQL quotes it ("window"); the
  Drizzle column name is unchanged.
- Sim stub is in-memory only (no persisted-state change); WP-S
  persists it behind the panel surface.

For B-H/S: consent.ts is the only writer (ledger + prefs never
diverge); tokens are mint/verify with LIFECYCLE_TOKEN_SECRET;
env helpers lifecycleEnabledOf/lifecycleStreamEnabledOf/
lifecycleLocalesOf/lifecycleGranularityOf/lifecycleFromOf in
lib/env.ts. No sends exist yet: master switch off by default and
WP-B/C not built.

Verification (no dev server left running; Postgres 54540 via
TEST_DB_PORT=54540, harness-stopped):

- `npm run check` exit 0, zero warnings (1745 passed, 296 skipped).
- `TEST_DB_PORT=54540 npm run test:db` exit 0 (355 passed).
- `npm run check:migrations` exit 0 (one baseline matches schema).

## lifecycle WP-B

Plan 21 WP-B shipped (mailer + templates + headers + queue→log
handoff), on WP-A's frozen contracts. Owns-only edits:
`src/lib/email/templates.ts`, `src/lib/email/mailer.ts`,
`src/lib/email/log.ts`, plus three new colocated test files. No
schema, env, or other-package file touched; no real email can send
(no keys; every test uses a stubbed transport).

Templates (`templates.ts`, transactional renderers unchanged):
catalogue of 8 base keys × en/es/ja = 24 (`LIFECYCLE_TEMPLATE_KEYS`),
frozen stream map (`LIFECYCLE_TEMPLATE_STREAMS`, onboarding rides
`line`, return-touch rides `digest`), `lifecycleStreamOf` /
`lifecycleLocaleOf` / `lifecycleBaseOf`. Renderers return
`{subject, preview, text, html}` (hidden preview div in the HTML
twin; no pixel, no UTM): `renderLineLetter` (daily/weekly; the line
head in the body only, `dailyLineId` deep link, weekly doors capped
at 3 thread ids), `renderThreadDigest` (input is `{kind, threadId}`
only — no lead/title/actor field exists to leak; ≤3 lines, empty
throws), `renderInvitePrompt` (F12 `inviterPenName | null`),
`renderOnboardingDoor` / `renderOnboardingRead` (text-free),
`renderReturnTouch` (day14/day30), `renderBoundMonth` (`/me` link
only), `renderProductNote`. EN subjects are the plan table's frozen
strings. Every letter ends with the footer (sender line, postal
address, preference link, unsubscribe link); renderers throw on a
missing footer part. ES/JA copy is draft machine translation in the
catalogue (G5) — native sign-off required before enabling; the
mailer locale gate refuses es/ja sends while `LIFECYCLE_LOCALES`
excludes them. `renderLifecycleContent` dispatches on
`LifecycleContent` (discriminated by template base) — WP-C builds
content, the mailer renders it with its own footer.

Mailer (`mailer.ts`): `createLifecycleMailer(deps)` →
`sendLifecycle({to, userId, stream, templateKey, dedupeKey,
queueRowId?, content})` → outcome value (`sent` / `suppressed` /
`duplicate` / `failed {bounceClass}` / `refused {reason}`:
`master-off` | `stream-off` | `locale-off` | `missing-reply-to` |
`missing-postal-address` | `missing-token-secret`). From =
`lifecycleFromOf(env)` (never `sign-in@`); `replyTo` and
`LIST-UNSUBSCRIBE` / `LIST-UNSUBSCRIBE-POST: List-Unsubscribe=One-Click`
headers ride every send (transport seam gained optional
`replyTo`/`headers`, passed through to Resend's `replyTo`/`headers`
fields — verified against resend 6.34.1 types). Switch-off refusals
return silently; G3 missing-config refusals log via
`captureServerError` code-only (`lifecycle-missing-*`,
route `lifecycle-send`) and never substitute defaults. Template/
content/stream mismatch throws (caller bug). Footer omission is
impossible by construction: the mailer mints WP-A's token
(`buildUnsubscribeUrl` → `/api/email/unsubscribe?stream=…&token=…`,
WP-F shape) and builds the footer itself. `appBaseUrl` dep defaults
to `BETTER_AUTH_URL` (mirroring auth core) — WP-C should pass it
explicitly. Suppressed/disposable addresses take plan 12's silent
path (suppressed log row, no provider call). Dedupe shape frozen:
`lifecycleDedupeKey(templateKey, emailHmac, slot)` =
`<template>:<hmac>:<slot>`; WP-C owns the slot (spool day +
discriminator). Rendering happens before the dedupe claim, so a
content error writes no rows.

Bounce split (frozen for WP-H/WP-C): `classifyBounce({type,
subType})` → `permanent | transient | undetermined` (message never
read); `classifySendError(err)` → `permanent | transient` (429/5xx
transient, other 4xx permanent, unknown transient). The Resend
transport now throws `ResendSendError {providerName, statusCode}`
(name/status only, as before) so classification survives; lifetimes
of existing transactional callers are unchanged (they catch all).

Queue handoff (`log.ts`): `findLifecycleQueueRow`,
`markQueueSent` / `markQueueFailed` / `markQueueSuppressed` /
`markQueueSkipped` — each transitions `queued` → terminal exactly
once (attempts +1, minute-truncated `sent_at` on sent) and returns
whether it landed. The `email_log` insert on the queue row's dedupe
key is the send claim: a losing duplicate drainer returns
`duplicate` and never touches the queue row. WP-C must still claim
rows race-safely at selection (SKIP LOCKED / its own transaction);
WP-B markers only guard the terminal transition.

Deviations (smallest sound choices):
- `product-note` subject is "a note on changes here." (the plan
  table cell is descriptive, not a frozen literal; all other seven
  EN subjects are frozen verbatim).
- Onboarding/return-touch copy is newly drafted quiet copy (the
  growth plan samples only the door mail); return-touch day-30 says
  "weekly is quieter" without naming day counts.
- Preview is a rendered field + hidden div; Resend has no preview
  parameter, so mail clients that ignore the hidden div derive
  preview from the (content-free) opening lines instead.

For C/E/F/H: WP-C passes `queueRowId` + the row's `dedupeKey` and
renders content at drain time (queue schema has no payload column);
WP-E's translator output must fit `DigestLineInput[]` ({kind,
threadId}); WP-F owns `/api/email/unsubscribe` GET-confirm/POST-
one-click and should accept `?stream=&token=` (tokens verify via
WP-A); WP-H uses `classifyBounce` on `event.data.bounce` and
`classifySendError` for send-time classes. Master switch stays off
by default: no lifecycle path sends until the founder sets
`LIFECYCLE_EMAIL_ENABLED=1` plus reply-to/postal/token env.

Verification (no dev server started; Postgres 54572 via
TEST_DB_PORT=54572, harness-stopped):

- `npm run check` exit 0, zero warnings (1777 passed, 301 skipped).
- `TEST_DB_PORT=54572 npm run test:db` exit 0 (360 passed).
- `npm run check:migrations` exit 0 (one baseline matches schema).
## lifecycle WP-C

Plan 21 WP-C shipped (send jobs + cron), on top of WP-A. Owns-list
only: `src/lib/email/send-jobs.ts` (new), the two cron routes,
`vercel.json` daily schedules (`lifecycle-enqueue` 15 0 * * *,
`lifecycle-send` 45 0 * * * — daily-frequency only per G4; the
`functions` glob already covers the new routes). No schema change,
no new definer (the 17-definer freeze holds), no real mail anywhere:
the master switch is off by default and every test delivery is a stub.

Mechanics in `send-jobs.ts`: claimed-timezone due-window selection
(morning 08:00 / evening 20:00 bases, deterministic ±20-minute hash
jitter per writer/stream/day, candidate local days yesterday/today/
tomorrow so a missed cron day still enqueues dated streams), quiet
hours 21:00–07:00 deferred to the next morning slot, DST-gap wall
times skipped (never shifted), kept-today suppression for the line
letter, pause deferral, 90-day daily→weekly and 180-day stop sunset
(spool absence; claim date when never kept), one-per-day cap at drain
with the line letter winning the slot and capped rows rolling to the
next slot, +1h/+6h/+24h soft-failure retries then terminal failed,
master + per-stream kill switches re-checked at enqueue and drain,
G3 refusal (missing LIFECYCLE_REPLY_TO / LIFECYCLE_POSTAL_ADDRESS)
logged code-only via captureServerError with rows left queued.
Enqueued streams: line-letter (daily daily / Monday weekly),
onboarding-door (claim+2) and onboarding-read (claim+7) unpublished
only, return-touch d14/d30 on digest consent capacity-gated by an
unseen stitched/knotted bell row, bound-month on local day 1 after a
kept previous month, invite-prompt once per thread at ≥48h unread.
Stats are counts-only keys safe for runJob's assertCountsOnly.

Recipient/timezone resolution shape (plan 21 §Schema recording):
app_runtime holds no SELECT on writer_profiles.timezone or
users.email (S24) and daily_spool is RLS own-row. Both jobs therefore
work one writer per transaction — set_config with the writer's latest
live session token, then restricted.my_timezone() inside the tx
(spool reads ride the same tx/RLS). The timezone never leaves the tx.
Drain email uses the same tx + restricted.my_email() behind the
`resolveRecipientEmail` deps seam.

Dedupe keys (queue → email_log at send): `lifecycle:<template>:<hmac>:<spoolDay>`
for line/onboarding; `lifecycle:return-touch:d14|d30:<hmac>:<spoolDay>`;
`lifecycle:bound-month:<hmac>:<prevYYYY-MM>`;
`lifecycle:invite-prompt:<hmac>:<threadId>`. WP-E digest rows carry
WP-E's own keys.

Deviations / integrator must-dos (WP-B and WP-E were parallel builds
when WP-C landed; both seams are one-line wirings):
- Delivery seam: deps.deliver (LifecycleDelivery in send-jobs.ts) is
  the WP-B contract — rendering, lifecycle From/Reply-To/RFC 8058
  headers, bounce-class split, and the email_log handoff for delivered
  mail belong to WP-B's mailer. The cron route wires
  `unwiredLifecycleDelivery`, which refuses loudly (rows stay queued,
  counted as failed-retries — see below) so nothing can send until
  WP-B is wired. Integrator: replace it in lifecycle-send/route.ts.
  WP-C writes plan-12-shape suppressed email_log rows itself only for
  the drain-side suppression short-circuit; a seam-returned
  "suppressed" outcome updates the queue row only (WP-B owns its log
  row) — reconcile at integration if WP-B's handoff differs.
- Digest seam: deps.buildDigestRows (WP-E digest-build) is called
  inside the per-writer tx when due (Sunday-evening weekly batch;
  daily-morning batch for daily-line writers). The enqueue route does
  not pass it yet (counts digestSeamMissing). Integrator: pass WP-E's
  builder in lifecycle-enqueue/route.ts.
- DORMANT-WRITER GAP (needs an ADR, founder/integrator): writers with
  no live session are skipped at enqueue (`noSession`) because
  my_timezone() is session-derived, and my_email()'s recent-auth rule
  means dormant writers' rows stay queued at drain
  (`resolveRecipientEmail` → null). Return-touch targets are exactly
  dormant writers, so before first real send the program needs a
  sanctioned resolution (e.g. a lifecycle-only definer or a narrow
  column grant) — WP-C deliberately did not widen grants or add a
  definer inside a WP-C-owned file set.
- Sunset 90-day downgrade is an enqueue-time effective cadence only;
  email_preferences is not mutated and the ledger is untouched.
- product-notes is never auto-enqueued: no trigger or content source
  exists in schema (founder-driven material change). Needs an
  integrator/founder entry point (e.g. a steward action inserting
  queue rows) before that stream can send.
- Routes export POST (plan 21 frozen shape) and GET (Vercel cron
  invokes GET); the wrapper is plan 09's handleCronJob either way.
- kickLifecycleDrain (after() opportunistic drain, advisory-locked on
  a dedicated connection, plan-20 kick precedent) is exported but has
  no call site in WP-C files — normal-traffic routes belong to other
  packages. Integrator: call from a traffic route (e.g. auth) once
  WP-B delivery is wired.
- Unwired-delivery rows burn soft-failure retries (+1h/+6h/+24h then
  terminal failed) if the master switch is turned on before WP-B is
  wired; keep the switch off until integration (default state).

Verification (no dev server started; Postgres 54573 via
TEST_DB_PORT=54573, harness-stopped):

- `npm run check` exit 0, zero warnings outside the runs' own
  banners (1761 passed, 312 skipped).
- `TEST_DB_PORT=54573 npm run test:db` exit 0 (371 passed; 16 new
  WP-C integration tests: weekly/kept-today/sunset/pause/no-session/
  onboarding/bound-month/invite/digest-seam/kill-switch enqueue,
  line-wins cap, suppression, G3 refusal, withdrawn-consent skip,
  retry backoff, master-off drain).
- `npm run check:migrations` exit 0 (one baseline, unchanged).
## lifecycle WP-E

Plan 21 WP-E shipped (digest translator + queue builder), on top of
WP-A. Owns-list only, all new files: `src/lib/notifications/digest.ts`
(translator), `src/lib/email/digest-build.ts` (queue builder), plus
`digest.test.ts`, `digest-build.test.ts`, and
`digest-build.integration.test.ts`. `bell-payload.ts` is read, never
edited. No schema change, no new definer, no mailer import anywhere:
nothing sends (master switch stays off by default; WP-C owns the
switch checks before calling the builder).

Translator API (`digest.ts`): `translateDigestRows(rows, options)`
is pure over stored notification rows; `loadDigestLines(exec,
{userId, now?, fetchLimit?})` derives the poll service's own
re-validation (own-stitch hidden/missing lookup + recipient
thread_blocks) on the caller's executor. Output `DigestLine =
{kind: "moved"|"knotted", threadId, stitchId, at}` — structurally a
WP-B `DigestLineInput` (extra fields never render). Rules: unread
rows only (read = already seen in the bell, never mailed twice),
current-minute bucket held (poll parity), optional exclusive
`since`, newest move per thread with knot-wins ties, ≤3 lines
newest first. `moderation` excluded always; `invited` excluded to
WP-C's 48h prompt; unknown kinds fail closed; a stitched row with
no stitch id, a hidden/missing stitch, or a blocked hand's stitch
produces no line. Text-free by construction: lead/actor/label/colour
have no output field; sentinel tests pin the drop, and production
rows also pass through `toBellRow` as a second suppression check.

Builder API (`digest-build.ts`): `buildDigestRows({sql, userId,
spoolDay, scheduledFor, readLanguages}) -> Promise<0|1>` matches
WP-C's frozen `LifecycleEnqueueDeps.buildDigestRows` seam exactly
(read against the parallel WP-C build). It loads lines, requires an
open digest consent and stamps its HMAC into the dedupe key
`lifecycle:thread-digest:<hmac>:<spoolDay>` (WP-C's key convention;
WP-C left digest keys to WP-E), then inserts one `email_send_queue`
row (`stream=digest`, `template_key=thread-digest`, queued,
minute-truncated schedule) `ON CONFLICT (dedupe_key) DO NOTHING`.
Empty digest, absent/withdrawn consent, and same-day replay all
insert 0. Pure `buildDigestQueueRow` + `digestDedupeKey` (+ frozen
`DIGEST_STREAM`/`DIGEST_TEMPLATE_KEY`) are exported for tests and
integrator flexibility. `readLanguages` is accepted for seam
compatibility and deliberately not applied: bell rows are already
per-writer participations (the bell does not language-filter).

Integrator must-dos:
- Wire `buildDigestRows` in `lifecycle-enqueue/route.ts` (WP-C
  counts `digestSeamMissing` until then).
- DRAIN GAP (needs an integrator decision): the queue has no
  payload column and WP-C's `LifecycleDeliveryInput` carries no
  lines, so WP-B's delivery must re-run `loadDigestLines` at drain
  time (fresh ≤3 lines; `renderThreadDigest` accepts them directly).
  If the writer read the bell between enqueue and drain the fresh
  set is empty and delivery has no skip outcome — WP-C/WP-B must
  decide the terminal handling (my recommendation: treat empty at
  drain as suppressed queue-only, never retry-as-failure).
- The builder never marks bell rows read and never checks the
  master switch: a sent digest's rows stay unread until the writer
  read-alls the bell, and WP-C's switch checks gate enqueue/drain.
  If the program later wants mark-on-send, it belongs in WP-B's
  delivery outcome path, not here.
- Confirm the dedupe shape against WP-B's `email_log` handoff: the
  queue key moves into `email_log` verbatim at send (HMAC form, no
  writer id, matching plan 12's log shape).

Verification (no dev server started; Postgres 54575 via
TEST_DB_PORT=54575, harness-stopped, port free after):

- `npm run check` exit 0 — typecheck, lint, tokens, and tests all
  green (1767 passed, 302 skipped; 22 new WP-E unit tests).
- `TEST_DB_PORT=54575 npm run test:db` exit 0 (31 files, 361
  passed; 6 new WP-E integration cases: happy-path row + dedupe
  replay, no/withdrawn consent, hidden stitch, blocked hand, read
  rows).
## lifecycle WP-F

Shipped: `src/app/api/email/unsubscribe/route.ts` (GET confirm page
+ POST one-click/form, no login wall) and
`route.integration.test.ts` (6 cases). No real mail exists anywhere
in this package; the master switch is untouched and stays off by
default.

Link shape frozen here for WP-B (footer link and the
`List-Unsubscribe` URL): `/api/email/unsubscribe?u=<userId>&s=<stream>&t=<token>`
with WP-A's `mintUnsubscribeToken` hex. GET never writes (prefetch
safety) and renders a confirm form naming the stream in plain words
(`today's line letters`, `thread digest letters`, etc.). POST
withdraws exactly the named stream through `withdrawConsent`:
source `one-click` when the RFC 8058 `List-Unsubscribe-Post` header
is present, else `unsubscribe-link` (the form). Already-withdrawn
replays answer the identical 200 shape; every token failure (bad
token, wrong stream, forged user, missing params) answers one
identical 400, so a probe confirms nothing about accounts.

Deviations and interpretations (smallest sound choices):

- **Preferences sync by targeted UPDATE, not `setPreferences`.**
  `setPreferences` diffs prefs-against-next, so a ledger-only grant
  (no prefs row yet) would read was=false and never withdraw; and a
  bare `withdrawConsent` would leave the prefs row claiming a stream
  the ledger closed. WP-F therefore calls `withdrawConsent` (the
  legal truth, first) then updates only that stream's prefs column
  (line: cadence off + window null), minute-truncated. A missing
  prefs row needs nothing (all-off defaults). Sequential, like
  WP-A's own multi-statement writer (no tx plumbing through
  `ConsentDeps.sql` typing).
- **Rate limiting via the store primitives, one IP bucket.**
  `RATE_LIMITS` is plan 03's frozen table (its unit test pins the
  key set) and outside this package's Owns, so the route records
  hits directly with `tryRecordRateLimitHit` under limiter
  `unsubscribe-ip` (30/60s per hashed IP, plan 03's `ipSubject`/
  `getClientIp`), fail-closed: a store error is 503 with no write,
  over-limit is 429 + `Retry-After`. No per-target bucket: a global
  per-victim bucket would let anyone lock a writer's unsubscribe
  out for an hour with 20 garbage requests, while the HMAC token
  space already makes distributed guessing inert. Integrator may
  promote the numbers into `RATE_LIMITS` later; the limiter name
  and DB rows carry over unchanged.
- **Withdrawal source is routed but not persisted.** WP-A's ledger
  `source` column records the grant; `withdrawConsent` stamps only
  `withdrawn_at`, so one-click vs unsubscribe-link is not stored
  today. Recorded here for the integrator (schema is WP-A's; a
  `withdrawn_source` column would be a baseline question, not WP-F).
- **Pages are unstyled plain HTML.** `check:tokens` rejects raw CSS
  in route strings; the confirm/done/invalid pages carry no style,
  no pixel, and no credential — only the stream's plain words.
  Responses are `private, no-store` + `no-referrer` + `noindex`.
- **Missing `LIFECYCLE_TOKEN_SECRET` is 500, nothing written** (via
  WP-A's `resolveLifecycleTokenSecret`); server errors go through
  `captureServerError` code-and-name-only with the route label.

Verification (no dev server started by this package; Postgres
54576 via `TEST_DB_PORT=54576`, harness-stopped, port free after):

- `npm run check` exit 0, zero warnings (1745 passed, 302 skipped;
  skip count grew by this file's DB-gated cases under the unit run).
- `TEST_DB_PORT=54576 npm run test:db` exit 0 (31 files, 361 tests =
  WP-A's 355 + 6 WP-F cases: GET-no-write, one-click single-stream
  withdrawal + prefs sync, replay no-op, form-confirm withdrawal,
  uniform-400/no-write probes, 31st-hit 429).

For the integrator / WP-B: build footer and `List-Unsubscribe`
URLs exactly as the shape above (WP-B owns `List-Unsubscribe-Post:
List-Unsubscribe=One-Click` on every send); WP-D's centre keeps
working off `getPreferences` because WP-F syncs the prefs row.
No sends exist in this package and nothing here reads the master
switch — withdrawal must work whether or not sends are enabled.
## lifecycle WP-H

Plan 21 WP-H shipped (webhook hardening), on top of WP-A. The Resend
webhook now classifies every bounce Permanent/Transient/Undetermined
(Resend's SES-style values; `hard`/`soft`/`temporary` accepted too),
records one append-only `email_webhook_events` row per delivery
(svix id dedupes provider retries; HMAC + template/stream only, the
provider bounce message is never stored), suppresses permanently on
hard bounce and complaint across all streams through plan 12's global
HMAC list, and never suppresses on a first soft/undetermined bounce —
the fourth transient bounce for one HMAC within 30 days does (the
webhook backstop for the +1h/+6h/+24h retry ladder; send-side retries
are WP-B/C's). `email.failed`/`email.suppressed` record without
suppressing; `suppression.added` mirrors into the local list;
`suppression.removed` never unsuppresses (F-2); opens/clicks are
never recorded (D-54). `readStreamPauseTriggers` in
`src/lib/email/webhook-health.ts` returns all five streams' 7-day
complaint (>0.1%), hard-bounce (>2%) and unsubscribe (>0.5%, numerator
from `email_consents.withdrawn_at`) rates against `email_log` sends;
WP-C must skip paused streams when draining (never transactional).

Deviations/refinements (route-only Owns could neither persist
per-delivery outcomes nor export counters — route files cannot carry
helper exports):

- New `email_webhook_events` table: `src/db/schema/email.ts` +
  baseline regeneration (pg_trgm line re-prepended, WP-A pattern) +
  `drizzle-custom/0008_email_webhook_events.sql` (SELECT/INSERT/
  DELETE-for-retention, no UPDATE) + smoke list 37 -> 38.
- New `src/lib/email/webhook-health.ts` (classifier, frozen
  template->stream map, recorder, pause-trigger reader);
  `findLogRowByProviderId` lives there, not in WP-B's `log.ts`.
- Unknown/missing bounce types classify undetermined: no
  first-sight suppression, but they count toward the repeat rule.
- Brakes need `PAUSE_MIN_SENDS` (20 sends in-window per stream)
  before any rate can pause; below that, rates still report.
- `email_log` rows are not flipped on bounce/complaint (status
  stays `sent`; the outcome lives in the events table, keeping
  WP-C/WP-G denominators stable). Plan 12 step 4 said "mark log
  row"; the shipped plan-12 route never did, and WP-H keeps that
  shape deliberately — integrator please confirm.
- Events retention purge (>90d suggested) is not wired; plan 09's
  cleanup owns the DELETE when it lands.

For the integrator: WP-C imports `readStreamPauseTriggers` and the
threshold constants from `webhook-health.ts`; reconcile
`TEMPLATE_STREAMS` against WP-B's final template keys at merge.
WP-B's send-side bounce-class split (mailer errors) is separate
from this webhook classifier. No lifecycle send path exists in
WP-H and no switch changed: master switch stays off by default.

Verification (no dev server started; Postgres 54578 via
TEST_DB_PORT=54578, harness-stopped, listener confirmed gone):

- `npm run check` exit 0, zero warnings (1774 passed, 304 skipped).
- `TEST_DB_PORT=54578 npm run test:db` exit 0 (363 passed).
## lifecycle WP-G

Plan 21 WP-G shipped (metrics): `preference_changed {kind}` is the
one PostHog addition (D-54), and `src/lib/metrics/cohorts.ts` computes
the nightly SQL cohorts (A1/A2/A3, real-writer share, D1/D7/D30,
send-to-kept <=48h by template and shard) with cells under 20
suppressed. No schema, env, or cron-route change (none in Owns);
`computeCohorts(sql, {now})` is read-only and persists nothing.

Definitions pinned in the module header (growth plan section 3):
cohort key = writer-local claim date derived in SQL; kept day =
distinct `daily_spool.local_date` with units_used > 0; answered =
visible direct continuation (`parent_stitch_id`) by another hand;
A3 = kept on a later local day within 7d of claim; D1/D7/D30 =
kept exactly at claimDate + offset; real writer = >=3 kept days in
the first 30 local days from claim plus >=1 answered stitch.
Per-metric denominators count only writers whose window had fully
elapsed in their own local days at the run instant (A1/A2 use the
whole cohort). Consent joins by email HMAC only (the row open at
send time supplies recipient + shard locale); no writer id,
timezone, address, or stitch text leaves SQL.

Deviations (smallest sound choices):
- **Owner connection required.** `app_runtime` cannot execute these
  queries: `writer_profiles.timezone` has no general SELECT grant
  (S24), `daily_spool` is RLS-scoped to own rows, and
  `restricted.author_links` is owner-only. `computeCohorts` refuses
  `app_runtime`/`app_moderator` loudly (current_user check) rather
  than returning empty cohorts. The integrator's nightly cron must
  run on `DATABASE_MIGRATION_URL`. WP-C will hit the same wall for
  bulk timezone reads.
- **`kind` vocabulary:** the five `LifecycleStream` values plus
  `"pause"` for pause-only changes (pausedUntil touches no stream).
  WP-D emits exactly these spellings; validation rejects all else.
- **Send-to-kept, not click-to-kept.** No click store exists by
  design (no pixel, no tokens in links); the send is the denominator
  event and kept = a visible stitch by the recipient in
  (sentAt, sentAt+48h]. Window is trailing 30 days because the
  `email_log` retention purge bounds history anyway.
- **Timezone changers:** claim dates re-derive against the current
  timezone (no tz history stored); a monthly changer's claim date
  can shift a day. Accepted for a Sunday diagnostic, documented in
  the module header.
- **Digest rejection test updated deliberately** (per Owns):
  `digest_sent`/`email_sent`/`email_clicked` remain rejected as
  unknown events; the test now says so explicitly beside the new
  `preference_changed` coverage.

For the integrator: wire a nightly cron route on the owner
connection calling `computeCohorts` (no route ships in WP-G — none
is in Owns) and decide where the report is recorded; WP-D calls
`trackAggregate("preference_changed", {kind})` from the preference
surface only. Master switch untouched: no lifecycle sends exist in
this package and nothing here can send.

Verification (no dev server started; Postgres 54577 via
TEST_DB_PORT=54577, harness-stopped; one fixture-expectation fix
during the run — five writers kept at +30, not three):

- `npm run check` exit 0, zero warnings (1754 passed, 301 skipped).
- `TEST_DB_PORT=54577 npm run test:db` exit 0 (360 passed).
- `npm run check:migrations` exit 0 (one baseline matches schema).
## lifecycle WP-D

Plan 21 WP-D shipped (preference centre + claim offer + server
surface), on top of WP-A's frozen ledger. No mail sends anywhere
in this package; the master switch stays off by default and the
centre works with it unset (G2). No tokens added, no env changes,
no schema changes.

Server (`src/app/api/me/preferences/`, WP-D owns): `core.ts` is the
single implementation — strict zod validation
(`parseEmailPreferences`), save-body parsing that accepts only
`preference-centre`/`claim` sources (`unsubscribe-link`/`one-click`
are refused; WP-F owns those), Accept-Language primary-subtag
locale, grant-HMAC resolution through `my_email` in-tx with the
WP-A ledger fallback, diffs routed only through WP-A
`setPreferences`, and one `preference_changed` aggregate per
changed stream (WP-G's event; emitted best-effort, never failing a
committed save). `route.ts` serves the same core over HTTP:
`GET` reads, `PUT` saves (canonical), `POST` is the same handler
for the claim hook's plain fetch. Session-derived writer only via
`requireWriter`; no writer id is accepted from a caller. Errors
map to JSON like `/api/me/export`: 401 signed-out / 403
not-allowed / 400 invalid-preferences / 500 unknown, always
private + no-store.

UI (`src/features/letters/`, NEW folder): `LetterPreferences`
(the /me centre: line cadence + window, digest, invites, bound
month, product notes, pause-for-a-month/resume; unticked defaults
everywhere; weekly ticked default on opting into the line, no
window preselected; travelling/timezone, quiet-hours, text-free,
and no-login-withdrawal lines in copy) and `ClaimLettersOffer`
(controlled claim-screen pair: line + digest, separate unticked
checkboxes, never bundled with terms/age). Pure helpers in
`prefs.ts` (`pauseForAMonth`, `claimPreferencesToSave`,
`isDefaultEmailPreferences`, ...). Both ride `@/ui` primitives and
the client seam only, so the simulator shows the same centre over
WP-A's in-memory stub.

INTEGRATOR — exact one-line /me mount (in
`src/features/me/profile.tsx`, signed-in return; add the import
with the other feature imports and the element directly before
`<SafetyLinks />`):

```tsx
import { LetterPreferences } from "@/features/letters";
…
<LetterPreferences />
```

INTEGRATOR — claim-screen hook (the claim dialog is in
`src/features/me/**`, deliberately untouched here; HttpSignInDialog
in `sign-in-dialog.tsx`): add state with the other claim fields,
`const [letters, setLetters] = useState<EmailPreferences>({ ...DEFAULT_EMAIL_PREFERENCES });`
(import `DEFAULT_EMAIL_PREFERENCES` from `@/domain/rules`), render
`<ClaimLettersOffer value={letters} onChange={setLetters} />`
after the languages block and before `<TurnstileWidget />` (import
from `@/features/letters`), then in `submitClaim`'s success path,
after `claimPenName` resolves:

```ts
const toSave = claimPreferencesToSave(letters);
if (!isDefaultEmailPreferences(toSave)) {
  void client.setEmailPreferences(toSave).catch(() => undefined);
}
```

That seam call works in both arms (sim stub included) and stamps
source `preference-centre`. For a truthful ledger `claim` source
on the http dialog only, swap the call for
`fetch("/api/me/preferences", { method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ prefs: toSave, source: "claim" }) })`.
Letters never block a claim; a ticked line with no chosen window
saves as off (`claimPreferencesToSave`), never a guessed window.

Deviations (smallest sound choices):

- **Component lives in `src/features/letters/**`, not the plan's
  `src/features/me/*`.** A parallel UX package is editing
  `src/features/me/**` on this wave; WP-D touched nothing there
  (including the claim dialog — hook above instead). The plan's
  claim-screen exclusivity is preserved by the hook contract.
- **WP-A interim actions re-homed.** `src/data/actions.ts`
  `get/setEmailPreferences` now delegate to the shared core (the
  route and the actions can never diverge); signatures unchanged,
  and `http-client.ts` needs NO integrator rewiring — it still
  binds `mutationActions`. One behaviour change: validation
  failures on the action path map to `StitchedError("unknown")`
  (the centre pre-validates; backstop only), and locale now comes
  from Accept-Language instead of WP-A's hardcoded `en`.
- **New server rule:** a line cadence on requires a chosen window
  (400 invalid-preferences on the route). WP-A's `setPreferences`
  still permits null-window grants for other callers; the centre
  and claim offer simply never produce one.
- **Analytics kinds for WP-G:** `preference_changed {kind}` with
  kind = stream name (`line` including window-only changes),
  plus `paused`/`resumed` for pause changes. Until WP-G's
  allowlist merges, the emission is cast and the validation throw
  is swallowed in the core, so saves never fail on it.
- **Pause is +30 local days**, computed client-side as a
  `YYYY-MM-DD` local spool day and validated as a real calendar
  date server-side; an elapsed pause reads as not paused and
  touches no ledger row.

Verification (no dev server started; Postgres 54574 via
TEST_DB_PORT, harness-stopped; nothing listening on 4574/54574
after):

- `npm ci` exit 0.
- `npm run typecheck` exit 0; `npm run lint` exit 0, zero
  warnings; `npm run check:tokens` ok.
- `npm run check` exit 0, zero warnings (1766 passed, 301
  skipped; +21 WP-D unit tests: centre, claim offer, prefs, core
  validation).
- `TEST_DB_PORT=54574 npm run test:db` exit 0 (31 files, 360
  passed; +5 WP-D integration tests over the core: ledger
  grant/withdraw sources, kinds, windowless-line refusal writes
  nothing, pause-only save leaves the ledger untouched).
- `npm run check:migrations` exit 0 (one baseline, untouched).
## lifecycle WP-S

Plan 21 WP-S shipped (simulator surface, G6): preferences toggles
for the demo writer plus a fake "letters sent" outbox in the
simulator panel. Nothing sends; the master switch stays off by
default and no mailer is imported anywhere under this change.

New files (the parallel UX package also touches src/sim, so all
substance lives here for a clean integrator merge):

- `src/sim/letters.ts` — pure helpers: `normalizeSimEmailPreferences`
  (unknown cadence reads off, window never survives an off cadence,
  strict booleans, only real spool days survive as `pausedUntil`),
  `isSimPaused` / `simPauseUntilDate` (pause = today + 30 spool
  days), and `simLettersFor`, which derives what WP-C would have
  queued from the snapshot: daily line letter (skipped on a kept
  day), weekly line letter for Mondays, one coalesced text-free
  digest (unseen stitched/knotted rows only; moderation and
  invited excluded; knotted noted once), one generic invite prompt
  for unseen invitations, and the bound-month note at month end
  after a kept day. Slots coalesce to one per spool day, line
  first, later streams rolling to the next slot. Subjects are
  copied from plan 21's frozen catalogue (WP-B's templates module
  is not merged on this branch, so importing it would break the
  standalone build).
- `src/sim/outbox-panel.tsx` — the "letters" panel group: cadence
  segmented control (off/weekly/daily), morning/evening window
  shown only while cadence is on with neither preselected (G1),
  toggles for digest/invites/bound month/product notes, pause and
  resume, and the "letters sent" fake outbox. Deep-link words
  ("continue it." and kin) are inert spans with `aria-disabled`,
  never anchors. Signed out, every control is disabled.
- `src/sim/letters.test.ts`, `src/sim/outbox-panel.test.tsx` — the
  above plus per-writer persistence across clients and sign-out.

Minimal wiring in shared sim files (integrator conflict zones):

- `src/sim/client.ts` (+49/-6): `emailPreferencesByPenName` on
  `StoredSim` (persisted via `persist`, parsed via `parseStored`'s
  cast + normalisation, restored in `hydrate`/`signIn`, saved in
  `signOut` and on the identity, cleared in `reset`);
  `setEmailPreferences` now normalises, stores per pen name, and
  persists. No new client method: the panel derives letters from
  the snapshot it already renders.
- `src/sim/panel.tsx` (+3): import and one `<SimLettersPanel />`
  between strands and time.

Deviations and readings:

- The outbox is derived on read, not persisted as queued rows, so
  toggles and world buttons update it immediately and a reload
  reproduces it from persisted prefs + notifications. Preferences
  themselves persist per writer (above).
- Onboarding letters, return touches, and product notes are not
  derived: the sim has no claim-age/capacity machinery and no
  material-change trigger. Their toggles persist and simply queue
  nothing yet; the product-note subject in the copied catalogue
  ("a material change.") is a sim placeholder for WP-B's copy.
- The demo invite prompt never names the inviter (stricter than
  the bell's F12 rule, and always safe). The only quoted text in
  any fake letter is the handless daily line head, line stream
  only; leads, actor names, and thread ids are pinned out by test.

For the integrator: if the deterministic-seed-ids package changes
`StoredSim`, `parseStored`'s cast, or the random-id helpers, keep
the `emailPreferencesByPenName` field and its hydrate/sign-in
restore lines. Re-point `SIM_LETTER_SUBJECTS` at WP-B's catalogue
when it lands. Legacy payloads without the new field read as {}
(all-off) — WP-A's stub was in-memory, so there is nothing to
migrate. No new design tokens; no `if simulated` branch anywhere
outside `src/sim`.

Verification (dev server on 4589 stopped; no DB/server code
touched, so `test:db` was not run):

- `npm run check` exit 0 with pipefail (typecheck, lint, tokens,
  1766 passed / 296 skipped; no warnings from WP-S files).
- Targeted: `src/sim/letters.test.ts` + `outbox-panel.test.tsx` +
  `panel.test.tsx` + `client.test.ts` — 152 passed.
- Browser probe (headless Chromium, localhost:4589): signed in,
  picked daily + morning + digest in the panel; the outbox showed
  the line letter with its head, "queued for today, morning ·
  not sent", and zero anchors in the panel (shot in /tmp).

## ux apply — cross-package requests

From ua-header (files outside its Owns list; exact changes):

1. **F34 language line above the feed tabs** — `src/features/reading/feed.tsx`,
   directly above `<Tabs defaultValue="open">` (line ~244), render only when
   `state.readLanguages.length > 0` (`languageName` is exported from
   `@/domain/rules`):
   ```tsx
   {state.readLanguages.length > 0 ? (
     <p className="mb-2 font-mono text-meta text-ink-faint">
       {`showing ${state.readLanguages.map((code) => languageName(code).toLowerCase()).join(", ")}. `}
       <Link href="/me#languages" className="inline-flex min-h-11 items-center underline-offset-4 decoration-rule-strong hover:text-ink hover:underline">
         change.
       </Link>
     </p>
   ) : null}
   ```
   (owner to adapt the state variable name in scope; wording per ruling R10.)
2. **UXME-17 your-move verb** — `src/features/reading/format.ts`,
   `yourMoveTextForLabel`: replace `added to` with `continued`, keeping the
   ellipsis guard:
   ```ts
   return label.endsWith("...") ? `${actor} continued ${label}` : `${actor} continued ${label}.`;
   ```
3. **UXME-18 your-move label quoting** — `src/features/reading/feed.tsx`
   your-move links (lines ~210-240): render the label quoted in serif italic
   instead of bare lowercased prose. Split `yourMoveTextForLabel` in
   `format.ts` so the feed composes JSX, e.g. a new exported
   `yourMoveParts(actor, label)` returning `{ actor, label, truncated }`
   (label lowercased, `truncated` = ends with `...`), then in feed.tsx:
   ```tsx
   <span>{`${parts.actor} continued `}</span>
   <span className="font-serif italic">{`"${parts.label}"`}</span>
   {!parts.truncated ? <span>.</span> : null}
   ```
   Keep the whole-row `min-h-11` link unchanged otherwise.
4. **UXME-33 tab focus** — `src/ui/tabs.tsx`, `TabsTab` className: append
   `focus-visible:-outline-offset-2` (the same inset hug ua-header applied
   to the header icon buttons, F39) so the global offset ring no longer
   collides with the tab underline. The skip-link half is done in
   `src/app/(app)/layout.tsx` (`focus:top-16`).
5. **F40 dark hairlines/texture** — `src/styles/tokens.css`, dark block:
   `--st-rule: oklch(0.92 0.014 88 / 0.14);` → `/ 0.20`, and add a dark
   `--st-texture-paper` override (same two layers as `:root`) with the dot
   layer strengthened (`fill-opacity='0.045'` → `'0.1'`). `--st-rule-strong`
   is untouched, so the ≥3:1 indicator check is unaffected.
6. **R6 kit candidates + export** — `src/ui/index.ts` line ~292:
   `export { SoundBellIcon } from "./icons/sound-bell";` →
   `export { SoundBellIcon, SoundChimeIcon, SoundFurinIcon, SoundSpeakerIcon, type SoundIconProps } from "./icons/sound-bell";`
   Then in `src/app/kit/page.tsx` Sound section, after the three-states row,
   render the three candidates at `size-4` (muted/on/music each) labelled
   "a chime one tube" / "b speaker (chosen)" / "c furin strip" — ua-header
   shot exactly this temporarily and reverted it; shots are in
   `ux/apply/ua-header/sound-candidates-*.png`.
7. **UXME-29 DESIGN.md toast sentence** — `docs/DESIGN.md` toast bullet:
   replace "below wide they sit top-centre just under the header" with
   "below wide they sit bottom-centre above the safe-area gutter
   (bottom-4, column-capped), never as a top banner over the header".
   Placement code is done in `src/ui/toast.tsx`.
8. **UXME-31 /me anchors** — `src/features/me/profile.tsx`: give the
   kept-days and hand sections `id="kept"` / `id="hand"` on their `Section`
   (mirroring `id="languages"` at profile.tsx:594). ua-header's account
   menu already links to `/me#kept` and `/me#hand`.


## ux apply — cross-package requests

Package ua-me (branch `ux/ua-me`) verified these assigned findings in
code but the fix lives in a file outside its Owns list. Exact changes
for the owning packages:

- **UXME-23 (reading/feed)** — `src/features/reading/feed.tsx:309`:
  change the following empty line copy from "follow a pen name from any
  stitch to see their threads here." to "follow a pen name from a
  stitch note to see their threads here." and append a quiet
  `search writers` link to `/search` (min-h-11, underline at rest,
  same classes as the other quiet links). Feed cards show no pen
  names, so "from any stitch" names a place the reader has not found.
- **F-30 (compose)** — `src/features/compose/new-thread-form.tsx`:
  when the language chip is open, drop the duplicate `<FieldLabel>
  language</FieldLabel>` (line 463; the open chip is the label, keep
  an sr-only label if the Select needs one), change the Select
  placeholder at line 466 from "undetermined" to "not detected yet",
  and change the undetected chip label at line 336 from "language" to
  "language · not detected" (ariaLabel at line 340 likewise:
  "language, not detected. ...").
- **F-01 (thread page / data provider)** — signed-out cold load and
  reload of `/t/<id>` 404s (verified live): the pre-hydration http
  shell client answers not-found before the simulator chunk lands,
  and `src/app/(app)/t/[id]/thread-page.tsx` (~line 71,
  `const missing = status === "not-found"`) throws irreversibly.
  Fix either in thread-page.tsx by confirming missing only after a
  `fetchThread` through the current client returns null with the
  provider `ready` (the pattern ua-me landed for writer profiles in
  `src/features/people/profile.tsx`), or in
  `src/data/provider.tsx` `useThread`/`useProfilePage` by keying
  hook state to the client instance so a client swap resets to
  loading. The sim side is verified correct (`fetchThread` resolves
  signed-out) and seed thread ids are deterministic under R9, so a
  shared link resolves in any browser once the gate lands.
- **UXME-11/F-31 remainder (gates)** — ua-me moved `<SoundOffer />`
  below the hand section on /me (`src/features/me/profile.tsx`).
  Remaining: `src/features/gates/sound-offer.tsx:57-67` demote the
  "turn them on" button from `variant="primary"` to
  `variant="secondary"` (size sm, "not now" stays quiet).
- **UXME-14 remainder (sign-in page)** — ua-me rebuilt
  `src/features/me/sign-in-form.tsx` from kit Field/Input/Button.
  Remaining: `src/app/(app)/sign-in/page.tsx:37` heading
  `font-serif text-piece` "sign in." → `text-title` to match the
  dialog and page heads, and decide the canonical entry note (link
  the page and the dialog modes in each mode).
- **UXME-13 remainder (ui/button)** — ua-me strengthened the dialog's
  disabled primary locally (`data-disabled:border-rule-strong`
  className). For every surface, `src/ui/button.tsx` primary variant:
  `data-disabled:border-rule` / `disabled:border-rule` →
  `border-rule-strong`.
- **R9 docs (concept)** — `docs/CONCEPT.md` simulator paragraph
  (privacy F15, "all sim ids ... are random") now needs the seed
  exception: seed thread/stitch/hand ids are deterministic
  (`thread-seed-<seedKey>` etc., ruling R9); runtime-created ids stay
  random. Stored worlds from before the ruling keep their old random
  seed ids (seed-merge leaves stored threads untouched).
- **UXME-34 (audit note, no code)** — the http-only /me sections
  (timezone guard, sessions, passkeys) are absent in sim mode by
  design; the finding asks only that whoever audits http mode shots
  /me there before sign-off. No fake settings chrome shipped.


## ux apply — cross-package requests

### ua-home (home page and today block)

- F04 / R1 "continue it." as a text link (`src/features/compose/new-thread-button.tsx`,
  `NewThreadEntry` variant `"line"`): change the bordered secondary button to a
  quiet text link, keeping copy, `aria-haspopup="dialog"` and the open handler:
  `variant="quiet" size="sm"` with classes along the lines of
  `text-ui text-ink-soft underline-offset-4 decoration-rule-strong hover:text-ink hover:underline`
  (match `quietLink` in `thread-view.tsx`). Then drop the `border-rule-strong`
  assertion for the block's continue button in
  `src/features/reading/daily-strip.test.tsx` (ua-home updates it on rebase) and
  any compose-test class expectations for the line variant.
- F-19 seed variant spool stand-down (`new-thread-button.tsx`, variant `"seed"`):
  mirror the `"prompt"` variant — when `spoolEmpty`, render a quiet
  `no words left today.` line instead of the opening button. The only caller today
  (`seed-strip.tsx`) already hides the door at zero spool, so this is hardening
  for any future caller.
- F03 card-head quoting (`src/features/reading/thread-view.tsx`, `DailyLineHead`):
  wrap `dailyLineHead` in quiet straight quotes (`&quot;…&quot;`) exactly as the
  today block (`daily-strip.tsx` `LineBody`) and the composer pin
  (`controls.tsx` `DailyLineHead`) now do, so a line thread's head reads as the
  day's given on cards too. Coordinate with the F13 demotion if that package
  already touches the head/meta pair.
- F36 tabs sentence case (`src/ui/tabs.tsx`, `TabsTab`): remove `uppercase` from
  the tab class string (labels are already lowercase source). ua-home's
  `feed.tsx` passes `normal-case` meanwhile; removing the base class makes the
  override unnecessary. Keep `tracking-wider` as chosen there.
- F38 feed retry (`src/data/provider.tsx`, `useFeedPage`): expose a `retry()`
  that reloads the first page (bump the load sequence and call the same load
  path with `cursor=undefined, append=false`). `feed.tsx` already renders a
  quiet "try again." button wired to `loadMore()`, which is a no-op after a
  first-load error because `nextCursor` is null; `retry()` makes it real.
- R1 server dedupe (`src/data/client.ts` `fetchFeedPage` seam, sim + HTTP):
  add an optional first-page exclusion (e.g. `fetchFeedPage(kind, cursor?, { excludeThreadIds })`
  applied only when `cursor` is undefined) so seed/door picks can be kept out of
  the first feed page server-side in paged HTTP mode. ua-home currently dedupes
  from the snapshot picks (`seedFeed`/`dailyDoors`) and holds picks below the
  first three fresh cards client-side; with an empty HTTP snapshot that is a no-op.
- UXME-02 signed-out consequence (compose sign-in gate): when the line door is
  used signed out, the sign-in step it opens should say
  "sign in to continue today's line." before the tap resolves. Needs the gate to
  know it was opened for the line; ua-home's hero/compact fixes do not cover the
  dialog copy.


## ux apply — cross-package requests

Package ua-card (owns `feed-card-view.tsx`, `thread-body.tsx`, `format.ts`,
`knot-mark.tsx`). Verified live on port 4562 (sim mode). Exact changes
needed in files ua-card does not own:

1. **Feed `cv-auto` clips the side note, seam and knots (ux-feed F25, F27).**
   `src/features/reading/feed.tsx:72`: remove `cv-auto` from the card
   wrapper className (leave `"py-10 first:pt-4 last:pb-2"`); then delete the
   now-unused `@utility cv-auto` in `src/app/globals.css:58` if no other
   usage remains. Evidence: at 1280 the feed side note is in the DOM
   (x16, display block) but invisible and `elementFromPoint` returns BODY;
   removing the class live unclips it; a `contain: size layout style`
   override does NOT fix it (tested). Do not raise the 1280 side-note
   breakpoint: once unclipped the note fits with its left edge at 16px.
2. **Sliced-card hands qualifier (ux-feed F18).** In `CardFooter`
   (`src/features/reading/thread-view.tsx`, hands computed ~line 220):
   when `handCountOverride` exceeds the slice's hand count
   (`handsLabel` over the visible stitches), qualify the hands part —
   split thread: `"N hands · first strand shown"`; unsplit slice:
   `"N hands · part shown"` (copy to taste). Keep the whole-thread count
   itself (ST0 contract). Verified live: "12 hands" over a 1-stitch slice.
3. **Keep pinned on mobile (ux-feed F22; also steadies F24).** In
   `CardFooter` (`thread-view.tsx` ~line 249): outer actions div
   `flex flex-wrap` -> `flex flex-nowrap`, inner actions div add `min-w-0`.
   Verified signed-in at 390: keep drops 48px alone to line two at the
   left edge (read+add+keep ≈353px > 342px card width). No visible "keep"
   word requested (would widen the row; icon + aria-label stand).
4. **Tag target height (ux-feed F21).** Tag `Link` in `CardFooter`
   (`thread-view.tsx` ~line 287): add `py-1` (fine-pointer height 18px ->
   ~26px, WCAG 2.5.8 minimum 24px); keep `pointer-coarse:min-h-11`.
5. **Card colophon (ux-feed F23; ux-thread F27 ragged half).** In
   `ColophonEntry`/`Colophon` (`thread-view.tsx` ~lines 379-487): (a) give
   the mark a fixed zone and bottom-align names — wrap the mark in
   `flex h-10 items-end` (markless spacer becomes the same-height empty
   zone instead of `h-6`) so all names share one baseline; (b) card
   variant only: pass `className="w-14"` to `HandMarkView` (tailwind-merge
   in `cx` overrides `w-18`) and add one faint line under "hands":
   "named hands. anonymous hands leave no mark." Full and preview
   variants unchanged.
6. **Knotted-card share label (ux-feed F24).** `ShareButton` trigger
   (`src/features/share/index.tsx` ~line 343, an icon-only `IconButton`):
   add a visible "share" word beside the `Share2` icon — e.g. an optional
   `label` prop rendering a quiet `Button` with icon + "share" (aria-label
   stays "share this thread"), used at the knotted-card call sites.
7. **Dark thread wash (ux-thread F28).** The active wash `bg-thread/8`
   computes to 8% in both themes (dark measured oklab alpha 0.08), so
   `--st-thread-wash` (9% light / 12% dark, `src/styles/tokens.css:36,65`)
   is currently unused. Exact: set dark `--st-thread-wash` to `8%`; add to
   `src/app/globals.css` `@utility bg-thread-wash { background-color:
   color-mix(in oklab, var(--color-thread) var(--st-thread-wash),
   transparent); }`; then `thread-body.tsx` line ~531 swaps `bg-thread/8`
   -> `bg-thread-wash` (ua-card lands that one-line swap once the utility
   exists; `/8` kept until then so standalone check passes).


## ux apply — cross-package requests

From package ua-thread (port 4563). Each item names the exact change
in a file ua-thread does not own; ua-thread's owned-side guards are
already in (share/invite dialog blur stopPropagation), but the root
cause lives in the named file.

1. ux-thread F1 — gate note settle on an open sheet
   (`src/features/reading/thread-body.tsx`). `sheetOpen` already
   exists (set from both note buttons' `onOpenChange`, ~line 91) but
   nothing reads it, so blur/pointer-leave unmounts the note that
   owns the open dialog. Exact change: add a ref mirror and gate
   every settle path on it:

   ```ts
   const sheetOpenRef = useRef(false);
   useEffect(() => { sheetOpenRef.current = sheetOpen; }, [sheetOpen]);

   const settle = useCallback(() => {
     if (sheetOpenRef.current) return;
     setActive(null);
     setPinned(null);
   }, []);
   ```

   and in the container handlers add the same early return:
   `onPointerLeave={() => { if (sheetOpenRef.current) return; ... }}`
   and `onBlur={(event) => { if (sheetOpenRef.current) return; ... }}`.
   The Escape effect and the read-back-open effect already route
   through `settle`, so gating `settle` covers them. Regression test:
   hover a stitch, click "share this stitch" with a real pointer,
   expect a `role="dialog"` heading "share this stitch".

2. ux-thread F2/R5 — blocked copy in mono, never serif
   (`src/features/compose/stitch-composer.tsx`, blocked branch
   ~line 531). Exact change: the blocked `<p>` class
   `font-serif text-piece text-ink-soft outline-none` becomes
   `font-mono text-ui text-ink-soft outline-none`. (ua-thread already
   hides the composer entirely on knotted threads in thread-view,
   so this covers twice-in-row / max-per-hand / no-words.)

3. ux-thread F3 — scroll `#add` landings on soft navigation
   (`src/app/(app)/t/[id]/thread-page.tsx`, `attemptFocus` ~line
   136). Exact change: drop the `invited` guard so both entries
   scroll before focusing:

   ```ts
   composer.scrollIntoView?.({ block: "center" });
   composer.focus({ preventScroll: true });
   ```

4. ux-thread F17 — toast width (`src/ui/toast.tsx`,
   `ToastRegion` placement, ~lines 111-118). Exact change: wide
   placement `"bottom-4 right-4 w-full max-w-72"` becomes
   `"bottom-4 right-4 w-max max-w-80"`, and the centred placements'
   `w-full max-w-sm` become `w-max max-w-80`. Alternative accepted
   by the audit: shorten the publish toast copy in
   `stitch-composer.tsx` ("stitched. N words left.") — width fix
   preferred, it covers the knotted variant too.

5. ux-thread F23 — touch pin scrolls the stitch into view
   (`src/features/reading/thread-body.tsx`, `togglePin` ~line 214).
   Exact change: in the pin branch, when the note is the narrow
   below-stitch variant, centre the stitch so stitch + note open
   together:

   ```ts
   if (!sideNote) {
     requestAnimationFrame(() => {
       containerRef.current
         ?.querySelector<HTMLElement>(`[data-stitch-index="${index}"]`)
         ?.scrollIntoView?.({ block: "center" });
     });
   }
   ```

   (The keyboard-focus path already centres, ~line 437.)

6. ux-thread F24 — thread page loading line
   (`src/app/(app)/t/[id]/thread-page.tsx` ~line 168). Exact change:
   the unseeded loading branch returns
   `<p className="py-6 font-mono text-ui text-ink-soft">loading.</p>`
   instead of `null`, matching the error line's voice below it.


## ux apply — cross-package requests

From package ua-compose (owns `src/features/compose/**` only). Exact changes
needed in other packages' files:

- **Collision column copy (ux-thread F15, second half)** — `src/features/reading/thread-body.tsx`:
  after a `thread-moved` publish, the unseen stitch stands in the reading
  column and again inside the composer's panel. Mark the column copy as the
  new arrival (the existing new-since rule treatment above the first unseen
  stitch) so the panel copy reads as a quote, not a second stitch. The panel
  itself now renders below the textarea in `stitch-composer.tsx`.

- **Composer discovery on phone (ux-explore F-23, second half)** — `src/features/reading/thread-view.tsx`:
  the share/keep/invite action row sits between the thread body and the
  composer. On coarse pointers, collapse that row into the meta line area so
  the composer follows the thread directly. (The docked sticky footer half
  is done in compose for F-04.)

- **Collision copy in docs** — `docs/CONCEPT.md` (ST3 section) and `docs/DESIGN.md`
  (collision panel section): the line now reads "your words are kept." instead
  of "your words are kept below." because the panel renders below the draft
  (ux-thread F15). Update both mentions to match `COLLISION_KEPT_COPY` in
  `src/features/compose/controls.tsx`.

- **ScriptMeter spool suppression (ux-thread F7, cleaner seam)** — `src/features/gates/script-meter.tsx`:
  compose now renders its own `ComposerMeter` (`controls.tsx`) so the
  signed-out meter shows only `n / 50 words`. If the gates package prefers one
  meter: add an optional `hideSpool?: boolean` prop to `ScriptMeter` that
  renders only the count/limit span, and compose can delegate again. Wording
  and danger states must stay identical to `ComposerMeter`.

## ux apply integration

Branch `ux/all` (= main at start). Merged in order, docs conflicts unioned
(`git merge-file` equivalent by base-prefix union), code conflicts resolved so
every package's fixes survive: `ux/ua-header`, `ux/ua-me`, `ux/ua-home`,
`ux/ua-card`, `ux/ua-thread`, `ux/ua-compose`, then `proto/sf-a` (feed
forking rail in neutral ink, founder-approved). The one code conflict
(feed.tsx card list) kept ua-home's dedupe ordering + "that's all for now."
end line and dropped `cv-auto` entirely (see below), which unclips proto's
rail, fork and stitch notes alike.

Cross-package requests applied (every entry in the six
"## ux apply — cross-package requests" sections plus the filed items in the
package final messages):

- ua-header: F34 language line above the feed tabs ("showing english.
  change." → /me#languages); UXME-17 "continued" verb; UXME-18 quoted
  your-move label (new `yourMoveParts` in format.ts, serif-italic quoted
  label in feed); UXME-33 tab focus ring hugs via `focus-visible:-outline-offset-2`;
  F40 dark `--st-rule` 0.14 → 0.20 + dark texture-paper dot layer 0.1;
  R6 sound candidate exports + /kit candidates row (speaker chosen stands);
  UXME-29 DESIGN.md toast sentence; UXME-31 /me anchors (landed by ua-me:
  `#kept`, `#hand`, `#languages`).
- ua-card: feed `cv-auto` removed from card wrappers and the now-unused
  `@utility cv-auto` deleted (seams, knots, side notes and the fork rail no
  longer paint-clipped); sliced-card hands qualifier ("· first strand
  shown" / "· part shown"); keep/share pinned (`flex-nowrap` outer row);
  tag links `py-1` (26px fine-pointer height); colophon fixed mark zone
  (`h-10` bottom-aligned, markless same-height spacer), card marks `w-14`,
  card-only "named hands. anonymous hands leave no mark."; knotted-card
  share word (`withLabel` at both card call sites); dark thread wash
  (`--st-thread-wash` dark 12% → 8%, new `bg-thread-wash` utility in
  globals.css, thread-body swap). Token note: no new color token values —
  the wash utility + two dark token adjustments above are the additions.
- ua-compose: collision column marking (composer reports open-collision
  stitch ids up; the reading column takes the new-since rule above the
  first collision stitch, so the panel copy reads as its quotation);
  composer action-row collapse on coarse pointers (one share/keep/invite/
  wall row, placed in the meta area under `(pointer: coarse)`, under the
  thread otherwise — single DOM node via `useMediaQuery`); collision copy
  in CONCEPT/DESIGN ("your words are kept."); `ScriptMeter` optional
  `hideSpool` prop (compose keeps its own `ComposerMeter`).
- ua-home: "continue it." as quiet text link (line variant; daily-strip
  test updated); seed-variant spool stand-down (already landed by
  ua-compose, verified); card-head quoting (`DailyLineHead` wraps the head
  in straight quotes on cards and the full page); tabs `uppercase` removed
  in src/ui; feed `retry()` in `useFeedPage` wired to the error line's
  "try again." (test added); R1 server dedupe seam (`fetchFeedPage` gains
  optional first-page `excludeThreadIds`: sim defers picks to the end of
  the ordering with the set riding inside later offset cursors — filtering
  only page one would skip threads; HTTP transport filters page one
  client-side until the server action takes the option; provider passes
  the feed's picks, test added); signed-out line consequence (held
  new-thread draft's `dailyLineId` becomes the gate note "sign in to
  continue today's line.", threaded requestSignIn(note) → opener →
  both sign-in dialogs).
- ua-me: following empty copy ("from a stitch note") + search writers link
  (link landed by ua-home, copy finished here); compose language labels
  (duplicate FieldLabel sr-only, placeholder "not detected yet", chip
  "language · not detected"); cold-load thread gate (F-01: thread page
  confirms missing only via a current-client fetch after provider ready,
  the writer-profile pattern; unconfirmed stands in the loading line);
  sound-offer demoted primary → secondary; sign-in page heading `text-title`
  + page/dialog entry notes cross-linked; ui primary disabled border →
  `border-rule-strong`; CONCEPT R9 seed-id exception documented.
- ua-thread: note settle gate (`sheetOpenRef` mirrors sheetOpen; settle,
  pointer-leave and blur stand down while a share/invite sheet is open —
  regression test added); blocked copy mono (landed by ua-compose,
  verified); `#add` landings scroll the composer into centre for both
  invite and plain entries (`attemptFocus` guard dropped); toast width
  (`w-max max-w-80` placements); pin-scroll centre (landed by ua-card,
  verified); thread-page loading line ("loading." instead of blank).

Item 3 (StrandsMark): removed from the feed card footer read link ("read 3
strands." stands alone; the forking rail signals the split); deleted
`src/ui/icons/strands-mark.tsx` and its export — no other usage remained
(verified by search). The split-card test now asserts no svg rides the
read link.

Screenshot-found fixes during verification: composer footer meter+publish
wrap (`flex-wrap justify-end` — publish was clipped at 390×430 keyboard
height); sim exclusion deferred ordering (above — "What the Loom Kept"
was vanishing from the feed entirely).

Verification (one dev server, port 4580, sim mode; stopped after):

- `npm run check` exit 0, zero warnings (1756 tests pass incl. 3 new).
- `next build` exit 0.
- Playwright (system Chromium, DSF 1) re-shoots in
  `/home/foxdi3/projects/stitched-workers/ux/after/` (58 shots): home
  signed out/in, feed around "What the Loom Kept", full strand thread
  unpicked, stitch note hover at 1280, composer at 390×430 keyboard
  height, new-thread sheet with tags, sound/spool/bell/account menus,
  /me, writer signed out, tag hub, search sheet, 404 — at 390 and 1280,
  light and dark. Every shot viewed; defects found were fixed above.
  The sim panel toggle visible in shots is sim chrome (deleted with
  src/sim), not product UI.

Left: UXME-34 (audit http-mode /me sections before sign-off — no code, by
design absent in sim); backend support for server-side first-page
exclusion (seam + client filtering landed; plan-18-style server work).

## lifecycle integration

Branch `life/all` finished against the UX-pass main: `origin/main`
merged (one append-vs-append conflict in this file, unioned — both
tails kept; no package-lock change, so no `npm ci`). With the merge,
every lifecycle surface (WP-A…WP-S + WP-D centre) now sits on the
post-UX tree.

Real sends now match the growth previews (`growth/letters/`):
`src/lib/email/lifecycle-delivery.ts` builds the line letter fresh
at drain with the spool day's seed entry — word plus one-line gloss
from `seedEntryForDate` (src/jobs/seed-words.ts), reader languages
by primary subtag with the English shelf as launch fallback — in
place of the old `gloss: null`. Weekly (Monday spool day) letters
add up to three described doors (`loadWeeklyDoors` + pure
`pickWeeklyDoors`): open, visible threads in the reader's languages,
one per life stretch in the dailyDoors rotation order,
longest-waiting first; each descriptor carries only the allowlisted
form (story/poem/lyric/fragment; anything else reads as no form),
a distinct-hand count, and the still-open state — never a name,
title, or stitch text. Daily letters carry no doors. The
mine-last exclusion is not available in the drain context (shared
pool client, no session GUC for the `my_hand` definer); the opener
block exclusion rides public `thread_blocks`. Tests:
`lifecycle-delivery.test.ts` (seed resolution, door pick, adapter
wiring against a fake mailer) plus weekly/daily drain cases in
`lifecycle-delivery.integration.test.ts` (seed word + gloss present,
door descriptions present, sentinel stitch text and writer id
absent; daily has no doors).

Sim-mode browser check (dev server port 4620, `NEXT_PUBLIC_ENABLE_SIM=1`,
headless Chromium, shots in `stitched-workers/growth/int2-shots/`):
/me shows the letters preferences — cadence starts `off` per the
frozen G1 rule (no stream is ever preselected; weekly is the
presented gentle default in the centre copy and the claim offer),
daily is one tap away with the morning/evening window picker
appearing once a cadence is on (no window preselected), and saving
works (toast "your letters are saved.", persists across reload).
The simulator panel's "letters sent" outbox shows the queued daily
line letter ("queued for today, morning · not sent", inert deep
link). No page errors; the only console output was the repeated CSP
report-only directive notice (pre-existing config). Note: use
`localhost`, not 127.0.0.1 — Next blocks the dev HMR origin for
127.0.0.1 and the app never hydrates.

Env switches (all off by default; unset master = recorded no-ops,
consent ledger and preference centre keep working, transactional
mail unaffected):

- `LIFECYCLE_EMAIL_ENABLED` — master switch; only `1` sends.
- Per-stream: `LIFECYCLE_LINE_ENABLED`, `LIFECYCLE_DIGEST_ENABLED`,
  `LIFECYCLE_INVITES_ENABLED`, `LIFECYCLE_BOUND_MONTH_ENABLED`,
  `LIFECYCLE_PRODUCT_NOTES_ENABLED` — `0` disables one stream.
- `LIFECYCLE_FROM` — defaults in code to the placeholder
  `letters@mail.stitchedthoughts.com` (G3) until DNS alignment.
- `LIFECYCLE_REPLY_TO`, `LIFECYCLE_POSTAL_ADDRESS` — required to
  send; missing refuses loudly (WP-C retries, then parks).
- `LIFECYCLE_LOCALES` — defaults `en` (G5); es/ja stay refused
  until native sign-off.
- `LIFECYCLE_CRON_GRANULARITY` — stays `daily` until Vercel Pro
  funds hourly buckets (G4).
- `LIFECYCLE_TOKEN_SECRET` — ≥32 random chars, distinct per
  environment (unsubscribe/preference tokens).
- Shared mail plumbing: `MAIL_TRANSPORT` (`fake` for previews;
  unset + production Resend key in prod), `RESEND_API_KEY`,
  `RESEND_WEBHOOK_SECRET`, `EMAIL_HMAC_KEY`; prod fail-closed set
  already requires `DATABASE_URL`, `BETTER_AUTH_SECRET`,
  `CRON_SECRET`. `DATABASE_MIGRATION_URL` enables the owner
  fallback (dormant writers with no live session; cohorts report
  refuses to run without it).

Crons (all daily in `vercel.json`; no schedule may depend on the
granularity env):

- `/api/cron/lifecycle-enqueue` — `15 0 * * *`: selects due
  per-timezone windows, inserts `email_send_queue` rows (digest
  rows via WP-E's builder).
- `/api/cron/lifecycle-send` — `45 0 * * *`: drains due rows under
  the one-per-writer-per-day cap through WP-B's mailer via the
  delivery adapter; also kicked opportunistically via `after()`.
- `/api/cron/cohorts` — `30 1 * * *`: nightly cohorts report on
  the owner connection (aggregates only, cell-suppressed <20).

Founder steps before first real send:

1. Align the sending domain in Resend + DNS (SPF/DKIM/DMARC for
   the `LIFECYCLE_FROM` domain; verify the domain in Resend).
2. Point the Resend webhook at `/api/webhooks/resend` and set
   `RESEND_WEBHOOK_SECRET` (bounce/complaint classification feeds
   the suppression list and the stream pause brakes).
3. Set in the host env: `LIFECYCLE_EMAIL_ENABLED=1`,
   `LIFECYCLE_FROM` (real aligned sender), `LIFECYCLE_REPLY_TO`,
   `LIFECYCLE_POSTAL_ADDRESS`, `LIFECYCLE_TOKEN_SECRET` (fresh
   random, per environment), and `DATABASE_MIGRATION_URL` for the
   owner fallback; confirm `CRON_SECRET` is set (crons refuse
   without it).
4. Create the `app_moderator` LOGIN member and insert
   `restricted.reveal_hmac_key` (README/02b steps — unrelated to
   lifecycle mail but required for moderation reveal).
5. Confirm the three lifecycle crons appear in the host's cron
   list, run one enqueue + send cycle in staging against a test
   writer with weekly + morning ticked, and check the queued
   letter, `email_log` row, unsubscribe link, and suppression path
   before enabling any per-stream switch beyond the master.

## wave 2 — cross-package requests

### w2-sound (W1/W2) requests to other wave-2 packages

w2-sound wired the owned wrappers (Menu, Popover, Toggle/ToggleGroup;
Dialog/Drawer/Tabs already sounded). The Toggle wrapper now plays
`toggle.on`/`toggle.off` on every user press unless `sound={false}`.
Requests, in integration order:

1. **KeepToggle** (`src/features/reading/thread-view.tsx`): pass
   `sound={false}`. It plays the semantic `keep.on`/`keep.off` itself;
   without the opt-out a keep press sounds wrapper click + keep foley.
2. **FollowToggle** (`src/features/people/index.tsx`): pass
   `sound={false}` for the same reason (`follow.on`/`follow.off`).
3. **Fork chooser** (`src/features/reading/strands/fork-chooser.tsx`):
   **done in w2-sound** (one-line cross-Owns edit, flagged here):
   removed the hand-rolled `sound?.play("nav.tab")` and its test now
   expects the wrapper's `toggle.on`. The strands owner may prefer the
   old `nav.tab` character — restoring it means passing a cue override
   on the Toggle wrapper, not a per-feature play. Owner: please confirm
   at integration.
4. **SegmentedControl wrapper** (`src/ui/segmented-control.tsx`, not in
   w2-sound Owns): sound user value changes like Tabs — `nav.tab` on
   changed values with reason `item-press` (SDK `onValueChange`
   details), silent on mount/imperative. Covers the form and signing
   pickers. Mirror the hook in `src/ui/tabs.tsx`.
5. **Select wrapper** (`src/ui/select.tsx`, not in w2-sound Owns):
   sound open/close like Menu — reuse `useOpenSound`
   (`src/ui/sound/use-open-sound.ts`) with `menu.open`/`menu.close` on
   the root `onOpenChange`. Covers the language picker dropdown.
6. **Checkbox wrapper** (`src/ui/checkbox.tsx`, not in w2-sound Owns):
   sound user checks like Toggle — `toggle.on`/`toggle.off` when
   `details.reason` is the press (not imperative), with a
   `sound={false}` opt-out mirroring Toggle. Covers /me languages.

For the record (no action): HoverCard and Tooltip stay silent —
hover-triggered surfaces, per SOUND.md "earned, not constant".

Tokens added by w2-sound: six cues in `src/styles/sound-tokens.ts`
(`menu.open/close`, `popover.open/close`, `toggle.on/off`) and
`--animate-sound-hint` in `src/styles/tokens.css`. The /kit Sound
section gained the three W1 control prototypes (labelled chime won and
is the shipped `SoundToggle`).

## wave 2 — cross-package requests

### w2-compose (W3–W9, composer + new-thread sheet only)

Shipped in `src/features/compose/**` only. No server or sim change was
strictly needed for W3: `signature` is a required input end to end
(`validateSignature` refuses anything but named/anonymous, the sim
client takes it explicitly), and both composers now resolve the
default in the UI — `resolveSignature(choice, me)` in
`controls.tsx`: explicit choice, else last signature, else `named`
when `me.claimed`, else `anonymous` (unclaimed flow unchanged). A
server-side default would be dead code unless the API contract makes
signature optional; flagged here only if the writes owner wants that
belt-and-braces change in `src/lib/writes/stitch.ts` plus the sim
sign-in default (`lastSignature: null` in `src/sim/client.ts`).

W9 audit of compose status lines. Removed:
- "kept aside ·" banner row (both composers; superseded by the W6
  "clear." button) and its "discard" button.
- "your words could not be kept aside." reworded to "your words could
  not be saved." (the failure toast itself kept, below).
- Edit-mode "today's line." label + quoted head block (W8 replaces it
  with the inline head; the labelled block survives only inside
  "preview in the thread.", typeset as readers will see it).

Kept, each obviously helpful or whimsical:
- signing statements ("signing as <pen name>." / "anonymous." /
  "as last time" / "as this thread asks") — stated before sending.
- limit reasons ("this thread has room for N more words." / "your
  spool has N words left today.") and the zero-words hint.
- blocked reasons (`STITCH_BLOCK_COPY`), the invited-knotted line,
  and "reading needs no account. writing asks for a pen name at
  publish." — why there is no composer, in words.
- collision heading "someone stitched while you wrote." with "your
  words are kept below." — reassurance at the failure moment.
- preview header "once added, a stitch stays. short is fine."
  (whimsical, and it teaches permanence gently).
- second-read confirmation, draft save/discard failure toasts,
  `COMPOSE_ERROR_COPY` toasts, title/tag refusal reasons.
- seed gloss line; screen-reader-only threshold announcements; word
  counts (ScriptMeter); the daily share sheet's privacy description.

Cross-package request (reading/feed owner, outside w2-compose owns):
`src/features/reading/feed.tsx` still carries the W9 example lines —
"a draft is resting in <thread>.", "a draft is resting, not yet
opened.", the stranded variant appending `STRANDED_DRAFT_COPY`
("it can no longer be added.") — plus its own "discard" button for a
stranded draft, which W6 renames everywhere else to "clear.". Please
align those lines and the button, and update the matching assertions
in `src/features/reading/reading.test.tsx`. No compose copy depends
on the new feed wording.

One deliberate exception to the owns boundary: w2-compose updated
three assertions in `src/features/reading/daily-strip.test.tsx`
("opens the line composer with today's line pinned…") from the old
edit-mode label/quoted head to the W8 inline head, because that test
renders this package's sheet and `npm run check` cannot pass
otherwise. Reading owner: please review/reconcile on merge.

## wave 2 — cross-package requests

### w2-me (W11 profile redesign + W9 on /me and writer pages)

Private stats seam: `PrivateStats`/`PrivateDayStats` types and the
optional `StitchedClient.getPrivateStats()` live in
`src/data/client.ts` (types were kept out of `src/domain/types.ts`,
outside this package's owns — move them if the domain owner prefers).
Sim arm: `src/sim/private-stats.ts` (`computePrivateStats` over the
snapshot, wired in `src/sim/client.ts`). Server arm:
`src/lib/reads/private-stats.ts` (`getPrivateStats(viewer, deps)` —
owner-only by construction: no pen-name argument exists, named work
by display pen name, anonymous work only through the
`my_anonymous_stitches()` definer under recent auth, days bucketed
by `my_timezone()` in SQL; integration tests in
`private-stats.integration.test.ts`). HTTP arm: transport method in
`src/data/http-client.ts` plus a thin Server Action in
`src/data/read-actions.ts` (6 lines: resolve the viewer, call the
read — flagged here for the read-actions owner). The shared fake in
`src/test/make-fake-client.ts` does not implement the method; the
seam method is optional and /me treats its absence as an empty
named-only record, so conformance is unaffected — implement it
there if the harness owner wants old tests to see real day records.

"letters" in the W11 settings list: no such setting exists on /me
today (searched features/me, people, hand and the backend notes).
Settings therefore groups the existing controls — languages, the
sound offer, timezone, sessions and passkeys. If "letters" meant an
email-letters preference, that needs a backend read/write and a
control outside w2-me's owns; file it here rather than inventing
one.

W9 audit (every status line on /me and /w/<pen name> judged: kept
only if obviously whimsical or obviously helpful):

Removed on /me:
- "N days in a row · N kept days" (the run and lifetime lines):
  streak naming the ruling forbids, and a repetition of the
  calendar dots plus the yearly kept-days count.
- The "your writing — only you see this." lifetime block ("N
  threads stitched." / "N named stitches." / "N anonymous
  stitches." / "kept N times."): repetition — the per-day record
  and yearly totals carry the same ground truth (the
  kept-by-others count drops per the W11 yearly spec). Its failure
  line moved under the calendar.
- "no hand mark yet. draw one if you like — it shows beside your
  named stitches." — replaced by the W11 line "your hand mark
  signs your stitches. draw one." with a draw call to action.
- "threads you keep rest here." → "nothing kept yet." (plain).
- "pen names you follow rest here." → "no pen names followed yet."
  (plain).
- The separate "your hand" section — merged into the header under
  the pen name (W11 hierarchy, no repetition).

Kept on /me (obviously helpful or whimsical):
- Signed-out intro ("sign in to see your kept days, your threads,
  and the threads you keep."), the freezes-left line, the
  kept-days legend (until the first kept day), the counts failure
  line, the anonymous re-auth prompt ("sign in again to see your
  anonymous stitches. it takes a fresh link."), the two plain
  empty lines for your threads / your anonymous stitches, both
  languages footer lines, the timezone and passkey help lines, and
  the sessions fallback line — all say what is true and what to do.
- Sound offer copy ("the desk has sounds. turn them on?") — gates
  package, not edited; kept as obviously whimsical, now under
  settings. Header bell empty state "nothing yet." — plain, kept.
  Hand-mark dialog descriptions — long, but obviously helpful
  drawing instructions (a11y), kept unchanged.

Kept on writer pages (no removals): the frozen public stats line
(the one public count), "this is how others see your named work.
your page", "no named stitches yet.", and the load-error line —
each is plain and specific.

Verification (w2-me): `npm run check` exit 0, zero warnings;
`TEST_DB_PORT=54613 npm run test:db` exit 0 (351 passed); before/
after Playwright captures at 390 and 1280, light and dark, under
`wave2/w2-me/` (signed-in sim account with one published opening).
No new tokens.

## email-optin: letters boxes at pen-name claim (2026-12-12)

G1 amended 2026-12-12 by founder: weekly pre-checked at signup.
The claim screen now shows two light boxes — "a weekly letter."
(pre-checked) and "a daily line." (unticked) — with the helper
"words from the desk. change anytime on your page." Link-free, no
cadence/window pickers, no digest box; the old WP-D claim offer
(line tick + cadence + window + digest rows) is replaced by
`ClaimLettersOffer` over `SignupLetters { weekly, daily }`.

Choice recorded (single-cadence model): the boxes are a pair.
Ticking daily keeps weekly ticked; unticking weekly unticks
daily. Both ticked records cadence `daily` — daily includes the
weekly letter, so the pair never sends two line letters and the
ledger holds one line row. Neither ticked records nothing.

Wiring: the boxes ride `claimPenName` (`letters`) in both modes.
HTTP: `claim-action.ts` coerces them to literal booleans, maps
them with `signupCadence`, resolves the grant HMAC through the
my_email definer before the profile transaction, then — after
the claim lands — writes through `consent.setPreferences` (the
single writer for both stores) with source `signup` and metadata
`{ signup, defaultCheckedWeekly, weekly, daily }` on the grant
row (`email_consents.metadata`, new nullable jsonb; source CHECK
gains `signup`). `defaultCheckedWeekly` marks that weekly arrived
through the pre-checked box, so EU consent from that box can be
treated differently later without rewriting history. The grant
is windowless by design: the writer picks morning or evening on
/me, whose centre already refuses windowless saves (the enqueue
morning default for a null window is pre-existing send-jobs
behaviour). Letters never block a claim: no HMAC or a failed
ledger write skips the grant. The dialog's old post-claim
`setEmailPreferences` save (which stamped source
"preference-centre") is removed.
Sim: the sim dialog shows the same boxes; `signIn`/`claimPenName`
record the cadence into the writer's in-memory preferences on a
first claim (a returning sim writer keeps held preferences),
and /me reflects it through the same centre. The fake test
client mirrors the mapping. `resolveGrantHmacForWriter` and
`localeFromAcceptLanguage` moved from preferences/core.ts into
consent.ts (core re-exports them) so the claim action resolves
signup HMACs through the same single path.

## email-optin-geo: weekly box unchecked in EU/EEA/UK/CH (W13, 2026-12-12)

W13 (founder): at the pen-name step the weekly letter box is
pre-checked EXCEPT for visitors in the EU/EEA, UK and
Switzerland, where it starts unchecked (pre-ticked boxes are
not valid consent there). Daily stays unchecked for everyone.
Only the opening state changes; the pair still submits through
`claimPenName` and records as before.

Region resolution (`src/lib/email/signup-region.ts`, pure, one
module for both sides): `prechecksWeeklyLetter(country)` reads
the 27 EU states + IS/LI/NO + GB (+ UK alias) + CH as the
no-pre-tick set — false inside it, true for every other known
country, and false for an unknown country (the safe default;
"XX", blank and non-alpha-2 all read as unknown via
`normalizeCountryCode`). `resolveSignupWeeklyDefault(country,
timeZone)` is the full call: a known country decides by ip;
without one, a known browser timezone decides (`Europe/*` plus
Atlantic/Reykjavik, Atlantic/Canary, Atlantic/Madeira and
Atlantic/Faroe start unchecked, every other zone pre-checked);
with neither signal, unchecked with basis `unknown`.

Server read: the root layout's existing per-request hole
(`ModeProviders`, inside Suspense — Cache Components/PPR, no
route made dynamic) now also reads Vercel's
`x-vercel-ip-country` header and passes the raw code down
(`Providers` → `StitchedProvider` → `useSignupCountry()`). The
dialog (both modes) opens its boxes through
`presentedSignupDefault(country, browserTimezone())` in
`features/letters/prefs.ts`; sim/local simply has no header and
lands on the timezone fallback. No IP ever reaches the client —
the country code only.

Ledger: the HTTP claim now also sends `region { defaultChecked,
regionBasis }` as presented, and `claim-action.ts` re-derives
the verdict from its own request header before stamping — the
server answer wins over the client copy, and the normalised
country rides along on the ip basis. Metadata on the signup
grant row is now `{ signup, defaultChecked, regionBasis,
country?, weekly, daily }` (`defaultCheckedWeekly` retired —
nothing read it; an EU writer who ticks the box themselves
records `defaultChecked: false` with `weekly: true`, and a
headerless claim without a region copy stamps the unknown safe
default). `signupConsentMetadata` takes the verdict as its
second argument. Sim has no ledger and records only the
cadence, as before.

Verification: `npm run check` exit 0; `npm run test:db` exit 0
(new auth-integration cases pin the US ip stamp, the DE
actively-ticked stamp and the headerless timezone stamp; the
consent integration case pins the full metadata shape in DB).
No new tokens.
