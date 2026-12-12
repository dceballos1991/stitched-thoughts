"use client";

/*
 * The sound bell (ui1): a small hand-drawn-feeling bell drawn for this
 * app's icon set — round caps, a slightly uneven lip and an off-centre
 * clapper, so it reads as ink rather than a pictogram. Three states:
 * muted (a soft diagonal stroke, no clapper ring), plain (sounds on),
 * and with a sound arc (sounds and music on).
 */
import type { SVGProps } from "react";
import { cx } from "../cx";

export function SoundBellIcon({
  muted = false,
  music = false,
  className,
  strokeWidth = 1.5,
  ...props
}: { muted?: boolean; music?: boolean } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cx("size-4 shrink-0", className)}
      {...props}
    >
      <circle cx="12" cy="3.6" r="1.05" />
      <path d="M6.9 16.8 C6.7 12.6 7.3 9.3 9.1 7.2 C10.1 6.1 11 5.7 12 5.7 C13 5.7 13.9 6.1 14.9 7.2 C16.7 9.3 17.3 12.6 17.1 16.8" />
      <path d="M5.6 18.9 C8.2 19.8 15.8 19.6 18.4 18.7" />
      {muted ? (
        <path d="M4.8 4.4 C8.5 9.6 14.5 15.4 19.2 19.6" />
      ) : (
        <circle cx="12.7" cy="20.8" r="1.1" />
      )}
      {music && !muted ? <path d="M19.6 5.6 C20.4 6.9 20.4 8.4 19.6 9.7" /> : null}
    </svg>
  );
}
