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
import { Button, Text, Textarea, useSoundOptional, useToast } from "@/ui";
import { useTypingSound } from "@/features/compose/sound-hooks";
import {
  drawDriftSeeds,
  drawPlant,
  plantBase,
  plantIsAnimating,
  type DriftSeed,
  type GardenGeom,
  type GardenPalette,
} from "./draw";
import { speciesForWord, wordFeatures } from "./grow/p8-border";
import { drawWeavePlan, type WeaveLayout } from "./grow/weave";
import {
  gardenPngFileName,
  readGardenFonts,
  readGardenPalette,
  renderGardenPngBlob,
} from "./export-png";
import {
  formatGardenTimer,
  gardenTimerActivity,
  gardenTimerElapsed,
  newGardenTimer,
} from "./garden-timer";
import { GardenClock } from "./garden-clock";
import {
  GARDEN_GROUND_MAX,
  GARDEN_MAX_PLANTS,
  firstLineAt,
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
  const blobRef = useRef<Blob | null>(null);
  const blobPlantsRef = useRef(0);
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
    }
    const ctx = canvas.getContext("2d");
    if (ctx === null) {
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, sheetRect.width, sheetRect.height);
    const area = document.getElementById("garden-write");
    let geom: GardenGeom;
    if (area !== null) {
      const areaRect = area.getBoundingClientRect();
      const lineHeight = Number.parseFloat(getComputedStyle(area).lineHeight) || 29.6;
      geom = {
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
    } else {
      geom = {
        w: sheetRect.width,
        h: sheetRect.height,
        textLeft: sheetRect.width * 0.3,
        textRight: sheetRect.width * 0.7,
        textTop: 40,
        lh: 29.6,
        unit: 1,
      };
    }
    const at = reducedRef.current ? Number.MAX_SAFE_INTEGER : now;
    // Weave layers first, behind everything: watermark plants, then
    // tendrils in the leading and sprouts in measured empty space.
    // The canvas sits under the transparent textarea, so the writing
    // always paints over them.
    if (!weaveOffRef.current && area !== null) {
      const layout = measureWeaveLayout(
        textRef.current,
        sheetRect,
        geom.textLeft,
        geom.textRight,
        geom.textTop ?? 0,
        geom.lh,
      );
      if (layout !== null) {
        // Tendril stems foot on the real margin plants' bases, so the
        // climber reads as growing out of the border beside its line.
        layout.marginBases = plantsRef.current.flatMap((plant) => {
          if (plant.side !== "left" && plant.side !== "right") return [];
          if (plant.kind === "stone" || plant.kind === "pebbles") return [];
          const base = plantBase(plant, geom);
          return [{ x: base.x, y: base.y, side: plant.side }];
        });
        drawWeavePlan(ctx, palette, layout, caretLineRef.current, {
          instant: reducedRef.current,
          tendrils: !tendrilsOffRef.current,
        });
      }
    }
    // On a narrow page the ground band canvas draws ground plants; on
    // a wide page (band hidden) they settle along the page foot here.
    const narrow = sheetRect.width < NARROW_SHEET_CSS_PX;
    for (const plant of plantsRef.current) {
      if (narrow && plant.side === "ground") {
        continue;
      }
      drawPlant(ctx, palette, plant, geom, at, false);
    }
    if (!reducedRef.current) {
      drawDriftSeeds(ctx, palette, driftRef.current, plantsRef.current, geom, now);
    }
  }, [measureWeaveLayout]);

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
      if (plantsRef.current.length + fresh.length >= GARDEN_MAX_PLANTS) {
        break;
      }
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
      blobRef.current = null;
      setPlants(plantsRef.current);
    }
  }, []);

  const kick = useCallback(() => {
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
      const now = Date.now();
      landSeeds(now);
      drawNow(now);
      drawGroundNow(now);
      // finished plants keep breathing with the shared wind field, so
      // the loop rests only under reduced motion
      const animating =
        !reducedRef.current || plantsRef.current.some((plant) => plantIsAnimating(plant, now));
      if (animating) {
        rafRef.current = requestAnimationFrame(step);
      }
    };
    rafRef.current = requestAnimationFrame(step);
  }, [drawNow, drawGroundNow, landSeeds]);

  /**
   * After a pause, the nearest mature seed head releases 1-3 seeds on
   * the wind (restrained: one head per pause, never under reduced
   * motion, never past the plant cap). They sprout where they land.
   */
  const releaseSeeds = useCallback(
    (caretLine: number) => {
      if (reducedRef.current) {
        return;
      }
      const now = Date.now();
      const rand = mulberry32((now ^ Math.floor(Math.random() * 4294967296)) >>> 0);
      const room = Math.min(6 - driftRef.current.length, GARDEN_MAX_PLANTS - plantsRef.current.length);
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
        kick();
        return;
      }
    },
    [kick],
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
      // Late-loading fonts shift measured word boxes; re-measure once.
      if (typeof document.fonts?.ready?.then === "function") {
        document.fonts.ready.then(() => {
          layoutCacheRef.current = null;
          kick();
        });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [kick]);

  // Keep the ink fitted to the page as it grows and the window moves.
  useEffect(() => {
    const sheet = sheetRef.current;
    if (sheet === null) {
      return;
    }
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => kick());
      observer.observe(sheet);
      if (groundBandRef.current !== null) {
        observer.observe(groundBandRef.current);
      }
    }
    let dark: MediaQueryList | null = null;
    const onTheme = () => {
      paletteRef.current = readGardenPalette();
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
  }, [kick]);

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
      if (specs.length === 0 || plantsRef.current.length >= GARDEN_MAX_PLANTS) {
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
      for (const spec of specs) {
        if (plantsRef.current.length + fresh.length >= GARDEN_MAX_PLANTS) {
          break;
        }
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
          side =
            narrow && groundCount() >= GARDEN_GROUND_MAX
              ? rand() < 0.5
                ? "left"
                : "right"
              : narrow
                ? "ground"
                : "bottom";
        } else if (narrow) {
          // Alternate ground and margin so early words bloom in both
          // places in view. Margins grow only on cluster lines (see
          // narrowMarginOpen): on breathing lines new growth settles
          // in the band if it has room, otherwise it rests. The band
          // holds its share, then margins take over.
          const marginOpen = narrowMarginOpen(at.line);
          if (!marginOpen && groundCount() < GARDEN_GROUND_MAX) {
            // Breathing lines feed the ground band, so the band fills
            // while the margins keep their gaps.
            side = "ground";
          } else if (!marginOpen) {
            // Breathing lines rest for every kind once the band is
            // full, tall stems included, so clusters keep their gaps.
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
              if (groundCount() < GARDEN_GROUND_MAX) {
                side = "ground";
              } else {
                continue;
              }
            }
          }
        } else {
          side = rand() < 0.5 ? "left" : "right";
          if (!light && crowdedOn(side)) {
            // Breathing room: a crowded line often rests here instead
            // of zigzagging, so margins stay clusters with gaps.
            if (rand() < 0.3) {
              continue;
            }
            const other: PlantSide = side === "left" ? "right" : "left";
            const otherCrowded = [...plantsRef.current, ...fresh].some(
              (plant) => plant.side === other && Math.abs(plant.line - at.line) <= 1,
            );
            // Both margins are full at this line: mostly rest, so the
            // foot stays a border rather than a hedge.
            if (otherCrowded) {
              if (rand() >= 0.28) {
                continue;
              }
              side = "bottom";
            } else {
              side = other;
            }
          }
        }
        // Phone growth draws on the full vocabulary; the paragraph
        // row already carries its own small varied specs.
        const placed = narrow && place.paragraph !== true ? narrowKind(spec, rand) : spec;
        fresh.push({
          id: `${now.toString(36)}-${Math.floor(rand() * 4294967296).toString(36)}`,
          kind: placed.kind,
          side,
          line: at.line,
          frac:
            narrow && place.paragraph === true
              ? 0.3 + rand() * 0.25
              : Math.min(1, Math.max(0, at.frac * (0.55 + rand() * 0.4))),
          fracX:
            side === "ground"
              ? Math.min(0.94, Math.max(0.06, rand()))
              : side === "bottom"
                ? Math.min(0.97, Math.max(0.03, rand()))
                : narrow
                  ? rand()
                  : 0.08 + rand() * 0.7,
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
      if (fresh.length > 0) {
        plantsRef.current = [...plantsRef.current, ...fresh];
        blobRef.current = null;
        setPlants(plantsRef.current);
        kick();
      }
    },
    [kick],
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
      setPlants([...plantsRef.current]);
      blobRef.current = null;
      // A gentle sound on growth, only when sound is on (the engine
      // itself stays silent otherwise).
      sound?.play("seed.reveal");
      kick();
    },
    [kick, releaseSeeds, sound],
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
      blobRef.current = null;
      timerRef.current = gardenTimerActivity(timerRef.current, Date.now());
      setElapsedMs(gardenTimerElapsed(timerRef.current, Date.now()));
      const at = measureCaret(next, caret);
      caretLineRef.current = at.line;
      keepCaretAboveBand(at.bottom);
      schedulePauseOpen(at.line);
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
    [addPlants, keepCaretAboveBand, measureCaret, schedulePauseOpen],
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

  const makeBlob = useCallback(async (): Promise<Blob> => {
    if (blobRef.current !== null && blobPlantsRef.current === plantsRef.current.length) {
      return blobRef.current;
    }
    const { serifFamily, monoFamily } = readGardenFonts();
    const currentText = textRef.current;
    const blob = await renderGardenPngBlob({
      text: currentText,
      plants: plantsRef.current,
      palette: readGardenPalette(),
      serifFamily,
      monoFamily,
      at: new Date(),
      wordCount: currentText.trim() === "" ? 0 : currentText.trim().split(/\s+/).length,
      timerLabel: formatGardenTimer(gardenTimerElapsed(timerRef.current, Date.now())),
      weave: !weaveOffRef.current,
      tendrils: !tendrilsOffRef.current,
    });
    blobRef.current = blob;
    blobPlantsRef.current = plantsRef.current.length;
    return blob;
  }, []);

  const saveImage = async () => {
    setBusy(true);
    try {
      const blob = await makeBlob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = gardenPngFileName(new Date());
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      sound?.play("share");
      toast("saved. a print of your garden.");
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
      const blob = await makeBlob();
      const file = new File([blob], gardenPngFileName(new Date()), { type: "image/png" });
      if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: "word garden." });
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
    blobRef.current = null;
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
          <Button type="button" variant="quiet" size="sm" onClick={insertFirstLine}>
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
          <div className="relative pl-8 pr-4 pb-24 pt-10 sm:px-16 sm:pb-24">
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
              The content carries bottom padding equal to this band
              (pb-24 against h-24), so text never hides behind it. Its
              paper matches the page, so no container shows; it only
              keeps foot ink and passing text behind the pinned band. */}
          <div
            ref={groundBandRef}
            data-testid="garden-ground"
            aria-hidden="true"
            className="garden-ground-band sticky z-10 h-24 bg-texture-paper pb-safe-6 sm:hidden"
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
          <Button type="button" variant="quiet" onClick={newSheet}>
            {confirmClear ? "clear for certain." : "new sheet"}
          </Button>
          {canShare ? (
            <Button type="button" variant="secondary" disabled={busy || words === 0} onClick={() => void shareImage()}>
              share
            </Button>
          ) : null}
          <Button type="button" variant="primary" disabled={busy || words === 0} onClick={() => void saveImage()}>
            {busy ? "making the image..." : "save as image"}
          </Button>
        </div>
      </div>
    </div>
  );
}
