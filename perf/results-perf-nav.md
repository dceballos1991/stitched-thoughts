# perf-nav results — instant navigation (P2–P6, F8/F9/F11, /me waterfall)

Branch `perf/nav` in worktree `~/projects/st-wt-perf-nav`. Base for BEFORE:
`01d77b6` (measured in a detached worktree at that commit, same harness).
Scope held to the brief: no bundle-splitting/cold-load work (P7/P8, a later
job) beyond trivial wins, and no search internals (another job).

## Harness

Shared plan harness: `npx next build && npx next start -p 4710` (production,
sim mode via `NEXT_PUBLIC_ENABLE_SIM=1`, no `DATABASE_URL`), Playwright
(`playwright-core`, Chromium 1248), viewport 390x844, CDP CPU throttling 4x.
Each measurement starts at the input and ends at the first animation frame
where the target text is visible (effective opacity > 0.9 — ancestors
included, so open fades count — in the viewport; visually-hidden headings
excluded). Warm clicks dispatch in-page so Playwright's own actionability
checks do not swamp the navigation; the other rows use real Playwright
clicks and are single-run controls. First warm run on each side includes
the thread JS chunk fetch.

## Measured table (medians; warm = 10 runs, cold = 3 fresh contexts)

| Journey | Before | After | Notes |
| --- | ---: | ---: | --- |
| Feed card -> thread first stitch readable (warm) | 93 ms (p90 368) | **51 ms (p90 58)** | Runs before: 786, 79, 83, 90, 96, 87, 368, 73, 100, 131. After: 366, 49, 52, 52, 50, 55, 42, 45, 58, 48. The 0.9-opacity bar understates the old fade's full 260 ms settle; the gate frame and the fade-to-readable are both gone (unit tests below). |
| Cold load `/t/thread-seed-night-bus-to-halloway` -> first stitch | 4,526 ms | 3,484 ms | P8 territory; unchanged on purpose. High run variance (before 4,115/4,526/4,902; after 3,304/3,484/4,031); no claim either way. |
| Header search open -> input focused | 591 ms | 460 ms | Control (search internals untouched). Single run under 4x throttling; repeats ranged ~300–600 ms on both sides. |
| Type 4 chars -> results reflect query | 722 ms | 516 ms | Control, same caveat. The 150 ms debounce is the search job's. |
| Account menu open (trigger -> "your page") | 346 ms | 313 ms | Menu links now prefetch `/me` on trigger hover/focus/press and upgrade on item hover. |
| Menu "your page" -> /me readable | 623 ms | 625 ms | No change within noise. The pen name + calendar now paint from the snapshot on the first frame (unit-tested); this bar waits on full text settle through a real Playwright click. |
| Start-a-thread sheet open -> textarea focused | 425 ms | 836 ms | Control, single run; after-reruns measured 311/447/600 ms. Noisy under throttling, code path unchanged. |

No route regressed beyond run noise. The warm thread click — the P1 target
journey — is now ~51 ms median to readable writing on this harness.

## What landed, by ruling

- **P2 — render from data already in memory.** `ThreadPage` renders the
  snapshot/hook/seed thread regardless of hook status; the loading gate
  only stands (as the thread shell) when nothing is known, and the error
  line only when a failed load has nothing to show. `/me` renders the
  known account before `ready` (pen name + calendar are snapshot-local);
  the writer profile renders its server seed through the loading state as
  before and now shows a shell instead of blank; the tag hub renders known
  threads from the snapshot before the provider settles (`settled` only
  gates the not-found decision). Document title follows the snapshot
  thread immediately.
- **P3 — no fade on open.** `StrandFade` mounts lit; only a later strand
  switch cross-fades (`duration-calm`). The strand diagram's draw-on runs
  while the writing below is already readable.
- **P4 — shells, no route-wide `loading.tsx`.** No `loading.tsx` added.
  Every `fallback={null}` is gone: layout-stable shells (`src/features/
  reading/shells.tsx` — quiet blank bars at the loaded frame's heights,
  `bg-paper-sunken`, no shimmer, no words) now stand at the root header,
  thread, writer, tag, search, sign-in, sign-in continue, and moderation
  boundaries, and at the client blank returns (feed not-ready, search
  page, writer loading, tag unknown, /me unknown account). The faint
  "loading." line survives only inside sheets whose fetch is the wait.
