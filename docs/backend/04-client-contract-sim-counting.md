# 04 — Client contract v2, sim lockstep, per-script counting

Outcome: one frozen `StitchedClient` contract (facade retained for
me/notifications/drafts/thread-cache, paged projections for feed/profile/search,
pessimistic publish) implemented identically by the sim today and the HTTP
client later, per-script counting shared by sim/server/composer, and a
fixture/copy sweep so the frozen contract compiles everywhere on merge — no
live `keepCount`, no `rank`, no bulk stats map, no owner field in any payload.

Decisions: D-01, D-09–D-15, D-17/D-19 (contract side), D-24 (attestation
inputs), D-25 (uniform invite/follow), D-33 (golden vectors), D-34/D-36/D-37
(payload removals), D-38 (bell types, contract side).

## Depends on

01 only. Runs parallel with 02a. **Wave-1 feeder (E11/E12):** must merge before
05 starts and before 06 codes against `FeedCard`; 02b definer signatures are
consumed by 06, not defined here. **Freeze rule:** after this plan merges,
changes to `src/domain/*` or `src/data/client.ts` need a new ADR in
`00-decisions.md`.

## Owns (exact paths)

- `src/domain/types.ts`, `src/domain/rules.ts`, `src/domain/script-limits.ts` (new)
- `src/domain/rules.test.ts` (extend; never weaken existing assertions)
- `src/data/client.ts`, `src/data/errors.ts`
- `src/data/feed-card.ts` (new — `FeedCard`, `FeedCardStitch`, page/cursor types)
- `src/sim/**` (client, search, seed, panel — lockstep implementations only)
- `src/test/contract/stitch-conformance.test.ts`, `src/test/make-fake-client.ts`,
  `src/test/golden-feeds.json`
- Fixture/copy sweep (R1/E1 — the only feature edits this plan makes):
  - `src/features/compose/controls.tsx` — `COMPOSE_ERROR_COPY` entries for the
    three new codes only, plus the `title-too-long` string (unit-neutral copy,
    §Counting). No other compose behaviour edits.
  - `src/features/me/sign-in-dialog.tsx` — `serverCopy` mapping only (new codes).
  - `src/features/hand/hand-mark-dialog.tsx` — `errorCopy` mapping only (new codes).
  - Fixture literals only: every `Me`/`ClientState`/`Thread` fixture in
    `src/features/**/*.test.{ts,tsx}`, `src/app/**/*.test.{ts,tsx}`,
    `src/sim/**/*.test.{ts,tsx}` and `src/test/**`, enumerated by
    `grep -rn "wordsUsedToday" src` plus `grep -rn "publicStatsSnapshot\|rank:" src`
    on test files. Sweep edits add `claimed`/`spoolByUnit`/`keptByMe` and
    delete `rank`/`publicStatsSnapshot` fields; no assertion text changes.

## Contract changes (implement exactly)

`StitchedClient` keeps `subscribe/getSnapshot/getServerSnapshot` and every
existing mutation name/signature except the deliberate breaks listed here
(facade retained per D-09; the sweep above is what makes the breaks compile).

- Mutations (D-11): `addStitch({threadId, text, signature, clientMutationId})`
  and `openThread({form, title, text, signature, useSeed, tags, lang?,
  clientMutationId})` — `clientMutationId: string` is **required** on both
  (E6: a retry with the same key must be detectable before any other check;
  composer mints once per attempt sequence and reuses on retry).
  `setHandMark(mark | null)` signature unchanged; every hand-mark validation
  failure throws `invalid-hand-mark` (R13/S37 — never `too-long`, `unknown`,
  or `not-allowed` for a rejected mark). `report(stitchId)` only — v1 has no
  mark-report method and no `markHides` anywhere (R3/E15).
