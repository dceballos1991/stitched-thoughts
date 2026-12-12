# Red-team report (plan 17, S35 launch gate)

Run: `npm run check:redteam` (scripts/run-redteam.sh, harness port
54017 + dedicated restore cluster 54018 + localhost dev server).
Template below is filled per run; the matrix rows carry the verdicts
of the run that shipped plan 17. Verdicts: PASS = acceptance case
green in this suite; HANDOFF = owning plan's suite asserted it (named,
green in the same `npm run test:db` run); RESIDUAL = recorded accepted
risk; DEFECT = real gap recorded for a founder decision (not fixed
here: the file belongs to another plan's Owns list).

## Case results (plan 17 Test plan 1–16)

| # | Case | Result |
|---|---|---|
| 1 | Anonymity linkage (S26/E22/P1) | PASS — `anonymity-linkage.integration.test.ts` + `e2e/17-redteam/search-dom.spec.ts` |
| 2 | Counts/snapshot boundary (S8/R9/P2/P3) | PASS — anonymity-linkage |
| 3 | Timing oracles (S7/R8/S9/S10/S20/P5/P6) | PASS — `timing-oracles` + `observer-timing` |
| 4 | Cache cross-viewer (E33/S16/R10) | PASS — `cache-cross-viewer` (R10 asserted as accepted spec) |
| 5 | IDOR fuzz (S1/S2/S11/S12/S24/S27/E21) | PASS — `idor-fuzz` |
| 6 | Abuse/rate limits (S4/S19/S20/S26/P9) | PASS — `abuse-rate-limits` |
| 7 | Deletion residue (S6/R7) | PASS — `deletion-residue` |
| 8 | Shared device (S17/P8) | PASS — `e2e/17-redteam/shared-device.spec.ts` (localhost origin) |
| 9 | Transport headers (S18/S29/S36) | PASS — cache-cross-viewer + search-dom live arms |
| 10 | Reveal gauntlet (S12/S13) | PASS — idor-fuzz (count-relative cap arms) |
| 11 | Steward surface (S13/S28) | PASS — idor-fuzz |
| 12 | Restore drill (S15/R7) | PASS local preflight; real Neon PITR PENDING-FOUNDER (DEPLOY.md) |
| 13 | Analytics payload (S22/S23/S24) | PASS — `analytics-payload.test.ts` + validation DB arms |
| 14 | Bell rules (P7/F12/F16) | PASS — anonymity-linkage case 14 |
| 15 | DB validation (S34/E18) | PASS — `validation-checks` (tags DB arm) |
| 16 | Residual register | This file, §Residuals |

## S-findings matrix (review-sec.md)

| ID | Case / suite | Verdict |
|---|---|---|
| S1 | 5 idor-fuzz + fanout count probe | PASS |
| S2 | 5 grants spot-checks | PASS (daily_spool RLS deviation, R-17c) |
| S3 | 16 script tests (handoff) + DEPLOY preview checklist | HANDOFF PASS; live preview cycle PENDING-FOUNDER |
| S4 | 6 availability enumeration | PASS |
| S5 | Writes suite concurrent arms (handoff) | HANDOFF PASS |
| S6 | 7 deletion-residue | PASS |
| S7 | 3 stored-truncation scan + payload alignment | PASS |
| S8 | 2 key scans (keptByMe only) | PASS |
| S9 | 3 observer feed/search | PASS |
| S10 | 3 observer poll quantisation | PASS |
| S11 | 5 forged-GUC + pool reuse | PASS |
| S12 | 10 reveal gauntlet (HMAC, reason caps) | PASS |
| S13 | 11 queue buckets + hide compat | PASS |
| S14 | 9 export route arms + plan 05 suite | PASS |
| S15 | 12 local preflight green in CI | PASS local; real drill PENDING-FOUNDER |
| S16 | 4 clear-mark nulls strokes/pins | PASS |
| S17 | 8 shared-device e2e | PASS |
| S18 | 9 headers/CORS/poll-405 live | PASS |
| S19 | 6 burst pre-tx + clamps | PASS |
| S20 | 3 timing delta + 6 successes-only | PASS (tolerance R-17d) |
| S21 | 5 founder alert on success | PASS (success arm R-17h) |
| S22 | 13 Sentry scrubber routes | PASS |
| S23 | 13 hour buckets + coarse counts | PASS |
| S24 | 13/1 no ids in captured bodies | PASS |
| S25 | 15 email HMAC, no plain sha256 | PASS |
| S26 | 1 wildcard literalness | PASS |
| S27 | 5 uniform existence/invite | PASS |
| S28 | 11 queue DTO + 13 audit pairing | PASS |
| S29 | 9 health/cron shapes | PASS |
| S30 | 15 retention purges | PASS |
| S31 | 6 fail-closed limiter | PASS |
| S32 | 4 colour parity (publish-created hands) | PASS |
| S33 | 4 mark versions/day = 10 | PASS |
| S34 | 15 DB CHECK backstops | PASS (DEFECT-17a resolved, see §Residuals) |
| S35 | `check:redteam` in CI | PASS (this gate) |
| S36 | 13 sensitive keys + 9 config headers | PASS |
| S37 | No secrets in suite/repo config | PASS (ephemeral generated keys; `.env.example` placeholders only) |

## P-findings matrix (r3 + plans 06–15)

| ID | Case / suite | Verdict |
|---|---|---|
| P1 | 1 aggregation-only payloads | PASS |
| P2 | 2 boundary 00:01 exclusion | PASS |
| P3 | 2 same-day frozen stats | PASS |
| P4 | Plan 06 golden pull-to-refresh (handoff) | HANDOFF PASS |
| P5 | 3 random UUIDs, hands differ | PASS |
| P6 | 3 salted viewer key ≠ raw hash | PASS |
| P7 | 14 invited/bell actor rules | PASS |
| P8 | 8 storage partitions | PASS |
| P9 | 6 cohort buckets at numbers | PASS |

## F-findings matrix (reviews/r3-privacy.md)

| ID | Case / suite | Verdict |
|---|---|---|
| F1 | S17 block/scoping family (cases 1/4) | PASS (R10 payload presence accepted, R-17b) |
| F2 | S18 header family (case 9) | PASS |
| F3 | S21 alert (case 10) | PASS (R-17h arm) |
| F4 | S22 scrub (case 13) | PASS |
| F5 | S26 wildcard (case 1) | PASS |
| F6 | S31 fail-closed (case 6) | PASS |
| F7 | E35 sound keys (case 8) | PASS (structural) |
| F8 | E22 block-before-score (case 1) | PASS |
| F9 | S10 poll bucket (case 3) | PASS |
| F10 | S9/S10 observer (case 3) | PASS |
| F11 | S7 timestamps (case 3) | PASS |
| F12 | P7 invited actor (case 14) | PASS |
| F13 | S34 validation (case 15) | PASS (DEFECT-17a resolved) |
| F14 | P9 cohort (case 6) | PASS |
| F15 | P5 ids (case 3) | PASS |
| F16 | Bell own-stitch quote (case 14) | PASS |
| F17 | suggestTags lang/block (case 1) | PASS |
| F18 | S16 clear/stale pins (case 4) | PASS |
| F19 | keep counts off cards (cases 1–2) | PASS |
| F20 | Salted order (case 3) | PASS |
| F21 | Profile existence (case 5) | PASS |
| F22 | Body carries no viewer fields (case 4) | PASS |

Seams: E5 PASS (case 4), E18 PASS (case 15), E21 PASS (case 5),
E22 PASS (case 1), E25 PASS (case 3), E26 PASS (case 3), E28 PASS
(test:db discovery incl. tests/redteam), E33 PASS (case 4), E35 PASS
(case 8), E39 PASS (case 5), E40 PASS (case 5), E43 PASS local +
PENDING-FOUNDER real drill (case 12).

## Residuals and defects

- **DEFECT-17a (RESOLVED in this plan): `tags.name` controls CHECK
  added.** `tags_name_controls` in `src/db/schema/tags.ts` mirrors
  `threads_title_controls` exactly (Cc except tab/newline + bidi
  chr list); the single pre-launch baseline was regenerated
  (`drizzle/0000_bright_lockheed.sql`; delta vs the prior baseline
  is only this CHECK plus the restored hand-prepended pg_trgm
  extension line, per the `check:migrations` drift gate). Case 15
  now asserts DB-level rejection of bidi/BEL tag inserts as
  app_runtime alongside the app-layer `normalizeTag` arm.
- **R-17b (accepted): R10 blocked-text presence.** The thread
  payload ships blocked stitches' text by D-10 decision ("hidden in
  your reading", filtered client-side); case 4 asserts presence in
  the raw body AND exclusion in the per-viewer feed projection as
  the spec. Never a regression.
- **R-17c (accepted, shipped deviation): daily_spool SELECT under
  RLS.** 02b grants app_runtime SELECT on daily_spool because the
  D-39 upsert privilege-checks conflict reads as SELECT; the S24
  denial intent holds as row-invisibility (asserted: another
  writer's rows return nothing).
- **R-17d (accepted): magic-link timing tolerance.** Banned vs
  normal arms assert a bounded delta (<4s on a loaded CI box) plus
  the load-bearing same-shape footprint (suppressed log row, no
  mail, vs mail queued, no suppressed row). Microsecond oracles are
  bounded by minute bucketing of every stored timestamp (case 3
  whole-DB scan).
- **R-17e (accepted, shipped shape): tombstone read_languages is
  emptied (`{}`), counters zeroed** — tombstone_self() 02b shape,
  asserted as shipped in case 7 (D-07 wording says nulled).
- **R-17f (accepted, plan 12 text): deleted-email magic links
  re-register.** No suppression entry exists for deletions (pf-svc
  S6); the scrubbed address signs up as a new writer. Case 7
  asserts the sent-link path, overriding D-07's "suppressed"
  wording per the landed plan 12.
- **R-17g (accepted): analytics invocation.** Vitest 5 intersects
  CLI file filters with the config include, so the plan's
  "explicit path" invocation cannot run a non-`.integration.` file.
  The runner generates a transient config extending the integration
  config with only `analytics-payload.test.ts` included (removed on
  exit). The file stays outside `test:db` discovery by design.
- **R-17h (accepted): reveal success arm is count-relative.** The
  daily cap is global across suites on the shared DB; in a lone
  `check:redteam` run the success+alert arm executes fully, under
  full `test:db` it may take the cap-denied branch (asserted as
  such). The HMAC-form arm (case 5) brute-forces stored pairs
  either way.
- **R-17i (accepted, pre-existing): jobs rank assertion is
  race-prone under parallel suites.** `updated == evaluated` over
  the global dirty set can lose a row to concurrent publish/hide
  churn (observed once pre-mitigation). Mitigated in this plan:
  redteam seeds are rank-clean (`rank_dirty = false`) and the cap
  test uses a zero window instead of permanent audit filler. The
  assertion itself belongs to plan 09.
- **R-17j (PENDING-FOUNDER): case 12 real arms.** Local preflight
  passes in CI (dedicated cluster per run). The real Neon PITR
  drill and the real preview cycle need founder accounts; runnable
  checklists are in `docs/DEPLOY.md` §Plan 17 founder checklists.
  A local pass never satisfies case 12 by itself.

## Run record

- `npm run check:redteam` — exit 0 (integration 53/53, analytics
  5/5, restore preflight 11/11, browser 3/3).
- `npm run test:db` — exit 0 (242/242 across 22 files incl. this
  suite on the shared DB), verified twice consecutively.
- `npm run check` — exit 0 (see build-notes plan 17).
- Baseline regeneration for DEFECT-17a: `npm run db:generate` after
  wiping `drizzle/` (the `check:migrations` prescribed procedure);
  pg_trgm prepend restored by hand as 02a originally did.
