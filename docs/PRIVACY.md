# Privacy — anonymous stitches must never be linkable

Source: the round 3 privacy audit (`r3-privacy.md`, findings F1–F22),
which checked the promise below against the prototype contract in
`src/domain`, `src/data` and the simulator in `src/sim`. This document
is the backend contract that promise requires. Where a finding could
be fixed in the prototype, it was: the fixed shapes are named below so
a real backend preserves them instead of reintroducing the leaks. The
rest are backend requirements — things the prototype cannot prove,
because only a real server can enforce them.

## The promise (scoped wording, F18)

An anonymous stitch is never linkable to its writer, and never
linkable to the writer's other anonymous stitches **in other
threads**.

Inside one thread, one anonymous hand's stitches deliberately share a
hand, a thread colour and a block — that grouping is the reveal
interaction (CONCEPT Q7), and it is the only grouping the product
makes. The promise is therefore scoped: **no cross-thread linkage,
and no linkage to a writer or account, ever.** Hand ids are random
per thread (F15) so even the in-thread grouping cannot extend across
threads. Single-stitch share slips carry the stitch's authored byline
("anonymous") and its position; whether slips should also drop the
thread colour to reduce slip-to-slip grouping is an open product
choice, noted under F18.

Anonymous is forever (CONCEPT Q5): an anonymous stitch is never
claimable, never counts publicly, and its owner exists only
server-side (F1).

## Threat model

Who the promise must hold against, in rough order of how much each
finding assumes:

- **Other readers** with a normal account: search, feeds, profiles,
  tag suggestions, notifications and every payload field are bulk
  oracles unless minimized and frozen (F3, F4, F7, F8, F9, F13, F17,
  F20, F21).
- **Anyone holding the device next**, or any script running in the
  page: persisted client state, retained search words, drafts and
  router caches outlive sign-out (F1, F10, F11, F22).
- **Timing and ordering observers**: a single keep, stitch or publish
  must not visibly move anything before the daily snapshot boundary,
  or the freeze that protects anonymous timing is theatre (F4, F5,
  F7).
- **Unauthenticated probers**: pen-name existence, feed-order
  fingerprinting and registration checks must not become free oracles
  (F2, F14, F20).

## Status by finding

Fixed in the prototype contract and sim (backend must preserve the
shapes in `src/domain/types.ts`, `src/data/client.ts` and
`src/sim/search.ts`):

- **F3** — search thread rows are minimal projections
  (`SearchThreadResult`): thread id, heading, form, lang, tags, a
  windowed snippet with ranges recomputed on the window, a byline
  only when the matched stitch is named and visible, and the opening
  day. No full thread, no matched-stitch id, no hands, no rank, no
  exact times.
- **F4** — no `rank` field exists client-facing. The ordering signal
  is computed server-side from the frozen daily snapshot, bucketed
  coarsely (deciles in the sim), and search/feeds return
  already-ordered rows. A same-day keep cannot flip visible order.
- **F5** — the daily public snapshot (and the frozen rank map) is
  computed at the UTC boundary instant over data created before it
  (event-time cutoff), whenever the job runs. The first commit after
  midnight cannot land its own work in that day's numbers.
- **F7** — public stats are fetched per profile
  (`getPublicStats(penName)`); no bulk map of every writer ships in
  app state. (Keeps in the sim's freeze are counted as of the job's
  run because sim keeps have no timestamps; a backend must cut keeps
  off by event time as well — see F5 below.)
- **F8** — search applies the reader's blocks before scoring,
  snippet selection and writer/tag/thread projection, from the
  session — never a client-supplied list.
- **F9** — no tag counts anywhere in the contract; tag ordering ties
  break alphabetically, never by usage.
- **F12** — an invite notice names its actor only when the inviter
  has a named stitch in that thread; otherwise the actor is null and
  the bell reads "someone invited you".
- **F15** — random opaque ids everywhere in the sim (threads,
  stitches, hands, accounts, notices, marks, seeds), never sequential
  or derived from a counter.
- **F16** — the bell quotes only the notice's own recorded stitch;
  no latest-stitch fallback can credit one writer with another's
  anonymous words.
- **F17** — tag suggestions are scoped to the reader-visible corpus
  (languages and blocks), with alphabetical ties and no counts.
- **F20** — open-feed rotation is keyed by a random per-day secret,
  never by a guessable viewer key (account id or pen name). The sim
  carries the key in the snapshot as a prototype stand-in; a backend
  keeps the secret server-side and returns already-ordered ids.

Documented below as backend requirements, with the cheap prototype
halves noted where they exist:

