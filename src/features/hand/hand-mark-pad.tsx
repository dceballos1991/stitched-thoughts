"use client";

// The drawing ritual: a borderless washi slip, an inkwell to dip the nib,
// live bare polygons while the hand moves, edges that dry on lift. Ink
// loads from the dip and drains with travel; the pad quietly stops taking
// ink at six strokes or eight seconds of drawing.

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { HandMark } from "@/domain/types";
import { Button, IconButton, Text, useSound, type BrushVoiceHandle, type SoundName } from "@/ui";
import { HandMarkView } from "./hand-mark-view";
import {
  INK_RANGE,
  MARK_HEIGHT,
  MARK_WIDTH,
  MAX_DRAW_MS,
  MAX_STROKES,
  POOL_HOLD_MS,
  buildHandMark,
  isMeaningfulMark,
  polygonToSmoothPath,
  strokeDurationMs,
  strokeToPolygons,
  type CapturedPoint,
} from "./stroke";

export type HandMarkDraft = Omit<HandMark, "id" | "createdAt">;

export type HandMarkPadProps = {
  onSave: (mark: HandMarkDraft) => void | Promise<void>;
  onCancel: () => void;
  /** an existing mark, ghosted under the new attempt (practice slip only) */
  initial?: HandMark | null;
  penName?: string;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** On lift the fresh stroke lightens at the rim, then settles: edges dry first. */
const PAD_CSS =
  "@keyframes hand-mark-dry { from { opacity: 0.35; } to { opacity: 1; } } " +
  ".hand-mark-drying { animation: hand-mark-dry 600ms ease-out both; }";

type DoneStroke = {
  points: CapturedPoint[];
  polygons: number[][];
  startLoad: number;
  durationMs: number;
};

/** Sound is welcome but never required: the pad works without a provider. */
function useOptionalSound() {
  try {
    return useSound();
  } catch {
    return null;
  }
}

function toCapturedPoint(native: PointerEvent, rect: DOMRect, includePressure: boolean): CapturedPoint {
  const w = rect.width > 0 ? rect.width : 1;
  const h = rect.height > 0 ? rect.height : 1;
  return {
    x: clamp(((native.clientX - rect.left) / w) * MARK_WIDTH, 0, MARK_WIDTH),
    y: clamp(((native.clientY - rect.top) / h) * MARK_HEIGHT, 0, MARK_HEIGHT),
    t: native.timeStamp,
    ...(includePressure ? { pressure: native.pressure } : {}),
  };
}

function coalesced(event: React.PointerEvent, el: HTMLElement): CapturedPoint[] {
  const rect = el.getBoundingClientRect();
  const includePressure = event.pointerType === "pen";
  const native = event.nativeEvent;
  const list =
    typeof native.getCoalescedEvents === "function" && native.getCoalescedEvents().length > 0
      ? native.getCoalescedEvents()
      : [native];
  return list.map((p) => toCapturedPoint(p, rect, includePressure));
}

export function HandMarkPad({ onSave, onCancel, initial = null, penName = "" }: HandMarkPadProps): ReactNode {
  const sound = useOptionalSound();
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const doneRef = useRef<DoneStroke[]>([]);
  const currentRef = useRef<{ points: CapturedPoint[]; startLoad: number } | null>(null);
  const activePointerRef = useRef<number | null>(null);
  const loadRef = useRef(1);
  const brushVoiceRef = useRef<BrushVoiceHandle | null>(null);
  const lastMoveAtRef = useRef(0);
  const lastSpeedRef = useRef(0);
  const drainRef = useRef(0);
  const poolPlayedRef = useRef(false);
  const tickRef = useRef<number | null>(null);
  const [dryingIndex, setDryingIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  // Render reads this snapshot; handlers mutate the refs and re-snapshot.
  const [snapshot, setSnapshot] = useState<{
    done: DoneStroke[];
    currentPoints: CapturedPoint[] | null;
    currentStartLoad: number;
  }>({ done: [], currentPoints: null, currentStartLoad: 1 });

  const bump = () =>
    setSnapshot({
      done: doneRef.current,
      currentPoints: currentRef.current?.points ?? null,
      currentStartLoad: currentRef.current?.startLoad ?? loadRef.current,
    });

  const totalDrawnMs = (): number => {
    const doneMs = doneRef.current.reduce((acc, s) => acc + s.durationMs, 0);
    const cur = currentRef.current;
    return doneMs + (cur ? strokeDurationMs(cur.points) : 0);
  };

  const stopTick = () => {
    if (tickRef.current !== null) {
      window.clearInterval(tickRef.current);
      tickRef.current = null;
    }
  };

  const playSafe = (name: SoundName) => {
    try {
      sound?.play(name);
    } catch {
      // No engine, no worry: the pad is silent in embeds.
    }
  };

  const loadNow = (): number =>
    clamp((currentRef.current?.startLoad ?? loadRef.current) - drainRef.current, 0.02, 1);

  const stopBrush = () => {
    try {
      brushVoiceRef.current?.stop();
    } catch {
      // A stopped voice stays stopped; the pad carries on regardless.
    }
    brushVoiceRef.current = null;
  };

  const startBrush = (pressure?: number) => {
    stopBrush();
    try {
      brushVoiceRef.current = sound?.startVoice("hand.brush") ?? null;
    } catch {
      brushVoiceRef.current = null;
    }
    try {
      brushVoiceRef.current?.update({ speed: 0, pressure, load: loadRef.current });
    } catch {
      // Sound is welcome but never required.
    }
  };

  const updateBrush = (speed: number, pressure?: number) => {
    try {
      brushVoiceRef.current?.update({ speed, pressure, load: loadNow() });
    } catch {
      // Sound is welcome but never required.
    }
  };

  const finishStroke = (finalPoint?: CapturedPoint, liftSound = true) => {
    const cur = currentRef.current;
    const surface = surfaceRef.current;
    if (!cur) return;
    if (finalPoint) cur.points.push(finalPoint);
    stopTick();
    stopBrush();
    poolPlayedRef.current = false;
    drainRef.current = 0;
    lastSpeedRef.current = 0;
    const pointerId = activePointerRef.current;
    activePointerRef.current = null;
    currentRef.current = null;
    const result = strokeToPolygons(cur.points, cur.startLoad);
    const span =
      cur.points.length > 1
        ? Math.hypot(
            Math.max(...cur.points.map((p) => p.x)) - Math.min(...cur.points.map((p) => p.x)),
            Math.max(...cur.points.map((p) => p.y)) - Math.min(...cur.points.map((p) => p.y)),
          )
        : 0;
    // An accidental tap is not a stroke and spends no ink.
    if (cur.points.length >= 2 && (span >= 2 || result.pools.length > 0)) {
      doneRef.current = [
        ...doneRef.current,
        {
          points: cur.points,
          polygons: result.polygons,
          startLoad: cur.startLoad,
          durationMs: strokeDurationMs(cur.points),
        },
      ];
      loadRef.current = result.endInkLoad;
      setDryingIndex(doneRef.current.length - 1);
      if (liftSound) {
        playSafe("hand.lift");
      }
    }
    if (surface && pointerId !== null) {
      try {
        surface.releasePointerCapture(pointerId);
      } catch {
        // Capture may already be gone.
      }
    }
    bump();
  };

  useEffect(
    () => () => {
      stopTick();
      stopBrush();
    },
    [],
  );

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (currentRef.current || activePointerRef.current !== null) return;
    if (doneRef.current.length >= MAX_STROKES || totalDrawnMs() >= MAX_DRAW_MS) {
      bump();
      return;
    }
    const surface = surfaceRef.current;
    if (!surface) return;
    event.preventDefault();
    setDryingIndex(null);
    try {
      surface.setPointerCapture(event.pointerId);
    } catch {
      // jsdom and some embeds do not implement capture; moves still arrive.
    }
    activePointerRef.current = event.pointerId;
    const points = coalesced(event, surface);
    currentRef.current = { points, startLoad: loadRef.current };
    drainRef.current = 0;
    lastSpeedRef.current = 0;
    poolPlayedRef.current = false;
    lastMoveAtRef.current = performance.now();
    startBrush(points[points.length - 1]?.pressure);
    stopTick();
    tickRef.current = window.setInterval(() => {
      const cur = currentRef.current;
      if (!cur) return;
      if (totalDrawnMs() >= MAX_DRAW_MS) {
        finishStroke();
        return;
      }
      const last = cur.points[cur.points.length - 1];
      const now = performance.now();
      const stillFor = now - lastMoveAtRef.current;
      // Held still long enough to pool: one soft bloom, once per stillness.
      if (stillFor >= POOL_HOLD_MS && !poolPlayedRef.current) {
        poolPlayedRef.current = true;
        playSafe("hand.pool");
      }
      // A resting brush is silent: keep the voice at speed zero while still.
      updateBrush(stillFor > 110 ? 0 : lastSpeedRef.current, last.pressure);
      // Holding still: feed stationary points so the pool can grow.
      if (now - last.t > 110) {
        cur.points.push({
          x: last.x,
          y: last.y,
          t: now,
          ...(last.pressure !== undefined ? { pressure: last.pressure } : {}),
        });
        bump();
      }
    }, 60);
    bump();
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const cur = currentRef.current;
    const surface = surfaceRef.current;
    if (!cur || !surface || event.pointerId !== activePointerRef.current) return;
    const pts = coalesced(event, surface);
    if (pts.length === 0) return;
    const prev = cur.points[cur.points.length - 1];
    const last = pts[pts.length - 1];
    const stepDist = Math.hypot(last.x - prev.x, last.y - prev.y);
    const dt = last.t - prev.t;
    const instSpeed = dt > 0 ? (stepDist / dt) * 1000 : lastSpeedRef.current;
    lastSpeedRef.current = lastSpeedRef.current * 0.55 + instSpeed * 0.45;
    if (stepDist > 0.6) {
      lastMoveAtRef.current = performance.now();
      poolPlayedRef.current = false;
    }
    drainRef.current += (stepDist / INK_RANGE) * (1 + 1.2 * clamp(instSpeed / 330, 0, 1));
    cur.points.push(...pts);
    if (totalDrawnMs() >= MAX_DRAW_MS) {
      finishStroke();
      return;
    }
    updateBrush(lastSpeedRef.current, last.pressure);
    bump();
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerId !== activePointerRef.current) return;
    const surface = surfaceRef.current;
    const finalPoint = surface ? coalesced(event, surface)[0] : undefined;
    finishStroke(finalPoint, true);
  };

  const handlePointerCancel = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerId !== activePointerRef.current) return;
    finishStroke(undefined, false);
  };

  const dip = () => {
    loadRef.current = 1;
    playSafe("hand.dip");
  };

  const undo = () => {
    if (currentRef.current) return;
    const popped = doneRef.current[doneRef.current.length - 1];
    if (!popped) return;
    doneRef.current = doneRef.current.slice(0, -1);
    loadRef.current = popped.startLoad;
    setDryingIndex(null);
    bump();
  };

  const startOver = () => {
    if (currentRef.current) {
      stopTick();
      stopBrush();
      poolPlayedRef.current = false;
      drainRef.current = 0;
      lastSpeedRef.current = 0;
      currentRef.current = null;
      activePointerRef.current = null;
    }
    doneRef.current = [];
    loadRef.current = 1;
    setDryingIndex(null);
    bump();
  };

  const keep = () => {
    if (
      saving ||
      currentRef.current !== null ||
      doneRef.current.length === 0 ||
      !isMeaningfulMark(doneRef.current.map((s) => s.points))
    ) {
      return;
    }
    const mark = buildHandMark(
      doneRef.current.map((s) => s.points),
      { startLoads: doneRef.current.map((s) => s.startLoad) },
    );
    const result = onSave(mark);
    if (result && typeof (result as Promise<void>).then === "function") {
      setSaving(true);
      (result as Promise<void>).then(
        () => setSaving(false),
        () => setSaving(false),
      );
    }
  };

  const done = snapshot.done;
  const currentPoints = snapshot.currentPoints;
  const allPoints = [...done.map((s) => s.points), ...(currentPoints ? [currentPoints] : [])];
  const meaningful = isMeaningfulMark(allPoints);
  const totalMs =
    done.reduce((acc, s) => acc + s.durationMs, 0) + (currentPoints ? strokeDurationMs(currentPoints) : 0);
  const limitReached = done.length >= MAX_STROKES || totalMs >= MAX_DRAW_MS;
  const keepDisabled =
    saving || currentPoints !== null || done.length === 0 || !isMeaningfulMark(done.map((s) => s.points));

  const currentPolygons = currentPoints
    ? strokeToPolygons(currentPoints, snapshot.currentStartLoad).polygons
    : [];
  const previewMark =
    meaningful && allPoints.length > 0
      ? buildHandMark(allPoints, {
          startLoads: [...done.map((s) => s.startLoad), ...(currentPoints ? [snapshot.currentStartLoad] : [])],
        })
      : null;

  const tooSmall = done.length > 0 && currentPoints === null && !isMeaningfulMark(done.map((s) => s.points));
  const hint = limitReached ? "that's enough ink" : tooSmall ? "draw a little larger" : "";

  return (
    <div className="flex flex-col gap-3">
      <style>{PAD_CSS}</style>
      <div
        ref={surfaceRef}
        data-testid="hand-mark-pad"
        role="application"
        aria-label="drawing pad"
        className="relative aspect-3/1 w-full cursor-crosshair touch-none overflow-hidden rounded-xs bg-paper-raised bg-texture-paper select-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onContextMenu={(event) => event.preventDefault()}
      >
        <svg
          viewBox={`0 0 ${MARK_WIDTH} ${MARK_HEIGHT}`}
          preserveAspectRatio="none"
          aria-hidden="true"
          className="absolute inset-0 h-full w-full text-ink"
        >
          {initial
            ? initial.strokes.map((poly, i) =>
                poly.length >= 6 ? (
                  <path key={`ghost-${i}`} d={polygonToSmoothPath(poly)} fill="currentColor" className="text-ink-faint" />
                ) : null,
              )
            : null}
          {done.map((stroke, i) => (
            <g key={i} className={dryingIndex === i ? "hand-mark-drying" : undefined}>
              {stroke.polygons.map((poly, j) => (
                <path key={j} d={polygonToSmoothPath(poly)} fill="currentColor" />
              ))}
            </g>
          ))}
          {currentPolygons.map((poly, j) => (
            <path key={j} d={polygonToSmoothPath(poly)} fill="currentColor" />
          ))}
        </svg>
        <IconButton
          variant="secondary"
          className="absolute right-3 bottom-3 rounded-full"
          aria-label="dip the nib"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={dip}
        >
          <span className="size-2.5 rounded-full bg-ink" aria-hidden="true" />
        </IconButton>
      </div>

      <div aria-live="polite" className="flex min-h-6 items-center">
        {hint ? (
          <Text variant="meta" className="text-ink-faint">
            {hint}
          </Text>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="quiet" size="sm" onClick={onCancel}>
          cancel
        </Button>
        <span className="flex-1" />
        <Button variant="quiet" size="sm" disabled={currentPoints !== null || done.length === 0} onClick={undo}>
          undo stroke
        </Button>
        <Button variant="quiet" size="sm" disabled={currentPoints === null && done.length === 0} onClick={startOver}>
          start over
        </Button>
        <Button variant="primary" size="sm" disabled={keepDisabled} onClick={keep}>
          keep
        </Button>
      </div>

      <div className="flex h-12 items-center justify-center">
        {previewMark && previewMark.strokes.length > 0 ? (
          <HandMarkView
            mark={{ id: "preview", createdAt: "", ...previewMark }}
            penName={penName}
            size="colophon"
          />
        ) : null}
      </div>
    </div>
  );
}
