"use client";

/*
  Sheet open/close sound for Dialog and Drawer (docs/SOUND.md): a user
  transition false -> true plays sheet.open and ducks the music under
  the sheet; true -> false plays sheet.close and releases the duck.
  Mounting already open (defaultOpen, a controlled initial true) never
  sounds. Controlled changes made by the parent from a user gesture
  (a button that sets open state) are caught by watching the `open`
  prop; the onOpenChange path catches uncontrolled use. One previous-
  value ref shared by both paths means a transition sounds once.
  A parent-close cascade (a nested sheet closing because its parent
  closed) is not a user action and stays silent.
*/
import { useCallback, useEffect, useRef } from "react";
import { useSoundOptional } from "./provider";

export interface SheetOpenChangeDetails {
  reason?: string;
  canceled?: boolean;
}

export function useSheetSound({
  open,
  defaultOpen,
  onOpenChange,
}: {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: ((open: boolean, details?: SheetOpenChangeDetails) => void) | undefined;
}): (open: boolean, details?: SheetOpenChangeDetails) => void {
  const sound = useSoundOptional();
  const wasOpenRef = useRef<boolean>(open ?? defaultOpen ?? false);

  const soundFor = useCallback(
    (next: boolean) => {
      if (sound === null) {
        return;
      }
      sound.play(next ? "sheet.open" : "sheet.close");
      sound.musicDuck("sheet", next);
    },
    [sound],
  );

  /* Controlled prop changes from the parent (often a user gesture). */
  useEffect(() => {
    if (open === undefined || wasOpenRef.current === open) {
      return;
    }
    wasOpenRef.current = open;
    soundFor(open);
  }, [open, soundFor]);

  return (next: boolean, details?: SheetOpenChangeDetails) => {
    onOpenChange?.(next, details as never);
    /* Controlled: the prop effect sounds when the change lands, so a
       canceled change (the prop never moves) stays silent. Uncontrolled:
       this handler is the only transition signal. */
    if (open !== undefined) {
      return;
    }
    if (wasOpenRef.current !== next) {
      wasOpenRef.current = next;
      if (details?.reason !== "parent-close" && details?.canceled !== true) {
        soundFor(next);
      }
    }
  };
}
