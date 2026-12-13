# perf/search — before/after results

Job: instant search (plan P9/P10; search.md items 1–5, 10). Branch
`perf/search`, worktree `st-wt-perf-search`, 2026-12-12.

## Harness (plan.md P10, shared)

- `npx next build && npx next start -p 4720`, prod build, sim mode
  (no `DATABASE_URL`).
- Playwright (`/tmp/kitpw/node_modules/playwright-core`, Chromium
  `chromium-1248`), viewport 390x844, CDP CPU throttle 4x.
- Timing inside the page (`performance.now` + rAF polling) from the
  input event / click to the first frame where the target is visible
  (opacity > 0.9, in viewport). Typing settled = the `searching.`
  line is gone, no `aria-busy`, results or empty line painted.
- Script: `/tmp/measure-search.mjs` (labelled runs in
  `/tmp/measure-before.json`, `/tmp/measure-after.json`).
- Caveat: several perf jobs share this machine. AFTER was measured
  under visibly rising background load (rerun medians drift +30–80ms,
  spikes to 800ms+). BEFORE was one run on a quieter machine. Read
  deltas below with that in mind; steady-state keystrokes and the
  structural changes (debounce removal) are consistent across all
  three AFTER runs.

## Medians (ms, 4x throttle)

| Metric | BEFORE | AFTER (static sheet) | AFTER rerun (loaded) |
|---|---|---|---|
| Open via click → input focused | 98 | 170 | 272 |
| Open via `/` → input focused | 97 | 177 | 247 |
| Open, hover 350ms → click | 138 | 137 | 97 |
| Typing `harbour`, per keystroke overall | 231 | 148 | 166 |
| Tag row click → `/search` heading + settled | 345 | 191 | 346 |

Open medians did not improve: dialog mount + entry animation
dominates the click→focus path in both builds, and machine load
drifted upward between BEFORE and AFTER. No open regression was
attributable to the changes themselves (hover-then-click 97–137ms
matches BEFORE; fresh-page first-open probes below).

## Typing per keystroke (`harbour`, median ms)

| Query so far | BEFORE | AFTER | AFTER rerun |
|---|---|---|---|
| h | 320 | 301 | 337 |
| ha | 343 | 341 | 416 |
| har | 236 | 148 | 166 |
| harb | 225 | 140 | 145 |
| harbo | 222 | 150 | 135 |
| harbou | 201 | 72 | 67 |
| harbour | 202 | 65 | 65 |

Settled keystrokes improved 200–236ms → 65–150ms. The remaining
150ms-class floor for the first one or two keystrokes of a session
(`h`, `ha`) is present before and after (short-prefix match volume
and first render of result rows under throttle); the 150ms debounce
removal still applies there, but first-render costs eat the gain on
this loaded machine. Warm query *work* itself is 5–10ms (bench
below), so the paint path, not the search, is the residual.

## Item 12 bench (unthrottled, in-suite)

`src/sim/search-bench.test.ts`: 400-thread (max SIM corpus) corpus,
warm index, scopes all/`#`/`@`/CJK/no-match × allLanguages on/off.

- Run 1: median 4.98ms, p95 7.75ms.
- Full-check runs (parallel suite): median 5.60–5.96ms, p95 9.12–9.92ms.

Item 6 gate (search.md): p95 < 10ms at max corpus → scan over
pre-tokenized arrays is already instant; inverted index not built.
Item 7 (HTTP writers payload route) skipped: not cheap (new server
route + cache headers) and not validatable in sim, per the job brief.

## Lazy dialog chunk: tried, measured, reverted

The sheet was split behind `next/dynamic` with intent prefetch
(pointerenter/focus, `/` keydown, idle). Measured (4x throttle):

- Warm repeat opens: median 99ms (instant, as required).
- **First open on a fresh page: 454–574ms** at 0.3s/1.2s/3s settle,
  and 464–509ms even after a 1500ms hover preload. Chunk fetch was
  confirmed present in resource timing before the click; the delay
  sits in the lazy mount path (no longtask). Static import measures
  149–232ms for the same fresh-page first open (BEFORE first run:
  169ms).

That fails the job condition ("lazy-loading … if it keeps open time
instant"), so the split was reverted to a static import. Kept from
item 5: intent priming of `suggestTags("")` on search-button
hover/focus and on `/`/Cmd+K keydown, and idle warming of the sim
search index in `providers.tsx`.

## What shipped

- **Item 1** (`src/sim/search.ts`, `src/sim/client.ts`): pre-folded,
  pre-tokenized index per corpus snapshot (tokens, trigram sets,
  writers candidates with the original scan-rule winner pick, tag
  folds, daily-line heads, parsed creation times), memoized on the
  projection array identity; the sim client caches one projection
  per corpus epoch, invalidated in `commit`/`emit` and when
  moderation settling flips stitch visibility. `runSearch` /
  `suggestTagsFromThreads` outputs unchanged (21 parity tests +
  2000-thread perf test green).
- **Item 2** (`src/data/http-client.ts`, `src/data/client.ts`):
  exact-key LRU query cache (50) + in-flight dedupe for `search`
  and `suggestTags`; failures never cached; wiped on identity
  change and on reader-filter (languages/blocks) change;
  synchronous `cachedSearch` probe on the client seam.
- **Item 3** (`use-search.ts`): sim = 0ms (local index); HTTP =
  leading-edge first character + 120ms trailing; cache hits paint
  in the keystroke commit via the render-phase probe.
- **Item 4** (`use-search.ts`, `search-panel.tsx`, `results.tsx`,
  `tokens.css`): previous settled rows paint dimmed
  (`opacity-stale` token, new) + `pointer-events-none` + `aria-busy`
  while pending; arrows/Enter key off the current request only, so
  stale rows can never be activated; live region announces on
  settle only. This deliberately refines the old blank-while-pending
  paint (code#7 correctness — never present stale as current, never
  activate it — is preserved and test-asserted).
- **Item 5**: warm on intent (above) + sim index built on idle
  after hydrate (`providers.tsx`); search opened earlier builds
  lazily on the same epoch cache.
- **Item 10**: Cmd/Ctrl+K alongside `/` (same dialog-layering
  guard; chord may open from a text field); result rows memoized
  with stable per-request activation callback. The SIM tag-hub
  `useMemo` sub-item was **not** done: `tag/[tag]/tag-page.tsx` is
  navigation/page code owned by the parallel job.
- No server code touched (`src/lib`, `src/db` clean), so
  `npm run test:db` was not required. No navigation/thread page
  code touched.

## Verification

- `npm run check` exit 0 (typecheck + lint + tokens + 1995 tests
  passed, 356 skipped) on final code.
- New/updated tests: HTTP cache (hit/probe, concurrent dedupe,
  failure eviction, identity + reader wipes, LRU bound); sim-mode
  immediacy + HTTP leading/trailing + cache-bypass debounce;
  stale-dimmed inert rows (aria-busy, opacity/pointer classes,
  arrow/Enter inertness, silent live region); Cmd+K open (incl.
  from a text field, blocked over an open dialog); hover warm.
- Servers: prod on 4720 killed by PID after measurements; none left
  running.
