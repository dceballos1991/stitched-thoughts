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
- Button `primary`: `bg-ink text-paper`, mono, `rounded-xs`, `px-4 h-9`; pressed → `bg-seal`. `secondary`: transparent, `border-rule-strong`, hover `bg-ink-ghost`. `quiet`: text only, underline on hover (`underline-offset-4 decoration-rule-strong`). Disabled → `text-ink-faint`, no border emphasis.
- Tabs: mono `text-meta uppercase tracking`, selected tab gets ink text + a 1px ink underline that slides (`duration-calm ease-ink`). No pills.
- Textarea (composer): borderless, serif `text-piece`, transparent, placeholder `text-ink-faint` italic; a live word count in mono at the bottom right, turning `text-danger` only when over.
- Segmented/toggle (Named/Anonymous, form picker): mono labels, the selected one ink-filled, `rounded-xs`, hairline group border.
- Popover/HoverCard (stitch note): small sheet, `shadow-float`, a 2px left border in `border-thread`.
- Dialog/Drawer: sheet on dimmed paper (`bg-ink/20` backdrop). Phone uses Drawer from bottom.
- Toast: small mono sheet, bottom centre, no icons, auto-dismiss.
- Icons: lucide at `size-4`, `strokeWidth={1.25}`, `text-ink-soft`.
- Focus: 1.5px ink outline, offset 3px (global). Every target ≥ 44px on touch.

## Motion
Ink settles; nothing bounces. `duration-calm ease-ink` for state changes, `duration-slow` for the seam drawing in.
Washes fade in; dimming others = `opacity-40`. Respect reduced motion (global rule already does).

## The reveal (signature)
- Thread body: stitches flow as one text. A seam (1px `border-rule-strong` line) runs down the left gutter.
- Each stitch starts with a **knot**: a `size-2.5 rounded-full` dot on the seam, `bg-thread` when revealed, `bg-rule-strong` at rest; its hit area is 44px. Next to it, on reveal, a `text-micro` stitch number.
- Hover the thread (desktop): seam segments take their stitch's thread colour (segment = `border-thread`), knots colour in. Nothing else changes.
- Hover/focus a stitch or its knot, or tap a knot (phone): that stitch gets `bg-thread/10` wash and `text-ink`; other stitches `opacity-40`; the note popover opens beside the knot: byline (`text-thread` pen name or "Anonymous"), `stitch 3 of 7 · 42 words · 2h`, and quiet Report / Block.
