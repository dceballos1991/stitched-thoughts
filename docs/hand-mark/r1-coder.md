# Signing your work — the coder

Generative ink, not a raster sticker: capture the gesture, store points, re-render anywhere, crisp at any size. No PNGs, no cursive fonts.

## Q1 — The drawing experience

Not at sign-up — you would dash off a squiggle for a pen name you do not yet care about. The ritual comes on your first Named stitch: a bottom sheet, one washi card (`min(92vw, 400px)` × 176px), faint baseline, pen name small top-left, prompt "Sign as you would a letter." Skip is equally prominent. Re-sign any time from your name.

Full-bleed touch: `touch-action: none`, `setPointerCapture` on `pointerdown`, so a finger leaving the card keeps drawing. Width is velocity — 7px slow, 1.5px fast, smoothed over 60ms. Hold still 450ms and ink pools, 2px to 14px over 900ms, then stops. Drying on lift: 600ms from 80% to full `#1B1712`, like sumi soaking in. Undo is per-stroke (button, two-finger tap, `Ctrl/Cmd-Z`); "Start again" ghosts your signature at 10% so attempt two converses with attempt one. Sound is Web Audio foley only: velocity-mapped filtered noise (bandpass 900–3,500Hz, gain 0–0.10), a paper swell on lift, silence while you think, one 8ms `navigator.vibrate` tick when the blot maxes. `prefers-reduced-motion`: no sheen, no ghost.

## Q2 — Rendering

Capture every `pointermove` and read `getCoalescedEvents()` — otherwise 120Hz ProMotion and styluses get throttled to 60Hz mush. Point = `[x, y, pressure, t]`; real pressure where hardware reports it, velocity-simulated otherwise. Feed `perfect-freehand`'s `getStroke`: `size: 6`, `thinning: 0.68`, `smoothing: 0.45`, `streamline: 0.35`, `simulatePressure` off with real pressure. Thick downstroke, hairline exit, zero bitmaps.

Phone rule: no SVG filters while drawing. `feTurbulence` per `pointermove` melts mid-range Android to 20fps. Live, I render only the bare filled polygon — easily 60fps. On `pointerup` I bake the beauty pass once: `feTurbulence` (`fractalNoise`, `baseFrequency="0.035"`, `numOctaves="2"`, fixed per-signature `seed`), `feDisplacementMap scale="3.2"` for the fibre-pulled edge, then `feGaussianBlur stdDeviation="0.35"` + `feComponentTransfer` alpha slope 1.4 so the core stays dense and edges feather into the paper.

Store raw points, normalised to viewBox `0 0 200 80`, one-decimal quantised, Ramer–Douglas simplified (ε=0.7px), capped at 420 points / 6 strokes: 2–5KB raw, ~0.9KB gzipped, and re-renderable at any size. On page, one cached `<symbol>` per signature (~1.2KB of polygon), reused via `<use>`.

Replay is 850ms of progressive `getStroke` (420 points costs <1ms/frame), blot last, then swap to the filtered bake. Colour is ink, always: `#1B1712` on paper, bone `#ECE4D2` dark. Never thread dye — illegible at 18px, and sumi restraint is the tone.

## Q3 — Where it appears

Rarely — that makes it an honour. Three places only: (1) foot of your *latest* Named stitch in a thread, right-aligned, 72–96px wide, ≤22px tall — earlier stitches by you stay unsigned, so one hand never watermarks a thread five times; (2) the knotted colophon: every Named hand at 120px, draw-ons staggered 140ms, pen name beneath in 11px muted type; (3) your kept-days page, 168px under your pen name. Share cards: 96px, bottom-right.

Never small, cropped, decorative, or beside a stranger's stitch. Tapping a knot still reveals pen name only — a recognisable hand must not become a de-anonymisation clue.

Anonymity is data, not CSS. A stitch payload carries `signature_id` only when signed Named; anonymous stitches ship `null`, and the path is never sent to the client at all — not hidden, blurred, or in a `data-` attribute. The component gets `signed: boolean` from the server; that flag is the entire feature.

## Q4 — Whimsy without cringe

One twist, committed: your signature ends in thread. The last stroke extends 16px into a running stitch — three dashes in your muted dye, trailing off the baseline like the margin seam. The app's own metaphor, drawn by your hand. If you paused, the pooled blot prints behind the ink in your dye at 16% — your personal madder or moss halo, lasting exactly as long as you hesitated. The pad notices how you write; that is the delight.

No hover wiggle or sparkle. The same pad offers a doodle — looped knot, sprout, star — through the identical pipeline, pen name printed beneath. A typed script font would feel like a greetings card; a drawn one never does.

## Q5 — Rules

One active signature per account; redo any time, unlimited, no cooldown — practice is the point. Retroactivity decided: live threads always show your current signature; knotted threads are frozen history. The colophon stores a `signature_version` snapshot (points + seed) at knot time and never changes. Your past self signed that book; I will not rewrite it.

Always optional. Named-without-signature prints your pen name in small caps where the signature sits; sign later and it appears from then on. Never required, never blocking a stitch, and Anonymous is exactly as easy as Named.

Limits: 6 strokes, 8 seconds, 420 points, minimum 24×10px box — a dot is a typo, not a signature (square hanko doodles excepted). We cannot OCR doodles, so a first signature renders privately as `sig_status: pending` until a human reviews its points replay — exactly how moderators will work. One tap reports and instantly hides any signature pending review. The prototype backend is faked, but `pending | approved | hidden` ships in the model from day one.

## The moment people will screenshot

A five-hand thread knots, the seam is tied, and five signatures draw themselves onto the colophon card one by one, like writers signing a guest book.

## What I'd refuse to build

- A DocuSign pad with typed-name script-font fallback, an "Accept" button, and a legal-box border.
- Anything that transmits, styles, or preloads signature data for anonymous stitches — anonymity by CSS is a lie.
- Live `feTurbulence` on every `pointermove`, or signatures stored as PNGs — a demo that dies on a two-year-old phone.
