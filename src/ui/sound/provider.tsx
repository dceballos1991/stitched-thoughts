"use client";

/*
  SoundProvider holds the engine and the persisted setting. Mount it
  around the app tree (src/app/providers.tsx); nothing mounts it yet.
  useSound outside a provider throws: a silent fallback would hide the
  miswiring, so there is deliberately no no-op path.
*/
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  SOUND_STORAGE_KEY,
  isSoundSetting,
  type SoundName,
  type SoundPlayOptions,
  type SoundSetting,
  type VoiceName,
} from "@/styles/sound-tokens";
import { useMediaQuery } from "../media-query";
import { SoundEngine, type BrushVoiceHandle } from "./engine";

export interface SoundApi {
  play(name: SoundName, opts?: SoundPlayOptions): boolean;
  /**
   * Start a continuous voice (hand.brush) and drive it with update().
   * Null where silence is required, or while a brush voice already runs.
   */
  startVoice(name: VoiceName): BrushVoiceHandle | null;
  setting: SoundSetting;
  setSetting(setting: SoundSetting): void;
  musicDuck(reason: "typing" | "sheet", active: boolean): void;
  musicEvent(name: "thread-knotted"): void;
  /** prefers-reduced-motion: knot.hover may only come from keyboard focus. */
  focusOnlyHover: boolean;
  /** same flag under its media-query name */
  reducedMotion: boolean;
}

export const SoundContext = createContext<SoundApi | null>(null);

function readStoredSetting(): SoundSetting {
  try {
    const raw = localStorage.getItem(SOUND_STORAGE_KEY);
    return isSoundSetting(raw) ? raw : "sounds";
  } catch {
    return "sounds";
  }
}

interface SettingStore {
  set(next: SoundSetting): void;
  subscribe(onChange: () => void): () => void;
  getSnapshot(): SoundSetting;
  getServerSnapshot(): SoundSetting;
}

/*
  The setting as an external store: the server snapshot is always the
  default ("sounds"), the client snapshot reads localStorage, so
  hydration agrees and then settles on the stored preference.
*/
function createSettingStore(): SettingStore {
  let value: SoundSetting = readStoredSetting();
  const listeners = new Set<() => void>();
  return {
    set(next) {
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(onChange) {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    getSnapshot: () => value,
    getServerSnapshot: () => "sounds",
  };
}

export function SoundProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createSettingStore);
  const setting = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const engineRef = useRef<SoundEngine | null>(null);
  const reducedRef = useRef(reducedMotion);

  const getEngine = useCallback((): SoundEngine | null => {
    if (typeof window === "undefined") {
      return null;
    }
    if (!engineRef.current) {
      engineRef.current = new SoundEngine();
    }
    return engineRef.current;
  }, []);

  /* The AudioContext itself still waits for the first user gesture. */
  useEffect(() => {
    getEngine()?.configure(setting);
  }, [getEngine, setting]);

  useEffect(() => {
    reducedRef.current = reducedMotion;
    engineRef.current?.setFocusOnlyHover(reducedMotion);
  }, [reducedMotion]);

  useEffect(() => {
    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  const setSetting = useCallback(
    (next: SoundSetting) => {
      store.set(next);
      try {
        localStorage.setItem(SOUND_STORAGE_KEY, next);
      } catch {
        /* storage unavailable: the setting still applies for this visit */
      }
      getEngine()?.setSetting(next);
    },
    [getEngine, store],
  );

  const play = useCallback(
    (name: SoundName, opts?: SoundPlayOptions): boolean => {
      const engine = getEngine();
      if (!engine) {
        return false;
      }
      engine.setFocusOnlyHover(reducedRef.current);
      return engine.play(name, opts);
    },
    [getEngine],
  );

  const startVoice = useCallback(
    (name: VoiceName): BrushVoiceHandle | null => {
      const engine = getEngine();
      if (!engine) {
        return null;
      }
      engine.setFocusOnlyHover(reducedRef.current);
      return engine.startVoice(name);
    },
    [getEngine],
  );

  const musicDuck = useCallback((reason: "typing" | "sheet", active: boolean) => {
    engineRef.current?.musicDuck(reason, active);
  }, []);

  const musicEvent = useCallback((name: "thread-knotted") => {
    engineRef.current?.musicEvent(name);
  }, []);

  const value = useMemo<SoundApi>(
    () => ({
      play,
      startVoice,
      setting,
      setSetting,
      musicDuck,
      musicEvent,
      focusOnlyHover: reducedMotion,
      reducedMotion,
    }),
    [play, startVoice, setting, setSetting, musicDuck, musicEvent, reducedMotion],
  );

  return <SoundContext.Provider value={value}>{children}</SoundContext.Provider>;
}

/*
  Non-throwing read for wrappers and product surfaces that also render in
  isolation (unit tests, the kit): inside the app a SoundProvider is
  always mounted, so this returns the live api there and null only where
  no provider was put above — where silence is the right behaviour.
*/
export function useSoundOptional(): SoundApi | null {
  return useContext(SoundContext);
}

export function useSound(): SoundApi {
  const api = useContext(SoundContext);
  if (api) {
    return api;
  }
  throw new Error(
    "useSound() has no <SoundProvider> above it. Wrap the app tree in <SoundProvider>...</SoundProvider> so sounds have an engine and a setting.",
  );
}
