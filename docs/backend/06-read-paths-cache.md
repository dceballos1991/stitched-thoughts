# 06 — Read paths and caching: feeds, thread, profile, /me, read actions

Outcome: paged, per-viewer projected reads (`FeedCard` with bounded visible
slice) over the shared pure feed ordering, a viewer-independent cached thread
body plus uncached per-viewer overlay, profile/`/me`/invite/seed loaders, and
the Server Actions that carry them to 14a — fast at 100k writers, leak-free
across viewers, current-minute stitches withheld from feeds (S9).

Decisions: D-04 (definer invocation), D-09, D-10, D-25 (invite/follow
visibility), D-26 (`my_spool`), D-30–D-35, D-37, D-46.

## Depends on

02b (indexes, `threads.opener_hand_id`, definer signatures), 02a
(`truncateToMinute` in `src/lib/time.ts`), 04 (`FeedCard`, golden vectors,
counting/`cardSliceCount` helpers), 01 (`FEED_ORDER_SECRET` env), 03
(transaction helper below).
**Wave 2a (E11):** lands before 05/07/11 integration — 05 publishes/knots/
deletes call this plan's invalidation helpers, 07 assembles search cards
through this plan's serialize, 11's mark-clear invalidates through here.
No stub interfaces: downstream plans import the exact names below.

## Owns (exact paths)

- `src/lib/reads/feed.ts` (open candidates + rotation, knotted/following keysets)
- `src/lib/reads/thread-body.ts` (`'use cache'` public body + `cacheTag`)
- `src/lib/reads/overlay.ts` (per-viewer `isMine`, `keptByMe`, read seq)
- `src/lib/reads/profile.ts`, `src/lib/reads/me.ts`, `src/lib/reads/serialize.ts`
  (per-viewer `FeedCard` assembly, batched hand-mark resolution, newest-pin
  resolution — plan 06 is the sole owner of newest-pin logic, E14)
- `src/lib/reads/invalidate.ts` (`invalidateThreads(ids)`, `invalidateWriter(name)`)
- `src/data/read-actions.ts` (`"use server"` wrappers, E2 — see §Exposes;
  plan 07 owns the `search`/`suggestTags` exports in this same file, pf-read2)

`src/lib/time.ts` is plan 02a's (D-37); this plan imports `truncateToMinute`
from it and never copies it. Route files and RSC seeding are 14a/14b's; this
plan exports the loaders and read actions they call.

## Visibility predicate (state once, apply everywhere — E5/S9)

Every loader below applies this exact predicate; no loader re-derives it:

- **Opening hidden** (opening stitch `hidden_at IS NOT NULL` or
  `threads.hidden_at IS NOT NULL` — plan 10 sets both in one transaction):
  the thread is entirely not-found. Feed/search/profile exclude it;
  `getPublicThreadBody` returns `null` (direct `/t/<id>` visit 404s — hidden
  text is never served from the cached body).
- **Non-opening hidden stitch:** excluded from bodies, profile pages, and all
  snippet/slice derivation. `lastSnippet`/`lastStitchAt`/`openingSnippet`
  derive from the last/first **visible** stitch only.
- **Feed/search quantisation (S9):** a stitch with `created_at >=
  date_trunc('minute', now())` (i.e. in the current minute bucket — stored
  times are minute-truncated, R8) is invisible in feed cards: counts, slice,
  snippets, and bucket assignment ignore it, and a thread whose newest stitch
  is in the current bucket does not appear in feeds/search at all until the
  bucket closes. Direct thread-body reads (participant read-your-own-writes,
  E33) are **not** bucket-withheld — withholding scope is feeds + search only.
- **Opening-block:** a thread whose `threads.opener_hand_id` is in the
  viewer's blocked set for that thread is excluded from all three feed pages
  and from search/profile contents (E17/F8; existence rules for profiles in
  §Exposes). Block otherwise filters display lists only: thread bodies are
  public text shipped whole and `visibleStitches` filters client-side
  (D-10/R10 — blocked text is present in body payloads by accepted decision,
  never a withholding guarantee).

## Transaction rule for definer calls (E21/S1)

