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

import { useEffect, useRef, useState, type RefObject } from "react";

/** Per-segment draw time (the --duration-slow token, 520 ms). */
export const DRAW_ON_SEGMENT_MS = 520;
/** Widest stagger any segment waits before its draw begins. */
export const DRAW_ON_STAGGER_MS = 300;
/** The whole draw-on sequence, first dash to last: 300 + 520 ms. */
export const DRAW_ON_TOTAL_MS = DRAW_ON_STAGGER_MS + DRAW_ON_SEGMENT_MS;
// NOTE: the thread map now grows level by level (growSegmentMs); its
// `finished` latch uses DRAW_ON_GROW_MS plus a frame of slack.

/**
 * Whether the draw-on has begun (`drawn`: flip dashoffset to 0) and
 * whether the whole sequence is over (`finished`: callers drop the
 * dash attributes and later delays). Disabled means already drawn and
 * finished, synchronously — reduced-motion callers never hide a frame.
 * Latched per mount: later prop changes here do not restart it, so a
 * strand switch never replays the drawing.
 */
export interface DrawOnOptions {
  /** Start only once this element is on screen (≥20% visible — a tall
   *  diagram's top fifth is already "here" long before 40% shows, and
   *  waiting for the rest meant arriving readers saw it finished) and
   *  the tab is visible, so a reader never misses the drawing while
   *  the page is still arriving. Absent: start on mount. */
  target?: RefObject<Element | null>;
  /** A beat after the element is seen before drawing begins (founder:
   *  "by the time the page loads I missed the animation"). */
  delayMs?: number;
  /** Called once, when the drawing actually begins (sound cue). */
  onStart?: () => void;
}

/** Whole growth budget for a tree drawn level by level (≈1 s). */
export const DRAW_ON_GROW_MS = 1000;

/**
 * Per-level segment time for a tree `levels` deep: the growth fills
 * DRAW_ON_GROW_MS, but a segment never draws faster than 70 ms (it
 * would read as a pop) or slower than 180 ms (it would drag).
 */
export function growSegmentMs(levels: number): number {
  return Math.round(Math.min(180, Math.max(70, DRAW_ON_GROW_MS / Math.max(1, levels))));
}

/** When a level-by-level growth is surely over (deepest trees draw at
 *  the 70 ms floor), so callers may drop the dash attributes. */
export const DRAW_ON_GROW_LATCH_MS = 2600;

/** Default beat between "seen" and "drawing" for page-open draws. */
export const DRAW_ON_START_DELAY_MS = 350;

export function useDrawOn(
  enabled: boolean,
  totalMs: number = DRAW_ON_TOTAL_MS,
  options: DrawOnOptions = {},
): { drawn: boolean; finished: boolean } {
  const [drawn, setDrawn] = useState(!enabled);
  const [finished, setFinished] = useState(!enabled);
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const { target, delayMs = 0 } = optionsRef.current;
    let frames: number[] = [];
    let startTimer: ReturnType<typeof setTimeout> | undefined;
    let finishTimer: ReturnType<typeof setTimeout> | undefined;
    let started = false;
    let observer: IntersectionObserver | undefined;
    const draw = () => {
      optionsRef.current.onStart?.();
      if (typeof requestAnimationFrame === "function") {
        /* Two frames, not one: the first paints the undrawn state with
           its transition styles in place, so flipping the offset on
           the second frame always animates instead of popping in
           already-drawn when the observer fires before first paint. */
        const first = requestAnimationFrame(() => {
          frames.push(requestAnimationFrame(() => setDrawn(true)));
        });
        frames = [first];
      } else {
        queueMicrotask(() => setDrawn(true));
      }
      finishTimer = setTimeout(() => setFinished(true), totalMs);
    };
    const begin = () => {
      if (started) {
        return;
      }
      started = true;
      observer?.disconnect();
      document.removeEventListener("visibilitychange", onVisible);
      if (delayMs > 0) {
        startTimer = setTimeout(draw, delayMs);
      } else {
        draw();
      }
    };
    let seen = false;
    function onVisible() {
      if (seen && document.visibilityState === "visible") {
        begin();
      }
    }
    const element = target?.current ?? null;
    if (element !== null && typeof IntersectionObserver === "function") {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            seen = true;
            onVisible();
          }
        },
        { threshold: 0.2 },
      );
      observer.observe(element);
      document.addEventListener("visibilitychange", onVisible);
    } else {
      begin();
    }
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", onVisible);
      for (const id of frames) {
        cancelAnimationFrame(id);
      }
      clearTimeout(startTimer);
      clearTimeout(finishTimer);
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