- Auth (D-12/D-24, S4/S5/R6 — signatures locked verbatim with plan 03, which
  owns the Server Actions): `requestMagicLink({email, turnstileToken})`,
  `claimPenName({penName, timezone, readLanguages, acceptTerms,
  ageAttestation, turnstileToken})` with `acceptTerms`/`ageAttestation`
  typed as literal `true` — the contract form of the 16+ and terms
  attestations (server stores terms version and a definer-stamped,
  minute-truncated `age_attested_at` via 02b
  `create_writer_profile(pen_name, skeleton, timezone, read_languages,
  terms_version)`, plan 03; `false`/missing →
  `not-allowed`, no row). **There is no `region` field in any input or type.**
  `checkPenNameAvailability(penName, turnstileToken): Promise<{available:
  boolean}>` — server requires a signed-in unclaimed session + Turnstile
  with plan 03's `availability-session` + `availability-ip` buckets
  (10 attempts/day each, 300 ms padded answers); the token is pass-through,
  enforcement is never client-side.
  `signOutEverywhere(): Promise<void>` added (S21; server plan 03, settings
  surface 14b). `signIn({penName})` stays sim-only in a comment, excluded
  from conformance.
- Errors (D-13): `errors.ts` gains exactly `rate-limited`, `offline`,
  `invalid-hand-mark`. Copy landed in the same change (sweep above):
  compose — `rate-limited: "slow down a moment, then try again."`,
  `offline: "you appear to be offline."`, `invalid-hand-mark: "that hand
  mark does not work. try drawing it again."`; sign-in `serverCopy` —
  rate-limited `"too many tries. wait a moment and try again."`, offline
  `"you appear to be offline."`; hand `errorCopy` — invalid-hand-mark as
  compose. Sim throws `rate-limited`/`offline` never; HTTP mapping is 14a's
  (fetch rejection → `offline`, 429 → `rate-limited`, server `StitchedError`
  codes pass through verbatim, `message` never shown).
- `Me` (E7 shape decision, locked with 14a/15): `claimed: boolean`
  **required** (R1), `spoolByUnit: Record<CountUnit, number>` **required**
  (per-unit units used today — word and char pools independent), and
  `wordsUsedToday: number` retained **required** as the word-pool
  compatibility field (`wordsUsedToday === spoolByUnit.word` in both arms;
  no separate `charsUsedToday` scalar — char pool reads `spoolByUnit.char`).
  No `timezone` field (S24: timezone is never serialised), no `markHides` (R3).
- `Thread`: `rank` field **deleted** (P2 — sim stops stamping it; sim-internal
  ordering keeps an unshipped map). `keptByMe: boolean` **required** added
  (R9/S8; sim populates from `me.keeps`, server overlay from `keeps`).
  `Stitch` shape unchanged. Every `createdAt`/`knottedAt`/`lastStitchAt` in
  both arms is minute-truncated ISO (`…T10:00:00.000Z`, R8/S7 — sim stamps
  via `truncateToMinute` from `src/lib/time.ts`, plan 02a). All ids are opaque
  strings; HTTP/server ids are UUIDv4 (P5), sim sequential ids are a
  documented divergence. No client-facing type carries an owner/`userId`/
  `writerId` field (P9/F1).
