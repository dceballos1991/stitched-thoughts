/*
 * Pure grapheme-diff machinery for the typewriter float. A textarea can
 * only paint whole strings, so the float renders an overlay mirror and
 * animates just the graphemes an edit inserted. Everything here is pure
 * and unit-tested; the React layer only keeps the maps moving.
 */

/** One animating grapheme: stable id (survives index shifts), stagger order. */
export type FloatMark = { id: number; order: number };

/** index (grapheme position in the current text) -> mark */
export type FloatMarks = ReadonlyMap<number, FloatMark>;

/** Cap live animated spans so a huge paste stays a short ripple, not a storm. */
export const FLOAT_MAX_ANIMATING = 48;
/** Stagger steps beyond this share the last delay (see globals.css). */
export const FLOAT_MAX_STAGGER = 12;

const graphemeSegmenter: Intl.Segmenter | null =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("und", { granularity: "grapheme" })
    : null;

/** Split text into user-perceived characters (emoji ZWJ sequences, flags,
 * combining sequences and CJK each stay one unit). Falls back to code
 * points where Intl.Segmenter is missing. */
export function segmentGraphemes(text: string): string[] {
  if (text === "") return [];
  if (graphemeSegmenter !== null) {
    return Array.from(graphemeSegmenter.segment(text), (part) => part.segment);
  }
  return Array.from(text);
}

/** Whitespace graphemes are never wrapped: an inline-block space collapses
 * to zero width and the following text would jump until it settled. */
export function isFloatWhitespace(grapheme: string): boolean {
  return /^\s+$/u.test(grapheme);
}

export type FloatDiff = {
  /** Grapheme index where the change starts (prefix length). */
  at: number;
  /** Graphemes inserted at `at` in the new text. */
  inserted: string[];
  /** Graphemes removed at `at` in the old text. */
  deleted: number;
};

/** The single replaced range between two texts, by common prefix/suffix.
 * One range covers typing, deletion, selection-replace, autocorrect and
 * paste alike — `inserted` is what floats in. */
export function diffFloat(prev: string, next: string): FloatDiff {
  if (prev === next) return { at: segmentGraphemes(next).length, inserted: [], deleted: 0 };
  const before = segmentGraphemes(prev);
  const after = segmentGraphemes(next);
  let at = 0;
  const limit = Math.min(before.length, after.length);
  while (at < limit && before[at] === after[at]) at += 1;
  let suffix = 0;
  while (
    suffix < limit - at &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  return {
    at,
    inserted: after.slice(at, after.length - suffix),
    deleted: before.length - at - suffix,
  };
}

/**
 * Move live marks across an edit: marks before the change keep position,
 * marks inside the replaced range die with their graphemes, marks after
 * shift by the length delta, and inserted graphemes (up to the cap)
 * arrive as fresh marks in reading order. Ids persist across shifts so
 * React reuses the DOM node and a running animation never restarts.
 */
export function advanceFloatMarks(
  marks: FloatMarks,
  diff: FloatDiff,
  nextId: number,
): { marks: FloatMarks; nextId: number } {
  const { at, inserted, deleted } = diff;
  const delta = inserted.length - deleted;
  const out = new Map<number, FloatMark>();
  for (const [index, mark] of marks) {
    if (index < at) {
      out.set(index, mark);
    } else if (index >= at + deleted) {
      out.set(index + delta, mark);
    }
  }
  let id = nextId;
  const budget = Math.max(0, FLOAT_MAX_ANIMATING - out.size);
  const fresh = Math.min(inserted.length, budget);
  for (let i = 0; i < fresh; i += 1) {
    if (!isFloatWhitespace(inserted[i] ?? "")) {
      out.set(at + i, { id, order: i });
      id += 1;
    }
  }
  return { marks: out, nextId: id };
}
