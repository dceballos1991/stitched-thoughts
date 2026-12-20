"use client";

// Word garden: a quiet page to write in. Type anything; the margins grow
// ink plants from the typing itself — word length, punctuation, line
// breaks — and buds open when the writer pauses. Words and garden rest
// in this browser's local storage. The session timer and word count
// roll quietly beside the controls (W12).
import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  Button,
  Glyph,
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
  Text,
  Textarea,
  useSoundOptional,
  useToast,
} from "@/ui";
import { useGardenSound } from "./garden-sound";
import {
  drawDriftSeeds,
  drawPlant,
  drawVinePlan,
  growthOf,
  lookById,
  lookIdOf,
  placePlant,
  plantBase,
  plantIsAnimating,
  rawGrowthOf,
  ROW_CAP_DARK,
  ROW_CAP_LIGHT,
  type DriftSeed,
  type GardenGeom,
  type GardenPalette,
} from "./draw";
import {
  createGardenRenderer,
  type GardenRenderer,
  type ScenePlant,
} from "./gl/renderer";
import { speciesForWord } from "./grow/p8-border";
import { drawWeavePlan, type WeaveLayout } from "./grow/weave";
import { planVines } from "./grow/vines";
import { readGardenFonts, readGardenPalette } from "./palette";
import {
  paletteForFormat,
  plateFileName,
  renderPlateBlobs,
  type PlateFormatId,
} from "./postcard";
import {
  formatGardenTimer,
  gardenTimerActivity,
  gardenTimerElapsed,
  newGardenTimer,
} from "./garden-timer";
import { GardenClock } from "./garden-clock";
import { footRootX, marginRootFracX } from "./placement";
import { GrowthScheduler, growthCapForWidth, WitherScheduler, witherCapForWidth } from "./scheduler";
import {
  GARDEN_BOTTOM_DENSE,
  GARDEN_GROUND_DENSE,
  cleanWordKey,
  firstLineAt,
  isStarterPlant,
  isWithering,
  growDurationMs,
  growStepFor,
  mulberry32,
  nearestGrowPlant,
  narrowClusterSide,
  narrowKind,
  narrowMarginOpen,
  plantForNewline,
  plantForPunct,
  plantForWord,
  plantsForParagraphGap,
  plantsForPaste,
  sanitizePlants,
  partitionPlantsBySurvival,
  seedFromString,
  starterPlants,
  survivingPlantsForStorage,
  witherFinished,
  wordCountsInText,
  type Plant,
  type PlantSide,
  type PlantSpec,
} from "./plants";

const STORAGE_KEY = "st-garden";
const PAUSE_OPEN_MS = 1050;
/** Growth queue depth before coalescing sheds the oldest low-value sprouts. */
const GROWTH_QUEUE_PHONE = 20;
const GROWTH_QUEUE_DESKTOP = 30;

/** Coalescing survival by kind: blooms and buds outrank plain sprouts. */
function sproutPriorityFor(kind: Plant["kind"]): number {
  if (kind === "flower" || kind === "bud") {
    return 3;
  }
  if (kind === "seedhead" || kind === "stone" || kind === "pebbles") {
    return 2;
  }
  return 1;
}

/** Bake signature: everything that would move settled ink on the sheet. */
function bakeSigFor(geom: GardenGeom, dpr: number): string {
  return `${geom.w}|${geom.textLeft}|${geom.textRight}|${geom.textTop}|${geom.lh}|${dpr}`;
}

/** Resize a bake canvas keeping its settled ink (sheet grew a line). */
function ensureBakeCanvasSize(canvas: HTMLCanvasElement, w: number, h: number): void {
  if (canvas.width === w && canvas.height === h) {
    return;
  }
  if (canvas.width === 0 || canvas.height === 0) {
    canvas.width = w;
    canvas.height = h;
    return;
  }
  const copy = document.createElement("canvas");
  copy.width = canvas.width;
  copy.height = canvas.height;
  copy.getContext("2d")?.drawImage(canvas, 0, 0);
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d")?.drawImage(copy, 0, 0);
}
/** Below this width the ground band carries the newest growth. */
const NARROW_SHEET_CSS_PX = 640;

type CaretLine = { line: number; frac: number; lh: number; bottom: number };

/**
 * Perf counters for the wave-8 harness (garden-perf): how many plants
 * are mid-growth, how long the scheduler queue runs, and word-to-visible
 * lags. Read live off `window.__gardenPerf`; kept permanently because
 * the numbers are the regression test for fast typing.
 */
export type GardenPerfStats = {
  animating: number;
  maxAnimating: number;
  /** plants mid-wither right now (garden-wither harness) */
  withering: number;
  maxWithering: number;
  queueLength: number;
  plants: number;
  lagSamples: number[];
  drawMsMax: number;
  inputMsMax: number;
  weaveMsMax: number;
  vineChunkMsMax: number;
  bakeSliceMsMax: number;
  layoutMsMax: number;
  /** Per-frame growth advance of animating plants (garden-look harness):
   *  samples counted, frames spent stalled (segment running, growth
   *  unmoved), backward steps (growth went down), and the largest
   *  single-frame growth jump seen. */
  growthSamples: number;
  growthStallFrames: number;
  growthBackwardSteps: number;
  growthStepMax: number;
  growthStepSum: number;
};

const subscribeNoop = () => () => {};

function wordBefore(text: string, caret: number): string {
  const before = text.slice(0, Math.max(0, caret - 1));
  const parts = before.split(/\s+/);
  return parts[parts.length - 1] ?? "";
}

