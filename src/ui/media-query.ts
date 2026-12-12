"use client";

import { useCallback, useSyncExternalStore } from "react";

/** Whether a media query currently matches. False on the server and where matchMedia is unavailable. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (typeof window.matchMedia !== "function") {
        return () => {};
      }
      const media = window.matchMedia(query);
      media.addEventListener("change", onStoreChange);
      return () => media.removeEventListener("change", onStoreChange);
    },
    [query],
  );
  const getSnapshot = useCallback(
    () => (typeof window.matchMedia === "function" ? window.matchMedia(query).matches : false),
    [query],
  );
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

/** Narrow = phone-width or a coarse (touch) pointer. The one query every sheet switches on. */
export const NARROW_MEDIA_QUERY = "(max-width: 639px), (pointer: coarse)";

/** Wide breakpoint: matches `--breakpoint-wide` in src/app/globals.css. */
export const WIDE_MEDIA_QUERY = "(min-width: 64.0625rem)";

export function useIsNarrow(): boolean {
  return useMediaQuery(NARROW_MEDIA_QUERY);
}
