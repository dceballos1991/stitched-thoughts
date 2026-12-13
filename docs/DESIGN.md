# Design direction — "washi and sumi"

Quiet, tactile, literary. Unbleached paper, warm black ink, one vermilion seal. Japanese restraint comes from
**ma (space), material and economy**, never from motifs.

## Never (anti-corny list)
No cherry blossoms, waves, torii, bamboo, brush fonts, enso circles, fake kanji/kana used as decoration,
red-and-black "dojo" palettes, gradients, glassmorphism, emoji, confetti, bouncing, badges with numbers, exclamation marks.

## Material
- Page: `bg-texture-paper` (fibre noise + faint dot grain). Everything sits on it.
- Sheets (cards, popovers, the composer, drawers): `bg-paper-raised`, hairline `border-rule`, `shadow-sheet`
  (floating things `shadow-float`), `rounded-xs`. Paper has corners: never more than `rounded-sm` except dots/knots (`rounded-full`).
- Wells (inputs, sunken areas): `bg-paper-sunken` or transparent with a bottom rule only.
- Rules/dividers: `border-rule`, 1px. Emphasis: `border-rule-strong`.

## Ink & colour
- Text `text-ink`; secondary `text-ink-soft`; meta/placeholder `text-ink-faint`. Hover fills `bg-ink-ghost`.
- **Seal** (`bg-seal text-seal-ink`): at most one per screen. Used for: today's kept day, the primary "add stitch/publish" press state, the notification dot. Never for errors (use `text-danger`).
- **Threads** `thread-1..6`: only for authorship (seam, knots, washes, the hand's name). Apply via `data-thread="n"` on an element and use `text-thread`, `bg-thread`, `border-thread`; a wash is `bg-thread/10`.

## Type
- `font-serif` (Shippori Mincho) for the writing itself and titles: `text-piece` for stitches, `text-title` for thread titles, `text-display` for the wordmark/page heads.
- `font-mono` (Geist Mono) for everything else (UI, meta): `text-ui` default, `text-meta` for counts/time/bylines, `text-micro uppercase` for tiny labels.
- Writing is set ragged-right, never justified, max `max-w-column`. Poems/lyrics keep line breaks (`whitespace-pre-line`).

## Layout & rhythm
- One column, `max-w-column`, centred, generous vertical space (sections `gap-12`, threads `gap-10`). Feed items are separated by space and a hairline, not boxes. Only interactive overlays are boxed sheets.
- Desktop gets a left margin gutter for the seam (see reveal). Phone: gutter shrinks to the knot width.
- Header: wordmark left in serif, spool ("87 words left") + avatar/sign in right in mono. Sticky, paper background, hairline bottom.

## Controls (src/ui themes UI SDK parts this way)
- Buttons (btn-redo, the underline system, seven roles): `primary` filled ink (`bg-ink text-paper`, pressed → `bg-seal`), one commit per surface. `secondary` outline (`border-rule-strong`, no fill) — the thread-end "share this thread." is this button. Text actions: `quiet` ink with a fine 1px `decoration-rule-strong` underline at rest (offset 8 at ui size, 4 at meta size); hover/press darken the rule to full ink at 2px. No leading glyphs — the rule is the touch signal; the back arrow on back links and icon-only header buttons are the only glyph exceptions. `danger` is the same text action in `text-danger` (meaning: destroys something). `plain` is chrome (meters, account, sound) — ink-soft, wash on hover, never ruled. Inline prose links keep the fine rule in ink; meta links (tags, timestamps, pen names, read-all counts) are ink-soft and unruled until hover/focus. Colour: ink = actionable, ink-soft = meta, ink-faint = disabled/hint only, danger = destructive only; seal never appears on a control at rest. Disabled → `text-ink-faint`, no border emphasis, no rule.
- Tabs: mono `text-meta uppercase tracking`, selected tab gets ink text + a 1px ink underline that slides (`duration-calm ease-ink`). No pills.
- Textarea (composer): borderless, serif `text-piece`, transparent, placeholder `text-ink-faint` italic; a live word count in mono at the bottom right, turning `text-danger` only when over.
- Segmented/toggle (Named/Anonymous, form picker): mono labels, the selected one ink-filled, `rounded-xs`, hairline group border.
- Popover/HoverCard (stitch note): small sheet, `shadow-float`, a 2px left border in `border-thread`.
- Dialog/Drawer: sheet over `bg-scrim`. Narrow screens use the bottom Drawer (one shared ResponsiveDialog).
- Toast: small mono sheet, no icons, auto-dismiss. At the wide breakpoint (`--breakpoint-wide`) toasts sit bottom-right, outside the centred column, so they never cover the composer or dialogs; below wide they sit bottom-centre above the safe-area gutter (bottom-4, column-capped), never as a top banner over the header. While any dialog or drawer is open, toasts render above the scrim offset to the bottom (bottom-right at wide, bottom-centre below it) so they never cover its title.
- Icons: lucide at `size-4`, `strokeWidth={1.25}`, `text-ink-soft`.
- Focus: 1.5px ink outline, offset 3px (global). Every target ≥ 44px on touch.

## Motion
Ink settles; nothing bounces. `duration-calm ease-ink` for state changes, `duration-slow` for the seam drawing in.
Washes fade in; dimming others = `opacity-40`. Respect reduced motion (global rule already does).

## The reveal (signature) — v2 decisions after review
- **Hanging seam**: text, title and meta share one left edge; the seam + knots hang in the margin to the LEFT of the text (desktop ~1.75rem left of the text; phone: page gets extra left padding for it).
- **Untitled threads have no title line** — the opening stitch is the head.
- **The note never covers the stitch**: wide screens → it sits in the left margin beside the knot (side left); narrow → directly below the active stitch, full column width.
- **Two tiers**: hovering the thread lights the whole seam in its colours; only hovering/focusing a specific stitch or knot washes it and dims the others (`opacity-60`).
- **Wash**: soft, not a slab — `bg-thread/8`, `rounded-xs`, no negative margins beyond `-mx-1 px-1`.
- **Seam ending**: a knotted thread's seam ends in a small closing knot (filled ink dot) under its last line; an open thread's seam ends in a short dashed tail that fades — it invites the next stitch.
- **Your own stitch** byline: "you, as anonymous" / "you, as <pen name>".
- **Feed cards** never fade text: show whole stitches up to ~90 words. The card hierarchy is
  title, body, one footer row, then the tags row (see the ui1 section below).
- **Knot focus ring** hugs the dot, not the 44px hit area.
- **Knot it** lives right under the thread (opener only): "you opened this thread. knot it when it feels complete." + secondary "knot it".

## Your move and the seal (playtest ideas 1 and 12)

- **Your-move lines**: at most three, above the tab strip, mono `text-ui` muted nav links (`text-ink-soft`,
  unruled until hover/focus), newest move first. The sentence is lowercase prose with a terminal period
  ("marrow added to warm milk at midnight."); the thread label is lowercased inside it. No counts.
- **New-since rule** (full thread view only): a `border-rule-strong` hairline either side of mono
  `text-meta` "new since you last read", directly above the first unseen stitch. No count.
- **Landing (`#new`)**: the first new stitch scrolls to centre, the new stitches take the soft
  `bg-thread/8` wash once (~2.6 s, settling out over `duration-slow`), and focus lands in the composer
  when one renders, else on that stitch's knot. `#add` composer landings are unchanged.
- **Bell rows**: whole-row links. Stitched rows carry a 2px thread-colour left rule (`data-thread` +
  `border-thread`), then actor + "continued:" in mono with the stitch's first six words in serif
  italic quotation (original casing, ellipsis when cut), then thread label · relative time in meta.
  Invited rows land on `#add`; knotted rows on `#new`. No new tokens.
- **Seal dot**: `size-2 rounded-full bg-seal` beside the spool meter, only on a kept day, `role="img"`
  with aria-label "today is kept." It clears at local midnight with the spool. The header shows one
  vermilion mark at a time (code#14): while the seal dot shows, the bell's unread dot stands down
  and the count stays in the button's aria-label.

## Open stops burying mid-thread (playtest idea 5)

- **Order only, nothing shown**: the Open feed rotates just-opened, moving and nearly-knotted
  threads slot by slot (see CONCEPT.md). No bucket labels, stitch counts, promotion marks or
  ordering reasons appear anywhere in the UI; cards, tabs and spacing are unchanged, and no new
  tokens, components or sounds were needed.
- **Quiet stability**: the rotation is fixed per local day and per reader, so the list never
  jumps on re-render while reading; it turns over silently at local midnight.

## The reveal (original spec)
- Thread body: stitches flow as one text. A seam (1px `border-rule-strong` line) runs down the left gutter.
- Each stitch starts with a **knot**: a `size-2.5 rounded-full` dot on the seam, `bg-thread` when revealed, `bg-rule-strong` at rest; its hit area is 44px. Next to it, on reveal, a `text-micro` stitch number.
- Hover the thread (desktop): seam segments take their stitch's thread colour (segment = `border-thread`), knots colour in. Nothing else changes.
- Hover/focus a stitch or its knot, or tap a knot (phone): that stitch gets `bg-thread/10` wash and `text-ink`; other stitches `opacity-40`; the note popover opens beside the knot: byline (`text-thread` pen name or "Anonymous"), `stitch 3 of 7 · 42 words · 2h`, and quiet Report / Block.

## Copy (binding)

- All UI copy is lowercase, including empty states, errors, dialog titles, aria-labels, and toasts. Proper sentences end with a period. Serif reading text (stitches, titles, intro) is exempt. Micro labels may stay uppercase-tracked via CSS (that is styling; the source string is lowercase).
- "anonymous" is lowercase everywhere. Form names are lowercase everywhere (story, poem, lyric, fragment).
- Opening a thread is always "start a thread" (button, prompt, dialog title "start a thread").
- "keep" means only the bookmark: toggle aria-label "keep <thread name>" / "kept"; the /me section is "kept threads". The hand-mark dialog's confirm is "use this mark". Kept days stay "kept days".
- Dismiss: forms say "cancel", read-only sheets say "close", the knot confirm says "not yet". Sign-in submit says "sign in".
- Never say "streak"; hide the "N days in a row" line when N < 2.

## Drafts, signing, read-back, seed (playtest round)

- **Kept aside**: a reopened composer with resting words shows one mono row — "kept aside ·" with a
  quiet "discard" button — above the textarea. No colour, no count, no warning anywhere else;
  closing a composer never explains itself. The feed's resting line is mono `text-ui` ink-soft,
  a quiet link to the thread, present only while a draft exists.
- **Words first**: the new-thread sheet opens focused on the textarea, seed row above it. Under
  the textarea, a chips row (`OptionChip` in the compose feature: secondary small buttons, filled
  values in the sunken well, the open chip washed) names form, title, tags, language and signing
  from the start; each chip opens only its field in place and lands focus there. Signing is also stated
  in words beside its control in both composers (see CONCEPT.md for the exact sentences).
- **Read back**: a "read it back" toggle (pressed = ink-filled) in the composer footer area swaps
  the textarea for the thread typeset by the same ThreadBody readers get, draft in place, headed
  by mono meta "once added, a stitch stays. short is fine." Off returns focus to the textarea.
- **Seed gloss**: the seed word is an underlined inline disclosure button (`aria-expanded`, named
  "the seed <word>, show/hide its meaning"); its gloss is one mono meta line, "word — gloss.",
  directly under it. Silent by design (SOUND.md: no token for seed hide/show). No gloss from the
  client means plain text, never a dead button.
## Share slips, invites and offers (playtest ideas 7–11)

- **Slip preview**: a `bg-paper-raised` bordered slip (`data-share-preview`) with the seam dots in thread colours and bylines as authored; the stitch slip is the same sheet narrowed (`max-w-72`, centred) and captioned "stitch 3 of 7". Whole-thread shares are labelled "shows everyone's words." No counts on any slip.
- **Colophon preview** (knot confirm): the closing knot + "hands" micro label, marks at `colophon` size in first-appearance order, then "anonymous hands leave no mark." — names only.
- **Invite rows**: pen name with a quiet status ("following" / "invited", the invited row disabled), and one recent line beneath in serif italic `text-meta`.
- **Outside invite**: the share sheet's invite block sits below a hairline; its line stays editable and its link read-only, like the thread link.
- **Hand offer**: a sheet, never a toast; the pad keeps its colophon-size preview beneath, and its dismiss reads "not now".

## Ink tones after the contrast pass (a11y#13/#14)

- `ink-faint` is strong enough for text (≥4.8:1 on paper, raised, and sunken, both themes).
- `rule-strong` and `ink-ghost` are indicator tones (seam, resting knots, future kept-days dots) at ≥3:1 on paper, both themes.
- Hover and highlight fills use `ink-wash`, a quieter wash; `ink-ghost` is no longer a fill.

## Search and quiet counts (round 3 core contract)

- **Highlighting**: search snippets carry `ranges` — code-unit spans into the original text, accents
  intact (see CONCEPT.md). Mark exactly those spans; exact, prefix and fuzzy matches all arrive in the
  same spans, already tiered by the client, so the sheet needs no ranking logic and no new tokens in WP0.
- **Counts**: the profile line renders only the frozen daily snapshot (`publicStats`), never live
  numbers, and `thread.rank` never reaches the DOM. WP0 added no tokens and no components; the search
  sheet, tag input and language controls are WP1–WP3 work on the existing kit.

## Tags, language and the meta line (round 3 WP1)

- **Tag field** (`src/features/compose/tag-field.tsx`, in the expanded new-thread controls): a `Field`
  ("tags", count "n / 3" once any chip exists) whose reason line is the Field footer error, danger
  only on refusal. Chips are sunken wells (`border-rule bg-paper-sunken`, mono `text-meta`) with a
  quiet remove button (44px targets on coarse pointers); the input keeps the standard sunken Input
  well and gains combobox duties (`role="combobox"`, `aria-expanded`/`aria-controls`/
  `aria-activedescendant`). Suggestions open as a quiet `bg-paper-raised shadow-float` listbox directly
  under the field; the active option takes `bg-ink-wash`. No new tokens.
- **Language line**: the language chip (ui1) opens a labelled `Field` whose control is the kit `Select`
  (`src/ui/select.tsx`, a themed wrapper over the UI SDK select; trigger in the sunken well, popup
  `bg-paper-raised shadow-float`, highlighted/selected items `bg-ink-wash`; demo in the kit Fields
  section). Options are lowercase language names; an undetected language's chip reads "language"
  with an "undetermined" placeholder in the select.
- **Meta line** (`MetaLine` in thread-view): tags join the existing mono `text-meta text-ink-faint`
  parts after the hands count, each a quiet link in the time link's style (underline on hover,
  coarse pointers get the tall target) to `/search?q=%23tag`. The lowercase language name is one more
  quiet part, rendered only outside the reader's languages. No new tokens.
## Universal search sheet and page (round 3, WP2)

- **Entry**: one quiet header icon button (44px) and the `/` key, outside text fields. The header
  cluster keeps fitting 320px signed in and out through mobile-only tightening (header and cluster
  gaps step down below `sm`, the sign-in button's side padding steps down, the search button tucks
  4px into the wordmark gap); at `sm` and up the header is unchanged.
- **Rows**: whole-row links in `writers` / `tags` / `threads` micro groups, in that order. Writer
  rows carry the hand mark at small size (`note` shrunk to `w-8`) beside the pen name; tag rows are
  mono `#tag` with no count; thread rows set the title or opening words in serif, the snippet in
  serif `text-ink-soft`, and a named match's "— pen name" in mono meta. Highlighted ranges are
  `<mark>` in `bg-ink-wash` with `rounded-xs` — a wash, never yellow. The active row takes the same
  wash as hover.
- **Quiet lines**: a `#` or `@` scope reads "tags only." / "writers only." under the input, sharing
  its row with the "all languages." toggle (shown only when the reader's language list filters
  anything). The empty state is today's seed word as a serif italic button plus a few `#tags`, both
  filling the search; no-results is "nothing here yet. try fewer letters."
- **Keyboard and announcements**: focus stays in the combobox input (`role="combobox"`,
  `aria-activedescendant`, rows as listbox options); arrows and Home/End move, Enter opens or
  submits, Escape closes the sheet. The result count sits in an `sr-only` polite live line and is
  the only announcement. Sounds reuse `sheet.open`/`sheet.close` (the dialog's own) and the ui
  Input's typing sounds; no new tokens and no new ui primitive — the mark styling is token classes
  in the feature.
## Profiles, /me and languages (round 3, WP3)

- **Profile stats line**: one mono `text-meta` line in `text-ink-faint` directly under the pen
  name, carrying the snapshot date in its `title` ("as of 2026-12-11"). No period — it sits with
  the other fragments on the page. It is the only public count; cards and lists stay count-free.
- **Private counts**: "your writing — only you see this." heads four mono `text-meta` lines in
  `text-ink-soft`, each a full sentence with its period, on `/me` only. No display-size numerals.
- **Anonymous section**: "your anonymous stitches — only you see these." reuses the ordinary
  reading cards (`ThreadView` card) in the same list rhythm as "your threads" — no special
  marking, because the heading already says who it is for.
- **Languages control**: the kit `Checkbox` in `min-h-11` label rows (mono `text-ui`,
  `text-ink-soft`), "all languages" first, then the twenty languages in a one-column grid that
  goes two-column at `sm`. While all languages holds, the browser preselection boxes stand
  checked-but-disabled under it. The account menu carries only a quiet link to the section
  ("languages i read" → `/me#languages`); the editing lives on `/me`, signed in or out.
- No new tokens, no new `src/ui` primitives (the existing `Checkbox` is reused), and no new
  sounds — language toggles are silent, like the share sheet's checkbox.

## Daily line contract (daily line round, WP0)

- WP0 is contract, domain and simulator only: no new tokens, no new `src/ui` components, and no
  new sounds. The one "today." block (ruling T1), the light doors strip (ruling T2) and the wall
  sheet are WP1–WP3 work on the existing kit.
- Search: a daily-line head scores like a title, so a head-only match renders exactly like a
  title-only match — heading, no snippet, no matched-stitch id — with no search-sheet change.
- Merged onto the frozen contract (D-50): `FeedCard` carries `dailyLineId`/`dailyLineHead`
  beside its counts, so the paged surfaces (feed pages, profiles, search rows) serve the
  head with the card; the snapshot facade surfaces are unchanged, and no new tokens,
  components or sounds arrived with the merge.
- Wall cards arrive from the client as words only (`{ threadId; text }`), already shuffled with a
  stable per-viewer-per-day order and capped at six (ruling T3); the sheet renders them as
  received and never re-sorts, counts, times or colours them.

## Today block and doors (daily line round, WP1)

- **One today band** (`src/features/reading/daily-strip.tsx`): at most one `border-b
  border-rule pb-6` section at the top of Open. When a seed is carried, the seed strip
  (`seed-strip.tsx`) is that section — the line's label as its heading first, the line
  part as its body children, then the seed section exactly as before (seed label and word
  in serif italic `text-title`, gloss beneath on tap, the explanation, seed rows and seed
  door). Without a seed, the same band carries the line alone; with neither, nothing
  renders. Collapsing (the seed strip's session toggle) leaves the first label and hides
  the whole body, line and seed together; without a line the seed label and word stay as
  the collapsed summary, as before.
- **The line part**: mono `text-micro uppercase text-ink-faint` "today's line." label on
  the block's first baseline (hide/show sits top right on that same baseline,
  `items-baseline`), the line in serif italic `text-piece`, then WP2's secondary small
  `DailyLineButton` ("continue it.") at the text edge — the block's one line action (no
  second plain "start a thread" door, the seed door below stays as it was). After a first
  publish today, the wall sheet's quiet trigger ("see other lines from today.") stands
  under the line in the same stack. At zero spool the door is replaced by the footer
  "no words left today." in the same mono voice; the wall link stays. A null line renders
  nothing in this slot.
- **Doors strip**: a `border-b border-rule` band (`pt-4 pb-2`) of hairline-divided rows —
  no cards, nothing heavier than the feed. Each row is one whole-row link (`min-h-11`,
  `py-2`): the opening words in serif (`text-ui`, `sm:text-piece`) clipped to one line
  (`min-w-0 truncate`), the stretch label ("just opened." / "moving." / "nearly knotted.")
  in mono `text-meta text-ink-faint` at the right, and any eligibility footer beneath in
  mono `text-meta text-ink-soft`. Hidden when fewer than three doors are eligible.
- No new tokens, no new `src/ui` primitives, and no new sounds: `seed.reveal` on the first
  showing of the today block only (the seed strip's existing logic), the wall silent.
## Daily line composer and published sheet (daily line round, WP2)

- **Pinned head** (`DailyLineHead` in `src/features/compose/controls.tsx`): one quiet block —
  mono `text-meta` "today's line." over the head in serif italic `text-piece`, quoted as it
  stands in the artifact. In the composer it sits above the seed row, directly over the
  textarea it opens onto; the textarea is described by it (`aria-describedby` beside the
  counts). In read-back the same block typesets above the draft stitch, after any title.
  No knot, number, colour or byline ever accompanies it — it is a given, not a stitch.
- **Published sheet** (`DailyShareSheet`, same file): the shared `ResponsiveDialog` (centred
  sheet wide, bottom drawer on phones), title "today's line", one meta description
  ("only the shared line travels. no stitch is quoted."). The preview is a paper slip
  (`bg-paper-raised`, hairline, `bg-texture-paper`, `data-daily-share-preview`) rendering
  the artifact exactly as copied: the quoted line in serif italic, the day, state and link
  lines in mono meta. Footer: quiet "close", primary "copy". A confirmed copy plays the
  existing `share` sound; failure replaces nothing on screen but a toast in words.
- No new tokens and no new `src/ui` primitives: the head, the sheet and the entry button
  ("continue it.", secondary small since the Opus taste round) are composed from the existing kit in the compose
  feature; the artifact text itself is pure (`src/features/share/daily-share.ts`).
## Daily-line wall (daily line round, WP3)

- **Door**: one quiet `ResponsiveDialogTrigger` ("see other lines from today.") in the full
  thread's action row, beside share, keep and invite — never on feed cards, never auto-opened.
  It renders only on a thread opened from today's line after a first publish today (Opus
  taste round), and never on an ordinary or past day's thread, so the row is unchanged
  before a publish today; the today block carries the same trigger separately after a publish.
- **Sheet** (`src/features/reading/wall-sheet.tsx`): the shared `ResponsiveDialog` (centred
  sheet wide, bottom drawer on phones). Title "other lines from today.", description
  "tap a line to open its thread.", then today's line as context — a `today's line.` micro
  label over the words in serif italic `text-piece text-ink-soft` — then the cards as a
  hairline-divided list (`divide-rule`, scrolls within `max-h-96`): each card is the
  continuation's words as a serif `text-piece` link clamped to five lines (`line-clamp-5`)
  to the thread composer (`#add`), with one
  quiet "report" button (`aria-label` "report this line"). No colour dots, seam, times or
  counts anywhere in the sheet. Loading reads "loading."; empty reads "few lines so far.";
  dismissal is "close". Sounds are the dialog's own `sheet.open`/`sheet.close` only — the wall
  itself stays silent, like search (ruling T6); no new sound tokens.
- **Head and meta on the thread**: "began with today's line." is one mono `text-meta`
  `text-ink-faint` row under the meta line, in card and full views alike (line threads only).
  The derived head (`Thread.dailyLineHead`, integration round) stands above stitch one in
  both views on every day alike: serif italic `text-ink-soft` words with no label over
  them (Opus taste round — the meta line already names the head), no knot and no
  `data-thread` colour — a given, typeset quieter than any hand's ink. No new tokens and
  no new `src/ui` primitives; every part is token classes in the feature over the existing
  kit. Captures: `docs/shots/wall-*.png`, `docs/shots/dl-*.png`.

## Daily line on the full backend (merge with plans 01–17, 14a/14b/14c)

- **Feed**: the Open tab keeps the ruling T1 order on the paged reads — the one today
  block (`DailyStrip`, the seed inside it), then the doors strip, then the start prompt,
  then the paged cards. No second seed strip stands beside the block. With no line served
  (HTTP mode until plan 18) the block is the seed strip alone and the doors hide under
  three. `FeedCardView` typesets the head and its meta line from the card's D-50 fields
  exactly as the snapshot card did, and the wall door stays off feed cards.
- **Composer**: the write-first gate wraps the existing publish without changing the
  sheet; the held draft carries the pinned line id, and a landed line opening still
  offers the share slip before navigation. No new tokens or `src/ui` primitives.

## Strands contract (strands round, ST0)

ST0 ships no surface: no new tokens, no new `src/ui` primitives, no new sounds. The
diagram, fork chooser and collision sheet are ST1–ST3, built on the existing kit over
this contract. Plan 19 (ST4) lands the backend half below; no surface copy or tokens
changed there either. What is pinned here for them:

- **Vocabulary.** "strand" and "split" only, in code and copy — never branch, fork or
  tree (binding rules; the git-graph look is explicitly refused). UI copy stays
  lowercase with terminal periods. Shipped copy, in
  `src/features/compose/controls.tsx`: "this thread already has three strands." and
  "that stitch already continues two ways." for the two split-limit gates, the
  `thread-moved` fallback "someone stitched while you wrote. your words are kept.",
  and the collision panel's own lines (ST3): "someone stitched while you wrote." /
  "your words are kept." / "add mine after theirs." /
  "start a strand from where i was."
- **Feed card contract.** A card shows the default strand (most recent stitch's
  strand): slice, stitch/word/char counts and snippets are that path's; `handCount`
  stays whole-thread. The card carries `strands`, `strandCount` and
  `defaultStrandEndId` (D-52); rendering the count is the card footer's
  ("read 3 strands."). Unsplit cards read exactly as before.
- **Reading contract for ST1–ST3.** `Thread.strands` is creation-ordered and stable
  while strands grow; a stitch's number is its depth on its strand; the URL names
  the chosen strand by its end stitch (`?s=<endStitchId>`, ST2). Colours stay
  per-thread first-appearance — no strand gets a hue of its own.
- **Backend seam (plan 19).** Served stitches carry their real `parentStitchId`
  and threads their per-strand knots; the open feed's fullness is per strand, so
  a split thread with one open strand stays in the rotation under its whole-thread
  counts. Nothing a surface renders changes shape: cards, bodies and overlays
  carry the same fields ST0 pinned, now over real rows.
- **Simulator panel.** The strands group ("someone stitches while i write") is sim
  chrome only, styled by the existing panel kit like every other group.

## Thread diagram (strands round, ST1)

- **Primitive** (`src/ui/thread-diagram/`, exported from `@/ui`, demoed on
  `/kit`): `<ThreadDiagram strands hands activeEndId onPick variant="full" |
  "strip" onUnfold? />` — pure SVG over `DiagramStrand[]` (each strand's
  opening→end path with hand ids), colours from the caller's per-thread
  hand→colour map (`threadColors`). `diagramStrandsFromThread(thread)` in
  the same folder is the adapter (paths from `strandPaths`, knots from
  `deriveStrands`); ST2 drives fold state and `?s=` from `onPick`/`onUnfold`.
- **Knot, not beam**: the opening is a small tied knot (two pinched loops,
  `stroke-ink-soft`) with a short tie to the opening dot. Stitch dots sit on
  mostly-vertical S-curves (`data-thread` + `stroke-thread`/`fill-thread`,
  paper halo); at rest segments sit at `opacity-70`, and slack strands
  never below `opacity-55`, so the whole shape stays readable in dark
  mode (Opus taste round). The drawing is height-capped (`h-80` on a
  phone, `h-96` at `sm` and up, centred) so the ending cards share its
  viewport. Splits land at real
  depths: the shared prefix runs down the centre trunk, each strand then
  eases to its lane, shared stitches averaging their strands' positions so
  a nested split still forks. All endings share the bottom fringe line.
- **Tassels**: three short strands under each ending in its last hand's
  colour; knotted strands tie a `fill-ink` bead below them, open strands
  hang loose. No new tokens.
- **Endings**: one quiet button per strand in the fringe row — a short
  thread-colour sample, the end stitch's first words (five, sixteen
  characters without spaces) in serif italic `text-meta`, then mono micro
  "8 stitches." / "knotted."; the picked ending lifts onto `bg-paper-raised
  shadow-sheet` with `aria-pressed`. No header row stands over the
  drawing: "this thread splits here." is a tiny mono label in the
  drawing beside the first split node, and "pick an ending." stands
  directly over the ending cards, mono meta in `text-ink-faint`.
