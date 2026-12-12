"use client";

/*
  Open/close sound for the light overlays (Menu, Popover; wave 2 W2):
  the sheet hook's sibling without the music duck. A user-caused
  transition plays the surface's open or close cue; mounting already
  open, hover opens, background dismissals (focus-out, window blur,
  anchor hidden, a parent closing) and imperative controller changes
  stay silent (docs/SOUND.md: silence is a mix element). One
  previous-value ref shared by the controlled-prop path and the
  onOpenChange path means a transition sounds once: controlled
  changes sound when the prop lands (the parent's gesture), uncontrolled
  changes sound in the handler, filtered by the SDK's reason.
*/
import { useCallback, useEffect, useRef } from "react";
import type { SoundName } from "@/styles/sound-tokens";
import { useSoundOptional } from "./provider";

export interface OpenChangeDetails {
  reason?: string;
  canceled?: boolean;
}

/*
 * Reasons a person caused the transition. Opens: the trigger press
 * (pointer or keyboard) and keyboard shortcuts; a hover open never
 * sounds. Closes: every deliberate dismissal. Everything else (focus
 * leaving, the window blurring, the anchor unmounting, an imperative
 * controller write) is the world moving, not the hand.
 */
const OPEN_REASONS = new Set(["trigger-press", "shortcut"]);
const CLOSE_REASONS = new Set([
  "trigger-press",
  "item-press",
  "outside-press",
  "escape-key",
  "close-press",
  "back",
  "shortcut",
  "swipe",
]);

function isUserTransition(next: boolean, details?: OpenChangeDetails): boolean {
  if (details?.canceled === true) {
    return false;
  }
  if (details === undefined || details.reason === undefined) {
    return true;
  }
  return next ? OPEN_REASONS.has(details.reason) : CLOSE_REASONS.has(details.reason);
}

export function useOpenSound({
  open,
  defaultOpen,
  onOpenChange,
  openName,
  closeName,
}: {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: ((open: boolean, details?: OpenChangeDetails) => void) | undefined;
  openName: SoundName;
  closeName: SoundName;
}): (open: boolean, details?: OpenChangeDetails) => void {
  const sound = useSoundOptional();
  const wasOpenRef = useRef<boolean>(open ?? defaultOpen ?? false);

  const soundFor = useCallback(
    (next: boolean) => {
      if (sound === null) {
        return;
      }
      sound.play(next ? openName : closeName);
    },
    [sound, openName, closeName],
  );

  /* Controlled prop changes from the parent (often a user gesture). */
  useEffect(() => {
    if (open === undefined || wasOpenRef.current === open) {
      return;
    }
    wasOpenRef.current = open;
    soundFor(open);
  }, [open, soundFor]);

  return (next: boolean, details?: OpenChangeDetails) => {
    onOpenChange?.(next, details as never);
    /* Controlled: the prop effect sounds when the change lands, so a
       canceled change (the prop never moves) stays silent. Uncontrolled:
       this handler is the only transition signal. */
    if (open !== undefined) {
      return;
    }
    if (wasOpenRef.current !== next) {
      wasOpenRef.current = next;
      if (isUserTransition(next, details)) {
        soundFor(next);
      }
    }
  };
}
