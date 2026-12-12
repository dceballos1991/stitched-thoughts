"use client";

// ThreadDiagram (strands round, ST1): the whole shape of a split
// thread at a glance, and the slim strip it folds into. The opening
// is a small tied knot; stitches are dots on organic coloured curves
// that part at their real split depths; every strand ends at the
// bottom fringe in a tassel dyed by its last hand — tied (a bead)
// when knotted, loose when open. Picking an ending lights its path
// from the tassel up to the knot (the dash draw settles bottom to
// top; instant under reduced motion) while the other strands slacken
// and fade. Pure SVG over a strands model: the caller owns the state
// (`activeEndId`, the fold to the strip) and the reading column.
//
// Copy: "this thread splits here." / "pick an ending." over the
// diagram; under the tassels each ending reads its first words in
// serif italic over "8 stitches." / "knotted.". Lowercase, terminal
// periods, no counts beyond a strand's own length (never a ranking).

import { useEffect, useMemo, useState } from "react";
import type { ThreadIndex } from "@/styles/sound-tokens";
import { cx } from "../cx";
import { useMediaQuery } from "../media-query";
import { useSoundOptional } from "../sound/provider";
import { Text } from "../text";
import {
  FULL_METRICS,
  STRIP_METRICS,
  layoutDiagram,
  openingKnotPath,
  segmentPath,
  type DiagramLayout,
  type DiagramMetrics,
} from "./layout";
import {
  strandCountLabel,
  strandLead,
  type DiagramStrand,
  type DiagramStitch,
  type ThreadDiagramVariant,
} from "./model";

export type ThreadDiagramProps = {
  /** Every strand of the thread, opening→end. Needs at least two to draw. */
  strands: readonly DiagramStrand[];
  /** Hand → thread colour (1..6), the per-thread assignment (`threadColors`). */
  hands: ReadonlyMap<string, number>;
  /** The picked strand's end stitch, or null when none is lit. */
  activeEndId: string | null;
  /** Called with a strand's end stitch id when its ending is picked. */
  onPick: (endStitchId: string) => void;
  variant?: ThreadDiagramVariant;
  /** Strip only: unfold back to the full diagram. Without it the strip rests. */
  onUnfold?: () => void;
};

type DiagramEdge = {
  stitch: DiagramStitch;
  parentId: string;
};

/** unique parent→stitch edges, in first-seen order across the strands */
function collectEdges(strands: readonly DiagramStrand[]): DiagramEdge[] {
  const edges: DiagramEdge[] = [];
  const seen = new Set<string>();
  for (const strand of strands) {
    for (const stitch of strand.stitches) {
      if (stitch.parentStitchId === null || seen.has(stitch.id)) continue;
      seen.add(stitch.id);
      edges.push({ stitch, parentId: stitch.parentStitchId });
    }
  }
  return edges;
}

function colourOf(hands: ReadonlyMap<string, number>, hand: string): number {
  const colour = hands.get(hand) ?? 1;
  return Math.min(6, Math.max(1, Math.round(colour) || 1));
}

/** Draw-on stagger by distance from the picked end (0 = the tassel). */
const DRAW_DELAYS = [
  "",
  "delay-75",
  "delay-150",
  "delay-200",
  "delay-300",
  "delay-500",
  "delay-700",
  "delay-1000",
] as const;

function useReducedMotion(): boolean {
  return useMediaQuery("(prefers-reduced-motion: reduce)");
}

