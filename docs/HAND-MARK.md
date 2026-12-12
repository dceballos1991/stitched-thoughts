# Hand marks (signatures) — decided 2026-12-11

Founder idea: authors sign their work by drawing with touch/mouse; SVG ink; holding still bleeds ink; whimsical, not DocuSign; maybe sign once and it's used everywhere; redo anytime.
Source: 5-persona Muse debate, two rounds (`docs/hand-mark/`). Opus decisions below are binding.

## What it is
A **hand mark**: your pen name, initials or a doodle drawn in ink. One active mark per account, optional forever, redo anytime (unlimited). Never at sign-up, never required.
Offered once, gently, right after your first **named** stitch ("sign your work? you can make a hand mark — it appears when people look closer."), and always available on /me ("your hand").

## The pad (the ritual)
- Borderless washi slip (paper-raised + texture), ~ 3:1, previewed at colophon size beneath.
- **Dip first**: tap the small inkwell to load the nib (first stroke is darkest); ink runs out over a stroke: width/darkness fall with distance since the dip.
- **Velocity**: slow = wide and dark, fast = thin and starved ("flying white"); real pressure overrides when the device reports it.
- **Hold still ~450 ms** → ink pools into a capped, feathered blot that grows slightly for ~1 s.
- **Lift** → edges dry first (a quick lighten from rim inward, ~600 ms).
- Undo last stroke · start over · use this mark. Limits: ≤ 6 strokes, ≤ 8 s of drawing, minimum size. Wobble is kept — no smoothing beyond what removes jitter.
- **Keyboard mode** (a11y#3): focus the pad; arrow keys move the nib (Shift for small steps), Space lays ink or lifts it, Enter lifts the stroke — all on the same stroke pipeline, limits, and brush voice as the pointer. A ring shows the nib while the pad is focused.
- **Type your initials** (a11y#3): a text field under the pad renders one to three letters in one fixed brush hand through the same pipeline (slow strokes, fresh dip per letter), ready to adjust with undo or use as-is. The dialog description names both alternatives.
- Sound: a continuous wet-brush voice while drawing (speed, pressure and ink load shaped; silence when still), a dip blip at the inkwell, a soft bloom when it pools, a quiet swish on lift (docs/SOUND.md).

## Rendering
Capture coalesced pointer events → variable-width outline polygon (stroke-to-outline, no deps) → store a normalised, quantised outline (~2–5 KB). While drawing: bare polygons (fast). On save: bake ONE fixed-seed filter (feTurbulence → feDisplacementMap → slight blur → component transfer) into a cached `<symbol>`; reuse via `<use>`. Always warm black ink (`text-ink`), never dye colours; dark mode = bone ink. Appears with a 900 ms draw-on replay (reduced motion: fade).

## Where it appears
1. **Colophon** (the screenshot moment): when a thread is knotted, under its closing knot, the named hands' marks in order of first appearance (each the version pinned at that writer's last named stitch in the thread), small, ink only. Anonymous writers contribute nothing — no gap, no ghost.
2. **Profile** (/w/<pen name> and /me): large specimen.
3. **Stitch note**: tapping the knot of a NAMED stitch shows that stitch's pinned mark beside the byline, drawing itself in.
4. **Share card**: optional checkbox "include hand marks" (off by default).
Never: anonymous stitches (no mark, id, hash or payload field), seam, seal, feeds, notifications, invites.

## Rules
Each stitch pins the mark version current when it was written; redo never changes the past (knotted colophons frozen). Deleting your mark removes it everywhere going forward and from your profile (past stitches keep nothing — deletion is the one retroactive action). Report on a mark hides it for you immediately (moderation queue = backend later).
