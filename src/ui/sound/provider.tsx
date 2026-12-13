"use client";

/*
  SoundProvider holds the engine and the persisted setting. Mount it
  around the app tree (src/app/providers.tsx).
  useSound outside a provider throws: a silent fallback would hide the
  miswiring, so there is deliberately no no-op path.

  Sound is OFF by default (D-18, Gate S): an unset per-account key
  means off and no AudioContext is built. The setting persists per
  account under `st-sound:${accountHash}` (SHA-256 of the account id,
  hex; `st-sound:signed-out` when signed out) so one writer's choice
  never shows to the next account on a shared device (plan 15/S17).
  `accountId` is optional for back-compat with existing mounts:
  omitted means the signed-out partition. Plan 14a wires providers.tsx
  to pass the current `me.id` (null when signed out); changing it
  re-reads the new account's key and resets the in-memory mode.
  The legacy bare `st-sound` key is not migrated: unset per-account
  keys start silent, which is the D-18 fresh-install behaviour.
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
import type { GardenApi } from "./garden";

export interface SoundApi {
  /**
   * Per-account partition (plan 15): the account this provider is
   * bound to (null = signed-out), its resolved storage key (null
   * until a hashed key resolves), and whether this account has an
   * explicit stored setting. Optional so test doubles stay valid;
   * the real provider always sets them.
   */
  accountId?: string | null;
  storageKey?: string | null;
  hasExplicitSetting?: boolean;
  play(name: SoundName, opts?: SoundPlayOptions): boolean;
  /**
   * Start a continuous voice (hand.brush) and drive it with update().
   * Null where silence is required, or while a brush voice already runs.
   */
  startVoice(name: VoiceName): BrushVoiceHandle | null;
  /** Word-garden voices (wave 6): deterministic sprout/bloom/seeds
   *  cues and the breeze bed, behind the garden rate limiter and the
   *  same master gates as play() (off, no gesture yet, hidden tab). */
  garden: GardenApi;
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

/** SHA-256 hex of an account id: the per-account partition hash (S17). */
export async function accountHashForId(accountId: string): Promise<string> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (subtle) {
      const digest = await subtle.digest("SHA-256", new TextEncoder().encode(accountId));
      return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    }
  } catch {
    /* fall through to the partition-only fallback below */
  }
  // Non-secure contexts lack crypto.subtle. The hash only partitions
  // localStorage keys (never a credential), so a sync FNV-1a fold
  // keeps the raw id out of storage there.
  let hash = 0x811c9dc5;
  for (let i = 0; i < accountId.length; i += 1) {
    hash ^= accountId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  let hash2 = 0x84222325;
  for (let i = accountId.length - 1; i >= 0; i -= 1) {
    hash2 ^= accountId.charCodeAt(i);
    hash2 = Math.imul(hash2, 0x01000193);
  }
  return `${(hash >>> 0).toString(16).padStart(8, "0")}${(hash2 >>> 0).toString(16).padStart(8, "0")}`;
}

/** The per-account sound storage key: `st-sound:signed-out` or `st-sound:<sha256 hex>`. */
export function soundStorageKeyForAccount(accountId: string | null): Promise<string> {
  if (accountId === null) {
    return Promise.resolve(`${SOUND_STORAGE_KEY}:signed-out`);
  }
  return accountHashForId(accountId).then((hash) => `${SOUND_STORAGE_KEY}:${hash}`);
}

function readStoredSetting(key: string): SoundSetting | null {
  try {
    const raw = localStorage.getItem(key);
    return isSoundSetting(raw) ? raw : null;
  } catch {
    return null;
  }
}

interface SoundState {
  setting: SoundSetting;
  storageKey: string | null;
  hasExplicitSetting: boolean;
}

const SERVER_SOUND_STATE: SoundState = {
  setting: "off",
  storageKey: null,
  hasExplicitSetting: false,
};

interface SoundStateStore {
  set(patch: Partial<SoundState>): void;
  subscribe(onChange: () => void): () => void;
  getSnapshot(): SoundState;
  getServerSnapshot(): SoundState;
}

