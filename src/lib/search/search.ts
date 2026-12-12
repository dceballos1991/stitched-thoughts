// Universal search service (plan 07, D-36/P1/S26): writers, tags and
// threads over the pg_trgm indexes, returning the frozen v2 payload —
// minimal per-reader projections with windowed snippets, no counts,
// no rank, no hand ids, no exact stitch timestamps. Every group runs
// in one transaction under a single 300 ms statement budget; a budget
// timeout reads as empty groups, never an error oracle. Candidates
// come from trigram word-similarity (plus escaped LIKE paths for
// prefix/contained recall the trigram index cannot express, notably
// CJK substrings), are filtered per-reader BEFORE scoring (hidden,
// opening-block, blocked hands, reader languages, current-minute
// withholding), and are finally ordered in app memory by the domain
// match tiers — the same scoring the sim uses. Signed-out search
// makes zero definer calls of its own; the only definer traffic is
// plan 06's card assembly (isMine lookups) inside its own short
// transaction. rank_band orders results internally and is never
// serialised.
import type { PendingQuery, Row } from "postgres";
import {
  countGraphemes,
  foldForSearch,
  normalizeReadLanguages,
  parseSearch,
  penNameSkeleton,
  primaryLanguageSubtag,
  searchTokens,
  tokenMatchScore,
} from "@/domain/rules";
import type {
  SearchQuery,
  SearchResults,
  SearchScope,
  SearchThreadResult,
} from "@/domain/types";
import { StitchedError } from "@/data/errors";
import { ipSubject, rateLimitAllow, rateLimitRecord } from "@/lib/rate-limit";
import {
  assembleFeedCards,
  fetchBlockedHands,
  minuteBucketStart,
  resolveNewestPinMarkIds,
  resolveSqlClient,
  toDate,
  type ReadDeps,
  type SqlExec,
  type Viewer,
} from "@/lib/reads/serialize";
import {
  clampSearchLimit,
  isOverlongQuery,
  likeContains,
  likePrefix,
} from "./escape";
import { windowSnippet } from "./snippet";

type Fragment = PendingQuery<Row[]>;

export type SearchDeps = ReadDeps & {
  /** Client IP for the search-ip bucket; omitted skips the limiter (tests). */
  ip?: string;
};

/**
 * One budgeted transaction for a whole search (S26): the timeout is
 * set transaction-locally exactly once, at the start. Shared with
 * suggestTags so both transports spend the same single budget.
 */
export async function withSearchBudgetTx<T>(
  deps: SearchDeps | undefined,
  run: (tx: SqlExec) => Promise<T>,
): Promise<T> {
  const client = resolveSqlClient(deps);
  return client.begin(async (tx) => {
    await tx`set local statement_timeout = '300ms'`;
    return run(tx as unknown as SqlExec);
  }) as unknown as Promise<T>;
}

export function isStatementTimeout(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "57014"
  );
}

/**
 * The search-ip attempt bucket (60/1 min/IP /64, plan 03's table):
 * checked and recorded before any work, fail-closed through the
 * limiter, and reported as the frozen `rate-limited` code.
 */
export async function enforceSearchRateLimit(
  deps?: SearchDeps,
): Promise<void> {
  if (deps?.ip === undefined) {
    return;
  }
  const sql = resolveSqlClient(deps);
  const subject = ipSubject(deps.ip);
  if (!(await rateLimitAllow("search-ip", subject, sql))) {
    throw new StitchedError("rate-limited");
  }
  await rateLimitRecord("search-ip", subject, sql);
}

/**
 * Domain-tier score of one text against the folded query tokens:
 * the average, over query tokens, of the best tokenMatchScore tier
 * (exact 1, prefix 0.8, CJK-contained 0.7, fuzzy below). Mirrors the
 * sim scorer so server and sim order survivors identically.
 */
