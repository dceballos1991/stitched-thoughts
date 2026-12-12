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