export function Garden() {
  const toast = useToast();
  const sound = useSoundOptional();
  const gardenSound = useGardenSound();

  const [text, setText] = useState("");
  const [plants, setPlants] = useState<Plant[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  // Colour scheme for the glyph-row ink cap (garden-gl): light paper
  // caps plant ink behind glyphs at ROW_CAP_LIGHT, dark at ROW_CAP_DARK.
  const darkSchemeRef = useRef(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  // Web Share differs per browser; the server snapshot stays silent.
  const canShare = useSyncExternalStore(
    subscribeNoop,
    () => typeof navigator !== "undefined" && "share" in navigator,
    () => false,
  );

  const sheetRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const groundBandRef = useRef<HTMLDivElement | null>(null);
  const groundCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const groundOverlayRef = useRef<HTMLCanvasElement | null>(null);
  // Plant renderers (garden-gl): WebGL2 geometry when available, the
  // Canvas2D brush otherwise. Created lazily on first draw so the GL
  // context claims the canvas before any 2D context is taken.
  const rendererRef = useRef<GardenRenderer | null>(null);
  const groundRendererRef = useRef<GardenRenderer | null>(null);
  const mirrorRef = useRef<HTMLDivElement | null>(null);
  const plantsRef = useRef<Plant[]>([]);
  const textRef = useRef("");
  const reducedRef = useRef(false);
  const paletteRef = useRef<GardenPalette | null>(null);
  const rafRef = useRef<number | null>(null);
  const pauseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [plateFormat, setPlateFormat] = useState<PlateFormatId>("feed");
  const timerRef = useRef(newGardenTimer());
  const firstLineIndexRef = useRef(0);
  const driftRef = useRef<DriftSeed[]>([]);
  const lastReleaseRef = useRef(new Map<string, number>());
  // Weave layers measure the text from the mirror, cached per text and
  // width; the caret line guards their clear zone. ?weave=off turns
  // the layers off (comparison views, and the export with them).
  const weaveOffRef = useRef(
    typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("weave") === "off",
  );
  // ?tendrils=off turns only the climber layer off (comparison views)
  const tendrilsOffRef = useRef(
    typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("tendrils") === "off",
  );
  // ?vines=off turns only the long-vine layer off (comparison views)
  const vinesOffRef = useRef(
    typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("vines") === "off",
  );
  // Settled-plant bake (garden-v2): fully grown, fully mature plants
  // far along in a long session are rendered once into a static canvas
  // instead of costing a draw per frame; young and maturing plants
  // always draw live on top. Invalidated by any text or plant change.
  const bakeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bakeIdsRef = useRef<Set<string>>(new Set());
  const bakeValidRef = useRef(false);
  // Animation pauses when the tab is hidden or the sheet is off-screen.
  const pausedRef = useRef(false);
  const sheetVisibleRef = useRef(true);
  const layoutCacheRef = useRef<{
    text: string;
    width: number;
    left: number;
    lh: number;
    layout: WeaveLayout;
  } | null>(null);
  const perfStatsRef = useRef<GardenPerfStats>({
    animating: 0,
    maxAnimating: 0,
    withering: 0,
    maxWithering: 0,
    queueLength: 0,
    plants: 0,
    lagSamples: [],
    drawMsMax: 0,
    inputMsMax: 0,
    weaveMsMax: 0,
    vineChunkMsMax: 0,
    bakeSliceMsMax: 0,
    layoutMsMax: 0,
    growthSamples: 0,
    growthStallFrames: 0,
    growthBackwardSteps: 0,
    growthStepMax: 0,
    growthStepSum: 0,
  });
  const prevGrowthRef = useRef(new Map<string, number>());
  // Word-earned plants awaiting their first visible growth, for the
  // word-to-plant lag counters above.
  const pendingVisibleRef = useRef(new Map<string, { at: number; plant: Plant }>());
  // Growth scheduler (wave 8): typing enqueues SPROUT/GROW events into
  // refs only — no React state per keystroke for garden growth.
  const schedulerRef = useRef<GrowthScheduler | null>(null);
  const witherSchedulerRef = useRef<WitherScheduler | null>(null);
  const plantsVersionRef = useRef(0);
  const bakeSigRef = useRef<string | null>(null);
  const wakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const layoutIdleRef = useRef(false);
  const orderedCacheRef = useRef<{ key: string; ordered: Plant[] } | null>(null);
  const lhCacheRef = useRef<{ width: number; lh: number } | null>(null);
  const weaveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const weaveKeyRef = useRef<string | null>(null);
  const vineKeyRef = useRef<string | null>(null);
  const vineIdleRef = useRef(false);
  const vineCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const weaveIdleRef = useRef(false);
  const layoutVersionRef = useRef(0);
  const bakeTaskRef = useRef(false);
  const bakeCursorRef = useRef<{ index: number; ids: Set<string> } | null>(null);
  const lastBakeMaintainRef = useRef(0);

  useEffect(() => {
    (window as unknown as { __gardenPerf?: GardenPerfStats }).__gardenPerf =
      perfStatsRef.current;
    return () => {
      delete (window as unknown as { __gardenPerf?: GardenPerfStats }).__gardenPerf;
    };
  }, []);

  useEffect(() => {
    return () => {
      rendererRef.current?.destroy();
      groundRendererRef.current?.destroy();
      rendererRef.current = null;
      groundRendererRef.current = null;
    };
  }, []);

  /** The plant renderer for a canvas, created once (GL context first). */
  const ensureRenderer = useCallback((canvas: HTMLCanvasElement, isGround: boolean) => {
    const ref = isGround ? groundRendererRef : rendererRef;
    if (ref.current !== null) {
      return ref.current;
    }
    const renderer = createGardenRenderer(canvas);
    ref.current = renderer;
    if (renderer.kind === "webgl2") {
      canvas.addEventListener("webglcontextlost", (event) => {
        event.preventDefault();
        renderer.handleContextLost?.();
      });
      canvas.addEventListener("webglcontextrestored", () => {
        renderer.handleContextRestored?.();
      });
    }
    return renderer;
  }, []);

  /** Debounced quiet persist (this device only), shared by typing and growth. */
  const saveSoon = useCallback(() => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            text: textRef.current,
            // garden-wither: storage holds only plants the text still
            // holds — a withering plant never resurrects on reload
            plants: survivingPlantsForStorage(plantsRef.current, textRef.current).map((plant) => ({
              ...plant,
              bornAt: 0,
              openedAt: plant.openedAt === null ? null : 0,
            })),
          }),
        );
      } catch {
        /* storage unavailable: the garden still grows for this visit */
      }
    }, 350);
  }, []);

  /** Yield heavy garden bookkeeping to idle time so typing never waits on it. */
  const scheduleIdle = useCallback((task: () => void) => {
    const ric = (
      window as unknown as {
        requestIdleCallback?: (
          callback: () => void,
          options?: { timeout: number },
        ) => number;
      }
    ).requestIdleCallback;
    if (typeof ric === "function") {
      ric.call(window, () => task(), { timeout: 800 });
    } else {
      setTimeout(task, 24);
    }
  }, []);
  const caretLineRef = useRef<number | null>(null);

  const words = text.trim() === "" ? 0 : text.trim().split(/\s+/).length;

  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      return;
    }
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      darkSchemeRef.current = query.matches;
    };
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  // Reduced motion: plants simply appear, buds already open, digits still.
  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      return;
    }
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => {
      reducedRef.current = query.matches;
      setReducedMotion(query.matches);
    };
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  // The session clock ticks twice a second; the pure timer decides what
  // counts, so a long idle rest never advances the dial.
  useEffect(() => {
    const tick = () => setElapsedMs(gardenTimerElapsed(timerRef.current, Date.now()));
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, []);

  // Persist quietly on this device only, debounced. Growth completions
  // also call saveSoon directly, so scheduler-only changes persist too.
  useEffect(() => {
    if (ready) {
      saveSoon();
    }
  }, [ready, plants, text, saveSoon]);

  /**
   * Word and line boxes for the weave planner, measured on the mirror
   * (one span per word, same font and wrap as the textarea). Cached:
   * the text only changes while typing, and the width only on resize.
   */
  const measureWeaveLayout = useCallback(
    (
      value: string,
      sheetRect: DOMRect,
      textLeft: number,
      textRight: number,
      textTop: number,
      lh: number,
    ): WeaveLayout | null => {
      const mirror = mirrorRef.current;
      if (mirror === null) {
        return null;
      }
      const cache = layoutCacheRef.current;
      if (
        cache !== null &&
        cache.text === value &&
        cache.width === sheetRect.width &&
        cache.left === textLeft &&
        cache.lh === lh
      ) {
        return cache.layout;
      }
      const layoutStart = performance.now();
      mirror.textContent = "";
      const spans: HTMLSpanElement[] = [];
      for (const segment of value.split(/(\s+)/)) {
        if (segment === "") {
          continue;
        }
        if (segment.trim() === "") {
          mirror.appendChild(document.createTextNode(segment));
        } else {
          const span = document.createElement("span");
          span.textContent = segment;
          mirror.appendChild(span);
          spans.push(span);
        }
      }
      const mirrorRect = mirror.getBoundingClientRect();
      const byLine = new Map<number, WeaveLayout["lines"][number]["words"]>();
      let maxLine = -1;
      spans.forEach((span, i) => {
        const rect = span.getBoundingClientRect();
        const line = Math.max(0, Math.round((rect.top - mirrorRect.top) / lh));
        const words = byLine.get(line) ?? [];
        words.push({
          word: span.textContent ?? "",
          index: i,
          x0: rect.left - sheetRect.left,
          x1: rect.right - sheetRect.left,
        });
        byLine.set(line, words);
        maxLine = Math.max(maxLine, line);
      });
      const lines: WeaveLayout["lines"] = [];
      for (let i = 0; i <= maxLine; i += 1) {
        const words = byLine.get(i) ?? [];
        lines.push({
          index: i,
          top: textTop + i * lh,
          words,
          blank: words.length === 0,
          paragraphLast: false,
        });
      }
      lines.forEach((line, i) => {
        const next = lines[i + 1];
        line.paragraphLast = next === undefined || next.blank;
      });
      const layout: WeaveLayout = {
        lines,
        textLeft,
        textRight,
        lh,
        unit: 1,
        sheetLeft: 0,
        sheetRight: sheetRect.width,
      };
      layoutCacheRef.current = { text: value, width: sheetRect.width, left: textLeft, lh, layout };
      layoutVersionRef.current += 1;
      const layoutMs = performance.now() - layoutStart;
      if (layoutMs > perfStatsRef.current.layoutMsMax) {
        perfStatsRef.current.layoutMsMax = layoutMs;
      }
      return layout;
    },
    [],
  );

  /** Sheet geometry for the live canvas (and the settled bake). */
  const sheetGeom = useCallback((sheetRect: DOMRect): GardenGeom => {
    const area = document.getElementById("garden-write");
    if (area !== null) {
      const areaRect = area.getBoundingClientRect();
      let lineHeight =
        lhCacheRef.current?.width === sheetRect.width ? lhCacheRef.current.lh : 0;
      if (lineHeight <= 0) {
        lineHeight = Number.parseFloat(getComputedStyle(area).lineHeight) || 29.6;
        lhCacheRef.current = { width: sheetRect.width, lh: lineHeight };
      }
      return {
        w: sheetRect.width,
        h: sheetRect.height,
        textLeft: areaRect.left - sheetRect.left,
        textRight: areaRect.right - sheetRect.left,
        textTop: areaRect.top - sheetRect.top,
        textBottom: areaRect.bottom - sheetRect.top,
        lh: lineHeight,
        unit: 1,
        topPad: 26,
        tall: true,
        rowCap: darkSchemeRef.current ? ROW_CAP_DARK : ROW_CAP_LIGHT,
      };
    }
    return {
      w: sheetRect.width,
      h: sheetRect.height,
      textLeft: sheetRect.width * 0.3,
      textRight: sheetRect.width * 0.7,
      textTop: 40,
      lh: 29.6,
      unit: 1,
      tall: true,
      rowCap: darkSchemeRef.current ? ROW_CAP_DARK : ROW_CAP_LIGHT,
    };
  }, []);

  const plantLookup = useCallback(
    (plantId: string): Plant | undefined =>
      plantsRef.current.find((plant) => plant.id === plantId),
    [],
  );

  /** Back-first paint order, cached per plant-set version and sliver state. */
  const orderedForGeom = useCallback((geom: GardenGeom): Plant[] => {
    const key = `${plantsVersionRef.current}|${geom.textLeft < 18}|${geom.w - geom.textRight < 18}`;
    const hit = orderedCacheRef.current;
    if (hit !== null && hit.key === key) {
      return hit.ordered;
    }
    const footRank = (plant: Plant): number => {
      const sliver =
        (plant.side === "left" && geom.textLeft < 18) ||
        (plant.side === "right" && geom.w - geom.textRight < 18);
      return plant.side === "bottom" || plant.side === "ground" || sliver
        ? 2 - (plant.seed % 3)
        : 3;
    };
    const ordered = [...plantsRef.current].sort((a, b) => footRank(a) - footRank(b));
    orderedCacheRef.current = { key, ordered };
    return ordered;
  }, []);

  /**
   * Lift one baked plant out of the settled layer so it can grow or
   * breathe live again: clear its ink (and neighbours', restored by
   * repainting the baked plants that intersect the clearing).
   */
  const repairBakeAround = useCallback(
    (plant: Plant) => {
      const bakeCanvas = bakeCanvasRef.current;
      if (
        !bakeValidRef.current ||
        bakeCanvas === null ||
        !bakeIdsRef.current.has(plant.id)
      ) {
        return;
      }
      const sheet = sheetRef.current;
      if (sheet === null) {
        return;
      }
      const sheetRect = sheet.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (
        bakeCanvas.width !== Math.round(sheetRect.width * dpr) ||
        bakeCanvas.height !== Math.round(sheetRect.height * dpr)
      ) {
        return;
      }
      const ctx = bakeCanvas.getContext("2d");
      if (ctx === null) {
        return;
      }
      if (paletteRef.current === null) {
        paletteRef.current = readGardenPalette();
      }
      const palette = paletteRef.current;
      const geom = sheetGeom(sheetRect);
      const base = plantBase(plant, geom);
      // Tall plants reach ~4x higher: the cleared box must cover the
      // whole plant or its top leaves ghost in the bake while it regrows.
      const r = 300 * geom.unit * plant.tier + 60;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(base.x - r, base.y - r * 1.4, r * 2, r * 2.4);
      bakeIdsRef.current.delete(plant.id);
      for (const other of plantsRef.current) {
        if (other.id === plant.id || !bakeIdsRef.current.has(other.id)) {
          continue;
        }
        const otherBase = plantBase(other, geom);
        const otherR = 300 * geom.unit * other.tier + 60;
        const intersects =
          Math.abs(otherBase.x - base.x) < r + otherR &&
          otherBase.y > base.y - r * 1.4 - otherR &&
          otherBase.y < base.y + r + otherR;
        if (intersects) {
          drawPlant(ctx, palette, other, geom, Number.MAX_SAFE_INTEGER, false);
        }
      }
    },
    [sheetGeom],
  );

  const getScheduler = useCallback((): GrowthScheduler => {
    let scheduler = schedulerRef.current;
    if (scheduler === null) {
      scheduler = new GrowthScheduler({
        maxConcurrent: 3,
        maxQueue: GROWTH_QUEUE_PHONE,
      });
      scheduler.onSproutStart = (plant) => {
        gardenSound.onPlantsPlanted([plant]);
      };
      scheduler.onGrowStart = (plant, event) => {
        if (event.bloom === true) {
          gardenSound.onBudsOpened([plant]);
        } else {
          gardenSound.onGrow(plant);
        }
        if (bakeIdsRef.current.has(plant.id)) {
          repairBakeAround(plant);
        }
      };
      scheduler.onDrop = (plantId) => {
        plantsRef.current = plantsRef.current.filter((plant) => plant.id !== plantId);
        pendingVisibleRef.current.delete(plantId);
        plantsVersionRef.current += 1;
      };
      scheduler.onPlantGrown = () => saveSoon();
      schedulerRef.current = scheduler;
    }
    return scheduler;
  }, [gardenSound, repairBakeAround, saveSoon]);

  const getWitherScheduler = useCallback((): WitherScheduler => {
    let scheduler = witherSchedulerRef.current;
    if (scheduler === null) {
      scheduler = new WitherScheduler({ maxConcurrent: 4 });
      witherSchedulerRef.current = scheduler;
    }
    return scheduler;
  }, []);

  /** Advance growth segments; cap and queue depth follow the sheet width. */
  const tickScheduler = useCallback(
    (now: number) => {
      const scheduler = getScheduler();
      const width = sheetRef.current?.clientWidth ?? 1024;
      scheduler.setCap(growthCapForWidth(width));
      scheduler.setMaxQueue(
        width < NARROW_SHEET_CSS_PX ? GROWTH_QUEUE_PHONE : GROWTH_QUEUE_DESKTOP,
      );
      scheduler.setReducedMotion(reducedRef.current);
      scheduler.tick(now, plantLookup);
      perfStatsRef.current.queueLength = scheduler.queueLength;
      // Withers tick beside growth: droop slots follow the same width
      // cap, and the withering counters feed the perf harness.
      const witherScheduler = getWitherScheduler();
      witherScheduler.setCap(witherCapForWidth(width));
      witherScheduler.setReducedMotion(reducedRef.current);
      witherScheduler.tick(now, plantLookup);
      let withering = 0;
      for (const plant of plantsRef.current) {
        if (isWithering(plant)) {
          withering += 1;
        }
      }
      perfStatsRef.current.withering = withering;
      if (withering > perfStatsRef.current.maxWithering) {
        perfStatsRef.current.maxWithering = withering;
      }
    },
    [getScheduler, getWitherScheduler, plantLookup],
  );

  /** Remove plants whose wither fade has run out (garden-wither). */
  const sweepWithered = useCallback(
    (now: number) => {
      let changed = false;
      const kept: Plant[] = [];
      for (const plant of plantsRef.current) {
        if (witherFinished(plant, now)) {
          changed = true;
          pendingVisibleRef.current.delete(plant.id);
          bakeIdsRef.current.delete(plant.id);
          witherSchedulerRef.current?.drop(plant.id);
        } else {
          kept.push(plant);
        }
      }
      if (changed) {
        plantsRef.current = kept;
        plantsVersionRef.current += 1;
        saveSoon();
      }
    },
    [saveSoon],
  );

  /** Settled enough for the static bake: grown, matured, nothing pending. */
  const settledForBake = useCallback(
    (plant: Plant, now: number, scheduler: GrowthScheduler): boolean => {
      if (isWithering(plant)) {
        return false;
      }
      if (scheduler.hasPendingFor(plant.id)) {
        return false;
      }
      if (growthOf(plant, Number.MAX_SAFE_INTEGER) < 0.999) {
        return false;
      }
      return plant.bornAt <= 0 || now - plant.bornAt > growDurationMs(plant) + 60_000;
    },
    [],
  );

  // The chunked bake rebuild lives below drawNow (it refreshes through
  // it); queue/invalidate only poke it through this ref.
  const bakeStepRef = useRef<(() => void) | null>(null);
  const queueBakeRebuild = useCallback(() => {
    // The GL renderer batches settled plants for free; the bake only
    // serves the Canvas2D fallback.
    if (rendererRef.current?.kind === "webgl2") {
      return;
    }
    if (bakeTaskRef.current) {
      return;
    }
    bakeTaskRef.current = true;
    bakeCursorRef.current = null;
    scheduleIdle(() => bakeStepRef.current?.());
  }, [scheduleIdle]);

  /** Retire the bake (theme, resize, fresh sheet); it rebuilds on idle. */
  const invalidateBake = useCallback(() => {
    bakeValidRef.current = false;
    bakeIdsRef.current.clear();
    bakeSigRef.current = null;
    bakeTaskRef.current = false;
    queueBakeRebuild();
  }, [queueBakeRebuild]);

  /**
   * Idle bake upkeep (about once a second): grow the bake canvas with
   * the sheet, evict baked plants near the caret so they breathe live,
   * and fold newly settled far plants into the static layer. Bounded
   * by an 8 ms deadline slice.
   */
  const maintainBake = useCallback(
    (now: number, geom: GardenGeom, targetW: number, targetH: number, dpr: number) => {
      if (!bakeValidRef.current || now - lastBakeMaintainRef.current < 1000) {
        return;
      }
      lastBakeMaintainRef.current = now;
      const bakeCanvas = bakeCanvasRef.current;
      if (bakeCanvas === null || bakeSigRef.current !== bakeSigFor(geom, dpr)) {
        return;
      }
      ensureBakeCanvasSize(bakeCanvas, targetW, targetH);
      const ctx = bakeCanvas.getContext("2d");
      if (ctx === null) {
        return;
      }
      if (paletteRef.current === null) {
        paletteRef.current = readGardenPalette();
      }
      const palette = paletteRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const scheduler = getScheduler();
      const caret = caretLineRef.current;
      const deadline = performance.now() + 8;
      if (caret !== null) {
        const byId = new Map(plantsRef.current.map((plant) => [plant.id, plant]));
        let repairs = 0;
        for (const id of [...bakeIdsRef.current]) {
          const plant = byId.get(id);
          if (plant !== undefined && Math.abs(plant.line - caret) <= 8) {
            repairBakeAround(plant);
            repairs += 1;
            if (repairs >= 3 || performance.now() > deadline) {
              break;
            }
          }
        }
      }
      const narrow = geom.w < NARROW_SHEET_CSS_PX;
      for (const plant of plantsRef.current) {
        if (performance.now() > deadline) {
          break;
        }
        if (bakeIdsRef.current.has(plant.id)) {
          continue;
        }
        if (narrow && plant.side === "ground") {
          continue;
        }
        if (caret !== null && Math.abs(plant.line - caret) <= 8) {
          continue;
        }
        if (!settledForBake(plant, now, scheduler)) {
          continue;
        }
        drawPlant(ctx, palette, plant, geom, Number.MAX_SAFE_INTEGER, false);
        bakeIdsRef.current.add(plant.id);
      }
    },
    [getScheduler, repairBakeAround, settledForBake],
  );

  /**
   * Long vines ride their own static cache (wave 8): their sway is a
   * few pixels at most, and rotated blits of tall vine bitmaps cost
   * more software raster than everything else combined. One vine per
   * idle slice keeps any single task small; the cached strips blit
   * axis-aligned each frame. Keyed by layout version and word bucket.
   */
  const scheduleVineChunks = useCallback(
    (palette: GardenPalette, layout: WeaveLayout, targetW: number, targetH: number, dpr: number) => {
      if (vinesOffRef.current || vineIdleRef.current) {
        return;
      }
      const vkey = `${layoutVersionRef.current}|${Math.floor(textRef.current.length / 90)}|${palette.ink}|${targetW}|${targetH}`;
      if (vineKeyRef.current === vkey) {
        return;
      }
      const vines = planVines(layout);
      if (vines.length === 0) {
        // No vines left (cleared sheet, deleted words): drop the cache so
        // the blit draws nothing, instead of the last vines forever.
        vineCanvasRef.current = null;
        vineKeyRef.current = vkey;
        return;
      }
      // Build into a fresh canvas and swap it in when every vine is
      // drawn: the old strips keep showing meanwhile (no flicker) and
      // nothing is ever painted over stale ink (which darkened vines).
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      vineIdleRef.current = true;
      const words =
        textRef.current.trim() === "" ? 0 : textRef.current.trim().split(/\s+/).length;
      let index = 0;
      const step = () => {
        const c = canvas;
        const wctx = c.getContext("2d");
        if (wctx === null) {
          vineIdleRef.current = false;
          return;
        }
        wctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const vineStart = performance.now();
        drawVinePlan(wctx, palette, layout, words, Number.MAX_SAFE_INTEGER, {
          onlyVine: index,
        });
        const vineMs = performance.now() - vineStart;
        if (vineMs > perfStatsRef.current.vineChunkMsMax) {
          perfStatsRef.current.vineChunkMsMax = vineMs;
        }
        index += 1;
        if (index < vines.length) {
          scheduleIdle(step);
        } else {
          vineIdleRef.current = false;
          vineCanvasRef.current = canvas;
          vineKeyRef.current = vkey;
        }
      };
      scheduleIdle(step);
    },
    [scheduleIdle],
  );

  /**
   * Weave layers are static per (layout, caret line, palette): paint
   * them once into a sheet-sized canvas and blit the visible band
   * each frame. A stale key blits the old canvas and rebuilds on
   * idle, so fast typing never waits on a weave repaint.
   */
  const drawWeaveCached = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      palette: GardenPalette,
      layout: WeaveLayout,
      targetW: number,
      targetH: number,
      dpr: number,
      visibleTop: number,
      visibleBottom: number,
    ) => {
      if (targetW <= 0 || targetH <= 0 || targetH > 12000 || targetW > 8000) {
        drawWeavePlan(ctx, palette, layout, caretLineRef.current, {
          instant: reducedRef.current,
          tendrils: !tendrilsOffRef.current,
          cullTop: visibleTop,
          cullBottom: visibleBottom,
        });
        return;
      }
      const blit = (canvas: HTMLCanvasElement) => {
        if (canvas.width !== targetW) {
          return;
        }
        const hCss = canvas.height / dpr;
        const top = Math.max(0, visibleTop);
        const bottom = Math.min(hCss, visibleBottom);
        if (bottom > top) {
          ctx.drawImage(
            canvas,
            0,
            top * dpr,
            targetW,
            (bottom - top) * dpr,
            0,
            top,
            targetW / dpr,
            bottom - top,
          );
        }
      };
      const blitVineStrips = () => {
        if (vinesOffRef.current) {
          return;
        }
        const vineCanvas = vineCanvasRef.current;
        if (vineCanvas === null || vineCanvas.width !== targetW) {
          return;
        }
        const hCss = vineCanvas.height / dpr;
        const top = Math.max(0, visibleTop);
        const bottom = Math.min(hCss, visibleBottom);
        if (bottom <= top) {
          return;
        }
        const bandH = (bottom - top) * dpr;
        const leftW = Math.min(targetW, Math.round((layout.textLeft + 30) * dpr));
        if (leftW > 0) {
          ctx.drawImage(vineCanvas, 0, top * dpr, leftW, bandH, 0, top, leftW / dpr, bottom - top);
        }
        const rightX = Math.max(0, Math.round((layout.textRight - 30) * dpr));
        const rightW = targetW - rightX;
        if (rightW > 0) {
          ctx.drawImage(
            vineCanvas,
            rightX,
            top * dpr,
            rightW,
            bandH,
            rightX / dpr,
            top,
            rightW / dpr,
            bottom - top,
          );
        }
      };
      const render = (key: string) => {
        let canvas = weaveCanvasRef.current;
        if (canvas === null) {
          canvas = document.createElement("canvas");
          weaveCanvasRef.current = canvas;
        }
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const wctx = canvas.getContext("2d");
        if (wctx === null) {
          return;
        }
        wctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        wctx.clearRect(0, 0, targetW / dpr, targetH / dpr);
        const weaveStart = performance.now();
        drawWeavePlan(wctx, palette, layout, caretLineRef.current, {
          instant: reducedRef.current,
          tendrils: !tendrilsOffRef.current,
        });
        const weaveMs = performance.now() - weaveStart;
        if (weaveMs > perfStatsRef.current.weaveMsMax) {
          perfStatsRef.current.weaveMsMax = weaveMs;
        }

        weaveKeyRef.current = key;
      };
      const key = `${layoutVersionRef.current}|${caretLineRef.current}|${palette.ink}|${reducedRef.current ? 1 : 0}|${dpr}|${targetW}`;
      const existing = weaveCanvasRef.current;
      if (existing !== null && weaveKeyRef.current === key) {
        blit(existing);
        blitVineStrips();
        scheduleVineChunks(palette, layout, targetW, targetH, dpr);
        return;
      }
      if (existing !== null && weaveKeyRef.current !== null && existing.width === targetW) {
        blit(existing);
        blitVineStrips();
        scheduleVineChunks(palette, layout, targetW, targetH, dpr);
        if (!weaveIdleRef.current) {
          weaveIdleRef.current = true;
          scheduleIdle(() => {
            weaveIdleRef.current = false;
            render(key);
          });
        }
        return;
      }
      render(key);
      const canvas = weaveCanvasRef.current;
      if (canvas !== null) {
        blit(canvas);
        blitVineStrips();
        scheduleVineChunks(palette, layout, targetW, targetH, dpr);
      }
    },
    [scheduleIdle, scheduleVineChunks],
  );

  const drawNow = useCallback((now: number) => {
    const canvas = canvasRef.current;
    const sheet = sheetRef.current;
    if (canvas === null || sheet === null) {
      return;
    }
    if (paletteRef.current === null) {
      paletteRef.current = readGardenPalette();
    }
    const palette = paletteRef.current;
    const sheetRect = sheet.getBoundingClientRect();
    const renderer = ensureRenderer(canvas, false);
    const glMode = renderer.kind === "webgl2";
    const dpr = Math.min(glMode ? 3 : 2, window.devicePixelRatio || 1);
    renderer.resize(sheetRect.width, sheetRect.height, dpr);
    const targetW = Math.round(sheetRect.width * dpr);
    const targetH = Math.round(sheetRect.height * dpr);
    // The weave, legacy stones and drift seeds paint on a 2D overlay
    // stacked over the plant surface (source-over ink: order between
    // ink layers does not change the pressed result).
    const overlay = overlayRef.current;
    if (overlay === null) {
      return;
    }
    if (overlay.width !== targetW || overlay.height !== targetH) {
      overlay.width = targetW;
      overlay.height = targetH;
    }
    const inkCtx = overlay.getContext("2d");
    if (inkCtx === null) {
      return;
    }
    const drawStart = performance.now();
    inkCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    inkCtx.clearRect(0, 0, sheetRect.width, sheetRect.height);
    // Canvas2D fallback: the settled bake blits under the live plants
    // on the same surface the renderer paints.
    const mainCtx = glMode ? null : canvas.getContext("2d");
    if (mainCtx !== null) {
      mainCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      mainCtx.clearRect(0, 0, sheetRect.width, sheetRect.height);
    }
    const area = document.getElementById("garden-write");
    const geom = sheetGeom(sheetRect);
    const at = reducedRef.current ? Number.MAX_SAFE_INTEGER : now;
    // Visible band in sheet coordinates (garden-v2 culling): plants
    // wholly outside it cost nothing this frame. The bake layer still
    // covers the whole sheet, so scrolling never finds a bare margin.
    const viewportH = window.visualViewport?.height ?? window.innerHeight;
    const visibleTop = -sheetRect.top - 350;
    const visibleBottom = -sheetRect.top + viewportH + 350;
    // Blit bands stay close to the viewport: the cached layers cover
    // the whole sheet, so a fast scroll catches up next frame.
    const blitTop = -sheetRect.top - 120;
    const blitBottom = -sheetRect.top + viewportH + 120;
    // Weave layers first, behind everything: watermark plants, then
    // tendrils in the leading and sprouts in measured empty space.
    // The canvas sits under the transparent textarea, so the writing
    // always paints over them.
    let layout: ReturnType<typeof measureWeaveLayout> = null;
    if (area !== null) {
      const cachedLayout = layoutCacheRef.current;
      if (cachedLayout === null) {
        layout = measureWeaveLayout(
          textRef.current,
          sheetRect,
          geom.textLeft,
          geom.textRight,
          geom.textTop ?? 0,
          geom.lh,
        );
      } else {
        // While typing, the weave keeps its last measured layout and
        // re-measures on idle: a full word-span measure per keystroke
        // is exactly the hitch fast typing cannot afford.
        layout = cachedLayout.layout;
        if (cachedLayout.text !== textRef.current && !layoutIdleRef.current) {
          layoutIdleRef.current = true;
          scheduleIdle(() => {
            layoutIdleRef.current = false;
            const sheetEl = sheetRef.current;
            if (sheetEl === null || document.getElementById("garden-write") === null) {
              return;
            }
            const rect = sheetEl.getBoundingClientRect();
            const nextGeom = sheetGeom(rect);
            measureWeaveLayout(
              textRef.current,
              rect,
              nextGeom.textLeft,
              nextGeom.textRight,
              nextGeom.textTop ?? 0,
              nextGeom.lh,
            );
          });
        }
      }
      if (layout !== null) {
        // Tendril and vine feet are pure from their own seeds
        // (garden-tall): the weave never consults the margin plants,
        // so planting a margin plant can never re-root a climber.
        if (!weaveOffRef.current) {
          drawWeaveCached(inkCtx, palette, layout, targetW, targetH, dpr, blitTop, blitBottom);
        }
      }
    }
    // Settled bake under the live plants: one static blit replaces
    // drawing every fully mature plant on every frame. Only the
    // visible band blits: a long session's sheet is thousands of
    // pixels tall, and copying all of it every frame is the frame
    // budget gone on pixels nobody can see.
    const bakeCanvas = bakeCanvasRef.current;
    // The bake survives typing: only a signature change (width, text
    // column, line height, pixel ratio) retires it. Sheet growth just
    // waits for idle upkeep to extend the canvas.
    if (bakeValidRef.current && bakeSigRef.current !== bakeSigFor(geom, dpr)) {
      invalidateBake();
    }
    if (!glMode && bakeValidRef.current) {
      maintainBake(now, geom, targetW, targetH, dpr);
    }
    const bakeHcss =
      bakeCanvas !== null && bakeCanvas.width === targetW ? bakeCanvas.height / dpr : 0;
    if (
      !glMode &&
      mainCtx !== null &&
      bakeValidRef.current &&
      bakeCanvas !== null &&
      bakeCanvas.width === targetW &&
      bakeIdsRef.current.size > 0
    ) {
      const visTop = Math.max(0, blitTop);
      const visBot = Math.min(sheetRect.height, bakeHcss, blitBottom);
      if (visBot > visTop) {
        mainCtx.drawImage(
          bakeCanvas,
          0,
          visTop * dpr,
          targetW,
          (visBot - visTop) * dpr,
          0,
          visTop,
          sheetRect.width,
          visBot - visTop,
        );
      }
    }
    // Long vines normally ride the weave cache above. Only the
    // ?weave=off comparison view draws them live here.
    if (!vinesOffRef.current && weaveOffRef.current && layout !== null) {
      const totalWords =
        textRef.current.trim() === "" ? 0 : textRef.current.trim().split(/\s+/).length;
      drawVinePlan(inkCtx, palette, layout, totalWords, at, {
        cullTop: visibleTop,
        cullBottom: visibleBottom,
      });
    }
    // On a narrow page the ground band canvas draws ground plants; on
    // a wide page (band hidden) they settle along the page foot here.
    const narrow = sheetRect.width < NARROW_SHEET_CSS_PX;
    const baked = bakeValidRef.current ? bakeIdsRef.current : null;
    // Foot rows paint back-first (the tall back row under the low
    // front row); margin plants paint last, over the foot corners.
    const ordered = orderedForGeom(geom);
    const scheduler = getScheduler();
    const scenePlants: ScenePlant[] = [];
    let animCount = 0;
    for (const plant of ordered) {
      // Mid-segment now (held partial stages between segments do not
      // count), or legacy continuous growth still running.
      const segmentActive =
        plant.animStartAt !== undefined &&
        plant.animDurationMs !== undefined &&
        now >= plant.animStartAt &&
        now < plant.animStartAt + plant.animDurationMs;
      const legacyActive =
        plant.animTo === undefined &&
        plant.bornAt > 0 &&
        rawGrowthOf(plant, now) > 0.001 &&
        rawGrowthOf(plant, now) < 0.999;
      if (segmentActive || legacyActive) {
        animCount += 1;
        // Growth-advance telemetry (garden-look): how far this plant's
        // growth moved since the previous frame while its segment runs.
        // Flat at-target beats (growth held while tier eases) are not
        // stalls and stay out of the samples.
        const g = growthOf(plant, now);
        const prev = prevGrowthRef.current.get(plant.id);
        const flatBeat =
          plant.animFrom !== undefined &&
          plant.animTo !== undefined &&
          Math.abs(plant.animTo - plant.animFrom) <= 0.001;
        if (prev !== undefined && !flatBeat) {
          const stats0 = perfStatsRef.current;
          const delta = g - prev;
          stats0.growthSamples += 1;
          stats0.growthStepSum += Math.abs(delta);
          if (Math.abs(delta) > 0.0005 && Math.abs(delta) > stats0.growthStepMax) {
            stats0.growthStepMax = Math.abs(delta);
          }
          if (Math.abs(delta) <= 0.0005) {
            stats0.growthStallFrames += 1;
          }
          if (delta < -0.001) {
            stats0.growthBackwardSteps += 1;
          }
        }
        prevGrowthRef.current.set(plant.id, g);
      } else if (isWithering(plant)) {
        animCount += 1;
      }
      // Last growth is kept while the plant rests between segments, so a
      // segment that starts from a different value (a shrink-back) still
      // registers as one backward step instead of a fresh start.
      if (narrow && plant.side === "ground") {
        continue;
      }
      const base = plantBase(plant, geom);
      // Tall plants root well outside the band their tips reach into.
      if (base.y < visibleTop - 650 || base.y > visibleBottom + 650) {
        continue;
      }
      // Baked plants rest in the static layer — unless their ink has
      // not reached this strip of sheet yet, or growth is pending on
      // them (the segment draws live over the settled copy briefly,
      // until idle upkeep lifts them out of the bake).
      if (
        baked !== null &&
        baked.has(plant.id) &&
        base.y <= bakeHcss + 100 &&
        !scheduler.hasPendingFor(plant.id) &&
        !isWithering(plant)
      ) {
        continue;
      }
      // Stones and pebbles keep the legacy 2D brush on the overlay;
      // every grown plant joins the renderer scene (its placement is
      // the same math the 2D brush uses).
      if (plant.kind === "stone" || plant.kind === "pebbles") {
        drawPlant(inkCtx, palette, plant, geom, at, false);
        continue;
      }
      const placed = placePlant(plant, geom, at, false);
      if (placed !== null) {
        scenePlants.push({ placement: placed, seed: plant.seed, plant });
      }
    }
    const look = lookById();
    renderer.render(scenePlants, {
      now: at,
      timeMs: now,
      motion: !reducedRef.current,
      sheetW: geom.w,
      sheetH: geom.h,
      viewTop: visibleTop,
      viewBottom: visibleBottom,
      ink: palette.ink,
      palette,
      geom,
      look,
      lookId: lookIdOf(look),
    });
    const stats = perfStatsRef.current;
    stats.animating = animCount;
    if (animCount > stats.maxAnimating) {
      stats.maxAnimating = animCount;
    }
    stats.plants = plantsRef.current.length;
    if (pendingVisibleRef.current.size > 0) {
      for (const [id, pending] of pendingVisibleRef.current) {
        if (growthOf(pending.plant, now) > 0.04) {
          stats.lagSamples.push(now - pending.at);
          if (stats.lagSamples.length > 400) {
            stats.lagSamples.shift();
          }
          pendingVisibleRef.current.delete(id);
        } else if (now - pending.at > 120_000) {
          pendingVisibleRef.current.delete(id);
        }
      }
    }
    if (!reducedRef.current) {
      drawDriftSeeds(inkCtx, palette, driftRef.current, plantsRef.current, geom, now);
    }
    const drawMs = performance.now() - drawStart;
    if (drawMs > perfStatsRef.current.drawMsMax) {
      perfStatsRef.current.drawMsMax = drawMs;
    }
  }, [
    drawWeaveCached,
    ensureRenderer,
    getScheduler,
    invalidateBake,
    maintainBake,
    measureWeaveLayout,
    orderedForGeom,
    scheduleIdle,
    sheetGeom,
  ]);

  /** The phone ground band: tall ground plants rise from the soil
   *  line through the 384px canvas, behind the text (garden-tall). */
  const drawGroundNow = useCallback((now: number) => {
    const canvas = groundCanvasRef.current;
    const band = groundBandRef.current;
    if (canvas === null || band === null || band.clientWidth === 0) {
      return;
    }
    if (paletteRef.current === null) {
      paletteRef.current = readGardenPalette();
    }
    const palette = paletteRef.current;
    // Size from the canvas itself: the band's safe-area padding is not
    // part of the drawing surface, so plants keep their true height.
    const canvasRect = canvas.getBoundingClientRect();
    const renderer = ensureRenderer(canvas, true);
    const dpr = Math.min(renderer.kind === "webgl2" ? 3 : 2, window.devicePixelRatio || 1);
    renderer.resize(canvasRect.width, canvasRect.height, dpr);
    const targetW = Math.round(canvasRect.width * dpr);
    const targetH = Math.round(canvasRect.height * dpr);
    const overlay = groundOverlayRef.current;
    if (overlay === null) {
      return;
    }
    if (overlay.width !== targetW || overlay.height !== targetH) {
      overlay.width = targetW;
      overlay.height = targetH;
    }
    const inkCtx = overlay.getContext("2d");
    if (inkCtx === null) {
      return;
    }
    inkCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    inkCtx.clearRect(0, 0, canvasRect.width, canvasRect.height);
    if (renderer.kind !== "webgl2") {
      const mainCtx = canvas.getContext("2d");
      if (mainCtx !== null) {
        mainCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        mainCtx.clearRect(0, 0, canvasRect.width, canvasRect.height);
      }
    }
    // Glyph-row cap (garden-gl): the band canvas rises behind the
    // sheet's last lines, so its text box is the sheet's, shifted by
    // the canvas top offset — band stems fade inside glyph rows and
    // keep full ink in the leading gaps and the band itself.
    const sheetEl = sheetRef.current;
    let geom: GardenGeom;
    if (sheetEl !== null) {
      const sheetRect = sheetEl.getBoundingClientRect();
      const sg = sheetGeom(sheetRect);
      const offY = canvasRect.top - sheetRect.top;
      geom = {
        ...sg,
        w: canvasRect.width,
        h: canvasRect.height,
        textTop: sg.textTop - offY,
        textBottom: sg.textBottom !== undefined ? sg.textBottom - offY : undefined,
        ground: true,
        tall: true,
      };
    } else {
      geom = {
        w: canvasRect.width,
        h: canvasRect.height,
        textLeft: canvasRect.width,
        textRight: canvasRect.width,
        textTop: 0,
        lh: 29.6,
        unit: 1,
        ground: true,
        tall: true,
      };
    }
    const at = reducedRef.current ? Number.MAX_SAFE_INTEGER : now;
    // Tall back row first, low front row over it: one composed border
    // on the band's single soil line (depth class is seed % 3).
    const groundPlants = plantsRef.current
      .filter((plant) => plant.side === "ground")
      .sort((a, b) => (a.seed % 3) - (b.seed % 3));
    const scenePlants: ScenePlant[] = [];
    for (const plant of groundPlants) {
      if (plant.kind === "stone" || plant.kind === "pebbles") {
        drawPlant(inkCtx, palette, plant, geom, at, false);
        continue;
      }
      const placed = placePlant(plant, geom, at, false);
      if (placed !== null) {
        scenePlants.push({ placement: placed, seed: plant.seed, plant });
      }
    }
    const look = lookById();
    renderer.render(scenePlants, {
      now: at,
      timeMs: now,
      motion: !reducedRef.current,
      sheetW: geom.w,
      sheetH: geom.h,
      ink: palette.ink,
      palette,
      geom,
      look,
      lookId: lookIdOf(look),
    });
    if (!reducedRef.current) {
      drawDriftSeeds(inkCtx, palette, driftRef.current, plantsRef.current, geom, now);
    }
  }, [ensureRenderer, sheetGeom]);

  /**
   * Rebuild the settled bake in idle slices (wave 8): fully grown,
   * matured, nothing-pending plants into the static layer, a few
   * milliseconds at a time, so a long session's bake never lands as
   * one long task. Young plants keep drawing live on top.
   */
  const bakeStep = useCallback(() => {
    const sliceStart = performance.now();
    const recordSlice = () => {
      const sliceMs = performance.now() - sliceStart;
      if (sliceMs > perfStatsRef.current.bakeSliceMsMax) {
        perfStatsRef.current.bakeSliceMsMax = sliceMs;
      }
    };
    if (!bakeTaskRef.current) {
      return;
    }
    const stop = () => {
      bakeTaskRef.current = false;
      bakeCursorRef.current = null;
    };
    if (typeof document === "undefined" || document.hidden) {
      stop();
      return;
    }
    const sheet = sheetRef.current;
    if (sheet === null) {
      stop();
      return;
    }
    if (paletteRef.current === null) {
      paletteRef.current = readGardenPalette();
    }
    const palette = paletteRef.current;
    const sheetRect = sheet.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(sheetRect.width * dpr);
    const targetH = Math.round(sheetRect.height * dpr);
    // A sheet grown past canvas limits simply stays live-drawn (the
    // viewport culling still bounds per-frame work).
    if (targetW <= 0 || targetH <= 0 || targetH > 12000 || targetW > 8000) {
      stop();
      return;
    }
    if (bakeCanvasRef.current === null) {
      bakeCanvasRef.current = document.createElement("canvas");
    }
    const canvas = bakeCanvasRef.current;
    const geom = sheetGeom(sheetRect);
    const sig = bakeSigFor(geom, dpr);
    let cursor = bakeCursorRef.current;
    if (cursor === null) {
      canvas.width = targetW;
      canvas.height = targetH;
      cursor = { index: 0, ids: new Set<string>() };
      bakeCursorRef.current = cursor;
      bakeSigRef.current = sig;
    } else {
      ensureBakeCanvasSize(canvas, targetW, targetH);
    }
    const ctx = canvas.getContext("2d");
    if (ctx === null) {
      stop();
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const scheduler = getScheduler();
    const now = Date.now();
    const narrow = sheetRect.width < NARROW_SHEET_CSS_PX;
    const ordered = orderedForGeom(geom);
    const deadline = performance.now() + 8;
    while (cursor.index < ordered.length) {
      if (performance.now() > deadline) {
        break;
      }
      const plant = ordered[cursor.index] as Plant;
      cursor.index += 1;
      if (narrow && plant.side === "ground") {
        continue;
      }
      if (!settledForBake(plant, now, scheduler)) {
        continue;
      }
      drawPlant(ctx, palette, plant, geom, Number.MAX_SAFE_INTEGER, false);
      cursor.ids.add(plant.id);
    }
    if (cursor.index < ordered.length) {
      recordSlice();
      scheduleIdle(() => bakeStepRef.current?.());
      return;
    }
    recordSlice();
    bakeIdsRef.current = cursor.ids;
    bakeSigRef.current = sig;
    bakeValidRef.current = true;
    stop();
    drawNow(Date.now());
    drawGroundNow(Date.now());
  }, [
    drawNow,
    drawGroundNow,
    getScheduler,
    orderedForGeom,
    scheduleIdle,
    settledForBake,
    sheetGeom,
  ]);

  useEffect(() => {
    bakeStepRef.current = bakeStep;
  }, [bakeStep]);

  /** Landed drift seeds sprout where they settled (small herb or grass). */
  const landSeeds = useCallback((now: number) => {
    if (driftRef.current.length === 0) {
      return;
    }
    const landed = driftRef.current.filter((seed) => now >= seed.bornAt + seed.duration);
    if (landed.length === 0) {
      return;
    }
    driftRef.current = driftRef.current.filter((seed) => now < seed.bornAt + seed.duration);
    const fresh: Plant[] = [];
    for (const seed of landed) {
      const source = seed.source;
      // A source that has withered (or gone) takes its seeds with it.
      const sourceNow = plantsRef.current.find((plant) => plant.id === source.id);
      if (sourceNow === undefined || isWithering(sourceNow)) {
        continue;
      }
      // A sprout belongs to its source's copy of the word: it withers
      // with the plant that dropped it.
      const occurrence = source.occurrence ?? 0;
      fresh.push({
        id: `${seed.id}-sprout`,
        kind: "grass",
        side: seed.landSide,
        line: seed.landLine,
        frac: source.frac,
        fracX: seed.landFracX,
        tier: Math.min(1.3, Math.max(0.6, source.tier * 0.85)),
        seed: seed.seed >>> 0,
        accent: false,
        bornAt: 0,
        animFrom: 0,
        animTo: 0,
        openedAt: null,
        word: source.word,
        species: seedFromString(`${source.word ?? "seed"}#drift`) % 5 < 3 ? "herb" : "grass",
        occurrence,
      });
    }
    if (fresh.length > 0) {
      plantsRef.current = [...plantsRef.current, ...fresh];
      plantsVersionRef.current += 1;
      const scheduler = getScheduler();
      for (const plant of fresh) {
        scheduler.enqueue(
          { kind: "sprout", plantId: plant.id, priority: 1, enqueuedAt: now },
          plantLookup,
        );
      }
      saveSoon();
    }
  }, [getScheduler, plantLookup, saveSoon]);

  const kick = useCallback(function kickNow() {
    // Paused while the tab is hidden or the sheet is off-screen: no
    // frames are spent on a garden nobody can see. The resume effect
    // below kicks again when the garden returns to view.
    if (pausedRef.current) {
      return;
    }
    const now = Date.now();
    if (reducedRef.current) {
      // No animation loop under reduced motion: growth applies calmly,
      // one staggered step per wake, then a still draw.
      landSeeds(now);
      tickScheduler(now);
      sweepWithered(now);
      drawNow(now);
      drawGroundNow(now);
      const wake = getScheduler().nextWakeAt(now);
      if (wake !== null && wakeTimerRef.current === null) {
        wakeTimerRef.current = setTimeout(
          () => {
            wakeTimerRef.current = null;
            kickNow();
          },
          Math.max(16, Math.min(1000, wake - now)),
        );
      }
      return;
    }
    if (rafRef.current !== null) {
      landSeeds(now);
      tickScheduler(now);
      sweepWithered(now);
      drawNow(now);
      drawGroundNow(now);
      return;
    }
    // Plant times are epoch ms (Date.now); the rAF stamp is not, so the
    // loop reads the wall clock itself. One loop drives growth ticks,
    // drift landings and both canvases.
    const step = () => {
      rafRef.current = null;
      if (pausedRef.current) {
        return;
      }
      const tickNow = Date.now();
      landSeeds(tickNow);
      tickScheduler(tickNow);
      sweepWithered(tickNow);
      drawNow(tickNow);
      drawGroundNow(tickNow);
      // Grown plants keep breathing and gusts keep passing, so the
      // loop rests only under reduced motion with nothing left to
      // grow (or while paused above). Under reduced motion the wake
      // timer in kickNow drives calm growth instead.
      const animating =
        !reducedRef.current ||
        getScheduler().hasWork() ||
        getWitherScheduler().hasWork() ||
        plantsRef.current.some((plant) => plantIsAnimating(plant, tickNow));
      if (animating && !pausedRef.current) {
        rafRef.current = requestAnimationFrame(step);
      }
    };
    rafRef.current = requestAnimationFrame(step);
  }, [drawNow, drawGroundNow, getScheduler, getWitherScheduler, landSeeds, sweepWithered, tickScheduler]);

  /**
   * Garden-wither reconcile: after every text change, plants whose
   * word no longer occurs often enough in the text wither together
   * (one rustle per batch). Baked plants lift out of the settle
   * layer first so no ghost ink lingers; a batch too large to
   * repair one by one retires the bake to rebuild on idle.
   */
  const reconcileWithText = useCallback(
    (nextText: string) => {
      const { doomed } = partitionPlantsBySurvival(
        plantsRef.current,
        wordCountsInText(nextText),
      );
      if (doomed.length === 0) {
        return;
      }
      if (doomed.length > 24) {
        invalidateBake();
      } else {
        for (const plant of doomed) {
          repairBakeAround(plant);
        }
      }
      const now = Date.now();
      getWitherScheduler().enqueueBatch(doomed, now);
      gardenSound.onWithered(doomed);
      saveSoon();
      kick();
    },
    [gardenSound, getWitherScheduler, invalidateBake, kick, repairBakeAround, saveSoon],
  );

  // Pause the animation loop when the tab hides or the sheet scrolls
  // wholly off-screen; resume (the bake signature check in drawNow
  // retires the bake if the sheet moved meanwhile) when it returns.
  useEffect(() => {
    const updatePaused = () => {
      const next = document.hidden || !sheetVisibleRef.current;
      if (next === pausedRef.current) {
        return;
      }
      pausedRef.current = next;
      if (next) {
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
      } else {
        reconcileWithText(textRef.current);
        kick();
      }
    };
    const onVisibility = () => updatePaused();
    document.addEventListener("visibilitychange", onVisibility);
    const sheet = sheetRef.current;
    let observer: IntersectionObserver | null = null;
    if (sheet !== null && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            sheetVisibleRef.current = entry.isIntersecting;
          }
          updatePaused();
        },
        { threshold: 0 },
      );
      observer.observe(sheet);
    }
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      observer?.disconnect();
    };
  }, [kick, reconcileWithText]);

  /**
   * After a pause, the nearest mature seed head releases 1-3 seeds on
   * the wind (restrained: one head per pause, never under reduced
   * motion). They sprout where they land.
   */
  const releaseSeeds = useCallback(
    (caretLine: number) => {
      if (reducedRef.current) {
        return;
      }
      const now = Date.now();
      const rand = mulberry32((now ^ Math.floor(Math.random() * 4294967296)) >>> 0);
      const room = 6 - driftRef.current.length;
      if (room <= 0) {
        return;
      }
      const mature = plantsRef.current
        .filter(
          (plant) =>
            !isWithering(plant) &&
            (plant.bornAt <= 0 || now - plant.bornAt > 1600) &&
            (plant.kind === "seedhead" || plant.species === "seedhead"),
        )
        .sort((a, b) => Math.abs(a.line - caretLine) - Math.abs(b.line - caretLine));
      for (const candidate of mature.slice(0, 3)) {
        const last = lastReleaseRef.current.get(candidate.id) ?? 0;
        if (now - last < 20000) {
          continue;
        }
        const count = Math.min(room, 1 + Math.floor(rand() * 3));
        lastReleaseRef.current.set(candidate.id, now);
        for (let i = 0; i < count; i += 1) {
          const margin = candidate.side === "left" || candidate.side === "right";
          // On a narrow sheet a foot seed lands in the ground band,
          // where the writer can see it sprout.
          const narrowSheet =
            (sheetRef.current?.clientWidth ?? NARROW_SHEET_CSS_PX + 1) < NARROW_SHEET_CSS_PX;
          driftRef.current.push({
            id: `drift-${now.toString(36)}-${i}-${Math.floor(rand() * 1e9).toString(36)}`,
            bornAt: now + i * 350,
            duration: 3200 + rand() * 1200,
            seed: Math.floor(rand() * 4294967296) >>> 0,
            source: { ...candidate },
            landSide: narrowSheet && candidate.side === "bottom" ? "ground" : candidate.side,
            landLine: margin && rand() < 0.4 ? candidate.line + 1 : candidate.line,
            landFracX: Math.min(0.95, Math.max(0.05, candidate.fracX + (rand() - 0.35) * 0.3)),
          });
        }
        gardenSound.onSeedsReleased();
        kick();
        return;
      }
    },
    [kick, gardenSound],
  );


  // Load the resting garden once, on the first frame after mount; a first
  // visit gets three quiet starters that grow in.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      let loadedText = "";
      let loadedPlants: Plant[] = [];
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw !== null) {
          const parsed = JSON.parse(raw) as { text?: unknown; plants?: unknown };
          if (typeof parsed.text === "string") {
            loadedText = parsed.text;
          }
          // Garden-wither: a reload shows only the plants the
          // restored text still holds (older saves may carry more).
          loadedPlants = survivingPlantsForStorage(sanitizePlants(parsed.plants), loadedText);
        }
      } catch {
        loadedPlants = [];
      }
      let starters = false;
      if (loadedPlants.length === 0) {
        // Starters sprout through the scheduler like any new growth:
        // staggered starts, visible unfurl, never a pop-in.
        loadedPlants = starterPlants(Date.now()).map((plant) => ({
          ...plant,
          bornAt: 0,
          animFrom: 0,
          animTo: 0,
        }));
        starters = true;
      }
      textRef.current = loadedText;
      plantsRef.current = loadedPlants;
      plantsVersionRef.current += 1;
      if (starters) {
        const scheduler = getScheduler();
        for (const plant of loadedPlants) {
          scheduler.enqueue(
            { kind: "sprout", plantId: plant.id, priority: 2, enqueuedAt: Date.now() },
            plantLookup,
          );
        }
      }
      setText(loadedText);
      setPlants(loadedPlants);
      setReady(true);
      paletteRef.current = readGardenPalette();
      kick();
      invalidateBake();
      // Late-loading fonts shift measured word boxes; re-measure once.
      if (typeof document.fonts?.ready?.then === "function") {
        document.fonts.ready.then(() => {
          layoutCacheRef.current = null;
          kick();
        });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [getScheduler, invalidateBake, kick, plantLookup]);

  // Keep the ink fitted to the page as it grows and the window moves.
  useEffect(() => {
    const sheet = sheetRef.current;
    if (sheet === null) {
      return;
    }
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        invalidateBake();
        kick();
      });
      observer.observe(sheet);
      if (groundBandRef.current !== null) {
        observer.observe(groundBandRef.current);
      }
    }
    let dark: MediaQueryList | null = null;
    const onTheme = () => {
      paletteRef.current = readGardenPalette();
      invalidateBake();
      kick();
    };
    if (typeof window.matchMedia === "function") {
      dark = window.matchMedia("(prefers-color-scheme: dark)");
      dark.addEventListener("change", onTheme);
    }
    return () => {
      observer?.disconnect();
      dark?.removeEventListener("change", onTheme);
    };
  }, [invalidateBake, kick]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
      if (pauseTimerRef.current !== null) {
        clearTimeout(pauseTimerRef.current);
      }
      if (clearTimerRef.current !== null) {
        clearTimeout(clearTimerRef.current);
      }
      if (wakeTimerRef.current !== null) {
        clearTimeout(wakeTimerRef.current);
      }
      schedulerRef.current?.clear();
      witherSchedulerRef.current?.clear();
    };
  }, []);

  /** Wrapped line and offset of the caret, measured on an invisible twin. */
  const measureCaret = useCallback((value: string, caret: number): CaretLine => {
    const area = document.getElementById("garden-write") as HTMLTextAreaElement | null;
    const mirror = mirrorRef.current;
    const fallback: CaretLine = { line: 0, frac: 0, lh: 29.6, bottom: 0 };
    if (area === null || mirror === null) {
      return fallback;
    }
    const lh = Number.parseFloat(getComputedStyle(area).lineHeight) || 29.6;
    mirror.textContent = "";
    mirror.appendChild(document.createTextNode(value.slice(0, caret)));
    const marker = document.createElement("span");
    marker.textContent = "​";
    mirror.appendChild(marker);
    const mirrorRect = mirror.getBoundingClientRect();
    const markerRect = marker.getBoundingClientRect();
    const top = markerRect.top - mirrorRect.top;
    const lineFloat = lh > 0 ? top / lh : 0;
    return {
      line: Math.max(0, Math.floor(lineFloat)),
      frac: lineFloat - Math.floor(lineFloat),
      lh,
      bottom: markerRect.bottom,
    };
  }, []);

  /** Track the caret line for the weave layers' clear zone. */
  const trackCaret = useCallback(() => {
    const area = document.getElementById("garden-write") as HTMLTextAreaElement | null;
    if (area === null) {
      return;
    }
    caretLineRef.current = measureCaret(
      textRef.current,
      area.selectionStart ?? textRef.current.length,
    ).line;
  }, [measureCaret]);

  /** Keep the caret line clear of the pinned ground band while typing. */
  const keepCaretAboveBand = useCallback((caretBottom: number) => {
    if (caretBottom <= 0) {
      return;
    }
    const bandH = groundBandRef.current?.offsetHeight ?? 0;
    if (bandH === 0) {
      return;
    }
    const viewport = window.visualViewport;
    const vvBottom = viewport !== null && viewport !== undefined ? viewport.offsetTop + viewport.height : window.innerHeight;
    const limit = vvBottom - bandH - 6;
    if (caretBottom > limit) {
      window.scrollBy(0, caretBottom - limit);
    }
  }, []);

  // The ground band sits above the on-screen keyboard: the visual
  // viewport leaves a gap at the layout foot, and the band lifts by it.
  useEffect(() => {
    const viewport = window.visualViewport;
    const band = groundBandRef.current;
    if (viewport === null || viewport === undefined || band === null) {
      return;
    }
    const apply = () => {
      const gap = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      band.style.setProperty("--garden-ground-lift", `${gap}px`);
      if (document.activeElement?.id === "garden-write") {
        const area = document.getElementById("garden-write") as HTMLTextAreaElement | null;
        if (area !== null) {
          keepCaretAboveBand(measureCaret(textRef.current, area.selectionStart ?? textRef.current.length).bottom);
        }
      }
    };
    apply();
    viewport.addEventListener("resize", apply);
    viewport.addEventListener("scroll", apply);
    return () => {
      viewport.removeEventListener("resize", apply);
      viewport.removeEventListener("scroll", apply);
    };
  }, [keepCaretAboveBand, measureCaret]);

  const addPlants = useCallback(
    (
      specs: PlantSpec[],
      at: CaretLine,
      place: { bottom?: boolean; paragraph?: boolean; word?: string } = {},
    ) => {
      if (specs.length === 0) {
        return;
      }
      const rand = mulberry32((Date.now() ^ Math.floor(Math.random() * 4294967296)) >>> 0);
      const now = Date.now();
      // A narrow (phone) page divides new growth three ways: small
      // margin plants alongside the lines in view, paragraph plants in
      // the gap, and the newest sprouts in the pinned ground band, so
      // something is always visible while typing.
      const narrow = (sheetRef.current?.clientWidth ?? NARROW_SHEET_CSS_PX + 1) < NARROW_SHEET_CSS_PX;
      const fresh: Plant[] = [];
      const wordClean = place.word !== undefined ? cleanWordKey(place.word) : "";
      const wordSpecies = place.word !== undefined ? speciesForWord(place.word) : undefined;
      // Occurrence is which copy of the word in the text seeded this
      // growth: every plant a single copy seeds (its word plant, the
      // punctuation after it, a newline or paragraph row) shares the
      // index, so all of them live exactly while the text still holds
      // that many copies (garden-wither).
      const occurrenceNow =
        wordClean === ""
          ? undefined
          : Math.max(0, (wordCountsInText(textRef.current).get(wordClean) ?? 0) - 1);
      const groundCount = () =>
        [...plantsRef.current, ...fresh].filter((plant) => plant.side === "ground").length;
      const crowdedOn = (side: PlantSide, window = 1) =>
        [...plantsRef.current, ...fresh].some(
          (plant) =>
            plant.side === side &&
            Math.abs(plant.line - at.line) <= window &&
            plant.kind !== "stone" &&
            plant.kind !== "pebbles",
        );
      // Roots are fixed at planting (placement.ts): a foot plant takes
      // a free gap on its row or layers behind an existing root; a
      // margin plant's depth root comes from its own seed. Nothing
      // here ever revises a root that is already planted.
      const rowRoots = (side: PlantSide): number[] =>
        [...plantsRef.current, ...fresh]
          .filter((plant) => plant.side === side)
          .map((plant) => plant.fracX);
      // No growth cap (garden-v2): when the earned spot is full, the
      // typing matures the nearest plant instead of resting — the
      // garden keeps visibly evolving however long the session runs.
      const matureEvents: Array<{ line: number; side: PlantSide }> = [];
      const rest = (side: PlantSide): void => {
        if (matureEvents.length < 3) {
          matureEvents.push({ line: at.line, side });
        }
      };
      for (const spec of specs) {
        let side: PlantSide;
        const light = spec.kind === "bud" || spec.kind === "seedhead" || place.paragraph === true;
        if (place.paragraph === true) {
          // In the paragraph gap, alongside the gap line itself. On a
          // phone the gap row alternates sides so low growth reads
          // across the whole blank line.
          if (narrow) {
            const idx = fresh.length;
            side = idx === 0 ? "left" : idx === 1 ? "right" : rand() < 0.5 ? "left" : "right";
          } else {
            side = rand() < 0.5 ? "left" : "right";
          }
        } else if (place.bottom === true) {
          side = narrow ? "ground" : "bottom";
        } else if (narrow) {
          // Alternate ground and margin so early words bloom in both
          // places in view. Margins grow only on cluster lines (see
          // narrowMarginOpen): on breathing lines new growth settles
          // in the band; once the band is dense it matures instead
          // (garden-v2), so breathing lines keep their gaps while the
          // band keeps growing fuller.
          const marginOpen = narrowMarginOpen(at.line);
          if (!marginOpen && groundCount() < GARDEN_GROUND_DENSE) {
            // Breathing lines feed the ground band, so the band fills
            // while the margins keep their gaps.
            side = "ground";
          } else if (!marginOpen) {
            rest("ground");
            continue;
          } else {
            // Cluster lines grow on the block's cluster side:
            // 2-3 plants on neighbouring open lines, then breathing
            // lines. A line already holding a margin plant on that
            // side rests here instead of stacking on the same spot.
            side = narrowClusterSide(at.line);
            const sameSide = [...plantsRef.current, ...fresh].filter(
              (plant) =>
                plant.side === side && plant.kind !== "stone" && plant.kind !== "pebbles",
            );
            const onThisLine = sameSide.some((plant) => plant.line === at.line);
            const inWindow = sameSide.filter(
              (plant) => Math.abs(plant.line - at.line) <= 3,
            ).length;
            if (onThisLine || inWindow >= 2) {
              if (groundCount() < GARDEN_GROUND_DENSE) {
                side = "ground";
              } else {
                rest(side);
                continue;
              }
            }
          }
        } else {
          side = rand() < 0.5 ? "left" : "right";
          // Tall margin plants span many lines: same-side roots keep
          // twelve lines clear (six for the light bud/seedhead kinds)
          // so canopies layer instead of tangling into a dark column.
          const crowdWindow = light ? 6 : 12;
          if (crowdedOn(side, crowdWindow)) {
            // Breathing room: a crowded line matures its neighbour
            // here instead of zigzagging, so margins stay clusters
            // with gaps while the garden keeps evolving.
            if (rand() < 0.3) {
              rest(side);
              continue;
            }
            const other: PlantSide = side === "left" ? "right" : "left";
            const otherCrowded = [...plantsRef.current, ...fresh].some(
              (plant) => plant.side === other && Math.abs(plant.line - at.line) <= crowdWindow,
            );
            // Both margins are full at this line: mostly mature, so
            // the foot stays a border rather than a hedge.
            if (otherCrowded) {
              if (rand() >= 0.28) {
                rest(side);
                continue;
              }
              side = "bottom";
            } else {
              side = other;
            }
          }
        }
        // A dense ground band or foot border matures its nearest
        // plant rather than rooting another in a full row.
        if (side === "ground" && groundCount() >= GARDEN_GROUND_DENSE) {
          rest("ground");
          continue;
        }
        if (
          side === "bottom" &&
          [...plantsRef.current, ...fresh].filter((plant) => plant.side === "bottom").length >=
            GARDEN_BOTTOM_DENSE
        ) {
          rest("bottom");
          continue;
        }
        // Phone growth draws on the full vocabulary; the paragraph
        // row already carries its own small varied specs.
        const placed = narrow && place.paragraph !== true ? narrowKind(spec, rand) : spec;
        // The seed is allocated first and the root derives from it
        // alone (plus the row's existing roots for foot rows), so the
        // stored root is fixed from this moment on.
        const seed = Math.floor(rand() * 4294967296) >>> 0;
        let fracX: number;
        if (side === "ground" || side === "bottom") {
          fracX = footRootX(rowRoots(side), seed, side).x;
        } else if (narrow && side === "right") {
          // The phone's right gutter is a sliver (16px): plants planted
          // right draw at the foot, on the right row's own roots.
          fracX = footRootX(rowRoots("right"), seed, "right").x;
        } else {
          fracX = marginRootFracX(seed, side, narrow);
        }
        // Every plant of the cluster carries the seeding word and the
        // copy's occurrence, so all of them wither when that copy goes.
        const occurrence = occurrenceNow;
        fresh.push({
          id: `${now.toString(36)}-${Math.floor(rand() * 4294967296).toString(36)}`,
          kind: placed.kind,
          side,
          line: at.line,
          frac:
            narrow && place.paragraph === true
              ? 0.3 + rand() * 0.25
              : Math.min(1, Math.max(0, at.frac * (0.55 + rand() * 0.4))),
          fracX,
          tier: placed.tier,
          seed,
          accent: placed.accent,
          word: place.word,
          species: wordSpecies,
          occurrence,
          bornAt: 0,
          animFrom: 0,
          animTo: 0,
          openedAt: placed.kind === "flower" ? 0 : null,
        });
      }
      // Earned plants join the logical garden at once (refs only) and
      // sprout through the scheduler when a slot frees; spots that are
      // full become grow steps on the nearest plant instead. No React
      // state and no bake invalidation here: typing never waits on
      // the garden.
      if (fresh.length > 0 || matureEvents.length > 0) {
        if (fresh.length > 0) {
          plantsRef.current = [...plantsRef.current, ...fresh];
          plantsVersionRef.current += 1;
          for (const plant of fresh) {
            pendingVisibleRef.current.set(plant.id, { at: now, plant });
          }
        }
        const scheduler = getScheduler();
        for (const plant of fresh) {
          scheduler.enqueue(
            {
              kind: "sprout",
              plantId: plant.id,
              priority: sproutPriorityFor(plant.kind),
              enqueuedAt: now,
            },
            plantLookup,
          );
        }
        for (const event of matureEvents) {
          const target = nearestGrowPlant(plantsRef.current, event.line, event.side);
          if (target !== undefined) {
            scheduler.enqueue(
              {
                kind: "grow",
                plantId: target.id,
                step: growStepFor(target),
                bloom: target.kind === "bud" && target.openedAt === null,
                priority: 2,
                enqueuedAt: now,
              },
              plantLookup,
            );
          }
        }
        saveSoon();
        kick();
      }
    },
    [getScheduler, kick, plantLookup, saveSoon],
  );

  const openBudsNear = useCallback(
    (caretLine: number) => {
      const byDistance = (a: Plant, b: Plant) =>
        Math.abs(a.line - caretLine) - Math.abs(b.line - caretLine);
      const narrow = (sheetRef.current?.clientWidth ?? NARROW_SHEET_CSS_PX + 1) < NARROW_SHEET_CSS_PX;
      const marginBuds = plantsRef.current
        .filter(
          (plant) =>
            plant.kind === "bud" &&
            plant.openedAt === null &&
            plant.side !== "ground" &&
            !isWithering(plant),
        )
        .sort(byDistance)
        .slice(0, narrow ? 2 : 3);
      // On a phone the pause also reaches the band: its nearest closed
      // bud opens, so a bloom appears under the writer's hands.
      const groundBud = narrow
        ? plantsRef.current
            .filter(
              (plant) =>
                plant.kind === "bud" &&
                plant.openedAt === null &&
                plant.side === "ground" &&
                !isWithering(plant),
            )
            .sort(byDistance)[0]
        : undefined;
      const buds = groundBud === undefined ? marginBuds : [...marginBuds, groundBud];
      // The same pause lets a mature seed head release its seeds.
      releaseSeeds(caretLine);
      if (buds.length === 0) {
        return;
      }
      // Blooms are grow events: the scheduler staggers them through
      // the same cap, opens the bud as its step lands, and plays the
      // bloom sound when the step starts.
      const scheduler = getScheduler();
      const now = Date.now();
      for (const bud of buds) {
        scheduler.enqueue(
          { kind: "grow", plantId: bud.id, step: 0.12, priority: 3, bloom: true, enqueuedAt: now },
          plantLookup,
        );
      }
      saveSoon();
      kick();
    },
    [getScheduler, kick, plantLookup, releaseSeeds, saveSoon],
  );

  const schedulePauseOpen = useCallback(
    (caretLine: number) => {
      if (pauseTimerRef.current !== null) {
        clearTimeout(pauseTimerRef.current);
      }
      pauseTimerRef.current = setTimeout(() => openBudsNear(caretLine), reducedRef.current ? 500 : PAUSE_OPEN_MS);
    },
    [openBudsNear],
  );

  const handleValue = useCallback(
    (next: string, caret: number) => {
      const inputStart = performance.now();
      const recordInput = () => {
        const inputMs = performance.now() - inputStart;
        if (inputMs > perfStatsRef.current.inputMsMax) {
          perfStatsRef.current.inputMsMax = inputMs;
        }
      };
      const prev = textRef.current;
      textRef.current = next;
      setText(next);
      // Text growth alone never retires the bake (drawNow checks its
      // signature); the weave re-measures on idle, not per keystroke.
      timerRef.current = gardenTimerActivity(timerRef.current, Date.now());
      // Elapsed state refreshes on the 500 ms interval only: setting it
      // per keystroke would re-render the rolling digits 20 times a
      // second for a value that changes twice a second.
      const at = measureCaret(next, caret);
      caretLineRef.current = at.line;
      keepCaretAboveBand(at.bottom);
      schedulePauseOpen(at.line);
      gardenSound.onTyping();
      // Garden-wither: every text change (type, delete, cut, paste,
      // undo) re-checks which plants the text still holds.
      reconcileWithText(next);
      if (next.length <= prev.length) {
        recordInput();
        return;
      }
      const delta = next.length - prev.length;
      const rand = mulberry32((Date.now() ^ Math.floor(Math.random() * 4294967296)) >>> 0);
      if (delta > 20) {
        // A paste lands as a small cluster, the far parts along the foot.
        const specs = plantsForPaste(delta, rand);
        const here = specs.slice(0, 2);
        const foot = specs.slice(2);
        const pasted = next.slice(Math.max(0, caret - delta), caret).trim().split(/\s+/).pop();
        addPlants(here, at, { word: pasted });
        if (foot.length > 0) {
          addPlants(foot, at, { bottom: true, word: pasted });
        }
        recordInput();
        return;
      }
      const ch = next[caret - 1] ?? "";
      if (ch === "\n") {
        const paragraph = caret >= 2 && next[caret - 2] === "\n";
        const narrowSheet =
          (sheetRef.current?.clientWidth ?? NARROW_SHEET_CSS_PX + 1) < NARROW_SHEET_CSS_PX;
        if (paragraph && narrowSheet) {
          // A low row in the blank line itself, anchored on the gap
          // line. The row is seeded by the word before the gap, so
          // deleting that word withers the row (garden-wither).
          const gapWord = wordBefore(next, caret - 1);
          addPlants(
            plantsForParagraphGap(rand),
            { line: Math.max(0, at.line - 1), frac: 0.35, lh: at.lh, bottom: at.bottom },
            { paragraph: true, word: gapWord === "" ? undefined : gapWord },
          );
        } else {
          const spec = plantForNewline(paragraph, rand);
          // A paragraph break reads past both newlines; a single newline
          // past just itself (caret - 1 would drop the word's last letter).
          const lastWord = wordBefore(next, paragraph ? caret - 1 : caret);
          addPlants(
            [spec],
            { line: Math.max(0, at.line - 1), frac: 0.85, lh: at.lh, bottom: at.bottom },
            { paragraph, word: lastWord === "" ? undefined : lastWord },
          );
        }
      } else if (ch === " " || ch === "\u00a0") {
        // WebKit (Safari, every iOS browser) types a trailing space as a
        // no-break space (U+00A0) until the next letter lands; it still
        // completes the word.
        const completed = wordBefore(next, caret);
        const spec = plantForWord(completed.length, rand);
        if (spec !== null) {
          addPlants([spec], at, { word: completed === "" ? undefined : completed });
        }
      } else if (/^[.!?,;:…—]$/.test(ch)) {
        const spec = plantForPunct(ch, rand);
        if (spec !== null) {
          // wordBefore(text, caret) reads up to the char before the caret,
          // which is this mark itself: the whole word precedes it.
          const token = `${wordBefore(next, caret)}${ch}`;
          addPlants([spec], at, { word: token });
        }
      }
      recordInput();
    },
    [addPlants, gardenSound, keepCaretAboveBand, measureCaret, reconcileWithText, schedulePauseOpen],
  );

  const onInput = (event: FormEvent<HTMLTextAreaElement>) => {
    gardenSound.onInput(event);
    handleValue(event.currentTarget.value, event.currentTarget.selectionStart ?? event.currentTarget.value.length);
  };

  const onBlur = () => {
    // A second look when the writer leaves the sheet: any change that
    // slipped past the input path (an OS edit menu, dictation) still
    // withers what the text no longer holds.
    reconcileWithText(textRef.current);
    if (pauseTimerRef.current !== null) {
      const at = measureCaret(textRef.current, textRef.current.length);
      openBudsNear(at.line);
    }
  };

  /** The chip: borrow a first line from g2, then keep writing. */
  const insertFirstLine = useCallback(() => {
    const line = firstLineAt(firstLineIndexRef.current);
    firstLineIndexRef.current += 1;
    const current = textRef.current;
    const next =
      current === "" || /\s$/.test(current)
        ? current + line
        : `${current} ${line}`;
    handleValue(next, next.length);
    requestAnimationFrame(() => {
      const area = document.getElementById("garden-write") as HTMLTextAreaElement | null;
      area?.focus();
      area?.setSelectionRange(next.length, next.length);
    });
  }, [handleValue]);

  const makePlates = useCallback(async (): Promise<Blob[]> => {
    const { serifFamily, monoFamily } = readGardenFonts();
    const { palette, dark } = paletteForFormat(plateFormat);
    return renderPlateBlobs({
      text: textRef.current,
      format: plateFormat,
      palette,
      dark,
      serifFamily,
      monoFamily,
      at: new Date(),
      timerLabel: formatGardenTimer(gardenTimerElapsed(timerRef.current, Date.now())),
    });
  }, [plateFormat]);

  const saveImage = useCallback(async () => {
    setBusy(true);
    try {
      const blobs = await makePlates();
      const at = new Date();
      for (let i = 0; i < blobs.length; i += 1) {
        const blob = blobs[i] as Blob;
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = plateFileName(at, plateFormat, i + 1, blobs.length);
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
      }
      sound?.play("share");
      toast(blobs.length === 1 ? "saved. a print of your garden." : `saved. ${blobs.length} plates.`);
    } catch {
      sound?.play("error");
      toast("couldn't make the image. try again.");
    } finally {
      setBusy(false);
    }
  }, [makePlates, plateFormat, sound, toast]);

  const shareImage = useCallback(async () => {
    setBusy(true);
    try {
      const blobs = await makePlates();
      const at = new Date();
      const files = blobs.map(
        (blob, i) => new File([blob], plateFileName(at, plateFormat, i + 1, blobs.length), { type: "image/png" }),
      );
      if (typeof navigator.canShare === "function" && navigator.canShare({ files })) {
        await navigator.share({ files, title: "word garden." });
      } else if ("share" in navigator) {
        await navigator.share({ title: "word garden.", text: textRef.current.slice(0, 280) });
      }
      sound?.play("share");
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        sound?.play("error");
        toast("couldn't share. try saving instead.");
      }
    } finally {
      setBusy(false);
    }
  }, [makePlates, plateFormat, sound, toast]);

  const newSheet = useCallback(() => {
    if (!confirmClear) {
      setConfirmClear(true);
      if (clearTimerRef.current !== null) {
        clearTimeout(clearTimerRef.current);
      }
      clearTimerRef.current = setTimeout(() => setConfirmClear(false), 3500);
      return;
    }
    if (clearTimerRef.current !== null) {
      clearTimeout(clearTimerRef.current);
    }
    setConfirmClear(false);
    textRef.current = "";
    setText("");
    timerRef.current = newGardenTimer();
    setElapsedMs(0);
    driftRef.current = [];
    lastReleaseRef.current.clear();
    caretLineRef.current = null;
    layoutCacheRef.current = null;
    schedulerRef.current?.clear();
    pendingVisibleRef.current.clear();
    // Garden-wither: every word plant withers together (staggered
    // droops over one shared fade); only the starters remain, and
    // fresh starters sprout beside the drooping garden. The old
    // starters leave with the sheet, replaced by the fresh ones.
    const doomed = plantsRef.current.filter(
      (plant) => !isStarterPlant(plant) && !isWithering(plant),
    );
    if (doomed.length > 24) {
      invalidateBake();
    } else {
      for (const plant of doomed) {
        repairBakeAround(plant);
      }
    }
    getWitherScheduler().enqueueBatch(doomed, Date.now());
    if (doomed.length > 0) {
      gardenSound.onWithered(doomed);
    }
    plantsVersionRef.current += 1;
    const fresh = starterPlants(Date.now()).map((plant) => ({
      ...plant,
      bornAt: 0,
      animFrom: 0,
      animTo: 0,
    }));
    plantsRef.current = [...doomed, ...fresh];
    setPlants(plantsRef.current);
    const scheduler = getScheduler();
    for (const plant of fresh) {
      scheduler.enqueue(
        { kind: "sprout", plantId: plant.id, priority: 2, enqueuedAt: Date.now() },
        plantLookup,
      );
    }
    invalidateBake();
    sound?.play("sheet.close");
    toast("a fresh sheet.");
    kick();
    document.getElementById("garden-write")?.focus();
  }, [
    confirmClear,
    gardenSound,
    getScheduler,
    getWitherScheduler,
    invalidateBake,
    kick,
    plantLookup,
    repairBakeAround,
    sound,
    toast,
  ]);

  const handlePlateFormat = useCallback((next: string | null) => {
    if (next === "feed" || next === "story" || next === "print") {
      setPlateFormat(next);
    }
  }, []);

  return (
    <div className="flex flex-col gap-6">
      <GardenHeader showChip={words === 0} onFirstLine={insertFirstLine} />

      {/* Full-bleed under an off-centre column: the main padding is
          uneven (more on the left for the thread rail), so the layout
          publishes half the difference as --column-skew and the strip
          shifts back by it to sit centred on the viewport. */}
      <div className="bleed-center w-screen max-w-6xl px-3 sm:px-6">
        <div ref={sheetRef} className="relative overflow-clip">
          <canvas
            ref={canvasRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full"
          />
          <canvas
            ref={overlayRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full"
          />
          <div className="relative z-10 pl-8 pr-4 pb-36 pt-10 sm:px-16 sm:pb-48">
            <div className="relative mx-auto w-full max-w-column">
              <Textarea
                id="garden-write"
                className="min-h-80"
                aria-label="write in the garden"
                autoFocus
                autosize
                spellCheck={false}
                rows={12}
                value={text}
                readOnly={!ready}
                placeholder="begin anywhere."
                onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => gardenSound.onKeyDown(event)}
                onKeyUp={trackCaret}
                onSelect={trackCaret}
                onClick={trackCaret}
                onInput={onInput}
                onBlur={onBlur}
              />
              <div
                ref={mirrorRef}
                aria-hidden="true"
                className="invisible pointer-events-none absolute left-0 top-0 w-full whitespace-pre-line break-words font-serif text-piece"
              />
            </div>
          </div>
          {/* Phone ground band: pinned to the foot of the visible page
              while typing, lifted above the keyboard by visualViewport.
              The content carries bottom padding above this band's
              height, so text never hides behind it. The band has NO
              background of its own (garden-v2): it is transparent, and
              a soft mask fades its top edge, so plants grow out of
              the page with no box or harsh cut where band meets text.
              garden-tall: the canvas stands 384px tall from the soil
              line, well above the 128px band box, so band plants rise
              behind the text above — the editor wrapper above carries
              z-10, so glyphs always paint over the stems, and the
              mask fades their tips into the paper. */}
          <div
            ref={groundBandRef}
            data-testid="garden-ground"
            aria-hidden="true"
            className="garden-ground-band sticky h-32 pb-safe-6 sm:hidden"
          >
            <div className="relative h-full w-full">
              <canvas
                ref={groundCanvasRef}
                className="garden-ground-fade pointer-events-none absolute inset-x-0 bottom-0 h-96 w-full"
              />
              <canvas
                ref={groundOverlayRef}
                className="garden-ground-fade pointer-events-none absolute inset-x-0 bottom-0 h-96 w-full"
              />
            </div>
          </div>
        </div>
      </div>

      <GardenControls
        words={words}
        elapsedMs={elapsedMs}
        animated={!reducedMotion}
        plateFormat={plateFormat}
        onPlateFormat={handlePlateFormat}
        confirmClear={confirmClear}
        onNewSheet={newSheet}
        canShare={canShare}
        busy={busy}
        onShare={shareImage}
        onSave={saveImage}
      />
    </div>
  );
}