- Paged reads (D-34 projections; signatures frozen here, transports in 06/07):
  `fetchFeedPage(kind: "open"|"knotted"|"following", cursor?): Promise<{cards:
  FeedCard[], nextCursor: string | null}>`,
  `fetchThread(id): Promise<Thread | null>` (whole thread ≤8 stitches in seq
  order with viewer overlay applied server-side by 06's read action; body
  text is public thread text — block filtering of the display list stays
  client-side per D-10/R10),
  `fetchProfilePage(penName, cursor?): Promise<{profile: WriterProfile | null,
  nextCursor: string | null}>` where `WriterProfile.threads: FeedCard[]`
  (deliberate break from `Thread[]`; 14b rewrites the profile surface),
  `fetchNotificationsPage(cursor?): Promise<{notifications: Notification[],
  nextCursor: string | null}>` (HTTP arm pages the plan-08 poll cursor; there
  is no separate notifications endpoint, E23),
  `getInviteCandidates(threadId): Promise<InviteCandidate[]>` with
  `InviteCandidate = {penName: string, recentLine: string | null}` (E23;
  recentLine = `quoteLead(text, 6)` of their latest named stitch in this
  thread, else null),
  `fetchSeed(lang = "en"): Promise<{word: string, gloss: string | null}>`
  (E23; `"en"` at launch, matching unfiltered `seedFeed`),
  `fetchSentInvites(): Promise<{threadId: string, penName: string}[]>`
  (E23 hydration; the caller's own sent invites, same rows 06's `getMeData`
  puts on `ClientState.sentInvites` — 14a codes against this method name),
  `getMyStats(): Promise<MyStats>` with `MyStats.anonymousStitches:
  number | null` — null means recent-auth absent (E44: never a fabricated 0;
  signed-out returns zero named counts and `anonymousStitches: null` in both
  arms), `suggestTags(prefix): Promise<string[]>` (scoped server-side, §07),
  `search(query): Promise<SearchResults>` v2 below.
