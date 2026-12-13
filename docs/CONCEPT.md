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

**Q2 Threads.** A thread can split into **strands** (strands round, below; it began linear, no forks). Opener picks a **form**: Story · Poem · Lyric · Fragment (default Fragment), locked.
Optional **title** by the opener, max 6 words, locked; without one, the opening words stand in (italic).
Per strand: max **8 stitches or 500 words** → that strand knots (round 3, decision 1; was 10). The opener may **knot a strand** after its 3+ stitches; the thread itself knots when every strand has.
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
The promise is scoped (privacy F18, `docs/PRIVACY.md`): inside one thread a hand's stitches share colour and hand by
design (the reveal); across threads and to the writer, an anonymous stitch is never linkable.

**Q6 Timeline.** Three tabs: **Open** (default — unknotted threads you can stitch, in rotating stretches; see idea 5 below),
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
## Open stops burying mid-thread (playtest idea 5)

**The rotation.** Open no longer sorts fewest stitches first. Open threads sit in three stretches
of a thread's life — just opened (the opening and at most one reply), moving (mid-thread), and
nearly knotted (the last three stitches before the cap) — and the feed rotates one slot at a time:
just opened, moving, nearly knotted, repeat. While every stretch still has threads, a third of
the slots are fresh, a third are moving, and a third are nearly knotted; a stretch that runs out
is passed over. Mid-thread threads, which fewest-first sank below every fresh opening until they
stalled, now always reach the top of the feed in turn. (This is the hybrid interleave from the
scale simulation: knotted 77.0% against 55.8%, stalled 7.2% against 18.9%.)

**Still, day by day.** Within a stretch, order is a hash of the local day, the reader, and the
thread id. The same day, the same reader, and the same threads always produce the same order —
nothing jumps on re-render or as the hours pass — and the order turns over at local midnight,
differently for each reader. A thread that arrives mid-day slots in by hash without disturbing
the order of the rest of its stretch.

**Ageing promotion.** A thread with 3 or more stitches that has rested untouched for 3 or more
whole local days heads the queue of its stretch, so it reaches an early slot in the rotation
instead of waiting behind every newer thread. Just-opened threads never promote: under 3
stitches they already hold the fresh slots.

**Nothing is shown.** No stretch names, no stitch counts, no promotion marks, and no reason for
a thread's place ever reach the reader. Every open, not-full thread is still listed (reading is
free; only a blocked opening hand removes one), and Knotted and Following are unchanged.
## Playtest round — writing without friction (ideas 2, 3, 4, 6)

**Drafts that rest.** Both composers autosave on this device — a stitch draft per thread, one draft
for a thread not yet opened. Closing says nothing; there is no warning and no discard-by-accident.
Reopening finds the words under a quiet "kept aside · discard" row, the one explicit way to let them
go. While any draft rests, the Open feed shows one line, "a draft is resting in <thread>." (or
"a draft is resting, not yet opened."), and no line at all otherwise. Publishing spends the draft.
Drafts never leave the device and are never a count, a badge, or a nudge.

