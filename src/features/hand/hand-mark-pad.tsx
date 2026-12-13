"use client";

// The drawing ritual: a borderless washi slip, an inkwell to dip the nib,
// live bare polygons while the hand moves, edges that dry on lift. Ink
// loads from the dip and drains with travel; the pad quietly stops taking
// ink at six strokes or eight seconds of drawing. That drawn-stroke cap
// is the stored cap too: buildHandMark folds starved flecks and pool
// blotches back into their stroke, so every mark the pad lets the writer
// finish is one the keeper accepts.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { HandMark } from "@/domain/types";
import { Button, IconButton, Input, Text, useSound, type BrushVoiceHandle, type SoundName } from "@/ui";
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
  /** label for the cancel press (the offer sheet says "not now") */
  cancelLabel?: string;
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

/*
 * The fixed brush hand for typed initials (a11y#3): one-stroke-ish capital
 * letterforms on a 10×14 grid, drawn slowly through the same stroke
 * pipeline as pointer ink, so a typed mark and a drawn mark are one thing.
 */
const LETTER_STROKES: Record<string, Array<Array<[number, number]>>> = {
  A: [[[1, 14], [5, 0.5], [9, 14]], [[2.7, 9.5], [7.3, 9.5]]],
  B: [[[1.5, 14], [1.5, 0.5], [6, 0.5], [8.8, 2.8], [8.8, 4.8], [6, 7], [1.8, 7], [6.2, 7], [9.2, 9.8], [9.2, 12], [6.2, 14], [1.5, 14]]],
  C: [[[9, 3.5], [6, 0.8], [2.8, 1.6], [1.2, 5], [1.2, 9.5], [2.8, 12.8], [6, 13.6], [9, 11]]],
  D: [[[1.8, 14], [1.8, 0.5], [5, 0.5], [8.8, 3.5], [8.8, 10.5], [5, 13.8], [1.8, 14]]],
  E: [[[8.5, 0.5], [1.5, 0.5], [1.5, 14], [8.5, 14]], [[1.5, 7], [6.5, 7]]],
  F: [[[8.5, 0.5], [1.5, 0.5], [1.5, 14]], [[1.5, 7], [6.5, 7]]],
  G: [[[9, 3.5], [6, 0.8], [2.5, 1.8], [1, 5], [1, 9.5], [2.5, 12.8], [6, 13.6], [9.2, 12], [9.2, 8.5], [5.5, 8.5]]],
  H: [[[1.5, 0], [1.5, 14]], [[8.5, 0], [8.5, 14]], [[1.5, 7], [8.5, 7]]],
  I: [[[5, 0.5], [5, 14]]],
  J: [[[8.5, 0.5], [8.5, 11], [6.5, 13.5], [3.5, 13.8], [1.2, 12]]],
  K: [[[1.5, 0], [1.5, 14]], [[8.5, 0.8], [2, 7], [8.8, 13.8]]],
  L: [[[1.8, 0], [1.8, 14], [8.5, 14]]],
  M: [[[1, 14], [1, 0.5], [5, 7], [9, 0.5], [9, 14]]],
  N: [[[1, 14], [1, 0.5], [9, 13.5], [9, 0.5]]],
  O: [[[5, 0.5], [8.5, 3], [9.5, 7], [8.5, 11], [5, 13.8], [1.8, 11], [0.8, 7], [1.8, 3], [5, 0.5]]],
  P: [[[1.5, 14], [1.5, 0.5], [6.5, 0.5], [9, 2.5], [9, 5], [6.5, 7], [1.5, 7]]],
  Q: [[[5, 0.5], [8.5, 3], [9.5, 7], [8.5, 11], [5, 13.8], [1.8, 11], [0.8, 7], [1.8, 3], [5, 0.5]], [[6.2, 10.2], [9.3, 13.8]]],
  R: [[[1.5, 14], [1.5, 0.5], [6.5, 0.5], [9, 2.5], [9, 5], [6.5, 7], [1.5, 7]], [[5, 7], [9, 14]]],
  S: [[[8.5, 3], [5.5, 0.8], [2.5, 1.8], [2, 5], [4, 7], [6.5, 8], [8.3, 10.5], [7, 13], [4, 13.6], [1.8, 11.5]]],
  T: [[[1, 0.5], [9, 0.5]], [[5, 0.5], [5, 14]]],
  U: [[[1.2, 0.8], [1.2, 10.5], [3, 13.5], [7, 13.5], [8.8, 10.5], [8.8, 0.8]]],
  V: [[[1, 0.8], [5, 13.8], [9, 0.8]]],
  W: [[[0.8, 0.8], [2.8, 13.5], [5, 6], [7.2, 13.5], [9.2, 0.8]]],
  X: [[[1, 0.5], [9, 13.8]], [[9, 0.5], [1, 13.8]]],
  Y: [[[1, 0.8], [5, 6.5], [9, 0.8]], [[5, 6.5], [5, 14]]],
  Z: [[[1.2, 0.8], [8.8, 0.8], [1.2, 13.8], [8.8, 13.8]]],
};

