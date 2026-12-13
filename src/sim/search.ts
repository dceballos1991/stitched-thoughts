// Universal search over a snapshot (round 3, decisions 4 and 5; privacy
// F3/F4/F8/F9/F17).
//
// Anonymity is structural here: this module only ever sees snapshot
// threads, where an anonymous stitch carries no pen name and no hand
// mark field, and there is no owner to leak. Matches are words, titles
// and tags; ordering is relevance, then the server-internal frozen rank
// bucket, then creation day and id — rank and hand ids never appear in
// a result, so anonymous stitches can neither be grouped with each
// other nor traced to a writer. Results are v2 projections
// (SearchThreadResult, D-36): a feed card over the reader-visible set,
// a windowed snippet, and a matched stitch id only for a named visible
// match (the byline lookup) — absent, never null, otherwise. The
// reader's blocks apply before scoring and every projection (F8), and
// tag rows carry no counts (F9).
import {
  feedCardForThread,
  foldForSearch,
  highlightRanges,
  inReaderLanguages,
  parseSearch,
  searchTokens,
} from "@/domain/rules";
import type { HandId, HandMark, SearchQuery, SearchResults, SearchThreadResult, Thread } from "@/domain/types";
import { resolveDailyLine } from "./seed/daily-lines";

const DEFAULT_LIMIT = 20;
const SUGGEST_TAG_LIMIT = 10;
/** Words of context kept either side of a match in a snippet window (F3). */
const SNIPPET_CONTEXT_WORDS = 6;
/**
 * Frozen ranks are bucketed coarsely before they may order results
 * (F4): a single keep or stitch inside a bucket cannot flip the
 * visible order.
 */
const RANK_BUCKET_SIZE = 10;
// Mirrors tokenMatchScore in domain/rules: fuzzy scores stay below the
// contained tier (0.7), the prefix tier (0.8) and the exact tier (1), so
// ranking is exact, then prefix, then CJK-contained, then fuzzy. A
// trigram similarity under this floor never counts.
const FUZZY_MIN_SIMILARITY = 0.35;
const FUZZY_SCALE = 0.6;
const PREFIX_SCORE = 0.8;
const CONTAINED_SCORE = 0.7;

const CJK_TOKEN_RE =
  /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+$/u;

/**
 * Who is reading, as far as search is concerned: their languages and
 * blocked hands, derived by the client from the session — never a
 * client-supplied list (F8). A bare language list is accepted for
 * direct callers (no blocks known).
 */
export type SearchReader = {
  readLanguages: readonly string[];
  blockedHands?: readonly { threadId: string; hand: HandId }[];
};

function normalizeReader(
  reader: readonly string[] | SearchReader,
): { readLanguages: readonly string[]; blocked: Set<string> } {
  const blocked = new Set<string>();
  if ("readLanguages" in reader) {
    for (const entry of reader.blockedHands ?? []) {
      blocked.add(`${entry.threadId}:${entry.hand}`);
    }
    return { readLanguages: reader.readLanguages, blocked };
  }
  return { readLanguages: reader, blocked };
}

{}

/**
 * The matching words as a window (match ± a few words) with ranges
 * recomputed on the window, never the whole stitch (F3) — so distinct
 * search words cannot pull an entire anonymous stitch out of the
 * corpus one window at a time beyond its matched neighbourhood.
 */
function windowedSnippet(
  text: string,
  term: string,
): SearchThreadResult["snippet"] {
  const ranges = highlightRanges(text, term);
  if (ranges.length === 0) return null;
  const words = [...text.matchAll(/\S+/gu)].map((match) => ({
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
  }));
  if (words.length === 0) return { text, ranges };
  const wordAt = (position: number): number => {
    const at = words.findIndex((word) => position < word.end);
    return at === -1 ? words.length - 1 : at;
  };
  const first = ranges[0];
  const last = ranges[ranges.length - 1];
  if (first === undefined || last === undefined) return { text, ranges };
  const fromWord = words[Math.max(0, wordAt(first[0]) - SNIPPET_CONTEXT_WORDS)];
  const toWord =
    words[Math.min(words.length - 1, wordAt(last[0]) + SNIPPET_CONTEXT_WORDS)];
  if (fromWord === undefined || toWord === undefined) return { text, ranges };
  const windowText = text.slice(fromWord.start, toWord.end);
  return { text: windowText, ranges: highlightRanges(windowText, term) };
}

