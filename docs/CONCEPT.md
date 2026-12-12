# Stitched Thoughts — concept (v1, decided 2026-12-11)

A writing practice disguised as a timeline. Every day you get a small spool of words. You can only write:
open a new **thread**, or **add a stitch** to someone else's. Threads are written by many hands, in turn,
like renga. Tap a knot in the margin and one writer's stitch lifts out of the whole.

Source: founder brief + a 5-persona debate (habit designer, poet, community builder, blocked newcomer,
product minimalist), two rounds, in `docs/debate/`. Opus adjudicated; reasons are one line each.

## Vocabulary (use exactly these in UI and code)
| Thing | Name | Notes |
|---|---|---|
| A piece | **thread** | |
| A contribution | **stitch** | |
| Continuing | **add a stitch** | button label |
| Daily allowance | **spool** | UI mostly says "87 words left today" |
| Closing / closed | **knot it** / **knotted** | |
| Streak | **kept days** | |
| Optional daily prompt | **seed** | a single word |
| Private bookmark | **keep** | |

Microcopy: quiet, plain, lowercase-friendly, no exclamation marks, no unearned praise, a miss is never named as failure.
"No words left today." "Knotted. 7 hands." "Anonymous."

## Rules
**Q1 Spool.** Words, **100 per day**, resets at local midnight, no rollover/banking/buying. One pool for opening and stitching.
Each stitch **1–50 words**. Reading is always free. *(100 beats 150/200: it must work on a bad day.)*

**Q2 Threads.** Linear, no forks. Opener picks a **form**: Story · Poem · Lyric · Fragment (default Fragment), locked.
Optional **title** by the opener, max 6 words, locked; without one, the opening words stand in (italic).
Max **10 stitches or 500 words** → auto-knots. The opener may **knot it** after 3+ stitches.
*(Title kept optional: it makes the timeline beautiful in serif without adding blank-page friction.)*

**Q3 Stitching.** Instant, no approval, no editing or deleting anyone's stitch (yours included, once published).
Never two stitches in a row by the same hand; **max 2 stitches per person per thread** — so the opener can answer once after
someone else has. Notifications (quiet list, no badges beyond a dot): someone stitched a thread you're in; a thread you're in was knotted.
*(Founder wants "others writing on your story" to be felt; the return-stitch makes that notice actionable.)*

**Q4 Kept days.** A day is kept if you publish ≥1 stitch (opening counts). **2 automatic silent freezes per calendar month**
bridge missed days. When a run breaks, the current run restarts but the lifetime kept-days total never drops.
Shown privately as a month of small ink dots; today's kept day is marked with the **seal** (the one vermilion mark on screen).
A **seed** word each day appears in the composer as an optional nudge. No points, flames, leaderboards, levels, public counts.

**Q5 Identity.** Account = one **pen name** (3–20 chars). Per thread, each writer signs **Named** or **Anonymous**
(default Anonymous for your first thread, then your last choice); the choice locks with your first stitch in that thread.
Anonymous is forever: never claimable or linkable. Counts fully for spool and kept days. Logged out: read only.

**Q6 Timeline.** Three tabs: **Open** (default — unknotted threads you can stitch, fewest stitches first, ties shuffled),
**Knotted** (finished threads, newest first), **Following** (threads with stitches by pen names you follow).
No likes, comments, or public counts. **Keep** is a private bookmark. The only public reply is a stitch.

