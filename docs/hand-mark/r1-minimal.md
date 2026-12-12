# Signatures — the minimalist position

One signature per person, shown in two public places, drawn once and left alone. If it appears everywhere, it means authorship nowhere in particular.

## Q1. The drawing experience

Never at sign-up. Blocking a first 100 words with a DocuSign pad is the worst possible ritual. The invitation appears only after your first thread is knotted, or on demand from the profile specimen (Q3). Signing is optional forever; a Named stitch without one shows the pen name only.

The pad has no box, no ruled line, no X. It is the washi paper itself, edge to edge. Tap **Sign this stitch**, draw with finger, mouse, or stylus — up to 5 strokes, 12 seconds of ink — then preview at actual size, 120px wide, and choose **Save hand** or **Redraw**. One **Undo stroke** button; no history palette.

Feel: width follows speed, 1.1px fast to 4.6px slow at a 360px reference. Holding still 550ms starts a bleed pool swelling the stroke by at most 3px, capped at 1.4s. Wobble is preserved (0.6px smoothing tolerance, no auto-straightening). No drying shine on the saved version.

Sound is nib on washi only: looped filtered noise via Web Audio, gain tied to pointer velocity, starting and stopping with the stroke. No D Dorian note, no sealing thump. It obeys the existing sound toggle.

## Q2. Rendering

Capture `pointerdown/move/up` using `getCoalescedEvents()`, plus `pressure` and `tilt` where available, timestamps from `performance.now()`. Resample to minimum 1.5-unit spacing, cap 350 points per stroke. Store normalized 0–1000 coordinates as quantized integers — `[[x, y, width, dt], ...]`, max 5 strokes, roughly 4–7KB gzipped per `signature_versions` row.

Render with midpoint-quadratic smoothing, then stroke-to-outline as variable-width polygons (`perfect-freehand`: thinning 0.6, smoothing 0.5, streamline 0.35). One static SVG `<path>` per version, reused via `<use>`. A single shared filter defined once in hidden defs: `feTurbulence` (`baseFrequency="0.035 0.08"`, `numOctaves="2"`, `seed="11"`) → `feDisplacementMap` (scale 1.6) → `feGaussianBlur` (0.3) → `feComponentTransfer` alpha contrast. Bleed is baked into outline width, never a live blur.

Animation: draw-on replay only on save and at the colophon (Q3), proportional to original stroke time, capped 1,400ms, centreline `stroke-dasharray` crossfading to the static outline. Everywhere else, a 150ms fade and stillness. Dark mode: `#e9dfcd` ink on `#171310` via `currentColor`. Colour rule: sumi ink everywhere public, except the colophon, where each hand uses its thread dye.

## Q3. Where it appears

Exactly two public places.

**1. End of a Named stitch you signed.** Below the text, right-aligned, max 112×26px, 8px gap, once per stitch. Its one job: *I wrote this bit, on purpose.*

**2. The closing knot, as a colophon.** When a thread knots, Named contributors' hands appear in order of first Named appearance, ~88px wide, each in its own dye. Anonymous stitches contribute an empty gap — spacing only, no silhouette or greyed placeholder. In the thread itself, an anonymous stitch shows nothing traceable.

A third, private place: your profile specimen at 160px, for managing and redoing it. Not a feed anyone else reads.

Nowhere else: not the thread list, header, or avatar slot; not in the tap-a-knot reveal (pen name plus dye dot suffices); not on the vermilion kept-day seal (two marks competing is zero marks); not on share cards, invites, or notifications. Share cards keep the abstract seam and dyes — a signature exported out of context is a logo.

Too often: more than once per stitch and once per thread. In a 12-stitch thread, "everywhere" repeats the identical mark 12 times and makes wallpaper of it.

Anonymity is structural: an anonymous stitch stores `signature_version_id = null` server-side even if the account has a signature; the client payload contains no strokes, version ID, or hash, and nothing goes to analytics. Stitches are immutable once posted, so it can never be added later.

## Q4. Whimsy without cringe

The whimsy is material, not effects. At the colophon each hand draws on with an 180ms stagger, as if each writer inks their knot before the thread is tied off. And bleed rewards stillness: hold your pen half a second and ink gathers where you waited. That is the whole trick — tactile, quiet, and impossible to fake with a button.

No doodle editor, stamp library, ink-colour picker, gold foil, or bounce. A cross, initial, or squiggle you actually use is a fine signature, being made of the same strokes. There is no separate "doodle mode."

## Q5. Rules

One active signature per account, as versioned rows. Optional forever: writing, posting, and Named credit all work without one.

Redo at most once per 30 days, confirmed with: *new signature, new stitches only.* Never retroactive. Each stitch keeps the `signature_version_id` it was posted with; a knotted thread never changes. A colophon uses the version on that writer's final Named stitch in the thread, so a mid-thread redo cannot rewrite the knot. All versions are retained (~5KB each) so old stitches render as posted. Changing pen name does not touch the signature.

Limits: 5 strokes, 12 seconds total ink, bounding box at least 40×8 normalized units — a tap is rejected as accidental. Pressure never required.

Moderation, honestly scoped: no OCR or classifier in this faked-backend prototype, and handwriting would defeat one anyway. A report sets `signature_hidden = true` pending review, falling back to pen name alone. A second confirmed offence locks redo for 90 days.

## The moment people will screenshot

A knotted thread's colophon, five hands drawing themselves onto the closing knot in indigo, madder, moss, ochre, and plum, with one honest blank where an anonymous writer chose not to sign.

## What I'd refuse to build

1. An "everywhere" mode — signatures on every list, header, share card, and notification.
2. Ink-colour pickers, doodle/stamp libraries, foil and hanko effect packs.
3. Retroactive re-signing, and any signing that makes an anonymous stitch linkable.
