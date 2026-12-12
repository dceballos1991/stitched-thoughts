# 11 — Hand marks storage and share slip payloads

Outcome: hand marks validated and stored server-side (`jsonb`, versioned,
pinned per stitch) with the one retroactive clear; share slips get a
consent-safe server payload. Client pad/rendering already exist. No
server OG image in v1 (D-42 unchanged, R4).

Decisions: D-05 (anon ⇒ no mark), D-32, D-35 (invalidation), D-42.

## Depends on

02a (`hand_marks` table, pin column), 02b (column grants), 05 (publish pins current
mark). Wave 2b (integration): after 05's publish transaction, before 10.
06 owns profile newest-pin resolution — this plan exposes no profile
helper. Uses 06 invalidation helpers from `service.ts` only.

## Owns (exact paths)

- `src/lib/handmarks/validate.ts` (ported `validateHandMarkInput`, verbatim semantics)
- `src/lib/handmarks/actions.ts` (`"use server"`: `setHandMark`, `clearHandMark` only)
- `src/lib/handmarks/service.ts` (server-only internals, no directive:
  `clearMarkPins`, `pruneHandMarkVersions`, pin/invalidation helpers)
- `src/lib/share/slip-payload.ts` (thread/stitch slip data: words + bylines as authored)

Does not own the pad UI (`src/features/hand/**`) or slip UI
(`src/features/share/**`) — plan 14b rewires their transport to your
actions. R2: do **not** create a bucket in v1 (D-42); v1 slips are
client-generated from `slip-payload.ts`. No `/api/share/[threadId]` OG
route exists in v1 (deferred post-launch, R4).

## Consumes / exposes

Consumes: 02a `hand_marks` table under 02b grants; 03 `requireWriter`;
06 invalidation helpers
(thread ids affected by a clear). Sim validator source:
`validateHandMarkInput` in `src/sim/client.ts` (read-only reference —
port, do not edit sim).

Exposes:

- `setHandMark(mark | null)` Server Action (`actions.ts`, exported for
  plan 14b's HTTP client): validates by porting the sim function body and
  constants verbatim — width 10–2000, height 5–2000, aspect ≤20 both
  ways, 1–6 strokes, each stroke ≥6 finite numbers with even length,
  every point within `[-0.05, limit + 0.05]` of its box limit, serialised
  JSON ≤12 KB. **Every** validation failure (size included) throws
  `StitchedError("invalid-hand-mark")` — the code added via plan 04 with
  hand-dialog copy (R13; deliberate divergence from the sim's
  `not-allowed`, one code for the whole class). Per-writer cap
  `HANDMARK_SETS_PER_DAY = 10` (`service.ts` config): the 11th set in a
  UTC day throws `rate-limited`. On success inserts a new row with a
  server-generated random UUID id (never derived from the pen name),
  `version = max+1`, `created_at` minute-truncated via `src/lib/time`
  (02a-owned helper, R8), repoints `writer_profiles.current_hand_mark_id`,
  and runs
  `pruneHandMarkVersions` in the same transaction. Stitches pin at
  publish (05); redo never rewrites pins.
- `clearHandMark()` Server Action (`actions.ts`): one tx — collect pinned
  thread ids, NULL every pin via the `clearMarkPins` core, set
  `deleted_at` + `strokes = NULL` on the current mark (the payload does
  not survive a clear), clear `current_hand_mark_id`, hard-delete this
  mark's version rows that no stitch pins, invalidate via 06's
  `invalidateThreads(affectedThreadIds)` + `invalidateWriter(penName)`
  (D-35). This is the one retroactive act
  (HAND-MARK.md).
- `clearMarkPins(markId: string): Promise<string[]>` (`service.ts`, the
  internal service plan 10 calls unconditionally): NULLs `hand_mark_id`
  on every stitch pinning `markId`, returns the distinct affected thread
  ids for caller-side invalidation. There is no `mark_hides` table in
  v1 (R3); steward hide of a mark therefore nulls pins exactly like a
  writer clear through this service only; loaders exclude `deleted_at`
  marks as belt-and-braces (06 handoff).
- `pruneHandMarkVersions(db): Promise<number>` (`service.ts`): DELETE
  version rows older than 30 days (by minute-truncated `created_at`)
  that are no writer's `current_hand_mark_id` and are pinned by no
  stitch; returns the deleted count. Called from the `setHandMark`
  transaction and by plan 09 `cleanup-auth` (S33).
- Slip payloads: `{words, bylines as authored, stitchRef}` — anonymous
  stitches contribute words only, never mark/hand/thread-colour data
  beyond words (marketing Ruling 4 / consent ternary is a *publishing*
  policy; technically the payload builder must make anonymous-byline
  leakage impossible). No entry carries hand ids, mark ids, colour
  indexes, timestamps, counts, or rank; a single-stitch payload carries
  no colour at all (plan 14b preserves the current slip rendering
  unchanged per R2; neutral-ink single-stitch rendering is deferred).

## Steps

1. Port validator + fuzz corpus from sim tests (`fake-marks.test.ts` fixtures).
2. `actions.ts` (`"use server"` set/clear) + `service.ts` internals:
   `clearMarkPins`, `pruneHandMarkVersions`, current-pointer updates,
   invalidation; wire the `invalid-hand-mark` code (plan 04 copy) through
   every validation failure and the per-day cap as `rate-limited`.
3. Slip payload builder (consent-safe fields only).

## Test plan

- Unit: validator fuzz against every ported bound (width 9/10/2000/2001,
  height 4/5, aspect 20/21, 0/7 strokes, stroke of 4 numbers, odd-length
  stroke, NaN/Infinity point, point at `limit + 0.05` accepts and
  `limit + 0.06` rejects, 12 KB accepts and 13 KB rejects) — every
  rejection asserts `StitchedError` code `invalid-hand-mark`; slip
  payload recursive scan (no handId/mark/colour/timestamp/count fields on
  any entry, anonymous entries words-only); generated mark id parses as
  a UUID and contains no pen-name slug.
- Integration (local Postgres): set → publish pins version → redo v2 →
  old stitch still pins v1 (newest-pin colophon resolution is 06's,
  asserted through the pin rows only); 11th same-day set → `rate-limited`;
  writer clear → pins NULL everywhere, `strokes` NULL, unpinned versions
  hard-deleted, affected-thread invalidation list exact; `clearMarkPins`
  called directly (the plan-10 steward seam) returns the same thread id
  list and NULLs pins; prune deletes a 31-day unpinned non-current
  version and keeps pinned and current versions; anon publish with mark
  attempt → 05 CHECK rejects (assert via service-level test).
- Playwright: none here (14b owns pad/slip flows).

## Acceptance criteria

- Fuzz + integration green; clear tests prove pins NULL, strokes absent,
  and the invalidation list exact and non-empty; `"use server"` appears
  only in `actions.ts`; no `src/app/api/share/**` route exists in the
  diff (OG deferred post-launch: a future route must use `max-age ≤3600`
  with `?v=` from a content hash over mark ids + hidden state, S16).

## Out of scope

Pad/slip UI (exists; 14b), OG image route and R2 storage (post-launch,
R4/D-42), mark moderation queue (10), publish pinning mechanics (05),
account-deletion mark hard-delete (05 transaction; this plan's
`strokes = NULL` + hard-delete pattern is the seam it reuses).