Every definer call in this plan (`my_hand`, `my_spool`, `my_timezone`,
`my_anonymous_stitches`) runs inside `sql.begin` with plan 03's
`setWriterGuc(tx, sessionTokenHash)` as the first statement, setting the 02b
session-token-hash GUC transaction-locally
(`set_config('app.session_token_hash', …)` — name locked with 02b/03 in the
handoff; never a session-level `SET`, never an app-asserted writer id,
recent-auth derived in SQL from the session row). Signed-out viewers make
**zero** definer calls (overlay defaults apply). No query in this plan joins
`restricted.*`, aggregates `daily_spool` directly (S24), or selects
`timezone`, `keep_count`, `rank_score`, or `rank_band` into any payload
(R9/P2 — `rank_band` is 07's internal ordering input only, 09).

## Consumes / exposes

Consumes: 02b tables/indexes/definer functions; 04 `openFeed` rotation
primitives, `openBucket` thresholds, `cardSliceCount`, `countForText` (import
from `src/domain/rules.ts` / `src/domain/script-limits.ts` — do not fork; if a
needed primitive is unexported, list it in your report for a 04 re-run rather
than copying); 02a `truncateToMinute`; 05's counter columns (read-only);
09's `public_stats_snapshots` rows (boundary-frozen, D-30) — never live counts.

Exposes (loaders):

- `assembleFeedCards(threadIds: string[], viewer): Promise<FeedCard[]>`
  (serialize.ts; exported for 07's search cards): fetches the threads' visible
  stitch rows in one batch, applies the predicate + viewer's blocked set
  (one `thread_blocks` query for the page's thread ids; empty signed-out),
  then per card: visible stitch set in seq order; slice = first
  `cardSliceCount(texts)` visible stitches (whole stitches, ≤90 words and
  ≤270 graphemes cumulative, first always whole — perf budget: 20 cards/page
  ⇒ ≤ ~1,800 words of slice text per page); `colorSeq` = first-appearance
  rank modulo 6 over the full visible sequence (S32 — computed from row
  `hand_id`s server-side, raw hand ids never shipped); `isMine` via one
  `my_hand(thread)` definer call per card inside the read transaction
  (signed-in only); counts over the visible set with the 04/E18 mapping
  (`wordCount` sums word-unit words — char stitches contribute 0;
  `charCount` sums char-unit graphemes); `handCount` = distinct visible
  hands; `lastStitchAt` = max visible `created_at`; `seed` = `seed_word`;
  `bucket` from visible `stitchCount` thresholds at read (E36 — the stored
  `threads.bucket` column is never read for ordering; ageing promotion is
  computed at read in the open feed); `handMarkId` per slice stitch = pinned
  mark iff named and mark `deleted_at IS NULL` (R3 belt-and-braces — steward
  hide nulls pins via 11's `clearMarkPins`). One batched mark `IN` query per
  page resolves all distinct pin ids. No `keepCount`/`rank` fields exist.
- `getOpenFeedPage(viewer, cursor)`: ≤150 candidates via partial index (D-33)
  filtered by the full predicate (hidden, opening-block via
  `opener_hand_id`, reader languages `[]` = all, current-bucket withholding);
  bucket+ageing interleave in memory via 04 rotation with viewer key =
  HMAC-SHA256(`FEED_ORDER_SECRET`, `${localDate}:${accountId|"signed-out"}`)
  (P6/F20 — raw account id/pen name never hashed; daily rotation comes from
  the date in the HMAC message). **Cursor (E36):** opaque
  `base64url({d: localDate, o: offset})` into the recomputed day order;
  duplicates/skips across a page boundary when stitches land mid-pagination
  are explicitly acceptable (page-1 golden parity only); tampered cursor →
  first page. Returns `FeedCard[]` + `nextCursor`.
- `getKnottedPage(viewer, cursor)`, `getFollowingPage(viewer, cursor)`: the
  **same** predicate filters as open (E17 — hidden, opening-block, language,
  withholding). Keysets: knotted `(knotted_at desc, id)`; following = distinct
  threads with a named stitch by a followed writer, `(last_stitch_at desc,
  id)`. Both return `FeedCard[]` via `assembleFeedCards`.
- `getPublicThreadBody(threadId)`: `'use cache'` loader (internal only —
  never exported to the client), `cacheTag('thread:<id>')`, viewer-independent
  JSON: thread fields (`form,title,lang,seed,tags,createdAt,knottedAt`,
  minute-truncated) + visible stitches in seq order (`id, hand, signature,
  penName, text, handMarkId` [deleted excluded], `createdAt` minute).
  **No** `isMine`, **no** `keptByMe`, **no** block filtering (D-10/R10).
  Opening hidden → `null`. `cacheLife` exact values (E33): open bodies
  `{revalidate: 60, expire: 300}` seconds; knotted bodies
  `{revalidate: 3600, expire: 604800}`.
- `getThreadOverlay(viewer, body)`: applies `isMine` via lookup-only
  `my_hand(thread)` (never creates a hand, S32), `keptByMe` from a `keeps`
  PK lookup, returns domain `Thread` with `keptByMe` set. Signed-out:
  `isMine=false`, `keptByMe=false`, zero definer calls.
- `getWriterProfilePage(penName, cursor)`: not-found identity (D-46) for
  nonexistent, unclaimed, claimed-but-never-named, and **deleted** (tombstone,
  R7) writers — indistinguishable responses. Existence is reader-independent
  (F21): profile exists iff the writer has ≥1 named non-hidden stitch
  anywhere; a reader who blocked every opener gets the profile with an empty
  threads page, not a 404. Contents: distinct threads by latest named visible
  stitch, keyset `(created_at desc, thread_id)` over
  `stitches(display_pen_name, created_at desc, thread_id)`, opening-blocked
  threads excluded from contents, each as `FeedCard`. Newest-pin mark (D-32,
  sole owner here): pinned mark of the writer's newest named visible stitch
  (max `created_at`, tie by `thread_id, seq`), walking back to the next stitch
  whose pin is not `deleted_at`; else null. `publicStats` = latest snapshot
  row for this writer only (per-profile fetch, P2), else null.
  `resolveNewestPinMarkIds(penNames: string[]): Promise<Map<string,
  HandMark | null>>` exported for 07's writers group (one batched query).
- `getMeData(viewer)`: signed-in claimed writers only. `me` assembled from:
  `my_spool()` definer **only** (02b signature: own rows `(local_date, unit,
  units_used)`) for `spoolByUnit` — the row whose `local_date` equals the
  writer-local today (computed in-tx from 02b's `my_timezone()`; the tz value
  never leaves the transaction or any payload, S24) per unit, plus the
  mirrored `wordsUsedToday` compat field, and `keptDates` = all returned
  `local_date`s (no direct `daily_spool` aggregate, S24); own
  `writer_profiles` row for `claimed`, `lastSignature`
  (`last_signature`, maintained by 05), `readLanguages` — `timezone` is never
  selected or serialised; current hand mark (`current_hand_mark_id`,
  `deleted_at` excluded → null); own `follows`, `keeps`, `thread_blocks`
  (as `blockedHands`), `read_markers` (as `lastReadStitchIds`).
  `sentInvites: {threadId, penName}[]` from own `invites` rows (invitee pen
  name via public profile join — own data only).
  `getMyStats` live counts with live `myStats` semantics (any signature):
  `threadsStitched` = distinct threads with ≥1 stitch by me, `namedStitches`
  = my named stitch count, `keptCount` = keeps **by others** on threads I
  stitched in (private counts include anonymous threads, unlike the public
  snapshot);
  `anonymousStitches` via `my_anonymous_stitches()` only when SQL-derived
  recent-auth (<10 min session) passes — otherwise `null`, never 0 (E44).
- `getInviteCandidates(threadId)` (E23/E39): claimed viewer only; returns
  `InviteCandidate[]` = (writers I follow ∪ writers with a named stitch in
  this thread) − self − writers whose hand in this thread I blocked, filtered
  to the profile-existence predicate (≥1 named stitch; no seed/fake writers
  server-side), ordered `penName asc`. `recentLine` per 04's definition.
- `getSeed(lang = "en")` (E23): most recent `seeds` row for `lang` with
  `date <= current UTC date`; none → `{word: "", gloss: null}`.
- `getSentInvites(viewer)` (me.ts, pf-read2): the caller's own `invites` rows
  as `{threadId, penName}[]` (invitee pen name via public profile join — own
  data only); `getMeData`'s `sentInvites` field reads this same loader.
- `invalidateThreads(ids)`, `invalidateWriter(penName)` (invalidate.ts):
  server-only `updateTag('thread:<id>')` per id / `updateTag('writer:<pen>')`.
  Call sites (doc-comment in file, E33/E40): 05 publish, 05 knot, 05 account
  deletion, 11 set/clear-hand-mark, 11 steward `clearMarkPins`, 10 hide/unhide
  — always called **inside the mutation action post-commit**, never by
  returning ids to the client. Read-your-own-writes: 05 publish/knot actions
  call `invalidateThreads` before responding, so the author's next
  `fetchThread`/`fetchFeedPage` never serves the pre-write body.

Exposes (read transport, E2 — `src/data/read-actions.ts`, `"use server"`):
thin wrappers with signatures identical to the plan-04 client methods:
`fetchFeedPage(kind, cursor?)`, `fetchThread(id)` (awaits the internal
`'use cache'` body loader, then `getThreadOverlay`, then returns the overlaid
`Thread | null` — the cache loader itself is never client-exported),
`fetchProfilePage(penName, cursor?)`, `getInviteCandidates(threadId)`,
`fetchSeed(lang?)`, `fetchSentInvites()` (over `getSentInvites`, pf-read2),
`getMyStats()` (over `getMeData`), plan 07's `search`/`suggestTags` exports
(07 owns those two; same file per 14a's import path, pf-read2), and internal
`getMeState(): Promise<{me: Me | null, sentInvites} | null>` for 14a's facade
store (not a `StitchedClient` method). Notifications paging is **not** a read
action — 14a pages the plan-08 poll route by cursor (E23). Private actions
(`getMeState`, `getMyStats`) are `force-dynamic` consumers: `/me` and these
actions carry `Cache-Control: private, no-store` (S18 — route headers owned
by 14b, asserted there and in 17); no `'use cache'` anywhere in this file.

## Steps

1. `serialize.ts`: predicate application, per-viewer assembly, `colorSeq`,
   one batched mark query, `truncateToMinute` on every serialised time.
2. Feed queries (all three pages, full predicate) + HMAC viewer key + offset
   cursor; wire golden vectors (`src/test/golden-feeds.json` from 04) as a
   server test with the fixture's fixed viewer key injected: same fixture →
   same page-1 order as sim.
3. Cached body + overlay split under the transaction rule; prove with the
   two-viewer test (below).
4. Profile/`/me`/invite/seed loaders + `resolveNewestPinMarkIds`.
5. `read-actions.ts` wrappers + `invalidate.ts` helpers with the caller
   doc-comment.

## Test plan

- Unit: cursor encode/decode (keyset/offset tamper → first page), truncation,
  language filter (`[]` = all), `colorSeq` first-appearance assignment,
  `cardSliceCount` boundaries via serialize fixtures.
- Integration (local Postgres): golden-vector parity vs sim `openFeed`
  (page 1); pagination walks knotted set without duplicates at page size 20
  (open-feed offset duplicates across pages acceptable per §Exposes — assert
  page-1 order only); opening-block exclusion on **all three** pages;
  current-minute withholding (stitch in current bucket absent from feed card
  counts/snippet/slice, present after bucket closes — inject clock);
  hidden-opening thread absent from feeds **and** `fetchThread` returns null
  (E5 body-loader case); non-opening hidden stitch absent from body/profile
  with `lastSnippet` from the last visible stitch; profile pages distinct
  threads by latest named stitch; profile existence reader-independent
  (blocked-opener reader: profile present, empty page; deleted writer: 404
  identical to nonexistent); newest-pin falls back past a `deleted_at` pin;
  invite candidates exclude self/blocked/never-named; seed loader `en`
  fallback to latest past row; `getMyStats` anonymous `null` with aged
  session fixture, count with fresh session (never fabricated 0);
  `timezone`/`keepCount`/`rank` absent from every payload (recursive scan);
- Cache/overlay: render body as viewer A (cached payload has no `isMine`/
  `keptByMe` keys), then B sees own overlay correct and A's overlay never
  served; read-your-own-writes (05-style publish tx + `invalidateThreads` →
  immediate `fetchThread` sees the new stitch; knot + invalidate → thread
  leaves open feed same-request); pool contamination (two sequential
  transactions, different session tokens, same pooled connection — second
  sees only its own `my_hand`/`my_spool` rows, E21/S1); HMAC order differs
  for two viewer secrets on one fixture and code contains no raw
  account-id/pen-name hashing (`grep`).
- Playwright: none here (14a/14b flows under `e2e/`, plan 01 config).

## Acceptance criteria

- Golden parity green; cross-viewer cache + read-your-own-writes tests green;
  `EXPLAIN` snapshot in report shows index-only scans for knotted/following
  candidates; no query joins `restricted.*` outside definer calls and no
  direct `daily_spool` read outside `my_spool()` (`grep` audit); read-action
  signatures match plan 04 exactly (`grep` diff of exports); `npm run check`
  green.

## Out of scope

Search ranking/snippets (07 — consumes `assembleFeedCards`), poll endpoint
(08), route/RSC wiring (14a/14b), counters/snapshot computation (05/09),
hand-mark writes/pins (11), follow/invite writes (05 — this plan only
shares the visibility predicate they must reuse).
