/*
 * Pure grapheme-diff machinery for the typewriter float. A textarea can
 * only paint whole strings, so the float renders an overlay mirror and
 * animates just the graphemes an edit inserted. Everything here is pure
 * and unit-tested; the React layer only keeps the maps moving.
 */

/** One animating grapheme: stable id (survives index shifts), stagger order. */
/** `at`: when the mark was born (ms, the caller's clock); 0 = unknown. */
export type FloatMark = { id: number; order: number; at?: number };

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

/**
 * One stretch of graphemes for rendering: settled text stays a plain run,
 * while a word holding a live mark becomes one nowrap unit (see
 * segmentFloatWords). `start` is the grapheme index of its first char.
 */
export type FloatSegment =
  | { kind: "text"; text: string }
  | { kind: "word"; graphemes: string[]; start: number };

/** Longest grapheme run kept in one nowrap word unit. A pasted token
 * longer than this chunks at the cap, so it can still wrap somewhere
 * near where the native field wraps it instead of overflowing whole. */
export const FLOAT_WORD_SEGMENT_MAX = 16;

/**
 * Split graphemes into render segments. A word — a maximal run of
 * non-whitespace graphemes, punctuation riding along — that holds at
 * least one marked grapheme becomes a single word segment, so the
 * renderer can hold it in one inline-block: lines then break only
 * between words, never between a settled char and a floating one.
 * Words without marks stay settled text (no wrapper cost on long
 * writing), and whitespace stays plain text between segments, which
 * is where the line breaks live. Runs are logical-order; callers
 * render them dir-auto, so RTL words order and wrap like LTR ones.
 */
export function segmentFloatWords(graphemes: string[], marks: FloatMarks): FloatSegment[] {
  const segments: FloatSegment[] = [];
  const pushText = (text: string) => {
    if (text === "") return;
    const last = segments[segments.length - 1];
    if (last?.kind === "text") {
      last.text += text;
    } else {
      segments.push({ kind: "text", text });
    }
  };
  const hasMark = (start: number, end: number) => {
    for (let i = start; i < end; i += 1) {
      if (marks.has(i)) return true;
    }
    return false;
  };
  let i = 0;
  while (i < graphemes.length) {
    if (isFloatWhitespace(graphemes[i] ?? "")) {
      pushText(graphemes[i] ?? "");
      i += 1;
      continue;
    }
    let j = i;
    while (j < graphemes.length && !isFloatWhitespace(graphemes[j] ?? "")) j += 1;
    if (!hasMark(i, j)) {
      pushText(graphemes.slice(i, j).join(""));
    } else {
      for (let s = i; s < j; s += FLOAT_WORD_SEGMENT_MAX) {
        const e = Math.min(s + FLOAT_WORD_SEGMENT_MAX, j);
        if (hasMark(s, e)) {
          segments.push({ kind: "word", graphemes: graphemes.slice(s, e), start: s });
        } else {
          pushText(graphemes.slice(s, e).join(""));
        }
      }
    }
    i = j;
  }
  return segments;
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
  now = 0,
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
      out.set(at + i, { id, order: i, at: now });
      id += 1;
    }
  }
  return { marks: out, nextId: id };
}

/**
 * How long a mark lives: the float itself plus its stagger plus a little
 * headroom, so its span unmounts only after the glyph has settled.
 */
export function floatMarkTtl(order: number, durationMs: number, stepMs: number): number {
  return durationMs + order * stepMs + 120;
}

/**
 * Drop marks whose animation has finished. Each mark expires on its own
 * clock, so a long fast burst of typing never fills FLOAT_MAX_ANIMATING
 * with letters that settled long ago (which used to stop the float until
 * the writer paused). Marks without a birth time are kept.
 */
export function pruneFloatMarks(
  marks: FloatMarks,
  now: number,
  durationMs: number,
  stepMs: number,
): FloatMarks {
  let changed = false;
  const out = new Map<number, FloatMark>();
  for (const [index, mark] of marks) {
    if (mark.at !== undefined && mark.at > 0 && now - mark.at >= floatMarkTtl(mark.order, durationMs, stepMs)) {
      changed = true;
      continue;
    }
    out.set(index, mark);
  }
  return changed ? out : marks;
}

/** Ms until the next mark expires, or null when none carries a birth time. */
export function nextFloatExpiry(
  marks: FloatMarks,
  now: number,
  durationMs: number,
  stepMs: number,
): number | null {
  let soonest: number | null = null;
  for (const mark of marks.values()) {
    if (mark.at === undefined || mark.at <= 0) continue;
    const left = mark.at + floatMarkTtl(mark.order, durationMs, stepMs) - now;
    soonest = soonest === null ? left : Math.min(soonest, left);
  }
  return soonest === null ? null : Math.max(0, soonest);
}
