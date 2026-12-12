# 14a — UI migration A: HTTP client, draft store, provider, demo flag

Outcome: the real `StitchedClient` exists (facade preserved for the surfaces
D-09 retains), reads go through the plan-06/07 read actions, drafts rest in
IndexedDB partitioned per account with visible failure, identity changes wipe
every private store, and production builds exclude the simulator. Sequential
before 14b; this plan owns no feature screen and no route page.

Decisions: D-09 as amended per-surface (E32, see Consumes), D-10 (R10:
block = hidden in your reading, text still ships — accepted, recorded in
17), D-13, D-14, D-19, D-34, D-37, D-38, D-43, D-46. Rulings applied:
R5 (split), R8 (minute-truncated times only), R9 (no live `keepCount` in
any payload/store), R13 (`invalid-hand-mark` code consumed, copy owned by
04), P-checklist items 4, 5, 9 (per-surface projections, random ids,
per-account drafts + cache purge).

## Depends on

04 (contract: `Me.claimed` **required**, `Me.spoolByUnit` per E7 below,
extended `FeedCard` per R2, `YourMoveHead`/`InviteCandidate` types,
`SignInGateContextValue` type, error codes incl. `invalid-hand-mark`),
06 (`src/data/read-actions.ts` wrappers — the 06-owned file also hosts
07's `search`/`suggestTags` exports), 07 (`search`/`suggestTags` Server
Action exports in 06-owned `src/data/read-actions.ts`; no
`search-actions.ts` file exists, 07 §Owns), 05 (`@/data/actions` mutation Server Actions), 08 (`GET /api/poll`
+ poll cursor), 11 (`actions.ts` hand-mark actions), 03 (auth client).
14b depends on this plan; 15 builds against the 04 types + the provider
context defined here and mounts nothing until 14b.

Wave 4a, sequential: 14a merges and its acceptance run is green before
14b starts. Playwright config skeleton is plan 01's (E27 handoff); this
plan adds only `e2e/14a/**` specs listed under Owns.

## Owns (exact paths)

- `src/data/http-client.ts` (`makeHttpClient(): StitchedClient`)
- `src/data/draft-store.ts` (IndexedDB `st-drafts`, store `drafts`)
- `src/data/provider.tsx` (`StitchedProvider`, `useStitched`, paged hooks
  `useFeedPage`/`useThread`/`useProfilePage`/`useNotificationsPage`,
  `SignInGateContextValue` context + `useSignInGate`)
- `src/app/providers.tsx` (client selection + demo flag/banner only)
- `src/data/http-client.test.ts`, `src/data/draft-store.test.ts`,
  `src/data/provider.test.tsx`
- `src/test/contract/stitch-conformance.test.ts` — HTTP-arm registration
  block only (authorised edit; 04 owns the file and the matrix, E29)
- `e2e/14a/drafts-and-identity.spec.ts`

Explicitly not owned: `src/features/**` (14b screens, 15 gates),
`src/app/(app)/**` route pages (14b), the three exhaustive copy tables
and `Me`/`ClientState` test fixtures (04 owns the sweep per R1/E1 — this
plan consumes them, never adds a code without its 04 copy), `src/domain/**`
(04), `src/sim/**` internals (04; this plan only selects the sim in demo),
server loaders/actions (03/05/06/07/08/11), `playwright.config.ts` (01).

## Consumes / exposes

Consumes (transport — the E2 fix made callable):

- Reads: server actions in `@/data/read-actions` exported by 06 with
  signatures identical to the 04 client methods: `fetchFeedPage`,
  `fetchThread`, `fetchProfilePage`, `getInviteCandidates`, `fetchSeed`,
  `fetchSentInvites`, `getMyStats`, plus internal `getMeState()`
  (`{me, sentInvites}` facade hydration for this client, 06 Exposes — not a
  `StitchedClient` method). `search`/`suggestTags` are 07's exports
  hosted in 06-owned `src/data/read-actions.ts` (no `search-actions.ts`
  file exists, 07 §Owns); this client imports all reads
  from `@/data/read-actions` only. `fetchNotificationsPage` is **not** a
  read action: it is this client's paged method over 08's poll cursor
  (below). Feature code never imports loaders; only this client calls read
  actions. Loader internals stay `'use cache'` inside 06; actions are the
  thin external wrappers.
- Mutations: 05 Server Actions from `@/data/actions`; 11 hand-mark
  actions from its `actions.ts` (`"use server"` split per E42 handoff).
- Poll: `GET /api/poll` (08) fetched same-origin; bell history beyond one
  poll page pages through `fetchNotificationsPage(cursor)` over 08's poll
  cursor (E23) — one cursor format, no second pagination scheme.