function trigramSet(folded: string): Set<string> {
  const points = Array.from(folded);
  const padded = [" ", " ", ...points, " "];
  const set = new Set<string>();
  for (let i = 0; i + 3 <= padded.length; i += 1) {
    set.add(padded.slice(i, i + 3).join(""));
  }
  return set;
}

type FoldedQueryToken = { token: string; grams: Set<string>; isCjk: boolean };

/**
 * Scores pre-tokenized folded texts (perf item 1: the tokens and
 * their trigram sets are built once per corpus snapshot in the
 * search index, never re-folded or re-tokenized per keystroke)
 * against the folded query tokens.
 */
function makeScorer(
  foldedQueryTokens: string[],
  gramsFor: (token: string) => Set<string>,
): (tokens: readonly string[]) => number {
  const queryTokens: FoldedQueryToken[] = foldedQueryTokens.map((token) => ({
    token,
    grams: trigramSet(token),
    isCjk: token !== "" && CJK_TOKEN_RE.test(token),
  }));
  const tokenScore = (query: FoldedQueryToken, token: string): number => {
    if (token === query.token) return 1;
    if (token.startsWith(query.token)) return PREFIX_SCORE;
    // Han/Kana/Hangul runs have no word spaces: a contained unigram or
    // bigram match counts below prefix (flows#2, mirrors domain/rules).
    if (query.isCjk && token.includes(query.token)) return CONTAINED_SCORE;
    if (
      query.token.startsWith(token) &&
      token.length >= 3 &&
      query.token.length - token.length <= 2
    ) {
      return PREFIX_SCORE;
    }
    // Length-ratio pre-filter (code#8): gram-set sizes track token
    // length, so below this ratio the Jaccard cannot reach the floor.
    const lo = Math.min(query.token.length, token.length);
    const hi = Math.max(query.token.length, token.length);
    if (hi === 0 || lo / hi < FUZZY_MIN_SIMILARITY) return 0;
    const grams = gramsFor(token);
    let shared = 0;
    for (const gram of query.grams) {
      if (grams.has(gram)) shared += 1;
    }
    const similarity = shared / (query.grams.size + grams.size - shared);
    return similarity >= FUZZY_MIN_SIMILARITY ? similarity * FUZZY_SCALE : 0;
  };
  return (tokens: readonly string[]): number => {
    if (queryTokens.length === 0 || tokens.length === 0) return 0;
    let total = 0;
    for (const query of queryTokens) {
      let best = 0;
      for (const token of tokens) {
        const score = tokenScore(query, token);
        if (score > best) {
          best = score;
          if (score === 1) break;
        }
      }
      total += best;
    }
    return total / queryTokens.length;
  };
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function copyHandMark(mark: HandMark): HandMark {
  return { ...mark, strokes: mark.strokes.map((stroke) => [...stroke]) };
}

// ---------------------------------------------------------------------------
// Pre-folded corpus index (perf item 1): everything the scans below used
// to re-derive per keystroke — folded token lists per stitch/title/tag/
// pen name/head, trigram sets per distinct token, the writers map
// (latest named stitch per pen name as block-filterable candidates)
// and the tag folds — built once per projection array and memoized on
// its identity (the sim client reuses one projection per corpus
// epoch). Reader filtering (blocks, languages) still happens per
// query over the indexed entries; outputs are identical to the
// pre-index scans (parity oracle: search.test.ts).

type IndexedStitch = { stitch: Thread["stitches"][number]; tokens: string[] };

type IndexedThread = {
  thread: Thread;
  createdAtMs: number;
  /** `${threadId}:${hand}` of the opening stitch, or null when it has none. */
  openingKey: string | null;
  titleTokens: string[] | null;
  headTokens: string[];
  tagEntries: { tag: string; tokens: string[] }[];
  stitches: IndexedStitch[];
};

type WriterEntry = {
  tokens: string[];
  /**
   * Named stitches in corpus order. The winning hand mark is picked
   * per query by the original scan rule (a later stitch replaces the
   * known one when its raw parse is >= the known normalized time),
   * skipping blocked hands — kept in scan order so ties and invalid
   * dates resolve exactly as before.
   */
  candidates: { key: string; handMark: HandMark | null; rawAt: number; normAt: number }[];
};

export type SearchIndex = {
  threads: IndexedThread[];
  writers: Map<string, WriterEntry>;
  tags: Map<string, { folded: string; tokens: string[] }>;
  gramsByToken: Map<string, Set<string>>;
};

function indexTokens(text: string, gramsByToken: Map<string, Set<string>>): string[] {
  const tokens = searchTokens(foldForSearch(text)).map((entry) => entry.token);
  for (const token of tokens) {
    if (!gramsByToken.has(token)) gramsByToken.set(token, trigramSet(token));
  }
  return tokens;
}

function gramsForOf(index: SearchIndex): (token: string) => Set<string> {
  return (token: string): Set<string> => {
    let grams = index.gramsByToken.get(token);
    if (grams === undefined) {
      grams = trigramSet(token);
      index.gramsByToken.set(token, grams);
    }
    return grams;
  };
}

export function buildSearchIndex(threads: readonly Thread[]): SearchIndex {
  const gramsByToken = new Map<string, Set<string>>();
  const writerCandidates = new Map<
    string,
    { key: string; rawAt: number; normAt: number; handMark: HandMark | null }[]
  >();
  const tags = new Map<string, { folded: string; tokens: string[] }>();
  const indexedThreads: IndexedThread[] = threads.map((thread) => {
    const tagEntries = thread.tags.map((tag) => {
      let entry = tags.get(tag);
      if (entry === undefined) {
        entry = { folded: foldForSearch(tag), tokens: indexTokens(tag, gramsByToken) };
        tags.set(tag, entry);
      }
      return { tag, tokens: entry.tokens };
    });
    for (const stitch of thread.stitches) {
      if (stitch.signature !== "named" || stitch.penName === null) continue;
      const at = Date.parse(stitch.createdAt);
      const list = writerCandidates.get(stitch.penName) ?? [];
      list.push({
        key: `${thread.id}:${stitch.hand}`,
        rawAt: at,
        normAt: Number.isFinite(at) ? at : 0,
        handMark: stitch.handMark ?? null,
      });
      writerCandidates.set(stitch.penName, list);
    }
    const headText = resolveDailyLine(thread.dailyLineId)?.text ?? "";
    const opening = thread.stitches[0];
    return {
      thread,
      createdAtMs: Date.parse(thread.createdAt),
      openingKey: opening !== undefined ? `${thread.id}:${opening.hand}` : null,
      titleTokens:
        thread.title !== null && thread.title !== ""
          ? indexTokens(thread.title, gramsByToken)
          : null,
      headTokens: headText === "" ? [] : indexTokens(headText, gramsByToken),
      tagEntries,
      stitches: thread.stitches.map((stitch) => ({
        stitch,
        tokens: indexTokens(stitch.text, gramsByToken),
      })),
    };
  });
  const writers = new Map<string, WriterEntry>();
  for (const [penName, candidates] of writerCandidates) {
    writers.set(penName, { tokens: indexTokens(penName, gramsByToken), candidates });
  }
  return { threads: indexedThreads, writers, tags, gramsByToken };
}

const indexByProjection = new WeakMap<readonly Thread[], SearchIndex>();

/** The index for one projection array, built on first use and reused after. */
export function getSearchIndex(threads: readonly Thread[]): SearchIndex {
  let index = indexByProjection.get(threads);
  if (index === undefined) {
    index = buildSearchIndex(threads);
    indexByProjection.set(threads, index);
  }
  return index;
}

/**
 * Search snapshot-shaped threads for one reader. `ranks` carries the
 * client's internal frozen ordering signal by thread id (F4): it is
 * bucketed here and never appears in the results. A `#` query (or the
 * tags scope) returns the matching tag rows plus the threads carrying
 * a matching tag — scored by the tag alone, with no snippet — so a
 * meta-line tag link lands on the threads, not only the tag row
 * (flows#4).
 */
export function runSearch(
  threads: readonly Thread[],
  query: SearchQuery,
  reader: readonly string[] | SearchReader,
  ranks?: ReadonlyMap<string, number>,
): SearchResults {
  const { readLanguages, blocked } = normalizeReader(reader);
  const parsed = parseSearch(query.q);
  const scope = parsed.scope !== "all" ? parsed.scope : (query.scope ?? "all");
  const limit = (() => {
    const raw = query.limit ?? DEFAULT_LIMIT;
    return Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : DEFAULT_LIMIT;
  })();
  const empty: SearchResults = { writers: [], tags: [], threads: [] };
  const queryTokens = searchTokens(foldForSearch(parsed.term)).map((entry) => entry.token);
  if (queryTokens.length === 0 || limit === 0) return empty;
  const index = getSearchIndex(threads);
  const scoreTokens = makeScorer(queryTokens, gramsForOf(index));
  // Blocks first (F8): a thread opened by a blocked hand never
  // surfaces; inside a surviving thread its blocked stitches take no
  // part in scoring, snippets or bylines.
  const visible = index.threads.filter(
    (entry) =>
      !(entry.openingKey !== null && blocked.has(entry.openingKey)) &&
      (query.allLanguages === true || inReaderLanguages(entry.thread, readLanguages)),
  );

  const writers: SearchResults["writers"] = [];
  if (scope === "all" || scope === "writers") {
    // Named, visible stitches only: an anonymous stitch has no pen
    // name to find, and a blocked hand's named stitch collects no
    // writer row through that hand. The index carries every named
    // stitch per pen name in corpus order; the winner below is the
    // original scan's pick over the unblocked candidates.
    const scored: { penName: string; handMark: HandMark | null; score: number }[] = [];
    for (const [penName, entry] of index.writers) {
      let winner: (typeof entry.candidates)[number] | undefined;
      for (const candidate of entry.candidates) {
        if (blocked.has(candidate.key)) continue;
        if (winner === undefined || candidate.rawAt >= winner.normAt) winner = candidate;
      }
      if (winner === undefined) continue;
      const score = scoreTokens(entry.tokens);
      if (score > 0) scored.push({ penName, handMark: winner.handMark, score });
    }
    scored.sort((a, b) => b.score - a.score || compareText(a.penName, b.penName));
    for (const entry of scored.slice(0, limit)) {
      // Hand marks are copied out: projection shares the store's objects.
      writers.push({
        penName: entry.penName,
        handMark: entry.handMark !== null ? copyHandMark(entry.handMark) : null,
      });
    }
  }

  const tags: SearchResults["tags"] = [];
  if (scope === "all" || scope === "tags") {
    // No counts anywhere (F9): ties break alphabetically, never by
    // usage, so tag popularity and per-language composition leak
    // nothing.
    const tagSet = new Set<string>();
    for (const entry of visible) {
      for (const tagEntry of entry.tagEntries) tagSet.add(tagEntry.tag);
    }
    const scored: { tag: string; score: number }[] = [];
    for (const tag of tagSet) {
      const indexed = index.tags.get(tag);
      const score = indexed === undefined ? 0 : scoreTokens(indexed.tokens);
      if (score > 0) scored.push({ tag, score });
    }
    scored.sort((a, b) => b.score - a.score || compareText(a.tag, b.tag));
    for (const entry of scored.slice(0, limit)) {
      tags.push({ tag: entry.tag });
    }
  }

  const threadResults: SearchThreadResult[] = [];
  if (scope === "all" || scope === "threads" || scope === "tags") {
    // In the tags scope a thread scores by its tags alone (flows#4);
    // everywhere else the best of title, tag and best visible stitch.
    // Snippets are built only for the returned page (code#8): scoring
    // every match paid highlightRanges for rows the slice discards.
    type Scored = {
      entry: IndexedThread;
      score: number;
      bestStitch: IndexedStitch | null;
      bestStitchScore: number;
      headScore: number;
    };
    const scored: Scored[] = [];
    for (const entry of visible) {
      const { thread } = entry;
      let tagScore = 0;
      for (const tagEntry of entry.tagEntries) {
        const score = scoreTokens(tagEntry.tokens);
        if (score > tagScore) tagScore = score;
      }
      if (scope === "tags") {
        if (tagScore <= 0) continue;
        scored.push({ entry, score: tagScore, bestStitch: null, bestStitchScore: 0, headScore: 0 });
        continue;
      }
      const titleScore = entry.titleTokens === null ? 0 : scoreTokens(entry.titleTokens);
      // The daily-line head is searchable as title-like text (daily line
      // round, WP0): resolved by id at index build, never stored on the
      // thread. It has no hand, so a head-only match carries no byline.
      const headScore = scoreTokens(entry.headTokens);
      let bestStitchScore = 0;
      let bestStitch: IndexedStitch | null = null;
      for (const indexed of entry.stitches) {
        if (blocked.has(`${thread.id}:${indexed.stitch.hand}`)) continue;
        const score = scoreTokens(indexed.tokens);
        if (score > bestStitchScore) {
          bestStitchScore = score;
          bestStitch = indexed;
        }
      }
      const score = Math.max(titleScore, tagScore, headScore, bestStitchScore);
      if (score <= 0) continue;
      scored.push({ entry, score, bestStitch, bestStitchScore, headScore });
    }
    const rankBucketOf = (threadId: string): number =>
      Math.floor((ranks?.get(threadId) ?? 0) / RANK_BUCKET_SIZE);
    scored.sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      const bucketA = rankBucketOf(a.entry.thread.id);
      const bucketB = rankBucketOf(b.entry.thread.id);
      if (bucketA !== bucketB) return bucketB - bucketA;
      const createdA = Number.isFinite(a.entry.createdAtMs) ? a.entry.createdAtMs : 0;
      const createdB = Number.isFinite(b.entry.createdAtMs) ? b.entry.createdAtMs : 0;
      if (createdA !== createdB) return createdB - createdA;
      return compareText(a.entry.thread.id, b.entry.thread.id);
    });
    for (const scoredEntry of scored.slice(0, limit)) {
      // V2 projection (D-36): the card over the reader-visible set
      // carries the thread; the matched stitch id rides along only
      // when that stitch was signed named (and, having scored, it is
      // visible to this reader) — the key is omitted otherwise, so
      // anonymous matches cannot be grouped or traced through it.
      // (Daily line round, WP0) a head that outscored every stitch still
      // matches title-like here: no snippet, no matched stitch id.
      const thread = scoredEntry.entry.thread;
      const matchedStitch =
        scoredEntry.bestStitch !== null &&
        scoredEntry.bestStitchScore > 0 &&
        scoredEntry.bestStitchScore >= scoredEntry.headScore
          ? scoredEntry.bestStitch.stitch
          : null;
      threadResults.push({
        card: feedCardForThread(
          thread,
          scoredEntry.entry.stitches
            .filter((indexed) => !blocked.has(`${thread.id}:${indexed.stitch.hand}`))
            .map((indexed) => indexed.stitch),
        ),
        snippet: matchedStitch !== null ? windowedSnippet(matchedStitch.text, parsed.term) : null,
        ...(matchedStitch !== null && matchedStitch.signature === "named"
          ? { matchedStitchId: matchedStitch.id }
          : {}),
      });
    }
  }

  return { writers, tags, threads: threadResults };
}

