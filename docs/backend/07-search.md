# 07 — Search: pg_trgm + windowed snippets, CJK-safe, minimal projections

Outcome: universal search (writers/tags/threads) over Postgres trigram indexes
returning minimal per-reader projections (P1) — windowed snippets, no
`threadCount`, no `matchedStitchId` for anonymous matches, no rank/hand ids/
exact timestamps — with one timeout budget per search, server-side block
filtering, and current-minute withholding (S9).

Decisions: D-15 (CJK fixtures), D-25 (writer visibility), D-34 (FeedCard
rows), D-36 (trigram + P1/S26 amendments), D-37, D-46, D-47 (URL/log
disclosure residual).

## Depends on

02b (trgm indexes, `threads.opener_hand_id`), 04 (domain `parseSearch`,
`foldForSearch`, `highlightRanges`, skeleton fold, `SearchResults` v2),
06 (`assembleFeedCards`, `resolveNewestPinMarkIds`), 03 (limiter bucket +
transaction helper). **Wave 2b (E11):** after 06 lands; parallel with 05/08.

## Owns (exact paths)

- `src/lib/search/search.ts` (service: writers/tags/threads groups)
- `src/lib/search/suggest-tags.ts`
- `src/lib/search/snippet.ts` (windowed candidate →`{text, ranges}` via domain helper)
- `src/lib/search/escape.ts` (LIKE-escape + query caps — small, keep separate)
- `search`/`suggestTags` `"use server"` wrappers **in
  `src/data/read-actions.ts`** (06-owned file; 07 owns these two exports —
  same-file import path locked with 14a, pf-read2; signatures identical to
  plan 04's client methods, E2). No `search-actions.ts` file exists.

UI (sheet/page) exists in `src/features/search/**` (14b rewires transport and
headers; no feature edits here). There is no GET search route in any plan.

## Consumes / exposes

Consumes: 02b GIN trgm indexes; 06 `assembleFeedCards(threadIds, viewer)` +
`resolveNewestPinMarkIds(penNames)`; 04 domain match tiers for final ordering
of survivors; 09 `rank_band` decile values (frozen nightly — search never
reads `rank_score` and never computes live rank, P2/F4).

Exposes `search(viewer, query: SearchQuery): Promise<SearchResults>` (v2
shape from plan 04: writers/tags/threads minimal projections):

- **Limit (S26/E22):** default 20 per group (pinned, D-36); server clamp —
  floor, ≤0 → empty groups, non-finite → 20, >50 → 50. Client limit is never
  trusted beyond the clamp.
- **One budget (S26):** all groups run in **one** `sql.begin` transaction
  with `SET LOCAL statement_timeout = '300ms'` set once at transaction start
  (single per-request budget, not per group). Timeout (`57014`) → empty
  groups, no error-oracle distinction. `q` ≤100 chars (longer → empty
  groups). Folded query <2 graphemes → threads group empty (writers/tags
  still run); this is the minimum-term rule for the threads group.
- Scope from `parseSearch` (`#` tags only, `@` writers only; prefix wins over
  caller `scope`, preserved from sim).
- Writers (≤ limit): trigram/prefix over `pen_name` + skeleton-fold equality
  for `@`, ordered by match tier then `pen_name` asc (live sim ordering);
  only writers with ≥1 named non-hidden stitch (global predicate,
  D-46 — claimed-but-never-named stay invisible; blocks are per-thread-hand
  and do not filter the writers group, whose tap target profile applies
  opening-block to contents per 06/F21). Hand mark = newest pin via 06's
  `resolveNewestPinMarkIds` (batched, `deleted_at` excluded, R3).
- Tags: trigram over `tags.name`, ordered by match tier then `name` asc —
  **no `threadCount` field and no count ordering anywhere** (P1/F9; nightly
  `tags_daily_counts` is not read for ordering). Returns `{tag}` rows only.
  `#tag` scope additionally returns threads carrying a matching tag
  (snippet null, `matchedStitchId` absent, scored by tag alone).
- Threads: candidate stitch ids via `text <% q` (and title/tag match),
  `LIMIT 200`, then per-candidate filtering **before** scoring/snippet
  (P4/F8, reader context from the session — never a client-supplied block
  list):
  - opening-hidden stitches and threads excluded (06 predicate);
  - opening-blocked threads (`opener_hand_id` in viewer's blocked set)
    excluded entirely;
  - a stitch by a blocked hand is never a candidate (another visible stitch
    in the same thread may still match);
  - reader-language filter unless `allLanguages` (writers group unfiltered);
  - current-minute withholding (S9): candidate stitch must satisfy
    `created_at < date_trunc('minute', now())`, and the returned card is the
    bucket-closed visible set from 06 `assembleFeedCards` — a thread opened
    this minute is invisible until the bucket closes.
  Ranking of survivors: domain tier of best visible stitch → `rank_band`
  desc → `last_stitch_at` desc → `id` asc. Snippet (P1): windowed from the
  matched stitch only — word-unit window = matched word ±4 words,
  char-unit window = match span ±30 graphemes, clipped to the stitch;
  `ranges` recomputed on the window text via `highlightRanges` (offsets
  remapped into window coordinates). Title/tag-only matches get
  `snippet: null`. The full stitch text is never returned as a snippet.
  `matchedStitchId` is present iff the matched stitch is **named** and
  visible to this reader (byline lookup only); the key is **absent** for
  anonymous matches and title/tag-only matches (04 type `matchedStitchId?`).
  Top-level result keys are exactly `{card, snippet, matchedStitchId?}` —
  no author/hand/rank/id fields at result level, no stitch-level `createdAt`
  anywhere in the payload (card slice stitches carry no times; the only
  timestamp is the card's minute-truncated `lastStitchAt`), no hand ids
  (slice stitches carry `colorSeq` only, D-36). No author join is performed
  for anonymous matches — assembly reads public stitch columns only via
  06 serialize, and any byline comes from the named stitch inside the card.
- `suggestTags(viewer, prefix)`: scoped to the reader-visible corpus (F17) —
  tags on threads passing hidden + opening-block + reader-language filters
  (signed-out viewer: languages = all, blocks = none); whole-tag prefix first,
  then `name` asc (no count ordering); ≤10; returns `string[]` (04 signature
  unchanged). Same single-transaction budget rule.
- Transport (P8/F10/E2): the `read-actions.ts` wrappers are Server Actions —
  POST with query words in the body, never in a URL. Interactive typing must
  never write `?q=` (14b deletes the debounced `router.replace`; a shared
  `?q=` entry link is stripped into in-memory state on mount by 14b, dialog
  query cleared on close). Search page/action responses carry
  `Cache-Control: private, no-store` and `Referrer-Policy: no-referrer`
  (page headers owned by 14b; no GET route exists to cache). Privacy copy
  (plan 10) discloses the residual: deliberate `?q=` share links, browser
  history, and minimum platform-log retention (R12/S31).
- Hardening (D-36): parameterised queries only, `%`/`_` escaped in LIKE
  paths, rate limit bucket `search-ip` 60 attempts/1 min/IP /64 via plan 03's
  `RATE_LIMITS` table
  (fail → throws `rate-limited`, 04 code; 14a maps copy). Signed-out search
  runs with empty block set and zero definer calls.

## Steps

1. `escape.ts` + caps + clamp + one-transaction timeout budget.
2. Writers/tags group queries (tier ordering, no counts) + `suggestTags` scoping.
3. Threads candidates + pre-scoring filters (hidden/opening-block/blocked
   hand/language/withholding/min-term).
4. Ranking + windowed snippet mapping + cards via 06 `assembleFeedCards`;
   `matchedStitchId` presence rule.
5. `read-actions.ts` wrappers (07 exports); anonymity/payload tests (below)
   before any
   UI wiring claim.

## Test plan

- Unit: `parseSearch` scopes, escape corpus (`%`, `_`, `\`, quotes), snippet
  windows (50-word stitch → ≤9-word window; ranges land inside window text
  and highlight the matched words; accented + combining marks; char-unit
  ±30-grapheme window), tier ordering, limit clamp table (0, NaN, 999→50,
  default 20).
- Integration (local Postgres): seed EN/ES/JA threads; typo query matches;
  `#tag`/`@writer` scoping; language filter + `allLanguages` override;
  **payload shape asserts:** result top-level keys exactly
  `{card, snippet, matchedStitchId?}`; anonymous match → `matchedStitchId`
  key absent, snippet has exactly `{text, ranges}`; named match →
  `matchedStitchId` present; recursive scan finds no `rank`, `rankBand`,
  `rank_score`, `keepCount`, `threadCount`, `*UserId`, `writerId`, owner or
  author keys, and no stitch-level `createdAt` (P1); tag rows exactly
  `{tag}`; hidden thread never returned; blocked hand's unique word returns
  no thread; opening-blocked thread absent in every scope; stitch in the
  current minute invisible until the bucket closes (inject clock);
  1-grapheme query → threads group empty with writers/tags still answered;
  pathological query returns empty groups inside the single budget (one
  `statement_timeout` per transaction, elapsed bounded on the 2k fixture);
  `suggestTags` absent for filtered-out language and blocked opener's thread; ordering alphabetical with no counts.
- Playwright: none here (14b drives the existing search UI against you).

## Acceptance criteria

- Payload-shape + anonymity recursive-scan tests green (P1 key sets above);
  p95 search <300 ms on 2k-thread local fixture (report numbers); no
  `tsvector`/`searchVector` created; `grep` shows one `statement_timeout`
  set per search transaction and no GET search route; `npm run check` green.

## Out of scope

FTS/phrase boost (deferred, D-36: trigram-only v1; adding a `tsvector`
column later is a free pre-launch baseline regeneration, not a migration),
search UI/headers/dialog state (14b), rank computation (09 sets
`rank_band`), card assembly internals (06 serialize).