function DiagramSvg({
  strands,
  hands,
  activeEndId,
  metrics,
  lit,
}: {
  strands: readonly DiagramStrand[];
  hands: ReadonlyMap<string, number>;
  activeEndId: string | null;
  metrics: DiagramMetrics;
  /** whether the lit-path draw-on animation runs (full variant) */
  lit: boolean;
}) {
  const reduced = useReducedMotion();
  const [drawnFor, setDrawnFor] = useState<string | null>(null);

  const layout: DiagramLayout = useMemo(() => {
    const seed = strands
      .flatMap((strand) => strand.stitches.map((stitch) => stitch.id))
      .filter((id, index, all) => all.indexOf(id) === index)
      .join(":");
    return layoutDiagram(strands, seed, metrics);
  }, [strands, metrics]);

  const activeStrand = useMemo(
    () => strands.find((strand) => strand.endStitchId === activeEndId) ?? null,
    [strands, activeEndId],
  );
  const activeIds = useMemo(
    () => new Set((activeStrand?.stitches ?? []).map((stitch) => stitch.id)),
    [activeStrand],
  );
  const depthFromEnd = useMemo(() => {
    const depths = new Map<string, number>();
    const path = activeStrand?.stitches ?? [];
    path.forEach((stitch, index) => depths.set(stitch.id, path.length - 1 - index));
    return depths;
  }, [activeStrand]);

  // The lit overlay mounts at dash offset 100 and settles to 0 a frame
  // later, drawing the picked path from its end up to the knot. Under
  // reduced motion it is simply there (no stagger either: the delays
  // below are dropped, and the global reduced-motion rule already
  // zeroes the transition duration).
  const drawn = activeEndId !== null && drawnFor === activeEndId;
  useEffect(() => {
    if (activeEndId === null) return;
    const endId = activeEndId;
    if (typeof requestAnimationFrame !== "function") {
      queueMicrotask(() => setDrawnFor(endId));
      return;
    }
    const frame = requestAnimationFrame(() => setDrawnFor(endId));
    return () => cancelAnimationFrame(frame);
  }, [activeEndId]);

  const edges = useMemo(() => collectEdges(strands), [strands]);
  const centreX = metrics.width / 2;
  const knotScale = metrics === STRIP_METRICS ? 0.55 : 1;
  const bowFor = (stitch: DiagramStitch, onPath: boolean) => {
    const seeded = layout.bowOf.get(stitch.id) ?? 0;
    const slack = activeStrand === null ? 1 : onPath ? 0.4 : 1.9;
    return seeded * 7 * slack * (metrics === STRIP_METRICS ? 0.4 : 1);
  };

  return (
    <svg
      viewBox={`0 0 ${metrics.width} ${metrics.height}`}
      preserveAspectRatio={metrics === STRIP_METRICS ? "xMidYMid meet" : undefined}
      className={metrics === STRIP_METRICS ? "block h-10 w-full" : "block h-auto w-full"}
      aria-hidden="true"
      focusable="false"
      data-thread-diagram-svg=""
    >
      {/* the tied opening knot, with its short tie down to the opening stitch */}
      <g data-opening-knot="">
        <path
          d={openingKnotPath(centreX, metrics.knotY, knotScale)}
          fill="none"
          strokeWidth={metrics === STRIP_METRICS ? 1.6 : 2}
          strokeLinecap="round"
          className="stroke-ink-soft"
        />
        {layout.stitches[0] !== undefined ? (
          <line
            x1={centreX}
            y1={metrics.knotY + 6 * knotScale}
            x2={layout.points.get(layout.stitches[0].id)?.x ?? centreX}
            y2={(layout.points.get(layout.stitches[0].id)?.y ?? metrics.topY) - metrics.dotRadius}
            strokeWidth={1.5}
            strokeLinecap="round"
            className="stroke-rule-strong"
          />
        ) : null}
      </g>

      {/* the threads themselves: each segment in its stitch's hand colour */}
      <g data-diagram-segments="">
        {edges.map(({ stitch, parentId }) => {
          const from = layout.points.get(parentId);
          const to = layout.points.get(stitch.id);
          if (from === undefined || to === undefined) return null;
          const onPath = activeIds.has(stitch.id);
          const dimmed = activeStrand !== null && !onPath;
          return (
            <path
              key={stitch.id}
              data-thread={colourOf(hands, stitch.hand)}
              data-diagram-segment={stitch.id}
              d={segmentPath(from, to, bowFor(stitch, onPath))}
              fill="none"
              strokeWidth={activeStrand !== null && onPath ? 2.5 : 2}
              strokeLinecap="round"
              className={cx(
                "stroke-thread transition-opacity duration-slow ease-ink",
                activeStrand === null ? "opacity-55" : onPath ? "opacity-100" : "opacity-20",
                dimmed ? "opacity-20" : null,
              )}
            />
          );
        })}
      </g>

      {/* the picked path, drawn on from its tassel to the knot */}
      {lit && activeStrand !== null ? (
        <g key={activeEndId ?? ""} data-lit-path={activeEndId ?? ""}>
          {edges
            .filter(({ stitch }) => activeIds.has(stitch.id))
            .map(({ stitch, parentId }) => {
              const from = layout.points.get(parentId);
              const to = layout.points.get(stitch.id);
              if (from === undefined || to === undefined) return null;
              const delay = reduced ? "" : (DRAW_DELAYS[depthFromEnd.get(stitch.id) ?? 0] ?? "");
              return (
                <path
                  key={stitch.id}
                  data-thread={colourOf(hands, stitch.hand)}
                  data-lit-segment={stitch.id}
                  data-drawn={drawn ? "true" : "false"}
                  pathLength={100}
                  strokeDasharray={100}
                  strokeDashoffset={drawn ? 0 : 100}
                  d={segmentPath(from, to, bowFor(stitch, true))}
                  fill="none"
                  strokeWidth={3}
                  strokeLinecap="round"
                  className={cx("stroke-thread", delay)}
                />
              );
            })}
        </g>
      ) : null}

      {/* one dot per stitch, in its hand's colour */}
      <g data-diagram-dots="">
        {layout.stitches.map((stitch) => {
          const point = layout.points.get(stitch.id);
          if (point === undefined) return null;
          const dimmed = activeStrand !== null && !activeIds.has(stitch.id);
          const isOpening = layout.stitches[0]?.id === stitch.id;
          return (
            <circle
              key={stitch.id}
              data-thread={colourOf(hands, stitch.hand)}
              data-stitch-dot={stitch.id}
              cx={point.x}
              cy={point.y}
              r={isOpening ? metrics.openingDotRadius : metrics.dotRadius}
              strokeWidth={2}
              className={cx(
                "fill-thread stroke-paper transition-opacity duration-slow ease-ink",
                dimmed ? "opacity-35" : "opacity-100",
              )}
            />
          );
        })}
      </g>

      {/* the fringe: a tassel per strand, tied when knotted, loose when open */}
      <g data-diagram-tassels="">
        {strands.map((strand) => {
          const end = strand.stitches[strand.stitches.length - 1];
          if (end === undefined) return null;
          const point = layout.points.get(end.id);
          if (point === undefined) return null;
          const colour = colourOf(hands, end.hand);
          const dimmed = activeStrand !== null && strand.endStitchId !== activeEndId;
          const drop = metrics === STRIP_METRICS ? 5 : 15;
          const beadR = metrics === STRIP_METRICS ? 2 : 3;
          return (
            <g
              key={strand.endStitchId}
              data-thread={colour}
              data-tassel={strand.endStitchId}
              data-knotted={strand.knotted ? "true" : "false"}
              className={cx("transition-opacity duration-slow ease-ink", dimmed ? "opacity-35" : "opacity-100")}
            >
              {[-5, 0, 5].map((offset) => (
                <line
                  key={offset}
                  x1={point.x + offset * (metrics === STRIP_METRICS ? 0.6 : 1)}
                  y1={point.y + metrics.dotRadius + 2}
                  x2={point.x + offset * 1.4 * (metrics === STRIP_METRICS ? 0.6 : 1)}
                  y2={point.y + metrics.dotRadius + 2 + drop}
                  strokeWidth={metrics === STRIP_METRICS ? 1.2 : 1.6}
                  strokeLinecap="round"
                  className="stroke-thread"
                />
              ))}
              {strand.knotted ? (
                <circle
                  data-knotted-bead=""
                  cx={point.x}
                  cy={point.y + metrics.dotRadius + 2 + drop + beadR + 2}
                  r={beadR}
                  className="fill-ink"
                />
              ) : null}
            </g>
          );
        })}
      </g>
    </svg>
  );
}

