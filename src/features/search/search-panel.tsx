"use client";

// One search panel for the sheet and the page: input, scope line,
// language toggle, grouped results and the empty and no-result states.
// Keyboard: arrows move through the results (focus stays in the input,
// aria-activedescendant names the row), Enter opens the row or submits
// the words, Escape closes the sheet (the dialog owns that) or clears
// the page. A screen-reader-only line announces the result count.
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { parseSearch } from "@/domain/rules";
import { useStitched } from "@/data/provider";
import { Button, Input, Toggle } from "@/ui";
import {
  NoResultsLine,
  ResultsGroups,
  SearchStartPoints,
  flatRowIds,
  resultCountText,
  scopeLineFor,
} from "./results";
import { useSearchResults, useStartTags } from "./use-search";

type SearchPanelProps = {
  query: string;
  onQueryChange: (query: string) => void;
  allLanguages: boolean;
  onAllLanguagesChange: (next: boolean) => void;
  /** Rows shown per group. The sheet shows 5; the page pages by limit. */
  limit: number;
  variant: "dialog" | "page";
  /** Called when any result is clicked (the sheet closes). */
  onNavigate?: () => void;
  /** Enter with no row active: the sheet goes to the page; the page syncs its URL. */
  onSubmitQuery: () => void;
  /** Page only: grow the limit when a group was truncated. */
  onLoadMore?: () => void;
  /** False while the sheet is closed, so a closed sheet never searches. */
  enabled?: boolean;
};

