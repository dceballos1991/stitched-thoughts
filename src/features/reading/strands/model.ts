// Strands reading model (ST2): the pure bridge between a served Thread
// and what the thread page draws — ST1's <ThreadDiagram> props, the
// in-column fork chooser's tabs, and the one strand path the column
// reads. Everything here works over the viewer's VISIBLE stitches
// (blocked hands already filtered, exactly as the column has always
// read), while hand colours stay whole-thread first-appearance ranks
// so the diagram's dyes always match the seam's.
//
// The <ThreadDiagram> contract is ST1's real one (`@/ui/thread-diagram`):
//   strands: DiagramStrand[] — each strand's opening->end path with every
//     stitch's hand and words; the diagram derives leads and counts.
//   hands: the hand -> thread-colour map (whole-thread `threadColors`).
//   activeEndId/onPick/variant/onUnfold: the page drives fold state and
//     `?s=`; the strip's unfold is ST1's own button (`onUnfold`), and
//     the full diagram renders its own header row.
import {
  childrenMap,
  deriveStrands,
  sharedPrefixLength,
  strandPaths,
  threadColors,
  unseenStitches,
  visibleStitches,
} from "@/domain/rules";
import type { Me, Stitch, StrandRef, Thread } from "@/domain/types";
import { diagramStrandsFromThread, type DiagramStrand } from "@/ui/thread-diagram";
import { quoteLead } from "../format";

export type { StrandRef };

/** One strand as the reading column sees it: its served ref plus the
 * visible path (opening first) that the column typesets. */
export interface StrandView {
  ref: StrandRef;
  path: Stitch[];
}

/**
 * Every strand in creation order (domain `strandPaths` over the whole
 * thread), each paired with its served `StrandRef`, its path filtered
 * to the stitches this reader can see. Geometry stays whole-thread —
 * blocking a mid-thread hand must never invent a split — while what
 * is drawn and counted is the visible path, exactly as the column
 * has always renumbered over visible stitches. Lengths recompute
 * over the visible path; knot state is the whole strand's. A strand
 * whose stitches are all blocked drops out; an unsplit thread has
 * one view (or none when nothing is visible).
 */
export function strandViews(thread: Thread, me: Me | null): StrandView[] {
  const visibleIds = new Set(visibleStitches(thread, me).map((stitch) => stitch.id));
  const refs = deriveStrands(thread);
  return strandPaths(thread)
    .map((wholePath) => {
      const endId = wholePath[wholePath.length - 1]?.id ?? "";
      const served =
        refs.find((entry) => entry.endStitchId === endId) ??
        thread.strands.find((entry) => entry.endStitchId === endId) ??
        { endStitchId: endId, length: wholePath.length, knotted: thread.knottedAt !== null };
      const path = wholePath.filter((stitch) => visibleIds.has(stitch.id));
      return { ref: { ...served, length: path.length }, path };
    })
    .filter((view) => view.path.length > 0);
}

/** The number of strands; 1 (or 0 on an empty thread) reads unsplit. */
export function strandCount(views: readonly StrandView[]): number {
  return views.length;
}

/** Whether the thread has split into more than one visible strand. */
export function isSplit(views: readonly StrandView[]): boolean {
  return views.length > 1;
}

/**
 * The reading default's end id: the strand holding the most recent
 * visible stitch (rules §9). The last visible stitch is always an
 * end, so the default is the view ending there — creation order
 * (views' order) must never stand in for recency.
 */
export function defaultEndId(thread: Thread, me: Me | null, views: readonly StrandView[]): string | null {
  const visible = visibleStitches(thread, me);
  const lastId = visible[visible.length - 1]?.id;
  if (lastId !== undefined) {
    // The last visible stitch is the last visible stitch of its own
    // strand (its whole-thread end may itself be blocked).
    const view = views.find(
      (entry) =>
        entry.ref.endStitchId === lastId || entry.path[entry.path.length - 1]?.id === lastId,
    );
    if (view !== undefined) {
      return view.ref.endStitchId;
    }
  }
  return views[views.length - 1]?.ref.endStitchId ?? null;
}

/**
 * The strand to read: the one named by `endId` when it is a real end
 * of the visible thread, else the reading default (rules §9).
 * Undefined only when the thread has no visible stitches at all.
 */
export function resolveStrand(
  thread: Thread,
  me: Me | null,
  views: readonly StrandView[],
  endId: string | null | undefined,
): StrandView | undefined {
  if (endId !== null && endId !== undefined) {
    const named = views.find((view) => view.ref.endStitchId === endId);
    if (named !== undefined) {
      return named;
    }
  }
  const fallbackId = defaultEndId(thread, me, views);
  return views.find((view) => view.ref.endStitchId === fallbackId) ?? views[0];
}

