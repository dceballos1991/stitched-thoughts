// Universal search over a snapshot (round 3, decisions 4 and 5; privacy
// F3/F4/F8/F9/F17).
//
// Anonymity is structural here: this module only ever sees snapshot
// threads, where an anonymous stitch carries no pen name and no hand
// mark field, and there is no owner to leak. Matches are words, titles
// and tags; ordering is relevance, then the server-internal frozen rank
// bucket, then creation day and id — rank and hand ids never appear in
// a result, so anonymous stitches can neither be grouped with each
// other nor traced to a writer. Results are minimal projections only
// (SearchThreadResult): a windowed snippet, a byline only for a named
// visible match, and the opening day coarsened to the UTC day. The
// reader's blocks apply before scoring and every projection (F8), and
// tag rows carry no counts (F9).
import {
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

function isBlockedHand(blocked: ReadonlySet<string>, threadId: string, hand: HandId): boolean {
  return blocked.has(`${threadId}:${hand}`);
}

/** A thread surfaces nowhere when its opening hand is blocked (as in the feeds). */
function openingBlocked(thread: Thread, blocked: ReadonlySet<string>): boolean {
  const opening = thread.stitches[0];
  return opening !== undefined && isBlockedHand(blocked, thread.id, opening.hand);
}

function visibleStitches(thread: Thread, blocked: ReadonlySet<string>): Thread["stitches"] {
  return thread.stitches.filter((stitch) => !isBlockedHand(blocked, thread.id, stitch.hand));
}

/** The UTC day (YYYY-MM-DD) of an ISO instant, or "" when unparsable. Exact times never leave search (F3/F13). */
function utcDayOf(iso: string): string {
  const time = Date.parse(iso);
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : "";
}

/** The first few whitespace-separated words of a text, with an ellipsis when cut. */
function firstWords(text: string, maxWords = 6): string {
  const trimmed = text.trim();
  const words = [...trimmed.matchAll(/\S+/gu)];
  if (words.length <= maxWords) return trimmed;
  const last = words[maxWords - 1];
  if (last === undefined) return trimmed;
  return `${trimmed.slice(0, (last.index ?? 0) + last[0].length)}...`;
}

/** A thread row's heading: its title, or the opening words when it has none. */
function headingOf(thread: Thread): string {
  if (thread.title !== null && thread.title !== "") return thread.title;
  return firstWords(thread.stitches[0]?.text ?? "");
}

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

/** Scores folded texts against the folded query tokens, caching trigrams per distinct token. */
function makeScorer(foldedQueryTokens: string[]): (foldedText: string) => number {
  const queryTokens: FoldedQueryToken[] = foldedQueryTokens.map((token) => ({
    token,
    grams: trigramSet(token),
    isCjk: token !== "" && CJK_TOKEN_RE.test(token),
  }));
  const gramCache = new Map<string, Set<string>>();
  const gramsFor = (token: string): Set<string> => {
    let grams = gramCache.get(token);
    if (grams === undefined) {
      grams = trigramSet(token);
      gramCache.set(token, grams);
    }
    return grams;
  };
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
  return (foldedText: string): number => {
    if (queryTokens.length === 0 || foldedText === "") return 0;
    const tokens = searchTokens(foldedText);
    if (tokens.length === 0) return 0;
    let total = 0;
    for (const query of queryTokens) {
      let best = 0;
      for (const { token } of tokens) {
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
  const scoreText = makeScorer(queryTokens);
  // Blocks first (F8): a thread opened by a blocked hand never
  // surfaces; inside a surviving thread its blocked stitches take no
  // part in scoring, snippets or bylines.
  const notOpeningBlocked = threads.filter((thread) => !openingBlocked(thread, blocked));
  const visible =
    query.allLanguages === true
      ? notOpeningBlocked
      : notOpeningBlocked.filter((thread) => inReaderLanguages(thread, readLanguages));

  const writers: SearchResults["writers"] = [];
  if (scope === "all" || scope === "writers") {
    // Named, visible stitches only: an anonymous stitch has no pen
    // name to find, and a blocked hand's named stitch collects no
    // writer row through that hand.
    const byPenName = new Map<string, { handMark: HandMark | null; latestAt: number }>();
    for (const thread of threads) {
      for (const stitch of thread.stitches) {
        if (stitch.signature !== "named" || stitch.penName === null) continue;
        if (isBlockedHand(blocked, thread.id, stitch.hand)) continue;
        const at = Date.parse(stitch.createdAt);
        const known = byPenName.get(stitch.penName);
        if (known === undefined || at >= known.latestAt) {
          byPenName.set(stitch.penName, {
            handMark: stitch.handMark ?? null,
            latestAt: Number.isFinite(at) ? at : 0,
          });
        }
      }
    }
    const scored: { penName: string; handMark: HandMark | null; score: number }[] = [];
    for (const [penName, entry] of byPenName) {
      const score = scoreText(foldForSearch(penName));
      if (score > 0) scored.push({ penName, handMark: entry.handMark, score });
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
    for (const thread of visible) {
      for (const tag of thread.tags) tagSet.add(tag);
    }
    const scored: { tag: string; score: number }[] = [];
    for (const tag of tagSet) {
      const score = scoreText(foldForSearch(tag));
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
      thread: Thread;
      score: number;
      bestStitch: Thread["stitches"][number] | null;
      bestStitchScore: number;
      headScore: number;
    };
    const scored: Scored[] = [];
    for (const thread of visible) {
      let tagScore = 0;
      for (const tag of thread.tags) {
        const score = scoreText(foldForSearch(tag));
        if (score > tagScore) tagScore = score;
      }
      if (scope === "tags") {
        if (tagScore <= 0) continue;
        scored.push({ thread, score: tagScore, bestStitch: null, bestStitchScore: 0, headScore: 0 });
        continue;
      }
      let titleScore = 0;
      if (thread.title !== null && thread.title !== "") {
        titleScore = scoreText(foldForSearch(thread.title));
      }
      // The daily-line head is searchable as title-like text (daily line
      // round, WP0): resolved by id, never stored on the thread. It has
      // no hand, so a head-only match below carries no byline.
      const headText = resolveDailyLine(thread.dailyLineId)?.text ?? "";
      const headScore = headText === "" ? 0 : scoreText(foldForSearch(headText));
      let bestStitchScore = 0;
      let bestStitch: Thread["stitches"][number] | null = null;
      for (const stitch of visibleStitches(thread, blocked)) {
        const score = scoreText(foldForSearch(stitch.text));
        if (score > bestStitchScore) {
          bestStitchScore = score;
          bestStitch = stitch;
        }
      }
      const score = Math.max(titleScore, tagScore, headScore, bestStitchScore);
      if (score <= 0) continue;
      scored.push({ thread, score, bestStitch, bestStitchScore, headScore });
    }
    const rankBucketOf = (threadId: string): number =>
      Math.floor((ranks?.get(threadId) ?? 0) / RANK_BUCKET_SIZE);
    scored.sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      const bucketA = rankBucketOf(a.thread.id);
      const bucketB = rankBucketOf(b.thread.id);
      if (bucketA !== bucketB) return bucketB - bucketA;
      const timeA = Date.parse(a.thread.createdAt);
      const timeB = Date.parse(b.thread.createdAt);
      const createdA = Number.isFinite(timeA) ? timeA : 0;
      const createdB = Number.isFinite(timeB) ? timeB : 0;
      if (createdA !== createdB) return createdB - createdA;
      return compareText(a.thread.id, b.thread.id);
    });
    for (const entry of scored.slice(0, limit)) {
      // Minimal projection (F3): only what the row renders. A byline
      // appears only when the matched stitch itself was signed named
      // (and, having scored, it is visible to this reader). No matched
      // stitch id, no hands, no rank, no exact times. A head that
      // outscored every stitch matches title-like: no snippet, no
      // byline (WP0 gate) — the head has no hand to name.
      const matched =
        entry.bestStitch !== null &&
        entry.bestStitchScore > 0 &&
        entry.bestStitchScore >= entry.headScore
          ? entry.bestStitch
          : null;
      threadResults.push({
        threadId: entry.thread.id,
        heading: headingOf(entry.thread),
        form: entry.thread.form,
        lang: entry.thread.lang,
        tags: [...entry.thread.tags],
        snippet: matched !== null ? windowedSnippet(matched.text, parsed.term) : null,
        byline:
          matched !== null && matched.signature === "named" ? matched.penName : null,
        day: utcDayOf(entry.thread.createdAt),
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
  const tagSet = new Set<string>();
  for (const thread of threads) {
    if (openingBlocked(thread, blocked)) continue;
    if (!inReaderLanguages(thread, readLanguages)) continue;
    for (const tag of thread.tags) tagSet.add(tag);
  }
  const foldedPrefix = foldForSearch(prefix.trim().replace(/^#/, "")).trim();
  const queryTokens = searchTokens(foldedPrefix).map((entry) => entry.token);
  const scoreText = makeScorer(queryTokens);
  type Scored = { tag: string; tier: number; score: number };
  const scored: Scored[] = [];
  for (const tag of tagSet) {
    const foldedTag = foldForSearch(tag);
    if (foldedPrefix === "") {
      scored.push({ tag, tier: 1, score: 0 });
      continue;
    }
    if (foldedTag.startsWith(foldedPrefix)) {
      scored.push({ tag, tier: 0, score: 1 });
      continue;
    }
    const score = scoreText(foldedTag);
    if (score > 0) scored.push({ tag, tier: 1, score });
  }
  scored.sort(
    (a, b) => a.tier - b.tier || b.score - a.score || compareText(a.tag, b.tag),
  );
  return scored.slice(0, SUGGEST_TAG_LIMIT).map((entry) => entry.tag);
}
