# Daily line — build plan

# Opus rulings (binding; override the chair text where they conflict)

T1. One "today." block, not two strips. The seed strip and the line card merge into a single block under your-move lines: seed word + gloss on its first line (as the seed strip shows them now), then the line in serif italic, then "continue it, if you want." with the button. Order on Open: your-move lines, today block, doors strip, feed. Fewer stacked bands on a phone.
T2. Doors strip stays light: three compact rows (first words of the thread clipped to one line + a quiet stretch label: "just opened." / "moving." / "nearly knotted."), no card chrome heavier than the feed. Hidden when fewer than three are eligible.
T3. Wall sample is shuffled with a stable per-viewer-per-day seed, so reopening the sheet does not reshuffle. Max six.
T4. Lines: English shard 42 lines, Spanish and Japanese 28 each, authored natively (not translated); every other language falls back to English. Each line is concrete, plain, mid-sentence, at most twelve words, no dates/news/cuteness. Put them in src/sim/seed/daily-lines.ts.
T5. The backlog/expiry gate is a backend concern; do not build idle expiry or a 10k-user backlog sim in the prototype. Note it in CONCEPT.md as an open item.
T6. Sounds: existing tokens only, exactly as the chair specifies.
T7. Everything ships behind no flag; it replaces nothing. The seed keeps working exactly as today for writers who ignore the line.

## The daily mechanic — chair's recommendation

Ship **Today's Line** as the featured daily ritual. Run **Three Doors** quietly underneath as routing. Keep the **seed** as the permanent floor beneath both. One surface carries all three, in that order of importance reversed on the page: a reply first, the line second, the doors third, the seed always there. No mechanic runs alone. Each layer covers the others' quiet days.

People return because a person answered them, never because of a streak. The line manufactures that answer. The doors and the seed keep the shelf alive while it works.

## The recommendation in full

1. **Today's line (the hook).** Each local spool day, every reader in a language shard gets the same unfinished opening line, ending mid-sentence, at most twelve words. The writer continues it in one stitch of 1 to 50 words. Publishing opens a parallel thread of the writer's own: the line as an uncredited head, the writer's stitch as stitch one, the dashed tail open. The head is a given of the day. It is never a hand, never counted in the eight-stitch cap, and carries no byline, hand mark, or thread colour.
2. **The reveal wall (the reward).** After the writer's first publish of the day, a quiet sheet offers a shuffled sample of at most six other continuations of the same line: words only, no bylines, times, counts, or colours. Tapping one opens its real thread, where signing appears as authored, and the writer may add a stitch under the normal rules. The wall never opens before a publish today, and never covers the writer's own thread or share. It is offered, not imposed.
3. **Three doors (the routing).** Above Open, three standing threads are offered to every reader that day: one just opened, one moving, one nearly knotted, longest-waiting first within each stretch. Reading is free. Passing is silent and unlimited. Stitching at a door spends spool as always, refills that slot for the day, and leaves the thread in Open. The doors have no points, no counts, and no name in the interface beyond a quiet strip. They are plumbing, and they stay unnamed.
4. **The seed (the floor).** Today's seed and its gloss stay in the seed strip and in every composer, as now. Placing the seed in the line stitch is invited, never required, and never checked in the interface. When the wall is empty, the doors are passed, and the day is tired, one short stitch containing or ignoring the seed still completes the ritual. Declining every layer still keeps the day.

A full run takes two minutes on a bad day. Read or skip the doors. Continue the line in nine words. Publish. Glance at the wall or leave it. The seal sound marks the kept day once, as always.

## Screens

**Open tab, top to bottom.** Your-move lines first, exactly as now. Then today's line card: the line in serif italic under "today's line.", "continue it, if you want.", and a button to the line composer. Then the doors strip, "today, three threads are open to every reader.", with three cards. Then the seed strip, then the feed, both unchanged. At zero spool the card and door footers say "no words left today." With fewer than three eligible doors the strip hides. It never announces an empty room.

**Line composer.** The new-thread sheet opens on the textarea with the head typeset above it, labelled "today's line.", uneditable. Form, title, tags, language, and signing wait behind the existing summary line. The seed row and its gloss sit above the textarea. Signing is stated before sending. The footer states word and spool counts and any block in words. "Read it back" typesets head plus draft under "once added, a stitch stays. short is fine."