export function textMatchScore(
  queryTokens: readonly string[],
  text: string,
): number {
  if (queryTokens.length === 0) {
    return 0;
  }
  const tokens = searchTokens(foldForSearch(text)).map((entry) => entry.token);
  if (tokens.length === 0) {
    return 0;
  }
  let total = 0;
  for (const queryToken of queryTokens) {
    let best = 0;
    for (const token of tokens) {
      const score = tokenMatchScore(queryToken, token);
      if (score > best) {
        best = score;
        if (best === 1) break;
      }
    }
    total += best;
  }
  return total / queryTokens.length;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** In-memory mirror of the sim's reader-language rule (und/empty always shows). */
export function languageAllowed(
  lang: string,
  readLanguages: readonly string[],
): boolean {
  if (readLanguages.length === 0) {
    return true;
  }
  const primary = primaryLanguageSubtag(lang);
  if (primary === "" || primary === "und") {
    return true;
  }
  return readLanguages.includes(primary);
}

/** SQL fragment (alias `t` = threads): the opening stitch is not hidden. */
export function openingNotHiddenFragment(exec: SqlExec): Fragment {
  return exec`and not exists (
    select 1 from stitches o
    where o.thread_id = t.id and o.seq = 1 and o.hidden_at is not null
  )`;
}

/** SQL fragment (alias `t` = threads): the opener hand is not blocked by the viewer. */
export function openingNotBlockedFragment(
  exec: SqlExec,
  viewer: Viewer,
): Fragment {
  if (viewer.kind !== "signed-in") {
    return exec``;
  }
  return exec`and not exists (
    select 1 from thread_blocks b
    where b.blocker_id = ${viewer.userId}
      and b.thread_id = t.id and b.hand_id = t.opener_hand_id
  )`;
}

/** SQL fragment (alias `t` = threads): reader-language filter, unless all languages. */
export function languageFragment(
  exec: SqlExec,
  readLanguages: readonly string[],
  allLanguages: boolean,
): Fragment {
  if (allLanguages || readLanguages.length === 0) {
    return exec``;
  }
  return exec`and (lower(split_part(t.lang, '-', 1)) = any(${[...readLanguages]})
    or lower(split_part(t.lang, '-', 1)) = 'und')`;
}

/**
 * Writers group: trigram/prefix candidates over pen_name plus
 * skeleton-fold equality (confusable-folded, so `@marrow` finds the
 * pen written "mar row"), tier-ordered in memory. Only writers with
 * at least one named, non-hidden stitch in a visible thread appear
 * (the D-46 profile-existence predicate; claimed-but-never-named stay
 * invisible). Blocks never filter this group (F21: the profile tap
 * target applies opening-block to its contents). Hand marks resolve
 * through plan 06's newest-pin helper, batched, deleted excluded.
 */
async function searchWriters(
  tx: SqlExec,
  term: string,
  foldedTerm: string,
  queryTokens: readonly string[],
  limit: number,
  deps?: SearchDeps,
): Promise<SearchResults["writers"]> {
  const skeleton = penNameSkeleton(term);
  const rows = (await tx`
    select wp.pen_name, wp.pen_name_skeleton
    from writer_profiles wp
    where wp.pen_name is not null and wp.status <> 'deleted'
      and (wp.pen_name_skeleton = ${skeleton}
        or wp.pen_name <% ${foldedTerm}
        or wp.pen_name <% ${term}
        or lower(wp.pen_name) like ${likePrefix(foldedTerm)} escape '\\')
      and exists (
        select 1 from stitches s
        join threads t on t.id = s.thread_id
        where s.display_pen_name = wp.pen_name and s.signature = 'named'
          and s.hidden_at is null and t.hidden_at is null
          and not exists (
            select 1 from stitches o
            where o.thread_id = s.thread_id and o.seq = 1 and o.hidden_at is not null
          )
      )
    order by wp.pen_name
    limit 500`) as unknown as { pen_name: string; pen_name_skeleton: string }[];
  const scored: { penName: string; score: number }[] = [];
  for (const row of rows) {
    const skeletonMatch = skeleton !== "" && row.pen_name_skeleton === skeleton;
    const score = skeletonMatch ? 1 : textMatchScore(queryTokens, row.pen_name);
    if (score > 0) {
      scored.push({ penName: row.pen_name, score });
    }
  }
  scored.sort((a, b) => b.score - a.score || compareText(a.penName, b.penName));
  const page = scored.slice(0, limit);
  const pins = await resolveNewestPinMarkIds(
    page.map((entry) => entry.penName),
    { exec: tx, now: deps?.now },
  );
  return page.map((entry) => ({
    penName: entry.penName,
    handMark: pins.get(entry.penName) ?? null,
  }));
}

/**
 * Tag names matching the term (trigram/prefix candidates, tier-scored
 * in memory), with no visibility predicate — callers apply their own
 * per-thread visibility. Shared by the tags group and the threads
 * group's tag candidates so both agree on what "matching" means.
 */
async function matchingTagNames(
  tx: SqlExec,
  term: string,
  foldedTerm: string,
  queryTokens: readonly string[],
): Promise<string[]> {
  const rows = (await tx`
    select name from tags
    where name <% ${foldedTerm}
      or name <% ${term}
      or lower(name) like ${likePrefix(foldedTerm)} escape '\\'
    order by name
    limit 500`) as unknown as { name: string }[];
  return rows
    .map((row) => row.name)
    .filter((name) => textMatchScore(queryTokens, name) > 0);
}

/**
 * Tags group: matching tags on reader-visible threads only (hidden
 * threads, hidden openings, opening-blocked threads and filtered-out
 * languages never contribute a tag row — the sim's visible-corpus
 * rule). Tier-ordered, then name asc; rows are exactly `{tag}` — no
 * count field and no count ordering anywhere (P1/F9).
 */
async function searchTags(
  tx: SqlExec,
  viewer: Viewer,
  term: string,
  foldedTerm: string,
  queryTokens: readonly string[],
  readLanguages: readonly string[],
  allLanguages: boolean,
  limit: number,
): Promise<SearchResults["tags"]> {
  const rows = (await tx`
    select distinct tg.name
    from tags tg
    where (tg.name <% ${foldedTerm}
        or tg.name <% ${term}
        or lower(tg.name) like ${likePrefix(foldedTerm)} escape '\\')
      and exists (
        select 1 from thread_tags tt
        join threads t on t.id = tt.thread_id
        where tt.tag_id = tg.name and t.hidden_at is null
          ${openingNotHiddenFragment(tx)}
          ${openingNotBlockedFragment(tx, viewer)}
          ${languageFragment(tx, readLanguages, allLanguages)}
      )
    order by tg.name
    limit 500`) as unknown as { name: string }[];
  const scored: { tag: string; score: number }[] = [];
  for (const row of rows) {
    const score = textMatchScore(queryTokens, row.name);
    if (score > 0) {
      scored.push({ tag: row.name, score });
    }
  }
  scored.sort((a, b) => b.score - a.score || compareText(a.tag, b.tag));
  return scored.slice(0, limit).map((entry) => ({ tag: entry.tag }));
}

type ThreadCandidateRow = {
  id: string;
  lang: string;
  title: string | null;
  opener_hand_id: string;
  last_stitch_at: Date | string;
  rank_band: number;
  hidden_at: Date | string | null;
};

type StitchCandidateRow = {
  id: string;
  thread_id: string;
  hand_id: string;
  seq: number;
  signature: string;
  text: string;
  created_at: Date | string;
  hidden_at: Date | string | null;
};

type ScoredThread = {
  threadId: string;
  score: number;
  rankBand: number;
  lastStitchAtMs: number;
  bestStitch: StitchCandidateRow | null;
};

/**
 * Threads group: stitch/title/tag candidates (200-stitch cap on the
 * text path) are filtered per-reader BEFORE any scoring — hidden
 * thread/opening, opening-block, blocked-hand stitches, reader
 * languages and current-minute withholding all drop candidates, so a
 * blocked or too-new stitch can neither rank nor snippet. Survivors
 * rank by best visible stitch tier (title/tag tiers count for
 * stitches that do not match), then the frozen rank_band, then
 * last_stitch_at desc, then id asc. In the tags scope threads score
 * by tag alone. Cards come from plan 06's assembleFeedCards over the
 * same bucket-closed visible set, so a thread opened this minute is
 * invisible until the bucket closes.
 */
async function searchThreads(
  tx: SqlExec,
  viewer: Viewer,
  term: string,
  foldedTerm: string,
  queryTokens: readonly string[],
  scope: SearchScope,
  allLanguages: boolean,
  readLanguages: readonly string[],
  limit: number,
  deps?: SearchDeps,
): Promise<SearchThreadResult[]> {
  const candidateIds = new Set<string>();
  const matchedTags = await matchingTagNames(tx, term, foldedTerm, queryTokens);
  if (matchedTags.length > 0) {
    const tagRows = (await tx`
      select thread_id from thread_tags where tag_id = any(${matchedTags})`) as unknown as {
      thread_id: string;
    }[];
    for (const row of tagRows) {
      candidateIds.add(row.thread_id);
    }
  }
  if (scope !== "tags") {
    const stitchRows = (await tx`
      select s.thread_id from stitches s
      where s.text <% ${foldedTerm}
        or s.text <% ${term}
        or s.text ilike ${likeContains(term)} escape '\\'
        or s.text ilike ${likeContains(foldedTerm)} escape '\\'
      limit 200`) as unknown as { thread_id: string }[];
    for (const row of stitchRows) {
      candidateIds.add(row.thread_id);
    }
    const titleRows = (await tx`
      select t.id from threads t
      where t.title is not null
        and (t.title <% ${foldedTerm}
          or t.title <% ${term}
          or t.title ilike ${likeContains(term)} escape '\\'
          or t.title ilike ${likeContains(foldedTerm)} escape '\\')
      limit 200`) as unknown as { id: string }[];
    for (const row of titleRows) {
      candidateIds.add(row.id);
    }
  }
  if (candidateIds.size === 0) {
    return [];
  }
  const ids = [...candidateIds];
  const [threadRows, stitchRows, tagRows, blockedByThread] = await Promise.all([
    tx`
      select id, lang, title, opener_hand_id, last_stitch_at, rank_band, hidden_at
      from threads where id = any(${ids})`,
    tx`
      select id, thread_id, hand_id, seq, signature, text, created_at, hidden_at
      from stitches where thread_id = any(${ids})
      order by thread_id, seq`,
    tx`
      select thread_id, tag_id from thread_tags where thread_id = any(${ids})`,
    fetchBlockedHands(tx, viewer, ids),
  ]);

  const threadsById = new Map<string, ThreadCandidateRow>();
  for (const row of threadRows as unknown as ThreadCandidateRow[]) {
    threadsById.set(row.id, row);
  }
  const stitchesByThread = new Map<string, StitchCandidateRow[]>();
  for (const row of stitchRows as unknown as StitchCandidateRow[]) {
    const list = stitchesByThread.get(row.thread_id) ?? [];
    list.push(row);
    stitchesByThread.set(row.thread_id, list);
  }
  const tagsByThread = new Map<string, string[]>();
  for (const row of tagRows as unknown as { thread_id: string; tag_id: string }[]) {
    const list = tagsByThread.get(row.thread_id) ?? [];
    list.push(row.tag_id);
    tagsByThread.set(row.thread_id, list);
  }

  const bucketStartMs = minuteBucketStart(deps).getTime();
  const scored: ScoredThread[] = [];
  for (const threadId of ids) {
    const thread = threadsById.get(threadId);
    if (thread === undefined || thread.hidden_at !== null) {
      continue;
    }
    const stitches = stitchesByThread.get(threadId) ?? [];
    const opening = stitches.find((stitch) => stitch.seq === 1);
    if (stitches.length === 0 || (opening !== undefined && opening.hidden_at !== null)) {
      continue;
    }
    const blocked = blockedByThread.get(threadId) ?? new Set<string>();
    if (blocked.has(thread.opener_hand_id)) {
      continue;
    }
    if (!allLanguages && !languageAllowed(thread.lang, readLanguages)) {
      continue;
    }
    const visible = stitches.filter(
      (stitch) =>
        stitch.hidden_at === null &&
        toDate(stitch.created_at).getTime() < bucketStartMs &&
        !blocked.has(stitch.hand_id),
    );
    if (visible.length === 0) {
      continue;
    }
    let tagScore = 0;
    for (const tag of tagsByThread.get(threadId) ?? []) {
      const score = textMatchScore(queryTokens, tag);
      if (score > tagScore) tagScore = score;
    }
    if (scope === "tags") {
      if (tagScore <= 0) {
        continue;
      }
      scored.push({
        threadId,
        score: tagScore,
        rankBand: Number(thread.rank_band),
        lastStitchAtMs: toDate(thread.last_stitch_at).getTime(),
        bestStitch: null,
      });
      continue;
    }
    let bestStitch: StitchCandidateRow | null = null;
    let bestStitchScore = 0;
    for (const stitch of visible) {
      const score = textMatchScore(queryTokens, stitch.text);
      if (score > bestStitchScore) {
        bestStitchScore = score;
        bestStitch = stitch;
      }
    }
    const titleScore =
      thread.title !== null && thread.title !== ""
        ? textMatchScore(queryTokens, thread.title)
        : 0;
    const score = Math.max(bestStitchScore, titleScore, tagScore);
    if (score <= 0) {
      continue;
    }
    scored.push({
      threadId,
      score,
      rankBand: Number(thread.rank_band),
      lastStitchAtMs: toDate(thread.last_stitch_at).getTime(),
      bestStitch: bestStitchScore > 0 ? bestStitch : null,
    });
  }

  scored.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    if (a.rankBand !== b.rankBand) return b.rankBand - a.rankBand;
    if (a.lastStitchAtMs !== b.lastStitchAtMs) return b.lastStitchAtMs - a.lastStitchAtMs;
    return compareText(a.threadId, b.threadId);
  });
  const page = scored.slice(0, limit);
  if (page.length === 0) {
    return [];
  }
  const cards = await assembleFeedCards(
    page.map((entry) => entry.threadId),
    viewer,
    { sql: resolveSqlClient(deps), exec: tx, now: deps?.now },
  );
  const cardsById = new Map(cards.map((card) => [card.id, card]));
  const results: SearchThreadResult[] = [];
  for (const entry of page) {
    const card = cardsById.get(entry.threadId);
    if (card === undefined) {
      continue;
    }
    if (entry.bestStitch === null) {
      results.push({ card, snippet: null });
      continue;
    }
    results.push({
      card,
      snippet: windowSnippet(entry.bestStitch.text, term),
      ...(entry.bestStitch.signature === "named"
        ? { matchedStitchId: entry.bestStitch.id }
        : {}),
    });
  }
  return results;
}

