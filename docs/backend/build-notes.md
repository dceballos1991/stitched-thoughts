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
