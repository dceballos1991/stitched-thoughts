# Foley Proposal — Everything Is on the Desk

I foil paper, ink, thread, wood and cloth for film, close-miked until a page turn sounds like weather. This desk therefore has no bells, chimes or bleeps. Every interface sound is a booth action synthesized live in Web Audio: a nib dragging, thread pulled through linen, a stamp landing dry on washi. If I could not record it here, it does not ship.

Conventions: UI bus = −18 dBFS (0 dB here); all gains are relative to it. N = looped white-noise buffer, never raw. In recipes A>B means A feeds B; filters are BiquadFilter types, frequencies in Hz, Q after /, envelopes in ms. Randomization is per play, via Math.random(), so no take repeats.

## Event sounds

**Nib Scratch (letters).** (a) Nib worrying ink into washi fibres. (b) `N>bandpass1900–3400Hz/Q1.3>gainEnv(atk2ms/dec50ms)+sine240Hz/dec25ms@-6dB;gain-16dB-re-bus` Random:centre±15%,dec±20%,gain±1.5dB,pan±0.08. (c) Suppress above 8 keys/s except pitch variation; never louder when fast; silent if unfocused.

**Wooden Spacebar Thud (space).** (a) Thumb hitting a desk drawer's wooden bottom. (b) `N>lowpass420Hz/Q0.8>gainEnv(atk3ms/dec90ms)+sine160→95Hz/70ms;gain-13dB-re-bus` Random:cutoff±12%,end±10Hz,dec±15%,pan±0.05. (c) Not on held-space autorepeat; coalesce repeats within 120ms.

**Nib Tick (punctuation).** (a) Nib catching a fibre, then freeing itself. (b) `N>bandpass3200–4800Hz/Q2.2>gainEnv(atk1ms/dec28ms);gain-18dB-re-bus` Random:centre±18%,dec±25%,gain±2dB,pan±0.12. (c) Never louder than letters; suppressed in bursts over 10 keys/s.

**Carriage Glide (newline).** (a) Paper carriage sliding home, next line waiting. (b) `N>bandpass900→2400Hz/Q1.6/140ms>gainEnv(atk20ms/rel160ms)+highpass3000Hz/Q1.0/dec20ms;gain-15dB-re-bus` Random:sweep±10%,dur±20ms,gain±1.5dB. (c) Not on autorepeat; one glide per deliberate press.

**Eraser Drag (backspace).** (a) Soft eraser pulling ink backward out. (b) `N>bandpass700–1400Hz/Q1.1>gainEnv(atk8ms/dec130ms);gain-17dB-re-bus` Random:centre±20%,dec±20%,gain±2dB. (c) Maximum one drag per 250ms during autorepeat.

**Spool End Block (word limit reached).** (a) Thread running out against a felt-covered stop. (b) `N>lowpass300Hz/Q1.2>gainEnv(atk4ms/dec110ms)+sine110Hz/dec80ms;gain-12dB-re-bus` Random:cutoff±10%,dec±15%,gain±1dB. (c) Once per approach; not again until count falls 5+ words.

**Thread Pull Through Linen (publish a stitch).** (a) One stitch drawn tight and settling in cloth. (b) `N>bandpass600→1800Hz/Q1.4/220ms>gainEnv(atk30ms/dec240ms)+sine520→430Hz/200ms@-8dB;gain-11dB-re-bus` Random:sweep±12%,creak±40Hz,gain±1.5dB,pan=reading-direction. (c) Only on confirmed local publish, not silent background sync.

**Fresh Sheet Lift (open a new thread).** (a) New sheet peeled off a washi pad. (b) `N>highpass1200Hz/Q0.7>gainEnv(atk60ms/dec380ms)+bandpass2100Hz/Q2.0-mid-glide;gain-14dB-re-bus` Random:resonance±15%,dur±60ms,gain±1.5dB. (c) Not during rapid tab cycling; 400ms minimum between lifts.

**Double Knot Tighten (knot a thread, manual).** (a) Thread pulled twice, snugged by fingertips. (b) `2x[N>bandpass800/1100Hz/Q1.5>gainEnv(atk10ms/dec90ms),spaced140ms]+lowpass250Hz/dec120ms;gain-10dB-re-bus` Random:spacing±30ms,centres±12%,gain±1dB. (c) 600ms lockout; not on accidental double-taps.

**Spool Full Knot (knot auto when full).** (a) Last loop cinching itself as spool fills. (b) `bandpass500→1500Hz/Q1.3/300ms-pull>manual-double-knot+lowpass200Hz-thump;gain-10dB-re-bus` Random:sweep±10%,spacing±25ms,gain±1dB. (c) One knot sound only, however triggered; never stacked on manual.

**Vermilion Seal Stamp (first stitch of day, kept day).** (a) Wooden hanko down dry on fibre, once, for keeping. (b) `N>lowpass1800Hz/Q0.9>gainEnv(atk2ms/dec140ms)+sine180→70Hz/160ms+bandpass900Hz/Q3.0/dec220ms@+30ms;gain-6dB-re-bus` Random:end±8Hz,tear±10%,gain±0.8dB only. (c) Once per kept day, first publish only; never replayed that day.