export function SearchPanel({
  query,
  onQueryChange,
  allLanguages,
  onAllLanguagesChange,
  limit,
  variant,
  onNavigate,
  onSubmitQuery,
  onLoadMore,
  enabled = true,
}: SearchPanelProps): ReactNode {
  const seed = useStitched((state) => state.seed);
  const readLanguages = useStitched((state) => state.readLanguages);
  const { results, staleResults, stale, loading, failed } = useSearchResults({
    query,
    allLanguages,
    enabled,
  });
  // Display truncation: the server already capped each group; the
  // sheet/page shows `limit` of what came back. See-all (sheet) and
  // the page's more affordance key off rows beyond the display cap.
  const truncated = {
    writers: results !== null && results.writers.length > limit,
    tags: results !== null && results.tags.length > limit,
    threads: results !== null && results.threads.length > limit,
  };
  const term = parseSearch(query).term;
  const startTags = useStartTags(enabled && query.trim() === "");

  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const inputId = `${rawId}-search-input`;
  const listId = `${rawId}-search-results`;
  const idPrefix = rawId;

  // A new request (words, language filter or page size) clears the
  // active row (code#7/#16): it must never resurrect when the next
  // result set lands or grows, and Enter must never open a row from
  // the previous request's set. Keyed state, adjusted during render.
  const requestKey = JSON.stringify([query, allLanguages, limit]);
  const [activeRow, setActiveRow] = useState<{ key: string; index: number }>({
    key: requestKey,
    index: -1,
  });
  if (activeRow.key !== requestKey) {
    setActiveRow({ key: requestKey, index: -1 });
  }
  const activeIndex = activeRow.key === requestKey ? activeRow.index : -1;
  // Stable per request (item 10): memoized result rows keep their
  // identity across keystrokes while the same answers paint.
  const setActiveIndex = useCallback(
    (next: number | ((current: number) => number)): void => {
      setActiveRow((prev) => ({
        key: requestKey,
        index:
          typeof next === "function"
            ? next(prev.key === requestKey ? prev.index : -1)
            : next,
      }));
    },
    [requestKey],
  );
  const rowIds = useMemo(
    () => (results !== null ? flatRowIds(results, variant, idPrefix, query) : []),
    [results, variant, idPrefix, query],
  );
  const active = activeIndex >= 0 && activeIndex < rowIds.length ? activeIndex : -1;
  const activeId = active >= 0 ? rowIds[active] : undefined;

  // The sheet opens with focus in the search input, never on close
  // (flows#1). double-rAF lands after the dialog's own initial focus.
  useEffect(() => {
    if (variant !== "dialog" || !enabled) {
      return;
    }
    let first = 0;
    let second = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const focusInput = (): void => {
      document.getElementById(inputId)?.focus();
    };
    if (typeof requestAnimationFrame === "function") {
      first = requestAnimationFrame(() => {
        second = requestAnimationFrame(focusInput);
      });
    } else {
      timer = setTimeout(focusInput, 0);
    }
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
      if (timer !== null) clearTimeout(timer);
    };
  }, [variant, enabled, inputId]);

  useEffect(() => {
    if (activeId === undefined) return;
    const el = document.getElementById(activeId);
    if (el !== null && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [activeId]);

  const pickQuery = (next: string): void => {
    setActiveIndex(-1);
    onQueryChange(next);
  };

  const focusInput = (): void => {
    document.getElementById(inputId)?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (rowIds.length === 0) return;
      event.preventDefault();
      setActiveIndex((current) => {
        if (event.key === "ArrowDown") {
          return current < 0 ? 0 : (current + 1) % rowIds.length;
        }
        return current <= 0 ? rowIds.length - 1 : current - 1;
      });
    } else if (event.key === "Home") {
      // Home/End edit the query text until a row is active (code#6).
      if (rowIds.length === 0 || activeIndex < 0) return;
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      if (rowIds.length === 0 || activeIndex < 0) return;
      event.preventDefault();
      setActiveIndex(rowIds.length - 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (activeId !== undefined) {
        document.getElementById(activeId)?.click();
      } else if (term.trim() !== "") {
        onSubmitQuery();
      }
    } else if (event.key === "Escape" && variant === "page" && query !== "") {
      pickQuery("");
    }
  };

  const scopeLine = scopeLineFor(query);
  const showLanguageToggle = readLanguages.length > 0;
  const hasRows =
    results !== null &&
    (results.writers.length > 0 || results.tags.length > 0 || results.threads.length > 0);
  const hasStaleRows =
    stale &&
    staleResults !== null &&
    (staleResults.writers.length > 0 ||
      staleResults.tags.length > 0 ||
      staleResults.threads.length > 0);
  const showMore =
    variant === "page" &&
    onLoadMore !== undefined &&
    (truncated.writers || truncated.tags || truncated.threads);
  const announcement =
    results !== null && term.trim() !== "" && !loading && !failed
      ? resultCountText(results)
      : "";

  return (
    <div className="flex flex-col gap-3">
      <div onKeyDown={handleKeyDown}>
        <Input
          id={inputId}
          aria-label="search"
          className="border-rule-strong bg-paper-raised"
          placeholder="search writers, tags and threads"
          autoComplete="off"
          value={query}
          onChange={(event) => pickQuery(event.target.value)}
          role="combobox"
          aria-expanded={hasRows}
          aria-controls={hasRows ? listId : undefined}
          aria-activedescendant={activeId}
          aria-autocomplete="list"
        />
      </div>
      {scopeLine !== null || showLanguageToggle ? (
        <div
          className={`flex items-center gap-3 px-2 ${scopeLine !== null ? "justify-between" : "justify-start"}`}
        >
          {scopeLine !== null ? (
            <p className="font-mono text-meta text-ink-faint">{scopeLine}</p>
          ) : null}
          {showLanguageToggle ? (
            <Toggle
              pressed={allLanguages}
              onPressedChange={onAllLanguagesChange}
              className="border-rule-strong"
            >
              all languages.
            </Toggle>
          ) : null}
        </div>
      ) : null}
      {query.trim() === "" ? (
        <SearchStartPoints
          seed={seed}
          tags={startTags}
          onPick={(next) => {
            pickQuery(next);
            focusInput();
          }}
        />
      ) : term.trim() === "" ? (
        <p className="px-2 font-mono text-meta text-ink-faint">
          {parseSearch(query).scope === "tags"
            ? "type a tag to search."
            : "type a pen name to search."}
        </p>
      ) : failed ? (
        <p className="px-2 font-mono text-ui text-ink-soft">something went wrong. try again.</p>
      ) : results === null && hasStaleRows && staleResults !== null ? (
        // Previous answer, dimmed and inert, while the new words are
        // in flight (item 4): never blank, never activatable — rowIds
        // above derive from the settled current results only (empty
        // here), so arrows/Enter cannot touch these rows.
        <ResultsGroups
          results={staleResults}
          variant={variant}
          query={query}
          truncated={truncated}
          idPrefix={idPrefix}
          listId={listId}
          activeIndex={-1}
          onActivate={setActiveIndex}
          onNavigate={onNavigate}
          stale
        />
      ) : results === null ? (
        <p className="px-2 font-mono text-meta text-ink-faint">searching.</p>
      ) : !hasRows ? (
        loading ? (
          <p className="px-2 font-mono text-meta text-ink-faint">searching.</p>
        ) : (
          <NoResultsLine />
        )
      ) : (
        <ResultsGroups
          results={results}
          variant={variant}
          query={query}
          truncated={truncated}
          idPrefix={idPrefix}
          listId={listId}
          activeIndex={active}
          onActivate={setActiveIndex}
          onNavigate={onNavigate}
        />
      )}
      {showMore ? (
        <div className="flex justify-center pt-1">
          <Button type="button" variant="secondary" glyph="chevron-down" onClick={onLoadMore}>
            more.
          </Button>
        </div>
      ) : null}
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