**Published sheet and wall.** Publishing lands the writer in their own thread. A quiet sheet offers the share slip first. Only then does "see other lines from today." appear on the thread, opening the wall: a responsive sheet with at most six shuffled cards, words only. Tap a card to open its thread. Report removes a card at once. With no continuations yet it says "few lines so far." Yesterday's wall does not exist. The thread carries one meta line, "began with today's line." The head never appears in the colophon.

## Rules

1. One line per local spool day per language shard, picked by a hash of the local date and shard. The same table serves the simulator and any later backend. Twenty-eight lines per shard minimum, no repeat within fourteen days. Lines are plain, concrete, and unfinished. No topical prompts, no cuteness, no dates or news.
2. The line stitch is an ordinary opening stitch: 1 to 50 words, charged to the 100-word spool, signature locked per thread, tags 0 to 3 set by the opener. The thread keeps the normal cap of eight stitches or 500 words. Head words never spend spool and never count toward either cap.
3. Any publish today unlocks the wall. The line stitch never checks itself. A stitch that ignores the line, misses the seed, or runs to four words publishes identically, keeps the day, and draws no comment. There is no form verdict anywhere in the interface.
4. The wall unlocks once. Publishing a second parallel thread the same day is allowed. The wall does not reopen. Continuing a wall thread is a normal stitch: never two in a row by the same hand, at most two stitches per hand per thread, eligibility stated in words before the tap.
5. Doors are picked deterministically by hash of date and shard over eligible threads: open, not full, in the reader's languages, not ending with this reader's stitch. Longest-waiting first within each stretch. The same three ids and order serve every reader of the shard that day. Stitching refills the used slot with the next eligible thread. Passage is recorded only in private telemetry, never shown.
6. Shards follow "languages i read": first listed language, else browser language, else English. Each shard carries its own table, authored natively. Nothing is transliterated.

## The share artifact

The artifact is plain text, generated on the device, copied only by the writer. It quotes only the shared line, never any stitch, including the writer's own. It varies by day and by thread because it carries form and thread state, not a fixed dot row.

```text
stitched thoughts · 12 dec · today's line
"the ferry was late again, and"
you continued · fragment · still open
read the whole thread · stitchedthoughts.com/t/<id>
```

Once the thread knots, the same copy reads "knotted · 5 hands" in place of "still open". Hands are already public on knotted threads, so nothing new is disclosed. If the writer placed today's seed in the line stitch, one clause is added: "seed mending fell near the close." A named stitch adds the pen name: "you continued as moth light." An anonymous stitch adds nothing. The link lands on reading first, never on the composer. Copying plays the existing `share` sound. Failure to copy is stated in words.

The fixed dot row from the prototypes is cut. Five of six playtesters found it identical every day and unreadable cold. The line carries the invitation. The state line carries the result.

## Sounds

Only existing `SOUND.md` tokens are used. No new token is invented. `seed.reveal` once per local day on first showing. `stitch.publish` on every publish. `day.seal` once, 350 milliseconds after the day's first publish. `sheet.open` and `sheet.close` for wall and published sheet. `share` on confirmed copy. `thread.knot` and `thread.autoknot` only where a thread truly knots. The wall is silent, like search and the language toggles.

## Data in the contract and the simulator

The additions follow two existing patterns: feeds as pure domain functions over the snapshot, and searches as async client queries. Nothing new is invented for the UI to compute itself.

**Types and state.** `Thread.dailyLineId: string | null` records which line opened the thread. Head text is resolved from the line table by id, never stored on the thread, so copies cannot drift. `Stitch` is unchanged. The head has no `HandId` and never enters colours, the colophon, or any count. `ClientState.dailyLine?: { id; text; date; lang } | null` carries today's line for the reader's shard. Null hides the card. The field is optional, following `seedGloss`.

**Client methods.** `openThread` gains optional `dailyLineId?: string`, checked against today's line. A stale or wrong-shard id opens an ordinary headless thread. It never blocks publishing. One new optional method, `getDailyWall(lineId)`, returns `{ threadId; text }[]` as a words-only projection. No bylines, times, counts, or colours cross this seam. Absent method, hidden wall.

**Domain and simulator.** `dailyDoors(state)` picks doors from the snapshot, reusing the Open stretches. `seedPlacement(text, seed)` buckets a found seed for the share clause only. It fails open and may never surface as a verdict. The simulator resolves lines by hash, validates ids, serves the wall without exposing owners, and runs ambient stitchers on a simulated clock. Per-shard line tables live beside `SEED_WORDS` in `src/sim/seed/`. State moves to `st-sim-v7`. A resting line draft is the new-thread draft plus `dailyLineId`. No new key, no new warning.

