# Signing your hand — Round 1: whimsy, with discipline

My rule: dipping a nib, not DocuSign. No confetti, no mascots, no cursive font. The delight is material behaving slightly alive under your hand.

## Q1. The drawing experience

Not at sign-up — that is a cold-start chore producing an anxious scribble people regret. You sign after your first **Named** stitch is sent: a quiet card appears once, “That stitch had your name on it. Want it to have your hand as well?” *Sign now* or *Later*. *Later* is real; it returns only after your next knotted thread, then lives in your profile drawer under “Your hand.”

The pad is a washi card, 340 × 110 px (full-width minus 24 px margins on mobile), on the timeline's unbleached paper. Bottom-right sits a 22 px inkwell disc. Tap it and the nib darkens for 180 ms, so the first stroke lands heavier. That dip is the ritual; it takes under a second and people will tap it twice just to watch.

Width is velocity-driven: fast flicks thin to 0.7 px, slow strokes swell to 3.4 px, tapered over each stroke's first and last 12%. Real pen pressure, where reported, overrides velocity. Hold still for **450 ms** and an ink pool blooms — 2 px per 100 ms, capped at 7 px radius — and the scratch stops, because a held nib makes no scratch. Lift, and it stays as a soft blot with a darker core. Each stroke “dries” over 800 ms, 12% darker at first, settling to matte `#2B2118`. Practice strokes fade after 3 seconds unless committed. Undo is per-stroke (Cmd/Ctrl-Z); no Redo button — redoing *is* the redo. Sound is Web Audio only: velocity-gained filtered noise, a soft tick on lift, a thread-pull at the inkwell. No music while signing; D Dorian is for finished threads.

## Q2. Rendering

Capture `getCoalescedEvents()` as `[x, y, t, pressure]`, normalised to a fixed **600 × 180** viewBox. Smooth with Chaikin corner-cutting (two passes), then build a perfect-freehand-style variable-width outline polygon (offset along each point's normal by half its width) and simplify with Ramer–Douglas–Peucker at epsilon 0.75. Live preview is the raw stroked path; on lift, swap in the filled outline.

The bleed filter applies only to the finished signature, cached once — never during drawing:

```svg
<filter id="ink-bleed">
  <feTurbulence type="fractalNoise" baseFrequency="0.04 0.08" numOctaves="3" seed="7" result="n"/>
  <feDisplacementMap in="SourceGraphic" in2="n" scale="2.2"/>
  <feGaussianBlur stdDeviation="0.35" result="soft"/>
  <feComponentTransfer in="soft"><feFuncA type="linear" slope="1.15" intercept="-0.06"/></feComponentTransfer>
</filter>
```

Scale 2.2 feathers edges into fibres without the marker look. Storage is points plus version: 120–250 points, **4–8 KB raw, under 2 KB gzipped**. Draw-on replay: a mask traces the centreline over 900 ms ease-out, then lifts; under `prefers-reduced-motion`, a 150 ms fade. Colour is always ink, never thread dye — `#2B2118` on paper, cream `#EDE3D0` on `#1A1714` dark. Dye lives in the seam; the hand stays a hand.

## Q3. Where it appears

Rarely, and only where a hand belongs. Four places:

1. **End of a Named stitch**: 72 × 22 px, right-aligned under your text, drawing itself on over 600 ms on first view. Once per stitch.
2. **The closing knot, as a colophon**: every Named hand in the thread spirals round the knot at ~48 px wide, earliest stitch palest.
3. **Your profile** (“Your hand”), large, where it can be redone.
4. **Share cards**: bottom-right at 90 × 27 px, beside the vermilion kept-day seal — the seal marks the day, the signature the person.

Never on the seal itself, in the seam margin, or on invites. A signature seen daily becomes a logo, and logos are chores.

Anonymity is absolute: anonymous stitches render through a separate path that never receives the signature, its version id, or your pen name — absent from DOM and payload, not hidden. Tapping their knot still reveals only the dye colour.

## Q4. Whimsy without cringe

Three material surprises. The ink pool: holding still is the only way to blot, and a pool inside a stroke becomes a knot-dot in the line. Most people end with a little loop anyway, so a closed loop under 40 px becomes **your knot mark** — your Named stitches carry it in the seam instead of a plain dye dot. Second, the needle finish: when your last stroke dries, a 3 px dot in your thread dye appears at the lift point, as if thread were pulled through and trimmed. Third, the palimpsest: redoing ghosts the old signature beneath the new at 16% opacity for 7 days, then it goes.

## Q5. Rules

One active signature, unlimited redoes, no cooldown — but **not retroactive**. A knotted thread is finished; its colophon keeps the hand present at closing. Each stitch pins its signature version. Signing is optional forever: unsigned writers appear as dye dot plus pen name in plain ink. Anyone who cannot draw offers any mark — a cross, three dots — or typed pen name in the ordinary UI serif, labelled “mark,” never a fake handwriting font. Limits: 6 strokes, 8 seconds, 15 KB, refusals naming their reason. Moderation is human: Report hides the signature pending review; a confirmed-offensive one is removed and signing revoked, though writing continues, Named or Anonymous. No doodle classifier; I will not pretend one works.

## The moment people will screenshot

The closing knot of a finished thread, ringed by every Named hand that stitched it, each signature drawing itself on in turn as the knot tightens — strangers' hands agreeing something is finished.

## What I'd refuse to build

- A sign-up signature pad, or any legal-pad/DocuSign framing.
- Any trace of the signature — metadata, timing, loop mark — on or near an Anonymous stitch.
- A “type your name, pick a cursive font” mode, and any celebration animation on signing.
