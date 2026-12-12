# Signatures — a sumi calligrapher answers

I grind sumi stick on stone. Ink is water and carbon. Too much water floods washi to grey mush; too little and the brush drags into dry flecks. A slow stroke feeds dark and wide; a fast one starves thin and pale. Digital ink that does not know this is a ribbon with texture pasted on. I can tell in two seconds.

## Q1 — The drawing experience

No boxed pad, dotted line, or blue *Clear*. Sign on demand, never at sign-up: on saving your first Named stitch, a practice slip rises — same unbleached washi, no border or shadow. Foot text: *Sign as you would a letter.*

Your load starts full. Slow down and the brush belly presses in: width grows, centre near-black, and holding still about 600 ms blooms a pool, 3–7 px, feathering along fibres. Lift, and it stays. Past roughly 400 px/s the load drains: line thins, breaks into *flying white* dry flecks. Fast never gives a fat line. That honesty is the pleasure.

It dries before your eyes: darker wet ink for three seconds, then edges lighten first — water leaves from the rim inward. Keep hand tremor; smooth sensor jitter only. A perfect curve is a font.

Redo is tearing the slip. No undo, no eraser — you cannot un-pour ink. Tear freely in practice; the vermilion *Keep this hand* seal commits it. Cap 12 seconds, 1,200 points. Sound: brush whisper on rough paper over faint ink stone. No nib squeak.

## Q2 — Rendering

Capture `pointerdown/move/up` with coalesced events and `setPointerCapture`. Use pressure only where hardware truly gives it; elsewhere derive it from speed and dwell — slow *is* pressure, because the brush belly is in the sheet.

Outline the stroke; never fake it with a round-capped path. Offset the centreline by half-width from speed, pressure and load: 0.7 px minimum, 13 px maximum, tapering over first and last 80 ms. Strokes enter from nothing, leave by starving. Simplify (Ramer–Douglas–Peucker, epsilon 0.4 px) to 250–400 points, 6–9 KB path, under 2 KB gzipped. Store timed points too, delta-encoded, for replay. No PNG — a raster is a photograph of ink.

Feathering: two cheap steps, once, on completion, never live. Static filter: `feTurbulence baseFrequency="0.9 0.18" numOctaves="2" seed="7"` into `feDisplacementMap scale="1.8"` — the edge grabs along the fibre. Beneath, a copy at `feGaussianBlur stdDeviation="0.5"` pulled back by `feComponentTransfer` (`0 0.35`), 16% opacity: water wicked sideways. Stronger is Photoshop fur. Cache in `<defs>`, `<use>` everywhere.

Replay by scrubbing a clip rectangle along timed points, minimum 700 ms, then three-second edge-drying. Colour warm black `#1B1713` on paper always; in dark mode the slip stays a lit sheet, never inverted to white, never tinted with dye. Dye is thread; ink is the hand.

## Q3 — Where it appears

A signature goes on a letter once, at the end. So it appears in exactly three places: large, about 160 px, on your desk page; at the foot of a knotted thread you signed Named in, in the colophon of all hands in order of last stitch; and small on share cards. Tapping a knot on a finished thread shows it beside your pen name. That is everywhere enough.

Not on every Named stitch. The seam is the reading rhythm; a stamp per sentence is a receipt, not a letter, and turns the margin into an autograph wall.

Anonymity is absolute and silent: no signature, ghost, smaller mark, or measurable gap. Nothing anonymous is ever retroactively signed, however often you redo your hand.

## Q4 — Whimsy without cringe

The whimsy is ink behaving like ink. Hold still and you blot — a pool at the stroke’s start, exactly where a calligrapher begins. Write fast and starved and the hand honestly goes ragged and pale, then recovers as you slow to re-feed the brush. Nobody is told to slow down. They do it for the last letters.

Two twists, both material. In the colophon each hand writes itself, then one seam draws beneath all of them, knot by knot in the six dyes — signatures become the foot of the seam. After 30 kept days, a drawn mark may sit beside the signature in a 32 px square: initial, asterisk, three strokes. Not a hanko; a hanko is stamped, yours is drawn.

No sparkle, no quill icon, no script typeface labelled *signature*. Real hands are messy. Let them be.

## Q5 — Rules

One active signature per account, optional forever. Without one, your pen name stands in type at the colophon — an honourable way to sign a letter, and writing Named never requires a hand.

Redo anytime: a new letter, not a revision. Open threads show your current hand. Knotted threads are closed — they keep the hand as it stood when the knot was tied. You do not rewrite who closed that thread. Your desk page dates each hand, like a dated sheet.

Draw any strokes — cursive, kanji, Arabic, invented scribble. Strokes only: no uploads, no traced photos, 12 seconds maximum. Hands are only broadly visible on profiles and colophons, so moderate on report: remove, lock redo 30 days on a second offence. Anonymous stitches have nothing to moderate. That is their point.

## The moment people will screenshot

A knotted thread closing — six strangers’ hands writing themselves in turn above the seam, the last stroke starving into dry flecks, the whole foot of the page drying lighter at the edges as you watch.

## What I’d refuse to build

- A DocuSign-style pad, dotted baseline, *Clear* button, or a typed name in a script font passed off as a signature.
- Texture added after the fact: fur brushes, splatter stamps, bleed that ignores speed and load.
- Retroactive signatures — altering a knotted colophon, or letting any later hand appear near an anonymous stitch.
