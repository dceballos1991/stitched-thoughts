# Stitched Thoughts — a composer’s proposal

No sound pack pasted on: one instrument, tuned once, played by every gesture. With music off, its tuning still shapes the UI — same field, same room. Music-on = window opened in that room.

**Tuning/room.** Pitched UI sounds use D Dorian (D E F G A B C), D3/146.83Hz–A4/440Hz. All reach the UI bus (nominal peak −18dBFS) plus one ConvolverNode send: 3.4s decorrelated stereo noise, decay power 2.2, 22ms pre-delay, 3400Hz tail low-pass. Graphs: **N** = noise (random offset)→band-pass→gain→UI; **T** = oscillator→filter→gain→UI. Envelopes are attack/decay/release ms; gains dB relative to UI bus. Randomisation is the anti-fatigue mechanism.

## Writing

1. **Fibre** (letter) — (a) Pen finding paper. (b) N→BP 1400–2400Hz Q0.9, 2/35/70ms, −18dBrel; centre/offset jitter ±12%. (c) Merge hits <18ms apart; never >25/s; silent unfocused/off.
2. **Wide Margin** (space) — (a) A whole word passing. (b) N→BP 700–1100Hz Q0.7, 3/50/110ms, −14dBrel; centre jitter ±10%. (c) Held space: ≤1/45ms.
3. **Point** (punctuation) — (a) A full stop. (b) N→BP 2800–3800Hz Q1.4, 1/18/45ms, −20dBrel + sine B4/493.88Hz −26dBrel; jitter ±15%. (c) Maximum one per 40ms; runs collapse to one.
4. **Line Turn** (newline) — (a) Thread carried over. (b) N→BP swept 900→1600Hz Q1.0, 4/60/140ms, −15dBrel + sine D4/293.66Hz 5/120/300ms −19dBrel; sweep ±8%. (c) Silent on paste and repeats <300ms.
5. **Unpick** (backspace) — (a) Stitches loosened. (b) N→BP swept 1800→900Hz Q1.1, 2/30/80ms, −16dBrel; centre jitter ±10%. (c) Silent if nothing deleted; held repeats ≤1/35ms.
6. **Tension** (word limit) — (a) Thread pulled taut. (b) T: sines D3/146.83+A3/220Hz→waveshaper→LP 380Hz Q0.8, 8/180/240ms, −10dBrel; detune ±8c. (c) First blocked keystroke only; suppressed 900ms.

## Threading

7. **Lay the Stitch** (publish) — (a) One length laid down. (b) N→BP swept 800→2000Hz Q0.9, 5/90/220ms, −12dBrel + sine E4/329.63Hz 5/220/600ms −21dBrel; endpoints ±6%. (c) Confirmed success only; ID-keyed vs retries.
8. **Fresh Length** (open new thread) — (a) Unused thread drawn out. (b) T: triangles D4/293.66+A4/440Hz→LP 1200Hz Q0.7, 40/500/900ms, −14dBrel + N→BP 3000Hz Q1.2 −23dBrel; detune ±10c, order swaps 20%. (c) Never on preview/prefetch; composer focus only.
9. **Knot** (manual) — (a) A thread finished by hand. (b) N→BP swept 500→1200Hz Q1.0 over 90–150ms, then sines D3/146.83+A3/220Hz→waveshaper→LP 700Hz Q0.8, 10/220/700ms, −9dBrel, verb −14dBrel; jitter ±5%. (c) Commit acknowledgement only; never twice.
10. **Full Length** (auto-knot) — (a) Knot arrived at, not chosen. (b) As **Knot** (LP700Hz Q0.8), but A3/220→D3/146.83Hz, 180ms/tone, + sine B4/493.88Hz −25dBrel/300ms; jitter ±5%. (c) Silent if heard live; once/thread.
11. **Kept Day** (first stitch/seal) — (a) Stamp pressed into paper. (b) N→LP 900Hz Q0.7, 3/120/300ms, −12dBrel + sine D3/146.83Hz 5/300/900ms −8dBrel; pitch ±4%. (c) Once/day, persisted; reloads never replay.
12. **Under the Fold** (hover/focus knot) — (a) Noticing, not announcing. (b) T: sine A4/440Hz→BP 880Hz Q2.0, 30/180/350ms, −21dBrel; detune ±15c. (c) Dwell>90ms/keyboard-focus only; ≤1/140ms.
13. **Leaf Turn** (tab switch) — (a) Page turned. (b) N→BP swept 2400→1200Hz Q0.8, 4/70/160ms, −16dBrel; offset/sweep ±10%. (c) Throttle 200ms; rapid cycling silent.