/*
  The sound state as an external store: the server snapshot is always
  the off default (D-18), the client settles on the account's stored
  preference once its per-account key resolves, so hydration agrees
  (off) and then applies what this account chose. Keeping key and
  explicitness in the store means account switches reset through
  store updates from the resolution callback, never effect setState.
*/
function createSoundStateStore(): SoundStateStore {
  let value: SoundState = { ...SERVER_SOUND_STATE };
  const listeners = new Set<() => void>();
  return {
    set(patch) {
      value = { ...value, ...patch };
      listeners.forEach((listener) => listener());
    },
    subscribe(onChange) {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    getSnapshot: () => value,
    getServerSnapshot: () => SERVER_SOUND_STATE,
  };
}

export function SoundProvider({
  children,
  accountId,
}: {
  children: ReactNode;
  /** Account partition (`me.id`); omitted or null is the signed-out partition. */
  accountId?: string | null;
}) {
  const effectiveAccountId = accountId ?? null;
  const [store] = useState(createSoundStateStore);
  const soundState = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getServerSnapshot,
  );
  const { setting, storageKey, hasExplicitSetting } = soundState;
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const engineRef = useRef<SoundEngine | null>(null);
  const reducedRef = useRef(reducedMotion);
  const keyRef = useRef<string | null>(null);
  const pendingRef = useRef<SoundSetting | null>(null);
  const generationRef = useRef(0);

  const getEngine = useCallback((): SoundEngine | null => {
    if (typeof window === "undefined") {
      return null;
    }
    if (!engineRef.current) {
      engineRef.current = new SoundEngine();
    }
    return engineRef.current;
  }, []);

  /*
    Identity change (S17): mute at once, then resolve the new
    account's key and settle on its stored setting (unset = off).
    A stale resolution (account switched again mid-hash) is dropped.
    A setting chosen while the hash was pending is applied and
    persisted under the resolved key instead of the stored value.
  */
  useEffect(() => {
    const generation = ++generationRef.current;
    keyRef.current = null;
    pendingRef.current = null;
    store.set({ setting: "off", storageKey: null, hasExplicitSetting: false });
    engineRef.current?.setSetting("off");
    void soundStorageKeyForAccount(effectiveAccountId).then((key) => {
      if (generationRef.current !== generation) {
        return;
      }
      keyRef.current = key;
      const pending = pendingRef.current;
      if (pending !== null) {
        pendingRef.current = null;
        store.set({ setting: pending, storageKey: key, hasExplicitSetting: true });
        try {
          localStorage.setItem(key, pending);
        } catch {
          /* storage unavailable: the setting still applies for this visit */
        }
        engineRef.current?.setSetting(pending);
        return;
      }
      const stored = readStoredSetting(key);
      const next: SoundSetting = stored ?? "off";
      store.set({ setting: next, storageKey: key, hasExplicitSetting: stored !== null });
      engineRef.current?.setSetting(next);
    });
  }, [effectiveAccountId, store]);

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
      store.set({ setting: next, hasExplicitSetting: true });
      const key = keyRef.current;
      if (key) {
        try {
          localStorage.setItem(key, next);
        } catch {
          /* storage unavailable: the setting still applies for this visit */
        }
      } else {
        /* Key still resolving: persist under it once it lands. */
        pendingRef.current = next;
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

  const garden = useMemo<GardenApi>(
    () => ({
      sprout: (species: string, seed: number): boolean => getEngine()?.gardenSprout(species, seed) ?? false,
      grow: (species: string, seed: number): boolean => getEngine()?.gardenGrow(species, seed) ?? false,
      bloom: (seed: number): boolean => getEngine()?.gardenBloom(seed) ?? false,
      seeds: (): boolean => getEngine()?.gardenSeeds() ?? false,
      gust: (strength: number): boolean => getEngine()?.gardenGust(strength) ?? false,
      activity: (active: boolean): void => {
        getEngine()?.gardenActivity(active);
      },
      type: (kind) => getEngine()?.gardenType(kind) ?? false,
      duckTyping: (active: boolean): void => {
        getEngine()?.gardenDuckTyping(active);
      },
      enterGarden: (): void => {
        getEngine()?.enterGarden();
      },
      leaveGarden: (): void => {
        getEngine()?.leaveGarden();
      },
    }),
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
      accountId: effectiveAccountId,
      storageKey,
      hasExplicitSetting,
      play,
      startVoice,
      garden,
      setting,
      setSetting,
      musicDuck,
      musicEvent,
      focusOnlyHover: reducedMotion,
      reducedMotion,
    }),
    [
      effectiveAccountId,
      storageKey,
      hasExplicitSetting,
      play,
      startVoice,
      garden,
      setting,
      setSetting,
      musicDuck,
      musicEvent,
      reducedMotion,
    ],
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
