"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMediaQuery } from "../media-query";
import { cx } from "../cx";
import {
  advanceFloatMarks,
  segmentGraphemes,
  isFloatWhitespace,
  diffFloat,
  FLOAT_MAX_STAGGER,
  type FloatMarks,
} from "./float-core";

export {
  segmentGraphemes,
  diffFloat,
  advanceFloatMarks,
  isFloatWhitespace,
  FLOAT_MAX_ANIMATING,
  FLOAT_MAX_STAGGER,
  type FloatDiff,
  type FloatMark,
  type FloatMarks,
} from "./float-core";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
/* --st-float-duration (460ms) plus stagger headroom, then marks settle. */
const FLOAT_SETTLE_MS = 760;

/**
 * Tracks which graphemes of `text` are still floating in. `frozen` pauses
 * tracking (IME composition owns the text then); the diff runs once,
 * against the pre-composition text, when the composition commits.
 * Reduced motion never animates: marks stay empty, text simply changes.
 */
export function useFloatMarks(text: string, frozen = false): FloatMarks {
  const reduced = useMediaQuery(REDUCED_MOTION_QUERY);
  const [marks, setMarks] = useState<FloatMarks>(() => new Map());
  const prevTextRef = useRef(text);
  const marksRef = useRef<FloatMarks>(marks);
  const idRef = useRef(1);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (frozen) return;
    const prev = prevTextRef.current;
    prevTextRef.current = text;
    if (reduced || prev === text) {
      if (marksRef.current.size > 0) {
        marksRef.current = new Map();
        setMarks(marksRef.current);
      }
      return;
    }
    const advanced = advanceFloatMarks(marksRef.current, diffFloat(prev, text), idRef.current);
    idRef.current = advanced.nextId;
    marksRef.current = advanced.marks;
    setMarks(advanced.marks);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      marksRef.current = new Map();
      setMarks(marksRef.current);
    }, FLOAT_SETTLE_MS);
  }, [text, frozen, reduced]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  return marks;
}

/**
 * Renders `text` with the marked graphemes wrapped in float spans.
 * Settled runs stay single text nodes, so long text costs O(1) DOM nodes
 * beyond the few spans still in flight.
 */
export function FloatGlyphs({
  text,
  marks,
  className,
}: {
  text: string;
  marks: FloatMarks;
  className?: string;
}) {
  const graphemes = segmentGraphemes(text);
  const nodes: ReactNode[] = [];
  let settled = "";
  const flush = () => {
    if (settled !== "") {
      nodes.push(settled);
      settled = "";
    }
  };
  graphemes.forEach((grapheme, index) => {
    const mark = marks.get(index);
    if (mark !== undefined && !isFloatWhitespace(grapheme)) {
      flush();
      nodes.push(
        <span
          key={`float-${mark.id}`}
          data-float-char=""
          data-float-i={Math.min(mark.order, FLOAT_MAX_STAGGER)}
        >
          {grapheme}
        </span>,
      );
    } else {
      settled += grapheme;
    }
  });
  flush();
  return <span className={className}>{nodes}</span>;
}

/**
 * Static text whose newly inserted graphemes float into place — the
 * reading-face twin of FloatTextarea. Feed it changing text (an
 * auto-typing loop, a streaming reply) and each arrival settles like
 * ink arriving from just below the line.
 */
export function FloatInText({
  text,
  float = true,
  className,
}: {
  text: string;
  /** Set false to render plain text (reduced motion also settles instantly). */
  float?: boolean;
  className?: string;
}) {
  const marks = useFloatMarks(text);
  return (
    <span className={cx(className)}>
      <FloatGlyphs text={text} marks={float ? marks : EMPTY_MARKS} />
    </span>
  );
}

const EMPTY_MARKS: FloatMarks = new Map();
