"use client";

/*
  Garden sound wiring (wave 6): the one hook garden.tsx calls. Typing
  wakes the breeze bed; planted growth sprouts (the engine's garden
  scheduler merges a fast burst into one rustle); a pause that opens
  buds blooms once for the batch; drifting seeds puff and stir a
  gust. The bed fades out after a long idle and while sound is off,
  and unmount releases it. Callbacks keep a stable identity (refs,
  no deps churn), so the garden's draw loop never re-subscribes when
  the sound setting changes.
*/
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useSoundOptional, type SoundApi } from "@/ui";

/** Idle before the breeze bed fades out, ms. */
export const GARDEN_WIND_IDLE_MS = 12000;
/** Gust strength when seeds drift on the pause. */
export const GARDEN_SEED_GUST = 0.45;

const GUST_MIN_DELAY_MS = 18000;
const GUST_RANDOM_MS = 12000;

/** The voice a plant earns: its border species, else its kind. */
export function speciesForPlant(plant: { species?: string; kind: string }): string {
  return plant.species ?? plant.kind;
}

export interface GardenSoundHandlers {
  onTyping(): void;
  onPlantsPlanted(plants: readonly { species?: string; kind: string; seed: number }[]): void;
  onBudsOpened(buds: readonly { seed: number }[]): void;
  onSeedsReleased(): void;
}

export function useGardenSound(): GardenSoundHandlers {
  const sound = useSoundOptional();
  const soundRef = useRef<SoundApi | null>(sound);
  useEffect(() => {
    soundRef.current = sound;
  }, [sound]);
  const idleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gustRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRef = useRef(false);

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

  const rest = useCallback((): void => {
    clearTimers();
    if (activeRef.current) {
      activeRef.current = false;
      soundRef.current?.garden.activity(false);
    }
  }, [clearTimers]);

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

  /* Sound off: stop the clocks (the engine stops the bed itself). */
  useEffect(() => {
    if (sound?.setting === "off") {
      clearTimers();
      activeRef.current = false;
    }
  }, [sound?.setting, clearTimers]);

  useEffect(() => {
    return () => {
      clearTimers();
      activeRef.current = false;
      soundRef.current?.garden.activity(false);
    };
  }, [clearTimers]);

  return useMemo<GardenSoundHandlers>(
    () => ({ onTyping: wake, onPlantsPlanted, onBudsOpened, onSeedsReleased }),
    [wake, onPlantsPlanted, onBudsOpened, onSeedsReleased],
  );
}