**Knot Fingertip Brush (hover/focus a knot, reveal).** (a) Fingertip brushing a finished knot to lift it. (b) `N>bandpass2600Hz/Q1.8>gainEnv(atk15ms/dec70ms);gain-22dB-re-bus` Random:centre±20%,dec±20%,gain±2dB,pan=pointer-side. (c) Focus-entry only; 800ms suppression per knot; none while scrolling.

**Paper Card Slide (tab switch).** (a) Index card sliding aside to reveal another. (b) `N>bandpass1000–2000Hz/Q1.0>gainEnv(atk10ms/dec110ms)+lowpass300Hz-settle@90ms;gain-15dB-re-bus` Random:centre±15%,dec±20%,gain±1.5dB. (c) Coalesce switches within 250ms; not on keyboard-cycling sprees.

**Wooden Drawer Slide (dialog/drawer open).** (a) Shallow wooden drawer easing out on runners. (b) `N>bandpass400–900Hz/Q1.2>gainEnv(atk40ms/dec260ms)+lowpass220Hz-stop@220ms/dec60ms;gain-13dB-re-bus` Random:centre±10%,dur±40ms,gain±1dB. (c) Not when already open, nor for programmatic opens.

**Drawer Soft Close (dialog/drawer close).** (a) Same drawer pushed home, felt meeting wood. (b) `N>bandpass900→400Hz/Q1.2/180ms>gainEnv(dec180ms)+lowpass200Hz/dec90ms;gain-12dB-re-bus` Random:sweep±10%,thump±1dB,pan±0.05. (c) Not on untargeted backdrop dismissals; 300ms lockout after opening.

**Ribbon Pin In (keep on).** (a) Ribbon marker pinned into the page margin. (b) `N>bandpass2800Hz/Q2.4>gainEnv(atk2ms/dec45ms)+sine660Hz/dec60ms;gain-14dB-re-bus` Random:centre±15%,pluck±30Hz,gain±1.5dB. (c) 500ms lockout against rapid keep toggling.

**Ribbon Pin Out (keep off).** (a) Pin drawn out, cloth releasing its grip. (b) `sine660→520Hz/70ms+N>bandpass2400Hz/Q2.0>gainEnv(dec60ms);gain-15dB-re-bus` Random:pitch±5%,dec±20%,gain±1.5dB. (c) Suppress if untoggling within 500ms; pair counts as one intention.

**Thread Tie On (follow).** (a) Your thread looped once around a desk peg. (b) `N>bandpass700→1300Hz/Q1.4/160ms>gainEnv+highpass2500Hz/dec30ms-tick;gain-13dB-re-bus` Random:sweep±12%,gain±1.5dB,pan±0.08. (c) Not for bulk follows; one tie per deliberate follow.

**Thread Untie (unfollow).** (a) Loop slipped off peg, cord relaxing slack. (b) `N>bandpass1300→650Hz/Q1.3/180ms>gainEnv(dec200ms-tail);gain-15dB-re-bus` Random:sweep±12%,dec±20%,gain±1.5dB. (c) Not when unfollow is side-effect of blocking or removal.

**Envelope Slide and Seal Flap (invite sent).** (a) Envelope slid across desk, flap pressed down. (b) `N>bandpass1200Hz/Q1.1>gainEnv(atk20ms/dec200ms)+lowpass700Hz/Q1.0@180ms/dec90ms;gain-12dB-re-bus` Random:slide±15%,flap±30ms,gain±1.5dB. (c) One envelope per sending action, not per recipient.

**Sheet Handed Over (share).** (a) Finished sheet slid to the desk's far side. (b) `N>highpass900Hz/Q0.8>gainEnv(atk30ms/dec300ms)+bandpass1800Hz/Q1.6-mid-slide;gain-13dB-re-bus` Random:resonance±15%,dur±50ms,gain±1.5dB,pan=share-direction. (c) Only on confirmed share; never for merely opening share sheet.

**Thread Tug (notification: someone stitched your thread).** (a) Gentle tug on a thread tied to you. (b) `sine440→415Hz/120ms@-6dB+N>bandpass1600Hz/Q1.8>gainEnv(atk4ms/dec130ms);gain-14dB-re-bus` Random:pluck±25Hz,centre±12%,gain±1.5dB. (c) Coalesce within 5s; silent while reading that thread.

**Peg Tap (notification: you were invited).** (a) Fingertip tapping a wooden peg for attention. (b) `sine320Hz/dec70ms+N>bandpass2400Hz/Q2.0>gainEnv(dec50ms);gain-13dB-re-bus` Random:knock±20Hz,centre±15%,gain±1.5dB. (c) One sound per notification batch; priority stitch > knotted > invited.

