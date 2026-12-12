# R1 — Keeper: community and privacy designer

My position: a signature here is a bookplate, not an autograph. It identifies a writer only after strangers have finished writing together, and it must never reach into an anonymous stitch. Put it everywhere and people will perform for a hand, copy a hand, or fear being judged by one.

## Q1 — The drawing experience

Not at sign-up, and never required. Offer it once, on demand: after a writer's first knotted thread containing a named stitch, the colophon screen shows one quiet option, "Add your hand mark." It is also under Profile → Your hand mark. Declining is one tap, with no prompt again for 90 days.

The pad is a 360 × 140 px unbleached washi card on the desk, warm black nib, no ruled line and no "Sign here." One plain sentence precedes it: "Anyone who sees this can copy it. Draw your pen name, initials, or a doodle — never your legal signature."

Recording starts on pointerdown. Slow movement thickens the line to 4.5 px; fast movement thins it to 1.2 px. Holding still for 450 ms begins bleed, capped at 800 ms and +2.2 px of halo; lifting starts a 900 ms drying fade from wet gloss to matte. Dragging gives soft nib-on-paper foley, pitch rising slightly with speed; during bleed the scratch muffles. "Undo stroke" and "Start over" are always visible. Drafts stay private until published.

## Q2 — Rendering

Capture Pointer Events, including `getCoalescedEvents()`, using pressure only when the device reports a real value greater than 0; otherwise derive width from velocity (distance ÷ time). Resample every 4 px or 8 ms, smooth with midpoint quadratic curves, then build a variable-width stroke-to-outline polygon on the client. The server receives only the finished outline — never raw points, timing, pressure, or device size. A named signature is identifying by choice; we must not also store a behavioural biometric.

Normalise every mark into a 140 × 42 viewBox: recenter, preserve aspect ratio, clamp stroke-width variance, strip rotation beyond ±2°. Target 1.8–4.5 KB gzipped, hard cap 12 KB and 800 outline points.

Apply one shared SVG filter to every mark: `feTurbulence` (fractalNoise, baseFrequency 0.9, 2 octaves, **fixed seed 7 for all users**) into `feDisplacementMap` at scale 1.8, plus `feGaussianBlur` 0.4 chained into `feComponentTransfer` to feather edges into fibres. A per-user seed would itself be a fingerprint.

Colour is ink only — #2E241B on paper, #E8DCC8 in dark mode. Never the thread's dye colour, already a per-thread identifier. Replay animation runs a fixed 900 ms draw-on with `stroke-dashoffset`, regardless of original drawing speed, so replay leaks no tempo.

## Q3 — Where it appears

In-progress threads: nowhere. No writer sees a signature while a thread is live. During writing, people should respond to dye colours and margin knots, not to a recognisable hand they may imitate, flatter, or avoid.

When a thread is knotted, signatures appear in exactly two places. First, small (18 px tall, right-aligned) at the foot of each **Named** stitch. Second, in the closing colophon on the knot screen: every named contributor's mark in order of first appearance, a row of hands that finished the piece.

Anonymous stitches never show a mark, placeholder, ghost outline, or gap. Their payload contains no `signature_id` and no version hash; the server rejects those fields if a client sends them. Anonymity must be a schema guarantee, not a policy promise.

Nowhere else: not on the kept-day vermilion seal (that means "I kept writing," not "here is who I am"), not in the margin seam, notifications, or invites, and not on share cards unless the sharer ticks an off-by-default "include hand marks" box on that single export.

## Q4 — Whimsy without cringe

Call it a "hand mark," never a signature, and allow three forms: pen name, initials, or a pure doodle — a spiral, a looped knot, three short stitches. Abstract marks are safest and cannot be mistaken for a legal autograph.

One twist only: after the last lift, the stroke's tail extends 10 px and re-renders as a dashed thread tucking into a tiny knot. Writers choose Ink or Thread rendering; Thread plays faint needle ticks instead of nib scratch. The single delightful interaction is the bleed: hold still, ink pools into a small sumi halo and the sound goes dull, then dries matte. No sparkles, no confetti, no DocuSign energy.

## Q5 — Rules

One active hand mark per account; optional forever; maximum 3 published versions per rolling 30 days, with a 7-day cooldown after a change (safety takedowns exempt). Redoing does **not** change history: named stitches in knotted threads keep the version frozen at writing time, so a finished thread cannot be quietly rewritten. Exception: a successful erasure or impersonation report revokes every instance within 24 hours, leaving only the pen name.

Moderation: a new mark is visible only to its author until its first knotted use, and waits in a review queue (automated flagging plus human review, target under 12 hours) before appearing to anyone. Any thread partner can tap a mark to hide it for themselves instantly and report it; 3 reports auto-hide it globally pending review. Grounds: slurs, sexual doodles, another person's name or copied hand, extremist symbols. A held mark shows its author "waiting to be sewn in."

The product must say plainly, at creation and in settings, that a hand mark is decoration, not authentication. It proves nothing and unlocks nothing.

## The moment people will screenshot

A knotted thread's colophon filling in, hand after hand, as the last anonymous knot stays deliberately blank and unsigned.

## What I'd refuse to build

- Signatures on the kept-day seal, invites, notifications, or any anonymous stitch — in any form, including placeholders.
- Retroactive signature replacement across published threads, and any use of a hand mark as identity verification.
- Mandatory or sign-up signatures, and storing raw stroke timing or pressure anywhere.