**Q7 Reveal (the signature interaction).** Reading view is clean: one continuous body of serif text, with a fine seam
running down the left margin and a small knot at the start of each stitch. Each hand in a thread gets a thread colour
(6 muted dyes, assigned per thread in order of first stitch, so anonymous writers can't be traced across threads),
plus the knot shows the stitch number so colour is never the only signal.
- Desktop: hovering a thread tints the seam into its colours. Hovering/focusing a knot or a stitch washes that stitch in its colour and dims the others; a small note shows pen name or "Anonymous", stitch n of N, words, time, and Report / Block.
- Phone: tap a knot (44px target) for the same; tap elsewhere to settle back.
- Reduced motion: no animation, same states.

**Signature moment:** tap a knot and one stranger's stitch quietly lifts out of the whole, then settles back into a single thread.

## Your move; land on the new stitch — and the seal where you are (playtest ideas 1 and 12)

**Your move.** Each writer keeps a last-read marker per thread (the last stitch seen on opening the
thread or on publishing in it; older states fall back to my last stitch in the thread). When an open
thread I stitched in or opened has moved since that marker, up to three uncounted lines sit above the
Open tab — "marrow added to warm milk at midnight." — newest move first, nothing when nothing moved.
Inside a thread, a quiet "new since you last read" rule sits above the first unseen stitch (no count).
Both the feed lines and the bell rows land the same way (`#new`): scrolled to the first new stitch,
washed once in its thread colour, focus in the composer when there is one to write in. Bell rows quote
the new stitch's first words in serif italic behind the thread-colour rule — `late_ferry continued:
"from the doorway i'd only watched..."` — original casing kept; anonymous stitches say "someone
continued". Relative time sits under the quote. No numbers anywhere in these lines.

**Seal where you are.** After my first stitch of the day, a small vermilion seal dot sits beside the
spool until local midnight (aria: "today is kept."). It is the kept day itself, read where I am —
never a streak, never a count.
## Playtest round — writing without friction (ideas 2, 3, 4, 6)

**Drafts that rest.** Both composers autosave on this device — a stitch draft per thread, one draft
for a thread not yet opened. Closing says nothing; there is no warning and no discard-by-accident.
Reopening finds the words under a quiet "kept aside · discard" row, the one explicit way to let them
go. While any draft rests, the Open feed shows one line, "a draft is resting in <thread>." (or
"a draft is resting, not yet opened."), and no line at all otherwise. Publishing spends the draft.
Drafts never leave the device and are never a count, a badge, or a nudge.

**Words first, signing stated.** The new-thread sheet opens on the textarea with the seed visible;
form, title and signing wait behind one summary line ("fragment · no title · anonymous — change")
that expands to those controls. Every composer states signing in words before anything is sent:
"signing as moth light." / "anonymous." — with "as last time" when the choice was carried over, and
"as this thread asks" when the thread has locked it. Nothing about signing changes silently.

**Read back.** Both composers offer "read it back": the stitch typeset exactly as readers will see
it, in place in the thread (for an opening, under its title), under "once added, a stitch stays.
short is fine." Turning it off returns to the same words, still editable. Reading back is a pause,
never a gate.

**The seed, made legible.** Tapping the seed word anywhere it appears shows its one-line gloss
("hoarfrost — white frost on grass.") from the client's table; tapping again settles it. There is
no daily swap and no "add the seed itself": the seed stays an optional nudge, inserted at the
cursor by "use seed" as before.
## Playtest additions — ideas 7–11 (`docs/shots/` holds the captures)

**7. Colophon before you knot.** The knot-confirm sheet previews the finished colophon: the closing knot, the named hands in order with their marks at colophon size, and "anonymous hands leave no mark." Names only — no hand or signed counts anywhere in the preview.

**8. Share slips.** After knotting, the slip is offered at once in its own sheet. A thread's share sheet opens on a paper-slip preview labelled "shows everyone's words." and offers system share (with the slip image attached where the browser allows files), copy as text, copy link, and save as image. From a knot note, "share this stitch" makes a narrow slip — only those words, "stitch 3 of 7", the byline as authored — with the same three ways out. Nothing counts; a slip carries words and bylines, never tallies.

**9. Invite a writer, with taster.** A stitch note gains "invite a writer" beside follow. The sheet's rows show one recent line by that writer; a writer already invited to the thread reads "invited" and its row is disabled (the client also refuses a second invite to the same writer in the same thread). Sending confirms quietly: "invited marrow."

**10. Invite one hand from outside.** The share sheet on an open thread offers "ask someone for the next stitch": an editable line ("write a few words with me.") with a link to `/t/<id>?next`. Opening it lands on the composer; a signed-out reader reads freely and is asked to sign in only when writing starts.

**11. Hand offered at the right moment.** After the first named stitch, a sheet (never a toast, so nothing can cover it) offers the hand pad — previewed at colophon size — with a line on where the mark appears (beside named stitches, on the page, in the colophon) and "not now" to leave it. The typed-initials way in stays inside the pad, reused as-is.

## Out of scope (recorded, not built in v1)
Auto-knot after 7 idle days · moderation queue behind Report · weekly themes · push notifications · editing a pen name.