## How it meets the existing app

**Seeds.** The seed stays global and English in v1, exactly as today. The line shard is the first multilingual daily surface. The share clause joins the two only when both were used. Yesterday's seeded threads stay open. Yesterday's line threads stay open. Missing a day misses one line and one word, never standing.

**Spool.** One pool, 100 words, local midnight reset, no rollover. The line stitch, door stitches, and wall continuations all charge it normally. Reading, passing, and resting drafts are free. Publishing anywhere keeps the day. The 400-grapheme stitch cap and the existing tokenizer are unchanged, so counts match the spool exactly in every script the spool already serves.

**Kept days.** Untouched. One publish keeps the day. Two silent freezes a month bridge gaps. The lifetime total never falls. The seal dot sits beside the spool until midnight. No second streak, countdown, or catch-up debt is added. The simulation's streak-loss counterfactual cost 2.4 to 3.4 points of day-30 retention in every condition. No-shame is worth roughly a fifth of the audience. It is load-bearing, not decoration.

**Threads.** Line threads are ordinary threads: form, title, tags, language, signing lock, caps, knot flow, keeps, follows, invites, blocks. They enter the just-opened stretch naturally and receive no feed boost in v1. Your-move lines and `#new` landings work unchanged, because markers still point at real stitches.

**Anonymity.** The head has no hand, so no query can attribute it. The wall strips byline, time, colour, and order. No aggregate is ever shown. Public stats count named stitches only, frozen daily, as now. Nothing here may rank, sort, or time-correlate hands.

**Search, tags, and languages.** The head is searchable as title-like text with no byline and a null `matchedStitchId`. Tags stay opener-set. No automatic tag ships in v1. Feeds and search keep filtering by `readLanguages`. The wall needs no filter. The shard already matches the reader.

## Evidence

**Playtests.** Six testers, seven simulated days each, phone width. Today's Line placed top-two for all six and first for three. Testers called it the strongest reason to open tomorrow and stitched wall strangers the same day unprompted. Its defects were mechanical: the wall auto-opened over thread and share in four accounts, and the share dot row never changed. Both are designed out above. Three Endings earned the strongest single "yes" and the most postable share, then the sharpest dissent: repeated skeletons by day three, a ladder off-screen above the thumb, hollow shares announcing misses, and hard words unusable for shy second-language writers. The day's Page was the calmest bad-day act and prettiest pattern, but finite by day seven, detached from edited-away stitches, and openings-only. Three Doors was unanimous plumbing. Zero of six would post it alone.

**Simulation.** The 10,000-user, 90-day model calibrated from those playtests puts day-30 retention at 37.8 percent for the line against 28.1 percent baseline, DAU over MAU 0.45 against 0.39, novelty horizon 120 days. Three Endings leads growth, 0.31 recruits per initial user against 0.25, but fades to 31.7 percent. Three Doors knots 67 percent against a 45 percent baseline with the smallest backlog, yet alone adds only 2.9 retention points.

**The cost.** Modelled alone, the line reaches roughly 281,000 open threads at day 89, only 13 percent knotted. Council simulation agrees: daily openings cannibalise knotting (backlog 186, 49 percent knotted) unless routing carries them. Doors underneath are therefore mandatory, and the build plan gates on backlog.

## Runner-up: Three Endings, held

Three Endings is the runner-up, and the strongest growth mechanic in the model. Its grid is the only artifact a stranger reads cold without explanation, and its per-line silent verdict is the closest thing here to Wordle's click. It is held for three reasons. First, durability: ladders repeat their shape even when words change, and the model fades it by day 30. Second, kindness: the hollow share makes the writer announce their own misses, which three playtesters refused to send and one dreaded the next morning after. Third, equity: three forced landings tax tired writers and second-language writers most, and its matcher must still prove itself across scripts. Keep it as a phase-two weekly edition or an alternate-day form, judged by the same kill criteria. Borrow only its discipline now: every share must vary, read cold, and hide middles.

## What to cut

