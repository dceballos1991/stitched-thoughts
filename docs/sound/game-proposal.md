# Stitched Thoughts — Sound Proposal

I tune UI like instruments in a cozy game: warm, earned, never cartoonish — *Animal Crossing* hums, *A Short Hike* footsteps, but always paper, thread and ink. Every pitch lives in D major pentatonic (D–E–F♯–A–B, G as passing colour), so UI harmonises with the score instead of fighting it. Everything is synthesised live (noise, oscillators, filters, FM, waveshaping, synthetic-impulse reverb); no samples or bells. Gains are dB relative to a −18 dBFS UI bus into a limiter; typing round-robins four seeded buffers with per-hit jitter; every one-shot jitters rate ±3% and gain ±0.5 dB unless noted.

## Typing: the pen must never tire

**Nib Kiss (letters)** — *Nib catching washi tooth, mid-word.* `Noise→Bandpass(1400–2600Hz,Q0.9,±12%)→Gain(3/45ms,−29±1.5dB)`; rate ×0.92–1.08. *Not:* IME, paste beyond one hit, held repeat past the third, under 40 ms apart, hidden tab.

**Wide Brush (space)** — *A breath between words.* `Noise→Lowpass(900Hz,Q0.7)+Bandpass(500Hz,Q1.1)→Gain(5/70ms,−31dB)`; jitter ±8%. *Not:* leading spaces, or a second space within 120 ms.

**Dot & Dash (punctuation)** — *Ink landing.* `Noise→Bandpass(2800–3800Hz,Q2)→Gain(2/25ms,−27dB)` plus sine whisper 660–740 Hz, 20 ms, −36 dB on a neighbouring pentatonic step. *Not:* oftener than once per 90 ms, or modifiers alone.

**Paper Lift (newline)** — *Lifting the pen, turning a thought.* `Noise→Bandpass(sweep900→1600Hz,Q1,90ms)→Gain(4/110ms,−26dB)`; rate ×0.94–1.06. *Not:* thinned on held Enter; empty-line Enters 4 dB quieter.

**Undo Scratch (backspace)** — *Friction: a word unpicked.* `Noise→Bandpass(sweep2000→1100Hz,Q1.4)→Gain(3/40ms,−30dB)` over 220 Hz sine thump (25 ms, −37 dB); sweep reverses every third delete. *Not:* empty deletes; after six rapid deletes, −3 dB at half rate.

## Earned moments

**Edge Catch (word limit reached)** — *Reaching the paper's end, gently stopped.* `Noise→Lowpass(700Hz,Q1,10/180ms,−24dB)` + `Sine(196Hz,5/220ms,−26dB)`; rate ×0.95–1.05. *Not:* twice per crossing — re-arms only three words below the limit, never on load.

**Thread Through (publish a stitch)** — *A needle pulling thread home.* `Noise→Bandpass(sweep600→2200Hz,Q1.2,140ms,−22dB)` under FM pluck (carrier 587.33 Hz, modulator 293 Hz, index 3→0.5, 5/380 ms, −20 dB), pitch walking ±1 step from your last publish. *Not:* within 600 ms of another publish or duplicate callbacks.

**Spool Unwind (open a new thread)** — *A fresh spool rolling onto the table.* `Noise→Bandpass(800Hz,Q0.8,±15%drift,30/320ms,−27dB)` + `Sine(gliss392→440Hz,300ms,−30dB)`. *Not:* hover previews; at most once per 2 s when flicking threads.

**Hand Knot (knot, manual)** — *Two hands pulling tight.* Two pulls `Bandpass(1200→700Hz,Q1.3,90ms,−23dB)`, second delayed 40–90 ms randomly, then soft click (`Sine180Hz+tick,30ms,−19dB`). *Not:* replayed on focus or re-render — once per knot.

**Full Spool Knot (knot, auto when full)** — *The spool filling itself, tied off.* Hand Knot plus a third pull and settling fifth (`Sines146.83+220Hz,20/900ms,−21dB`): fullness rewarded, not effort. *Not:* if the manual knot already played here.

