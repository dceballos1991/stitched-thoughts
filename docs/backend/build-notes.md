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
