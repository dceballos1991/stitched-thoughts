"use client";

// A hand mark, rendered as sumi ink: stored outline polygons filled with
// the ink token (warm black on paper, bone in dark mode) and passed once
// through the shared baked filter. Replay draws the mark on over 900 ms,
// stroke by stroke; reduced motion fades instead.

import { useId, type ReactNode } from "react";
import type { HandMark } from "@/domain/types";
import { cx, useMediaQuery } from "@/ui";
import { HAND_MARK_FILTER_ID, HandMarkFilterDefs } from "./filter-defs";
import { polygonToSmoothPath } from "./stroke";

export type HandMarkSize = "note" | "colophon" | "profile";

const SIZE_CLASS: Record<HandMarkSize, string> = {
  note: "w-22",
  colophon: "w-18",
  // UXME-19: capped below the old w-48 so rough marks read as marks,
  // not debris, beside the stats and follow row.
  profile: "w-32",
};

const REPLAY_MS = 900;

function polygonBBox(poly: number[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i + 1 < poly.length; i += 2) {
    minX = Math.min(minX, poly[i]);
    maxX = Math.max(maxX, poly[i]);
    minY = Math.min(minY, poly[i + 1]);
    maxY = Math.max(maxY, poly[i + 1]);
  }
  return { minX, minY, maxX, maxY };
}

export type HandMarkViewProps = {
  mark: HandMark;
  /** the writer's pen name, for the accessible label */
  penName?: string;
  size: HandMarkSize;
  /** draw the mark on over 900 ms (reduced motion: fade) */
  replay?: boolean;
  /** delay before a replay starts, in ms (colophon stagger) */
  replayDelayMs?: number;
  className?: string;
};

export function HandMarkView({ mark, penName = "", size, replay = false, replayDelayMs = 0, className }: HandMarkViewProps): ReactNode {
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const uid = useId().replace(/:/g, "");
  const label = penName.trim() ? `${penName}'s hand mark` : "hand mark";
  const strokes = mark.strokes.filter((poly) => poly.length >= 6);
  const animate = replay && !reducedMotion && strokes.length > 0;

  // Replay slices proportional to each polygon's point count, total 900 ms.
  const weights = strokes.map((poly) => Math.max(poly.length / 2, 2));
  const weightTotal = weights.reduce((acc, w) => acc + w, 0) || 1;
  const cumulative = [0];
  for (const w of weights) {
    cumulative.push(cumulative[cumulative.length - 1] + (w / weightTotal) * REPLAY_MS);
  }
  // Reduced motion: no stagger and no SMIL begin delay — the fade starts now (a11y#27).
  const delay = reducedMotion ? 0 : Math.max(0, replayDelayMs);
  const slices = weights.map((_, i) => ({
    start: delay + cumulative[i],
    dur: Math.max(cumulative[i + 1] - cumulative[i], 24),
  }));

  return (
    <>
      <HandMarkFilterDefs />
      <svg
        role="img"
        aria-label={label}
        viewBox={`0 0 ${mark.width} ${mark.height}`}
        className={cx("h-auto text-ink", SIZE_CLASS[size], className)}
      >
        {animate ? (
          <defs>
            {strokes.map((poly, i) => {
              const b = polygonBBox(poly);
              return (
                <clipPath key={i} id={`${uid}-clip-${i}`}>
                  <rect x={b.minX} y={b.minY - 1} width={0} height={Math.max(b.maxY - b.minY + 2, 1)}>
                    <animate
                      attributeName="width"
                      from={0}
                      to={Math.max(b.maxX - b.minX, 0.01)}
                      begin={`${slices[i].start / 1000}s`}
                      dur={`${slices[i].dur / 1000}s`}
                      fill="freeze"
                    />
                  </rect>
                </clipPath>
              );
            })}
          </defs>
        ) : null}
        <g filter={`url(#${HAND_MARK_FILTER_ID})`}>
          {replay && reducedMotion && strokes.length > 0 ? (
            <animate
              attributeName="opacity"
              from={0}
              to={1}
              begin={`${delay / 1000}s`}
              dur="0.25s"
              fill="freeze"
            />
          ) : null}
          {strokes.map((poly, i) => (
            <g key={i} clipPath={animate ? `url(#${uid}-clip-${i})` : undefined}>
              <path d={polygonToSmoothPath(poly)} fill="currentColor" />
            </g>
          ))}
        </g>
      </svg>
    </>
  );
}
