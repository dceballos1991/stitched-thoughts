"use client";

// Direction-a prototype switch: visiting /me?me=a (or /settings?me=a)
// stores the flag in localStorage and a cookie, and every surface that
// reads it renders the calm redesign from then on. Without the flag the
// default surfaces render unchanged. Reading rides
// useSyncExternalStore: the server snapshot is false (the default
// paints first, hydration agrees), then the client snapshot — URL
// param or stored flag — settles in.
import { useEffect, useSyncExternalStore } from "react";

export const ME_PROTOTYPE_ID = "a";
const STORAGE_KEY = "st-me-proto";
const COOKIE_NAME = "st-me-proto";

function readCookie(): string | null {
  const match = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE_NAME}=`));
  return match === undefined ? null : decodeURIComponent(match.slice(COOKIE_NAME.length + 1));
}

function storeFlag(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, ME_PROTOTYPE_ID);
  } catch {
    /* private mode: the cookie below still carries it */
  }
  document.cookie = `${COOKIE_NAME}=${ME_PROTOTYPE_ID}; path=/; max-age=${60 * 60 * 24 * 30}; samesite=lax`;
}

function storedFlag(): boolean {
  try {
    if (window.localStorage.getItem(STORAGE_KEY) === ME_PROTOTYPE_ID) {
      return true;
    }
  } catch {
    /* fall through to the cookie */
  }
  return readCookie() === ME_PROTOTYPE_ID;
}

/** The flag as the browser holds it right now: URL first, then storage/cookie. */
export function mePrototypeFlagPresent(): boolean {
  return (
    new URLSearchParams(window.location.search).get("me") === ME_PROTOTYPE_ID || storedFlag()
  );
}

function subscribeToFlag(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function serverSnapshot(): boolean {
  return false;
}

/**
 * True once ?me=a has been visited on this browser. Seeds the stored
 * flag when the current URL carries ?me=a (an external write, kept out
 * of render); the snapshot itself reads URL-or-storage.
 */
export function useMePrototype(): boolean {
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("me") === ME_PROTOTYPE_ID) {
      storeFlag();
    }
  }, []);
  return useSyncExternalStore(subscribeToFlag, mePrototypeFlagPresent, serverSnapshot);
}