- Types/copy: 04 contract incl. `Me.spoolByUnit: Record<CountUnit, number>`
  (E7: `wordsUsedToday` stays as the word-pool compatibility field),
  unit-aware domain helpers with 04's frozen signatures
  (`spoolLeftToday(me, unit)`, `wordsLeftToday(me)` word-pool wrapper,
  `stitchWordLimit(thread, me, unit)`), `FeedCard` exactly as frozen in 04 (`{id, form, title,
  lang, seed, tags, stitchCount, wordCount, charCount, handCount, knottedAt,
  lastStitchAt, lastSnippet, openingSnippet, bucket, visibleStitches}` with
  `visibleStitches: FeedCardStitch[]` the R2 bounded slice — whole visible stitches
  under 04's `cardSliceCount` budget (≤90 word-units and ≤270 graphemes,
  first stitch always whole), slice entries carrying `colorSeq` never a raw
  hand id; **no `keepCount`, no `rank`** per R9), overlay `keptByMe`,
  `YourMoveHead {threadId, stitchId, actorPenName: string | null,
  stitchLead, threadLabel, colorSeq: number, createdAt}` (04 types; note
  `colorSeq` is non-nullable here unlike 08's `BellRow`), `InviteCandidate {penName, recentLine}` (E23; 04 defines,
  06 serves), `StitchedErrorCode` incl. `rate-limited`, `offline`,
  `invalid-hand-mark` (R13).

Exposes:

- `makeHttpClient()` implementing `StitchedClient`: internal stores are
  `me`, feed pages per kind, thread cache, notifications, profile cache,
  invite-candidate cache. `getSnapshot()` synthesises `ClientState` **only
  from surfaces actually loaded** (per-surface projections, P4): `threads`
  is the union of `fetchThread`-cached threads only — never the whole
  corpus; feed/profile/search/me-keeps surfaces use the paged hooks below,
  not `snapshot.threads` (D-09 amendment list, E32). `subscribe` notifies
  per-store subscribers only; a poll patch notifies notification
  selectors, never the whole snapshot. Sounds baseline on first me-store
  ready, dedupe by notification id (D-38).
- Paged hooks (D-14): `useFeedPage(kind): {status, cards, nextCursor,
  loadMore}`, `useThread(id)`, `useProfilePage(penName)`,
  `useNotificationsPage(): {rows, loadMore}`. Card-shaped surfaces render
  the R2 `FeedCard` slice directly (current card UI preserved, 14b).
- `publicStatsByPenName` (P2/F7, E23): this client holds a
  `Map<penName, PublicStats>` named `publicStatsByPenName` (04's frozen
  facade cache name; `ClientState.publicStatsSnapshot` is deleted by 04 and
  must not be reintroduced), populated **only** by `fetchProfilePage`
  responses, one entry per profile fetched this session. It is a
  client-internal cache, never a `ClientState` field and never a bulk map;
  profile surfaces read their single entry from the paged-hook result. No
  bulk all-writers fetch exists anywhere in this plan.
- Seed + sent invites (E23): `fetchSeed(lang?)` (06 read action, `"en"` at
  launch) returns 04's `{word: string, gloss: string | null}`; this client
  maps it into `snapshot.seed`/`seedGloss`. `fetchSentInvites()` (06 read
  action over `getSentInvites`) hydrates `snapshot.sentInvites` after each
  invite mutation; the initial `sentInvites` arrives with `getMeState()` on
  me-ready.
- Error mapping (D-13): fetch throw → `offline`; HTTP 429 →
  `rate-limited`; otherwise `StitchedError` code passthrough (incl.
  `invalid-hand-mark`). Publish/retry mints one `clientMutationId`
  (`crypto.randomUUID()`, P5) per logical publish and reuses it on retry
  so 05's replay lookup returns the existing stitch (E6). No client ever
  mints sequential thread/hand/stitch ids; entity ids are server UUIDs.
- Drafts (D-19, S17/P9): IndexedDB key
  `` `${accountHash}:${draftKeyString}` `` where
  `accountHash = SHA-256(me.id)` hex (`"signed-out"` when signed out),
  value `{accountHash, draft}`. Per-`DraftKey` promise queue enforces
  call order; hydrate before first ready snapshot; write rejection →
  quiet toast via existing Toaster copy "couldn't save on this device."
  (`fake-indexeddb` dev double, dep pre-added by 01 per E8 handoff).
  `draftStore.transferSignedOutDraft(draftKey, accountHash)` is the only
  cross-partition move, called solely by 15's gate resume (14b mounting).
- Identity-change wipe (S17/F1/F2/F11/F22): when `me.id` changes
  (sign-out → `null`, sign-in as a different writer) **and on any
  `signOutEverywhere()` response (03) before the next me fetch**, the
  provider wipes
  all feed/thread/profile/notification/invite caches, every draft
  partition except the new account's own, and in-memory private state,
  then notifies once. Stores must never contain `ownerPenName`,
  `keepsBy`, other writers' notifications/invites, `rank`, or
  `keepCount` (R9) — asserted by recursive key scan in tests. No
  backup/quarantine storage keys are written (F1).
