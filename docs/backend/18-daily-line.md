# 18 — Daily line backend: line tables, thread head, wall and doors queries

Outcome: the frozen daily-line contract (D-50) gains its server arm — shard
line tables in Postgres, `daily_line_id` on threads validated at open, the
head resolved at read on every projection, the words-only reveal-wall query,
and the three-doors query — with the plan 04 conformance rows green against
the HTTP-shaped read/write actions. One worker session.

Decisions: D-50 (contract additions, this plan implements them), D-11
(retry-before-validation order), D-13 (no new error codes: a bad line id
never errors), D-15 (head words spend no spool in either unit), D-27
(pre-launch baseline regeneration, no incremental migrations or shims),
D-34/D-36 (cards and search projections unchanged in shape; daily fields
ride along), F3 (hidden stitches contribute nothing, wall included).
Binding product plan: `docs/plans/daily-line.md` rulings T1–T7 (D-50 summary
in `00-decisions.md` is the contract; where this plan and D-50 differ, D-50
wins and this plan gets fixed).

## Depends on

02a/02b (schema baseline + restricted schema; this plan amends `threads`
and adds `daily_lines` under the D-27 pre-launch rule — regenerate the
baseline snapshot, ship no compat shim), 04 as amended by D-50 (frozen
shapes incl. `Thread.dailyLineId/dailyLineHead`, `FeedCard` daily fields,
`ClientState.dailyLine`, `DailyWallCard`), 03 (`requireWriter`, session
writer id, `my_timezone` — the writer's timezone is stored at claim and
never serialised, S24), 05 (`openThread` write path + `find_stitch_by_mutation`
retry, wave 2b co-scheduled), 06 (read actions, `getMeData` state builder,
serialize step — code against 06's wave-2a interface).

## Owns (exact paths)

- `src/db/schema/daily-lines.ts` (new), `src/db/schema/threads.ts`
  (`dailyLineId` column + index only), `src/db/schema/index.ts` (export)
- `src/lib/daily-line.ts` (new: server-side line resolution — shard, today
  per writer timezone, table lookup by id; reuses the pure domain
  `dailyLineShard`/`dailyLineIndex`)
- `src/lib/writes/open-thread.ts` (plan 05 file: daily-line validation)
- `src/data/read-actions.ts` (plan 06 file: wall + doors read actions,
  `dailyLine` on the state builder, head join in serialize)
- `src/db/seed/daily-lines-data.ts` (new: the editorial tables as data,
  inserted by the baseline seed/migration step 01's harness runs)
- Tests: `src/db/schema/daily-lines.integration.test.ts`,
  `src/lib/daily-line.test.ts`, wall/doors cases in the read-actions
  integration suite (06's file), open-validation cases in 05's suite.

Consumes: `DAILY_LINE_TABLES` in `src/sim/seed/daily-lines.ts` as the
editorial source of truth at implementation time (en 42, es 28, ja 28,
authored natively, ruling T4; the sim keeps its copy for the prototype —
the seed step below copies values, it does not import sim at runtime).
Exposes: nothing new in the seam beyond D-50, plus the optional
`getDailyDoors?` below (needs its one-line D-50 amendment, step 4).

## Line tables and the day's line

`daily_lines (line_id text PK, shard text NOT NULL, ord integer NOT NULL,
text text NOT NULL)` with CHECKs mirroring the sim resolver exactly:
`line_id ~ '^([a-z]{2,8})-([0-9]{3})$'` and shard-prefix consistency
(`line_id` starts with `shard || '-'`), `ord` unique per shard, text
non-empty. Ids are the sim's: `<tableShard>-NNN`, zero-padded index into
the shard table (`lineIdFor` in the sim seed module — port the format,
do not invent a second one; conformance fixtures already pin `en-017`).

`src/lib/daily-line.ts` ports `resolveDailyLine` / `dailyLineForDate` /
`dailyLineTableShard` semantics over the table (same regex, same fallback:
a reader shard without its own table reads English, and `DailyLine.lang`
is the *table* shard). The day's index comes from the domain's
`dailyLineIndex` unchanged (per-shard permutation, no repeat within
fourteen days at these table sizes) so sim and server pick the same line
for the same local date and shard.

Today's line for a reader: shard = `dailyLineShard(readLanguages)` (first
language read; the browser preselection reaches claimed accounts via the
claim payload and signed-out state via 14a's effective list, so no
browser-language parameter crosses the server boundary). Date = the
reader's local spool day: claimed readers use the stored timezone
(`my_timezone`, inside the transaction as F-1 requires for spool); the
signed-out state builder uses the UTC date — a documented, signed-out-only
divergence near midnight (claimed readers are exact). `getMeData` (06)
stamps `ClientState.dailyLine` on every snapshot; the server always has a
line (tables are seeded), so `null` remains a client-side hide signal only.

## Threads: `daily_line_id`, validated at open

`threads.daily_line_id text NULL REFERENCES daily_lines(line_id)` plus
`index threads_daily_line_idx` (wall query). Pre-launch: regenerate the
02a baseline with the column in place (D-27); no backfill (no prod rows
exist), no shim.

Plan 05's open transaction, after the mutation-retry check (D-11: a retry
returns the existing thread before any other check, stored line included)
and before insert: compute today's line for the opener (writer timezone
date + shard from the writer's read languages, via `src/lib/daily-line.ts`);
store the offered `dailyLineId` iff it equals today's id, else NULL.
Stale, wrong-shard, unknown and malformed ids all store NULL — never an
error code, never a blocked publish (D-50). The opening stitch is the only
stitch row; head words are not a row, debit no spool unit (word or char),
and touch no thread counter.

At read (06 serialize): LEFT JOIN `daily_lines` on `threads.daily_line_id`
to fill `Thread.dailyLineHead` and both `FeedCard` fields; no join → both
null. `feedCardForThread` already assembles counts from stitches only —
server serialize must not add head words to any count, snippet or slice.
Search (plan 07 amendment, one score term): the thread's line text scores
title-like; a head-only match yields `snippet: null` and omits
`matchedStitchId` (D-36/D-50), exactly as the sim does.

## Wall query (words only, no owner fields)

One read action in 06's `read-actions.ts`, typed narrowly as
`DailyWallCard[]` at the boundary so no extra column can leak by accident:

```sql
SELECT t.id AS thread_id, s.text AS text
FROM threads t
JOIN stitches s ON s.thread_id = t.id AND s.seq = 1
WHERE t.daily_line_id = $1
  AND t.hidden_at IS NULL AND s.hidden_at IS NULL
  AND ($viewer::uuid IS NULL OR t.opener_hand_id NOT IN
       (SELECT hand_id FROM hands WHERE thread_id = t.id AND writer_id = $viewer))
  AND NOT EXISTS (SELECT 1 FROM blocks b
                  WHERE b.thread_id = t.id AND b.hand_id = t.opener_hand_id
                    AND b.blocker_writer_id = $viewer)
ORDER BY hashtext($localDate || ':' || $viewerKey || ':' || $1 || ':' || t.id::text)
LIMIT 6;
```

(Own-continuation exclusion is by opener writer of the thread being the
viewer — "my own continuations never appear"; the opener-hand formulation
above is the same fact through hands. Adjust column names to 02a's final
schema, keep the predicates.) `$viewerKey` is the session writer id,
server-side only, or the literal `signed-out`; `$localDate` is the
viewer's local spool day (claimed: writer timezone; signed-out: UTC date,
same divergence as above). The hash key never appears in any payload or
log line. Unknown or malformed line ids return zero rows (the JOIN simply
matches nothing; validate the id shape first and return `[]` without a
query). Gating behind a publish today stays the caller's per D-50 — the
query serves words of already-public threads and nothing else; revisit
only if abuse appears (out of scope below). Rate-limit like other read
actions under 03's buckets.