Cut mirror rounds and the sixteen-stitch page exception. One cap for all threads. Cut the fixed dot row, the month strip as streak, and every automatic wall opening. Cut claimed collective slots. Solo form only, if endings ever ship. Cut the last stitch and missing middle. Mirrored strangers' stitches need a provenance rule no prototype can settle. Cut the river, crossed hands, leave-a-line, and the relay. Each breaks anonymity, obligation, or tone. Cut seven small words, the lipogram, snowball, nine-words, and the spine as daily cores. Guests may visit later under the seed. They may not run the house. Cut auto-tagging and the seed in the doors share header.

## Open questions, with recommendations

1. **Local day or UTC day for the line?** Recommend the local spool day. The spool, the seal, and kept days already turn at local midnight. A UTC line would strand writers near midnight with yesterday's sentence and today's spool. Hash the local date per shard, as the prototypes did.
2. **What unlocks the wall?** Recommend any first publish today. Gating on the line stitch punishes declining the form, which must cost nothing. The wall rewards writing today, not obedience today.
3. **Wall depth and arrival timing?** Recommend a shuffled sample of at most six, unlocked at once after the first publish, growing through the day as ambient continuations arrive. Early writers may see "few lines so far." That emptiness is honest. It must never be filled with invented counts.
4. **Head wording in the colophon and meta line?** Recommend one meta line, "began with today's line.", and silence in the colophon. The head is a given, like the seed. Givens are named once, quietly, and never thanked or ranked.
5. **Idle expiry for line threads?** Recommend deciding in simulation before any feed boost. Test 7-to-14-day expiry of untouched one-stitch line threads inside WP0. Ship the line with doors routing only. Add expiry only if the backlog gate fails, because expiry touches every thread, not only daily ones.
6. **Line authoring ownership?** Recommend a small named editor per shard for v1, in the simulator tables first. Lines must stay concrete and mid-sentence. A committee will sand them flat. Review weekly against publish-anyway rate, which marks where a line stops being kind.

## Build plan

Work packages run in order. WP0 runs alone. WP1, WP2, and WP3 then run in parallel on disjoint files. Review follows, then a fix wave.

**WP0 — contract, domain, simulator.** Files: `src/domain/types.ts`, `src/domain/rules.ts`, `src/data/client.ts`, `src/data/errors.ts`, `src/sim/client.ts`, `src/sim/seed/daily-lines.ts` (new), `src/sim/seed/seed.test.ts`, `src/domain/rules.test.ts`, `src/sim/client.test.ts`. Lands `Thread.dailyLineId`, `ClientState.dailyLine`, `dailyDoors`, `seedPlacement`, `getDailyWall`, head resolution, shard tables, ambient stitchers, and the v7 migration. Gate: anonymity tests mirroring the search red team. Head matches carry no byline. Wall projections carry no owner fields. Door picks are stable per date and shard.

**WP1 — daily strip and doors.** Files: `src/features/reading/daily-strip.tsx` (new), `src/features/reading/feed.tsx`, `src/features/reading/seed-strip.tsx`. Lands the line card, the doors strip with eligibility footers, refill on stitch, and the zero-spool and empty-pool states. Sound: `seed.reveal` on first showing only.

**WP2 — line composer and published sheet.** Files: `src/features/compose/new-thread-form.tsx`, `src/features/compose/index.tsx`, `src/features/compose/controls.tsx`, `src/features/share/daily-share.ts` (new). Lands head pinning, `dailyLineId` through open and draft save, read-back with head, the share-first published sheet, and `share` on copy. The copy button is reachable before the wall exists.

**WP3 — wall sheet.** Files: `src/features/reading/wall-sheet.tsx` (new), `src/features/reading/thread-view.tsx`. Lands the words-only sample, report-removes-card, tap-through to authored signing, and normal stitching from wall threads. No counts, times, or colours cross into the sheet.

**Review.** Three prereviewers, as in round 3: flows in a browser at 390 and 320 pixels, code, and an anonymity red team trying to link wall cards to hands, doors to uptake, and timing to authorship. Then fixes. Then final review.

**Kill criteria, judged privately.** Kill or rework any layer whose stitches land mostly in its own silo while fixture threads starve. Kill any form whose publish-anyway rate exceeds half of publishes. Kill any share nobody copies unedited. Hold launch if the WP0 backlog simulation still floods with doors routing on. Measure kept-day rate, stitches in pre-existing threads, continuation of line threads within three days, publish-anyway rate, share-copy rate, return after a gap, and self-reported pressure. Return bought with anxiety has failed, whatever the numbers say.

Tomorrow's line is the hook. Yesterday's threads, answered, are the reason to stay.