/**
 * Existing tags for the composer's suggestions (privacy F17): scoped
 * to the reader-visible corpus — the reader's languages and blocks
 * filter exactly as in search. Whole-tag prefix matches first (so
 * spellings converge), then the best token matches; ties are
 * alphabetical, never by usage count (F9). An empty prefix lists the
 * visible tags alphabetically.
 */
export function suggestTagsFromThreads(
  threads: readonly Thread[],
  prefix: string,
  reader?: readonly string[] | SearchReader,
): string[] {
  const { readLanguages, blocked } =
    reader === undefined
      ? { readLanguages: [] as readonly string[], blocked: new Set<string>() }
      : normalizeReader(reader);
  const index = getSearchIndex(threads);
  const tagSet = new Set<string>();
  for (const entry of index.threads) {
    if (entry.openingKey !== null && blocked.has(entry.openingKey)) continue;
    if (!inReaderLanguages(entry.thread, readLanguages)) continue;
    for (const tagEntry of entry.tagEntries) tagSet.add(tagEntry.tag);
  }
  const foldedPrefix = foldForSearch(prefix.trim().replace(/^#/, "")).trim();
  const queryTokens = searchTokens(foldedPrefix).map((entry) => entry.token);
  const scoreTokens = makeScorer(queryTokens, gramsForOf(index));
  type Scored = { tag: string; tier: number; score: number };
  const scored: Scored[] = [];
  for (const tag of tagSet) {
    const indexed = index.tags.get(tag);
    if (indexed === undefined) continue;
    if (foldedPrefix === "") {
      scored.push({ tag, tier: 1, score: 0 });
      continue;
    }
    if (indexed.folded.startsWith(foldedPrefix)) {
      scored.push({ tag, tier: 0, score: 1 });
      continue;
    }
    const score = scoreTokens(indexed.tokens);
    if (score > 0) scored.push({ tag, tier: 1, score });
  }
  scored.sort(
    (a, b) => a.tier - b.tier || b.score - a.score || compareText(a.tag, b.tag),
  );
  return scored.slice(0, SUGGEST_TAG_LIMIT).map((entry) => entry.tag);
}