/**
 * Memoized chrome (wave 8): the garden re-renders per keystroke for
 * the controlled textarea, but the title, chip and controls only
 * change with word count, elapsed seconds or format — memoizing them
 * keeps fast typing from re-rendering the whole page every character.
 */
const GardenHeader = memo(function GardenHeader({
  showChip,
  onFirstLine,
}: {
  showChip: boolean;
  onFirstLine: () => void;
}) {
  return (
    <>
      <div className="flex flex-col gap-3">
        <Text as="h1" variant="title">
          word garden
        </Text>
        <p className="font-serif text-piece italic text-ink-faint">
          just write. no pressure.
        </p>
      </div>
      {showChip ? (
        <div>
          <Button type="button" variant="quiet" size="sm" onClick={onFirstLine}>
            a first line.
          </Button>
        </div>
      ) : null}
    </>
  );
});

const GardenControls = memo(function GardenControls({
  words,
  elapsedMs,
  animated,
  plateFormat,
  onPlateFormat,
  confirmClear,
  onNewSheet,
  canShare,
  busy,
  onShare,
  onSave,
}: {
  words: number;
  elapsedMs: number;
  animated: boolean;
  plateFormat: PlateFormatId;
  onPlateFormat: (next: string | null) => void;
  confirmClear: boolean;
  onNewSheet: () => void;
  canShare: boolean;
  busy: boolean;
  onShare: () => void;
  onSave: () => void;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <GardenClock words={words} elapsedMs={elapsedMs} animated={animated} />
      <div className="flex flex-wrap gap-2">
        <SegmentedControl aria-label="image shape" value={plateFormat} onValueChange={onPlateFormat}>
          <SegmentedControlIndicator />
          <SegmentedControlItem value="feed" casing="none" className="gap-1.5">post</SegmentedControlItem>
          <SegmentedControlItem value="story" casing="none" className="gap-1.5">story</SegmentedControlItem>
          <SegmentedControlItem value="print" casing="none" className="gap-1.5">print</SegmentedControlItem>
        </SegmentedControl>
        <Button type="button" variant={confirmClear ? "danger" : "quiet"} onClick={onNewSheet}>
          {confirmClear ? "clear for certain." : "new sheet"}
        </Button>
        {canShare ? (
          <Button type="button" variant="secondary" disabled={busy || words === 0} onClick={() => void onShare()}>
            share
          </Button>
        ) : null}
        <Button type="button" variant="primary" disabled={busy || words === 0} onClick={() => void onSave()}>
          <Glyph name="download" />
          {busy ? "making the image..." : "save as image"}
        </Button>
      </div>
    </div>
  );
});
