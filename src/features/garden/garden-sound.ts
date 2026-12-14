"use client";

/*
  Garden sound wiring (wave 6, extended garden-sound3): the one hook
  garden.tsx calls. Mounting enters garden mode (the engine rests the
  page music there; the garden ambience takes its place). Typing keys
  and IME commits sound as organic garden taps by key class — the page
  nib never sounds on /garden — coalesced by the engine's typing
  scheduler, and fast typing ducks the ambience. Typing also wakes the
  ambience bed; planted growth sprouts (the engine's garden scheduler
  merges a fast burst into one rustle); grow beats answer softly; a
  pause that opens buds blooms once for the batch; drifting seeds puff
  and stir a gust. Growth sounds hook to the garden-perf scheduler's
  SPROUT/GROW starts, never to raw keystrokes, so sound follows the
  visible growth. The bed fades out after a long idle and while sound
  is off, and unmount releases it. Callbacks keep a stable identity
  (refs, no deps churn), so the garden's draw loop never re-subscribes
  when the sound setting changes.
*/
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  gardenTypeKindForSound,
  useSoundOptional,
  type GardenTypeKind,
  type SoundApi,
} from "@/ui";
import { inputSoundForDelta, typingSoundForKey } from "@/features/compose/sound-hooks";

/** Idle before the breeze bed fades out, ms. */
export const GARDEN_WIND_IDLE_MS = 12000;
/** Gust strength when seeds drift on the pause. */
export const GARDEN_SEED_GUST = 0.45;

const GUST_MIN_DELAY_MS = 18000;
const GUST_RANDOM_MS = 12000;

/** Sounded taps inside the window that read as fast typing (duck). */
export const GARDEN_DUCK_BURST_COUNT = 5;
export const GARDEN_DUCK_WINDOW_MS = 1200;
/** Quiet before the ambience duck releases, ms. */
export const GARDEN_DUCK_RELEASE_MS = 1400;

/** Whether these tap times (ms) already read as typing fast at `now`. */
export function isFastGardenTyping(tapTimesMs: readonly number[], now: number): boolean {
  let recent = 0;
  for (const at of tapTimesMs) {
    if (now - at < GARDEN_DUCK_WINDOW_MS) {
      recent += 1;
    }
  }
  return recent >= GARDEN_DUCK_BURST_COUNT;
}

/** The voice a plant earns: its border species, else its kind. */
export function speciesForPlant(plant: { species?: string; kind: string }): string {
  return plant.species ?? plant.kind;
}

export interface GardenSoundHandlers {
  onTyping(): void;
  onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void;
  onInput(event: FormEvent<HTMLTextAreaElement>): void;
  onPlantsPlanted(plants: readonly { species?: string; kind: string; seed: number }[]): void;
  onGrow(plant: { species?: string; kind: string; seed: number }): void;
  onBudsOpened(buds: readonly { seed: number }[]): void;
  onSeedsReleased(): void;
  onWithered(plants: readonly { seed: number }[]): void;
}

/** Quietest gap between wither rustles, ms: one soft swell per batch. */
export const GARDEN_WITHER_MIN_MS = 3000;
/** Breeze swell a wither batch earns: a dry-leaf whisper, well under seeds. */
export const GARDEN_WITHER_GUST = 0.22;