- **F1, F2, F6, F13, F14, F18, F19, F21, F22** — backend requirements;
  no prototype fix beyond the contract shapes above.
- **F10** — partial prototype fix: typing never writes search words
  into the URL (only an explicit submit or "see all" does), and the
  header sheet forgets its words on close. Transport requirements
  remain backend work.
- **F11** — prototype fix: drafts are keyed per identity in the sim
  and only the current owner's bucket enters a snapshot. Storage and
  encryption requirements remain backend work.

## Minimum backend contract checklist

Before a real backend is built to the `StitchedClient` seam:

1. `SearchResults`: minimal thread projections; windowed snippets; no
   tag counts; no matched-stitch id; no rank, hands, or exact
   timestamps (F3, F9, F13).
2. No `rank` and no bulk public-stats map in client-facing shapes;
   per-profile stats fetch; rank server-side over the frozen
   snapshot, bucketed (F4, F7).
3. Event-time-frozen daily snapshot job (cutoff/watermark at the
   boundary, covering stitches **and** keeps); the same freeze feeds
   rank (F5).
4. No monolithic client state; per-surface, per-reader projections
   with server-side block filtering; `/me` from an own-authenticated
   endpoint only (F6, F8, F21).
5. Random opaque ids everywhere; per-thread random hand ids (F15,
   F18).
6. Coarse timestamps in public payloads (F13); salted feed ordering
   with a server-side per-day secret, ordered ids returned (F20).
7. Bell/invite actor rules server-side: quote only the notice's own
   stitch, always recorded; name inviters only when named in-thread
   (F12, F16).
8. Search transport: POST for typing, `no-store`/`no-referrer`,
   dialog state cleared on close (F10); tag suggestions scoped to the
   visible corpus (F17).
9. Real authentication; throttled registration; per-account encrypted
   drafts; cache purge on sign-out and identity switch; no owner
   field ever reaches a client (F1, F2, F11, F14, F22).

## Backend requirements by finding

Each entry states the promise it protects, the minimum the backend
contract must do, and what the prototype does today. Severity and
probe evidence live in the audit (`r3-privacy.md`).

### F1. No owner map ever reaches a client — Critical

- Promise: an anonymous stitch's writer is knowable only to the
  server, only for enforcement (spool, kept days, signature lock,
  invite actor derivation), never as data.
- Backend minimum: no owner field in any client payload, for anyone's
  stitch. No cross-user data in device storage (other writers' keeps,
  notifications or invites). Device storage holds only own-identity,
  per-account data (F11); sign-out wipes it. No backup or quarantine
  copies of linkable data.
- Prototype: the sim persists its full internal state, owner map
  included, to localStorage — disposable with `src/sim`, and the
  reason the seam must never grow an owner field. Snapshot
  projections already omit ownership; that is presentation only in
  the sim and must be enforcement server-side in the backend.

### F2. Real authentication — High

- Promise: `/me`, `isMine` derivation and notifications are available
  only to the authenticated owner of the account.
- Backend minimum: credential-based, server-side authentication. The
  pen-name skeleton/uniqueness logic is for display names only, never
  a credential. Private data derives from the session, never from a
  supplied pen name. (The seam already points this way:
  `getMyStats()` takes no pen-name parameter.)
- Prototype: the sim restores an identity by pen-name skeleton alone
  — a demo convenience, deleted with `src/sim`.

### F6. Per-surface projections, not a monolithic snapshot — High

- Promise: a reader receives only what each surface renders, already
  filtered for that reader.
- Backend minimum: replace the single client state with per-surface,
  per-reader projections (feed, thread, search, profile, `/me`).
  Blocked stitches are omitted server-side, not hidden client-side.
  `/me` stats and the anonymous section come from an
  own-authenticated endpoint only. SSR/anonymous responses carry no
  private or bulk data (F7).
- Prototype: one snapshot ships every thread to every reader;
  `visibleStitches` filters at render time. The search seam (F3, F8)
  and per-profile stats (F7) already show the projection pattern to
  generalize.

### F10. Search words stay out of shared URLs and logs — Medium

- Promise: typed search terms — including `@penname` probes and rare
  phrases from anonymous stitches — do not persist in history, logs,
  referrers, or the next reader's sheet.
- Backend minimum: interactive search is a POST (words in the body).
  Shareable `?q=` links are an entry point only: deliberate shares
  (tag links, "see all", an explicit submit) may carry words; typing
  never writes them back. Search responses send
  `Referrer-Policy: no-referrer` and `Cache-Control: no-store`.
  Dialog query state clears on close or is scoped per identity. The
  deliberate-share trade-off is documented here: a copied link
  reveals its words to whoever opens it.