Privacy invariants the query must hold (all tested): the projection has
exactly two keys; hidden openings/stitches never appear (F3); a blocked
opening hand never appears (F8); the viewer's own continuations never
appear; ordering is stable for one viewer within one local day (ruling
T3) and carries no time, count, colour or hand information.

## Doors query

Doors are plumbing (ruling T2): one standing thread per Open stretch,
longest-waiting first, stable per local date and shard, no name/count/
reason ever returned beyond the ordinary `Thread` shape the facade
already carries. SQL (one `LIMIT 1` per bucket over the maintained
counters — `threads.stitch_count/word_count/char_count` from 05):

```sql
SELECT t.id FROM threads t
WHERE t.knotted_at IS NULL AND t.hidden_at IS NULL
  AND t.stitch_count < 8 AND t.word_count < 500 AND t.char_count < 1500
  AND ($langs = '{}' OR t.lang = ANY($langs) OR t.lang = 'und')
  AND NOT EXISTS (blocks on t.opener_hand_id by $viewer)
  AND (SELECT writer_id FROM stitches
       WHERE thread_id = t.id ORDER BY seq DESC LIMIT 1) IS DISTINCT FROM $viewer
  AND <bucket predicate on t.stitch_count: <=2 just-opened, >=5 nearly-knotted, else moving>
ORDER BY t.last_stitch_at ASC,
         hashtext($localDate || ':' || $shard || ':' || t.id::text) ASC
LIMIT 1;
```

