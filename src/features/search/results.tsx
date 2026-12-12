"use client";

// Shared search result rows (round 3, WP2): writers, tags and threads in
// that order — threads first for a `#` tag search (flows#4) — the same
// in the header sheet and on /search. Anonymity is
// structural here: a thread row takes any byline from the matched stitch
// in its own thread, visible to this reader, and only when that stitch
// was signed named. Anonymous matches show the words and nothing else —
// no pen name, no hand, no "by". thread.rank is an opaque ordering
// signal and is never rendered.
import type { ReactNode } from "react";
import Link from "next/link";
import { parseSearch, visibleStitches } from "@/domain/rules";
import type { SearchResults, Thread } from "@/domain/types";
import { useStitched } from "@/data/provider";
import { Text } from "@/ui";
import { HandMarkView } from "@/features/hand";
import { openingWords } from "@/features/reading/format";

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

/**
 * The pen name a thread row may show: only the pen name of the matched
 * stitch itself, only when it was signed named, and only when that
 * stitch is visible to this reader. Anything else shows no byline.
 */
function matchedBylineName(
  visible: Thread["stitches"],
  matchedStitchId: string | null,
): string | null {
  if (matchedStitchId === null) {
    return null;
  }
  const stitch = visible.find((entry) => entry.id === matchedStitchId);
  if (stitch === undefined || stitch.signature !== "named" || stitch.penName === null) {
    return null;
  }
  return stitch.penName;
}

// Rows are tabIndex -1 (code#6): focus stays in the combobox input and
// aria-activedescendant names the row; Tab must never land on an option.
const rowLink =
  "block min-h-11 rounded-xs px-2 py-2 transition-colors duration-calm ease-ink hover:bg-ink-wash focus-visible:bg-ink-wash";
const rowActive = "bg-ink-wash";

type RowProps = {
  id: string;
  active: boolean;
  onActivate: () => void;
  onNavigate?: () => void;
};

export function WriterRow({
  writer,
  id,
  active,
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
      onMouseEnter={onActivate}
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

export function TagRow({
  tag,
  id,
  active,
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
      onMouseEnter={onActivate}
      className={active ? `${rowLink} ${rowActive}` : rowLink}
    >
      <span className="font-mono text-ui text-ink">{`#${tag}`}</span>
    </Link>
  );
}

export function ThreadRow({
  result,
  id,
  active,
  onActivate,
  onNavigate,
}: RowProps & { result: SearchResults["threads"][number] }): ReactNode {
  const me = useStitched((state) => state.me);
  const { thread, snippet, matchedStitchId } = result;
  // Blocked hands stay hidden here exactly as in the reading view
  // (code#18): the heading comes from the first visible stitch, and a
  // snippet matched on a blocked stitch is not shown at all.
  const visible = visibleStitches(thread, me);
  const heading =
    thread.title !== null && thread.title !== ""
      ? thread.title
      : openingWords({ ...thread, stitches: visible });
  const byline = matchedBylineName(visible, matchedStitchId);
  const showSnippet =
    snippet !== null &&
    matchedStitchId !== null &&
    visible.some((entry) => entry.id === matchedStitchId);
  return (
    <Link
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={active}
      href={`/t/${thread.id}`}
      onClick={onNavigate}
      onMouseEnter={onActivate}
      className={active ? `${rowLink} ${rowActive}` : rowLink}
    >
      <span className="block font-serif text-piece text-ink">{heading}</span>
      {showSnippet && snippet !== null ? (
        <span className="mt-1 block font-serif text-piece whitespace-pre-line text-ink-soft">
          <HighlightedText text={snippet.text} ranges={snippet.ranges} />
        </span>
      ) : null}
      {byline !== null ? (
        <span className="mt-1 block font-mono text-meta text-ink-faint">{`— ${byline}`}</span>
      ) : null}
    </Link>
  );
}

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
};

const DIALOG_GROUP_MAX = 5;

/**
 * Group order for the words: writers, tags, threads — except a `#` tag
 * search, where the threads carrying the tag come first and the tag
 * row last (flows#4). Shared by the groups and flatRowIds so arrow-key
 * order always matches what is on screen.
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
}: ResultsGroupsProps): ReactNode {
  const cap = variant === "dialog" ? DIALOG_GROUP_MAX : Number.POSITIVE_INFINITY;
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
    const groupKey =
      kind === "writer" ? "writers" : kind === "tag" ? "tags" : "threads";
    return variant === "dialog" && truncated[groupKey] ? (
      <Link
        key={`see-all-${groupKey}`}
        href={seeAllHref}
        onClick={onNavigate}
        className="inline-flex min-h-11 items-center px-2 font-mono text-meta text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline"
      >
        see all.
      </Link>
    ) : null;
  };

  const sectionFor = (kind: SearchResultKind): ReactNode => {
    if (kind === "writer") {
      if (writers.length === 0) return null;
      return (
        <section key="writers" role="group" aria-labelledby={`${idPrefix}-writers-label`}>
          <Text as="h2" variant="micro" id={`${idPrefix}-writers-label`} className="px-2">
            writers
          </Text>
          <div className="mt-1 flex flex-col">
            {writers.map((writer, index) => {
              const rowIndex = bases.writer + index;
              return (
                <WriterRow
                  key={writer.penName}
                  writer={writer}
                  id={searchRowId(idPrefix, "writer", index)}
                  active={rowIndex === activeIndex}
                  onActivate={() => onActivate(rowIndex)}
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
          <Text as="h2" variant="micro" id={`${idPrefix}-tags-label`} className="px-2">
            tags
          </Text>
          <div className="mt-1 flex flex-col">
            {tags.map((tag, index) => {
              const rowIndex = bases.tag + index;
              return (
                <TagRow
                  key={tag.tag}
                  tag={tag.tag}
                  id={searchRowId(idPrefix, "tag", index)}
                  active={rowIndex === activeIndex}
                  onActivate={() => onActivate(rowIndex)}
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
        <Text as="h2" variant="micro" id={`${idPrefix}-threads-label`} className="px-2">
          threads
        </Text>
        <div className="mt-1 flex flex-col">
          {threads.map((result, index) => {
            const rowIndex = bases.thread + index;
            return (
              <ThreadRow
                key={result.thread.id}
                result={result}
                id={searchRowId(idPrefix, "thread", index)}
                active={rowIndex === activeIndex}
                onActivate={() => onActivate(rowIndex)}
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
      <div id={listId} role="listbox" aria-label="results" className="flex flex-col">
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
    <div className="flex flex-col gap-3 px-2">
      {seed !== "" ? (
        <p className="font-mono text-meta text-ink-faint">
          today&rsquo;s seed.{" "}
          <button
            type="button"
            onClick={() => onPick(seed)}
            className="cursor-pointer font-serif text-piece text-ink italic underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:underline"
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
                className="cursor-pointer font-mono text-ui text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline"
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
  return <p className="px-2 font-mono text-ui text-ink-soft">nothing here yet. try fewer letters.</p>;
}