export function ThreadDiagram({
  strands,
  hands,
  activeEndId,
  onPick,
  variant = "full",
  onUnfold,
}: ThreadDiagramProps) {
  const sound = useSoundOptional();
  const drawable = useMemo(
    () => strands.filter((strand) => strand.stitches.length > 0),
    [strands],
  );
  if (drawable.length < 2) return null;

  if (variant === "strip") {
    const svg = (
      <DiagramSvg strands={drawable} hands={hands} activeEndId={activeEndId} metrics={STRIP_METRICS} lit={false} />
    );
    if (onUnfold === undefined) {
      return <div data-thread-diagram-strip="">{svg}</div>;
    }
    return (
      <button
        type="button"
        data-thread-diagram-strip=""
        onClick={onUnfold}
        aria-label="unfold the strands."
        className="block min-h-11 w-full cursor-pointer rounded-xs px-2 py-1 transition-colors duration-calm ease-ink hover:bg-ink-wash focus-visible:outline-2 focus-visible:outline-ink focus-visible:outline-offset-2"
      >
        {svg}
      </button>
    );
  }

  const pick = (strand: DiagramStrand) => {
    const end = strand.stitches[strand.stitches.length - 1];
    if (end !== undefined) {
      sound?.play("knot.hover", { thread: colourOf(hands, end.hand) as ThreadIndex });
    }
    onPick(strand.endStitchId);
  };

  return (
    <section data-thread-diagram="" aria-label="the strands of this thread" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <Text variant="meta" className="text-ink-faint">
          this thread splits here.
        </Text>
        <Text variant="meta" className="text-ink-faint">
          pick an ending.
        </Text>
      </div>

      <DiagramSvg strands={drawable} hands={hands} activeEndId={activeEndId} metrics={FULL_METRICS} lit />

      <div className="flex gap-2" role="group" aria-label="strand endings">
        {drawable.map((strand) => {
          const end = strand.stitches[strand.stitches.length - 1];
          if (end === undefined) return null;
          const lead = strandLead(end.text);
          const selected = activeEndId === strand.endStitchId;
          const length = strand.stitches.length;
          return (
            <button
              key={strand.endStitchId}
              type="button"
              data-ending={strand.endStitchId}
              aria-pressed={selected}
              aria-label={`read the strand ending ${lead.text}${lead.hasMore ? "..." : ""}${strand.knotted ? ", knotted" : ""}`}
              onClick={() => pick(strand)}
              className={cx(
                "flex min-h-11 min-w-0 flex-1 cursor-pointer flex-col items-center gap-1.5 rounded-xs px-2 py-2 text-center transition-colors duration-calm ease-ink hover:bg-ink-wash focus-visible:outline-2 focus-visible:outline-ink focus-visible:outline-offset-2",
                selected ? "bg-paper-raised shadow-sheet" : null,
              )}
            >
              <span
                aria-hidden="true"
                data-thread={colourOf(hands, end.hand)}
                className={cx(
                  "h-1.5 w-8 rounded-full bg-thread transition-opacity duration-calm ease-ink",
                  selected ? "opacity-100" : "opacity-45",
                )}
              />
              <span className={cx("min-w-0 font-serif text-meta italic", selected ? "text-ink" : "text-ink-soft")}>
                <span className="line-clamp-2">
                  {lead.text}
                  {lead.hasMore ? "..." : ""}
                </span>
              </span>
              <span className="flex flex-col font-mono text-micro text-ink-faint">
                <span>{strandCountLabel(length)}</span>
                {strand.knotted ? <span>knotted.</span> : null}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