- **Lit path**: picking draws the path on from its tassel to the knot —
  a `pathLength=100` dash settling over `duration-calm ease-ink`,
  stagger from the end upward (`delay-*` utilities), keyed by the picked
  end so re-picking redraws. The one globals.css addition is the
  dashoffset transition for `[data-lit-segment]` (token durations, no new
  raw values). Off-path strands slacken to `opacity-55` (dots
  `opacity-60`, tassels `opacity-70`) with a deeper seeded bow; the lit
  path bows less (taut) at full ink. Reduced motion drops the stagger and
  the global rule zeroes the duration, so the path is simply lit.
- **Folded strip** (`variant="strip"`, Opus taste round): the same
  upright drawing at miniature scale, 64px tall and left-aligned,
  chosen path lit, others slack; beside it the read strand's first
  words in serif italic with "· 6 stitches." in mono meta, and a quiet
  "see all strands." text. The whole strip is one button when
  `onUnfold` is given — a tap anywhere unfolds — resting quietly
  without (no "see all strands." then).
- **Stability**: jitter and per-segment bow come from a mulberry32 seed over
  the stitch ids — the same thread lays out identically on every render,
  different threads differ slightly. Endings keep the fringe line (y fixed).
- **Branch hits**: in the full drawing, one keyboard-reachable button per
  strand over the curve, dots and tassel only that strand has (the shared
  trunk names no strand), on generous invisible shapes (26-unit strokes,
  30px dot and tassel targets) that warm in the strand's dye on hover
  or focus. `aria-pressed` names the lit branch; picking an
  unselected branch switches the reading like the ending cards, picking
  the lit one does nothing. The name reads "switch to the strand ending
  …", distinct from the cards' "read the strand ending …".