**Distant Knot Tighten (notification: thread you're in knotted).** (a) Your loose thread snugging down across the desk. (b) `2x[N>bandpass750/1000Hz/Q1.2>gainEnv(dec120ms),spaced160ms]+lowpass220Hz/dec100ms;gain-13dB-re-bus` Random:centres±10%,spacing±30ms,gain±1dB. (c) Not if you knotted it, nor while that thread is on screen.

**Folded Seed Slip (today's seed revealed).** (a) Folded slip snapped open showing one word. (b) `N>highpass1500Hz/Q0.9>gainEnv(atk3ms/dec60ms)+bandpass1000→2200Hz/Q1.7/180ms;gain-12dB-re-bus` Random:crease±15%,sweep±10%,gain±1.5dB. (c) Once per day on reveal; not on mere re-display.

**Empty Spool Rattle (spool empty).** (a) Threadless wooden spool rolled once, knocking. (b) `3knocks[sine240Hz/dec45ms+N>bandpass2000Hz/Q2.2/dec35ms]@0/110/260ms,gains-12/-15/-18dB-re-bus` Random:spacing±25ms,knock±15Hz,gain±1.5dB. (c) Once as 100 words run out; never repeated per further keystroke.

**Cloth Snag (error/blocked action).** (a) Thread catching in linen, refusing passage. (b) `N>bandpass500Hz/Q2.8>gainEnv(atk6ms/hold90ms/rel80ms)+sine300→240Hz;gain-12dB-re-bus` Random:centre±12%,hold±30ms,gain±1dB. (c) Maximum once per 800ms; not when screen text already explains error.

**Wooden Key Turn (sign in).** (a) Small wooden key turning in a desk lock. (b) `2clicks[N>bandpass1800Hz/Q1.6>gainEnv(atk3ms/dec40ms),spaced120ms]+lowpass350Hz/dec160ms;gain-11dB-re-bus` Random:spacing±20ms,centre±12%,gain±1dB. (c) Interactive sign-in only; silent on session restore.

**Desk Switch Click (toggling sound on).** (a) Wooden toggle thrown on the desk itself. (b) `sine900Hz/dec25ms+N>highpass2800Hz/Q1.0>gainEnv(dec35ms);gain-10dB-re-bus` Random:centre±10%,dec±20%,gain±1dB. (c) Fires before AudioContext resume, so it is first heard; toggle-off same click at -16dB-re-bus, then silence.

## Background music — Room Tone

Only when the user turns it on; fades in over 800 ms; never audibly loops. Harmony is a random walk through Dm9, Fmaj9, Cmaj9, Am9, Gmaj9 and Em9 with D Dorian colour: root steps or thirds, no chord repeated within three moves, no cadence — a desk being tidied, not a song going home.

Voices: Sub Desk Pulse, sine root at 73–98 Hz plus lowpass180Hz noise thump, decay 220 ms, every 12–20 s, like a knuckle on wood. Bowed Thread Pad, paired sawtooths detuned ±4 cents per chord tone through lowpass600Hz/Q0.7, attack 1200 ms, release 3000 ms. Wooden Box pluck for melody, FM sine carrier with modulator ratio 2.01 and index 3.0→0.5 over 400 ms, through bandpass at note frequency/Q1.5 — a fingertip on a resonant box, no plucked-string imitation. Paper Breath, noise through bandpass at the melody note/Q8 at -28dB-re-bus, following each pluck like air off a page.

Density: 4–9 notes per minute initially, melody notes never closer than 2 s, pad changes every 8–16 s. Reverb: synthetic stereo impulse, 2.6 s exponentially decaying noise pre-filtered at lowpass3800Hz like a small wooden room eating top end, wet -16dB under a dry music bus at -20dB-re-bus.

Evolution over 10+ minutes comes from the walk: pluck register drifts a semitone every 90 s within one octave, pad cutoff opens 500→950 Hz across the first 10 minutes then darkens, density breathes on roughly 4-minute waves, voices drop out and return every 2–3 minutes. Combinatorially, no sitting repeats.

Reactions: typing ducks music -7dB within 180 ms, recovering over 1800 ms after a 600 ms pause; notifications duck it -4dB briefly. When a thread you are in gets knotted, the walk pauses, next chord is forced to Gmaj9, pad brightens to lowpass950Hz for 20 s, density halves for 30 s, and one soft knot thump sounds underneath — felt, not announced. On spool empty, only pulse and pad remain until a new thread or day.

## The one sound people will remember

The vermilion seal stamp — a dry wooden thump with a late fibre tear at 900 Hz — will be remembered because it is the only sound in Stitched Thoughts that feels good enough to do twice.

## Mixing rules

- UI bus peaks at −18 dBFS, true peaks never above −3 dBFS; seal may reach −6dB-re-bus, keystrokes never exceed −13dB-re-bus.
- One foreground event owns the desk by priority — seal, knot, publish, notification, hover; others duck −6dB or wait, repeats within 80 ms coalesce.
- Typing is protected above all: coalesce at 8–10 keys/s, gain never chases speed, long sounds stay under 400 ms against 300-stitch fatigue.
- Music sits −20dB-re-bus, always under foreground, ducking −7dB while typing and −4dB under notifications.
- Nothing before a gesture resumes AudioContext, nothing in hidden tabs, and almost no reverb on close desk sounds — only seal and music get room.
