"use client";

/*
 * The sound chime (ui1, Opus): a small hand-drawn wind chime — an uneven
 * bar, three hollow tubes of different lengths and a striker — so it never reads
 * as the notification bell. Three states: muted (tubes hang straight, a
 * soft diagonal stroke), sounds on (tubes sway apart), and sounds and
 * music on (two faint sound arcs).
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
      {/* the cord and an uneven hanging bar */}
      <path d="M12 1.8 V3.6" />
      <path d="M4.6 4.1 C8.4 3.5 15.6 3.6 19.4 4.2" />
      {/* three hollow tubes of different lengths; they sway when sound is on */}
      <rect x="5.3" y="6" width="2.4" height="9.4" rx="1.2" transform={muted ? undefined : "rotate(6 6.5 6)"} />
      <rect x="10.8" y="6" width="2.4" height="7" rx="1.2" />
      <rect x="16.3" y="6" width="2.4" height="11.6" rx="1.2" transform={muted ? undefined : "rotate(-5 17.5 6)"} />
      {/* the striker on its own cord, below the short middle tube */}
      <path d="M12 13 V17.6" />
      <circle cx="12" cy="19.4" r="1.7" />
      {muted ? <path d="M3.6 21.4 C8.6 16 15 9.2 20.4 2.8" /> : null}
      {music && !muted ? (
        <>
          <path d="M21.2 15.2 C22 16.2 22 17.6 21.2 18.6" />
          <path d="M2.8 13.2 C2 14.2 2 15.6 2.8 16.6" />
        </>
      ) : null}
    </svg>
  );
}