## Actions

14. **Unfold** (dialog open) — (a) Paper opened. (b) T: triangle D4/293.66→A4/440Hz glide→LP 1600Hz Q0.9, 25/140/260ms, −13dBrel; glide ±3%. (c) Topmost dialog only; nested opens silent.
15. **Refold** (dialog close) — (a) Paper put away. (b) T: triangle A4/440→D4/293.66Hz→LP 1600Hz Q0.9, 20/100/200ms, −14dBrel; glide ±3%. (c) Silent on programmatic/route-change closes.
16. **Slide** (drawer open) — (a) Shallow drawer easing out. (b) N→BP swept 500→750Hz Q1.3, 180ms sustain/120ms release, −15dBrel; centre ±8%. (c) Throttle 150ms; silent during drags.
17. **Drawer Shut** (drawer close) — (a) Drawer stopped softly. (b) N→BP swept 750→450Hz Q1.3, 150ms, −13dBrel + sine 180Hz→LP 300Hz Q0.8, 50ms, −19dBrel; jitter ±8%. (c) Silent on route-change closes.
18. **Held** (keep on) — (a) Something retained. (b) T: sines B3/246.94+E4/329.63Hz→LP 1800Hz Q0.8, 10/220/500ms, −13dBrel; detune ±8c. (c) Bulk: first/300ms only.
19. **Released** (keep off) — (a) Letting go, smaller. (b) T: E4/329.63→B3/246.94Hz, 90ms apart, 10/140/320ms each→LP1800Hz Q0.8, −15dBrel, verb −26dBrel; timing ±15%. (c) 500ms toggle lockout stops mashing-as-percussion.
20. **Take Up** (follow) — (a) Taking up someone’s thread. (b) T: sines G3/196+D4/293.66Hz→LP 1600Hz Q0.8, 15/260/600ms, −12dBrel; stagger ±20ms. (c) Same 500ms lockout as **Released**.
21. **Let Go** (unfollow) — (a) Thread set down. (b) T: D4/293.66→G3/196Hz shortened→LP1600Hz Q0.8, 10/160/380ms, −14dBrel, verb −26dBrel; detune ±8c. (c) Never within 300ms of a notification sound.
22. **Send Along** (invite sent) — (a) Entrusted to a stranger. (b) T: D4/293.66 then A4/440Hz, 110ms apart, 5/180/420ms each→LP 2200Hz Q0.9, −13dBrel; interval ±10ms. (c) Confirmed send only; duplicates coalesce 3s.
23. **Pass On** (share) — (a) Offered beyond the room. (b) FM carrier A4/440Hz, modulator B3/246.94Hz ratio 1.78, index 4→0.4/700ms→BP 1200Hz Q1.0, 5/400/800ms, −14dBrel; modulator ±2%. (c) Completed share only; ≤1/s.
24. **Answered** (notif: stitched) — (a) Someone replied. (b) T: D4/293.66→E4/329.63Hz, 90ms apart, 5/120/300ms each→LP 2000Hz Q0.9, −15dBrel; detune ±6c. (c) ≤1/thread/45s, ≤1/20s overall; excess silent badge.
25. **Called In** (notif: invited) — (a) Asked into a room. (b) T: G3/196→D4/293.66Hz, 110ms apart, 5/160/380ms each→LP 2600Hz Q0.9, −12dBrel; detune ±6c. (c) Once per inviter/thread; redeliveries silent.
26. **Heard from Afar** (notif: knotted) — (a) A finish, distant. (b) T: A3/220→D3/146.83Hz, 140ms apart, 8/240/650ms each→LP 1400Hz Q0.8, −13dBrel; jitter ±5%. (c) Suppress ≤10s post-live-**Knot**; muted silent.
27. **Seed** (seed revealed) — (a) One thing planted. (b) T: sine Dorian pick weighted D/A/E near F4/349.23Hz, 3/60/900ms, −16dBrel + N→BP 4200Hz Q2.5 15ms tick −24dBrel; pitch ±10c. (c) First reveal/day only; previews silent.
28. **Empty Spool** (spool empty) — (a) Nothing left, unbothered. (b) T: sine G4/392→D4/293.66Hz glide 260ms→LP 1000Hz Q1.2, 20/260/500ms, −14dBrel + three N→BP 900Hz Q1.5 ticks −21dBrel; glide/ticks randomised. (c) Populated→empty transition only; ≤1/2s.
29. **Caught** (error/blocked) — (a) Resistance, stated once. (b) T: sines G3/196+A♭3/207.65Hz→LP 600Hz Q1.5, 5/120/220ms, −10dBrel; beat phase random (sole dissonance). (c) Never typing-validation; repeat-suppress 1200ms.
30. **Sit Down** (sign in) — (a) Arriving at the table. (b) T: sines D3/146.83+A3/220Hz→LP 900Hz Q0.8, 80/700/1400ms, −11dBrel + N→BP 1800Hz Q1.0 120ms −20dBrel; detune ±6c. (c) Sign-in transitions only.
31. **First Note** (sound on) — (a) Proof of tuning. (b) T: sine→LP2400Hz Q0.7 D4/293.66Hz 5/200/800ms −12dBrel + triangle D5/587.33Hz −19dBrel, half the decay; detune ±3c only. (c) No replay <400ms toggling; off-toggle silent.

