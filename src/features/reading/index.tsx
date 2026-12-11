// Owned by the "reading" work package: feed, thread view, the seam/knot reveal.
import type { Thread } from "@/domain/types";

/** The whole timeline: tabs Open / Knotted / Following and the list of threads. */
export function Feed(): React.ReactNode {
  return null;
}

/** One thread rendered with seam + knots + reveal. "card" in the feed (truncated, links to full), "full" on /t/[id]. */
export function ThreadView(_props: { thread: Thread; variant: "card" | "full" }): React.ReactNode {
  return null;
}