- Prototype (fixed): the `/search` page no longer rewrites the
  address as words change — only an explicit submit does — and the
  header sheet clears its query and language toggle on close.

### F11. Drafts isolated per account — Medium

- Promise: unpublished writing and a writer's signature choice never
  cross identities on a shared device.
- Backend minimum: drafts keyed by account id, encrypted at rest
  where the platform allows, locked or cleared on sign-out (product
  choice: clear, or retain only for the same identity after
  re-authentication). Drafts never appear in any shared snapshot or
  another identity's state, and the Open feed's "a draft is resting"
  line names a thread only to its owner.
- Prototype (fixed): sim drafts live in per-identity buckets keyed by
  account id (plus a signed-out bucket); a snapshot carries only the
  current owner's drafts, restored when the same identity signs back
  in. Sim storage itself remains device-readable — see F1.

### F13. Coarse timestamps in public payloads — Medium

- Promise: exact instants cannot correlate an anonymous stitch with
  known online moments in other threads.
- Backend minimum: public projections carry day buckets (day at
  minimum for anonymous stitches; hour only where a surface truly
  needs it). Exact times stay server-side; relative labels are
  computed server-side or from buckets. Search already coarsens to
  the UTC day (F3); feeds, threads and notifications must follow.
- Prototype: display already coarsens (`ago()`), but snapshot stitch
  and thread times are exact to the millisecond. Acceptable only
  because the sim is deleted; the backend contract must not ship
  exact times in public payloads.

### F14. Registration probing — Medium

- Promise: checking a pen name must not confirm that a writer who
  only ever stitched anonymously exists.
- Backend minimum: uniqueness is checked against a server-side
  account registry (never client-held owner data), behind rate
  limiting and an authenticated/verified registration flow with a
  generic response shape. Residual, acknowledged: uniqueness
  inherently confirms some account exists; minimize it by never
  confirming stitching history and by throttling.
- Prototype: the sim's taken-check seeds from every stitch's owner,
  including anonymous-only writers — a free existence oracle,
  deleted with `src/sim`.

### F18. In-thread grouping is by design; the promise is scoped — Low

- Promise (as scoped at the top of this document): no cross-thread
  linkage and no linkage to a writer. Within one thread, colour,
  hand and block grouping is the reveal interaction.
- Backend minimum: hand ids random per thread (F15) so grouping
  cannot extend across threads; no cross-thread hand, colour or
  ordering signal. Open product choice: single-stitch share slips
  could render a neutral ink knot instead of the hand's thread
  colour, reducing slip-to-slip grouping; thread slips keep the seam
  metaphor (already labelled "shows everyone's words").
- Prototype: colours and hands group within a thread only; hand ids
  are now random per thread (F15). Slip colour behaviour is
  unchanged.

### F19. Hand marks are server-generated, never name-derived — Low

- Promise: a hand mark identifies its writer only where their named
  work is shown — never as a fingerprint derivable from the pen
  name, and never for anonymous stitches.
- Backend minimum: random mark ids; marks generated server-side from
  the writer's drawing, never seeded or derived from the pen name;
  anonymous stitches never pin a mark (already enforced in the
  prototype and its tests).
- Prototype: `fakeHandMarkFor` derives id and strokes deterministically
  from the pen name — a sim-only fingerprint, deleted with `src/sim`.

### F21. Profile existence is reader-independent — Low

- Promise: profile existence reveals named-work existence only, the
  same for every reader; blocks change contents consistently, never
  existence.
- Backend minimum: the profile endpoint returns a reader-independent
  minimal projection (named threads the reader may see); blocks apply
  to contents the same way across search, profile and feeds (F8).
  Writers/search, `/w/<name>` and feeds must agree on what a block
  hides.
- Prototype: `writerProfile` excludes threads opened by a blocked
  hand and returns null when no named work remains visible, so
  existence varies by reader. Presentation-side only today (F6).

### F22. Private surfaces and caches outlive the session — Low

- Promise: the next person on the device learns nothing about the
  previous writer's private activity beyond what the product
  explicitly accepts.
- Backend minimum: `Cache-Control: no-store` on all private
  responses; purge router/client caches and in-memory private state
  (notifications, my stats, drafts) on sign-out and identity switch;
  header activity signals (spool, kept-today seal, unread count) are
  own-session data. If the seal/spool visibility in the writer's own
  header is accepted, accept it explicitly as product copy, not by
  accident. Non-sensitive device keys (sound, seed-heard) are
  negligible alone and part of the same residue.
- Prototype: visited thread pages stay mounted in the router cache,
  `/me` gates client-side, and header signals show continuously —
  all presentation-side over the monolithic snapshot (F6).
