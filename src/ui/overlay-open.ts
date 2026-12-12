"use client";

import { useEffect, useSyncExternalStore } from "react";

/*
 * Count of open Dialog/Drawer sheets (flows#3). The Dialog and Drawer
 * wrappers register while open; the Toaster reads the count to offset
 * toasts so they never cover an open sheet's title.
 */
let openCount = 0;
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((listener) => listener());
}

export function registerOverlayOpen(): () => void {
  openCount += 1;
  notify();
  return () => {
    openCount = Math.max(0, openCount - 1);
    notify();
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useOverlayOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => openCount > 0,
    () => false,
  );
}

/** Registers while `open`; the returned cleanup unregisters on close/unmount. */
export function useRegisterOverlayOpen(open: boolean): void {
  useEffect(() => {
    if (!open) {
      return;
    }
    return registerOverlayOpen();
  }, [open]);
}
