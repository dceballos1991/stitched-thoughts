# 09 — Jobs: daily seed, stats snapshot, rank, cleanup

Outcome: idempotent nightly Vercel Cron jobs — seed-of-day upsert, public-stats
snapshot frozen at the UTC boundary, dirty-only rank recompute from frozen
inputs, auth cleanup and retention purges — each guarded by `CRON_SECRET`,
advisory-locked, and recorded in `job_runs` with counts only.

Decisions: D-27 (schedule data consumed by 16), D-30 as amended (snapshot
keptCount computed nightly, never maintained live), D-37, D-40.

## Depends on

02b (restricted schema, definer functions, grants; tables from 02a). Wave 2b
(integration): runs after 05 counters/keeps exist and after 11 merges (this
plan's cleanup calls 11's `pruneHandMarkVersions`). Seed *content* comes from
the repo's existing `src/sim/seed/seeds.ts` table (read-only consume; sim is
plan 04's — do not edit it; copy values into a jobs-owned seed file).

## Owns (exact paths)

- `src/jobs/stats-snapshot.ts`, `seed.ts`, `rank.ts`, `cleanup-auth.ts`,
  `prune-notifications.ts`, `idle-expiry.ts` (report-only stub)
- `src/jobs/run-job.ts` (advisory lock + `job_runs` wrapper, timing-safe secret check)
- `src/app/api/cron/stats/route.ts`, `seed/route.ts`, `rank/route.ts`,
  `cleanup-auth/route.ts`, `prune/route.ts`, `idle-expiry/route.ts`

Does **not** own `vercel.json` — plan 16 creates it from the schedule table
below (dependency 16 after 09). Does not own preview fixture seeding
(`scripts/seed-fixtures.ts`, plan 16) — the seed job fills `seeds` only.

## Consumes / exposes

Consumes: no snapshot definer exists (02b removed `public_stats_at` — the
computation reads public tables only, so plan 09 runs it directly under
02b grants); 02a tables (`writer_profiles`, `stitches`, `keeps`,
`public_stats_snapshots`, `tags_daily_counts`, `thread_tags`, `seeds`,
`email_suppressions` (never purged — see cleanup), `rate_limit_windows`,
`email_log`, `job_runs`)
under 02b grants; keeps/stitches rows written by 05; `seeds` table;
session/verification expiry tables; 11 `pruneHandMarkVersions(db)` helper;
03 rate-limit Postgres store (`src/lib/rate-limit-postgres.ts`). Schedule
spec you hand to 16 (UTC): stats `0 0 * * *`, seed `5 0 * * *`, rank
`20 0 * * *`, cleanup-auth `30 0 * * *`, prune weekly `40 0 * * 1`,
idle-expiry weekly `50 0 * * 1` (report only — never knots, CONCEPT defers
7-day auto-knot).

Exposes: one route per job. Each: bearer `CRON_SECRET` header only
(timing-safe compare; a `secret`/`token`/`key` query parameter rejects with
401 even alongside a valid header, so no secret reaches request logs),
wrong secret → 401 and zero writes, acquires
`pg_try_advisory_lock(hash(job))` (skip → 200 `{skipped:true}`), writes
`job_runs` running→ok/failed with a counts-only stats jsonb (no `user_id`,
no cursor id anywhere — chunks always restart from the beginning, safe
because every write is `ON CONFLICT DO NOTHING`), releases lock. Every
timestamp insert passes through `truncateToMinute` from `src/lib/time`
(plan 02a helper, R8) so stored job times are minute-aligned
(belt-and-braces: 02a's minute-CHECK list covers the event tables;
`job_runs` itself carries no minute CHECK). All writes
`ON CONFLICT DO NOTHING` / idempotent upserts.

- `stats-snapshot`: boundary = current UTC date at `00:00:00Z`, `as_of` =
  that date. One chunked direct-query pass (no definer — public tables
  only under 02b grants): 500 writers/batch keyset `user_id` ascending over
  `writer_profiles WHERE status <> 'deleted'` (`user_id > after ORDER BY
  user_id LIMIT 500`, restart from the first writer on every run). Per
  chunk, one aggregate query over the chunk's writers computing, entirely
  on rows with `created_at < boundary` and visible stitches only
  (`hidden_at IS NULL`, the 06 predicate): `threads_stitched` = COUNT
  DISTINCT thread with ≥1 named stitch by that writer
  (`display_pen_name = pen_name`), and `kept_count` = keeps by others
  (`keeps.user_id <> writer`, `keeps.created_at < boundary`) on threads
  where that writer has ≥1 named visible stitch with `created_at <
  boundary` (keeps joined to named-stitch existence, round-3 §6)
  (D-30/E16).
  Upsert into `public_stats_snapshots (user_id, as_of, threads_stitched,
  kept_count)` with `ON CONFLICT DO NOTHING` (snapshot rows immutable; a
  delayed or repeated run never rewrites them and never counts post-boundary
  writes). The live writer counters are never copied: plan 05 does not
  maintain a live `kept_count`; `threads.keep_count ±1` stays
  internal-only for rank below and is never serialised (R9). Snapshot rows
  are internal: plan 06 serves one writer's row per profile fetch — no bulk
  map is ever built or exposed by any job or health payload. Same run also
  writes `tags_daily_counts (tag, as_of, thread_count)` from `thread_tags`
  GROUP BY restricted to threads with `created_at < boundary`
  (`thread_count` per 02a; the one nightly O(tags) scan — acceptable;
  no v1 reader orders by it).
