"use client";

// The letter's sign-off: a fixed hand flourish built through the same
// stroke pipeline as a writer's own hand mark, drawn on the first
// time it scrolls into view (the colophon replay, quiet and once).
// Reduced motion fades it in place, handled by HandMarkView.

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { HandMark } from "@/domain/types";
import { HandMarkView } from "@/features/hand";
import { buildHandMark } from "@/features/hand/stroke";

// One sweeping hand: a tall opening loop, then a quick lighter wave
// to the right, and an underline swoosh that thickens as it settles
// and flicks up at the end. Uneven timings give the stroke its
// pressure — slow passages pool wide, fast ones thin. Fixed points,
// so the mark is the same on every visit.
const SIGNATURE: HandMark = {
  id: "about-signature",
  createdAt: "2026-12-13T00:00:00Z",
  ...buildHandMark(
    [
      [
        { x: 8, y: 54, t: 0 },
        { x: 22, y: 28, t: 150 },
        { x: 40, y: 13, t: 300 },
        { x: 55, y: 21, t: 420 },
        { x: 51, y: 40, t: 540 },
        { x: 35, y: 50, t: 660 },
        { x: 17, y: 41, t: 780 },
        { x: 33, y: 25, t: 900 },
        { x: 56, y: 19, t: 1020 },
        { x: 78, y: 34, t: 1140 },
        { x: 96, y: 24, t: 1260 },
        { x: 116, y: 40, t: 1400 },
        { x: 134, y: 30, t: 1520 },
        { x: 154, y: 42, t: 1660 },
        { x: 172, y: 38, t: 1780 },
      ],
      [
        { x: 16, y: 60, t: 1900 },
        { x: 66, y: 64, t: 2120 },
        { x: 126, y: 60, t: 2320 },
        { x: 168, y: 48, t: 2500 },
        { x: 186, y: 39, t: 2610 },
      ],
    ],
    { startLoads: [1, 0.95] },
  ),
};

export function SignatureMark({ className }: { className?: string }): ReactNode {
  const ref = useRef<HTMLDivElement | null>(null);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (el === null || typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} className={className}>
      {seen ? (
        <HandMarkView mark={SIGNATURE} size="profile" replay replayDelayMs={150} className="w-40" />
      ) : (
        <div aria-hidden="true" className="h-14 w-40" />
      )}
    </div>
  );
}