export function useGardenSound(): GardenSoundHandlers {
  const sound = useSoundOptional();
  const soundRef = useRef<SoundApi | null>(sound);
  useEffect(() => {
    soundRef.current = sound;
  }, [sound]);
  const idleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gustRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRef = useRef(false);
  const enteredRef = useRef(false);
  const tapTimesRef = useRef<number[]>([]);
  const duckedRef = useRef(false);
  const duckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const baselineRef = useRef<string | null>(null);
  const pendingKeyAtRef = useRef<number | null>(null);
  const lastWitherAtRef = useRef<number | null>(null);

  const live = useCallback((): SoundApi | null => {
    const api = soundRef.current;
    return api !== null && api.setting !== "off" ? api : null;
  }, []);

  const clearTimers = useCallback((): void => {
    if (idleRef.current !== null) {
      clearTimeout(idleRef.current);
      idleRef.current = null;
    }
    if (gustRef.current !== null) {
      clearTimeout(gustRef.current);
      gustRef.current = null;
    }
  }, []);

  const releaseDuck = useCallback((): void => {
    if (duckTimerRef.current !== null) {
      clearTimeout(duckTimerRef.current);
      duckTimerRef.current = null;
    }
    tapTimesRef.current = [];
    if (duckedRef.current) {
      duckedRef.current = false;
      soundRef.current?.garden.duckTyping(false);
    }
  }, []);

  const rest = useCallback((): void => {
    clearTimers();
    releaseDuck();
    if (activeRef.current) {
      activeRef.current = false;
      soundRef.current?.garden.activity(false);
    }
  }, [clearTimers, releaseDuck]);

  /** One organic tap by key class, with the fast-typing ambience duck. */
  const tap = useCallback(
    (kind: GardenTypeKind): void => {
      const api = live();
      if (api === null || !api.garden.type(kind)) {
        return;
      }
      const now = Date.now();
      tapTimesRef.current = [...tapTimesRef.current.filter((at) => now - at < GARDEN_DUCK_WINDOW_MS), now];
      if (isFastGardenTyping(tapTimesRef.current, now)) {
        if (!duckedRef.current) {
          duckedRef.current = true;
          api.garden.duckTyping(true);
        }
        if (duckTimerRef.current !== null) {
          clearTimeout(duckTimerRef.current);
        }
        duckTimerRef.current = setTimeout(() => {
          duckTimerRef.current = null;
          releaseDuck();
        }, GARDEN_DUCK_RELEASE_MS);
      }
    },
    [live, releaseDuck],
  );

  const wake = useCallback((): void => {
    const api = live();
    if (api === null) {
      return;
    }
    if (!activeRef.current) {
      activeRef.current = true;
      api.garden.activity(true);
      /* Occasional gentle swells while writing, spaced well apart so
         the bed stays a bed and never becomes a loop you notice. */
      function armGust(): void {
        gustRef.current = setTimeout(() => {
          gustRef.current = null;
          const current = live();
          if (current !== null && activeRef.current) {
            current.garden.gust(0.3 + Math.random() * 0.4);
            armGust();
          }
        }, GUST_MIN_DELAY_MS + Math.random() * GUST_RANDOM_MS);
      }
      armGust();
    }
    if (idleRef.current !== null) {
      clearTimeout(idleRef.current);
    }
    idleRef.current = setTimeout(() => {
      idleRef.current = null;
      rest();
    }, GARDEN_WIND_IDLE_MS);
  }, [live, rest]);

  const onPlantsPlanted = useCallback(
    (plants: readonly { species?: string; kind: string; seed: number }[]): void => {
      wake();
      const api = live();
      if (api === null) {
        return;
      }
      for (const plant of plants.slice(0, 6)) {
        api.garden.sprout(speciesForPlant(plant), plant.seed);
      }
    },
    [live, wake],
  );

  /* Garden keystrokes: organic taps by key class, never the page nib.
     Modifier shortcuts and non-text keys stay quiet; IME and virtual
     keyboards arrive through onInput below (same echo rule as the
     composer hook: the input right after a handled keydown is its echo). */
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>): void => {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const name = typingSoundForKey(event.key);
      const kind = name === null ? null : gardenTypeKindForSound(name);
      if (kind === null) {
        return;
      }
      baselineRef.current = event.currentTarget.value;
      pendingKeyAtRef.current = Date.now();
      tap(kind);
    },
    [tap],
  );

  const onInput = useCallback(
    (event: FormEvent<HTMLTextAreaElement>): void => {
      const value = event.currentTarget.value;
      const previous = baselineRef.current ?? "";
      baselineRef.current = value;
      const inputType = (event.nativeEvent as InputEvent).inputType;
      if (inputType === "insertFromPaste" || inputType === "insertReplacement" || inputType === "deleteByCut") {
        pendingKeyAtRef.current = null;
        return;
      }
      if (
        pendingKeyAtRef.current !== null &&
        Date.now() - pendingKeyAtRef.current < 100 &&
        value !== previous
      ) {
        pendingKeyAtRef.current = null;
        return;
      }
      pendingKeyAtRef.current = null;
      const name = inputSoundForDelta(previous, value);
      const kind = name === null ? null : gardenTypeKindForSound(name);
      if (kind !== null) {
        tap(kind);
      }
    },
    [tap],
  );

  const onGrow = useCallback(
    (plant: { species?: string; kind: string; seed: number }): void => {
      live()?.garden.grow(speciesForPlant(plant), plant.seed);
    },
    [live],
  );

  const onBudsOpened = useCallback(
    (buds: readonly { seed: number }[]): void => {
      const first = buds[0];
      if (first === undefined) {
        return;
      }
      live()?.garden.bloom(first.seed);
    },
    [live],
  );

  const onSeedsReleased = useCallback((): void => {
    const api = live();
    if (api === null) {
      return;
    }
    api.garden.seeds();
    api.garden.gust(GARDEN_SEED_GUST);
  }, [live]);

  /* A wither batch (deleted words): one soft dry-leaf swell for the
     whole batch, rate-limited here so a deletion spree stays a
     whisper, never a rustle per plant. */
  const onWithered = useCallback(
    (plants: readonly { seed: number }[]): void => {
      if (plants.length === 0) {
        return;
      }
      const api = live();
      if (api === null) {
        return;
      }
      const now = Date.now();
      if (lastWitherAtRef.current !== null && now - lastWitherAtRef.current < GARDEN_WITHER_MIN_MS) {
        return;
      }
      lastWitherAtRef.current = now;
      api.garden.gust(GARDEN_WITHER_GUST);
    },
    [live],
  );

  /* Garden mode (garden-sound3): entering rests the page music in the
     engine; leaving brings it back. Entered once, the first time the
     setting is on while mounted, so an off-by-default visit stays
     silent here and turning sound on in the garden still enters. */
  useEffect(() => {
    if (sound !== null && sound.setting !== "off" && !enteredRef.current) {
      enteredRef.current = true;
      sound.garden.enterGarden();
    }
  }, [sound]);

  /* Sound off: stop the clocks (the engine stops the bed itself). */
  useEffect(() => {
    if (sound?.setting === "off") {
      clearTimers();
      releaseDuck();
      activeRef.current = false;
    }
  }, [sound?.setting, clearTimers, releaseDuck]);

  useEffect(() => {
    return () => {
      clearTimers();
      releaseDuck();
      activeRef.current = false;
      soundRef.current?.garden.activity(false);
      if (enteredRef.current) {
        enteredRef.current = false;
        soundRef.current?.garden.leaveGarden();
      }
    };
  }, [clearTimers, releaseDuck]);

  return useMemo<GardenSoundHandlers>(
    () => ({
      onTyping: wake,
      onKeyDown,
      onInput,
      onPlantsPlanted,
      onGrow,
      onBudsOpened,
      onSeedsReleased,
      onWithered,
    }),
    [wake, onKeyDown, onInput, onPlantsPlanted, onGrow, onBudsOpened, onSeedsReleased, onWithered],
  );
}
