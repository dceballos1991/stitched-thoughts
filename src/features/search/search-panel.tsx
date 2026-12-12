"use client";

// One search panel for the sheet and the page: input, scope line,
// language toggle, grouped results and the empty and no-result states.
// Keyboard: arrows move through the results (focus stays in the input,
// aria-activedescendant names the row), Enter opens the row or submits
// the words, Escape closes the sheet (the dialog owns that) or clears
// the page. A screen-reader-only line announces the result count.
import { useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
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
  const { results, truncated, loading, failed } = useSearchResults({
    query,
    limit,
    allLanguages,
    enabled,
  });
  const term = parseSearch(query).term;
  const startTags = useStartTags(enabled && term.trim() === "");

  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const inputId = `${rawId}-search-input`;
  const listId = `${rawId}-search-results`;
  const idPrefix = rawId;

  const [activeIndex, setActiveIndex] = useState(-1);
  const rowIds = useMemo(
    () => (results !== null ? flatRowIds(results, variant, idPrefix) : []),
    [results, variant, idPrefix],
  );
  const active = activeIndex >= 0 && activeIndex < rowIds.length ? activeIndex : -1;
  const activeId = active >= 0 ? rowIds[active] : undefined;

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
      if (rowIds.length === 0) return;
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      if (rowIds.length === 0) return;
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
  const showMore =
    variant === "page" &&
    onLoadMore !== undefined &&
    (truncated.writers || truncated.tags || truncated.threads);
  const announcement =
    results !== null && term.trim() !== "" && !loading ? resultCountText(results) : "";

  return (
    <div className="flex flex-col gap-3">
      <div onKeyDown={handleKeyDown}>
        <Input
          id={inputId}
          aria-label="search"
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
        <div className="flex items-start justify-between gap-3 px-2">
          {scopeLine !== null ? (
            <p className="font-mono text-meta text-ink-faint">{scopeLine}</p>
          ) : (
            <span aria-hidden="true" />
          )}
          {showLanguageToggle ? (
            <Toggle pressed={allLanguages} onPressedChange={onAllLanguagesChange}>
              all languages.
            </Toggle>
          ) : null}
        </div>
      ) : null}
      {term.trim() === "" ? (
        <SearchStartPoints
          seed={seed}
          tags={startTags}
          onPick={(next) => {
            pickQuery(next);
            focusInput();
          }}
        />
      ) : failed ? (
        <p className="px-2 font-mono text-ui text-ink-soft">something went wrong. try again.</p>
      ) : results === null ? (
        <p className="px-2 font-mono text-meta text-ink-faint">searching.</p>
      ) : !hasRows ? (
        loading ? (
          <p className="px-2 font-mono text-meta text-ink-faint">searching.</p>
        ) : (
          <NoResultsLine />
        )
      ) : (
        <div id={listId} role="listbox" aria-label="results" className="flex flex-col">
          <ResultsGroups
            results={results}
            variant={variant}
            query={query}
            truncated={truncated}
            idPrefix={idPrefix}
            activeIndex={active}
            onActivate={setActiveIndex}
            onNavigate={onNavigate}
          />
        </div>
      )}
      {showMore ? (
        <div className="flex justify-center pt-1">
          <Button type="button" variant="secondary" onClick={onLoadMore}>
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
