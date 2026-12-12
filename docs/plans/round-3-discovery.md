# Round 3: discovery (tags, language, universal search, quiet profile counts)

Status: decided with the founder on 2026-12-11. These decisions are binding for builders.

## Decisions

1. **Thread cap is 8 stitches** (was 10). The 500-word thread cap stays as it is.
2. **Tags belong to the whole thread, never to a stitch.**
   - The opener sets 0–3 tags when opening a thread. Nobody can change them afterwards (continue-only, like the text).
   - A tag is lowercase, NFC-normalised, 1–24 characters, made of letters, numbers, single spaces or single hyphens, trimmed, and with no leading `#`.
   - Tags are free-form, with suggestions drawn from existing tags so spellings converge.
   - Form (story, poem, lyric, fragment) stays separate from tags.
   - Tags show quietly in the thread meta line, and each one links to search.
3. **Each thread has a language.**
   - `thread.lang` is a BCP-47 primary subtag (`en`, `es`, `ja`, …). It is auto-detected from the opening stitch and the opener can override it. Stitches may be in any language.
   - Readers have "languages I read". It defaults to the browser languages, signed in or not, and is editable in the account menu or on /me.
   - The Open, Knotted and Following feeds and the search results show only threads in your languages. Search adds an "all languages" toggle.
   - An empty list means all languages.
   - A thread outside your languages, reached by a link, shows its language name in the meta line.
4. **Universal search.**
   - One search entry in the header opens a sheet, and `/search?q=` is the shareable page for the same thing.
   - Results come in three groups: writers (pen names), tags, and threads (fuzzy match on stitch text and titles).
   - It tolerates typos (trigram similarity) and highlights matches.
   - `#word` searches tags only, `@name` searches writers only.
5. **Search never breaks anonymity. This is a hard rule and is tested.**
   - A writer result only ever leads to that writer's named stitches.
   - A thread result matched by an anonymous stitch shows the matching words with no byline, no hand and no "by".
   - No query, filter or ordering may correlate anonymous stitches with each other or with a writer. There is no search by hand id, and there is no "more by this anonymous writer".
6. **Quiet profile counts.**
   - The writer profile gets one mono, ink-faint line under the pen name: `14 threads stitched · kept 31 times`.
   - **threads stitched** = threads with at least one NAMED stitch by this pen name.
   - **kept** = total keeps, by others, of threads holding at least one NAMED stitch by this pen name.
   - Only named work counts publicly.
   - The public numbers are a **daily snapshot** (`asOf`, computed at the start of the UTC day), never live, so that timing cannot reveal anonymous authorship.
   - Zero values hide their half of the line, and the whole line hides when both are zero.
   - The numbers are never used to rank or sort writers, and never appear on cards.
7. **Private /me view.**
   - /me shows the same counts **including** anonymous work, live, under "only you see this."
   - It also has a section "your anonymous stitches — only you see these.", which lists them in their threads.
8. **No points or karma.**
   - Invisible signals (keeps, continuations, knotting) may feed ordering through an opaque `thread.rank` computed by the client or server.
   - It is never rendered; a test asserts it does not appear in the DOM.
   - Search ranks threads by relevance first, then by rank.

## Contract (WP0 lands this before any UI work starts)

`src/domain/types.ts`:
- `Thread.tags: string[]`
- `Thread.lang: string`
- `Thread.rank?: number`, documented as "opaque ordering signal, never display".
- `Me.readLanguages: string[]` (`[]` = all).
- `ClientState.readLanguages: string[]`, the effective list, so signed-out readers get one too.
- `WriterProfile.publicStats: { threadsStitched: number; keptCount: number; asOf: string } | null`
- `MyStats = { threadsStitched; keptCount; anonymousStitches; namedStitches }`
- `SearchQuery = { q: string; scope?: "all" | "writers" | "tags" | "threads"; allLanguages?: boolean; limit?: number }`
- `SearchResults = { writers: { penName: string; handMark: HandMark | null }[]; tags: { tag: string; threadCount: number }[]; threads: { thread: Thread; snippet: { text: string; ranges: [number, number][] } | null; matchedStitchId: string | null }[] }`
  - The snippet carries no author fields.
  - The UI must take any byline from the thread's own stitches, never from the match.

`src/domain/rules.ts` (pure, fully tested):
- `THREAD_MAX_STITCHES = 8`
- `normalizeTag(raw): string | null`, `validateTags(tags): { ok } | { ok: false; reason }`, and `TAG_MAX = 3`
- `detectLanguage(text): string`:
  - by script first (Han, Kana, Hangul, Cyrillic, Greek, Arabic, Hebrew, Devanagari, Thai);
  - then by stopword scores for en, es, fr, pt, de, it, nl, ca;
  - fallback `"und"`.
- `languageName(code)` uses `Intl.DisplayNames`.
- `inReaderLanguages(thread, langs)`; the feeds (`openFeed` / `knottedFeed` / `followingFeed`) filter by `state.readLanguages`.
- `publicStats(...)` and `myStats(...)` are pure computations.
- `parseSearch(q)` handles the `#` and `@` prefixes.
- `trigramSimilarity(a, b)` and `highlightRanges(text, q)` are used by the sim and by the UI highlighting.

`src/data/client.ts` (StitchedClient):
- `openThread` input gains `tags: string[]` and `lang?: string`. It is auto-detected when omitted.
- `search(query: SearchQuery): Promise<SearchResults>` is async and backend-shaped. The client does the matching; the UI never searches the snapshot itself.
- `suggestTags(prefix: string): Promise<string[]>`
- `setReadLanguages(langs: string[]): Promise<void>`
- `getMyStats(): Promise<MyStats>`
- `StitchedError` codes `invalid-tags`.

`src/sim/**` implements all of it:
- Trigram fuzzy search over titles, stitch text, tags and pen names.
- Seed threads with tags.
- At least 8 non-English threads (es, fr, pt, ja, de, ko).
- A daily snapshot of public stats.
- `rank` computed from keeps, continuations and recency.
- The anonymity rules enforced inside `search`, with tests that try to break them.

## Work packages

- **WP0 core**: the contract, the domain rules, the sim and every fixture. Run alone first.
- Then three in parallel:
  - **WP1 compose + reading meta**:
    - a tag input with suggestions in the new-thread sheet, behind the existing summary line (`fragment · no title · anonymous · no tags — change`);
    - the detected language with "change";
    - tags and the language name in the meta line;
    - the copy for the cap change.
  - **WP2 search**:
    - the header search entry;
    - the search sheet (ResponsiveDialog) and the `/search` route;
    - grouped results, highlighting and keyboard navigation;
    - empty and no-result states;
    - the "all languages" toggle;
    - sounds that reuse existing names.
  - **WP3 profile + /me + languages**:
    - the quiet stats line on profiles;
    - /me private stats and the anonymous section;
    - the "languages I read" control (account menu and /me), with the browser default;
    - the feed filter wiring.
- **Review**: three Muse prereviewers:
  - **flows**, in a browser;
  - **code**;
  - **anonymity red-team**, which tries every way to link anonymous stitches through search, counts, timing, language or tags.
- Then a Muse fix wave, then the Opus final review.