- `seed`: upsert ±2 days around today from jobs-owned seed file
  (`src/jobs/seed-words.ts` — en only at launch, D-29 shape allows more rows);
  fail-soft: missing today → yesterday's row already satisfies reads (06/14b
  pick latest ≤ today per lang).
- `rank`: threads with `rank_dirty` (set by 05 on stitch/keep/knot), chunked
  200, recomputed only here at night — never on the write path. Frozen inputs
  at the same boundary: `score = keeps*3 + continuations*2 + recency*2` (sim
  `threadRank` verbatim) where `keeps` = count of `keeps` rows for the thread
  with `created_at < boundary`, `continuations` = `max(0, count(stitches
  created_at < boundary) - 1)`, `recency = max(0, 1 - ageHours/168)` with
  ageHours from the latest stitch `created_at < boundary` to the boundary
  instant (7-day linear decay, no stitch before boundary → recency 0). Store
  `rank_score` + `rank_band` (0–9) from `RANK_BAND_CONFIG` in `rank.ts`
  (`{ bands: 10, method: "deciles-nearest-rank" }`: sort the dirty set's
  scores, edges at the 10th…90th percentiles nearest-rank, equal scores
  share a band), clear dirty. Bands are deciles so a single keep cannot flip
  visible order (07 orders server-side by `rank_band` only). Never serialised
  anywhere (06/07 must not select `rank_score`/`rank_band`/live `keep_count`
  into payloads — your test asserts the columns are absent from read DTOs by
  grep contract with 06).
- `cleanup-auth` retention purges (chunked DELETE/UPDATE 500 rows per
  statement, all `created_at`/`sent_at` minute-truncated at insert per R8):
  expired `verification`/`session` rows; `email_log` rows older than 30 days
  (S25); `job_runs` rows older than 90 days; expired
  `rate_limit_windows` rows (plan 03 stamps
  `expires_at = window_end + 48 h` — delete where
  `expires_at < truncateToMinute(now)`; D-48's 48-hour retention);
  `reports.reporter_id` set NULL where `status IN
  ('dismissed','actioned')` and `created_at` older than 90 days (open reports
  untouched; the report row itself is kept); then call 11's
  `pruneHandMarkVersions(db)` (S33). `audit_log` is never purged in v1,
  open reports are never purged, and `email_suppressions` rows are never
  deleted here (02a — suppression must outlive the 30-day `email_log`
  purge) — retention periods stated here are the
  table plan 10's privacy copy publishes.
- `prune-notifications`: delete read notifications >12 months (sim's 100-cap
  has no server analogue).

## Steps

1. `run-job.ts` wrapper (header-only secret incl. query-secret rejection,
   advisory lock, counts-only `job_runs` lifecycle, restart-from-beginning
   chunking).
2. `seed-words.ts` (copied seed values) + seed job; stats snapshot job
   (direct event-time keyset query, no definer) + `tags_daily_counts`
   `thread_count` writes.
3. Rank job (dirty-only, frozen boundary inputs, `RANK_BAND_CONFIG` deciles);
   cleanup-auth with the five retention purges + 11 prune call; prune +
   idle-stub routes.
4. Route handlers thin over jobs; hand schedule table to plan 16.

## Test plan

- Unit: secret compare (valid header passes; query-string secret rejects;
  wrong header rejects); rank formula fixtures equal to sim `threadRank`
  values incl. recency edge at exactly 168 h; band decile edges on a fixed
  score set (equal scores share a band); seed window (±2d, fail-soft).
- Integration (local Postgres): double-run each job → identical tables
  (snapshot rows immutable: second run inserts zero); frozen boundary — a
  stitch and a keep inserted after the boundary minute are excluded from
  that date's snapshot and rank when the jobs run at 00:01; snapshot
  `keptCount` equals a hand-computed keeps-joined-to-named-stitch count and
  ignores the deleted writer's own keeps; chunk restart inserts the full set
  after a mid-run kill (no cursor row); `job_runs` stats jsonb contains no
  `user_id` value; rank dirty-only (clean thread's `rank_score` untouched)
  and a post-boundary keep does not move a band; retention purges (rows at
  29/31 days for `email_log`, 89/91 for `job_runs`, `expires_at` 47/49 h
  past window end for rate rows,
  open report keeps reporter at 91 days), wrong `CRON_SECRET` → 401 and zero
  writes; concurrent runs → one `skipped`.
- Playwright: none.

## Acceptance criteria

- All double-run and frozen-boundary tests green; each job leaves exactly
  one `job_runs` ok row per invocation day in test; `grep` shows no
  `rank_score`/`rank_band`/`keep_count` selection in any read DTO contract
  handed to 06/07; schedule + retention table delivered to plan 16 and
  plan 10 verbatim.

## Out of scope

Cron scheduling config (16), counter maintenance beyond `threads.keep_count
±1` (05 — and no live writer `kept_count` anywhere), email flushing (no
digest, D-41 — do not build an email-flush job), idle auto-knot (stub
only), preview fixture seeding (16), PITR replay (16).