Full means any per-unit subtotal at its cap (D-15 independent caps), not a
converted sum. Exposure: optional seam method `getDailyDoors?():
Promise<Thread[]>` on the HTTP client, returning the picked threads
through the same serialize as `fetchThread`; the facade prefers it and
falls back to the pure domain `dailyDoors` over snapshot threads when
absent, so picks match the sim by construction while the server-side
facade stays thin. A stretch with no eligible thread contributes no row
(fewer than three doors hides the strip client-side, ruling T2). Stitching
a door makes the viewer the last author, so the next query drops it and
the next waiting thread in that stretch stands in — the refill is the
exclusion predicate, not stored state.

## Steps

1. Schema + seed data: `daily_lines` table and D-50 ids, `daily_line_id`
   on threads, baseline regenerated (D-27); seed rows generated from the
   sim tables' values (copy at implementation time; pin counts en 42 /
   es 28 / ja 28 and the `en-017` words in a test).
2. `src/lib/daily-line.ts`: today/resolve over Postgres with domain
   `dailyLineIndex`/`dailyLineShard` reused; unit tests mirror the sim
   seed tests (permutation walk, 14-day no-repeat over 400 days, fallback
   shards, malformed ids).
3. Write path (05): open validation as above; integration tests for
   accept/stale/wrong-shard/unknown, retry-before-validation, and spool
   debits (word opening debits word pool only by its own units; char
   opening likewise; head never debits).
4. Read path (06): head JOIN in serialize (thread + every card), state
   `dailyLine`, wall action, doors query + the one-line D-50 amendment
   adding `getDailyDoors?` to `00-decisions.md`; search head term handed
   to plan 07 as scored above.
5. Conformance: HTTP arm runs the D-50 sim rows unchanged (14a registers
   the arm; this plan supplies any server-only fixtures it needs, e.g.
   seeded other continuations for the wall row); plan 06's server test
   consumes `golden-feeds.json` including `dailyCard` unchanged.

## Test plan

Local ephemeral Postgres (plan 01 harness), fixed clocks mirroring the
conformance suite (`America/New_York`):

- Schema: id format/shard-prefix CHECKs, FK nullable, index present,
  seed counts and `en-017` text pinned.
- Day picking: same line for every reader of a shard on one local date;
  es/ja native tables; unknown shard falls back to en with `lang: "en"`;
  timezone boundary (claimed writer ahead/behind UTC gets own local day).
- Open: today's id stored; yesterday's, another shard's, `en-999`,
  `bogus`, empty → NULL, publish still succeeds; mutation retry returns
  the stored head with one debit.
- Wall: exactly `{threadId, text}` keys (payload scan), ≤6, stable across
  repeat calls same day, own + blocked-opener + hidden excluded, unknown
  id `[]`, signed-out viewer works and is stable.
- Doors: one per stretch, longest-waiting first, hash tiebreak stable,
  full/knotted/hidden/blocked/wrong-language/viewer-last excluded,
  stitch-then-refill, empty stretch → fewer rows.
- Projections: fetchThread/feed/profile/search cards carry head fields;
  head excluded from stitch/word/char counts and slice; head-only search
  match has null snippet and no `matchedStitchId` key; golden `dailyCard`
  reproduced by the server serialize test.
- Payload scans (D-36/S8): wall and doors responses contain no writer id,
  hand id, hash key, rank or keep count beyond the frozen shapes.

## Acceptance criteria

- `npm run check` green (incl. DB suites under the harness), D-50
  conformance rows pass on sim and HTTP arms, golden vectors pass
  unchanged, wall/doors privacy tests above green, and the sim needs no
  change (parity is asserted, not eyeballed).

## Out of scope

Editorial tooling for lines (founder step: a named editor per shard owns
table edits; changes land as data through the seed step, reviewed like
copy); idle expiry / backlog gate (ruling T5 — a backend modelling
decision with its own simulation before any feed treatment; this plan
adds no expiry); server-side wall publish-gating (caller gating per D-50
until abuse evidence says otherwise); new shards beyond en/es/ja
(fallback to English per T4); any UI surface work (14b owns it; the
contract already carries every field this plan fills).