- `SignInGateContextValue` (E24, type frozen in 04, value owned here):
  `SignInGateContextValue = { requestSignIn(): Promise<"claimed" |
  "abandoned">; registerSignInOpener(opener: (() =>
  Promise<"claimed"|"abandoned">) | null): void }`, hook
  `useSignInGate(): SignInGateContextValue`. 14b's auth dialog registers
  its opener on mount and resolves `"claimed"` on claim success,
  `"abandoned"` on close/abandon/expire. With no opener registered
  (dialog unmounted), `requestSignIn()` resolves `"abandoned"`.
- Demo flag (D-43): `NEXT_PUBLIC_ENABLE_SIM === "1"` + host check select
  the sim via dynamic import in `providers.tsx` so production bundles
  drop `src/sim`; demo host renders the persistent "not real writers"
  banner (small component in `providers.tsx`). Sim-only `signIn({
  penName})` skeleton login exists only on this path (F2: never in the
  HTTP client).

## Steps

1. `draft-store.ts`: partitioned keys, per-key queue,
   `transferSignedOutDraft`, `wipeExcept(accountHash)`; unit tests with
   `fake-indexeddb` incl. quota-failure rejection path.
2. `http-client.ts`: stores, facade synthesis from loaded surfaces only,
   read-action calls, mutation error mapping, mutation-id retry,
   profile single-entry stats patch, seed/sent-invites hydration, poll
   patching (30→60 s, hidden-paused, focus refetch).
3. `provider.tsx` + `providers.tsx`: paged hooks, `SignInGateContextValue`,
   identity-change wipe subscription, demo-flag selection/banner;
   `AGENTS.md` sim-paragraph amendment per D-43 only (shared with 14b —
   this plan owns the edit, 14b does not touch the file).
4. Register the HTTP arm in 04's conformance suite and run the full
   method×arm matrix (E29): publish (incl. same-`clientMutationId`
   retry), knot, keep/follow/block/report, invite uniform-response,
   `setHandMark` pin/clear, draft call-order + failure persistence,
   `markThreadRead` advance-only, `setReadLanguages` signed-out,
   `getMyStats`, `suggestTags`, `search`, claim/availability seam
   divergence handling, `signOutEverywhere` (store wipe on response),
   `getInviteCandidates` shape + exclusions, `fetchSeed("en")`, and
   `fetchNotificationsPage` cursor walks without repeats. Every row is
   sim-arm **and** HTTP-arm with
   "must match" or a named documented divergence.
5. `e2e/14a/drafts-and-identity.spec.ts` against local DB + fake mailer;
   prod-bundle grep for `SimPanel`/`st-sim-v6`.

## Test plan

- Unit (`draft-store.test.ts`): `orders writes per DraftKey queue
  (last write wins)`, `quota failure rejects and fires toast callback`,
  `keys drafts by account hash never pen name`, `wipeExcept removes
  previous account drafts and keeps own`.
- Unit (`http-client.test.ts`): `poll patch notifies notification
  subscribers only`, `fetchProfilePage patches exactly one
  publicStatsByPenName entry`, `identity change wipes feed/thread/
  profile/notification caches`, `snapshot recursive scan finds no
  ownerPenName/keepsBy/rank/keepCount keys`, `429 maps rate-limited and
  network throw maps offline`, `retry reuses the same
  clientMutationId`, `signed-out draft visible only in signed-out
  partition until transferSignedOutDraft`.
- Integration: conformance suite both arms over the E29 matrix on local
  Postgres (01 harness); `npm run check` green throughout (04's copy
  sweep per R1 makes `Me.claimed`/new codes compile before this plan
  starts — a compile error here is a 04 handoff bug, not a 14a edit).
- Playwright (`e2e/14a/drafts-and-identity.spec.ts`, 390 px + desktop):
  draft survives reload as same account; storage-blocked save-failure
  toast; **two accounts in one browser context** — sign out A, sign in
  B: B's drafts empty, bell empty until poll, header signals cleared
  (S17); IndexedDB keys inspected via `evaluate` contain the account
  hash, never a pen name.

## Acceptance criteria

- `npm run check` + conformance **both arms over the full E29 matrix**
  green; Playwright `e2e/14a` green.
- Prod build bundle contains no `SimPanel`/`st-sim-v6` strings; demo
  flag off ⇒ zero SIM UI text in DOM.
- Recursive scans in tests prove no owner/rank/live-count key reaches
  any client store (P2/P4/P9, R9).

## Out of scope

Feature screens and route pages (14b), auth-dialog UI and gate mounting
(14b/15), copy-table content (04), sound engine (15), server
loaders/actions/poll (03/05/06/07/08/11), OG/share image routes
(post-launch per R4 — share slips stay client-generated in 14b).
