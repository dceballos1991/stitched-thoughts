"use client";

// Shared search result rows (round 3, WP2; privacy F3/F8): writers,
// tags and threads in that order — threads first for a `#` tag search
// (flows#4) — the same in the header sheet and on /search. A thread
// row renders only the minimal projection the client returned: its
// heading, a windowed snippet, and a byline only when the matched
// stitch was signed named and visible to this reader. Anonymous
// matches show the words and nothing else — no pen name, no hand, no
// "by". There is no rank anywhere in a search payload to render, and
// blocked hands never reach these rows (filtered client/server-side).
import { memo, type ReactNode } from "react";
import Link from "next/link";
import { foldForSearch, parseSearch } from "@/domain/rules";
import type { SearchResults } from "@/domain/types";
import { Glyph, Text } from "@/ui";
import { HandMarkView } from "@/features/hand";

export type SearchResultKind = "writer" | "tag" | "thread";

/** The stable DOM id of one result row, shared by the listbox and the input's aria-activedescendant. */
export function searchRowId(prefix: string, kind: SearchResultKind, index: number): string {
  return `${prefix}-${kind}-${index}`;
}

/** The quiet scope line for a `#` or `@` prefix, or null for an everywhere search. */
export function scopeLineFor(q: string): string | null {
  const { scope } = parseSearch(q);
  if (scope === "tags") return "tags only.";
  if (scope === "writers") return "writers only.";
  return null;
}

/** Screen-reader-only result count ("2 writers, 3 tags, 5 threads."). */
export function resultCountText(results: SearchResults): string {
  const part = (count: number, one: string, many: string): string | null => {
    if (count === 0) return null;
    return `${count} ${count === 1 ? one : many}`;
  };
  const parts = [
    part(results.writers.length, "writer", "writers"),
    part(results.tags.length, "tag", "tags"),
    part(results.threads.length, "thread", "threads"),
  ].filter((entry): entry is string => entry !== null);
  return parts.length === 0 ? "no results." : `${parts.join(", ")}.`;
}

/**
 * Snippet text with the client's highlight ranges marked: a quiet ink
 * wash, never yellow. Ranges are code-unit spans into `text`.
 */
export function HighlightedText({
  text,
  ranges,
}: {
  text: string;
  ranges: readonly (readonly [number, number])[];
}): ReactNode {
  const parts: ReactNode[] = [];
  let cursor = 0;
  ranges.forEach(([start, end], index) => {
    const from = Math.max(cursor, Math.min(start, text.length));
    const to = Math.max(from, Math.min(end, text.length));
    if (from > cursor) {
      parts.push(<span key={`plain-${index}`}>{text.slice(cursor, from)}</span>);
    }
    if (to > from) {
      parts.push(
        <mark key={`mark-${index}`} className="rounded-xs bg-ink-wash px-0.5 text-ink">
          {text.slice(from, to)}
        </mark>,
      );
    }
    cursor = to;
  });
  if (cursor < text.length) {
    parts.push(<span key="tail">{text.slice(cursor)}</span>);
  }
  return <>{parts}</>;
}

// Rows are tabIndex -1 (code#6): focus stays in the combobox input and
// aria-activedescendant names the row; Tab must never land on an option.
const rowLink =
  "block min-h-11 rounded-xs px-3 py-2 transition-colors duration-calm ease-ink hover:bg-ink-wash focus-visible:bg-ink-wash";
/* Thread rows carry three lines; py-3 keeps title, snippet and byline
   from crowding the next row (audit Q3). */
const threadRowLink =
  "block min-h-11 rounded-xs px-3 py-3 transition-colors duration-calm ease-ink hover:bg-ink-wash focus-visible:bg-ink-wash";
const rowActive = "bg-ink-wash";

type RowProps = {
  id: string;
  active: boolean;
  rowIndex: number;
  onActivate: (index: number) => void;
  onNavigate?: () => void;
};

