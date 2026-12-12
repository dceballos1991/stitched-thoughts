// The strands model the thread diagram draws from (strands round, ST1).
// A strand is the path from the opening to an end stitch; every stitch
// on the path carries the hand that wrote it, and the `hands` map on
// the component turns a hand into its thread colour (1..6, the
// per-thread first-appearance assignment in `threadColors`). The
// diagram itself knows nothing about threads, clients or colours
// beyond that map, so the reading page can hand it any projection.
import { deriveStrands, strandPaths } from "@/domain/strands";
import type { Thread } from "@/domain/types";

export type DiagramStitch = {
  id: string;
  parentStitchId: string | null;
  hand: string;
  text: string;
};

export type DiagramStrand = {
  /** The end stitch this strand finishes on. */
  endStitchId: string;
  /** Whether this strand is knotted (its tassel is tied). */
  knotted: boolean;
  /** The whole path, opening first. */
  stitches: readonly DiagramStitch[];
};

export type ThreadDiagramVariant = "full" | "strip";

/**
 * The strand endings' quiet labels: the end stitch's first words.
 * Five words, or sixteen characters when the words carry no spaces
 * (a CJK stitch is one long token), with `hasMore` when cut.
 */
export function strandLead(text: string, maxWords = 5): { text: string; hasMore: boolean } {
  const trimmed = text.trim();
  const words = trimmed === "" ? [] : trimmed.split(/\s+/u);
  if (words.length > maxWords) {
    return { text: words.slice(0, maxWords).join(" "), hasMore: true };
  }
  if (words.length <= 1) {
    const chars = [...trimmed];
    if (chars.length > 16) {
      return { text: chars.slice(0, 16).join(""), hasMore: true };
    }
  }
  return { text: trimmed, hasMore: false };
}

/** "8 stitches." — the count under an ending, with its terminal period. */
export function strandCountLabel(length: number): string {
  return length === 1 ? "1 stitch." : `${length} stitches.`;
}

/**
 * Project a whole thread onto the diagram model: one strand per end,
 * in creation order, each carrying its path and knot state. This is
 * the adapter ST2 (the thread page) builds its props from; the
 * diagram component itself only ever sees `DiagramStrand[]`.
 */
export function diagramStrandsFromThread(thread: Thread): DiagramStrand[] {
  const refs = new Map(deriveStrands(thread).map((strand) => [strand.endStitchId, strand]));
  return strandPaths(thread).map((path) => {
    const end = path[path.length - 1];
    return {
      endStitchId: end?.id ?? "",
      knotted: refs.get(end?.id ?? "")?.knotted ?? false,
      stitches: path.map((stitch) => ({
        id: stitch.id,
        parentStitchId: stitch.parentStitchId,
        hand: stitch.hand,
        text: stitch.text,
      })),
    };
  });
}
