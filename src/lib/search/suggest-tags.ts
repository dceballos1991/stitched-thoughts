// Tag suggestions for the composer (plan 07, F17): scoped to the
// reader-visible corpus — hidden threads, hidden openings,
// opening-blocked threads and filtered-out languages never
// contribute a tag. Whole-tag prefix matches come first, then the
// best domain-tier token matches; ties are alphabetical, never by
// usage count (F9). At most ten rows, under the same single
// transaction budget as search; a timeout reads as no suggestions.
import { foldForSearch, normalizeReadLanguages, searchTokens } from "@/domain/rules";
import {
  enforceSearchRateLimit,
  isStatementTimeout,
  languageFragment,
  openingNotBlockedFragment,
  openingNotHiddenFragment,
  textMatchScore,
  withSearchBudgetTx,
  type SearchDeps,
} from "./search";
import { likePrefix } from "./escape";
import type { Viewer } from "@/lib/reads/serialize";

const SUGGEST_TAG_LIMIT = 10;
/** Candidate pool before tier ordering; the page itself is capped at 10. */
const CANDIDATE_LIMIT = 500;

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Existing tags converging on a typed prefix for this reader: the
 * prefix is trimmed and one leading `#` is optional. An empty prefix
 * lists the visible tags alphabetically.
 */
export async function suggestTags(
  viewer: Viewer,
  prefix: string,
  deps?: SearchDeps,
): Promise<string[]> {
  await enforceSearchRateLimit(deps);
  const raw =
    typeof prefix === "string" ? prefix.trim().replace(/^#/, "").trim() : "";
  const foldedPrefix = foldForSearch(raw).trim();
  const readLanguages = normalizeReadLanguages(viewer.readLanguages);
  try {
    return await withSearchBudgetTx(deps, async (tx) => {
      const visibleTag = tx`
        exists (
          select 1 from thread_tags tt
          join threads t on t.id = tt.thread_id
          where tt.tag_id = tg.name and t.hidden_at is null
          ${openingNotHiddenFragment(tx)}
          ${openingNotBlockedFragment(tx, viewer)}
          ${languageFragment(tx, readLanguages, false)}
        )`;
      if (foldedPrefix === "") {
        const rows = (await tx`
          select distinct tg.name from tags tg
          where ${visibleTag}
          order by tg.name
          limit ${SUGGEST_TAG_LIMIT}`) as unknown as { name: string }[];
        return rows.map((row) => row.name);
      }
      const queryTokens = searchTokens(foldedPrefix).map((entry) => entry.token);
      const rows = (await tx`
        select tg.name from tags tg
        where (lower(tg.name) like ${likePrefix(foldedPrefix)} escape '\\'
            or tg.name <% ${foldedPrefix}
            or tg.name <% ${raw})
          and ${visibleTag}
        order by tg.name
        limit ${CANDIDATE_LIMIT}`) as unknown as { name: string }[];
      type Scored = { tag: string; tier: number; score: number };
      const scored: Scored[] = [];
      for (const row of rows) {
        const foldedTag = foldForSearch(row.name);
        if (foldedTag.startsWith(foldedPrefix)) {
          scored.push({ tag: row.name, tier: 0, score: 1 });
          continue;
        }
        const score = textMatchScore(queryTokens, row.name);
        if (score > 0) {
          scored.push({ tag: row.name, tier: 1, score });
        }
      }
      scored.sort(
        (a, b) => a.tier - b.tier || b.score - a.score || compareText(a.tag, b.tag),
      );
      return scored.slice(0, SUGGEST_TAG_LIMIT).map((entry) => entry.tag);
    });
  } catch (error) {
    if (isStatementTimeout(error)) {
      return [];
    }
    throw error;
  }
}