/** Typed initials as slow captured strokes in one fixed hand, or null. */
function initialsStrokes(text: string): CapturedPoint[][] | null {
  const letters = text
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 3)
    .split("");
  if (letters.length === 0) return null;
  const glyphH = 44;
  const glyphW = (glyphH * 10) / 14;
  const gap = 9;
  const totalW = letters.length * glyphW + (letters.length - 1) * gap;
  const startX = (MARK_WIDTH - totalW) / 2;
  const topY = (MARK_HEIGHT - glyphH) / 2;
  const strokes: CapturedPoint[][] = [];
  let t = 1000;
  letters.forEach((letter, index) => {
    const def = LETTER_STROKES[letter];
    if (def === undefined) return;
    const originX = startX + index * (glyphW + gap);
    for (const line of def) {
      const points: CapturedPoint[] = line.map(([gx, gy]) => {
        const x = originX + (gx / 10) * glyphW;
        const y = topY + (gy / 14) * glyphH;
        // A slight forward lean, like a hand writing quickly.
        const point = { x: x + (topY + glyphH - y) * 0.08, y, t };
        t += 130;
        return point;
      });
      strokes.push(points);
    }
  });
  return strokes.length > 0 ? strokes : null;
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

export function HandMarkPad({ onSave, onCancel, cancelLabel = "cancel", initial = null, penName = "" }: HandMarkPadProps): ReactNode {
  const sound = useOptionalSound();
  const initialsId = useId();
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
  const rafRef = useRef<number | null>(null);
  // Keyboard drawing (a11y#3): the nib rests mid-pad until arrows move it;
  // Space lays ink, Enter lifts. keyDrawingRef marks a keyboard-owned stroke.
  const nibRef = useRef({ x: MARK_WIDTH / 2, y: MARK_HEIGHT / 2 });
  const keyDrawingRef = useRef(false);
  const lastKeyAtRef = useRef(0);
  const [nibPos, setNibPos] = useState<{ x: number; y: number } | null>(null);
  const [padFocused, setPadFocused] = useState(false);
  const [initials, setInitials] = useState("");
  const [initialsHint, setInitialsHint] = useState<string | null>(null);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [dryingIndex, setDryingIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  // Render reads this snapshot; handlers mutate the refs and re-snapshot.
  const [snapshot, setSnapshot] = useState<{
    done: DoneStroke[];
    currentPoints: CapturedPoint[] | null;
    currentStartLoad: number;
  }>({ done: [], currentPoints: null, currentStartLoad: 1 });

  const bump = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setSaveNote(null);
    setSnapshot({
      done: doneRef.current,
      currentPoints: currentRef.current?.points ?? null,
      currentStartLoad: currentRef.current?.startLoad ?? loadRef.current,
    });
  };

  // Pointer moves arrive far faster than frames: coalesce snapshot renders
  // to one per animation frame (perf#16). Stroke ends always bump directly.
  const bumpSoon = () => {
    if (rafRef.current !== null) return;
    if (typeof requestAnimationFrame !== "function") {
      bump();
      return;
    }
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      setSaveNote(null);
      setSnapshot({
        done: doneRef.current,
        currentPoints: currentRef.current?.points ?? null,
        currentStartLoad: currentRef.current?.startLoad ?? loadRef.current,
      });
    });
  };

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
    keyDrawingRef.current = false;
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
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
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
        bumpSoon();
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
    bumpSoon();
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

  const nibPoint = (t: number): CapturedPoint => ({ x: nibRef.current.x, y: nibRef.current.y, t });

  /* Keyboard drawing (a11y#3): arrows move the nib on the same stroke
     pipeline as the pointer; Space lays or lifts ink, Enter lifts. */
  const handlePadKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const key = event.key;
    if (key === " " || key === "Enter") {
      event.preventDefault();
      if (event.repeat) return;
      if (keyDrawingRef.current && currentRef.current) {
        finishStroke(nibPoint(performance.now()));
        return;
      }
      if (key === " " && currentRef.current === null) {
        if (doneRef.current.length >= MAX_STROKES || totalDrawnMs() >= MAX_DRAW_MS) {
          bump();
          return;
        }
        setDryingIndex(null);
        const now = performance.now();
        currentRef.current = { points: [nibPoint(now)], startLoad: loadRef.current };
        keyDrawingRef.current = true;
        drainRef.current = 0;
        lastSpeedRef.current = 0;
        poolPlayedRef.current = false;
        lastMoveAtRef.current = now;
        lastKeyAtRef.current = now;
        startBrush();
        stopTick();
        tickRef.current = window.setInterval(() => {
          if (!keyDrawingRef.current || currentRef.current === null) return;
          if (totalDrawnMs() >= MAX_DRAW_MS) {
            finishStroke(nibPoint(performance.now()));
            return;
          }
          if (performance.now() - lastMoveAtRef.current > 110) {
            updateBrush(0);
          }
        }, 60);
        bump();
      }
      return;
    }
    if (!key.startsWith("Arrow")) return;
    event.preventDefault();
    const step = event.shiftKey ? 2 : 6;
    const nib = nibRef.current;
    if (key === "ArrowLeft") nib.x -= step;
    if (key === "ArrowRight") nib.x += step;
    if (key === "ArrowUp") nib.y -= step;
    if (key === "ArrowDown") nib.y += step;
    nib.x = clamp(nib.x, 2, MARK_WIDTH - 2);
    nib.y = clamp(nib.y, 2, MARK_HEIGHT - 2);
    setNibPos({ x: nib.x, y: nib.y });
    const now = performance.now();
    const dt = now - lastKeyAtRef.current;
    lastKeyAtRef.current = now;
    lastMoveAtRef.current = now;
    const cur = currentRef.current;
    if (keyDrawingRef.current && cur !== null) {
      const instSpeed = dt > 0 ? (step * 1000) / dt : lastSpeedRef.current;
      lastSpeedRef.current = lastSpeedRef.current * 0.55 + instSpeed * 0.45;
      drainRef.current += (step / INK_RANGE) * (1 + 1.2 * clamp(instSpeed / 330, 0, 1));
      cur.points.push(nibPoint(now));
      if (totalDrawnMs() >= MAX_DRAW_MS) {
        finishStroke(nibPoint(now));
        return;
      }
      updateBrush(lastSpeedRef.current);
      bumpSoon();
    }
  };

  // UXME-27: typing initials previews the mark at once; the button
  // re-applies it and is the path that reports unusable letters.
  const applyInitials = (text: string, report: boolean): boolean => {
    if (currentRef.current !== null) return false;
    const strokes = initialsStrokes(text);
    if (strokes === null) {
      if (report) {
        setInitialsHint("type one to three letters.");
        playSafe("error");
      }
      return false;
    }
    const mark = buildHandMark(strokes, { startLoads: strokes.map(() => 1) });
    // buildHandMark folds sub-strokes into the stored-stroke cap, so
    // three letters in a many-part hand (three H letters run to nine
    // sub-strokes) still make a keepable mark; only no letters fail.
    if (mark.strokes.length === 0) {
      if (report) {
        setInitialsHint("type one to three letters.");
        playSafe("error");
      }
      return false;
    }
    if (report) {
      setInitialsHint(null);
    }
    doneRef.current = strokes.map((points) => ({
      points,
      polygons: strokeToPolygons(points, 1).polygons,
      startLoad: 1,
      durationMs: strokeDurationMs(points),
    }));
    loadRef.current = 1;
    setDryingIndex(null);
    bump();
    return true;
  };

  const makeFromInitials = () => {
    applyInitials(initials, true);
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
      keyDrawingRef.current = false;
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
    // buildHandMark folds every finishable drawing into the stored
    // bounds, so an empty build means the ink never landed: say so
    // here rather than send a mark the keeper must refuse.
    if (mark.strokes.length === 0) {
      setSaveNote("draw a little larger to use this mark.");
      return;
    }
    setSaveNote(null);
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
  // Measured once per render, not per button (perf#16).
  const doneMeaningful = done.length > 0 && isMeaningfulMark(done.map((s) => s.points));
  const totalMs =
    done.reduce((acc, s) => acc + s.durationMs, 0) + (currentPoints ? strokeDurationMs(currentPoints) : 0);
  const limitReached = done.length >= MAX_STROKES || totalMs >= MAX_DRAW_MS;
  const keepDisabled = saving || currentPoints !== null || !doneMeaningful;

  const currentPolygons = currentPoints
    ? strokeToPolygons(currentPoints, snapshot.currentStartLoad).polygons
    : [];
  const previewMark =
    meaningful && allPoints.length > 0
      ? buildHandMark(allPoints, {
          startLoads: [...done.map((s) => s.startLoad), ...(currentPoints ? [snapshot.currentStartLoad] : [])],
        })
      : null;

  const tooSmall = done.length > 0 && currentPoints === null && !doneMeaningful;
  const hint = saveNote !== null
    ? saveNote
    : limitReached
      ? "that's enough ink."
      : tooSmall
        ? "draw a little larger to use this mark."
        : done.length === 0 && currentPoints === null
          ? "draw something to use this mark."
          : "";

  return (
    <div className="flex flex-col gap-3">
      <style>{PAD_CSS}</style>
      <div
        ref={surfaceRef}
        data-testid="hand-mark-pad"
        role="application"
        aria-label="drawing pad. arrow keys move the nib, space lays ink, enter lifts the stroke."
        tabIndex={0}
        data-drawer-no-drag=""
        className="relative aspect-3/1 w-full cursor-crosshair touch-none overflow-hidden rounded-xs border border-rule bg-paper-raised bg-texture-paper select-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onKeyDown={handlePadKeyDown}
        onFocus={() => setPadFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setPadFocused(false);
          }
        }}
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
          {padFocused || nibPos !== null ? (
            <circle
              cx={nibPos?.x ?? MARK_WIDTH / 2}
              cy={nibPos?.y ?? MARK_HEIGHT / 2}
              r={4}
              fill="none"
              strokeWidth={1.5}
              className="stroke-ink"
              aria-hidden="true"
            />
          ) : null}
        </svg>
        {/* UXME-24: a quiet ghost names the empty pad; UXME-28: the
            inkwell carries its micro label beside the dot. */}
        {done.length === 0 && currentPoints === null && !initial ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-start justify-center pt-4"
          >
            <span className="font-serif italic text-ink-faint">draw here</span>
          </div>
        ) : null}
        <div className="absolute right-4 bottom-4 flex items-center gap-3">
          <span
            aria-hidden="true"
            className="pointer-events-none font-mono text-micro text-ink-faint"
          >
            inkwell
          </span>
          <IconButton
            variant="secondary"
            className="rounded-full"
            aria-label="dip the nib"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={dip}
          >
            <span className="size-2.5 rounded-full bg-ink" aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      {/* UXME-26: the colophon-size preview sits directly under the
          pad, inside the visible drawer area, not below the fold. */}
      <div className="flex h-12 items-center justify-center">
        {previewMark && previewMark.strokes.length > 0 ? (
          <HandMarkView
            mark={{ id: "preview", createdAt: "", ...previewMark }}
            penName={penName}
            size="colophon"
          />
        ) : null}
      </div>

      {/* The hint row renders only while a hint speaks (audit H1):
          no permanently reserved empty band under the pad. */}
      {hint !== "" ? (
        <div aria-live="polite" className="flex items-center">
          <Text variant="meta" className="text-ink-faint">
            {hint}
          </Text>
        </div>
      ) : null}

      <div className="flex flex-col gap-1">
        <div className="flex items-end gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <label htmlFor={initialsId} className="font-mono text-meta text-ink-soft">
              type your initials
            </label>
            <Input
              id={initialsId}
              value={initials}
              onValueChange={(value) => {
                const next = value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
                setInitials(next);
                setInitialsHint(null);
                if (next !== "") {
                  applyInitials(next, false);
                }
              }}
              placeholder="mj"
              maxLength={3}
              autoComplete="off"
              aria-describedby={initialsHint !== null ? `${initialsId}-hint` : undefined}
            />
          </div>
          <Button variant="secondary" size="md" glyph="pencil" disabled={currentPoints !== null} onClick={makeFromInitials}>
            make a mark
          </Button>
        </div>
        {initialsHint !== null ? (
          <Text id={`${initialsId}-hint`} variant="meta" className="text-danger" role="alert">
            {initialsHint}
          </Text>
        ) : null}
      </div>

      {/* One action row (audit H2): quiet actions left, the primary
          save right on the same line, never orphaned below. */}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="muted" size="sm" glyph="x" onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button variant="muted" size="sm" glyph="undo" disabled={currentPoints !== null || done.length === 0} onClick={undo}>
          undo stroke
        </Button>
        <Button variant="muted" size="sm" glyph="undo" disabled={currentPoints === null && done.length === 0} onClick={startOver}>
          start over
        </Button>
        <Button variant="primary" size="sm" glyph="check" className="ml-auto" disabled={keepDisabled} onClick={keep}>
          use this mark
        </Button>
      </div>
    </div>
  );
}