**Words first, signing stated.** The new-thread sheet opens on the textarea with the seed visible,
focused. Under it a quiet chips row names every option from the start — form, title, tags,
language, signing — each chip showing its filled value once set ("#night shift", the detected
language's name, "signed as moth light") and opening its one field in place. Nothing hides
behind prose a first-time writer has to guess at. Every composer states signing in words before anything is sent:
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

## Round 3 discovery — the core contract (WP0, landed)

Binding decisions live in `docs/plans/round-3-discovery.md`. WP0 landed the contract, domain rules
and simulator below; WP1–WP3 build the UI on top. Where the plan left a shape open, the choice made
here is recorded so the UI work packages build to it.

**Types (`src/domain/types.ts`).** `Thread.tags: string[]` (0–3, set once by the opener) and
`Thread.lang: string` (a BCP-47 primary subtag) are required. There is no `rank` field anywhere
client-facing (privacy F4): the opaque ordering signal never leaves the server/sim boundary, and
clients receive already-ordered projections. `Me.readLanguages: string[]` and `ClientState.readLanguages: string[]`
(the effective list, so signed-out readers have one too) are required; `[]` means all languages.
`WriterProfile.publicStats: PublicStats | null`, with `PublicStats = { threadsStitched; keptCount; asOf }`
(`asOf` is the UTC date the snapshot was taken), fetched per profile via `getPublicStats(penName)` —
never a bulk map of every writer in app state (privacy F7). `MyStats = { threadsStitched; keptCount;
anonymousStitches; namedStitches }`. `SearchQuery = { q; scope?: "all" | "writers" | "tags" | "threads";
allLanguages?: boolean; limit?: number }` and `SearchResults` groups writers (`{ penName; handMark }`),
tags (`{ tag }` — no counts anywhere, privacy F9) and thread rows (`SearchThreadResult { threadId; heading;
form; lang; tags; snippet; byline; day }`, privacy F3): only what the row renders — a windowed snippet
(match ± a few words, ranges recomputed on the window), a byline only when the matched stitch was
signed named and visible to this reader, and the opening day coarsened to the UTC day. No full thread,
no matched-stitch id, no hands, no rank, no exact times. `ClientState.feedRotationKey` carries the
prototype stand-in for the open-feed rotation secret (privacy F20): random per day, never derived from
the reader; a backend keeps it server-side and returns ordered ids.

**Domain rules (`src/domain/rules.ts`).** `THREAD_MAX_STITCHES = 8`; the 500-word cap is unchanged.
`TAG_MAX = 3`, `TAG_MAX_LENGTH = 24`. `normalizeTag(raw)` is forgiving (NFC, trimmed, lowercased, one
leading `#` removed, space and hyphen runs collapsed to one separator) and returns `null` unless what
remains is 1–24 characters of letters, numbers, single spaces and single hyphens.
`validateTags(tags)` is strict: at most 3, each tag exactly its own normalisation, no duplicates,
returning `{ ok: true }` or `{ ok: false; reason }` with reason `too-many` | `invalid-tag` | `duplicate`.
`detectLanguage(text)` decides by script first — Han, Kana, Hangul, Cyrillic, Greek, Arabic, Hebrew,
Devanagari, Thai map to `zh` (Han alone), `ja` (any Kana, Han included), `ko`, `ru`/`uk` (Cyrillic
split by letter inventory and distinctive words), `el`, `ar`/`fa`/`ur` (Arabic script split the same
way), `he`, `hi`, `th` — when the leading script holds at least half the letters (and at least 3), so a
quoted phrase in another script does not flip a stitch; text in one script alone decides on a letter
or two. Latin text falls to stopword scores for en, es, fr, pt, de, it, nl, ca (lowercased NFC tokens,
exact and accent-folded readings both counting, so unaccented writing still lands), nudged by
characteristic letters (ñ → es, ã/õ → pt, ß and ä/ö/ü → de), ties broken en, de, fr, es, pt, it, ca, nl
except at low evidence (at most two points), where a tie reads `"und"` rather than guessing; nothing
at all to go on is likewise `"und"`.
`languageName(code)` uses `Intl.DisplayNames` and falls back to the code; `primaryLanguageSubtag` and
`normalizeReadLanguages` reduce codes like `en-US` to primaries, de-duplicated. `inReaderLanguages(thread,
langs)` is true for an empty list, else membership by primary subtag — and true for an undetermined
thread (`"und"` or `""`) under every list: no evidence of a mismatch, so it shows for all readers. The Open, Knotted and Following
feeds filter by `state.readLanguages`; the seed strip (`seedFeed`) is deliberately not filtered — the
decision names those three feeds.
`publicStats(threads, penName, keepsBy, asOf)` counts threads with at least one named stitch by the pen
name and keeps of those threads by everyone else (`keepsBy` maps thread id → keeper pen names);
anonymous stitches never count. `myStats(state, keepsBy?)` counts my stitches live, anonymous included;
its `keptCount` is 0 without `keepsBy` because a bare snapshot knows only my own keeps.
`parseSearch(q)` returns `{ scope, term }`: a leading `#` means the tags scope, `@` writers only,
else all. `foldForSearch` lowercases and strips accents (ß → ss, æ → ae, œ → oe); `trigramSimilarity(a, b)` is
Jaccard over padded trigrams of the folded forms; `tokenMatchScore` tiers exact (1) above prefix (0.8),
then a Han/Kana/Hangul query found inside a longer token (0.7 — unigram/bigram substring, so a
one-character or non-initial CJK query still matches, flows#2), then fuzzy (trigram similarity × 0.6,
floored at 0.35 similarity, behind a length-ratio pre-filter), so fuzzy can never outrank a prefix; a
query extending a token by over two characters is no prefix hit (flows#5). `highlightRanges(text, q)`
returns merged spans in the original text — accents and combining marks intact — for every token tied
at each query token's best score, marking only the matched characters on prefix and contained hits.

**Client seam (`src/data/client.ts`, `src/data/errors.ts`).** `openThread` gains required `tags: string[]`
and optional `lang?: string`; the client normalises tags (invalid, duplicate or over-many tags reject
with the new `invalid-tags` error code) and auto-detects `lang` from the opening when omitted or
unusable, reducing an override to its primary subtag. `search(query)` is async and backend-shaped; the
client does the matching and the UI never searches the snapshot itself (the full contract is the
`search` docblock in `src/data/client.ts`, code#13). A `#`/`@` prefix in `q` wins over an explicit
`scope`; the tags scope returns the matching tag rows plus the threads carrying a matching tag, scored
by the tag alone. `limit` caps each group (default 20; ≤ 0 gives empty groups, non-finite falls back
to the default). Thread results and the tag corpus are filtered by the reader languages unless
`allLanguages`; the writers group is not language-filtered (pen names have no language). The reader's
blocks apply before scoring and every projection, from the session (privacy F8). Thread score
is the best of title, tag and best visible stitch; the windowed snippet and byline come from the best
stitch, or are both null when only a title or tag matched. Ordering is relevance, then the server-internal
frozen rank bucket, then newest first, then id — never a hand, and never a rank in the payload.
`suggestTags(prefix)` returns existing tags from the reader-visible corpus only (privacy F17):
whole-tag prefix matches first, then token matches, alphabetical among ties, at most 10.
`setReadLanguages(langs)` normalises to primary subtags and applies
signed in or out. `getMyStats()` is live and returns zeros while signed out;
`getPublicStats(penName)` fetches one writer's frozen numbers per profile.

**Simulator (`src/sim/`).** Search lives in `src/sim/search.ts` (`runSearch`, `suggestTagsFromThreads`)
over a snapshot projection of the internal threads, so an anonymous stitch's owner does not exist to
leak; the client projects threads for search without cloning a full snapshot (code#8), highlights
only the returned page, and passes its rank as an internal map; search is fast over
2,000 threads (a perf test through `client.search` budgets 1s). Keeps are tracked per thread (`keepsBy`, seeded on the seed
threads, kept in step by `toggleKeep`). The public snapshot and the frozen rank map recompute only at
the UTC boundary instant, over data created before it (privacy F5) — whenever the job runs, the first
commit after midnight cannot land its own work in that day's numbers; same-day named work stays out of
the public numbers until the boundary, and anonymous work never enters them at any boundary. The
snapshot map stays server-side in the sim and is fetched per profile (`getPublicStats`). Rank is
computed into that frozen map from keeps × 3 + continuations × 2 + recency × 2 (recency fading linearly
over 7 days from the last stitch, measured at the boundary), bucketed coarsely before it orders search,
and passed to `runSearch` as an internal map; no rank field exists on any snapshot thread or search row.
All sim ids (threads, stitches, hands, accounts, notices, marks, seeds) are random and non-sequential
(privacy F15), with one exception (ruling R9): seed thread, stitch and hand ids are deterministic
(`thread-seed-<seedKey>` and kin) so shared links and reloads to seeded content resolve in any
browser; runtime-created ids stay random. Stored worlds from before the ruling keep their old
random seed ids (seed-merge leaves stored threads untouched). Drafts are keyed per identity (privacy F11): a snapshot carries only the current
owner's bucket. Invitees are named only when the inviter has a named stitch in the thread (privacy
F12), and the bell quotes only a notice's own recorded stitch (privacy F16).
Persisted state is v6 (`st-sim-v6` keys): the migrator accepts v4/v5/v6, reading the v6 keys first
and then the v5 and v4 keys those versions actually live under (clearing the legacy keys once the
migrated state is persisted as v6). Older threads open with `tags: []` and `lang: detectLanguage(opening)`;
stored tags and languages are normalised like the open path (tags through `normalizeTag`, de-duplicated
and capped; language reduced to its primary subtag or re-detected). Identities and reader lists start
with `readLanguages: []`, the snapshot starts empty (its `asOf` forces recomputation), and `keepsBy`
is reconstructed from my own keeps alone — my pen name on every thread I kept — because other writers'
pre-v6 keeps were never stored anywhere: their public kept counts genuinely restart at the upgrade,
while threads-stitched carries over. Seed corpus: all 27 original
threads carry tags (two were trimmed to the 8-stitch cap), plus 8 new non-English threads — es ×2,
fr ×2, pt, ja, de, ko — with tags in their language, openings detected as their stated language;
37 threads in all (12 knotted; the last two are the strand seeds below). Ambient openings (18, six non-English) carry tags and language;
ambient stitches (52, twelve non-English) prefer the thread's language and fall back to any.

**Tags, language and the meta line (WP1, shipped).** The new-thread chips row now carries the tags
(tags listed on their chip as "#casa, #noche" when set). Behind
the tags chip, the tag field commits a chip on Enter or comma, Backspace on an empty field removes the last chip,
and each chip has its own remove button. At most 3 tags; an invalid, duplicate or fourth tag says why
inline under the field ("a tag is up to 24 letters, numbers, spaces or hyphens." / "that tag is already
there." / "up to 3 tags."). Existing spellings suggest themselves from `client.suggestTags` as a quiet
combobox listbox (arrows move, Enter or click picks, Escape settles) so tags converge. Below the tags,
the detected language reads "in english — change"; detection follows the opening as it is typed until
the writer picks another language from the select, and the pick then holds however the words change.
Publishing sends the tags and the effective language; opening with nothing detected leaves the language
to the client. A resting new-thread draft now also keeps its tags and language pick, restored (and
re-normalised) on reopen. In the reading meta line, each tag is a quiet "#tag" link to
`/search?q=%23tag`, and the thread's language name appears only when the thread sits outside the
reader's languages (a thread reached by a link; the feeds already filter those out). The 8-stitch cap
replaced every "10" in compose and reading copy and fixtures; no other thread-count copy existed there.
## Universal search (WP2, round 3)

One search entry lives in the header — a quiet icon button, and the `/` key from anywhere that is
not a text field — opening the same search on every width (centred sheet wide, bottom drawer on
phones). `/search?q=…` is the shareable page for the same panel; words arrive there from a tag link,
a see-all or a copied address and land on exactly those results, but typing never writes them back
into the address (privacy F10) — only an explicit submit does. The header sheet forgets its words
when it closes, for the same reason.
The words settle for 150ms, then `client.search` runs; the UI never searches the snapshot itself, and
while a new search is pending the panel says "searching." rather than presenting the previous rows as
current. Results come in three groups, in this order: writers, tags, threads — except a `#` tag
search, which shows the threads carrying that tag first and the tag row last (flows#4), so a meta-line
tag link lands on threads, not only on the tag itself. The sheet shows five per group
with a quiet "see all." to the page whenever a sixth exists (the fetch asks for one more than it
shows, so see-all is exact); the page shows each group in full and pages by `limit` behind one
"more." button.

A thread row shows its title or its opening words, then a window of the matched stitch's words
(match ± a few words, never the whole stitch) with the client's highlight ranges marked. Any byline
is set only when the matched stitch itself was signed named and is visible to this reader: "— pen
name". An anonymous match —
and a title- or tag-only match — shows no byline, no hand and no "by", whatever else the thread
holds. Writer rows are the pen name with the hand mark at small size, linked to the profile; tag
rows are "#tag" linked to their tag search, with no counts anywhere. A leading `#` searches tags and
the threads carrying them (above) and `@` writers only, said quietly under the input ("tags only." /
"writers only."); when the
reader's languages filter anything, an "all languages." toggle switches the search to every
language. With no words yet, today's seed and a few visible tags offer gentle starting points;
with words that match nothing, the panel says "nothing here yet. try fewer letters."

Arrows move through the results with focus staying in the input (the active row is named to screen
readers, and only the count is announced, in a screen-reader-only live line); Enter opens the row,
or submits the words to the page; Escape closes the sheet. Typing keeps its nib sounds and the sheet
its open/close sounds — no new sound names. The server-internal frozen rank orders silently behind
relevance and never appears in a payload; a DOM test asserts no rank value appears on the sheet or
the page. Captures:
`docs/shots/search-*.png`.
## Round 3 discovery — profiles, /me, languages (WP3)

**Writer profile line.** Under the pen name, `/w/<pen name>` shows one quiet line from the frozen
daily snapshot (`WriterProfile.publicStats`), never live numbers: "14 threads stitched · kept 31
times", with singulars ("1 thread stitched · kept 1 time"). A half at zero hides; the whole line
hides when both halves are zero or no snapshot exists. The line carries `title="as of <asOf>"`. It
is the only public count anywhere — no follower counts, no stitch tallies — and these numbers never
rank or sort writers and never appear on cards.

**Your writing, only you.** `/me` opens its private block, "your writing — only you see this.",
with the live `myStats` from the client: threads stitched, named stitches, anonymous stitches and
keeps by others, anonymous work included, as quiet mono lines with terminal periods ("3 anonymous
stitches."). Below "your threads" sits "your anonymous stitches — only you see these.", listing —
newest anonymous stitch first, as ordinary reading cards — every thread holding one of my
anonymous stitches. Anonymous work is listed only here, only to me; it never enters the public
line at any snapshot boundary.

**Languages I read.** A quiet checkbox list of the common languages — one shared domain list of
twenty-four (display names from `Intl.DisplayNames`, lowercased in UI copy) — and an "all languages"
row sits under "languages i read" on `/me` — signed in or signed out — with a shortcut to that
section in the account menu. Unticking "all languages" materialises the browser preselection;
a browser outside the common list stands verbatim rather than materialising to the empty
(all-languages) list.
The stored list is `ClientState.readLanguages` (`Me.readLanguages` while signed in); an empty list
means all languages. While the list is empty, the boxes show the browser's languages
(`navigator.languages` as primaries) as the preselection, standing ready disabled under "all
languages"; unticking "all languages" materialises that preselection, and ticking it stores the
empty list. Unticking the last language likewise stores the empty list (all). Codes outside the
common twenty already stored are preserved through toggles. A fresh reader's client already
defaults the effective list to the browser languages at hydrate (WP0), signed in or out, and
sign-in carries it into the account, so no provider-side seeding was needed; the feeds and search
filter by the effective list exactly as before.

**Rank stays invisible.** There is no rank field in any client-facing shape (privacy F4): ordering
happens server-side over the frozen, bucketed signal, and clients receive already-ordered rows. A DOM
test renders the writer profile and `/me` and asserts no rank value or `data-rank` attribute appears —
not as text, not as an attribute.

## Daily line — the core contract (WP0, landed)

Binding decisions live in `docs/plans/daily-line.md`; the Opus rulings at its top (T1–T7) win on
any conflict with the chair text. WP0 landed the contract, domain rules and simulator below;
WP1–WP3 build the daily block, the line composer and the wall on top.

**Types (`src/domain/types.ts`).** `Thread.dailyLineId: string | null` is required: the id of the
line the thread was opened on, or null for an ordinary thread. The head words are never stored on
the thread — they resolve from the shard line table by id, so copies cannot drift — and the head
is never a hand among the stitches: no colour, no colophon place, no word or stitch count.
`Thread.dailyLineHead: string | null` is that resolution, derived at serve time whenever the
seam serves a thread (integration round) and null exactly when the id is null or no longer
resolves; stored threads carry the id only, and a stored copy of the words is dropped unread.
`ClientState.dailyLine?: DailyLine | null` (`{ id; text; date; lang }`, date the local spool day)
carries today's line for the reader's shard; null hides the card.
`FeedCard.dailyLineId`/`dailyLineHead` carry the same pair on every card
(feed, profile, search — D-50, below), assembled from the thread beside
the counts; the head counts in none of them. `DailyWallCard = { threadId;
text }` is the wall's whole projection. `NewThreadDraft.dailyLineId?: string | null` makes a
resting line draft the new-thread draft plus this id (restore revalidates it like any opening id;
the simulator's draft comparison carries it, and a draft holding only the id still rests nothing).

**Shard and picking (`src/domain/rules.ts`, `src/sim/seed/daily-lines.ts`).** The shard is the
first language read, else the browser's first, else English (`dailyLineShard`). Tables live with
the seed words: English 42 lines, Spanish and Japanese 28 each, authored natively (ruling T4);
every other shard falls back to the English table, sharing that day's English entry. Each line is
concrete, plain, mid-sentence and at most twelve words, with no dates or news. `dailyLineIndex`
walks a per-shard permutation of the table one step per local day, so for either table size no
line repeats within fourteen days (tested over 400 days). Line ids read `en-017`-style;
`dailyLineForDate(date, shard)` and `resolveDailyLine(id)` (null for anything unrecognised) live
in the sim's seed module beside the tables. One line per local spool day per shard, the same for
every reader of the shard, turning over at local midnight like the spool.

**Domain rules (`src/domain/rules.ts`).** `DAILY_WALL_MAX = 6`. `dailyDoors(state,
excludeThreadIds?)` returns at most one thread per stretch — just opened, moving, nearly
knotted, in the Open rotation order — longest-waiting first within a stretch (oldest last
stitch), ties by a hash of local date, shard and thread id, so the same date and shard always
pick the same doors in the same order. Eligible means open, not full, in the reader's languages,
not opened by a blocked hand, and not ending with the reader's own stitch; a stretch with none
eligible is passed over (the strip hides under three, ruling T2). Stitching a door ends it with
my stitch, so the next pick drops it and the next waiting thread stands in its stretch; the
exclude list refills a used slot explicitly. Doors are plumbing: no name, count or reason for a
door's place ever reaches the reader. `seedPlacement(text, seed)` buckets "found" | "not-found"
by whole-word match on folded forms (a Han, Kana or Hangul seed may sit inside a longer token);
it exists for the share clause only, fails open, and is never a verdict on the writing.

**Client seam (`src/data/client.ts`).** `openThread` gains optional `dailyLineId`, checked
against today's line for the opener's shard: a stale or wrong-shard id opens an ordinary headless
thread (`dailyLineId: null`) and never blocks publishing; head words spend no spool and count
toward neither cap. `getDailyWall(lineId)` is the one new method — optional in the seam (a client
without it has no wall), required in the simulator: at most six words-only cards for that line,
my own continuations and blocked openings excluded, ordered by a stable hash of local date,
viewer, line and thread (ruling T3) so reopening the sheet never reshuffles. An unknown line id
returns no cards. Gating the wall behind a publish today is the caller's (WP2/WP3), as the plan
puts it; the seam only serves words. In search, the head scores as title-like text: a thread
matched only by its head carries no snippet and no matched-stitch id (the WP0 gate, tested on
the v2 search rows), because the head is a given of the day with no hand to name; the card
still carries the head. `openThread` also carries the frozen contract's required
`clientMutationId` — a retry with the same key returns the existing thread with its head,
one debit, detected before the line check. These additions are recorded as ADR D-50
(`docs/backend/00-decisions.md`); backend support is plan 18
(`docs/backend/18-daily-line.md`), and until it lands a client may omit the wall, hide the
card with a null line, or ignore the id and open headless.

**Simulator (`src/sim/`).** Persisted state is v7 (`st-sim-v7` keys): the migrator accepts
v4/v5/v6, reading the v7 keys first and then the legacy keys, clearing them once migrated state
is persisted as v7. Stored line ids that no longer resolve against the tables drop to null;
older threads open headless. The same migrator backfills the frozen contract's required
fields (claimed, the per-unit spool seeded from the old word pool) and drops what the
freeze removed (rank, the bulk public-stats map), so a pre-freeze browser lands on v7
in one step. The first four open English seed threads stand as continuations of
today's line, and ambient arrivals (about four in ten) open on today's head for their shard on
the simulated clock, so the wall grows through the day. Yesterday's line threads stay open with
their old ids; missing a day misses one line, never standing.

**Open item (ruling T5).** The backlog and idle-expiry gate is a backend concern: no idle expiry
and no 10k-user backlog simulation ship in the prototype. If the modelled flood ever threatens
knotting, expiry is decided in simulation before any feed treatment touches it.

## Daily line on Open — the today block and doors (WP1, shipped)

Binding rulings T1 and T2 (`docs/plans/daily-line.md`) shape the top of the Open tab, above
the feed and under the your-move lines: **one today block, then the doors strip, then the
feed** (the start-a-thread prompt heads the feed itself, after the doors).

**The today block.** The seed strip and the line card are one band, not two. Today's line
leads it (Opus taste round): the quiet micro label "today's line.", the line in serif
italic, then one secondary "continue it." button (WP2's `DailyLineButton`) — the block's
one line action, opening the line composer with the head pinned; there is no separate
invitation sentence. After a first publish today, a quiet "see other lines from today."
link stands under the line, opening the same wall sheet the line threads carry. Below
the line sits the seed section exactly as before — its label, the seed word and its gloss,
the explanation line, the compact seed rows, and the "start a thread on <seed>" door —
working unchanged (ruling T7: the seed keeps working exactly as today for writers who
ignore the line), with `seed.reveal` on the first showing only. The hide/show control
sits on the same baseline as the first label, top right; collapsing leaves that label
and hides the whole block body, line and seed together, for the session (without a
line, the seed label and word stay as the collapsed summary, as before). A null line
hides only the line part; no seed shows a line-only band; neither renders nothing. At
zero words left (signed in) the continue door gives way to the footer "no words left
today." — the line still shows, the door does not, and the wall link stays. Signed out,
the button opens sign-in, like the seed door.

**Three doors.** Three compact rows, one standing thread per stretch from `dailyDoors`:
the thread's opening words clipped to one line, then a quiet stretch label — "just
opened." / "moving." / "nearly knotted." These labels are the one place a stretch is named
(ruling T2 over idea 5's nothing-shown feed ordering); there is no other chrome, no count,
no name for the strip beyond its aria label. Reading is free and passing changes nothing;
a stitchable door lands on `#add` like the feed cards. When this hand cannot stitch at a
door, the row's footer says why in words before any tap: "no words left today." at zero
spool, else the thread's own reason in the composer's words ("you wrote last — wait for
another hand." / "your two stitches are in."). Signed out there is no footer. Stitching a
door ends it with my stitch, so the domain pick drops it and the next waiting thread
refills that stretch's slot; the strip stays three rows while three stretches have anyone
waiting. Under three eligible doors the strip hides entirely — an empty room is never
announced, and the today block stands alone.
## Daily line — the line composer and the published sheet (WP2, shipped)

Binding decisions live in `docs/plans/daily-line.md`; the Opus rulings at its top (T1–T7) win on
any conflict with the chair text. WP2 lands the line composer, the share artifact and the
share-first published sheet; WP1 builds the today block that opens the composer, and WP3 the
reveal wall and the thread's head presentation.

**The line composer.** The today block's quiet secondary button reads "continue it."
(`DailyLineButton`, exported from `@/features/compose`; it renders nothing while the client
carries no line for this reader). It opens the ordinary new-thread sheet with one change:
today's line pins above the textarea under the label "today's line.", typeset in serif
italic and uneditable — the head is never part of the textarea, its words spend no spool and
count toward neither cap, and it carries no hand, colour or byline. The seed row and its
gloss sit between the head and the textarea, exactly as the seed sits in every composer;
form, title, tags, language and signing sit in the chips row under the textarea, signing is
stated in words before sending, and the footer states the word and spool counts as always.
"Ignoring the line" is not a state the interface can notice: a four-word continuation that
never touches the seed or the head's sense publishes identically and keeps the day (ruling
T7). "Read it back" typesets the head above the draft under "once added, a stitch stays.
short is fine.", as readers will see the thread begin.

**The id through drafts and publishing.** A line opening carries `dailyLineId` (the unit the
simulator validates, never the words) through the resting new-thread draft and into
`openThread`. A draft started from the line pins the sheet from any entry point when it
reopens, so the head the words were kept aside under is the head they publish under; a
draft whose id no longer matches today's line revalidates to an ordinary opening — the
words still rest, they open headless, and nothing warns. The ordinary sheet is untouched:
no pin, no id, same form.

**The published sheet, share first.** Publishing a thread the client accepted as a line
thread (its `dailyLineId` came back set) does not navigate at once. A quiet sheet offers
the share slip first — a preview of the plain-text artifact, labelled only by what it is,
with copy as its primary act — and only closing that sheet lands the writer in their own
thread, where the wall entry (WP3) then appears. The copy button is reachable before the
wall exists and never depends on it. A confirmed copy plays the existing `share` sound;
a failure is stated in words ("couldn't copy the text. try again.") and the sheet stays.
The hand-mark offer, when one is due, is deferred until the sheet closes, so exactly one
sheet ever covers the thread; the toast and the focus landing ride along with the delayed
navigation. Ordinary publishes finish at once, as before — and so does a stitch published
into an existing line thread: the chair plan gives the share-first sheet to the line
opening only, so no sheet follows a continuation (integration round, checked against the
plan and left as WP2 built it).

**The artifact (`src/features/share/daily-share.ts`).** Plain text, built on the device,
copied only by the writer, quoting only the shared line — never any stitch, including the
writer's own:

```text
stitched thoughts · 12 dec · today's line
"the ferry was late again, and"
you continued · fragment · still open
read the whole thread · stitchedthoughts.com/t/<id>
```

Once knotted, the state reads "knotted · 5 hands" in place of "still open" (hands are
already public on knotted threads, so nothing new is disclosed). A named opening reads
"you continued as moth light."; an anonymous one adds nothing. When the opening places
today's seed (the domain's whole-word `seedPlacement`, fail-open, never a verdict shown
anywhere), one clause joins the state line: "seed mending fell near the close." The link
names reading first (`/t/<id>`), never the composer. No dot row, no counts beyond the
knotted hands the thread already shows, no times, no colours.
## Daily line — the wall (WP3)

Binding decisions live in `docs/plans/daily-line.md`; the Opus rulings at its top (T1–T7) win on
any conflict with the chair text. WP3 landed the reveal wall and the reading of a line thread;
WP1 (the daily block and doors) and WP2 (the line composer and published sheet) build beside it.

**The door.** One quiet door sits in the thread's action row — "see other lines from today." —
beside share, keep and invite. It appears only on a thread opened from today's line,
after a first publish today (any publish today unlocks the wall; the thread door itself
stands on today's continuations alone — ordinary threads carry none, and yesterday's
wall does not exist), and only when the client serves the wall seam (`getDailyWall`); a
client without it has no door. The today block offers the same sheet separately after a
publish (see the today block above). It is offered, never imposed: nothing opens over
the thread or its share slip, and the feed cards carry no wall door.

**The sheet.** Opening the door fetches the sample fresh and shows it as served, in the client's
stable per-viewer-per-day order (ruling T3), so reopening never reshuffles; the sheet renders
the words only — no bylines, times, counts or colours cross it, and the sheet never re-sorts,
six at most, each card clamped to five lines. Today's line stands at the sheet's head as context. With no continuations yet it
says "few lines so far." Tapping a card opens its real thread at the composer, where signing
appears as authored and every normal stitching rule applies (never two in a row, at most two
per hand, the spool) — the words are the only thing the wall hides. Report is the one act the
sheet keeps: it reports the continuation's opening stitch and removes the card at once
("reported."; a second report reads "already reported." and still removes it). Removal lasts
for the visit — the seam carries no wall-report state, so a later visit re-serves the card
until a backend filters reported continuations server-side (a contract gap WP3 records, not
one it fills).

**Reading a line thread.** A line thread carries one meta line, "began with today's line.",
in the feed card and on the thread page alike. On the day itself the head stands above stitch
one as a given — today's words in serif italic with no label over them (the meta line
already names the head), no knot, number, colour or byline, and never a place in the colophon. Threads store only the line id; the seam
derives `dailyLineHead` from it at serve time (integration round), so a past day's thread
typesets the head it began with above stitch one exactly as today's does, under the same
meta line — the head words still never count toward caps or spool and carry no hand. Yesterday's
line threads stay open and stitchable exactly as ordinary threads. Captures:
`docs/shots/dl-*.png`.

## Daily line on the full backend (merge with plans 01–17, 14a/14b/14c)

The daily line now ships on the completed backend branch. Screens read through the paged
HTTP read actions and the server decides sim vs HTTP mode; the write-first gate (plan 15)
carries the composer in both modes. The line survives the gate untouched: a signed-out line
opening is held as a draft carrying its line id, and publishing after the claim revalidates
that id against today's line exactly like a live pin — the share-first sheet, the head and
the wall behave as above in sim mode. Signed out, every composer opens freely and asks for
a pen name only at publish. Until plan 18 (`docs/backend/18-daily-line.md`) gives the
backend daily-line support, HTTP mode degrades quietly by design: snapshots carry no line
(the today block shows the seed only), threads and feed cards serve null line fields, any
line id opens headless, and no wall crosses the seam. The conformance suite's HTTP-arm daily
rows assert exactly that degradation; the sim arm keeps the full D-50 rows.

## Strands — the core contract (ST0, landed)

Binding rules and plan: `docs/plans/strands-rules.md` and `docs/plans/strands-plan.md`
(copies of the strands round brief); ADR D-52 in `docs/backend/00-decisions.md`. ST0
lands the contract, domain rules and simulator only — no surface draws a split yet
(ST1–ST3), and the backend follows in plan 19 (`docs/backend/19-strands.md`).

**What a strand is.** Every stitch records the stitch it continues (`parentStitchId`;
the opening has none). A strand is the path from the opening to an end stitch;
`Thread.strands` lists every end in creation order (the original strand first, then
each split's strand by when its first stitch published), and a stitch's number in the
reading column is its depth on its strand — the shared prefix keeps its numbers.
A writer always continues the stitch they were reading: publishing after a stitch
that has since gained an unseen continuation is never silent — it returns
`thread-moved` carrying the new stitches, spends nothing, and keeps the draft; the
writer then adds theirs after the new end or starts a strand from where they were.

**Limits, all per strand unless said otherwise.** At most 3 strands per thread;
a stitch takes at most 2 continuations; deliberately splitting offers itself only
on a stitch that already has a continuation (`canSplitFrom` — otherwise nothing
shows). Caps are per strand: 8 stitches or 500 words (1500 graphemes in char mode)
along the path. Never twice-in-row along the path (you cannot continue your own
stitch, wherever it sits); max 2 stitches per hand still counts the whole thread.
Knots are per strand: a strand knots at its cap or by the opener (after 3+ stitches
on that strand); the thread is knotted only when every strand is, and an open feed
keeps a thread while any strand is open. A stitch notifies writers on its own path
only. Hands, colours, the colophon and kept days stay per thread. The reading
default — and the feed card's shown strand, slice and counts — is the strand with
the most recent stitch; strands are ordered by creation, never by popularity, and
nothing here is a score, a vote or a leaderboard. Copy vocabulary is "strand" and
"split" only.

**The seam.** `addStitch` gains `afterStitchId` (omitted = the default strand's end)
and `startStrand`; `knot(threadId, endStitchId?)` knots one strand (the default when
omitted). Publish order, pinned by tests: mutation retry, signature lock, collision,
targeted gates, split limits (`strand-limit`, `continuation-limit`), word room.
Helpers (`src/domain/strands.ts`): `strandOf`, `strandPaths`, `strandDepth`,
`defaultStrand`, `deriveStrands`, `childrenMap`, `descendantStitches`,
`sharedPrefixLength`, `parentIdOf`; `canSplitFrom` sits with the other gates in
`rules.ts`. The sim carried the full strand behaviour first; the conformance
suite's strand rows run must-match on both arms over the shared seam.

**Backend (plan 19, landed).** `stitches.parent_stitch_id` records the parent
(null on the opening) behind a composite foreign key to `(thread_id, id)`, so a
cross-thread parent is unrepresentable; `strand_knots` holds one row per knotted
strand end, and the thread knots when every current end has a row. The publish
transaction verdicts in the order above (spool spend-checked with the targeted
gates, debited only on a publish), the collision returns its unseen descendants
as data across the Server Action wire and back into the thrown error, the
insert trigger guards the parent path, and fan-out notifies the writers on the
new stitch's path only. Thread counters are whole-thread totals (at most
3 strands × 8 stitches); caps themselves are per strand. The open feed keeps a
thread while any strand path is under cap. Your-move keeps whole-thread
published-order semantics for now; its strand alignment is ST2's to coordinate.

**Simulator.** Storage v8 (`st-sim-v8`): older payloads migrate with linear parent
backfill. Two new seeds: "The Letter Box on Mill Lane" (2 strands of 4) and
"What the Loom Kept" (3 strands of 8/6/6, the 8-stitch strand knotted, mixed hands,
anonymous stitches). The simulator panel's strands group — "someone stitches while
i write" — stitches the loom thread's newest open end, so a composer aimed there
collides on publish, for trying the choice by hand.

## Strands — the diagram (ST1, shipped)

`ThreadDiagram` (`src/ui/thread-diagram/`, demoed on `/kit`) draws the whole
shape of a split thread — and only a split thread; an unsplit thread renders
nothing and reads exactly as before. The opening is a small tied knot (roots'
mark, not loom's beam); stitches are dots on organic coloured curves, each
segment in its hand's thread colour, parting at their real split depths —
a later split inside one strand still reads as a fork, because a shared
stitch sits between its strands' lanes. Every strand ends at the bottom
fringe in a tassel dyed by its last hand: tied with a bead when knotted,
loose when open. Under the tassels, each ending is a quiet button — its
first words in serif italic, then "8 stitches." and "knotted." when knotted —
under "this thread splits here." / "pick an ending.". Picking an ending
lights that path from its tassel up to the knot (the draw settles
bottom to top, staggered stitch by stitch; instant, unstaggered, under
reduced motion) while the other strands slacken — faded, and bowed a
touch more; the lit path pulls taut. The diagram then folds to a slim
strip: the same shape as a 40px miniature with the chosen path lit,
one tap to unfold. The component is pure SVG over a strands model
(`DiagramStrand[]` paths + the per-thread hand→colour map), driven by the
caller (`activeEndId`, `onPick`, `variant="full" | "strip"`); the layout's
slight irregularity is seeded by the stitch ids, so a thread always draws
the same way. `diagramStrandsFromThread` is the adapter ST2 builds its
props from. No strand is ever ranked, counted against another, or given a
hue of its own. Captures: `docs/shots/strands-diagram-*.png`.

## Strands — composer, card and bell (ST3, shipped)

Binding plan item 5 and 6, on the ST0 contract above and the founder's card rework
(title → excerpt → one footer meta row → actions → faint tag row). No new tokens,
no new `src/ui` primitives, no new sounds.

**The composer aims.** The stitch composer captures the stitch the writer is
continuing when it opens on a thread — the default strand's end as first read —
and carries it as `afterStitchId` on every publish. A stitch landing from another
hand while they write never moves that aim silently; it re-aims only on the
writer's own publish and on an explicit collision choice. The gate (`canAddStitch`
with a target) and the word limit read along the aim's strand: caps are per
strand, so on a split thread the room is the aim path's room under the 500-word
cap, and the limit reason says so in words — "this strand has room for 10 more
words." — while an unsplit thread keeps its "this thread has room…" copy exactly.

**The collision moment.** Publishing onto a stitch that gained an unseen
continuation answers `thread-moved`, and the composer opens a quiet panel in
place — never a modal, never a toast — above the still-editable draft:
"someone stitched while you wrote.", their stitch in serif with its hand-colour
knot and a byline (pen name, or "anonymous", with its word count),
"your words are kept.", then two stacked choices of equal weight:
"add mine after theirs." and "start a strand from where i was." Nothing is
auto-picked and nothing publishes until a choice is pressed; the writer may
edit their words first. Both choices retry with the same `clientMutationId` —
after the last unseen stitch, or as a sibling continuation of the stitch they
were on. A second move refreshes the panel (the strand choice still starts
from where the writer was); a refusal such as `strand-limit` toasts in words
and the panel stays for the other choice. A `thread-moved` verdict carrying
no stitches (the wire loses the payload until plan 19) falls back to the
quiet toast "someone stitched while you wrote. your words are kept." and the
draft is kept either way.

**The card footer.** A split thread names its strand count once, in its
read action — "read 3 strands." on the loom seed — never again in the
footer meta line (Opus taste round). The card body stays the default
strand's (ST0), and the hands part is the whole thread's
(`FeedCard.handCount`, per-thread by rules §6), not the bounded slice's.
An unsplit card says nothing about strands and reads exactly as before.

**The bell speaks for the path.** Notifications already follow the strand at
fan-out (ST0: a stitch notifies writers on its own path only); the row's copy
now says which path too. A stitch that is its parent's first continuation
"continued:" as before; a sibling that split the thread away reads
"started a strand:". The row quotes only the notice's own stitch behind its
hand-colour rule, named or "someone" exactly as before, and lands on
`?s=<that strand's end stitch>#new` — the reader arrives on the strand the
notice is about (ST2 consumes `?s=`; until it lands the parameter is inert).
Your-move lines are unchanged: their heads are derived server/sim-side (ST4)
and the line itself carries no path claim.

**Handoffs.** The aim capture point is where ST2's chosen strand plugs in:
today the composer aims at the default strand, and when the thread page
carries `?s=`, the aim follows the strand the writer is reading. Captures:
`docs/shots/st3-card-*.png`, `docs/shots/st3-collision-*.png`.

## Strands — reading a split thread (ST2, shipped)

Binding plan `docs/plans/strands-plan.md` §1–§4 and §6–§7 as they touch the thread
page; the diagram itself is ST1's (`<ThreadDiagram>` under `src/ui/thread-diagram`),
consumed here by the props in `src/features/reading/strands/model.ts`.

**Seeing the split, then reading one strand.** A split thread page opens on the
whole shape: ST1's diagram under the title, headed "this thread splits here." /
"pick an ending.", with the default strand (the most recent stitch's, rules §9)
already reading below it. Picking an ending lights its path from tassel to knot,
then the diagram folds to a slim strip pinned under the header; the strip is
tappable to unfold the whole thread again. The URL names the strand being read
(`?s=<endStitchId>`), and arriving with one folds the diagram from the first
paint. A bare `#new` landing without `?s=` stays on the default strand — naming
the moved strand in bell links is ST3's seam (below). Unsplit threads draw no
diagram and read exactly as before.

**Choosing inside the column.** Where the strands part (after the last stitch
every strand shares), the fork chooser offers one tab per ending: its thread
sample in hand colours, its ending's first words, its stitch count and knot
state, the current strand underlined. Choosing re-flows the column below the
split with a gentle cross-fade and follows the strip and URL. One chooser stands
in the column (after the shared trunk), not one per split stitch: a continuation
below the first split may itself hold two strands, so tabs name endings — the
founder's pick-by-ending — and re-flows below that first split whichever ending
is chosen. Stitch numbers, note counts ("stitch 5 of 5"), the new-since rule and
the `#new` landing all count along the strand being read; new stitches on
sibling strands stay silent in this reading (rules §7).

**Starting a strand.** A stitch that already has a continuation shows the quiet
"start a strand from here." in its stitch details, only when `canSplitFrom`
allows (signed in, open thread, one continuation so far, under three strands,
not my stitch, under two stitches of my own in the thread); otherwise nothing
shows. The door arms the composer at the foot of the page under "starting a
strand from this stitch." with a "cancel" — the composer itself, and publish
targeting (`afterStitchId` / `startStrand` through the client seam, plus the
`thread-moved` choice sheet), is ST3's work; the thread page already hands the
composer the strand being read as its thread, so its gate and read-back read
along that path.

**Knots and meta.** "Knot it" knots the strand being read ("knot this strand?",
"this strand will be complete. the others stay open.", no colophon preview —
the preview belongs to the finished thread); the sheet's slip is offered only
when the whole thread knots. A strand knotted while siblings stay open says so
quietly under its column ("this strand is knotted.") and its seam ends in the
closing knot. The meta line gains "3 strands." on the full page (after the
hands count); the feed card's copy of that meta is ST3's (plan §6). Hands,
colours and the colophon stay whole-thread; blocking a hand filters paths for
reading but invents no split (geometry is whole-thread, lengths renumber over
the visible path as they always have). Captures: `docs/shots/strands-*.png`.

## Out of scope (recorded, not built in v1)
Auto-knot after 7 idle days · moderation queue behind Report · weekly themes · push notifications · editing a pen name · daily-line backlog and idle expiry (backend gate, ruling T5).

## Founder feedback round — discoverability, cards, sound (ui1)

**Options you can see.** The new-thread sheet's quiet summary line hid form, title, tags,
language and signing behind a tap on prose; it is gone. A chips row under the textarea shows
them from the first moment, values inline once set, one field open at a time in place, focus
landing in the field that opened. The pinned daily-line head above the textarea is unchanged.

**Cards, top to bottom.** Feed, profile and snapshot cards no longer lead with the wrapping
meta line. The order is title (when there is one), the body excerpt, then one footer row —
form, hands, the seed as "seed: glove" only when the thread used it, and the time at the
left; "read all 4 stitches." (or "read the whole thread" when nothing is cut), a secondary
"add a stitch", and keep/share at the right — with the tags as one faint single row beneath
that never wraps (overflow fades). A line thread's footer ends "began with today's line.".
The full thread page keeps its meta line as before.

**Sound, chosen not cycled.** The header bell now opens a menu — "no sound.", "sound
effects.", "sound and music." — with a check on the current choice, mapping to the same
persisted per-account setting (default off, D-18). The bell is drawn for this app (`SoundBellIcon`
in `src/ui/icons/`): a muted stroke when off, a plain bell for effects, a sound arc for music.
The account menu's sound cycle became the same three checked choices on small screens.

**Two bugs fixed.** Controlled sheets no longer depend on the drawer trigger's press
handling: their trigger is a plain button that asks the root to open, so mouse and tap both
open once at every width (the daily wall included). And the provider's pre-mode HTTP shell
now holds its transport calls at a start gate the simulator's arrival settles, so sim mode
never fires HTTP read actions (the console 500s on a fresh sim load are gone); http mode
starts through the same gate unchanged. Captures: `docs/shots/ui1-*.png`.

## Wave 2b — the start entry first, float, and the keep ribbon

The home page now opens with the writing itself: the hero entry (above) is the
first thing in the column, above the tabs, signed in or out. Typing there is
allowed signed out; Enter or "open thread" opens the start-a-thread sheet
prefilled with those words, and the sign-in gate still waits for publish,
keeping the draft. Two quiet text actions under the line carry the day's
givens — "continue today's line." pins today's line, "use the seed: glove."
weaves the seed in — and replace the old today block, seed strip and
mid-column prompt lower
on home (the doors strip remains, standalone). The idle line types and erases
sample openings on the typewriter-float primitive, paused on focus, on a
hidden tab, off screen and under reduced motion (where one static sample
stands). The sheet composer floats the writer's own letters the same way.

Keep is no longer in card footers or the thread action row: it hangs as an
outlined ribbon at the top right of the title line (of the first line when
untitled), filling with ink when kept — the same toggle, labels, tooltip and
sounds as before, hidden signed out. The ribbon never covers the writing:
an untitled card's first lines wrap clear of it, in both states.

**Opus review fixes (home-fix).** Floating letters hold their word whole, so
a line breaks only between words, never inside one. On phones the hero line
takes the full width a step smaller, "open thread" sits under its rule, and
the day's givens are quiet text actions in one row.
