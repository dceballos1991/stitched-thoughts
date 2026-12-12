// Windowed search snippets (plan 07, D-36/P1): the snippet is a
// window around the match — never the whole stitch — with highlight
// ranges recomputed on the window text via the domain helper, so
// offsets always land inside the returned text. Word-unit text keeps
// the matched word ±4 words; char-unit (CJK) text keeps the match
// span ±30 graphemes, clipped to the stitch on both sides.
import { highlightRanges, unitForText } from "@/domain/rules";

export type Snippet = { text: string; ranges: [number, number][] };

/** Words of context kept either side of a word-unit match. */
export const SNIPPET_CONTEXT_WORDS = 4;

/** Graphemes of context kept either side of a char-unit match span. */
export const SNIPPET_CONTEXT_GRAPHEMES = 30;

const graphemeSegmenter = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});

type Span = { start: number; end: number };

function wordSpans(text: string): Span[] {
  const spans: Span[] = [];
  for (const match of text.matchAll(/\S+/gu)) {
    const start = match.index ?? 0;
    spans.push({ start, end: start + match[0].length });
  }
  return spans;
}

/** Index of the word span holding `position` (last span when past the end). */
function wordIndexAt(spans: readonly Span[], position: number): number {
  const at = spans.findIndex((span) => position < span.end);
  return at === -1 ? spans.length - 1 : at;
}

function wordWindow(
  text: string,
  ranges: readonly [number, number][],
): { text: string; offset: number } | null {
  const words = wordSpans(text);
  if (words.length === 0) return null;
  const first = ranges[0];
  const last = ranges[ranges.length - 1];
  if (first === undefined || last === undefined) return null;
  const from = words[Math.max(0, wordIndexAt(words, first[0]) - SNIPPET_CONTEXT_WORDS)];
  const to =
    words[Math.min(words.length - 1, wordIndexAt(words, last[0]) + SNIPPET_CONTEXT_WORDS)];
  if (from === undefined || to === undefined) return null;
  return { text: text.slice(from.start, to.end), offset: from.start };
}

function charWindow(
  text: string,
  ranges: readonly [number, number][],
): { text: string; offset: number } | null {
  const segments = [...graphemeSegmenter.segment(text)];
  if (segments.length === 0) return null;
  const first = ranges[0];
  const last = ranges[ranges.length - 1];
  if (first === undefined || last === undefined) return null;
  const indexAt = (position: number): number => {
    const at = segments.findIndex(
      (segment) => position < segment.index + segment.segment.length,
    );
    return at === -1 ? segments.length - 1 : at;
  };
  const fromSegment =
    segments[Math.max(0, indexAt(first[0]) - SNIPPET_CONTEXT_GRAPHEMES)];
  const toSegment =
    segments[
      Math.min(segments.length - 1, indexAt(last[1] - 1) + SNIPPET_CONTEXT_GRAPHEMES)
    ];
  if (fromSegment === undefined || toSegment === undefined) return null;
  const end = toSegment.index + toSegment.segment.length;
  return { text: text.slice(fromSegment.index, end), offset: fromSegment.index };
}

/**
 * The windowed snippet for one matched stitch, or null when the term
 * does not highlight anywhere in the text (a title/tag-only match
 * carries no snippet). Ranges are recomputed on the window; should a
 * boundary ever clip a fuzzy span out of the recompute, the original
 * ranges are remapped by the window offset instead of dropping them.
 */
export function windowSnippet(text: string, term: string): Snippet | null {
  const ranges = highlightRanges(text, term);
  if (ranges.length === 0) return null;
  const window =
    unitForText(text) === "char" ? charWindow(text, ranges) : wordWindow(text, ranges);
  if (window === null) return { text, ranges };
  const recomputed = highlightRanges(window.text, term);
  if (recomputed.length > 0) {
    return { text: window.text, ranges: recomputed };
  }
  const remapped: [number, number][] = ranges
    .filter(([start, end]) => end > window.offset && start < window.offset + window.text.length)
    .map(
      ([start, end]) =>
        [
          Math.max(0, start - window.offset),
          Math.min(window.text.length, end - window.offset),
        ] as [number, number],
    );
  return { text: window.text, ranges: remapped };
}