const SEARCH_SCOPES: readonly SearchScope[] = ["all", "writers", "tags", "threads"];

function emptyResults(): SearchResults {
  return { writers: [], tags: [], threads: [] };
}

/**
 * Universal search (plan 07): one budgeted transaction for all
 * groups, the server limit clamp, the q cap, and the threads
 * minimum-term rule (a folded query under two graphemes empties only
 * the threads group). Scope comes from parseSearch — a leading `#`
 * or `@` wins over the caller's scope field, preserved from the sim.
 * A budget timeout empties every group with no error distinction.
 */
export async function search(
  viewer: Viewer,
  query: SearchQuery,
  deps?: SearchDeps,
): Promise<SearchResults> {
  await enforceSearchRateLimit(deps);
  const limit = clampSearchLimit(query?.limit);
  const rawQuery = typeof query?.q === "string" ? query.q : "";
  if (limit === 0 || isOverlongQuery(rawQuery)) {
    return emptyResults();
  }
  const parsed = parseSearch(rawQuery);
  const requested = parsed.scope !== "all" ? parsed.scope : (query.scope ?? "all");
  const scope: SearchScope = SEARCH_SCOPES.includes(requested) ? requested : "all";
  const term = parsed.term;
  const foldedTerm = foldForSearch(term);
  const queryTokens = searchTokens(foldedTerm).map((entry) => entry.token);
  if (queryTokens.length === 0) {
    return emptyResults();
  }
  const readLanguages = normalizeReadLanguages(viewer.readLanguages);
  const allLanguages = query.allLanguages === true;
  const threadsRun = countGraphemes(foldedTerm) >= 2;
  try {
    return await withSearchBudgetTx(deps, async (tx) => {
      const writers =
        scope === "all" || scope === "writers"
          ? await searchWriters(tx, term, foldedTerm, queryTokens, limit, deps)
          : [];
      const tags =
        scope === "all" || scope === "tags"
          ? await searchTags(
              tx,
              viewer,
              term,
              foldedTerm,
              queryTokens,
              readLanguages,
              allLanguages,
              limit,
            )
          : [];
      const threads =
        threadsRun &&
        (scope === "all" || scope === "threads" || scope === "tags")
          ? await searchThreads(
              tx,
              viewer,
              term,
              foldedTerm,
              queryTokens,
              scope,
              allLanguages,
              readLanguages,
              limit,
              deps,
            )
          : [];
      return { writers, tags, threads };
    });
  } catch (error) {
    if (isStatementTimeout(error)) {
      return emptyResults();
    }
    throw error;
  }
}
