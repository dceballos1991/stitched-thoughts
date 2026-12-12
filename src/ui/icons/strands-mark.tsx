/*
 * The strands mark (card pass, Opus): one thread from a small knot that
 * parts into two or three loose strands, drawn with the same soft hand
 * as the thread diagram. It sits before a split thread's read link so a
 * reader can tell, from the feed, that the thread has more than one way
 * to end.
 */
import type { SVGProps } from "react";
import { cx } from "../cx";

export function StrandsMark({
  count,
  className,
  strokeWidth = 1.4,
  ...props
}: { count: 2 | 3 } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cx("size-4 shrink-0", className)}
      {...props}
    >
      <path d="M8 1.6 V6.2" />
      <path d="M8 6.2 C7.4 9 4.2 9.8 3.2 13" />
      <path d="M8 6.2 C8.6 9 11.8 9.8 12.8 13" />
      {count === 3 ? <path d="M8 6.2 C8.2 8.8 7.9 10.8 8 13.2" /> : null}
      <circle cx="3.2" cy="13.6" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="12.8" cy="13.6" r="0.9" fill="currentColor" stroke="none" />
      {count === 3 ? <circle cx="8" cy="13.9" r="0.9" fill="currentColor" stroke="none" /> : null}
    </svg>
  );
}
