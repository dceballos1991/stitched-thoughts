"use client";

/*
  Composer and publish sounds (docs/SOUND.md), shared by the stitch
  composer and the new-thread sheet:
  - keystrokes by kind, modifier shortcuts ignored (the engine's rate
    limits absorb autorepeat);
  - the music ducks only on text-changing input and this hook owns the
    single release clock: duck(false) 1.4 s after the last text change
    (the engine releases on duck(false) with no hold of its own);
  - input events cover IME and virtual keyboards, whose keydowns carry
    no usable key: a value change with no preceding keydown sounds and
    ducks from the delta, while paste stays silent;
  - type.limit once when the word limit is reached, re-armed only after
    the count drops 5 words under the limit;
  - publish sequels on timers so the foreground rules let each moment
    sound: day.seal 350 ms after the publish that first keeps today,
    spool.empty once the spool runs dry (after the seal's window when
    both land on the same publish).
*/
import { useCallback, useEffect, useRef, type FormEvent, type KeyboardEvent } from "react";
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

/** Largest value jump still read as typing rather than a paste or fill. */
export const TYPING_INPUT_MAX_DELTA = 20;

/** The typing sound for a value change, or null when it should stay silent. */
export function inputSoundForDelta(previous: string, next: string): SoundName | null {
  if (next === previous) {
    return null;
  }
  if (Math.abs(next.length - previous.length) > TYPING_INPUT_MAX_DELTA) {
    return null;
  }
  if (next.length < previous.length) {
    return "type.erase";
  }
  const inserted = next[previous.length] ?? next.charAt(next.length - 1);
  if (inserted === "\n") {
    return "type.newline";
  }
  if (inserted === " " || inserted === "\u00a0") {
    return "type.space";
  }
  return /[\p{L}\p{N}]/u.test(inserted) ? "type.letter" : "type.punct";
}

export function useTypingSound(): {
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onInput: (event: FormEvent<HTMLTextAreaElement>) => void;
} {
  const sound = useSoundOptional();
  const releaseRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const baselineRef = useRef<string | null>(null);
  const pendingKeyAtRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (releaseRef.current !== null) {
        clearTimeout(releaseRef.current);
        releaseRef.current = null;
        sound?.musicDuck("typing", false);
      }
    };
  }, [sound]);

  const duck = useCallback(() => {
    if (sound === null) {
      return;
    }
    sound.musicDuck("typing", true);
    if (releaseRef.current !== null) {
      clearTimeout(releaseRef.current);
    }
    releaseRef.current = setTimeout(() => {
      releaseRef.current = null;
      sound.musicDuck("typing", false);
    }, TYPING_DUCK_RELEASE_MS);
  }, [sound]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.ctrlKey || event.metaKey || event.altKey || sound === null) {
        return;
      }
      /* Only text-changing keys sound or duck: Shift, arrows, Home,
         Escape and "Unidentified" (IME/virtual keyboards) stay quiet
         here; their commits arrive as input events below. */
      const name = typingSoundForKey(event.key);
      if (name === null) {
        return;
      }
      sound.play(name);
      baselineRef.current = event.currentTarget.value;
      pendingKeyAtRef.current = Date.now();
      duck();
    },
    [duck, sound],
  );

  const onInput = useCallback(
    (event: FormEvent<HTMLTextAreaElement>) => {
      const value = event.currentTarget.value;
      const previous = baselineRef.current ?? "";
      baselineRef.current = value;
      if (sound === null) {
        return;
      }
      const inputType = (event.nativeEvent as InputEvent).inputType;
      if (inputType === "insertFromPaste" || inputType === "insertReplacement" || inputType === "deleteByCut") {
        pendingKeyAtRef.current = null;
        return;
      }
      /* The input event right after a handled keydown is that key's echo. */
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
      if (name === null) {
        return;
      }
      sound.play(name);
      duck();
    },
    [duck, sound],
  );

  return { onKeyDown, onInput };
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
