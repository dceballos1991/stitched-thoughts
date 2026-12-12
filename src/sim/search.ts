// Universal search over a snapshot (round 3, decisions 4 and 5).
//
// Anonymity is structural here: this module only ever sees snapshot
// threads, where an anonymous stitch carries no pen name and no hand
// mark field, and there is no owner to leak. Matches are words, titles
// and tags; ordering is relevance, then the opaque rank, then creation
// time and id — a hand id never takes part, so anonymous stitches can
// neither be grouped with each other nor traced to a writer.
import {
  foldForSearch,
  highlightRanges,
  inReaderLanguages,
  parseSearch,
  searchTokens,
} from "@/domain/rules";
import type { HandMark, SearchQuery, SearchResults, Thread } from "@/domain/types";

const DEFAULT_LIMIT = 20;
const SUGGEST_TAG_LIMIT = 10;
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
 * Search snapshot-shaped threads. `ranks` carries the client's internal
 * opaque ordering signal by thread id (code#14): snapshots must not
 * carry `rank`, so the caller passes its own map; a thread's own
 * `rank` field is only a fallback for direct callers. A `#` query (or
 * the tags scope) returns the matching tag rows plus the threads
 * carrying a matching tag — scored by the tag alone, with no snippet —
 * so a meta-line tag link lands on the threads, not only the tag row
 * (flows#4).
 */
export function runSearch(
  threads: readonly Thread[],
  query: SearchQuery,
  readLanguages: readonly string[],
  ranks?: ReadonlyMap<string, number>,
): SearchResults {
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
  const visible =
    query.allLanguages === true
      ? threads
      : threads.filter((thread) => inReaderLanguages(thread, readLanguages));

  const writers: SearchResults["writers"] = [];
  if (scope === "all" || scope === "writers") {
    // Named stitches only: an anonymous stitch has no pen name to find,
    // and its owner (which the snapshot does not carry) never counts.
    const byPenName = new Map<string, { handMark: HandMark | null; latestAt: number }>();
    for (const thread of threads) {
      for (const stitch of thread.stitches) {
        if (stitch.signature !== "named" || stitch.penName === null) continue;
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
    const counts = new Map<string, number>();
    for (const thread of visible) {
      for (const tag of thread.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    const scored: { tag: string; threadCount: number; score: number }[] = [];
    for (const [tag, threadCount] of counts) {
      const score = scoreText(foldForSearch(tag));
      if (score > 0) scored.push({ tag, threadCount, score });
    }
    scored.sort(
      (a, b) =>
        b.score - a.score || b.threadCount - a.threadCount || compareText(a.tag, b.tag),
    );
    // threadCount ordered the rows above but never leaves the client
    // (code#14): the UI contract carries the tag alone.
    for (const entry of scored.slice(0, limit)) {
      tags.push({ tag: entry.tag });
    }
  }

  const threadResults: SearchResults["threads"] = [];
  if (scope === "all" || scope === "threads" || scope === "tags") {
    // In the tags scope a thread scores by its tags alone (flows#4);
    // everywhere else the best of title, tag and best stitch. Snippets
    // are built only for the returned page (code#8): scoring every
    // match paid highlightRanges for rows the slice then discards.
    type Scored = {
      thread: Thread;
      score: number;
      bestStitch: Thread["stitches"][number] | null;
      bestStitchScore: number;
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
        scored.push({ thread, score: tagScore, bestStitch: null, bestStitchScore: 0 });
        continue;
      }
      let titleScore = 0;
      if (thread.title !== null && thread.title !== "") {
        titleScore = scoreText(foldForSearch(thread.title));
      }
      let bestStitchScore = 0;
      let bestStitch: Thread["stitches"][number] | null = null;
      for (const stitch of thread.stitches) {
        const score = scoreText(foldForSearch(stitch.text));
        if (score > bestStitchScore) {
          bestStitchScore = score;
          bestStitch = stitch;
        }
      }
      const score = Math.max(titleScore, tagScore, bestStitchScore);
      if (score <= 0) continue;
      scored.push({ thread, score, bestStitch, bestStitchScore });
    }
    const rankOf = (thread: Thread): number => ranks?.get(thread.id) ?? thread.rank ?? 0;
    scored.sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      const rankA = rankOf(a.thread);
      const rankB = rankOf(b.thread);
      if (rankA !== rankB) return rankB - rankA;
      const timeA = Date.parse(a.thread.createdAt);
      const timeB = Date.parse(b.thread.createdAt);
      const createdA = Number.isFinite(timeA) ? timeA : 0;
      const createdB = Number.isFinite(timeB) ? timeB : 0;
      if (createdA !== createdB) return createdB - createdA;
      return compareText(a.thread.id, b.thread.id);
    });
    for (const entry of scored.slice(0, limit)) {
      // The snippet carries the matched words and nothing else — no
      // author fields, whatever signed the stitch.
      const snippet =
        entry.bestStitch !== null && entry.bestStitchScore > 0
          ? {
              text: entry.bestStitch.text,
              ranges: highlightRanges(entry.bestStitch.text, parsed.term),
            }
          : null;
      threadResults.push({
        thread: entry.thread,
        snippet,
        matchedStitchId: snippet === null ? null : (entry.bestStitch?.id ?? null),
      });
    }
  }

  return { writers, tags, threads: threadResults };
}

/**
 * Existing tags for the composer's suggestions: whole-tag prefix matches
 * first (so spellings converge), then the best token matches; ties go to
 * the most-used tag, then alphabetical. An empty prefix lists the most
 * used tags.
 */
export function suggestTagsFromThreads(threads: readonly Thread[], prefix: string): string[] {
  const counts = new Map<string, number>();
  for (const thread of threads) {
    for (const tag of thread.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  const foldedPrefix = foldForSearch(prefix.trim().replace(/^#/, "")).trim();
  const queryTokens = searchTokens(foldedPrefix).map((entry) => entry.token);
  const scoreText = makeScorer(queryTokens);
  type Scored = { tag: string; count: number; tier: number; score: number };
  const scored: Scored[] = [];
  for (const [tag, count] of counts) {
    const foldedTag = foldForSearch(tag);
    if (foldedPrefix === "") {
      scored.push({ tag, count, tier: 1, score: 0 });
      continue;
    }
    if (foldedTag.startsWith(foldedPrefix)) {
      scored.push({ tag, count, tier: 0, score: 1 });
      continue;
    }
    const score = scoreText(foldedTag);
    if (score > 0) scored.push({ tag, count, tier: 1, score });
  }
  scored.sort(
    (a, b) =>
      a.tier - b.tier ||
      b.score - a.score ||
      b.count - a.count ||
      compareText(a.tag, b.tag),
  );
  return scored.slice(0, SUGGEST_TAG_LIMIT).map((entry) => entry.tag);
}
