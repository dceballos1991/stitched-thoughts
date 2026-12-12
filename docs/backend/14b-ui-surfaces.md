# 14b — UI migration B: pages, features, auth dialog, gate mounting

Outcome: every screen runs on the real client with behaviour/copy
unchanged except the enumerated D-09 surface rewrites below, the card UI
preserved on the R2 bounded slice, search over minimal projections with
words never in the URL, and the multi-step magic-link + claim dialog
(+ 16+ attestation, write-first gate mounting, `/me` timezone/sessions
controls). Sequential after 14a; no redesign, no new screens.

Decisions: D-09 as amended per-surface (E32), D-10 (R10), D-12, D-14,
D-17, D-18, D-34, D-36 (as amended per E22 handoff), D-37, D-38, D-42
(R4: OG deferred, slips client-generated). Rulings: R2 (card slice),
R5 (split), R6 (16+ attestation UI), R9 (no live `keepCount` rendered),
R10 (block copy), R13 (`invalid-hand-mark` copy consumed from 04).
Gate F (phone knot-lift in feed) verify-only: confirm existing lift at
390 px + keyboard on real data; if broken, file it — fixes belong to the
owning feature pass.

## Depends on

14a (HTTP client, provider, `SignInGateContextValue`, draft store),
15 (gate components — built against 04 types + 14a context; mount after
15 merges, no cycle), 04 (copy tables incl. `rate-limited`/`offline`/
`invalid-hand-mark`, `YourMoveHead`/`InviteCandidate`, minimal
`SearchResults`), 06/07 read actions (via 14a only), 05 actions,
08 poll, 03 auth + `setTimezone` + session actions, 11 hand-mark
actions, 12 mailer (transitively via 03). Wave 4b, after 14a acceptance.

## Owns (exact paths)

- `src/app/(app)/page.tsx`, `t/[id]/page.tsx` + `thread-page.tsx`,
  `w/[penName]/page.tsx`, `search/page.tsx`, `me/page.tsx`,
  `layout.tsx` (wiring only — pass hooks/clients, keep composition;
  `me/page.tsx` adds `export const dynamic = "force-dynamic"`, S18)
- `src/features/**` **except `src/features/gates/**`** (15 owns gate
  components; this plan imports/mounts them): `compose/**`, `reading/**`,
  `me/**` (incl. `sign-in-dialog.tsx`, `app-header.tsx`, `profile.tsx`),
  `people/**`, `search/**`, `hand/**`, `share/**`
- `next.config.ts` — headers-only edit: `Referrer-Policy: no-referrer`
  for `/search` and `/sign-in/continue`; `Cache-Control: private,
  no-store` for `/me` and `/me/:path*` (S18/S36/P8; route-level
  `headers()` in a page file is wrong, S36)
