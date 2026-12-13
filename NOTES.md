# handmark-fix — "that hand mark does not work" on marks that look fine

Branch `w8/handmark-fix`, port 4806. Shots in
`~/projects/stitched-workers/wave8/handmark-fix/`.

## Root causes

The pad counts *drawn* strokes (cap 6, cap 8 seconds) and enables
"use this mark" from the centreline points alone
(`isMeaningfulMark`). The stored mark, however, is built from
*outline polygons* (`strokeToPolygons` per drawn stroke, flattened by
`buildHandMark`), and the validator (`src/lib/handmarks/validate.ts`,
copied in `src/sim/client.ts`) caps that flattened list at 6 strokes
and 12 KB serialised. One drawn stroke routinely outlines as several
polygons:

1. **Flying white fragments.** Ink load drains with distance and
   speed across strokes (no dip resets it). Once load is low and the
   hand fast, segments drop out stochastically and one drawn stroke
   becomes many small fleck polygons. Six fast undipped squiggles
   outlined to 23 polygons; a three-stroke fast signature to 11.
2. **Pool blotches.** Holding still ≥450 ms pools ink as its own
   separate blotch polygon *in addition to* the main run. Four
   dipped pooled strokes = 8 polygons, six = 12, both rejected.
3. **Dense ink blows the size cap.** Six slow, detailed, dipped
   strokes serialised to 29,797 bytes against the 12,288 cap, with
   the stroke count fine. The outline simplification epsilon
   (0.04–0.12) is only a whisper, by design, for live rendering.
4. **Typed initials.** Three letters in a many-part hand (H = 3
   sub-strokes) run to 9 sub-strokes → 9 polygons. The pad refused
   them with "keep initials to three letters." although the writer
   typed three.

Checked and *not* reachable from pad output (validator limits stay
as the server guard, unchanged): box width/height/aspect
(`buildHandMark` always returns the 200×70 box), points outside the
box (normalisation keeps a 4-unit margin, quantisation is 0.1), and
the empty mark (tiny ticks and edge-running strokes all outline to
≥1 polygon; a fresh-dip fallback now covers the theoretical case).

## Repro cases (pad pipeline → validator, before → after)

| Drawing | Before | After |
| --- | --- | --- |
| Long fast signature ×1 | ok (1 poly) | ok, unchanged |
| Six fast squiggles, no dips | **23 strokes, rejected** | 6 strokes, 4,502 B |
| Six fast squiggles, dipped | ok (6) | ok, unchanged |
| Signature, 3 fast strokes | **11 strokes, rejected** | 3 strokes |
| Dense 8 s scribble ×1 | **35 strokes, rejected** | 1 stroke, 8,336 B |
| Dense scribbles ×6 | **60 strokes, 16,887 B, rejected** | 6 strokes, 7,135 B |
| Pool strokes ×4, dipped | **8 strokes, rejected** | 6 strokes |
| Pool strokes ×6, dipped | **12 strokes, rejected** | 6 strokes |
| Six slow detailed, dipped | **29,797 B, rejected** | 6 strokes, 7,657 B |
| Initials HHH (9 sub-strokes) | **9 strokes, rejected** | 6 strokes |
| Tiny tick, edge strokes, flat scribble, dots | ok | ok, unchanged |

Browser repro (Playwright, sim sign-in, six fast undipped mouse
strokes): before, the pad showed "that's enough ink." with Keep
enabled and saving drew "that hand mark does not work. try drawing
it again." (`before-after-save-1280.png`). After, the identical
drawing saves, the dialog closes with "hand mark saved.", and the
mark sits beside the pen name on the profile
(`after-after-save-1280.png`).

## Fix

All in the stored-form builder, `src/features/hand/stroke.ts`;
`strokeToPolygons` (live ink physics) is untouched, and marks
already inside both bounds keep their exact previous output.

