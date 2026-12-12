"use client";

/*
  Composer and publish sounds (docs/SOUND.md), shared by the stitch
  composer and the new-thread sheet:
  - keystrokes by kind, modifier shortcuts ignored (the engine's rate
    limits absorb autorepeat);
  - the music ducks while typing and releases 1.4 s after the last key;
  - type.limit once when the word limit is reached, re-armed only after
    the count drops 5 words under the limit;
  - publish sequels on timers so the foreground rules let each moment
    sound: day.seal 350 ms after the publish that first keeps today,
    spool.empty once the spool runs dry (after the seal's window when
    both land on the same publish).
*/
import { useCallback, useEffect, useRef, type KeyboardEvent } from "react";
import { useSoundOptional, type SoundName } from "@/ui";

export const TYPING_DUCK_RELEASE_MS = 1400;
export const SEAL_DELAY_MS = 350;
export const SPOOL_DELAY_MS = 400;
export const LIMIT_REARM_WORDS = 5;

/** Map a keydown key to its typing sound, or null when the key makes none. */
export function typingSoundForKey(key: string): SoundName | null {
  if (key === "Backspace" || key === "Delete") {
    return "type.erase";
  }
  if (key === "Enter") {
    return "type.newline";
  }
  if (key === " ") {
    return "type.space";
  }
  if (key.length !== 1) {
    return null;
  }
  return /[\p{L}\p{N}]/u.test(key) ? "type.letter" : "type.punct";
}

export function useTypingSound(): { onKeyDown: (event: KeyboardEvent) => void } {
  const sound = useSoundOptional();
  const releaseRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (releaseRef.current !== null) {
        clearTimeout(releaseRef.current);
        releaseRef.current = null;
        sound?.musicDuck("typing", false);
      }
    };
  }, [sound]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || sound === null) {
        return;
      }
      const name = typingSoundForKey(event.key);
      if (name !== null) {
        sound.play(name);
      }
      sound.musicDuck("typing", true);
      if (releaseRef.current !== null) {
        clearTimeout(releaseRef.current);
      }
      releaseRef.current = setTimeout(() => {
        releaseRef.current = null;
        sound.musicDuck("typing", false);
      }, TYPING_DUCK_RELEASE_MS);
    },
    [sound],
  );

  return { onKeyDown };
}

/** type.limit once per approach to the limit; re-arms 5 words under it. */
export function useWordLimitSound(count: number, limit: number): void {
  const sound = useSoundOptional();
  const spentRef = useRef(false);

  useEffect(() => {
    if (limit > 0 && count >= limit) {
      if (!spentRef.current) {
        spentRef.current = true;
        sound?.play("type.limit");
      }
    } else if (limit > 0 && count <= limit - LIMIT_REARM_WORDS) {
      spentRef.current = false;
    }
  }, [count, limit, sound]);
}

/**
 * The timed sequels to a publish. `seal` is the caller-computed flip of
 * keptToday (false before this publish, kept by it); `spoolEmpty` is
 * today's words reaching zero through this publish.
 */
export function usePublishSequelSounds(): (sequel: { seal: boolean; spoolEmpty: boolean }) => void {
  const sound = useSoundOptional();
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  /* No unmount cleanup: publishing a new thread navigates away at once,
     unmounting this composer before the seal lands. The sequel is a
     consequence of a publish that already happened, and the engine
     (mounted above the router) outlives the page, so the timers fire. */

  return useCallback(
    (sequel: { seal: boolean; spoolEmpty: boolean }) => {
      if (sound === null) {
        return;
      }
      const schedule = (ms: number, name: SoundName) => {
        const timer = setTimeout(() => {
          timersRef.current.delete(timer);
          sound.play(name);
        }, ms);
        timersRef.current.add(timer);
      };
      if (sequel.seal) {
        schedule(SEAL_DELAY_MS, "day.seal");
      }
      if (sequel.spoolEmpty) {
        /* Past the seal's foreground window when both follow one publish. */
        schedule(sequel.seal ? SEAL_DELAY_MS + SPOOL_DELAY_MS : SPOOL_DELAY_MS, "spool.empty");
      }
    },
    [sound],
  );
}
