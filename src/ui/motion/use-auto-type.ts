"use client";

import { useEffect, useState } from "react";
import { useMediaQuery } from "../media-query";
import { segmentGraphemes } from "./float-core";

export type AutoTypeOptions = {
  /** Milliseconds per grapheme while typing. Default 55. */
  typeMs?: number;
  /** Milliseconds per grapheme while erasing. Default 26. */
  eraseMs?: number;
  /** Resting beat with the full sentence shown. Default 1800. */
  holdMs?: number;
  /** Pause on empty before the next sentence. Default 420. */
  gapMs?: number;
  /** Run the loop. Default true. */
  enabled?: boolean;
};

/**
 * A hand writing and erasing in place: types each sentence grapheme by
 * grapheme, rests, erases, and moves to the next, forever. Pair the
 * returned text with FloatInText and every arrival floats in while the
 * erasures simply give back their place. Under reduced motion the
 * sentences swap whole, on the hold beat, with nothing travelling.
 */
export function useAutoType(
  sentences: readonly string[],
  { typeMs = 55, eraseMs = 26, holdMs = 1800, gapMs = 420, enabled = true }: AutoTypeOptions = {},
): string {
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  /* Starts empty and types up from the first grapheme (the prototype
     flashed the whole first sentence for one gap beat before typing;
     callers such as the home hero paint it as a placeholder line, where
     a full-sentence flash reads as a glitch). */
  const [text, setText] = useState("");
  /* Reduced motion swaps whole sentences on the tick: derived from
     this index at render, so no synchronous setState in an effect. */
  const [reducedIndex, setReducedIndex] = useState(0);
  const key = sentences.join("\n");

  useEffect(() => {
    if (!enabled || sentences.length === 0) return;
    if (reduced) {
      const timer = window.setInterval(() => {
        setReducedIndex((index) => (index + 1) % sentences.length);
      }, holdMs + gapMs);
      return () => window.clearInterval(timer);
    }

    let cancelled = false;
    let timer: number | undefined;
    let sentence = 0;
    let graphemes = segmentGraphemes(sentences[0] ?? "");
    let shown = 0;

    const step = () => {
      if (cancelled) return;
      if (shown < graphemes.length) {
        shown += 1;
        setText(graphemes.slice(0, shown).join(""));
        timer = window.setTimeout(step, typeMs);
      } else {
        timer = window.setTimeout(eraseStep, holdMs);
      }
    };
    const eraseStep = () => {
      if (cancelled) return;
      if (shown > 0) {
        shown -= 1;
        setText(graphemes.slice(0, shown).join(""));
        timer = window.setTimeout(eraseStep, eraseMs);
      } else {
        sentence = (sentence + 1) % sentences.length;
        graphemes = segmentGraphemes(sentences[sentence] ?? "");
        timer = window.setTimeout(step, gapMs);
      }
    };
    timer = window.setTimeout(step, gapMs);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
    // sentences identity is carried by `key`; timings are read live.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reduced, enabled]);

  if (reduced) {
    return sentences.length === 0 ? "" : (sentences[reducedIndex % sentences.length] ?? "");
  }
  return text;
}