**Vermilion Press (first stitch of the day → seal)** — *A hanko in washi: I showed up today.* `Sine(drop98→73Hz,8/180ms,−16dB)` via soft waveshaper over `Noise→Lowpass(500Hz,Q0.8,15/140ms,−20dB)`; FM bloom (587.33 Hz, 200/700 ms, −27 dB) only in the reverb tail. *Not:* twice daily — undo-redo, reload and timezone flicker stay silent; all else ducks 3 dB.

## Moving around the table

**Knot Peek (hover/focus a knot)** — *Lifting a stitched corner.* `Noise→Highpass(4000Hz,Q0.7,10/60ms,−34dB)`; keyboard focus adds an 880 Hz whisper (−38 dB). *Not:* mouse sweep — 180 ms dwell, once per knot per 4 s, never scrolling.

**Tab Slide (tab switch)** — *A paper card slid aside.* `Noise→Bandpass(sweep700↔1100Hz,Q1,80ms,−28dB)`, direction by travel; rate ×0.94–1.06. *Not:* oftener than every 250 ms while cycling tabs.

**Drawer Open / Drawer Shut (dialog & drawer)** — *A wooden tray out, then home.* Open: `Noise→Bandpass(900Hz,Q1.2,30/150ms,−26dB)` + latch tick (2000 Hz, 15 ms, −30 dB). Shut reverses at 600 Hz, −27 dB, two semitones down; stacked layers drop a step each. *Not:* mid-drag — completed transitions only.

**Tuck / Untuck (keep on/off)** — *A bookmark slipped in, or pulled free.* In: `Noise→Lowpass(1200Hz,Q0.9)` + `Sine(330Hz,3/50ms,−25dB)`. Out: two semitones lower, 2 dB quieter. *Not:* sub-300 ms toggling — play only the final state.

**Catch / Release (follow/unfollow)** — *Thread catching a spool pin, then letting go.* Catch: FM pluck 659.25 Hz (4/300 ms, −23 dB) with paper tick. Release: same voice down to 440 Hz, −25 dB. *Not:* bulk imports — silent as a batch.

**Cast Away (invite sent)** — *A paper boat let go.* `Noise→Bandpass(sweep500→1800Hz,Q1.1,180ms,−24dB)` + felt FM 440 Hz (5/400 ms, −23 dB). *Not:* mere link-copying, or twice per invite token.

**Hand to Hand (share)** — *Passing a page across the table.* Two hand-offs (`Bandpass(1000Hz,Q0.8,70ms,−25dB)`, 90 ms apart, jittered) + FM tail 587.33 Hz at −26 dB. *Not:* share-sheet cancelled within 300 ms; coalesce duplicate callbacks.

## People arriving

**Stitch Landed (someone stitched your thread)** — *A pen answering across the table.* Felt FM near your last heard pitch (440 or 493.88 Hz, 4/450 ms, −21 dB, index 2.5→0.4): plucked thread, never a bell. *Not:* thread already open (you watch it land); once per 5 s — bursts batch into a two-note variant.

**Invitation Thread (you were invited)** — *A question tied with thread.* Felt FM rise 329.63→440 Hz, 160 ms apart, −22 dB, second note 2 dB softer. *Not:* twice per invitation, or on reconnect replay.