function WriterRowInner({
  writer,
  id,
  active,
  rowIndex,
  onActivate,
  onNavigate,
}: RowProps & { writer: SearchResults["writers"][number] }): ReactNode {
  return (
    <Link
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={active}
      href={`/w/${encodeURIComponent(writer.penName)}`}
      onClick={onNavigate}
      onMouseEnter={() => onActivate(rowIndex)}
      className={active ? `${rowLink} ${rowActive}` : rowLink}
    >
      <span className="flex min-w-0 items-center gap-3">
        {writer.handMark !== null ? (
          <HandMarkView
            mark={writer.handMark}
            penName={writer.penName}
            size="note"
            className="w-8 shrink-0"
          />
        ) : null}
        <span className="min-w-0 truncate font-mono text-ui text-ink">{writer.penName}</span>
      </span>
    </Link>
  );
}

/** Memoized (item 10): re-renders only when its row data/active changes. */
export const WriterRow = memo(WriterRowInner);

function TagRowInner({
  tag,
  id,
  active,
  rowIndex,
  onActivate,
  onNavigate,
}: RowProps & { tag: string }): ReactNode {
  return (
    <Link
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={active}
      href={`/search?q=${encodeURIComponent(`#${tag}`)}`}
      onClick={onNavigate}
      onMouseEnter={() => onActivate(rowIndex)}
      className={active ? `${rowLink} ${rowActive}` : rowLink}
    >
      <span className="font-mono text-ui text-ink">{`#${tag}`}</span>
    </Link>
  );
}

/** Memoized (item 10): re-renders only when its row data/active changes. */
export const TagRow = memo(TagRowInner);

function ThreadRowInner({
  result,
  id,
  active,
  rowIndex,
  onActivate,
  onNavigate,
  query = "",
}: RowProps & { result: SearchResults["threads"][number]; query?: string }): ReactNode {
  // The v2 projection is already reader-filtered (D-36): the card
  // carries the thread, the snippet carries the match, and a byline
  // exists only when a matched stitch id named a visible named
  // stitch. The name resolves slice-locally from the shipped card
  // (plan 14b: no batch fetch per result — fetch-on-tap only); a
  // named match beyond the bounded slice simply shows no byline.
  // Anonymous matches carry no matchedStitchId and no byline ever.
  const { card, snippet, matchedStitchId } = result;
  const heading = card.title ?? card.openingSnippet ?? "";
  const byline =
    matchedStitchId !== undefined
      ? (card.visibleStitches.find((stitch) => stitch.id === matchedStitchId)?.penName ??
        null)
      : null;
  // F-26: a tag-only match has no snippet to explain itself, so the
  // row names the tag that matched (from the card's own tags) as a
  // quiet chip; a snippet match explains itself and needs no chip.
  const parsed = parseSearch(query);
  const matchedTag =
    snippet === null && parsed.scope === "tags" && parsed.term.trim() !== ""
      ? (card.tags.find((tag) => foldForSearch(tag).includes(foldForSearch(parsed.term.trim()))) ??
        null)
      : null;
  return (
    <Link
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={active}
      href={`/t/${card.id}`}
      onClick={onNavigate}
      onMouseEnter={() => onActivate(rowIndex)}
      className={active ? `${threadRowLink} ${rowActive}` : threadRowLink}
    >
      <span className="block font-serif text-title text-ink">{heading}</span>
      {matchedTag !== null ? (
        <span className="mt-1 block w-fit rounded-xs border border-rule-strong px-1.5 py-0.5 font-mono text-micro text-ink-soft">
          {`#${matchedTag}`}
        </span>
      ) : null}
      {snippet !== null ? (
        <span className="mt-1.5 block font-serif text-piece whitespace-pre-line text-ink-soft">
          <HighlightedText text={snippet.text} ranges={snippet.ranges} />
        </span>
      ) : null}
      {byline !== null ? (
        <span className="mt-1 block font-mono text-meta text-ink-faint">{`— ${byline}`}</span>
      ) : null}
    </Link>
  );
}

/** Memoized (item 10): re-renders only when its row data/active changes. */
export const ThreadRow = memo(ThreadRowInner);

export type TruncatedGroups = { writers: boolean; tags: boolean; threads: boolean };

type ResultsGroupsProps = {
  results: SearchResults;
  /** "dialog" caps each group and offers see-all; "page" shows all returned. */
  variant: "dialog" | "page";
  query: string;
  truncated: TruncatedGroups;
  idPrefix: string;
  /** DOM id for the listbox this component renders (the input's aria-controls). */
  listId?: string;
  activeIndex: number;
  onActivate: (index: number) => void;
  onNavigate?: () => void;
  /** Dimmed, inert paint of a previous answer while revalidating (item 4). */
  stale?: boolean;
};

const DIALOG_GROUP_MAX = 5;

/**
 * Group order for the words: writers, tags, threads — except a `#` tag
 * search, where the threads carrying the tag come first and the tag
 * row last (flows#4). Shared by the groups and flatRowIds so arrow-key
 * order always matches what is on screen.
 *
 * While `stale`, the previous answer paints dimmed and inert
 * (pointer-events off, aria-busy on the listbox, no see-all): it is
 * never activatable — the panel keys arrows/Enter off the current
 * request only — so code#7 holds for interaction while the panel
 * never blanks during a revalidation (item 4).
 */
function groupOrderFor(query: string): SearchResultKind[] {
  return parseSearch(query).scope === "tags"
    ? ["thread", "tag", "writer"]
    : ["writer", "tag", "thread"];
}

/**
 * The result groups inside their listbox, each group only when it has
 * rows. See-all links render after the listbox (code#6): a focusable
 * non-option link never sits inside the listbox group.
 */
export function ResultsGroups({
  results,
  variant,
  query,
  truncated,
  idPrefix,
  listId,
  activeIndex,
  onActivate,
  onNavigate,
  stale = false,
}: ResultsGroupsProps): ReactNode {
  const cap = variant === "dialog" ? DIALOG_GROUP_MAX : Number.POSITIVE_INFINITY;
  // Stale rows were produced by earlier words: the tag chip computes
  // against the producing query, so stale rows get none (item 4).
  const rowQuery = stale ? "" : query;
  const writers = results.writers.slice(0, cap);
  const tags = results.tags.slice(0, cap);
  const threads = results.threads.slice(0, cap);
  const seeAllHref = `/search?q=${encodeURIComponent(query)}`;
  const order = groupOrderFor(query);
  const counts: Record<SearchResultKind, number> = {
    writer: writers.length,
    tag: tags.length,
    thread: threads.length,
  };
  const bases: Record<SearchResultKind, number> = { writer: 0, tag: 0, thread: 0 };
  let nextBase = 0;
  for (const kind of order) {
    bases[kind] = nextBase;
    nextBase += counts[kind];
  }

  const seeAll = (kind: SearchResultKind): ReactNode => {
    if (stale) return null;
    const groupKey =
      kind === "writer" ? "writers" : kind === "tag" ? "tags" : "threads";
    return variant === "dialog" && truncated[groupKey] ? (
      <Link
        key={`see-all-${groupKey}`}
        href={seeAllHref}
        onClick={onNavigate}
        className="inline-flex min-h-11 items-center gap-1.5 px-3 font-mono text-meta text-ink-soft transition-colors duration-quick ease-ink hover:text-ink active:text-ink"
      >
        <Glyph name="arrow-right" />
        see all.
      </Link>
    ) : null;
  };

  const sectionFor = (kind: SearchResultKind): ReactNode => {
    if (kind === "writer") {
      if (writers.length === 0) return null;
      return (
        <section key="writers" role="group" aria-labelledby={`${idPrefix}-writers-label`}>
          <Text as="h2" variant="micro" id={`${idPrefix}-writers-label`} className="px-3">
            writers
          </Text>
          <div className="mt-2 flex flex-col">
            {writers.map((writer, index) => {
              const rowIndex = bases.writer + index;
              return (
                <WriterRow
                  key={writer.penName}
                  writer={writer}
                  id={searchRowId(idPrefix, "writer", index)}
                  active={rowIndex === activeIndex}
                  rowIndex={rowIndex}
                  onActivate={onActivate}
                  onNavigate={onNavigate}
                />
              );
            })}
          </div>
        </section>
      );
    }
    if (kind === "tag") {
      if (tags.length === 0) return null;
      return (
        <section key="tags" role="group" aria-labelledby={`${idPrefix}-tags-label`}>
          <Text as="h2" variant="micro" id={`${idPrefix}-tags-label`} className="px-3">
            tags
          </Text>
          <div className="mt-2 flex flex-col">
            {tags.map((tag, index) => {
              const rowIndex = bases.tag + index;
              return (
                <TagRow
                  key={tag.tag}
                  tag={tag.tag}
                  id={searchRowId(idPrefix, "tag", index)}
                  active={rowIndex === activeIndex}
                  rowIndex={rowIndex}
                  onActivate={onActivate}
                  onNavigate={onNavigate}
                />
              );
            })}
          </div>
        </section>
      );
    }
    if (threads.length === 0) return null;
    return (
      <section key="threads" role="group" aria-labelledby={`${idPrefix}-threads-label`}>
        <Text as="h2" variant="micro" id={`${idPrefix}-threads-label`} className="px-3">
          threads
        </Text>
        <div className="mt-2 flex flex-col">
          {threads.map((result, index) => {
            const rowIndex = bases.thread + index;
            return (
              <ThreadRow
                key={result.card.id}
                result={result}
                query={rowQuery}
                id={searchRowId(idPrefix, "thread", index)}
                active={rowIndex === activeIndex}
                rowIndex={rowIndex}
                onActivate={onActivate}
                onNavigate={onNavigate}
              />
            );
          })}
        </div>
      </section>
    );
  };

  const groups = order.map(sectionFor).filter((entry): entry is ReactNode => entry !== null);
  if (groups.length === 0) {
    return null;
  }
  const seeAlls = order.map(seeAll).filter((entry): entry is ReactNode => entry !== null);

  return (
    <>
      <div
        id={listId}
        role="listbox"
        aria-label="results"
        aria-busy={stale || undefined}
        className={stale ? "pointer-events-none flex flex-col opacity-stale" : "flex flex-col"}
      >
        <div className="flex flex-col gap-6" role="presentation">
          {groups}
        </div>
      </div>
      {seeAlls.length > 0 ? <div className="flex flex-col">{seeAlls}</div> : null}
    </>
  );
}

/** The flat row ids in arrow-key order, for aria-activedescendant. */
export function flatRowIds(
  results: SearchResults,
  variant: "dialog" | "page",
  idPrefix: string,
  query = "",
): string[] {
  const cap = variant === "dialog" ? DIALOG_GROUP_MAX : Number.POSITIVE_INFINITY;
  const ids: string[] = [];
  for (const kind of groupOrderFor(query)) {
    const group =
      kind === "writer" ? results.writers : kind === "tag" ? results.tags : results.threads;
    group.slice(0, cap).forEach((_, index) => ids.push(searchRowId(idPrefix, kind, index)));
  }
  return ids;
}

/**
 * The empty state: today's seed and a few much-used tags as gentle
 * starting points. Choosing one fills the search; nothing is counted.
 */
export function SearchStartPoints({
  seed,
  tags,
  onPick,
}: {
  seed: string;
  tags: readonly string[];
  onPick: (query: string) => void;
}): ReactNode {
  return (
    <div className="flex flex-col gap-3 px-3">
      {seed !== "" ? (
        <p className="font-mono text-meta text-ink-faint">
          today&rsquo;s seed.{" "}
          <button
            type="button"
            onClick={() => onPick(seed)}
            className="inline-flex min-h-11 cursor-pointer items-center font-serif text-piece text-ink italic underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:underline"
          >
            {seed}
          </button>
        </p>
      ) : null}
      {tags.length > 0 ? (
        <p className="font-mono text-meta text-ink-faint">
          or a tag.{" "}
          {tags.map((tag, index) => (
            <span key={tag}>
              <button
                type="button"
                onClick={() => onPick(`#${tag}`)}
                className="inline-flex min-h-11 cursor-pointer items-center font-mono text-ui text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline"
              >
                {`#${tag}`}
              </button>
              {index < tags.length - 1 ? "  " : null}
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}

/** Shown when a search, once letters are in, finds nothing. */
export function NoResultsLine(): ReactNode {
  return <p className="px-3 font-mono text-ui text-ink-soft">nothing here yet. try fewer letters.</p>;
}