- **Growth on open** (strand-map round): the full map draws itself once
  per page open — trunk from the knot, then each strand forks off in
  order — through the reusable draw-on primitive (`src/ui/motion/draw-on`:
  `useDrawOn` + `drawOnDelayClass`, 300 ms stagger over 520 ms segments,
  820 ms total, ink easing on `stroke-dashoffset`). The lit path waits
  out the growth, then stands; switching strands redraws it as before
  and never regrows the map. One soft `strand.draw` (pen scratch, twig
  rustle) pairs with the growth, sound on only. Reduced motion: no
  growth, no sound, the finished map stands at once. No new tokens.
- **Sound**: picking sounds the existing `knot.hover` at the ending hand's
  thread colour; the growth sounds `strand.draw` once (see above).
  Unsplit/empty models render nothing.
  Captures: `docs/shots/strands-diagram-*.png` (full, lit, strip, dark,
  reduced motion; 2- and 3-strand; 390 and 1280).

## Strands — composer, card and bell (ST3)

- **Collision panel** (`CollisionPanel` in `src/features/compose/controls.tsx`): a
  quiet sheet in the composer (`bg-paper-raised`, hairline `border-rule`,
  `rounded-xs`, `shadow-sheet`, `p-4`) above the still-editable draft — never a
  modal. Heading mono `text-ui` with `role="status"` ("someone stitched while
  you wrote."); each unseen stitch stands with its hand-colour knot
  (`KnotMark` revealed inside `data-thread`, from `threadColors`), its words in
  serif `text-piece text-ink-soft`, and a mono `text-meta` byline ("joost v. ·
  5 words" / "anonymous · 13 words"). "your words are kept." in mono
  `text-meta`, then the two choices stacked full-width at equal weight (both
  secondary, `gap-2`). Disabled while publishing or the draft is empty. No
  sound/token: the panel explains in words, so no `error` token plays.
- **Aim and strand-aware limit** (`StitchComposer`): the captured aim
  (`afterStitchId`, default strand end at open, re-aimed only by the writer's
  own publish or a collision choice) feeds `canAddStitch(thread, me, "word",
  aim)` and the limit — aim-path room under `LIMITS.word.thread` via
  `threadWords({ stitches: strandOf(...) })`. `stitchLimitReason` gained a
  `roomLabel` ("thread" default, "strand" on a split thread):
  "this strand has room for 10 more words." An open collision keeps the
  composer standing even if the aim strand closed meanwhile.
- **Card footer meta** (`CardFooter` in thread-view, label from
  `strandsLabel` in format.ts): a split thread names its count once, in
  the read action — "read 3 strands." — never again in the meta line
  (Opus taste round); unsplit cards unchanged ("read all N stitches." /
  "read the whole thread"). The body slice stays the default strand's
  (ST0), and the hands part takes the card's whole-thread `handCount`
  (`handCountOverride` from `FeedCardView`) rather than the slice's hands.
- **Bell rows** (`NotificationRow` in app-header; helpers in format.ts):
  path-only verb — "continued:" for a parent's first continuation,
  "started a strand:" for a sibling — with actor/quote/colour rules unchanged,
  and the landing gains `?s=<strand end>#new` (`strandEndForStitch`: the
  strand ending at the stitch, else the first-created strand through it) so
  ST2's reader arrives on the notice's own path. No new tokens, no new
  `src/ui` primitives; every part is existing kit over tokens. Captures:
  `docs/shots/st3-*.png`.

## Strands in the feed — the rail forks (prototype a)

- **The fork** (`ForkRail` in `src/features/reading/fork-rail.tsx`, drawn by
  `ThreadBody`'s `forkRail`): on a split card the seam does not fade below the
  last shown stitch — it drops a short trunk, then parts at a small knot into
  one curve per ending, dyed by the ending hand's thread colour
  (`data-thread` + `stroke-thread`/`fill-thread`), each ending in a stitch dot
  and a three-tick tassel, tied with an ink bead when that strand is knotted —
  the thread page diagram's fringe grown out of the card's own rail. The shown
  (default) strand rests at full ink; siblings rest at `opacity-70` and warm
  to full ink on the card's hover (the seam's first tier). Pure SVG over
  tokens, `aria-hidden`: the footer's "read 3 strands." already says it in
  words. The fork band (`h-15`/`sm:h-18`) replaces the plain seam ending on
  split cards only; unsplit and full-page reading are unchanged.
- **Card data**: `FeedCard.strandEndColors` (optional, aligned with
  `strands`): each ending hand's first-appearance colour rank (0–5) from
  `feedCardForThread`, the same ranks the slice stitches carry — endings off
  the shown slice contribute no words and no hand beyond this rank. Older
  payloads without the ranks fall back to the slice's rank for an ending they
  hold. Snapshot cards derive the same fork from the whole thread
  (`forkRailFromThread`), so one drawing serves both card shapes.
- **Windowing**: split cards render without `cv-auto` in `feed.tsx` —
  content-visibility's paint containment clips anything painted outside the
  wrapper's box, which cut the hanging rail and fork at the text edge
  (measured headless Chromium); split threads are rare, and every other card
  keeps the windowing exactly as before. No new tokens.

## Founder feedback round — chips, cards, the bell (ui1)

- **Option chips**: one quiet row under the new-thread textarea (`flex flex-wrap gap-2`), five
  secondary small chips whose labels are the values ("fragment", the title once set, "#casa,
  #noche", the detected language's name, "signed as moth light" / "anonymous"). An open chip
  takes `border-ink bg-ink-wash`; a filled one sits in `bg-paper-sunken`. No new tokens.
- **Card hierarchy** (`CardTitle`/`CardFooter` in thread-view, shared by `FeedCardView` and the
  snapshot card): serif title first; the excerpt; one footer row — mono `text-meta`
  `text-ink-faint` meta left ("lyric · 3 hands · seed: glove · 26m ago", knotted / outside
  language / "began with today's line." appended when they apply), actions right ("read all
  4 stitches." / "read the whole thread", then fainter "add a stitch" or the reason in words,
  then keep/share); then tags in one faint row (`flex-nowrap`, `overflow-hidden`,
  `mask-fade-r` — the globals utility beside `mask-fade-b`) with each tag linking to its
  search. The full thread page's `MetaLine` is unchanged. No new tokens besides the mask utility.
- **Sound menu**: the header bell (`SoundBellIcon`, `src/ui/icons/sound-bell.tsx` — muted stroke
  off, plain bell on, bell plus arc with music; demoed in the kit Sound section) opens the kit
  `Menu` with three radio items ("no sound." / "sound effects." / "sound and music."), the
  current one checked. The account menu carries the same three radio choices below `sm`.
  No new tokens and no new sounds; switching reuses `sound.on`/`sound.off`.
- **Sheet triggers**: a controlled `ResponsiveDialog`'s trigger is a plain themed button that
  calls the root's `onOpenChange(true)` (ui1 bug 4a); uncontrolled sheets keep the SDK trigger.
  Captures: `docs/shots/ui1-*.png`.

## Strands reading page (ST2)

Binding plan `docs/plans/strands-plan.md` §1–§4. ST2 owns the page around ST1's
diagram; the model handed to `<ThreadDiagram>` (`strands` with ending leads,
`hands` with parent links and whole-thread colour ranks, `activeEndId`,
`onPick`, `variant`) is built in `src/features/reading/strands/model.ts` and is
the contract ST1 builds to. No new tokens, no new `src/ui` primitives, no new
sounds (the fork chooser reuses `nav.tab`).

- **Diagram block** (`FullThread` in `thread-view.tsx`, split threads only):
  under the title, the full diagram (height-capped, split label beside its
  node, "pick an ending." over its cards — see the ST1 section). The
  default strand already reads below it. Picking an ending — or a branch
  on the map itself — writes `?s=<endStitchId>` (scroll preserved, hash
  kept) and the full map stays at its size, simply redrawing the lit
  path to the chosen strand (ST1's lit-path draw-on). Picking never
  folds the map.
- **Strip**: the folded miniature pinned under the header (`sticky top-14 z-30`,
  `bg-texture-paper`): ST1's strip variant draws the upright miniature
  beside the read strand's words and is itself the one quiet button
  ("see all strands."; a tap anywhere unfolds). It stands only where a
  folded map is the point — arriving with a valid `?s=` (a bell or shared
  link lands straight on its strand) and after "skip to the writing.".
  Open/fold is local state:
  auto follows the URL (open with no valid
  `?s=`, folded with one), picks freeze it open, revisits return it to auto.
- **Fork chooser** (`strands/fork-chooser.tsx`, rendered by `ThreadBody`'s
  `forkSlot` after the shared trunk): one kit `Toggle` (icon variant) per
  ending in a `flex gap-2` row under "this thread splits here. choose a
  strand." Each tab: the ending's
  first words in serif italic `text-meta` clamped to two lines, mono
  `text-micro` count lines ("8 stitches." / "knotted."), and a 1px underline
  (`bg-ink` current, `bg-rule` resting). The current tab sits on
  `bg-paper-raised shadow-sheet` with its words in full ink — the raised
  sheet, ink and underline carry the hierarchy; no thread-colour bars
  stand on the cards. Buttons (aria-pressed), not document tabs —
  there is no panel behind them; the column below is the reading. Choosing
  cross-fades the column (`StrandFade`, `duration-calm ease-ink`, instant under
  reduced motion) and follows the URL; the diagram keeps its folded state.
- **Column scoping**: `ThreadBody` gained `totalStitches`, `seamKnotted`,
  `forkSlot`/`forkAfterIndex` and `onStartStrand` (all optional; cards and
  unsplit reading pass none and behave exactly as before). Note totals, the
  seam ending and the new-since rule count the shown strand. The "N stitches
  hidden" line belongs to whole-thread reading only.
- **Start a strand**: in the stitch note, one quiet row with "start a strand
  from here." (`canSplitFrom`-gated, full page only). It settles the reveal,
  scrolls to the composer and arms the line "starting a strand from this
  stitch." + "cancel" held in `FullThread` — publish targeting is ST3's seam
  (the composer already receives the active strand's path as its thread).
- **Knot and meta**: per-strand knot copy ("knot this strand?" / "this strand
  will be complete. the others stay open.", no colophon preview, no slip
  offer), "this strand is knotted." under a knotted strand's column, and
  "3 strands." in the full page's meta line only (`MetaLine`'s
  `showStrandCount`; the feed card's is ST3's).
- **ST1 wiring (temporary, delete on ST1 merge)**: `strands/thread-diagram.d.ts`
  declares the not-yet-landed module's types; a `vitest.config.ts` alias resolves
  `@/ui/thread-diagram` to `strands/__fixtures__/thread-diagram-stub.tsx` in
  tests. Production imports the real path throughout.

## Header sound control and surface sounds (wave 2, W1/W2)

- **The control** (`SoundToggle`, `src/ui/sound/sound-toggle.tsx`): the
  chime in a quiet button with a short state label at `sm` and up —
  "sound off." / "sound." / "music." (full choice names stay in the
  menu and the aria-label). Icon-only below `sm`. It sits in the
  header bar in the same place signed in or out; the account menu
  carries no sound choices. Three variants were prototyped in the kit
  Sound section (labelled quiet chime, bordered pill inviting "music.",
  icon-only); the labelled quiet chime won — calm beside the bell and
  account, honest about state, still inviting.
- **The hint**: before any choice has been made (`hasExplicitSetting`
  false while off), the chime sways once from its top edge
  (`animate-sound-hint` token, 2.2s settle) and rests. Reduced motion
  drops it. Once a choice exists — in this or any later visit — no sway.
- **Phone fit**: with the control always present, the signed-in cluster
  tightens below `sm` only (sound icon `px-1`, bell and account
  `min-w-8`/`w-8`, all restoring size-11 at `sm`; coarse pointers keep
  44px targets), so 320px signed in still fits with the seal dot shown.
- **Surface sounds** (W2, wired once in the wrappers): Menu and Popover
  open/close (`menu.*`/`popover.*`, via `useOpenSound`: trigger-press
  opens and deliberate dismissals sound; hover, focus-out, window-blur,
  anchor-hidden, parent-close and imperative changes stay silent),
  Toggle/ToggleGroup presses (`toggle.on`/`toggle.off`, press reason
  only; items inside a group stay silent so one press sounds once;
  `sound={false}` opts out where a semantic sound plays). Tabs and
  Dialog/Drawer already sounded from their wrappers. The setting gates
  every cue through the engine, so "no sound." means silence everywhere.
  New tokens: six cues in `src/styles/sound-tokens.ts` (sheet foley,
  lighter) and `--animate-sound-hint` in `src/styles/tokens.css`.
  Captures: wave-2 `w2-sound` shots (before/after header, variants, menus).

## Hero entry, typewriter float and keep ribbon (wave 2b)

- **Typewriter float** (`src/ui/motion/float-core.ts`, `float-in-text.tsx`,
  `float-textarea.tsx`, `use-auto-type.ts`, exported from `@/ui`): a shared
  primitive beside draw-on. A grapheme diff marks freshly inserted characters;
  `FloatTextarea` paints them rising from just below the line over a transparent
  native textarea (caret, selection, IME composition, paste and scrolling stay
  native; settled text is plain nodes), and `FloatInText` does the same over
  static text fed by `useAutoType`'s type/hold/erase loop. A floating char is
  an inline-block, so each word holding a mark renders whole in one
  inline-block nowrap wrapper (`segmentFloatWords` in float-core; the pinned
  editor's DOM rewrite uses the same segments) — lines break only between
  words; a token longer than 16 graphemes chunks at the cap so it can still
  wrap. Tokens
  `--st-float-duration` (460ms), `--st-float-rise`, `--st-float-step`,
  `--st-float-blur` and the `st-float-in` keyframes live in `tokens.css` /
  `globals.css` beside draw-on's. Reduced motion never marks. No new sounds.
- **Hero entry** (`src/features/reading/hero-entry.tsx`, wave-1 hero variant 1):
  the first thing on home, above the tabs — a borderless serif `text-title`
  writing line (a `FloatTextarea`, so the writer's own letters float in too)
  with a hairline that firms on focus and a quiet "open thread" button that
  wakes once words exist. While idle it types sample openings over itself with
  the float primitive (`useAutoType` + `FloatInText`, aria-hidden): paused when
  focused, typed in, off screen, behind the sheet or the tab hidden; under
  reduced motion one static sample stands as the placeholder. Enter (or the
  button) opens the ordinary new-thread sheet prefilled via
  `NewThreadHeroOpener`/`openHeroSheet`, signed in or out (the write-first gate
  still asks only at publish, keeping the draft); hero words autosave as the
  resting new-thread draft. Below `sm` the line takes the full column width
  at `text-piece` (samples fit in two lines), "open thread" sits
  right-aligned under its rule at a 44px height, and from `sm` up the line
  and button stand as before. Two quiet text actions under the line —
  "continue today's line." (pinned head) and "use the seed: glove." (seed
  woven in), separated by a middot, `min-h-11`, no boxes at any width —
  replace the removed today block, seed strip and mid-column prompt on home;
  the doors strip stands alone where the block stood. At zero words left the
  line stills with today's givens readable and no doors. The sheet composer floats the writer's own
  typing on both paths: `FloatTextarea` plain, and float spans rewritten into
  the pinned-head contentEditable (the seed insert itself takes its wash
  instead of floating). No new tokens beyond the float four, no new sounds.
- **Keep ribbon** (`KeepRibbon` in `thread-view.tsx`, wave-1 keep variant 2):
  the private bookmark is a notched ribbon hanging from the top edge at the
  right — the title line's top right on titled cards and the thread header,
  the first line's on untitled ones (the title reserves `pr-12` while signed
  in). Untitled cards hold the ribbon's reach clear of the writing instead:
  the first text block — the daily-line head, else the first stitch —
  carries a float spacer (`h-12 w-14`, `data-ribbon-spacer`) inside its own
  text flow, so the first ~two lines wrap clear in both states and the
  measure below is untouched; a titled kept card gets the same spacer in
  its first stitch. The untitled full-thread header keeps `min-h-12` on
  its meta row for the same reason. Unkept it is a pale outline tab (`h-9 fill-paper-raised text-rule-strong`);
  kept it fills with ink and hangs lower (`h-12 fill-ink`), over `duration-calm`.
  Aria-label and tooltip read "keep <thread>." / "kept" as shipped; 44px target;
  `keep.on`/`keep.off` on toggle. The footer and action-row placements are gone.
  No new tokens or sounds.
