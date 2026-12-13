"use client";

// Word garden: a quiet page to write in. Type anything; the margins grow
// ink plants from the typing itself — word length, punctuation, line
// breaks — and buds open when the writer pauses. Words and garden rest
// in this browser's local storage. The session timer and word count
// roll quietly beside the controls (W12).
import {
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
import { useTypingSound } from "@/features/compose/sound-hooks";
import { useGardenSound } from "./garden-sound";
import {
  drawDriftSeeds,
  drawPlant,
  drawVinePlan,
  plantBase,
  plantIsAnimating,
  type DriftSeed,
  type GardenGeom,
  type GardenPalette,
} from "./draw";
import { speciesForWord, wordFeatures } from "./grow/p8-border";
import { drawWeavePlan, type WeaveLayout } from "./grow/weave";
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
import {
  GARDEN_GROUND_DENSE,
  firstLineAt,
  growDurationMs,
  matureNearestPlant,
  mulberry32,
  narrowClusterSide,
  narrowKind,
  narrowMarginOpen,
  plantForNewline,
  plantForPunct,
  plantForWord,
  plantsForParagraphGap,
  plantsForPaste,
  sanitizePlants,
  seedFromString,
  starterPlants,
  type Plant,
  type PlantSide,
  type PlantSpec,
} from "./plants";

const STORAGE_KEY = "st-garden";
const PAUSE_OPEN_MS = 1050;
const OPEN_STAGGER_MS = 240;
/** Below this width the ground band carries the newest growth. */
const NARROW_SHEET_CSS_PX = 640;

type CaretLine = { line: number; frac: number; lh: number; bottom: number };

const subscribeNoop = () => () => {};

function wordBefore(text: string, caret: number): string {
  const before = text.slice(0, Math.max(0, caret - 1));
  const parts = before.split(/\s+/);
  return parts[parts.length - 1] ?? "";
}

export function Garden() {
  const toast = useToast();
  const sound = useSoundOptional();
  const typingSound = useTypingSound();
  const gardenSound = useGardenSound();

  const [text, setText] = useState("");
  const [plants, setPlants] = useState<Plant[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  // Web Share differs per browser; the server snapshot stays silent.
  const canShare = useSyncExternalStore(
    subscribeNoop,
    () => typeof navigator !== "undefined" && "share" in navigator,
    () => false,
  );

  const sheetRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const groundBandRef = useRef<HTMLDivElement | null>(null);
  const groundCanvasRef = useRef<HTMLCanvasElement | null>(null);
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
  const bakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
  const caretLineRef = useRef<number | null>(null);

  const words = text.trim() === "" ? 0 : text.trim().split(/\s+/).length;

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

  // Persist quietly on this device only, debounced.
  useEffect(() => {
    if (!ready) {
      return;
    }
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = setTimeout(() => {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            text: textRef.current,
            plants: plantsRef.current.map((plant) => ({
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
    return () => {
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
      }
    };
  }, [ready, plants, text]);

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
      return layout;
    },
    [],
  );

  /** Sheet geometry for the live canvas (and the settled bake). */
  const sheetGeom = useCallback((sheetRect: DOMRect): GardenGeom => {
    const area = document.getElementById("garden-write");
    if (area !== null) {
      const areaRect = area.getBoundingClientRect();
      const lineHeight = Number.parseFloat(getComputedStyle(area).lineHeight) || 29.6;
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
    };
  }, []);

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
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(sheetRect.width * dpr);
    const targetH = Math.round(sheetRect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      bakeValidRef.current = false;
      bakeIdsRef.current.clear();
    }
    const ctx = canvas.getContext("2d");
    if (ctx === null) {
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, sheetRect.width, sheetRect.height);
    const area = document.getElementById("garden-write");
    const geom = sheetGeom(sheetRect);
    const at = reducedRef.current ? Number.MAX_SAFE_INTEGER : now;
    // Visible band in sheet coordinates (garden-v2 culling): plants
    // wholly outside it cost nothing this frame. The bake layer still
    // covers the whole sheet, so scrolling never finds a bare margin.
    const viewportH = window.visualViewport?.height ?? window.innerHeight;
    const visibleTop = -sheetRect.top - 350;
    const visibleBottom = -sheetRect.top + viewportH + 350;
    // Weave layers first, behind everything: watermark plants, then
    // tendrils in the leading and sprouts in measured empty space.
    // The canvas sits under the transparent textarea, so the writing
    // always paints over them.
    let layout: ReturnType<typeof measureWeaveLayout> = null;
    if (area !== null) {
      layout = measureWeaveLayout(
        textRef.current,
        sheetRect,
        geom.textLeft,
        geom.textRight,
        geom.textTop ?? 0,
        geom.lh,
      );
      if (layout !== null) {
        // Tendril stems and vine roots foot on the real margin
        // plants' bases, so the climbers read as growing out of the
        // border beside their lines.
        layout.marginBases = plantsRef.current.flatMap((plant) => {
          if (plant.side !== "left" && plant.side !== "right") return [];
          if (plant.kind === "stone" || plant.kind === "pebbles") return [];
          const base = plantBase(plant, geom);
          return [{ x: base.x, y: base.y, side: plant.side }];
        });
        if (!weaveOffRef.current) {
          drawWeavePlan(ctx, palette, layout, caretLineRef.current, {
            instant: reducedRef.current,
            tendrils: !tendrilsOffRef.current,
            cullTop: visibleTop,
            cullBottom: visibleBottom,
          });
        }
      }
    }
    // Settled bake under the live plants: one static blit replaces
    // drawing every fully mature plant on every frame. Only the
    // visible band blits: a long session's sheet is thousands of
    // pixels tall, and copying all of it every frame is the frame
    // budget gone on pixels nobody can see.
    const bakeCanvas = bakeCanvasRef.current;
    if (
      bakeValidRef.current &&
      bakeCanvas !== null &&
      bakeCanvas.width === targetW &&
      bakeCanvas.height === targetH
    ) {
      const visTop = Math.max(0, visibleTop);
      const visBot = Math.min(sheetRect.height, visibleBottom);
      if (visBot > visTop) {
        ctx.drawImage(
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
    } else if (bakeValidRef.current) {
      bakeValidRef.current = false;
      bakeIdsRef.current.clear();
    }
    // Long vines climb the gutters behind the margin plants, rooted
    // on their bases, extending as the word count grows.
    if (!vinesOffRef.current && layout !== null) {
      const totalWords =
        textRef.current.trim() === "" ? 0 : textRef.current.trim().split(/\s+/).length;
      drawVinePlan(ctx, palette, layout, totalWords, at, {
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
    const footRank = (plant: Plant): number => {
      const sliver =
        (plant.side === "left" && geom.textLeft < 18) ||
        (plant.side === "right" && geom.w - geom.textRight < 18);
      return plant.side === "bottom" || plant.side === "ground" || sliver
        ? 2 - (plant.seed % 3)
        : 3;
    };
    const ordered = [...plantsRef.current].sort((a, b) => footRank(a) - footRank(b));
    for (const plant of ordered) {
      if (narrow && plant.side === "ground") {
        continue;
      }
      if (baked !== null && baked.has(plant.id)) {
        continue;
      }
      const base = plantBase(plant, geom);
      if (base.y < visibleTop - 300 || base.y > visibleBottom + 300) {
        continue;
      }
      drawPlant(ctx, palette, plant, geom, at, false);
    }
    if (!reducedRef.current) {
      drawDriftSeeds(ctx, palette, driftRef.current, plantsRef.current, geom, now);
    }
  }, [measureWeaveLayout, sheetGeom]);

  /** The phone ground band: ground plants in two shallow rows, small. */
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
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(canvasRect.width * dpr);
    const targetH = Math.round(canvasRect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext("2d");
    if (ctx === null) {
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvasRect.width, canvasRect.height);
    const geom: GardenGeom = {
      w: canvasRect.width,
      h: canvasRect.height,
      textLeft: canvasRect.width,
      textRight: canvasRect.width,
      textTop: 0,
      lh: 29.6,
      unit: 1,
      ground: true,
    };
    const at = reducedRef.current ? Number.MAX_SAFE_INTEGER : now;
    // Tall back row first, low front row over it: one composed border
    // on the band's single soil line (depth class is seed % 3).
    const groundPlants = plantsRef.current
      .filter((plant) => plant.side === "ground")
      .sort((a, b) => (a.seed % 3) - (b.seed % 3));
    for (const plant of groundPlants) {
      drawPlant(ctx, palette, plant, geom, at, false);
    }
    if (!reducedRef.current) {
      drawDriftSeeds(ctx, palette, driftRef.current, plantsRef.current, geom, now);
    }
  }, []);

  /**
   * Bake fully settled plants (grown and matured past the minute)
   * into a static layer, once, after the last change settles. Young
   * plants keep drawing live (bitmaps, sway, gusts) on top, so the
   * garden stays alive where the writer is looking while a long
   * session's settled miles cost one blit.
   */
  const bakeSettled = useCallback(() => {
    bakeTimerRef.current = null;
    if (typeof document === "undefined" || document.hidden) {
      return;
    }
    const sheet = sheetRef.current;
    if (sheet === null) {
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
      return;
    }
    if (bakeCanvasRef.current === null) {
      bakeCanvasRef.current = document.createElement("canvas");
    }
    const canvas = bakeCanvasRef.current;
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext("2d");
    if (ctx === null) {
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, sheetRect.width, sheetRect.height);
    const geom = sheetGeom(sheetRect);
    const now = Date.now();
    const narrow = sheetRect.width < NARROW_SHEET_CSS_PX;
    const ids = new Set<string>();
    const footRank = (plant: Plant): number => {
      const sliver =
        (plant.side === "left" && geom.textLeft < 18) ||
        (plant.side === "right" && geom.w - geom.textRight < 18);
      return plant.side === "bottom" || plant.side === "ground" || sliver
        ? 2 - (plant.seed % 3)
        : 3;
    };
    const ordered = [...plantsRef.current].sort((a, b) => footRank(a) - footRank(b));
    for (const plant of ordered) {
      if (narrow && plant.side === "ground") {
        continue;
      }
      const settled =
        plant.bornAt <= 0 || now - plant.bornAt > growDurationMs(plant) + 60_000;
      if (!settled) {
        continue;
      }
      drawPlant(ctx, palette, plant, geom, Number.MAX_SAFE_INTEGER, false);
      ids.add(plant.id);
    }
    bakeIdsRef.current = ids;
    bakeValidRef.current = ids.size > 0;
    drawNow(Date.now());
    drawGroundNow(Date.now());
  }, [drawNow, drawGroundNow, sheetGeom]);

  /** Any text or plant change retires the bake; it rebuilds after a pause. */
  const invalidateBake = useCallback(() => {
    bakeValidRef.current = false;
    bakeIdsRef.current.clear();
    if (bakeTimerRef.current !== null) {
      clearTimeout(bakeTimerRef.current);
    }
    bakeTimerRef.current = setTimeout(bakeSettled, 1400);
  }, [bakeSettled]);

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
      const clean = source.word !== undefined ? wordFeatures(source.word).clean : "";
      const occurrence =
        clean === ""
          ? 0
          : [...plantsRef.current, ...fresh].filter(
              (plant) => plant.word !== undefined && wordFeatures(plant.word).clean === clean,
            ).length;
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
        bornAt: reducedRef.current ? 0 : now,
        openedAt: null,
        word: source.word,
        species: seedFromString(`${source.word ?? "seed"}#drift`) % 5 < 3 ? "herb" : "grass",
        occurrence,
      });
    }
    if (fresh.length > 0) {
      plantsRef.current = [...plantsRef.current, ...fresh];
      invalidateBake();
      setPlants(plantsRef.current);
      gardenSound.onPlantsPlanted(fresh);
    }
  }, [invalidateBake, gardenSound]);

  const kick = useCallback(() => {
    // Paused while the tab is hidden or the sheet is off-screen: no
    // frames are spent on a garden nobody can see. The resume effect
    // below kicks again when the garden returns to view.
    if (pausedRef.current) {
      return;
    }
    if (rafRef.current !== null || reducedRef.current) {
      landSeeds(Date.now());
      drawNow(Date.now());
      drawGroundNow(Date.now());
      return;
    }
    // Plant times are epoch ms (Date.now); the rAF stamp is not, so the
    // loop reads the wall clock itself.
    const step = () => {
      rafRef.current = null;
      if (pausedRef.current) {
        return;
      }
      const now = Date.now();
      landSeeds(now);
      drawNow(now);
      drawGroundNow(now);
      // Grown plants keep breathing and gusts keep passing, so the
      // loop rests only under reduced motion (or while paused above).
      const animating =
        !reducedRef.current || plantsRef.current.some((plant) => plantIsAnimating(plant, now));
      if (animating && !pausedRef.current) {
        rafRef.current = requestAnimationFrame(step);
      }
    };
    rafRef.current = requestAnimationFrame(step);
  }, [drawNow, drawGroundNow, landSeeds]);

  // Pause the animation loop when the tab hides or the sheet scrolls
  // wholly off-screen; resume (with a fresh bake scheduled in case
  // plants settled meanwhile) when it returns.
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
        invalidateBake();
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
  }, [invalidateBake, kick]);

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
          loadedPlants = sanitizePlants(parsed.plants);
        }
      } catch {
        loadedPlants = [];
      }
      if (loadedPlants.length === 0) {
        loadedPlants = starterPlants(Date.now());
      }
      textRef.current = loadedText;
      plantsRef.current = loadedPlants;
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
  }, [invalidateBake, kick]);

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
      if (bakeTimerRef.current !== null) {
        clearTimeout(bakeTimerRef.current);
      }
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
      const wordClean = place.word !== undefined ? wordFeatures(place.word).clean : "";
      const wordSpecies = place.word !== undefined ? speciesForWord(place.word) : undefined;
      const baseOccurrence =
        wordClean === ""
          ? 0
          : plantsRef.current.filter(
              (plant) => plant.word !== undefined && wordFeatures(plant.word).clean === wordClean,
            ).length;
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
      // Foot roots keep air between them: try a few spots and keep the
      // one farthest from the row's existing roots. No spot with real
      // air left means the row matures its nearest plant instead.
      const spacedFootX = (side: PlantSide, minGap: number): { x: number; ok: boolean } => {
        const taken = [...plantsRef.current, ...fresh]
          .filter((plant) => plant.side === side)
          .map((plant) => plant.fracX);
        let best = side === "ground" ? 0.06 : 0.03;
        let bestScore = -1;
        for (let i = 0; i < 10; i += 1) {
          const c =
            side === "ground"
              ? Math.min(0.94, Math.max(0.06, rand()))
              : Math.min(0.97, Math.max(0.03, rand()));
          const s = taken.length === 0 ? 1 : Math.min(...taken.map((t) => Math.abs(t - c)));
          if (s > bestScore) {
            bestScore = s;
            best = c;
          }
        }
        return { x: best, ok: bestScore >= minGap };
      };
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
              (plant) => Math.abs(plant.line - at.line) <= 1,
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
          // Tall margin plants span several lines: same-side roots keep
          // four lines clear so canopies layer instead of tangling.
          if (!light && crowdedOn(side, 4)) {
            // Breathing room: a crowded line matures its neighbour
            // here instead of zigzagging, so margins stay clusters
            // with gaps while the garden keeps evolving.
            if (rand() < 0.3) {
              rest(side);
              continue;
            }
            const other: PlantSide = side === "left" ? "right" : "left";
            const otherCrowded = [...plantsRef.current, ...fresh].some(
              (plant) => plant.side === other && Math.abs(plant.line - at.line) <= 4,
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
          [...plantsRef.current, ...fresh].filter((plant) => plant.side === "bottom").length >= 36
        ) {
          rest("bottom");
          continue;
        }
        // Phone growth draws on the full vocabulary; the paragraph
        // row already carries its own small varied specs.
        const placed = narrow && place.paragraph !== true ? narrowKind(spec, rand) : spec;
        let fracX: number;
        if (side === "ground" || side === "bottom") {
          const spaced = spacedFootX(side, side === "ground" ? 0.05 : 0.045);
          if (!spaced.ok) {
            rest(side);
            continue;
          }
          fracX = spaced.x;
        } else if (narrow && side === "right") {
          // The phone's right gutter is a sliver (16px): plants planted
          // right draw at the foot. They keep foot spacing there too,
          // or a long session piles them into a thicket along the rows.
          const spaced = spacedFootX("right", 0.09);
          if (!spaced.ok) {
            rest("right");
            continue;
          }
          fracX = spaced.x;
        } else if (narrow) {
          fracX = rand();
        } else {
          fracX = 0.08 + rand() * 0.7;
        }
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
          seed: Math.floor(rand() * 4294967296) >>> 0,
          accent: placed.accent,
          // the first plant of a cluster carries the word that seeded it
          word: fresh.length === 0 ? place.word : undefined,
          species: fresh.length === 0 ? wordSpecies : undefined,
          occurrence: fresh.length === 0 && place.word !== undefined ? baseOccurrence : undefined,
          bornAt: reducedRef.current ? 0 : now + fresh.length * 90,
          openedAt: placed.kind === "flower" ? 0 : null,
        });
      }
      let combined = fresh.length > 0 ? [...plantsRef.current, ...fresh] : plantsRef.current;
      let changed = fresh.length > 0;
      for (const event of matureEvents) {
        const result = matureNearestPlant(combined, event.line, event.side, now);
        combined = result.plants;
        changed = changed || result.changed;
      }
      if (changed) {
        plantsRef.current = combined;
          invalidateBake();
        setPlants(combined);
        if (fresh.length > 0) {
          gardenSound.onPlantsPlanted(fresh);
        }
        kick();
      }
    },
    [invalidateBake, kick, gardenSound],
  );

  const openBudsNear = useCallback(
    (caretLine: number) => {
      const byDistance = (a: Plant, b: Plant) =>
        Math.abs(a.line - caretLine) - Math.abs(b.line - caretLine);
      const narrow = (sheetRef.current?.clientWidth ?? NARROW_SHEET_CSS_PX + 1) < NARROW_SHEET_CSS_PX;
      const marginBuds = plantsRef.current
        .filter((plant) => plant.kind === "bud" && plant.openedAt === null && plant.side !== "ground")
        .sort(byDistance)
        .slice(0, narrow ? 2 : 3);
      // On a phone the pause also reaches the band: its nearest closed
      // bud opens, so a bloom appears under the writer's hands.
      const groundBud = narrow
        ? plantsRef.current
            .filter((plant) => plant.kind === "bud" && plant.openedAt === null && plant.side === "ground")
            .sort(byDistance)[0]
        : undefined;
      const buds = groundBud === undefined ? marginBuds : [...marginBuds, groundBud];
      // The same pause lets a mature seed head release its seeds.
      releaseSeeds(caretLine);
      if (buds.length === 0) {
        return;
      }
      const now = Date.now();
      buds.forEach((bud, index) => {
        bud.openedAt = reducedRef.current ? 0 : now + index * OPEN_STAGGER_MS;
      });
      invalidateBake();
      setPlants([...plantsRef.current]);
      // Growth sounds grown (wave 6): one bloom for the batch, only
      // when sound is on (the engine itself stays silent otherwise).
      gardenSound.onBudsOpened(buds);
      kick();
    },
    [invalidateBake, kick, releaseSeeds, gardenSound],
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
      const prev = textRef.current;
      textRef.current = next;
      setText(next);
      // Text growth shifts the sheet below the caret: retire the bake
      // (it rebuilds after the pause) and draw everything live meanwhile.
      invalidateBake();
      timerRef.current = gardenTimerActivity(timerRef.current, Date.now());
      setElapsedMs(gardenTimerElapsed(timerRef.current, Date.now()));
      const at = measureCaret(next, caret);
      caretLineRef.current = at.line;
      keepCaretAboveBand(at.bottom);
      schedulePauseOpen(at.line);
      gardenSound.onTyping();
      if (next.length <= prev.length) {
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
          addPlants(foot, at, { bottom: true });
        }
        return;
      }
      const ch = next[caret - 1] ?? "";
      if (ch === "\n") {
        const paragraph = caret >= 2 && next[caret - 2] === "\n";
        const narrowSheet =
          (sheetRef.current?.clientWidth ?? NARROW_SHEET_CSS_PX + 1) < NARROW_SHEET_CSS_PX;
        if (paragraph && narrowSheet) {
          // A low row in the blank line itself, anchored on the gap line.
          addPlants(
            plantsForParagraphGap(rand),
            { line: Math.max(0, at.line - 1), frac: 0.35, lh: at.lh, bottom: at.bottom },
            { paragraph: true },
          );
        } else {
          const spec = plantForNewline(paragraph, rand);
          const lastWord = wordBefore(next, caret - 1);
          addPlants(
            [spec],
            { line: Math.max(0, at.line - 1), frac: 0.85, lh: at.lh, bottom: at.bottom },
            { paragraph, word: lastWord === "" ? undefined : lastWord },
          );
        }
      } else if (ch === " ") {
        const completed = wordBefore(next, caret);
        const spec = plantForWord(completed.length, rand);
        if (spec !== null) {
          addPlants([spec], at, { word: completed === "" ? undefined : completed });
        }
      } else if (/^[.!?,;:…—]$/.test(ch)) {
        const spec = plantForPunct(ch, rand);
        if (spec !== null) {
          const token = `${wordBefore(next, caret - 1)}${ch}`;
          addPlants([spec], at, { word: token });
        }
      }
    },
    [addPlants, gardenSound, invalidateBake, keepCaretAboveBand, measureCaret, schedulePauseOpen],
  );

  const onInput = (event: FormEvent<HTMLTextAreaElement>) => {
    typingSound.onInput(event);
    handleValue(event.currentTarget.value, event.currentTarget.selectionStart ?? event.currentTarget.value.length);
  };

  const onBlur = () => {
    if (pauseTimerRef.current !== null) {
      const at = measureCaret(textRef.current, textRef.current.length);
      openBudsNear(at.line);
    }
  };

  /** The chip: borrow a first line from g2, then keep writing. */
  const insertFirstLine = () => {
    const line = firstLineAt(firstLineIndexRef.current);
    firstLineIndexRef.current += 1;
    const current = textRef.current;
    const next =
      current === "" || current.endsWith("\n") || current.endsWith(" ")
        ? current + line
        : `${current} ${line}`;
    handleValue(next, next.length);
    requestAnimationFrame(() => {
      const area = document.getElementById("garden-write") as HTMLTextAreaElement | null;
      area?.focus();
      area?.setSelectionRange(next.length, next.length);
    });
  };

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

  const saveImage = async () => {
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
  };

  const shareImage = async () => {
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
  };

  const newSheet = () => {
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
    const fresh = starterPlants(Date.now());
    plantsRef.current = fresh;
    setPlants(fresh);
    invalidateBake();
    sound?.play("sheet.close");
    toast("a fresh sheet.");
    kick();
    document.getElementById("garden-write")?.focus();
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <Text as="h1" variant="title">
          word garden
        </Text>
        <p className="font-serif text-piece italic text-ink-faint">
          just write. no pressure.
        </p>
      </div>

      {words === 0 ? (
        <div>
          <Button type="button" variant="quiet" size="sm" glyph="plus" className="-ml-3 px-3" onClick={insertFirstLine}>
            a first line.
          </Button>
        </div>
      ) : null}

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
          <div className="relative pl-8 pr-4 pb-36 pt-10 sm:px-16 sm:pb-48">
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
                onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => typingSound.onKeyDown(event)}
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
              the page with no box or harsh cut where band meets text. */}
          <div
            ref={groundBandRef}
            data-testid="garden-ground"
            aria-hidden="true"
            className="garden-ground-band garden-ground-fade sticky z-10 h-32 pb-safe-6 sm:hidden"
          >
            <div className="relative h-full w-full">
              <canvas
                ref={groundCanvasRef}
                className="pointer-events-none absolute inset-0 h-full w-full"
              />
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <GardenClock words={words} elapsedMs={elapsedMs} animated={!reducedMotion} />
        <div className="flex flex-wrap gap-2">
          <SegmentedControl
            aria-label="image shape"
            value={plateFormat}
            onValueChange={(next) => {
              if (next === "feed" || next === "story" || next === "print") setPlateFormat(next);
            }}
          >
            <SegmentedControlIndicator />
            <SegmentedControlItem value="feed" casing="none" className="gap-1.5"><Glyph name="image" />post</SegmentedControlItem>
            <SegmentedControlItem value="story" casing="none" className="gap-1.5"><Glyph name="phone" />story</SegmentedControlItem>
            <SegmentedControlItem value="print" casing="none" className="gap-1.5"><Glyph name="printer" />print</SegmentedControlItem>
          </SegmentedControl>
          <Button type="button" variant={confirmClear ? "danger" : "muted"} glyph={confirmClear ? "x" : "plus"} onClick={newSheet}>
            {confirmClear ? "clear for certain." : "new sheet"}
          </Button>
          {canShare ? (
            <Button type="button" variant="secondary" glyph="share" disabled={busy || words === 0} onClick={() => void shareImage()}>
              share
            </Button>
          ) : null}
          <Button type="button" variant="primary" glyph="download" disabled={busy || words === 0} onClick={() => void saveImage()}>
            {busy ? "making the image..." : "save as image"}
          </Button>
        </div>
      </div>
    </div>
  );
}
