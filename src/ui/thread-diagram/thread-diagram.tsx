"use client";

// ThreadDiagram (strands round, ST1): the whole shape of a split
// thread at a glance, and the slim strip it folds into. The opening
// is a small tied knot; stitches are dots on organic coloured curves
// that part at their real split depths; every strand ends at the
// bottom fringe in a tassel dyed by its last hand — tied (a bead)
// when knotted, loose when open. Picking an ending lights its path
// from the tassel up to the knot (the dash draw settles bottom to
// top; instant under reduced motion) while the other strands slacken
// and fade. On first showing the full map grows itself (draw-on:
// trunk from the knot, children overlapping at 65% of their parent,
// dots blooming as tips arrive, tassels unfurling last, 1.8–2.4 s by
// depth, silent under reduced motion). Clicking or focusing an unselected branch —
// its curve, dots or tassel, on generous hit shapes — switches the
// reading to that strand, like the ending cards below it. Pure SVG
// over a strands model: the caller owns the state (`activeEndId`,
// the fold to the strip) and the reading column.
//
// Copy: a tiny "this thread splits here." beside the first split
// node in the drawing; "pick an ending." directly over the ending
// cards (with a quiet "skip to the writing." when the caller allows
// reading without picking, ruling R4); under the tassels each ending
// reads its first words in serif italic over "8 stitches." /
// "knotted.". The folded strip shows the upright miniature beside
// the read strand's count (F21: no lead, the chooser names it).
// Lowercase, terminal periods, no counts beyond a strand's own
// length (never a ranking).

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { ThreadIndex } from "@/styles/sound-tokens";
import { cx } from "../cx";
import { useMediaQuery } from "../media-query";
import {
  DRAW_ON_START_DELAY_MS,
  GROW_BLOOM_EASE,
  GROW_BLOOM_MS,
  GROW_EASE,
  GROW_TASSEL_EASE,
  GROW_TASSEL_MS,
  buildGrowthSchedule,
  growthLatchMs,
  growthTotalMs,
  segmentStaggerMs,
  useDrawOn,
} from "../motion/draw-on";
import { useSoundOptional } from "../sound/provider";
import { Text } from "../text";
import {
  FULL_METRICS,
  STRIP_METRICS,
  layoutDiagram,
  openingKnotPath,
  segmentDrawOrder,
  segmentPath,
  type DiagramLayout,
  type DiagramMetrics,
  type DiagramPoint,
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
  /** Full only: fold straight to the writing.
   * Rendered as a quiet "skip to the writing." beside "pick an ending.";
   * the selected strand stays lit on the folded strip. */
  onSkip?: () => void;
  /** Full only, default true: the map draws itself on first showing
   * (an organic growth over 1.8–2.4 s; silent under reduced motion,
   * with one soft rising pad, `strand.draw`, when sound is on). A strands shape
   * grows only once per session, so unfolding or switching strands
   * never replays it; set false to show the finished drawing. */
  animateDrawOn?: boolean;
  /** Full only: identity of the current visit. A strands shape that
   * already grew under this key shows finished; a new key grows
   * again. The caller owns visits (mount, back/forward, re-entry). */
  growKey?: string;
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
  grow,
  onPickBranch,
  onGrowPad,
}: {
  /** called once when the growth begins drawing, with the growth's
   * total ms, so the caller can rise one pad across it */
  onGrowPad?: (durationMs: number) => void;
  strands: readonly DiagramStrand[];
  hands: ReadonlyMap<string, number>;
  activeEndId: string | null;
  metrics: DiagramMetrics;
  /** whether the lit-path draw-on animation runs (full variant) */
  lit: boolean;
  /** whether the whole map grows itself on mount (draw-on) */
  grow: boolean;
  /** full variant only: branch hit shapes call this with a strand's
   * end id. Absent (the strip) the drawing stays decorative. */
  onPickBranch?: (endStitchId: string) => void;
}) {
  const reduced = useReducedMotion();
  const [drawnFor, setDrawnFor] = useState<string | null>(null);
  /* The growth waits until the map is actually on screen, then a beat,
     so a reader arriving on the page sees it draw (founder feedback). */
  const svgRef = useRef<SVGSVGElement>(null);
  const [hotBranch, setHotBranch] = useState<string | null>(null);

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
  /* Draw-on order (trunk first, then each strand in order) and how
     many strands pass through each stitch: a stitch on exactly one
     strand is that branch's own curve, dots and tassel — the parts
     a tap or focus can name without guessing between strands. */
  const drawOrder = useMemo(() => segmentDrawOrder(layout, strands), [layout, strands]);
  const membership = useMemo(() => {
    const counts = new Map<string, number>();
    for (const strand of strands) {
      for (const stitch of strand.stitches) {
        counts.set(stitch.id, (counts.get(stitch.id) ?? 0) + 1);
      }
    }
    return counts;
  }, [strands]);
  /* Growth timing (founder: "like something growing"): segments ease
     in-out, a child starts at 65% of its parent, siblings stagger a
     few ms apart at id-seeded speeds, and the whole tree takes
     1.8–2.4 s by depth (buildGrowthSchedule in draw-on). Dots bloom
     as their segment tip arrives; tassels unfurl last. Inline
     transition styles (they must beat the opacity utility, which
     otherwise wins and the strokes pop in undrawn). */
  const levels = useMemo(() => {
    const parentOf = new Map(layout.stitches.map((stitch) => [stitch.id, stitch.parentStitchId]));
    const memo = new Map<string, number>();
    const levelOf = (id: string): number => {
      const known = memo.get(id);
      if (known !== undefined) return known;
      const parent = parentOf.get(id) ?? null;
      const level = parent === null ? 0 : levelOf(parent) + 1;
      memo.set(id, level);
      return level;
    };
    for (const stitch of layout.stitches) levelOf(stitch.id);
    return memo;
  }, [layout]);
  const maxLevel = useMemo(() => Math.max(1, ...levels.values()), [levels]);
  const schedule = useMemo(() => {
    const parentOf = new Map(layout.stitches.map((stitch) => [stitch.id, stitch.parentStitchId]));
    return buildGrowthSchedule(parentOf, levels, maxLevel);
  }, [layout, levels, maxLevel]);
  /* One pad per growth, rising across it: fired by useDrawOn's
     onStart (once, when the draw actually begins) with the depth's
     total, so the sound's sweep spans the visible growth. The
     callback rides a ref (it is recreated per render). */
  const onGrowPadRef = useRef(onGrowPad);
  useEffect(() => {
    onGrowPadRef.current = onGrowPad;
  });
  const { drawn: grown, finished } = useDrawOn(grow, growthLatchMs(maxLevel), {
    target: svgRef,
    delayMs: DRAW_ON_START_DELAY_MS,
    onStart: () => onGrowPadRef.current?.(growthTotalMs(maxLevel)),
  });
  const drawing = grow && !finished;
  const growStyle = (
    stitchId: string,
    kind: "segment" | "dot" | "tassel",
    point?: DiagramPoint,
  ): CSSProperties | undefined => {
    if (!drawing) return undefined;
    const step = schedule.get(stitchId);
    const start = step?.startMs ?? 0;
    const dur = step?.durationMs ?? 0;
    if (kind === "segment") {
      return {
        transitionProperty: "stroke-dashoffset, opacity",
        transitionDuration: `${dur}ms`,
        transitionTimingFunction: GROW_EASE,
        transitionDelay: `${start}ms`,
      };
    }
    if (kind === "dot") {
      const bloomAt = (levels.get(stitchId) ?? 0) === 0 ? 0 : Math.round(start + dur * 0.82);
      return {
        transitionProperty: "opacity, transform",
        transitionDuration: `${GROW_BLOOM_MS}ms`,
        transitionTimingFunction: GROW_BLOOM_EASE,
        transitionDelay: `${bloomAt}ms`,
        transform: grown ? "scale(1)" : "scale(0)",
        ...(point !== undefined
          ? { transformBox: "view-box" as const, transformOrigin: `${point.x}px ${point.y}px` }
          : {}),
      };
    }
    const unfurlAt = start + dur + 150 + Math.round(segmentStaggerMs(stitchId) * 1.4);
    return {
      transitionProperty: "opacity, transform",
      transitionDuration: `${GROW_TASSEL_MS}ms`,
      transitionTimingFunction: GROW_TASSEL_EASE,
      transitionDelay: `${unfurlAt}ms`,
      transform: grown ? "scaleY(1)" : "scaleY(0.35)",
      ...(point !== undefined
        ? {
            transformBox: "view-box" as const,
            transformOrigin: `${point.x}px ${point.y + metrics.dotRadius}px`,
          }
        : {}),
    };
  };
  void drawOrder;
  const centreX = metrics.width / 2;
  const isStrip = metrics === STRIP_METRICS;
  const knotScale = isStrip ? 0.6 : 1;
  const bowFor = (stitch: DiagramStitch, onPath: boolean) => {
    const seeded = layout.bowOf.get(stitch.id) ?? 0;
    const slack = activeStrand === null ? 1 : onPath ? 0.4 : 1.9;
    return seeded * 7 * slack * (isStrip ? 0.4 : 1);
  };
  /* The first split node: the last stitch of the shared trunk, where
     the strands part. Its label stands beside it in the drawing. */
  const forkStitch = layout.shared > 0 ? layout.stitches[layout.shared - 1] : undefined;
  const forkPoint = forkStitch !== undefined ? layout.points.get(forkStitch.id) : undefined;
  const forkStep = forkStitch !== undefined ? schedule.get(forkStitch.id) : undefined;
  const forkDelayMs =
    forkStep !== undefined ? Math.round(forkStep.startMs + forkStep.durationMs * 0.8) : 0;

  /* Capped heights (Opus taste round): the full diagram never grows
     past ~384px tall on desktop (320px on a phone), so the ending
     cards stay in the same viewport; the strip miniature stands 64px
     tall, upright and left-aligned. */
  const interactive = onPickBranch !== undefined;
  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${metrics.width} ${metrics.height}`}
      className={isStrip ? "block h-16 w-auto shrink-0" : "mx-auto block h-80 w-auto sm:h-96"}
      aria-hidden={interactive ? undefined : true}
      focusable={interactive ? undefined : "false"}
      data-thread-diagram-svg=""
    >
      {/* the tied opening knot, with its short tie down to the opening stitch */}
      <g
        data-opening-knot=""
        className={cx(
          "transition-opacity duration-calm ease-ink",
          drawing && !grown ? "opacity-0" : "opacity-100",
        )}
      >
        <path
          d={openingKnotPath(centreX, metrics.knotY, knotScale)}
          fill="none"
          strokeWidth={isStrip ? 2.6 : 2}
          strokeLinecap="round"
          className="stroke-ink-soft"
        />
        {layout.stitches[0] !== undefined ? (
          <line
            x1={centreX}
            y1={metrics.knotY + 6 * knotScale}
            x2={layout.points.get(layout.stitches[0].id)?.x ?? centreX}
            y2={(layout.points.get(layout.stitches[0].id)?.y ?? metrics.topY) - metrics.dotRadius}
            strokeWidth={isStrip ? 2.4 : 1.5}
            strokeLinecap="round"
            className="stroke-rule-strong"
          />
        ) : null}
      </g>

      {/* the split named where it happens: a tiny quiet label beside
          the first split node, in the empty space the parting strands
          leave to its right (full diagram only) */}
      {!isStrip && forkPoint !== undefined ? (
        <text
          data-split-label=""
          x={forkPoint.x + 12}
          y={forkPoint.y + 3.5}
          fontSize={10.5}
          style={drawing ? { transitionDelay: `${forkDelayMs}ms` } : undefined}
          className={cx(
            "fill-ink-faint font-mono transition-opacity duration-calm ease-ink",
            drawing ? (grown ? "opacity-100" : "opacity-0") : "opacity-100",
          )}
        >
          this thread splits here.
        </text>
      ) : null}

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
              data-draw-on-segment={drawing ? stitch.id : undefined}
              style={growStyle(stitch.id, "segment")}
              {...(drawing
                ? { pathLength: 100, strokeDasharray: 100, strokeDashoffset: grown ? 0 : 100 }
                : {})}
              d={segmentPath(from, to, bowFor(stitch, onPath))}
              fill="none"
              strokeWidth={activeStrand !== null && onPath ? 2.5 : 2}
              strokeLinecap="round"
              className={cx(
                "stroke-thread transition-opacity duration-slow ease-ink",
                /* Slack strands stay clearly readable in both themes
                   (Opus taste round): never below the resting tone,
                   still secondary to the lit path's full ink. */
                activeStrand === null ? "opacity-70" : onPath ? "opacity-100" : "opacity-55",
                dimmed ? "opacity-55" : null,
              )}
            />
          );
        })}
      </g>

      {/* the picked path, drawn on from its tassel to the knot */}
      {lit && activeStrand !== null ? (
        <g
          key={activeEndId ?? ""}
          data-lit-path={activeEndId ?? ""}
          className={cx(
            "transition-opacity duration-calm ease-ink",
            drawing ? "opacity-0" : "opacity-100",
          )}
        >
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

      {/* one dot per stitch, in its hand's colour; the 64px strip keeps
          only the opening and ending dots — per-stitch dots merge into
          a smudge at that scale, while trunk and parting carry it (F21) */}
      <g data-diagram-dots="">
        {layout.stitches.map((stitch) => {
          const point = layout.points.get(stitch.id);
          if (point === undefined) return null;
          const dimmed = activeStrand !== null && !activeIds.has(stitch.id);
          const isOpening = layout.stitches[0]?.id === stitch.id;
          if (isStrip && !isOpening && !strands.some((strand) => strand.endStitchId === stitch.id)) {
            return null;
          }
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
                dimmed ? "opacity-60" : "opacity-100",
                drawing && !grown ? "opacity-0" : null,
              )}
              style={growStyle(stitch.id, "dot", point)}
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
          const drop = isStrip ? 10 : 15;
          const beadR = 3;
          return (
            <g
              key={strand.endStitchId}
              data-thread={colour}
              data-tassel={strand.endStitchId}
              data-knotted={strand.knotted ? "true" : "false"}
              className={cx(
                "transition-opacity duration-slow ease-ink",
                dimmed ? "opacity-70" : "opacity-100",
                drawing && !grown ? "opacity-0" : null,
              )}
              style={growStyle(end.id, "tassel", point)}
            >
              {[-5, 0, 5].map((offset) => (
                <line
                  key={offset}
                  x1={point.x + offset * (isStrip ? 0.6 : 1)}
                  y1={point.y + metrics.dotRadius + 2}
                  x2={point.x + offset * 1.4 * (isStrip ? 0.6 : 1)}
                  y2={point.y + metrics.dotRadius + 2 + drop}
                  strokeWidth={isStrip ? 2.2 : 1.6}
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

      {/* Branch hits (full variant): one generous, keyboard-reachable
          target per strand over its own curve segments, dots and
          tassel — the parts only that strand has, so a tap never
          guesses between strands sharing a trunk. Hover or focus
          warms the branch; picking the branch already lit is a
          no-op. The shapes are invisible until warmed. */}
      {interactive ? (
        <g data-branch-hits="">
          {strands.map((strand) => {
            const end = strand.stitches[strand.stitches.length - 1];
            if (end === undefined) return null;
            const selected = strand.endStitchId === activeEndId;
            const lead = strandLead(end.text);
            const hot = hotBranch === strand.endStitchId;
            const pickBranch = () => {
              if (!selected) {
                onPickBranch?.(strand.endStitchId);
              }
            };
            const warm = () => setHotBranch(strand.endStitchId);
            const cool = () =>
              setHotBranch((current) => (current === strand.endStitchId ? null : current));
            const endPoint = layout.points.get(end.id);
            return (
              <g
                key={strand.endStitchId}
                data-branch-hit={strand.endStitchId}
                data-thread={colourOf(hands, end.hand)}
                role="button"
                tabIndex={0}
                aria-pressed={selected}
                aria-label={`switch to the strand ending ${lead.text}${lead.hasMore ? "..." : ""}${strand.knotted ? ", knotted" : ""}`}
                className="cursor-pointer outline-none"
                onClick={pickBranch}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    pickBranch();
                  }
                }}
                onFocus={warm}
                onBlur={cool}
                onMouseEnter={warm}
                onMouseLeave={cool}
              >
                {strand.stitches.map((stitch) => {
                  if (stitch.parentStitchId === null || membership.get(stitch.id) !== 1) {
                    return null;
                  }
                  const from = layout.points.get(stitch.parentStitchId);
                  const to = layout.points.get(stitch.id);
                  if (from === undefined || to === undefined) {
                    return null;
                  }
                  const d = segmentPath(from, to, bowFor(stitch, selected));
                  // The wide hit stroke stays invisible; hover only
                  // brightens the branch's own line (Opus taste: no halo).
                  return (
                    <g key={stitch.id}>
                      <path
                        data-branch-hit-path={strand.endStitchId}
                        d={d}
                        fill="none"
                        strokeWidth={26}
                        strokeLinecap="round"
                        pointerEvents="all"
                        className="stroke-thread opacity-0"
                      />
                      <path
                        d={d}
                        fill="none"
                        strokeWidth={2.5}
                        strokeLinecap="round"
                        pointerEvents="none"
                        className={cx(
                          "stroke-thread transition-opacity duration-calm ease-ink",
                          hot ? "opacity-100" : "opacity-0",
                        )}
                      />
                    </g>
                  );
                })}
                {strand.stitches.map((stitch) => {
                  if (membership.get(stitch.id) !== 1) {
                    return null;
                  }
                  const point = layout.points.get(stitch.id);
                  if (point === undefined) {
                    return null;
                  }
                  return (
                    <circle
                      key={stitch.id}
                      data-branch-hit-dot={strand.endStitchId}
                      cx={point.x}
                      cy={point.y}
                      r={15}
                      pointerEvents="all"
                      className="fill-thread opacity-0"
                    />
                  );
                })}
                {endPoint !== undefined ? (
                  <circle
                    data-branch-hit-tassel={strand.endStitchId}
                    cx={endPoint.x}
                    cy={endPoint.y + metrics.dotRadius + 2 + (isStrip ? 10 : 15) / 2}
                    r={15}
                    pointerEvents="all"
                    className="fill-thread opacity-0"
                  />
                ) : null}
              </g>
            );
          })}
        </g>
      ) : null}
    </svg>
  );
}

/* Strands shapes (by array identity — callers memoise their model)
   and the visits under which each already grew. The growth plays
   once per visit: unfolding the strip within a visit re-shows the
   finished drawing, but a new visit (the caller's growKey changes
   and it remounts) grows afresh — a session-wide latch made every
   return visit render the map already at 100%. Without a growKey
   the visit is the session, as before. A new thread hands a new
   array and grows afresh either way. */
const grownVisits = new WeakMap<readonly DiagramStrand[], Set<string>>();

export function ThreadDiagram({
  strands,
  hands,
  activeEndId,
  onPick,
  variant = "full",
  onUnfold,
  onSkip,
  animateDrawOn = true,
  growKey,
}: ThreadDiagramProps) {
  const sound = useSoundOptional();
  const reduced = useReducedMotion();
  const drawable = useMemo(
    () => strands.filter((strand) => strand.stitches.length > 0),
    [strands],
  );
  /* The grow decision latches on first render (state initializer):
     reduced motion, an opted-out caller, or a strands shape that
     already grew under this visit (unfolding re-shows the finished
     drawing) turns it off for this mount; later prop flips never
     restart it. A new visit arrives as a remount under a new
     growKey, which grows again. */
  const visitKey = growKey ?? "session";
  const [grow] = useState(
    () =>
      animateDrawOn &&
      !reduced &&
      variant === "full" &&
      !(grownVisits.get(strands)?.has(visitKey) ?? false),
  );
  useEffect(() => {
    if (grow) {
      let visits = grownVisits.get(strands);
      if (visits === undefined) {
        visits = new Set<string>();
        grownVisits.set(strands, visits);
      }
      visits.add(visitKey);
    }
  }, [grow, strands, visitKey]);
  /* The growth pad: one soft `strand.draw` rising across the whole
     growth (its duration is the growth's total), only with sound on,
     never under reduced motion (grow is already off then) and never
     on a strand switch (picking does not touch this). The setting is
     read fresh on the play, so the toggle always wins; the engine's
     rate limit keeps two pads from ever sounding at once. */
  const soundRef = useRef(sound);
  useEffect(() => {
    soundRef.current = sound;
  });
  const playGrowSound = (durationMs: number) => {
    const api = soundRef.current;
    if (api === null || api.setting === "off") {
      return;
    }
    api.play("strand.draw", { durationMs });
  };

  const pick = (strand: DiagramStrand) => {
    const end = strand.stitches[strand.stitches.length - 1];
    if (end !== undefined) {
      sound?.play("knot.hover", { thread: colourOf(hands, end.hand) as ThreadIndex });
    }
    onPick(strand.endStitchId);
  };
  const pickByEnd = (endStitchId: string) => {
    const strand = drawable.find((entry) => entry.endStitchId === endStitchId);
    if (strand !== undefined) {
      pick(strand);
    }
  };

  if (drawable.length < 2) return null;

  if (variant === "strip") {
    /* The folded strip (Opus taste round): the upright miniature at
       the left, lit path in its colours, the others slack; beside it
       the read strand's first words in serif italic with its count,
       and a quiet "see all strands." Tap anywhere unfolds. */
    const active = drawable.find((strand) => strand.endStitchId === activeEndId) ?? drawable[0];
    const countText = active !== undefined ? strandCountLabel(active.stitches.length) : "";
    /* The lead is dropped here (F21): the fork chooser in the column
       already names the strand by its ending words, and repeating them
       in the sticky strip only padded the column. The strip carries
       what survives at 64px — the shape, the count, and the door back. */
    const content = (
      <span className="flex w-full items-center gap-4">
        <DiagramSvg strands={drawable} hands={hands} activeEndId={activeEndId} metrics={STRIP_METRICS} lit={false} grow={false} />
        <span className="flex min-w-0 flex-col items-start gap-1">
          <span className="font-mono text-meta whitespace-nowrap text-ink-faint">
            {countText}
            {active?.knotted ? " knotted." : ""}
          </span>
          {onUnfold !== undefined ? (
            <span className="font-mono text-meta text-ink-soft underline-offset-4 decoration-rule-strong group-hover:underline">
              see all strands.
            </span>
          ) : null}
        </span>
      </span>
    );
    if (onUnfold === undefined) {
      return <div data-thread-diagram-strip="">{content}</div>;
    }
    return (
      <button
        type="button"
        data-thread-diagram-strip=""
        onClick={onUnfold}
        aria-label="see all strands."
        className="group block min-h-11 w-full cursor-pointer rounded-xs px-2 py-1.5 text-left transition-colors duration-calm ease-ink hover:bg-ink-wash focus-visible:outline-2 focus-visible:outline-ink focus-visible:outline-offset-2"
      >
        {content}
      </button>
    );
  }

  return (
    <section data-thread-diagram="" aria-label="the strands of this thread" className="flex flex-col gap-3">
      <DiagramSvg
        strands={drawable}
        hands={hands}
        activeEndId={activeEndId}
        metrics={FULL_METRICS}
        lit
        grow={grow}
        onGrowPad={playGrowSound}
        onPickBranch={pickByEnd}
      />

      {/* Centred under the drawing at the drawing's own width (F20):
          the label and cards share the SVG's centred measure instead
          of starting at the column edge, so each card's colour sample
          sits under its tassel. */}
      <div className="mx-auto flex w-full max-w-sm flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <Text variant="meta" className="text-ink-faint">
            pick an ending.
          </Text>
          {onSkip !== undefined ? (
            <button
              type="button"
              onClick={onSkip}
              className="inline-flex min-h-11 cursor-pointer items-center font-mono text-meta text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-ink focus-visible:outline-offset-2"
            >
              skip to the writing.
            </button>
          ) : null}
        </div>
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
                  selected ? "opacity-100" : "opacity-70",
                )}
              />
              <span
                className={cx(
                  "min-h-10 min-w-0 font-serif text-meta italic",
                  selected ? "text-ink" : "text-ink-soft",
                )}
              >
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
      </div>
    </section>
  );
}
