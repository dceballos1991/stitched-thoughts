# R2 — Coder: generative ink, fenced by better ideas

Keep my core: capture the gesture, store points, re-render anywhere, crisp and cheap on phones. Others beat me on privacy, versioning, ink behaviour, and access.

## Concessions

- **Keeper, privacy:** no raw pressure, timestamps, or device data server-side — only quantised `[x, y, width]` in 200×80, replay paced from arc length at a fixed 900ms. I adopt his “anyone who sees this can copy it; never your legal signature” warning, hide-on-report for the reporter, and share cards only by per-export opt-in. Erasure overrides frozen history: all instances revoked within 24h.
- **Minimal, versioning:** per-stitch pinning replaces my live-thread current hand. Each Named stitch stores its `signature_version_id` when posted; the colophon uses the final Named version; redo is never retroactive. Anonymous payloads carry `null`.
- **Calligrapher, ink load:** past ~400px/s strokes starve to flying-white flecks (width and alpha in the outline, not texture); slow strokes press wide; drying lightens rim-first. I also take his seam drawn beneath colophon hands, knot by knot in the six dyes.
- **Whimsy, ritual and access:** the inkwell dip (first stroke darker for 180ms) and palimpsest ghost at 16% inside the editor only, never published. Writers who cannot draw get their pen name typed in the ordinary UI serif, labelled “mark” — never a fake script hand.

## Rebuttals

**1. Against Keeper's outline-only storage.** A polygon frozen at one size scales its taper proportionally: a hairline exit becomes a different hand at 72px stitch size and 168px profile size. Stored widths regenerate correctly in viewBox units at any size and keep the blot where the writer paused. Strip pressure, timing, and device metadata — the biography — but the published shape is the point of a Named mark. Fixed seed 7 for all also repeats identical fibre displacement across six colophon hands; deriving seed from the quantised points adds no entropy beyond that shape.

**2. Against Minimal's dye colophon.** Dye is per-thread: the same writer is indigo here, moss elsewhere, so dye fragments hand identity. Thin madder, ochre, and plum at 88px are also the faintest marks on washi, and colour already lives in the seam knots. Ink for hands; dyes in the seam beneath, plus dye only in the thread tail.

**3. Against Whimsy's loop-as-seam-mark.** A closed loop under 40px is ordinary `e`, `a`, `o` handwriting, so detection is arbitrary — and the seam thumbnail becomes a recognisable hand glyph repeated down the reading margin. The seam is app-drawn order and dye; Named authorship is already revealed by pen name on tap. Keep loops inside the signature, where they were drawn on purpose, and no hand geometry exists to leak toward anonymity.

## Final ballot

- **Q1:** Never at sign-up; offered after the first Named stitch and in Profile → Your hand. Full-bleed washi card, `touch-action: none`, `setPointerCapture`, coalesced events; width 1.5–7px by velocity (real pressure overrides), stillness 450ms pools ink, fast strokes go flying-white, optional inkwell dip, per-stroke undo; velocity noise foley only.
- **Q2:** Store quantised `[x, y, width]`, 200×80, Ramer–Douglas ε=0.7, ≤420 points/6 strokes (~0.9KB gzipped). Live: bare perfect-freehand polygon; on save, bake once (userSpace feTurbulence → displacement 3.2 → blur 0.35 → component-transfer), cache `<symbol>`/`<use>`. 850ms replay, reduced-motion fade; ink `#1B1712`, bone dark, pad stays paper-lit.
- **Q3:** Foot of each Named stitch (≤88×24px, pinned version); knotted colophon of all Named hands in ink over the dye seam; private profile specimen; share card by opt-in only. Never anonymous (payload `null`), on the kept-day seal, seam, invites, or notifications.
- **Q4:** Call it a “hand mark”. Whimsy is material: inkwell dip, hold-to-pool blot, last stroke trailing into a dashed dye thread tuck. Any drawn mark uses the same pipeline; typed serif “mark” fallback for access. No script fonts, sparkle, stamps, or seam glyphs.
- **Q5:** One active, optional forever, unlimited redraws. Versions pinned per stitch and colophon, never retroactive except erasure/report revocation within 24h. New marks private pending approval; report hides instantly; second offence locks publishing 30 days. Limits: 6 strokes, 8 seconds, minimum box.
