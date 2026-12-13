"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useMediaQuery } from "../media-query";
import { cx } from "../cx";
import {
  advanceFloatMarks,
  segmentFloatWords,
  segmentGraphemes,
  isFloatWhitespace,
  diffFloat,
  FLOAT_MAX_STAGGER,
  type FloatMarks,
} from "./float-core";

export {
  segmentGraphemes,
  segmentFloatWords,
  diffFloat,
  advanceFloatMarks,
  isFloatWhitespace,
  FLOAT_MAX_ANIMATING,
  FLOAT_MAX_STAGGER,
  FLOAT_WORD_SEGMENT_MAX,
  type FloatDiff,
  type FloatMark,
  type FloatMarks,
  type FloatSegment,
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
 * A float char on its own is an inline-block, and the line box may
 * break before or after every atomic inline — so a half-arrived word
 * could split across lines ("a / nd the gulls"). Each word holding a
 * mark therefore renders whole inside one inline-block nowrap wrapper
 * (`data-float-word`): lines break only at the plain whitespace text
 * between words, never inside one. Settled words stay single text
 * nodes, so long text costs O(1) DOM nodes beyond the words still in
 * flight. The wrapper keys on its first mark's id, which survives the
 * index shifts an edit causes, so a running animation never restarts.
 */
/* Each float mark animates exactly once, from the moment its span
   mounts, through the Web Animations API rather than a CSS animation:
   a style recalculation (WebKit restyles inline content as the line
   grows) or a React re-render can restart a CSS animation, which made
   every in-flight letter jump back when the next one arrived. A WAAPI
   animation belongs to the element, so new letters never disturb the
   ones still settling. Timing still comes from the float tokens. */
const startedFloats = new WeakSet<Element>();

function readMs(value: string, fallback: number): number {
  const trimmed = value.trim();
  if (trimmed.endsWith("ms")) return Number.parseFloat(trimmed) || fallback;
  if (trimmed.endsWith("s")) return (Number.parseFloat(trimmed) || 0) * 1000 || fallback;
  return fallback;
}

function startFloat(node: HTMLSpanElement | null, order: number): void {
  if (node === null || startedFloats.has(node) || typeof node.animate !== "function") return;
  startedFloats.add(node);
  const style = getComputedStyle(node);
  const duration = readMs(style.getPropertyValue("--st-float-duration"), 600);
  const step = readMs(style.getPropertyValue("--st-float-step"), 26);
  const rise = style.getPropertyValue("--st-float-rise").trim() || "0.54em";
  const blur = style.getPropertyValue("--st-float-blur").trim() || "0px";
  const easing = style.getPropertyValue("--ease-ink").trim() || "ease-out";
  node.animate(
    [
      { opacity: 0, transform: `translateY(${rise})`, filter: `blur(${blur})` },
      { opacity: 1, transform: "translateY(0)", filter: "blur(0)" },
    ],
    { duration, delay: step * order, easing, fill: "backwards" },
  );
}

function FloatChar({ grapheme, order }: { grapheme: string; order: number }) {
  const ref = useCallback((node: HTMLSpanElement | null) => startFloat(node, order), [order]);
  return (
    <span ref={ref} data-float-char="" data-float-i={order}>
      {grapheme}
    </span>
  );
}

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
  for (const segment of segmentFloatWords(graphemes, marks)) {
    if (segment.kind === "text") {
      nodes.push(segment.text);
      continue;
    }
    const children: ReactNode[] = [];
    let settled = "";
    let firstMarkId: number | null = null;
    segment.graphemes.forEach((grapheme, offset) => {
      const mark = marks.get(segment.start + offset);
      if (mark !== undefined && !isFloatWhitespace(grapheme)) {
        if (settled !== "") {
          children.push(settled);
          settled = "";
        }
        if (firstMarkId === null) firstMarkId = mark.id;
        children.push(
          <FloatChar
            key={`float-${mark.id}`}
            grapheme={grapheme}
            order={Math.min(mark.order, FLOAT_MAX_STAGGER)}
          />,
        );
      } else {
        settled += grapheme;
      }
    });
    if (settled !== "") children.push(settled);
    nodes.push(
      <span
        key={`word-${firstMarkId ?? segment.start}`}
        data-float-word=""
        className="inline-block whitespace-nowrap"
      >
        {children}
      </span>,
    );
  }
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
