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

/** A child segment starts when its parent is this far drawn. */
export const GROW_OVERLAP = 0.65;
/** Growth totals (first dash to last segment end) by depth: ~1.8–2.4 s. */
export const GROW_TOTAL_MIN_MS = 1800;
export const GROW_TOTAL_MAX_MS = 2400;
/** Nominal whole-growth budget, mid-range of the depth totals. */
export const DRAW_ON_GROW_MS = 2100;
/** Segment easing: slow start, quick middle, gentle settle. */
export const GROW_EASE = "cubic-bezier(0.65, 0, 0.35, 1)";
/** Node bloom easing: scale 0→1 with a soft overshoot past 1. */
export const GROW_BLOOM_EASE = "cubic-bezier(0.34, 1.45, 0.64, 1)";
/** Node bloom time, starting as its segment tip arrives. */
export const GROW_BLOOM_MS = 380;
/** Tassel unfurl time, after the last segment lands. */
export const GROW_TASSEL_MS = 560;
/** Tassel easing: a quick ease-out settle, no overshoot. */
export const GROW_TASSEL_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

/** Whole growth time for a tree `levels` deep (longest path, in
 *  segments): deeper trees take longer, clamped to 1.8–2.4 s. */
export function growthTotalMs(levels: number): number {
  const depth = Math.max(1, Math.round(levels) || 1);
  return Math.min(GROW_TOTAL_MAX_MS, Math.max(GROW_TOTAL_MIN_MS, 1150 + depth * 160));
}

/**
 * Base per-segment time for a tree `levels` deep: with the 0.65
 * overlap, (levels−1) staggered starts plus one full segment fill
 * the depth's total above.
 */
export function growSegmentMs(levels: number): number {
  const depth = Math.max(1, Math.round(levels) || 1);
  const denom = 1 + GROW_OVERLAP * (depth - 1);
  return Math.round(growthTotalMs(depth) / denom);
}

/** When a growth (segments, blooms, tassels) is surely over for a
 *  tree `levels` deep, so callers may drop the dash attributes. */
export function growthLatchMs(levels: number): number {
  return growthTotalMs(levels) + GROW_TASSEL_MS + 500;
}

/** Widest latch any depth can need (the 2.4 s cap plus the tail). */
export const DRAW_ON_GROW_LATCH_MS = growthLatchMs(60);

/* Deterministic per-id variation (FNV-1a over the id, salted per use
   so speed and stagger draw independent values): every thread grows
   the same way every visit, siblings a few ms apart at slightly
   different speeds. */
function idHash01(id: string, salt: number): number {
  let hash = 2166136261 ^ Math.imul(salt + 1, 16777619);
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 16;
  return (hash >>> 0) / 4294967296;
}

/** Per-segment speed scale from its stitch id: 0.88–1.14× the base. */
export function segmentDurationScale(id: string): number {
  return 0.88 + idHash01(id, 1) * 0.26;
}

/** Per-segment start stagger from its stitch id: 0–55 ms. */
export function segmentStaggerMs(id: string): number {
  return Math.round(idHash01(id, 2) * 55);
}

export interface GrowthStep {
  /** Ms after growth start when this segment begins drawing. */
  startMs: number;
  /** Ms this segment takes to draw (its own scaled speed). */
  durationMs: number;
}

/**
 * The growth schedule for a tree: `parentOf` maps each stitch to its
 * parent (the opening maps to null), `levels` each stitch's depth.
 * A segment starts at 65% of its parent segment plus its own small
 * stagger; the opening's children start at once (plus stagger).
 */
export function buildGrowthSchedule(
  parentOf: ReadonlyMap<string, string | null>,
  levels: ReadonlyMap<string, number>,
  maxLevel: number,
): Map<string, GrowthStep> {
  const base = growSegmentMs(maxLevel);
  const schedule = new Map<string, GrowthStep>();
  const ordered = [...parentOf.keys()].sort(
    (a, b) => (levels.get(a) ?? 0) - (levels.get(b) ?? 0),
  );
  for (const id of ordered) {
    const durationMs = Math.round(base * segmentDurationScale(id));
    const parentId = parentOf.get(id) ?? null;
    // The opening stitch (level 0) has no segment of its own, so its
    // children's segments begin at once; deeper stitches wait for
    // 65% of the segment arriving at their parent.
    const parent =
      parentId === null || (levels.get(parentId) ?? 0) === 0 ? undefined : schedule.get(parentId);
    const startMs =
      parent === undefined
        ? segmentStaggerMs(id)
        : Math.round(parent.startMs + GROW_OVERLAP * parent.durationMs) + segmentStaggerMs(id);
    schedule.set(id, { startMs, durationMs });
  }
  return schedule;
}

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