- `e2e/14b/*.spec.ts` (files named in Test plan; config is 01's, E27)
- Migration of the 11 hand-rolled fake-client test files to 04's
  `makeFakeStitchedClient` (enumerated in Step 2 by grep; test files
  inside the feature dirs above only)

Explicitly not owned: `src/data/**` + `src/app/providers.tsx` (14a —
this plan never edits the client/provider), `src/features/gates/**` and
`src/ui/sound/**` internals (15), the three exhaustive copy tables
(compose, sign-in, hand) and `Me` fixtures (04's sweep per R1 — this
plan consumes codes/copy, adds none), `src/domain/**` (04), server
logic (03/05/06/07/08/09/11/12/13).

## Consumes / exposes

Consumes: 14a hooks (`useFeedPage`, `useThread`, `useProfilePage`,
`useNotificationsPage`, `useStitched`, `useSignInGate`) and stores;
15 `<WriteFirstGate>`/`<SoundOffer>`/`<ScriptMeter>` mount imports;
04 copy tables; 06 read actions only transitively through 14a.

D-09 surface list (E32 — this enumeration is the rewrite scope, no
"feature by feature" invention):

- **Facade retained:** header/bell shell (notifications store), drafts
  badge/resting-draft surfaces, open-thread page thread cache, invite
  composer candidate cache.
- **Paged-hook rewrites (never whole-`ClientState.threads`):** feed
  (open/knotted/following), writer profile, search results, `/me`
  keeps + anonymous sections.
- **Thread page** `t/[id]`: `useThread(id)` whole thread (≤8 stitches);
  per-viewer block hiding is presentation-side over the shipped thread
  per R10 — safety/help copy in this plan's surfaces says block hides a
  hand in your reading and does not delete or withhold the text; hide/
  report is the abuse remedy (R10/S14; canonical safety page is 10's).

Card/profile rendering (R2/E3): feed and profile render 04's `FeedCard`
(`{id, form, title, lang, seed, tags, stitchCount, wordCount, charCount,
handCount, knottedAt, lastStitchAt, lastSnippet, openingSnippet, bucket,
visibleStitches}`) whose `visibleStitches` slice is the bounded per-viewer set (whole
visible stitches under 04's `cardSliceCount` budget — ≤90 word-units and
≤270 graphemes, first stitch always whole — assembled per-viewer in 06
serialize) through the existing `ThreadView
variant="card"` truncation — current card UI preserved verbatim. No
`keepCount` is rendered anywhere (R9); meta line shows seed, distinct
visible hand count, `ago(lastStitchAt)`.

Search (P1/P8/E22/S17-search/S26-consume):

- Results render minimal projections only: `FeedCard` + windowed
  snippet (`{text, ranges}` recomputed on the window, match ±4 words /
  ±30 graphemes char-unit, 07)
  from 07 via 14a. No `threadCount` field exists or is displayed (tag
  order: score, then name ascending); no `matchedStitchId` for
  anonymous matches — byline renders only when the matched stitch is
  named and reader-visible, resolved after `fetchThread` on open.
  **No batch fetch per result** (E22): adaptation is fetch-on-tap only,
  the D-36 amendment recorded as a 04/00 handoff. No client `limit` is
  sent (04's `search(query)` signature carries none); the server default
  is 20 per group clamped to ≤50 (07).
- Transport: typing is a POST Server Action (`search`) with words in
  the body — never `router.replace("/search?q=…")`. An incoming `?q=`
  entry link is read once on mount, moved to in-memory state, then
  stripped via `history.replaceState` to `/search` (F10 deliberate-share
  trade-off documented in 10's copy handoff). Search dialog clears
  query + `allLanguages` on close; nothing survives close or identity
  switch. Page/dialog responses carry server `no-store`/`no-referrer`
  (07 handoff) plus the `next.config.ts` headers above.
- `suggestTags(prefix)` (07's export in 06-owned
  `src/data/read-actions.ts`, called via the 14a client) scoped
  server-side to the reader-visible corpus (F17/P8); composer and search
  start-points use it; no count ordering is displayed.

Bell / your-move (P7/E23/E25-consume):

- A notice quotes **only** its own `stitchId` resolved in the visible
  thread; unresolved → "someone continued." with no quote. The
  latest-stitch fallback is deleted (F16).
- `invited` rows with `penName: null` render "someone invited you"
  (F12; server guarantees non-null only when the inviter has a named
  stitch in-thread — 08 handoff).
- `moderation`-kind rows (steward-hide notice written by 02b's
  `notify_writer_of_hide` definer for plan 10; null actor/lead/colour
  per D-06) render with no quote and no actor name.
- Your-move renders 04's `YourMoveHead` fields verbatim, server order
  newest-first; bell `loadMore` pages `fetchNotificationsPage` cursor
  (14a). Minute-bucket withholding of `stitched`/`knotted` rows,
  your-move heads and unread count is server-side (08 handoff, S10);
  this plan adds no client-side timing logic.

Auth dialog + claim (D-12, R6/S5, S21, E24):

- `sign-in-dialog.tsx` registers its opener with 14a:
  `registerSignInOpener(() => Promise<"claimed"|"abandoned">)` on mount,
  `registerSignInOpener(null)` on unmount; resolves `"claimed"` at claim
  success, `"abandoned"` on close/expire/abandon. 15's gate calls only
  `useSignInGate().requestSignIn()` (exact E24 signature).
- States: email → sent (states 5-minute life) / expired → continue
  handled by 03's page → claim → done (welcome toast; **no** success
  sound unless sound is on, D-18). Availability uses 03's
  session+Turnstile-protected `checkPenNameAvailability` (S4 handoff);
  errors render 04 table copy for `rate-limited`/`invalid-pen-name`/
  `offline` generically (no taken/free oracle in copy).
- Claim step (R6): required checkbox "I am 16 or older." — submit stays
  disabled until checked; submit passes `ageAttestation: true` (literal
  `true`, type locked in 03/04) in
  `claimPenName({penName, timezone, readLanguages, acceptTerms,
  ageAttestation, turnstileToken})` (03 owns the Server Action; server
  stores `age_attested_at`, no region field anywhere). Dialog-adjacent
  safety line reads "writers here are 16 or older."
- Skeleton `signIn({penName})` UI exists only in demo/sim builds (F2);
  the HTTP dialog has no pen-name login path.

`/me` controls (S18/S21/S24/E44):

- Page is `force-dynamic` + `private, no-store` headers (above);
  anonymous section renders only with recent auth: when `getMyStats`
  returns `anonymousStitches: null` (04 type + 06 loader handoff, E44)
  the section is hidden behind a re-auth prompt — never a fabricated 0.
  Own-endpoint data only (P4): no other writer's stats are fetchable
  from `/me` surfaces.
- Timezone control: `<select>` wired to 03's `setTimezone(tz)` action
  (monthly guard + audit, S24/E26 handoff) with monthly-limit copy.
- Sessions/passkey surface: session list + "sign out everywhere"
  button wired to 03's `signOutEverywhere` action; passkey
  enrol/delete entry points wired to 03 routes (S21; enrol/delete
  notice mail is 12's template handoff). Sign-out handler also calls
  `router.refresh()`; 14a's identity wipe clears stores/drafts/header
  signals (thread pages remount on `me.id` change so no private overlay
  repaints after switch, F22).

Gate mounting (E24, exact): both composers wrap publish in
`<WriteFirstGate onPublishReady={heldPublish}>` (15's component calls
`useSignInGate().requestSignIn()` internally); `<SoundOffer>` mounts on
`/me` and the first-publish surface; `<ScriptMeter>` replaces the
word-count line in both composers. Hand dialog maps every validation
failure to `invalid-hand-mark` copy from 04's table (R13; server code
is 11's). Share surfaces stay client-generated slips only (R4): slip
payload from `fetchThread` visible stitches carries **no colour** (11's
payload has none, F18 fact); blocked filtered presentation-side (R10);
current slip rendering is preserved unchanged per R2 (neutral-ink
single-stitch rendering is deferred — see 17 case 16 register); no OG
route is wired, linked, or cached.

## Steps

1. Feed rewiring: `useFeedPage` cards + sentinel `loadMore` (slice-window
   removed), profile rewiring: `useProfilePage` cards, single-entry
   stats patch already in 14a — profile shows `asOf` date, never live
   counts. Loading states: quiet skeletons, correct voice.
2. Enumerate fake-client test files
   (`grep -rln "StitchedClient" src/features src/app --include="*.test.*" |`
   file-by-file list in the PR report) and migrate each to
   `makeFakeStitchedClient` (04 harness); run that feature's tests per
   file. No hand-rolled fake remains in `src/features/**`.
3. Thread page + bell + header: `useThread`, quote-only-own-stitch bell,
   invited-null copy, `YourMoveHead` rendering, bell `loadMore`,
   sign-out `router.refresh()` + thread remount on identity change.
4. Search rewiring: POST typing, `?q=` strip-on-mount, dialog
   clear-on-close, minimal-projection results, fetch-on-tap byline,
   `suggestTags` scoped call sites (composer + search start-points).
5. Compose rewiring (both composers): `ScriptMeter`, resting-draft
   restore from the account-partitioned store, knot/share/hand transport
   (hand via 11 `actions.ts`, slips client-generated).
6. Auth dialog rewrite (opener registration, claim + 16+ attestation,
   generic availability errors) + error-copy consumption check (compile
   exhaustiveness is 04's; this step verifies every dialog state renders
   its 04 string); mount 15 gates on the Step-5 surfaces.
7. `/me` rewiring: keeps/anon paged sections + re-auth prompt, timezone
   control, sessions + sign-out-everywhere + passkey entry points,
   `SoundOffer` mount, `force-dynamic` + headers (with `next.config.ts`).

## Test plan

- Unit/component: existing feature suite green (`npm run check`) after
  each step; grep guards — zero hits in `src/features/**` for
  `ownerPenName`, `keepsBy`, rendered `keepCount`/`rank`, bell
  latest-stitch fallback, `router.replace` with `q=` in search typing.
- Playwright (`e2e/14b/`, local DB + fake mailer, 390 px + desktop):
  `auth-claim.spec.ts` magic-link → claim (16+ checkbox gates submit) →
  open/stitch/knot, expired-link state; `feed-profile.spec.ts` sentinel
  append without duplicates, card shows seed/hand count/`ago`/
  opening snippet + bounded `visibleStitches` slice (`cardSliceCount` budget),
  anon-only profile not-found DOM
  identical to nonexistent; `search.spec.ts` typed words never enter
  URL/history, `?q=` entry stripped on mount, dialog query cleared on
  reopen, anonymous result has no byline/hand in DOM, opening-blocked
  thread absent from results; `bell.spec.ts` own-stitch quote only,
  invited-null "someone invited you"; `me-privacy.spec.ts` `/me`
  headers `private, no-store`, anon section hidden without recent auth
  (no "0"), timezone monthly control, sign-out-everywhere button,
  sign-out clears header signals; `continue-header.spec.ts`
  `/sign-in/continue` asserts `Referrer-Policy: no-referrer` and token
  stripped from the address bar (S36); `hand-share.spec.ts` invalid
  mark renders `invalid-hand-mark` copy, clear removes mark from
  profile/thread, slip generated client-side with no OG fetch;
  `analytics-absence.spec.ts` compose/search/sign-in routes emit zero
  PostHog/Sentry client beacons (network listeners on all three route
  families; 13 wholesale-drop cross-ref, S22/S36).
- Integration: conformance both arms stays green (14a owns the run;
  this plan re-runs it as a regression gate); 15's acceptance flow
  (signed-out write-first lands stitch at 390 px) runs here as the
  post-mount acceptance, per 15's Test plan.

## Acceptance criteria

- `npm run check` + conformance (both arms) + Playwright `e2e/14b`
  green; grep guards above clean; `/me` and continue-page header
  assertions green.
- No feature file imports a server loader or `src/sim` outside the demo
  flag; no production build contains sim-only login UI.

## Out of scope

New screens/design changes (card UI preserved per R2), OG image route
and server share rendering (post-launch, R4; D-42 unchanged), HTTP
client/provider internals (14a), gate/sound component internals (15),
copy-table content and contract types (04), server logic
(03/05/06/07/08/11/12/13), safety/legal page content (10).
