"use client";

// Draw-on (strand-map round): the reusable stroke-drawing primitive.
// A path mounts at stroke-dashoffset 100 (nothing drawn), settles to 0
// a frame later, and the CSS transition (globals.css, [data-draw-on-*],
// ink easing over --duration-slow) draws it in. Callers stagger by
// `drawOnDelayClass(order, count)`; the whole sequence stays fast
// (stagger 300 ms + segment 520 ms = 820 ms total) because it plays
// on often-opened pages. Under reduced motion the caller passes
// `enabled: false`: nothing is ever hidden, no delay applies, and the
// global reduced-motion rule would zero the transition anyway.

import { useEffect, useState } from "react";

/** Per-segment draw time (the --duration-slow token, 520 ms). */
export const DRAW_ON_SEGMENT_MS = 520;
/** Widest stagger any segment waits before its draw begins. */
export const DRAW_ON_STAGGER_MS = 300;
/** The whole draw-on sequence, first dash to last: 300 + 520 ms. */
export const DRAW_ON_TOTAL_MS = DRAW_ON_STAGGER_MS + DRAW_ON_SEGMENT_MS;

/**
 * Whether the draw-on has begun (`drawn`: flip dashoffset to 0) and
 * whether the whole sequence is over (`finished`: callers drop the
 * dash attributes and later delays). Disabled means already drawn and
 * finished, synchronously — reduced-motion callers never hide a frame.
 * Latched per mount: later prop changes here do not restart it, so a
 * strand switch never replays the drawing.
 */
export function useDrawOn(
  enabled: boolean,
  totalMs: number = DRAW_ON_TOTAL_MS,
): { drawn: boolean; finished: boolean } {
  const [drawn, setDrawn] = useState(!enabled);
  const [finished, setFinished] = useState(!enabled);
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let frame = 0;
    if (typeof requestAnimationFrame === "function") {
      frame = requestAnimationFrame(() => setDrawn(true));
    } else {
      queueMicrotask(() => setDrawn(true));
    }
    const timer = setTimeout(() => setFinished(true), totalMs);
    return () => {
      if (frame !== 0) {
        cancelAnimationFrame(frame);
      }
      clearTimeout(timer);
    };
    // Mount-only by design (see above); totalMs is a constant token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { drawn: drawn || !enabled, finished: finished || !enabled };
}

/**
 * The `delay-*` class for the segment at `order` of `count` (0-based,
 * in drawing order): spread evenly over the stagger window so the
 * sequence reads as growth, first segment immediate.
 */
export function drawOnDelayClass(order: number, count: number): string {
  if (count <= 1 || order <= 0) {
    return "";
  }
  const frac = Math.min(1, order / (count - 1));
  if (frac <= 0.2) {
    return "delay-75";
  }
  if (frac <= 0.4) {
    return "delay-150";
  }
  if (frac <= 0.65) {
    return "delay-200";
  }
  return "delay-300";
}
