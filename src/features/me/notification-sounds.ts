"use client";

/*
  Notification sounds (docs/SOUND.md): watch state.notifications for NEW
  unread ids after the first ready snapshot and play once, coalesced by
  priority stitched > knotted > invited (the engine's 5 s notify window
  is the backstop). The first ready snapshot is the baseline — nothing
  plays on load or hydrate. A notification for the thread currently
  open on /t/<id> is silent: the writer is already looking at it. A
  knotted arrival also tells the music (musicEvent "thread-knotted").
*/
import { useEffect, useRef } from "react";
import { useStitched } from "@/data/provider";
import type { Notification } from "@/domain/types";
import { useSoundOptional, type SoundApi } from "@/ui";

export const NOTIFICATION_SOUND_PRIORITY: Record<Notification["kind"], number> = {
  stitched: 3,
  knotted: 2,
  invited: 1,
  // A moderation hide notice arrives at most quietly (plan 04 froze
  // the kind; plan 10's surface may revisit the sound).
  moderation: 0,
};

export const NOTIFICATION_SOUNDS: Record<Notification["kind"], "notify.stitched" | "notify.knotted" | "notify.invited"> = {
  stitched: "notify.stitched",
  knotted: "notify.knotted",
  invited: "notify.invited",
  moderation: "notify.invited",
};

/** The thread id of the open /t/<id> page, or null elsewhere. */
export function openThreadIdFromPathname(pathname: string | null): string | null {
  if (pathname === null) {
    return null;
  }
  const match = /^\/t\/([^/]+)\/?$/.exec(pathname);
  if (match === null) {
    return null;
  }
  const raw = match[1] ?? "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Pick the one notification sound for a batch of fresh arrivals:
 * inaudible ones (the thread on screen) drop out, then the highest
 * priority kind wins. Null when nothing may sound.
 */
export function pickNotificationKind(
  fresh: Notification[],
  openThreadId: string | null,
): Notification["kind"] | null {
  let best: Notification["kind"] | null = null;
  for (const notification of fresh) {
    if (notification.read || notification.threadId === openThreadId) {
      continue;
    }
    if (best === null || NOTIFICATION_SOUND_PRIORITY[notification.kind] > NOTIFICATION_SOUND_PRIORITY[best]) {
      best = notification.kind;
    }
  }
  return best;
}

export function useNotificationSounds(): void {
  const sound: SoundApi | null = useSoundOptional();
  const ready = useStitched((state) => state.ready);
  const notifications = useStitched((state) => state.notifications);
  const seenRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (!ready) {
      return;
    }
    const seen = seenRef.current;
    if (seen === null) {
      /* First ready snapshot: baseline only, never a sound. */
      seenRef.current = new Set(notifications.map((notification) => notification.id));
      return;
    }
    const fresh = notifications.filter((notification) => !seen.has(notification.id));
    for (const notification of notifications) {
      seen.add(notification.id);
    }
    if (fresh.length === 0) {
      return;
    }
    /* Read the location here, not via usePathname: this hook runs in the
       app header on every route, and usePathname there would block
       prerendering outside a Suspense boundary. The effect only needs
       the path at the moment notifications change. */
    const openThreadId = openThreadIdFromPathname(
      typeof window === "undefined" ? null : window.location.pathname,
    );
    const kind = pickNotificationKind(fresh, openThreadId);
    if (kind === null) {
      return;
    }
    if (sound === null) {
      return;
    }
    sound.play(NOTIFICATION_SOUNDS[kind]);
    const audible = fresh.filter(
      (notification) => !notification.read && notification.threadId !== openThreadId,
    );
    if (audible.some((notification) => notification.kind === "knotted")) {
      sound.musicEvent("thread-knotted");
    }
  }, [ready, notifications, sound]);
}