- **P5 — intent prefetch.** New `IntentLink` (`src/ui/intent-link.tsx`):
  Next's viewport default until hover/focus/pointerdown/touchstart, then
  a full prefetch of that destination. Thread links migrated: card title,
  read/add footer links, meta time link, your-move lines, resting-draft
  line, daily doors, seed rows, wall cards, tag hub rows, and the back
  link. Bell rows migrated. Writer (pen-name) links deliberately stay
  default — never full-prefetch from multi-hand colophons. /me menu links
  migrate too, and the account-menu trigger prefetches `/me` on
  hover/focus/press, since menu content mounts only when open.
- **P6 — press feedback + overlay timing.** Kit buttons, toggles,
  checkboxes, segmented items, tabs, menu/select items, and triggers now
  settle colour over `duration-quick` (140 ms) with `active:` states;
  a global `a:active` rule gives every bare anchor a same-frame press
  answer. One new token: `--duration-overlay: 120 ms`
  (`src/styles/tokens.css`), used by dialog/drawer/menu/popover/select/
  hover-card surfaces — open within 150 ms and close within 120 ms from
  the same settle, so no animation delays the content inside.
- **F8 — below-fold machinery mounts after paint.** The stitch composer
  mounts via `DeferredMount` on approach (IntersectionObserver,
  600 px margin), on idle, or at once for add/new/next landings; the
  knot dialog mounts on first intent (a plain "knot it" button stands
  until pressed); the wall sheet's dialog mounts on first intent; the
  just-knotted share slip mounts only when offered. The diagram stays
  mounted (it stands above the writing).
- **F9 — sound graph out of the commit.** `thread.open` and
  `strand.draw` plays defer one tick (`setTimeout 0`) past the
  navigation commit; with sound off they still cost nothing.
- **F11 — hash landings trigger the mount.** The composer is wanted
  synchronously on add/new/?next entries (initial state + hashchange/
  popstate), so the existing focus retries land on the first attempt in
  the normal path; starting a strand asks for the mount and focuses when
  its textarea stands.
- **/me waterfall (M1–M3 front-end half).** M1 covered by P5 above.
  M2: the blank-until-ready page is the MeShell, and a known account
  renders at once. M3: each section shows its own blank while its read
  is in flight instead of a final-looking empty state; kept threads
  paint from the snapshot in fetch order and are replaced wholesale when
  the fetch lands; the anonymous read now fires in parallel with the
  day record (display still gated on `includesAnonymous`; the server
  gates the ids behind the same recent-auth read); and `useProfilePage`
  no longer fires a wasted fetch for the empty pen name signed out.
  (Batching kept reads into one server action is http-era backend work,
  outside this job.)

## Tests

`npm run check` exits 0 (typecheck + lint + tokens + 2,015 tests passed,
356 skipped). New/updated coverage per behaviour:

- Snapshot-first without a loading line: thread page (pending hook,
  snapshot render), /me (known account before ready; shell while
  unknown), tag hub (snapshot render before settle; shell when unknown),
  writer shell while pending.
- No open fade, strand-switch fade kept: strands page test asserts the
  fade wrapper is lit on first mount, settled out on switch, lit again
  next frame.
- Shells same size: `shells.test.tsx` asserts every shell is wordless
  blank space (no shimmer classes) and the thread shell reserves the
  loaded rows (min-h-11 back row, h-8 title, five piece lines).
- Prefetch on intent: `intent-link.test.tsx` (viewport default, upgrades
  on hover/focus/pointerdown/touchstart, pinned prop wins).
- Press feedback + durations: `perf-nav-ui.test.tsx` (quick settle +
  `active:` in every variant; dialog/menu/popover content at
  `duration-overlay`, never calm).
- Deferred mounts (F8/F11): composer shell-then-mount, add-hash mounts
  at once, knot dialog on intent; existing #add/#new focus tests pass.
- Sound deferral (F9): thread.open and strand.draw tests now await the
  deferred play and still assert exactly-once counts.
- /me waterfall: empty-pen-name never fetches, kept threads paint from
  the snapshot under a pending fetch, anonymous fetch fires while the
  day record is still pending and shows only blanks.

Servers were started only for measurement on port 4710 and killed by PID;
none is running. Nothing was pushed.