## Background music — *Dorian Room*

Three voices and a pedal, scheduled, never looped. **Pedal:** D2/73.42Hz sine + D3/146.83Hz triangle, −28dBrel to music bus, ±1.5dB LFO 0.07Hz, crossfading toward A2/110Hz over 3–5min and back. **Middle:** soft FM, modulator 2.76×carrier, index 1.2→0.3, →LP 1800Hz Q0.7, attack 800–1800ms, decay 4–7s, release 3s, −16dBrel. **High:** sine + quiet 2nd harmonic, D5/587.33–A5/880Hz, attack 1200ms, decay 6–10s, −22dBrel. All feed the same 3.4s convolver at −10dBrel (tail LP 3200Hz): one room, deeper than the UI’s view.

Harmony is a field, not a progression: Markov walk over D Dorian triads/add9 colours (Dm(add9), G6, Am7, Csus2), no repeat within three choices, centre drifting every 90–150s. Onsets Poisson: 1.2–3 notes/minute, ≥4s apart, ≤4 tones, 20–40s silences left alone. Evolution: 0–3min pedal+sparse middle; 3–7min high voice enters, walk widens octave; 7–12min density +30%, middle filter 1400→2100Hz; then thins. LFOs 0.05/0.083/0.13Hz plus session-seeded walk: no learnable loop. Density, not insistence — Yoshimura/Satie agree.

It reacts by withdrawing. Typing ducks music −7dB within 300ms, filters 2400→1700Hz, releasing 1.4s after last keystroke. Dialogs duck −3dB further, halving onsets. Thread-you’re-in knotted: no sting — F exits the field for 45s, pedal crossfades D→A over 6s, high voice sounds one B4/493.88Hz at −26dBrel; you hear the missing third. Five idle minutes halve density; hidden tabs suspend scheduling. Fades 2.5s in, 800ms out. Music plays only when asked, like a guest.

## The one sound people will remember

People will remember **Knot**, because it is the app’s only sound that completes a thought rather than acknowledging one.

## Mixing rules

- UI bus peaks at −18dBFS through a gentle limiter; nothing exceeds −8dBrel to it, typing never above −14dBrel.
- Music sits 8–12dB below UI peaks, ducks −7dB while typing, and always yields to the foreground gesture.
- One tuning, one reverb, one room: D Dorian everywhere, one convolver shared by UI and music.
- Randomise frequency, detune, timing and noise offset every play; 300 repetitions must never land identically.
- Suppression outranks completeness — rate limits, duplicates and sound-off always win; silence is a mix element.
