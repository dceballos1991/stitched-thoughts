"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { notFound } from "next/navigation";
import { useStitched } from "@/data/provider";
import { ThreadView } from "@/features/reading";
import { threadLabel } from "@/features/reading/format";

const ADD_HASH = "#" + "add";

export function ThreadPage({ id }: { id: string }) {
  const ready = useStitched((state) => state.ready);
  const thread = useStitched((state) => state.threads.find((t) => t.id === id) ?? null);
  const pageRef = useRef<HTMLDivElement>(null);
  const threadId = thread?.id ?? null;

  // Per-page document title (a11y#7): "<title or first words> · stitched
  // thoughts". The label is client state, so it lands here rather than in
  // server metadata; the page metadata covers the moments before ready.
  useEffect(() => {
    if (!ready || thread === null) {
      return;
    }
    const label = threadLabel(thread);
    if (label === "") {
      return;
    }
    const title = `${label} · stitched thoughts`;
    document.title = title;
    return () => {
      if (document.title === title) {
        document.title = "Stitched Thoughts";
      }
    };
  }, [ready, thread]);

  // A missing thread: title the thread not-found page, then throw into
  // its boundary. The boundary's own metadata does not apply to a
  // client-side throw, so the title is set here first.
  const missing = ready && thread === null;
  useEffect(() => {
    if (!missing) {
      return;
    }
    document.title = "this thread isn't here · stitched thoughts";
    notFound();
  }, [missing]);

  // Landing on a thread with the add hash (an invite, or "add a stitch"
  // from a card) puts the writer in the composer ready to write. The
  // browser's own hash scroll still happens; focus does not scroll again.
  // An outside invite (?next) lands the same way, scroll included.
  // Entry-keyed (code#9): the thread object is fresh on every client
  // commit, so landing happens at most once per entry (thread + search +
  // hash + show tick) — ambient updates while reading never re-scroll or
  // re-focus. The hashchange listener lives in its own stable effect.
  const [showTick, setShowTick] = useState(0);
  const showTickRef = useRef(0);
  useEffect(() => {
    showTickRef.current = showTick;
  });
  useEffect(() => {
    const tick = () => setShowTick((value) => value + 1);
    window.addEventListener("pageshow", tick);
    window.addEventListener("popstate", tick);
    return () => {
      window.removeEventListener("pageshow", tick);
      window.removeEventListener("popstate", tick);
    };
  }, []);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusedKeyRef = useRef<string | null>(null);
  const attemptFocus = useCallback(() => {
    const run = (attempt: number) => {
      const invited = new URLSearchParams(window.location.search).has("next");
      if (window.location.hash !== ADD_HASH && !invited) {
        return;
      }
      const entryKey = `${window.location.pathname}:${window.location.search}:${window.location.hash}@${showTickRef.current}`;
      if (focusedKeyRef.current === entryKey) {
        return;
      }
      const composer = [...(pageRef.current?.querySelectorAll<HTMLTextAreaElement>("textarea") ?? [])].find(
        (area) => (area.getAttribute("aria-label") ?? "").toLowerCase() === "add a stitch",
      );
      // Only take focus from nowhere (landing) or the composer itself, so a
      // later state update never steals focus from another control. Right
      // after a client-side navigation the clicked card link still holds
      // focus while this page mounts, so retry briefly until it settles.
      const active = document.activeElement;
      const settled =
        composer !== null &&
        composer !== undefined &&
        (active === null || active === document.body || active === composer);
      if (!settled) {
        if (attempt < 20 && retryTimerRef.current === null) {
          retryTimerRef.current = setTimeout(() => {
            retryTimerRef.current = null;
            run(attempt + 1);
          }, 50);
        }
        return;
      }
      focusedKeyRef.current = entryKey;
      if (invited) {
        composer.scrollIntoView?.({ block: "center" });
      }
      composer.focus({ preventScroll: true });
    };
    run(0);
  }, []);
  useEffect(() => {
    return () => {
      if (retryTimerRef.current !== null) {
        clearTimeout(retryTimerRef.current);
      }
    };
  }, []);
  useEffect(() => {
    if (!ready || threadId === null) {
      return;
    }
    attemptFocus();
  }, [ready, threadId, showTick, attemptFocus]);
  useEffect(() => {
    const onHashChange = () => attemptFocus();
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [attemptFocus]);

  // Before the client is ready the snapshot may be only the server snapshot:
  // render nothing rather than 404ing a thread created this session (flows#1).
  if (!ready) {
    return null;
  }
  if (thread === null) {
    return null;
  }
  return (
    <div ref={pageRef}>
      <ThreadView thread={thread} variant="full" />
    </div>
  );
}
