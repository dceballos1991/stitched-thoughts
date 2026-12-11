// Owned by the "compose" work package: writing a new thread and adding a stitch.
import type { Thread } from "@/domain/types";

/** Inline composer at the end of a full thread view. Renders the reason instead when canAddStitch is not ok. */
export function StitchComposer(_props: { thread: Thread }): React.ReactNode {
  return null;
}

/** The "write" entry point used in the header and the empty feed; opens the new-thread sheet (Dialog desktop, Drawer phone). */
export function NewThreadButton(_props: { variant?: "header" | "inline" }): React.ReactNode {
  return null;
}