- `buildHandMark` now guarantees the validator's bounds by
  construction (new exports `MAX_STORED_STROKES = 6`,
  `MAX_STORED_BYTES = 12 * 1024`, mirroring the guard):
  - **Stroke cap.** While the flattened polygon count exceeds 6,
    polygons are pinched together: fragments of one drawn stroke
    first (sequential splice, arc-ordered), then the closest pair
    across strokes. A pinch splice joins two loops at their closest
    vertices with a hairline wedge, so both shapes fill as drawn.
    Pool blotches wind opposite to stroke outlines, so winding is
    matched before splicing, otherwise the overlap would cancel to
    a hole under nonzero fill (covered by a winding test).
  - **Size cap.** If serialised size still exceeds 12 KB, outlines
    are Douglas–Peucker simplified at escalating epsilons
    (0.4 → 12.8), then smallest-area strokes are shed, then the
    largest outline is decimated. Each step strictly shrinks the
    mark, so the loop terminates inside the cap.
  - **Points.** Quantised points are clamped into the 200×70 box.
  - **Empty fallback.** If outlining a starved drawing yields
    nothing, retry once with a fresh nib for every stroke.
- **Pad honesty.** The drawn-stroke cap (6) is now literally the
  stored cap, since fragments fold back into their stroke.
  `applyInitials` no longer refuses many-part letters. `keep()`
  checks the built mark and, in the now-unreachable empty case,
  shows "draw a little larger to use this mark." on the pad instead
  of sending a mark to be refused.
- **Validator unchanged.** No limit was loosened; none was wrong.
  The reachable ones are now guaranteed at the source, the rest
  remain the guard against crafted input.

## Error copy

Save failures now say why. `hand-mark-dialog.tsx` maps the keeper's
reason (carried on the error where the wire preserves it — the
simulator keeps it verbatim) to plain house-style sentences: too
detailed, too small, outside its frame, too many strokes, frame
does not work. Without a reason, the fallback is "that hand mark
could not be kept. draw it larger, with fewer, simpler strokes."
— never the raw backend message (an existing test asserts raw
prose stays hidden). The same fallback now sits in compose's
error map (`controls.tsx`). "Not found" and unknown save failures
also stopped saying "try again": the drawing stays on the pad,
and the copy says so.

## Tests

- `src/features/hand/pad-pipeline.test.ts` (new): deterministic
  regression cases for every row above, a winding-hole check for
  folded pool blotches, and the property crawl — 500 seeded random
  plausible drawings (flourishes, random-walk scribbles, pool
  strokes, edge-running strokes, dashes/dots, tiny ticks, pen
  pressure, carried ink load with occasional dips) through the pad
  keep-filter → `buildHandMark` → the real
  `validateHandMarkInput`. All 500 validate. ~3 s.
- `hand-mark-pad.test.tsx`: "hhh" initials now make a keepable
  mark (≤6 stored strokes).
- `hand-mark-dialog.test.tsx`: refusal reasons render as plain
  copy; raw validator prose never reaches the screen.
- `npm run check` exits 0 (typecheck + lint + tokens + 2,265
  tests passed, 362 skipped as usual for DB-gated suites).

## Shots

In `~/projects/stitched-workers/wave8/handmark-fix/`:

- `before-pad-drawn-1280.png`, `before-after-save-1280.png` — the
  bug: pad draws six fast strokes, Keep enabled, save refused.
- `after-pad-drawn-1280.png`, `after-after-save-1280.png` — same
  drawing saves; toast and profile mark.
- `pad-1280-light-drawn.png`, `pad-390-light-drawn.png`,
  `pad-1280-dark-drawn.png`, `pad-390-dark-drawn.png` — the pad at
  1280 and 390, light and dark, with a drawn signature and the
  colophon preview (the saved form) underneath.
- `pad-*-saved.png` — post-save profile with the mark beside the
  pen name, at both widths.
- `kit-hand-1280.png` — design-system gallery after the change:
  fast scrawl, slow name, held-still pool, and one-long-stroke
  flying white all still read as before.

## Files changed

- `src/features/hand/stroke.ts` — stored-form folding, size
  budget, clamp, fallback; behaviour-preserving when already valid.
- `src/features/hand/hand-mark-pad.tsx` — initials cap removal,
  empty-build guard with on-pad hint, budget comment.
- `src/features/hand/hand-mark-dialog.tsx` — why-first error copy.
- `src/features/compose/controls.tsx` — same fallback copy for
  `invalid-hand-mark` (one line).
- Tests: `pad-pipeline.test.ts` (new), `hand-mark-pad.test.tsx`,
  `hand-mark-dialog.test.tsx`.
- `NOTES.md` — this file.
- No token added. Validator (`validate.ts`, sim copy) untouched.