/**
 * The diagram props' model for a thread (see header contract). When
 * nothing is filtered for this reader the whole thread goes through
 * ST1's `diagramStrandsFromThread` adapter. When blocked hands hide
 * stitches, the strands are built from the visible views instead —
 * whole-thread geometry with the hidden stitches left out, knot state
 * the whole strand's — so a blocked stitch (its words, its hand)
 * never draws. `hands` is the whole-thread colour map either way:
 * dyes stay first-appearance ranks matching the seam, and colours
 * with no drawn stitch are simply never looked up.
 */
export function diagramModel(
  thread: Thread,
  me: Me | null,
  views: readonly StrandView[],
): { strands: DiagramStrand[]; hands: ReadonlyMap<string, number> } {
  const hands = threadColors(thread);
  if (visibleStitches(thread, me).length === thread.stitches.length) {
    return { strands: diagramStrandsFromThread(thread), hands };
  }
  return {
    strands: views.map((view) => ({
      endStitchId: view.ref.endStitchId,
      knotted: view.ref.knotted,
      stitches: view.path.map((stitch) => ({
        id: stitch.id,
        parentStitchId: stitch.parentStitchId,
        hand: stitch.hand,
        text: stitch.text,
      })),
    })),
    hands,
  };
}

/**
 * Where the fork chooser stands in the column: after the last stitch
 * every strand shares (the shared prefix). -1 when the visible paths
 * share nothing (a blocked opening can do that); the caller then
 * stands the chooser above the column instead.
 */
export function forkAfterIndex(views: readonly StrandView[]): number {
  if (views.length <= 1) {
    return -1;
  }
  return sharedPrefixLength(views.map((view) => view.path)) - 1;
}

/** One fork-chooser tab: an ending, told by its dyes and first words. */
export interface ForkTab {
  endStitchId: string;
  /** The ending stitch's first words (original casing, cut with …). */
  lead: string;
  /** Whole-strand stitch count (shared prefix included). */
  length: number;
  knotted: boolean;
  /**
   * Thread colours past the shared trunk only (F19): the dyes that
   * actually differ per strand. Whole-path samples all share the
   * trunk hands, so the tabs read as near-identical rainbows.
   */
  colors: number[];
}

/** The chooser's tabs: every strand, in creation order. */
export function forkTabs(thread: Thread, views: readonly StrandView[]): ForkTab[] {
  const colors = threadColors(thread);
  const shared = sharedPrefixLength(views.map((view) => view.path));
  return views.map((view) => {
    const end = view.path[view.path.length - 1];
    const lead = end === undefined ? { text: "", hasMore: false } : quoteLead(end.text, 5);
    const whole = view.path.map((stitch) => colors.get(stitch.hand) ?? 1);
    const pastTrunk = whole.slice(shared);
    return {
      endStitchId: view.ref.endStitchId,
      lead: lead.hasMore ? `${lead.text}...` : lead.text,
      length: view.path.length,
      knotted: view.ref.knotted,
      colors: pastTrunk.length > 0 ? pastTrunk : whole.slice(-1),
    };
  });
}

/** "8 stitches." / "1 stitch." — the quiet count under an ending. */
export function strandLengthLabel(length: number): string {
  return length === 1 ? "1 stitch." : `${length} stitches.`;
}

/**
 * Whether a stitch splits the whole thread (two continuations).
 * Exported for tests and the chooser's placement invariants; the
 * column itself keys off `forkAfterIndex`.
 */
export function isSplitStitch(thread: Thread, _me: Me | null, stitchId: string): boolean {
  return (childrenMap(thread).get(stitchId) ?? []).length > 1;
}

/**
 * The first stitch new since I last read that lies on `path`, as its
 * index along the path (the new-since rule's place in this strand);
 * null when this strand holds nothing new — new stitches on sibling
 * strands stay silent here (rules §7: reading follows the strand).
 */
export function firstUnseenOnPath(
  thread: Thread,
  me: Me | null,
  path: readonly Stitch[],
): number | null {
  if (me === null) {
    return null;
  }
  const onPath = new Set(path.map((stitch) => stitch.id));
  const first = unseenStitches(thread, me).find((stitch) => onPath.has(stitch.id));
  if (first === undefined) {
    return null;
  }
  const index = path.findIndex((stitch) => stitch.id === first.id);
  return index >= 0 ? index : null;
}

/**
 * The end of the strand holding the first unseen stitch (a "#new"
 * arrival lands on the strand that moved, rules §9's arrival case);
 * null when nothing is new to me or its strand is not visible.
 */
export function strandOfFirstUnseen(
  thread: Thread,
  me: Me | null,
  views: readonly StrandView[],
): string | null {
  if (me === null) {
    return null;
  }
  const firstId = unseenStitches(thread, me)[0]?.id;
  if (firstId === undefined) {
    return null;
  }
  const view = views.find((entry) => entry.path.some((stitch) => stitch.id === firstId));
  return view?.ref.endStitchId ?? null;
}