**Knot Heard (a thread you're in was knotted)** — *Distant hands finishing something well.* `Sines(146.83+220Hz,15/1200ms,−22dB)` over paper press (`Lowpass500Hz,120ms,−26dB`). *Not:* non-contributors; over once per 10 s; at full strength while viewing (then quieter Knot Peek).

**Seed Unfolds (today's seed revealed)** — *Folded paper opened flat; one ink dot.* `Noise→Bandpass(sweep600→1500Hz,Q1,160ms,−25dB)` + sine dot 587.33 Hz (3/120 ms, −27 dB). *Not:* twice per seed daily, or on re-render.

**Empty Spool (spool empty)** — *A hollow spool ticking to rest.* `Sine(220Hz,4/140ms,−25dB)` + `Noise→Bandpass(400Hz,Q3,80ms,−27dB)`; detuned double-tick, ±20 ms jitter. *Not:* loading already empty — only reaching zero; re-arms when words return.

**Fabric Catch (error/blocked)** — *A sleeve catching: a gentle stop.* `Sine(drop140→110Hz,5/160ms,−23dB)` + `Noise→Lowpass(600Hz,Q1,100ms,−26dB)` — warm mud, never a buzz. *Not:* identical repeats within 2 s, or over the Vermilion Press.

**Door & Hearth (sign in)** — *Coming home to a lit room.* Latch tick (`Bandpass1800Hz,Q1.5,20ms,−27dB`), then Dadd9 swell: FM 146.83/220/293.66/440 Hz (250/900 ms, −24 dB each). *Not:* silent refresh, auto-login reload or reconnect — humans only.

**Room Tone Check (toggling sound on)** — *Waking the instrument to prove it lives.* Felt FM pair 587.33→880 Hz (4/350 ms, −24 dB) over a paper tick; off plays the descending pair before muting. *Not:* first load from a saved preference — the toggle only.

## Background music: a room that occasionally hums along

Opt-in only, fading in over 2 s on a chord boundary. Harmony walks Dadd9 → Bm9 → Gadd9 → Asus4, 16–32 s per chord, weighted transitions avoiding predictable loops; all stays suspended. **Low Pad:** detuned triangles (root + fifth) `→Lowpass(600Hz,Q0.7)`, 0.05 Hz LFO wandering ±150 Hz, 3 s attacks, −30 dB. **Felt Pluck:** FM sines, index 3→0.5 over 400 ms decaying, `→Lowpass(2400Hz,Q0.5)`, env 4/900 ms, −26 dB — plucked, never belled. **Thread Voice:** soft-waveshaped triangle, 80 ms portamento between pentatonic neighbours, answering every ~45 s. **Paper Air:** looped noise `→Bandpass(1200Hz,Q0.4)` wandering slowly at −42 dB, the page's own room tone. Density evolves so it never loops: minutes 0–2 pad plus 2–4 plucks per minute; 2–6, five to eight with thread answers; 6–10, bass roots begin moving and the pad opens toward 900 Hz; 10–16, short call-and-response phrases, then 30–60 s of pad-only thinning; past 16 minutes, more suspensions, every LFO phase still drifting. Notes random-walk ±2 scale steps; gaps jitter exponentially across 4–18 s. Reverb is a 2.8 s synthetic stereo impulse (30 ms pre-delay), returning −18 dB under music, −24 dB under UI, its filter easing 3200→4200 Hz over ten minutes. Sustained typing (≥3 keys in 2 s) ducks music −4 dB within 150 ms, restoring over 900 ms; a lone key ducks only −1.5 dB. When a thread you're in is knotted, the chord resolves once to Dadd9, a low 73.42 Hz felt note sounds at −24 dB, and the pad filter lifts 200 Hz for twenty seconds — marked, then settled. Publish and notification pitch classes are also reserved for 2 s, so the next pluck never steps on a melody someone just earned.

**The one sound people will remember**

The Vermilion Press — that deep, paper-soft stamp when your first stitch keeps the day, bloom living only in its reverb tail — because the body learns "I showed up today" half a second before the eye finds the seal.

**Mixing rules**

- UI bus at −18 dBFS into a limiter ceilinged at −1 dBTP; typing peaks −28 dB or below, earned moments reach −16 dB.
- Music rests 6 dB under UI moments, ducking −4 dB beneath typing and restoring over 900 ms, so pumping never becomes the loudest instrument.
- One shared synthetic room: UI sends −24 dB wet, music −18 dB wet; typing stays 2% wet so the nib never smears.
- Nothing pans hard; everything folds to mono cleanly, width coming only from reverb and pad detune.
- One master toggle rules all, confirmed by its own Room Tone Check; suppression above is mixing, and `prefers-reduced-motion` thins hover sounds to keyboard focus only.
