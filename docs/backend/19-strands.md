# 19 — Strands backend: parent links, split publish, per-strand knots

Outcome: the frozen strands contract (D-52) gains its server arm —
`stitches.parent_stitch_id` in Postgres, the publish transaction
verdicts (`thread-moved`, `strand-limit`, `continuation-limit`,
per-strand caps), per-strand knots, path-only notification fanout,
and read projections serving real strands — with the plan 04
conformance strand rows green against the real Server Actions.
One worker session.

Decisions: D-52 (contract additions and publish order, this plan
implements them), D-11/D-27 (retry-before-validation; pre-launch
baseline regeneration, no incremental migrations), D-10 (block =
hidden in your reading; projections derive over the visible set),
D-27/D-33 (one baseline, app_runtime grants), D-34/D-36 (FeedCard
shape frozen by D-52; serialize reuses the domain projection).
Binding product rules: `docs/plans/strands-rules.md` §§1–11 (the
sim at `src/sim/client.ts` is the reference implementation of
publish order and knot semantics; where this plan and D-52 differ,
D-52 wins and this plan gets fixed).

## Depends on

02a/02b (schema baseline + restricted schema; this plan amends
`stitches` and adds `strand_knots` under D-27 — regenerate the
baseline snapshot, ship no compat shim), 04 as amended by D-52
(frozen shapes incl. `Stitch.parentStitchId`, `Thread.strands`,
FeedCard strand fields, `thread-moved`/`strand-limit`/
`continuation-limit` codes, the strand conformance rows and the
`strandCard` golden case), 05 (`addStitchCore`/`knotCore` publish
transactions this plan extends), 06 (read actions and serialize —
the ST0 linear shims in `overlay.ts`/`serialize.ts` are replaced
here), 08 (notification fanout rows and the poll your-move
derivation), 14a (http-client error mapping and cache merging).

ST0 (already landed) left deliberate seams for this plan, each
marked in code: `AddStitchInput.afterStitchId/startStrand` accepted
but ignored (`src/lib/writes/stitch.ts`), `knotCore`'s ignored
`_endStitchId` (`src/lib/writes/knot.ts`), the linear parent
derivations in the write/read projections, and the http client's
in-process-only `thread-moved` payload. This plan removes all of
them; no shim survives it.

## Owns (exact paths)

