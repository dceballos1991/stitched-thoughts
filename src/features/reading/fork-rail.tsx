"use client";

// The rail forks (strands in the feed, prototype a): a split card's
// left seam does not fade out under its last shown stitch — it parts.
// The trunk drops a short way from the seam, then one coloured strand
// per ending eases out to its lane, ends in a stitch dot, and hangs a
// small tassel below it, tied with an ink bead when that strand is
// knotted — the thread page diagram's fringe, at card scale, grown
// out of the card's own rail. The strand the card shows (the default)
// rests at full ink; her siblings rest quieter and warm to full ink
// when the card is hovered, like the seam's first tier. Decorative
// only: the footer's "read 3 strands." already says it in words.
import { threadColors } from "@/domain/rules";
import type { FeedCard, Me, Thread } from "@/domain/types";
import { cx } from "@/ui";
import { defaultEndId, strandViews } from "./strands/model";

export type ForkRailStrand = {
  endStitchId: string;
  /** Thread colour 1..6 of the strand's end hand (its last hand). */
  color: number;
  knotted: boolean;
  /** The strand the card shows; the only one lit at rest. */
  isDefault: boolean;
};

function clampColor(color: number): number {
  return Math.min(6, Math.max(1, Math.round(color) || 1));
}

/**
 * The fork for a feed card, from the card projection alone: every
 * strand in creation order, dyed by its ending hand's colour rank
 * (`strandEndColors`, the same first-appearance ranks the slice
 * stitches carry; an older payload without the ranks falls back to
 * the slice's own rank for any ending the slice happens to hold).
 * Null on an unsplit card, which keeps its plain seam ending.
 */
export function forkRailFromCard(card: FeedCard): ForkRailStrand[] | null {
  if (card.strandCount <= 1 || card.strands.length <= 1) {
    return null;
  }
  return card.strands.map((strand, index) => {
    const seq =
      card.strandEndColors?.[index] ??
      card.visibleStitches.find((stitch) => stitch.id === strand.endStitchId)?.colorSeq ??
      0;
    return {
      endStitchId: strand.endStitchId,
      color: clampColor(seq + 1),
      knotted: strand.knotted,
      isDefault: strand.endStitchId === card.defaultStrandEndId,
    };
  });
}

/**
 * The fork for a snapshot card, from its whole thread: the visible
 * strands dyed by the whole-thread colour map (the same ranks the
 * thread page diagram uses), the reading default lit. Null unsplit.
 */
export function forkRailFromThread(thread: Thread, me: Me | null): ForkRailStrand[] | null {
  const views = strandViews(thread, me);
  if (views.length <= 1) {
    return null;
  }
  const colors = threadColors(thread);
  const fallback = defaultEndId(thread, me, views);
  return views.map((view) => {
    const end = view.path[view.path.length - 1];
    return {
      endStitchId: view.ref.endStitchId,
      color: clampColor(end === undefined ? 1 : (colors.get(end.hand) ?? 1)),
      knotted: view.ref.knotted,
      isDefault: view.ref.endStitchId === fallback,
    };
  });
}

const FORK_X = 24;
const FORK_Y = 13;
const DOT_Y = 40;
const LANES: Record<number, number[]> = {
  2: [11, 37],
  3: [8, 24, 40],
};

/** One gentle S from the fork point to a lane dot, vertical tangents. */
function forkPath(laneX: number): string {
  const bow = (laneX - FORK_X) * 0.3;
  const f = (n: number) => n.toFixed(1);
  const c1x = FORK_X + bow * 0.2;
  const c2x = laneX + bow * 0.8;
  return `M ${f(FORK_X)} ${FORK_Y} C ${f(c1x)} ${FORK_Y + 15}, ${f(c2x)} ${DOT_Y - 7}, ${f(laneX)} ${DOT_Y}`;
}

export function ForkRail({
  strands,
  lit = false,
  className,
}: {
  strands: readonly ForkRailStrand[];
  /** Card hovered: the sibling strands warm to full ink. */
  lit?: boolean;
  className?: string;
}) {
  const lanes = LANES[strands.length] ?? strands.map((_, i) => 8 + i * 16);
  return (
    <svg
      viewBox="0 0 48 60"
      fill="none"
      aria-hidden="true"
      focusable="false"
      data-fork-rail=""
      className={cx("block", className)}
    >
      {/* the trunk: the card's seam, dropped a short way past the text */}
      <line
        x1={FORK_X}
        y1={0}
        x2={FORK_X}
        y2={FORK_Y}
        strokeWidth={1.5}
        strokeLinecap="round"
        className="stroke-rule-strong"
      />
      {strands.map((strand, index) => {
        const laneX = lanes[index] ?? FORK_X;
        const resting = strand.isDefault || lit;
        return (
          <g
            key={strand.endStitchId}
            data-thread={strand.color}
            data-fork-strand={strand.endStitchId}
            data-knotted={strand.knotted ? "true" : "false"}
            className={cx(
              "transition-opacity duration-slow ease-ink",
              resting ? "opacity-100" : "opacity-70",
            )}
          >
            <path
              d={forkPath(laneX)}
              fill="none"
              strokeWidth={strand.isDefault ? 2.1 : 1.9}
              strokeLinecap="round"
              className="stroke-thread"
            />
            <circle
              cx={laneX}
              cy={DOT_Y}
              r={2.8}
              strokeWidth={1.5}
              className="fill-thread stroke-paper"
            />
            {[-3, 0, 3].map((offset) => (
              <line
                key={offset}
                x1={laneX + offset}
                y1={DOT_Y + 4}
                x2={laneX + offset * 1.4}
                y2={DOT_Y + 14}
                strokeWidth={1.6}
                strokeLinecap="round"
                className="stroke-thread"
              />
            ))}
            {strand.knotted ? (
              <circle
                data-fork-bead=""
                cx={laneX}
                cy={DOT_Y + 16.5}
                r={2}
                className="fill-ink"
              />
            ) : null}
          </g>
        );
      })}
      {/* the parting knot, where the strands leave the trunk */}
      <circle
        cx={FORK_X}
        cy={FORK_Y}
        r={2.2}
        strokeWidth={1.5}
        className="fill-rule-strong stroke-paper"
      />
    </svg>
  );
}
