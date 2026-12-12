# Sound — "the desk and the room" (decided 2026-12-11)

Founder brief: whimsical, never corny or cringe; writing sounds like pen on paper; notifications; background music.
Source: three Muse persona proposals in `docs/sound/` (foley artist, cozy-game audio designer, ambient composer). Opus decisions below are binding; the proposals hold the detailed recipes.

## Principles
1. **Everything is on the desk.** Interaction sounds are tactile objects (nib, paper, thread, wood, cloth, ribbon, stamp) — use the **foley** recipes (`docs/sound/foley-proposal.md`) as the base for every event.
2. **One room, one key.** Any *pitched* component of any sound is tuned to **D Dorian** (D E F G A B C) — every oscillator in every recipe is snapped to the nearest Dorian note at play time, thumps included — and everything shares ONE synthetic convolver room (composer's rule). UI sends are nearly dry (typing ~2%, seal and knot get the room).
3. **Earned, not constant** (game designer): big moments are rare — seal (once per kept day), knot, auto-knot. Everything repeated (typing, hover) is tiny, randomized every play (pitch/filter/decay/gain/pan), rate-limited and coalesced; never louder when faster.
4. **Silence is a mix element.** Nothing plays before a user gesture, in hidden tabs, for programmatic/background changes, or when the screen already explains an error.
5. Banned: gongs, singing bowls, shakuhachi/koto pastiche, wind chimes, UI dings, 8-bit, boings, spa rain.

## Signature moments
- **The seal** — first stitch of a day keeps it: dry wooden hanko thump + late fibre tear (foley "Vermilion Seal Stamp"), with a short bloom in the room. Once per day.
- **Knots hum** — hovering/focusing a knot plays the foley fingertip brush plus a very quiet felt-soft pluck whose pitch is that writer's thread colour: thread-1..6 → D4 F4 A4 C5 E5 G5 (D Dorian, a stacked "add9/11" so any order sounds consonant). Running a cursor down a seam plays the thread's melody. 800 ms suppression per knot; none while scrolling; none on touch scroll.
- **Knot** (manual/auto): foley "Double Knot Tighten" + a soft low D2/A2 body; auto-knot adds one high pluck.

## Event map (names are the API: `play("<name>")`)
| name | event | base |
|---|---|---|
| `type.letter` / `type.space` / `type.punct` / `type.newline` / `type.erase` | composer keystrokes | foley Nib Scratch / Wooden Spacebar Thud / Nib Tick / Carriage Glide / Eraser Drag |
| `type.limit` | word limit reached | Spool End Block (once per approach) |
| `stitch.publish` | stitch published | Thread Pull Through Linen |
| `thread.open` | new thread opened | Fresh Sheet Lift |
| `thread.knot` / `thread.autoknot` | knot | Double Knot Tighten / Spool Full Knot (+ pitched body as above) |
| `day.seal` | first stitch of the day | Vermilion Seal Stamp (plays after stitch.publish, +350 ms) |
| `knot.hover` | reveal a stitch | fingertip brush + thread pitch (opts: `{ thread: 1..6 }`) |
| `strand.draw` | the strand map draws itself on a branched thread page | pen scratch + twig rustle, noise only, once per page open; silent under reduced motion or with sound off |
| `nav.tab` | tab switch | Paper Card Slide |
| `sheet.open` / `sheet.close` | dialog/drawer | Wooden Drawer Slide / Drawer Soft Close |
| `menu.open` / `menu.close` | menu opened/closed by press or deliberate dismissal (wave 2 W2, the `src/ui` Menu wrapper) | Paper Flick Open / Settle — the sheet foley, lighter |
| `popover.open` / `popover.close` | popover opened/closed by press or deliberate dismissal (W2, the Popover wrapper) | Paper Lift / Settle |
| `toggle.on` / `toggle.off` | toggle pressed on/off (W2, the Toggle/ToggleGroup wrappers; `sound={false}` opts out where a semantic sound already plays) | Desk Switch Click, quieter |
| `keep.on` / `keep.off` | bookmark | Ribbon Pin In / Out |
| `follow.on` / `follow.off` | follow | Thread Tie On / Untie |
| `invite.send` | invite sent | Envelope Slide and Seal Flap |
| `share` | share confirmed | Sheet Handed Over |
| `notify.stitched` / `notify.invited` / `notify.knotted` | notification arrives | Thread Tug / Peg Tap / Distant Knot Tighten (coalesce 5 s: one tug per window, whatever arrived; silent if that thread is on screen) |
| `seed.reveal` | today's seed first shown that day | Folded Seed Slip |
| `spool.empty` | words run out | Empty Spool Rattle |
| `error` | blocked action w/o on-screen explanation | Cloth Snag |
| `signin` | interactive sign in | Wooden Key Turn |
| `sound.on` / `sound.off` | toggling sound | Desk Switch Click |
| `hand.dip` | inkwell tap on the hand pad | soft liquid blip: sine glide 900→600 Hz with lowpassed noise, very quiet |
| `hand.pool` | ink pooling while the brush is held still | low filtered swell, ~0.8 s, barely there |
| `hand.lift` | brush leaving the paper | short soft swish down in brightness, 80 ms |
| `hand.brush` (voice, not a one-shot) | drawing a hand mark | continuous wet brush on dry paper: `startVoice("hand.brush")` → `{ update({ speed, pressure, load }), stop() }`; bandpass noise opening with speed, wet lowpass, pressure drag body, dry-brush crackle as load falls; dry, centred, ceiling ≈ −26 dBFS, silent when still, at most one voice |

## Music — "Dorian Room" (composer proposal, as written)
Generative, never looped: D pedal (crossfading to A over minutes), soft FM middle voice, sine high voice; Markov walk over D Dorian colours (Dm add9, G6, Am7, Csus2); 1.2–3 notes/min with long silences; 10+ minute evolution; shared room. Reacts by withdrawing: ducks −7 dB and darkens while typing (release 1.4 s after last key), −3 dB under dialogs, a thread you're in gets knotted → F leaves the field for 45 s and a single B4 sounds. Hidden tab: suspend. Fades in 2.5 s.
**Music is opt-in** (it plays only when the user turns it on — "like a guest").

## Mix (bus levels are tokens in `src/styles/sound-tokens.ts`)
Master → limiter (−1 dBTP). UI bus −18 dBFS; typing ≤ −14 dB re bus; seal ≤ −6 dB re bus. Music bus 8–12 dB under UI peaks. One foreground event at a time by priority (seal > knot > publish > notification > hover); repeats within 80 ms coalesce. Mono-safe, no hard pans.

## Controls
A header bell opens a menu of three choices — **no sound.**, **sound effects.**, **sound and music.** — with a check on the current one, mapped to the `off` / `sounds` / `music` setting persisted per account in localStorage (`st-sound`) — this is a real product setting, not simulator code. The bell itself shows the state (muted stroke, plain bell, bell with a sound arc). Default: **off** (D-18), music off unless chosen; the AudioContext starts on the first user gesture, and no context is built at all while sound is off. `prefers-reduced-motion` → no hover sounds (focus only).

`error` plays on blocked actions the UI layer owns (failed copy, share, image, hand-mark save, a mark that cannot be made from the typed initials); features play it the same way for their own unexplained blocks. Plain dialog inputs get the same nib sounds as the composer (the ui Input owns them). Silence is a decision for hand-pad undo / start over and seed hide/show — no token exists for those, and none is invented.

Wave 2 (W1/W2): the header control is the chime with a short state label ("sound off." / "sound." / "music.") in the bar itself, signed in or out — never inside the account menu — swaying once, gently, before the first choice is made. Every menu, popover, drawer/sheet, tab strip and toggle sounds its own press/dismissal transition from its `src/ui` wrapper (hover opens, background dismissals, imperative writes and programmatic changes stay silent, and the setting gates all of it). HoverCard and Tooltip stay silent: they open on hover, and hover is already earned sound.