- `src/db/schema/stitches.ts` (`parentStitchId` column + indexes),
  `src/db/schema/strand-knots.ts` (new), `src/db/schema/index.ts`
  (export), baseline snapshot regeneration (01's harness)
- `src/lib/writes/stitch.ts` (publish tx verdicts, parent insert,
  fanout handoff), `src/lib/writes/knot.ts` (named-strand knots)
- `src/lib/reads/overlay.ts`, `src/lib/reads/serialize.ts` (real
  parents + knot rows; delete the ST0 linear derivations),
  `src/lib/reads/feed.ts` (per-strand candidate fullness)
- `src/lib/notifications/fanout.ts` (path-only recipients; plan 08
  file), `src/lib/notifications/poll-service.ts` (your-move
  alignment note below)
- `src/data/actions.ts` (thread-moved wire shape), `src/data/http-client.ts`
  (payload mapping + cache strands over real data)
- Tests: `src/db/schema/strands.integration.test.ts` (new),
  write-path cases in 05's suite, read cases in 06's suite,
  fanout cases in 08's suite, red-team additions in 17's suite.
  The plan 04 conformance suite needs no new rows (ST0 wrote them);
  its real-HTTP arm (port 54050 harness) must run green.

Consumes: the domain helpers in `src/domain/strands.ts` server-side
(`deriveStrands`, `strandPaths` parity checks in tests — the
projection itself should be computed from rows, not by shipping
the whole thread through the client helper unchecked).
Exposes: nothing new in the seam beyond D-52.

## Schema

`stitches` gains `parent_stitch_id uuid` (nullable; the opening's
is null). Integrity, in order of preference:

- Composite FK `(thread_id, parent_stitch_id)` references
  `stitches (thread_id, id)`: a parent in another thread is
  unrepresentable, and since the publish tx only ever names an
  already-committed (or earlier-in-tx) stitch as parent, cycles
  are impossible by construction. The opening inserts null.
- `CHECK (parent_stitch_id IS NULL OR parent_stitch_id <> id)` as a
  belt (the FK admits self-reference in principle; the tx never
  writes one).
- Indexes: `(thread_id, parent_stitch_id)` for children counts and
  descendant walks; the existing `(thread_id, seq)` remains the
  publish-order index.

`strand_knots (thread_id uuid, end_stitch_id uuid, knotted_at
timestamptz NOT NULL, PRIMARY KEY (thread_id, end_stitch_id))` with
the same composite FK to `stitches (thread_id, id)`. One row per
knotted strand end; ids use the minute-truncated stamp rule
(D-37) at insert. `threads.knotted_at` keeps its whole-thread
meaning (set only when every current end has a knot row — see
publish/knot below).

Baseline regeneration (D-27): the snapshot adds both; the seed
step backfills `parent_stitch_id` from `seq` order per thread
(previous stitch; opening null) so existing dev data reads as the
linear chains it always was. No readers' fallback survives: a
served stitch always carries its column value.

## Publish transaction (mirrors the sim verdict order, D-52)

`addStitchCore` keeps its shape (burst + daily allowance outside
the tx, as today) and extends the publish tx in
`src/lib/writes/stitch.ts`:

1. Mutation retry by `author_id + client_mutation_id` (existing
   `find_stitch_by_mutation`) before anything else. A
   `thread-moved` verdict writes no mutation row, so the resolved
   retry with the same key publishes.
2. Lock the thread row `FOR UPDATE`. Every strand verdict below
   reads under this lock: two concurrent splits, or a split racing
   a continuation publish, serialize here — the second sees the
   first's committed children/ends and verdicts accordingly.
   This lock is the whole race story; no advisory locks, no
   serializable retry loop.
3. Resolve the parent: explicit `afterStitchId` must name a stitch
   of this thread, else `not-found` (the row's existence in another
   thread is not leaked — same code, same shape as a missing
   stitch). Omitted/null resolves to the default strand's end:
   the end whose stitch has the greatest `seq` (publish order, as
   `defaultStrand` in the domain).
4. Signature lock (existing per-thread hand check).
5. Collision: if `afterStitchId` was explicit, `startStrand` is
   unset, and the parent already has ≥1 child → `thread-moved`
   with `newStitches` = all descendants of the parent in `seq`
   order (one recursive CTE, or the bounded walk below applied
   per child subtree). Nothing is written, nothing debits.
6. Targeted gates along the parent's path: whole-thread knotted
   (`threads.knotted_at`), parent strand knotted when the parent
   is an end (a `strand_knots` row for it), path at cap (8
   stitches on the path, or counted units along the path — word
   pool and char pool independently — at the thread caps),
   twice-in-row (parent is the caller's hand in this thread),
   max-per-hand (caller's whole-thread stitch count ≥ 2), spool.
   Path computation: walk parents from the target; depth ≤ 8 by
   the caps, so ≤8 indexed lookups or one recursive CTE returning
   the chain with `counted_units` summed in SQL. Prefer the CTE:
   one round trip, units from the stored counted columns.
7. Split limits: children(parent) ≥ 2 → `continuation-limit`;
   publishing a sibling (parent has ≥1 child) when the thread's
   end count is already 3 → `strand-limit`. End count =
   `count(stitches of thread with no child)` under the lock.
8. Word validation against the path room from step 6 (the
   existing text rules, room term swapped).
9. Insert with `parent_stitch_id`, `seq = stitch_count + 1` under
   the thread lock (existing), record publish aggregates.
10. Knots: if the new path is at cap, insert its `strand_knots`
    row. Then, if every current end has a knot row (end count =
    knot rows whose end is still an end — by construction knots
    only land on ends and ends only move by extension of an open
    strand, so count equality under the lock is exact), set
    `threads.knotted_at` and fan out the knotted notification.
11. Fanout (plan 08): recipients are the distinct hands that
    wrote on the new stitch's path (ancestors via the step-6 CTE,
    including the opening's writer), minus the author. One
    `stitched` notification per recipient hand's writer, per
    plan 08's dedupe/block rules. Writers on sibling strands off
    the shared trunk are not ancestors and are not notified
    (rules §7). The wire payload gains nothing new (stitch id,
    lead, colour are read-side derivations).

`openThread` inserts the opening with a null parent; its thread
starts with one strand. No other write path creates stitches.

## Knot flow

`knotCore(threadId, deps, endStitchId?)`: lock the thread row;
resolve the strand (named end must be a current end of this
thread, else `not-allowed`; omitted = default strand's end);
opener check, ≥3 stitches on the path, strand not already knotted
and not at cap — the domain `canKnot` conditions, evaluated on
rows. Insert the knot row; if that was the last open strand, set
`threads.knotted_at` and fan out knotted (plan 08 recipients:
thread participants, as today). A single-strand knot writes no
notification. The ST0 `_endStitchId` ignore goes away.

## Reads

- `overlay.ts` thread body: select `parent_stitch_id`; join
  `strand_knots` for this thread; serve
  `strands: deriveStrands(...)` over the body rows (domain helper
  reused server-side is fine — it is pure and plan 06's serializer
  already runs domain projections). Delete the linear derivation.
- `serialize.ts` cards: same inputs into `feedCardForThread`
  (D-52 default-strand slice/counts come free). The `strandCard`
  golden case must reproduce through this path in 06's suite.
- `feed.ts` open candidates: replace the whole-thread length/unit
  fullness test with per-strand fullness — a candidate is full
  when every strand path is at cap (the domain `isFull` rule over
  rows: end paths via parent walks, ≤3 ends × ≤8 steps). The
  golden fixture is linear, so `openFeedOrder` must not move.
- Search (plan 07) needs no change beyond the card projection it
  already consumes.
- Cache (D-35): knot inserts and parent writes ride the existing
  post-commit `invalidateThreads` on the thread tag; no new tags.

## The thread-moved wire

Next Server Actions do not preserve thrown-error properties
across the wire (only the digest survives), so the payload cannot
ride the throw to a real browser. Shape it at the action seam
(plan 14a file, founder-visible only if the transport type must
change): `addStitch` action returns a discriminated result —
`{ ok: true, stitch } | { ok: false, code: "thread-moved",
newStitches }` — and the http transport converts the failure arm
back into a thrown `StitchedError` with the payload, keeping the
`StitchedClient` contract byte-identical. Fallback if the action
shape cannot move in this wave: fetch just the code, and let the
http client refetch the thread and derive the descendants of its
`afterStitchId` from parent links itself (the data is public
thread text; the composer already refetches on collision in ST3's
design) — degraded but correct. Pick one in implementation and
note it in 14a's file header; the conformance rows (sim-backed
transport) pass under either.

Your-move (plan 08 poll): fanout is now path-scoped, so bell rows
are strand-relevant by construction. The poll's unseen derivation
is whole-thread publish order today; align it with ST2's
strand-scoped reading when ST2 lands (heads per strand the writer
has read) — coordinate, do not invent a second semantics here.

## Red-team additions (plan 17 suite)

- Forged `afterStitchId` naming another thread's stitch (or a
  random uuid): `not-found`, no parent written, no strand-count
  oracle beyond the thread's own state.
- Concurrent double-split past 3 strands and concurrent third
  continuations: exactly one publishes; the loser gets
  `strand-limit` / `continuation-limit` under the thread lock.
- Split from a stitch on a knotted strand's shared trunk: allowed
  (new strand), proven by test — the knot row never blocks a
  sibling publish whose own path is under cap.
- `thread-moved` payload contains only descendants of the named
  parent (public text of a thread the writer could already read);
  anonymous descendants carry no owner (existing projection rule).

## Verification

- `src/db/schema/strands.integration.test.ts`: baseline backfill
  (parents by seq, opening null), composite FK rejection of
  cross-thread parents, knot PK.
- 05 suite: collision payload + no debit, retargeted retry,
  limits under concurrency (two txs interleaved on the lock),
  per-strand cap knot, whole-thread knot completion, signature
  lock order vs collision (D-52 order).
- 06 suite: overlay/serialize strands parity, `strandCard`
  golden through `feedCardForThread` over rows, feed candidate
  fullness (one capped + one open strand stays a candidate).
- 08 suite: fanout recipients are exactly the path writers.
- Conformance (04) real-HTTP arm green on the strand rows;
  `npm run check` green with the ST0 shims deleted.

