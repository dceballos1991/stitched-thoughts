# Strands — branching threads (Opus binding rules, v1)

## Problem today
Two writers read the same tail and both publish. The database locks the thread and appends both, so the second stitch lands after a stitch its writer never read: a silent misreading. (Unless twice-in-row / max-per-hand / cap rejects it.)

## Vocabulary
- A thread can split. Each path from the opening to an end is a **strand** (embroidery floss is split into strands). Copy uses "strand" and "split", never "branch", "fork", "tree".
- Copy examples: "this thread splits here." · "2 strands." · "start a strand from here." · "someone stitched while you wrote."

## Rules
1. Every stitch records the stitch it continues (`parentStitchId`; the opening has none). A writer always continues the stitch they were reading.
2. Collision is never silent. Publish carries `afterStitchId` (the stitch the writer was continuing). If that stitch already has a continuation that the writer had not seen, the publish returns `thread-moved` with the new stitch(es). The composer keeps the draft and shows: their stitch, then two choices — "add mine after theirs." (re-targets to the new tail; the writer can edit first) or "start a strand from where i was." (publishes as a sibling continuation). Never auto-pick.
3. Deliberate splitting: on an open thread, any stitch that already has a continuation offers a quiet "start a strand from here." Limits keep it calm: at most 3 strands per thread; a stitch has at most 2 continuations; you cannot continue your own stitch (twice-in-row applies along the path).
4. Caps are per strand: a strand (opening → end) holds at most 8 stitches and 500 words. Max 2 stitches per hand per whole thread (unchanged).
5. Knots are per strand. A strand knots at its cap or by the existing knot flow. A thread is knotted when every strand is knotted. Open feed shows a thread while any strand is open.
6. Hand colours, numbering and the colophon are per thread, shared across strands. A stitch's number is its depth on its strand (shared prefix keeps its numbers).
7. Notifications and your-move follow the strand: a stitch notifies writers on its own path only.
8. Anonymity: splitting reveals nothing new; strands carry no timestamps finer than today; no "popular strand" counts.
9. Reading default: the strand you arrived on (URL `?s=<endStitchId>`), else the strand with the most recent stitch. Strands are ordered by creation, never by popularity.
10. Spool, seed, Today's Line, daily wall, doors: unchanged; a line thread can split like any other.
11. Feed card: shows the default strand, plus a quiet meta "2 strands." when split.

## Contract sketch (sim first, backend later)
- `Stitch.parentStitchId: string | null`; `Thread.strands: { endStitchId: string; length: number; knotted: boolean }[]`.
- `addStitch({ threadId, afterStitchId, text, ... })`; new error code `thread-moved` carrying `{ newStitches }`; new gate reasons `strand-limit`, `continuation-limit`.
- Pure domain helpers: `strandPaths(thread)`, `strandOf(thread, endId)`, `canSplitFrom(thread, stitchId, me)`, `defaultStrand(thread)`.
- Backend: `stitches.parent_stitch_id` FK, CHECKs/triggers for per-strand caps and continuation limits, `thread-moved` detection under the existing `FOR UPDATE` lock, ADR D-52. Regenerate the baseline (pre-launch rule).

## Founder requirement: the full thread (added)
A thread at its maximum (3 strands, each up to 8 stitches) must look beautiful and organic and stay easy to navigate. The reader must be able to (a) see the whole shape of the splitting at a glance, (b) pick a specific strand by where it ends — the strand endings sit at the bottom — and trace/read it from bottom to top back to the opening (the path lights up from the chosen end upward), and (c) then read it comfortably as one column. Every prototype must show a seeded maximal thread (3 strands, splits at different depths, 7–8 stitches on the longest strand, mixed hands, one knotted strand).