- `publicStatsSnapshot` is **deleted from `ClientState`** (P2/F7). The facade
  (14a) keeps a per-profile cache `publicStatsByPenName` populated only from
  single `fetchProfilePage` responses — never a bulk map, never prefilled.
  Sim `getSnapshot` returns no bulk map; sim `fetchProfilePage` computes the
  one requested writer's entry from internal state. `sentInvites` stays on
  `ClientState` (HTTP arm populates it from 06's `getMeData`).
- Per-surface list (E32/D-09, mirrored in 14a/14b Steps): facade retained for
  `me`, notifications, drafts, thread cache. Paged-hook rewrites own feed,
  profile, search, and the `/me` keeps + anonymous sections. Unmigrated
  features may read sim `ClientState.threads` until 14b rewires them — listed
  as a sim divergence, not contract behaviour.
- Bell types (E23/E38, contract side): `YourMoveHead = {threadId, stitchId,
  actorPenName: string | null, stitchLead, threadLabel, colorSeq: number,
  createdAt}` in `types.ts` (08 producers the values; `colorSeq` is the
  head hand's first-appearance colour in thread). `BellRow` is plan 08's
  server payload type; 14a maps it to `Notification` (mapping owned there).
  The `Notification.kind` union includes `moderation` (the 02b
  `notify_writer_of_hide` hide notice, D-31): `actorPenName`, `stitchLead`
  and `colorSeq` are always null for it and no stitch is quoted.
- Drafts (S17/P9): `saveDraft`/`discardDraft` signatures unchanged. Contract
  rule: the HTTP arm keys its store by a hash of the session user id and
  wipes drafts + client stores on any identity change (14a implements);
  sim device-global drafts are a documented divergence.
- Sign-in gate (E24, shape locked with 14a/14b/15): in `src/data/client.ts`
  freeze `export type SignInGateContextValue = { requestSignIn():
  Promise<"claimed" | "abandoned">; registerSignInOpener(opener: (() =>
  Promise<"claimed" | "abandoned">) | null): void }`. 14a's provider owns the
  context value and exports `useSignInGate(): SignInGateContextValue` from
  `@/data/provider`; 14b's auth dialog registers its opener on mount
  (`registerSignInOpener(null)` on unmount) and resolves `"claimed"` only
  after a successful claim (publish then resumes with the same
  `clientMutationId`), `"abandoned"` on close/abandon/expire and whenever no
  opener is registered. Plan 15 mounts `WriteFirstGate` through this hook only.

`FeedCard` (`src/data/feed-card.ts`, R2/E3 extend, R9/S8 remove):

```ts
export type FeedCardStitch = { id: string; text: string; signature: Signature;
  penName: string | null; isMine: boolean; handMarkId: string | null; colorSeq: number };
export type FeedCard = { id: string; form: Form; title: string | null; lang: string;
  seed: string | null; tags: string[]; stitchCount: number; wordCount: number;
  charCount: number; handCount: number; knottedAt: string | null; lastStitchAt: string;
  lastSnippet: string | null; openingSnippet: string | null; bucket: OpenBucket;
  visibleStitches: FeedCardStitch[] };
```

Semantics (06 serialize assembles per viewer; sim assembles identically over
its visible set): all counts/snippets/slice derive from the same per-viewer
visible set (non-hidden, bucket-closed, not blocked — D-34). `visibleStitches`
is the bounded slice (field name locked with 14a/14b, pf-read2): whole visible
stitches in seq order under the `cardSliceCount`
budget (§Counting), first stitch always included whole. Slice stitches carry
`colorSeq` (0–5, first-appearance rank modulo 6 over the full visible thread,
S32), never a raw hand id (D-36). `handMarkId` is null for anonymous stitches
and for `deleted_at` marks (R3). `openingSnippet` = first visible stitch cut
unit-aware at 6 words / 18 graphemes with `"..."` iff cut (the `openingWords`
rule); `lastSnippet` = same cut on the last visible stitch; both null when the
visible set is empty. `bucket` = `openBucket` thresholds on the visible
`stitchCount` (≤2 `just-opened`, ≥5 `nearly-knotted`, else `moving`), computed
at read (E36). **No `keepCount`, no `rank`** — `threads.keep_count` stays
internal (rank + nightly snapshot only, R9).

`SearchResults` v2 (P1/E22/D-36 amendment):

```ts
export type SearchThreadResult = { card: FeedCard;
  snippet: { text: string; ranges: [number, number][] } | null; matchedStitchId?: string };
export type SearchResults = { writers: { penName: string; handMark: HandMark | null }[];
  tags: { tag: string }[]; threads: SearchThreadResult[] };
```

`matchedStitchId` is present **only** when the matched stitch is named and
visible to the reader (byline lookup); absent — key omitted, never null —
for anonymous matches and title/tag-only matches. No `threadCount` anywhere
(P1/F9). The card carries the result, so 14a fetches the thread on tap only;
no per-result adaptation fetches (E22).

## Counting (D-15, E7/E18/E45/S34)

`src/domain/script-limits.ts`: `CountUnit = "word"|"char"`,
`LIMITS = { word: {spool:100, stitch:50, thread:500}, char: {spool:300,
stitch:120, thread:1500}, title: {word: 6, char: 30} }` (char thread cap =
500×3 and char title = 6 words × 5 graphemes are config planning values, not
code). JA 300/120 are starting config values a JST steward confirms (README
founder step) — data, never literals in components.

- `unitForText(text): CountUnit` (E45): unit of the **first grapheme that is a
  letter or digit** (`\p{L}`/`\p{N}`); Han/Hiragana/Katakana → `char`, else
  `word`; no letter/digit → `word`. Leading punctuation/emoji/spaces never
  decide it.
- `countForText(text): {units, unit, graphemes, words}` — `words =
  countWords(text)`, `graphemes = countGraphemes(text)` always computed;
  `units = unit === "char" ? graphemes : words` (char path has no mega-token
  division). **DB mapping (E18, identical in 02a/05/06):** a char stitch
  stores `word_count = 0, grapheme_count = graphemes`; a word stitch stores
  `word_count = words, grapheme_count = graphemes`. Thread counters sum
  per-unit: `word_count` over word stitches, `char_count` over char stitches.
- Mixed-unit thread cap (E45/D-15): the word subtotal and char subtotal cap
  **independently** (500 words and 1500 chars); no unit conversion.
- Title validation (E45/S34): `validateTitle(title: string | null)` passes iff
  null/empty or `countForText(title).units <= LIMITS.title[unit]`.
- `hasForbiddenControls(text): boolean` (S34): true iff any code point is
  Unicode category `Cc` except `\n`/`\t`, or a bidi control
  (`U+202A–U+202E`, `U+2066–U+2069`, `U+200E`, `U+200F`). Domain validation
  for stitch text and titles (plan 05 rejects server-side with the same
  helper); `U+200D`/`U+200C` are not forbidden.
- Spool/limit functions (E7, signatures frozen): `spoolLeftToday(me, unit) =
  max(0, LIMITS[unit].spool - me.spoolByUnit[unit])`; `wordsLeftToday(me)` kept as
  the `unit="word"` wrapper so existing feature callers compile unchanged;
  `canAddStitch(thread, me, unit: CountUnit = "word")` checks
  `spoolLeftToday(me, unit)`; `stitchWordLimit(thread, me, unit = "word") =
  max(0, min(LIMITS[unit].stitch, spoolLeftToday(me, unit),
  LIMITS[unit].thread - threadUnits(thread, unit)))` where
  `threadUnits(thread, unit)` sums `countForText` over stitches of that unit.
  `rules.ts` spool/`canAddStitch`/`stitchWordLimit` rewire through these
  helpers; existing en behaviour asserted unchanged by current tests.
- `cardSliceCount(texts: string[]): number` (pure, in `rules.ts`): smallest
  count of leading whole stitches fitting the card budget — cumulative
  ≤90 word-units **and** ≤270 graphemes, first stitch always counted
  (mirrors `cardStitches`). Sim and 06 serialize both call it; no divergent
  slice logic anywhere.

## Sim lockstep

Sim implements new methods over its snapshot state: paged fetches slice
`openFeed/knottedFeed/followingFeed` output with the same filters as 06
(hidden opening excluded, opening-block exclusion, language filter,
current-minute withholding against snapshot `now` — R8/S9), `fetchThread`
applies `isMine`/`keptByMe` as today, `search`/`suggestTags` return the v2
scoped shapes (sim suggestTags scopes to the reader-visible corpus and orders
alphabetically after prefix tier — no counts, F17), ambient `addFakeStitch`
remains (demo/test only, D-43). Sim stamps minute-truncated times, populates
`spoolByUnit` per unit (with `wordsUsedToday` mirroring the word pool), stamps no `rank`, and serves
public stats per-profile on `fetchProfilePage` only. Documented divergences
(comment block in `src/sim/README`): fake login, sequential ids, instant
commits, whole-corpus snapshot internally, availability/claim without
session or Turnstile, device-global drafts, `getMyStats` returning a live
anonymous count (no session-age concept). None of these may leak into HTTP
shapes: sim snapshot `Thread[]` objects carry no owner field (P9/F1).

## Steps

1. `script-limits.ts` + `countForText`/`unitForText`/`hasForbiddenControls`/
   `validateTitle`/`cardSliceCount`; rewire spool/limit functions in `rules.ts`.
2. Types: `Me.claimed` + `Me.spoolByUnit`, `Thread` (`rank` out, `keptByMe`
   in), `FeedCard`/`FeedCardStitch`, `SearchResults` v2, `YourMoveHead`,
   `InviteCandidate`, paged-read + `fetchSeed` + `signOutEverywhere`
   signatures, `SignInGate` types, `MyStats.anonymousStitches: number | null`,
   `ClientState.publicStatsSnapshot` deleted.
3. Errors: three new codes in `errors.ts`, then the fixture/copy sweep (Owns)
   in the same step — `npm run check` is green at step end, feature files
   touched only as enumerated there (R1).
4. Sim: implement additions (paged reads, v2 search/suggestTags, per-unit
   spool, minute timestamps, per-profile stats, gate types unused by sim).
5. Conformance suite: one test file parameterised over `makeSimClient()` now,
   `makeHttpClient()` later (14a registers its impl and must run the full
   matrix in §Test plan, both arms; you ship the sim arm plus the harness).
   `makeFakeStitchedClient(state)` replaces hand-rolled fakes shape (existing
   11 test files migrate in 14a).
6. Golden vectors: fixed fixture state → `openFeed` order JSON (D-33, fixed
   `viewerKey: "golden-viewer"`, all fixture timestamps before the current
   bucket) consumed by plan 06's server test unchanged, plus one `FeedCard`
   slice golden case (visible-set slice ids + `colorSeq` assignment).

## Test plan

- Unit: counting table — en sentence (words), JA string of 130 chars →
  `char, 130` and stitch-limit rejection at 121, zh chars, leading-punctuation
  then JA → `char` (first letter/digit rule), emoji graphemes, long fused
  Latin token still bounded; mixed-thread independent caps (500 words +
  1500 chars both near-full passes, either over rejects); title boundaries
  (6 words ok / 7 rejects, 30 graphemes ok / 31 rejects); forbidden-controls
  corpus (Cc, bidi in stitch and title; `\n`/`\t`/ZWJ pass); `spoolLeftToday`
  per unit and `wordsLeftToday` wrapper parity; `cardSliceCount` budget
  boundaries; pen-name NFC + confusable skeleton corpus (existing
  `rules.test.ts` plus Cyrillic/Greek lookalike cases); `Me.claimed` fixtures.
- Contract matrix (E29 — every row: sim expectation | HTTP expectation |
  must-match or named divergence; HTTP arm is executed by 14a):
  publish/openThread retry with same `clientMutationId` returns the existing
  stitch/thread, no double spool debit (match) · knot (match) ·
  `setHandMark` pin + clear-with-null, invalid strokes → `invalid-hand-mark`
  (match) · draft save/discard call-order under unawaited calls + rejected
  write surfaces, never silent loss (match observable; storage differs) ·
  invite uniform response: unknown / ineligible / cap-hit / blocked-inviter
  all resolve identically `invited.` (match) · `toggleKeep`/`toggleFollow`/
  `block`/`report` stitch-only (match; follow of invisible name →
  `not-allowed`, no oracle text) · `markThreadRead` advance-only (older
  marker second call is a no-op) · `markNotificationsRead` (match) ·
  `setReadLanguages` signed-out applies to reads (match observable) ·
  `getMyStats` recent-auth null anonymous (divergence: sim returns live
  count) · `fetchFeedPage`/`fetchThread`/`fetchProfilePage` not-found
  identity for hidden-opening / never-named / deleted writers (match) ·
  `fetchNotificationsPage` cursor walks poll history without repeats
  (`moderation` rows arrive generic-null, no stitch quoted) ·
  `getInviteCandidates` shape + exclusions · `fetchSeed("en")` ·
  `fetchSentInvites` own-rows-only (match) ·
  `search`/`suggestTags` anonymity fixtures from `src/sim/search.test.ts`
  updated to v2 (match) · claim/availability seam: sim local, HTTP
  session+Turnstile (named divergence) · `signIn` excluded (sim-only).
- Payload scans (P2/P9/S24): recursively assert no `rank`, `keepCount`,
  `publicStatsSnapshot`, `ownerPenName`, `userId`, `writerId`, `timezone`,
  or `markHides` key in any sim-arm snapshot/search/profile payload.
- Perf guard: search over 2,000-thread fixture <1 s (existing sim budget).

## Acceptance criteria

- `npm run check` green **including the sweep** (feature diff limited to the
  enumerated copy functions + fixture literals — `git diff --stat` audit);
  golden vectors committed; counting unit tests cover JA 300/120, title and
  mixed-cap boundaries; conformance matrix sim arm green; no feature
  behaviour file edited beyond the sweep list.

## Out of scope

HTTP implementation (14a), server counting enforcement (05 spends the units),
composer meters (15), DB types (02a/02b), dialog/page UI (14b — copy mappings
only here), poll transport (08).

