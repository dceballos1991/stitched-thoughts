"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { notFound } from "next/navigation";
import { useClient, useStitched, useThread } from "@/data/provider";
import type { Thread } from "@/domain/types";
import { ThreadView } from "@/features/reading";
import { threadLabel } from "@/features/reading/format";

const ADD_HASH = "#" + "add";

export function ThreadPage({
  id,
  initialThread,
}: {
  id: string;
  /**
   * Http-mode server seed (SEO-A, P0-1): the signed-out public body
   * overlaid server-side, so the first paint — including the
   * server-rendered HTML a crawler sees — is the whole thread.
   * The hook fetch replaces it with the per-viewer overlay once
   * ready; absent in simulator/preview modes, where the client
   * path below is the only way the thread can be known.
   */
  initialThread?: Thread;
}) {
  // Plan 14b: the whole thread comes from the paged thread hook
  // (fetchThread), never the snapshot corpus. The hook re-keys on
  // account identity, so a sign-in switch refetches and the page
  // remounts below — no private overlay repaints after a switch.
  const client = useClient();
  const { status, thread: hookThread } = useThread(id);
  // The facade cache carries the same thread after own mutations
  // (addStitch/knot replace the cached entry and notify); the hook
  // fetches once, so prefer the live cache entry when it exists.
  // In http mode the cache holds only visited threads by design —
  // this one was just fetched. Not-found still keys off the hook.
  const snapshotThread = useStitched(
    (state) => state.threads.find((t) => t.id === id) ?? null,
  );
  const thread = snapshotThread ?? hookThread ?? initialThread ?? null;
  const meId = useStitched((state) => state.me?.id ?? null);
  const ready = status === "ready";
  const pageRef = useRef<HTMLDivElement>(null);
  const threadId = thread?.id ?? null;

  // Per-page document title (a11y#7): "<title or first words> · stitched
  // thoughts". The label is client state, so it lands here rather than in
  // server metadata; the page metadata covers the moments before ready.
  useEffect(() => {
    // Seeded threads already carry their server title (SEO-A);
    // the client title is only for the unseeded client path.
    if (initialThread !== undefined || !ready || thread === null) {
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
  }, [initialThread, ready, thread]);

  // A missing thread: title the thread not-found page, then throw into
  // its boundary. The boundary's own metadata does not apply to a
  // client-side throw, so the title is set here first.
  //
  // F-01 (cold-load gate, the writer-profile pattern): the hook's first
  // "not-found" can come from the pre-hydration http shell while the
  // simulator chunk is still loading, and notFound() is irreversible.
  // A thread is only confirmed missing when a fetch through the
  // current client, after the provider is ready, also returns null;
  // until then the page stands in its loading line.
  const providerReady = useStitched((state) => state.ready);
  const [confirmedFor, setConfirmedFor] = useState<{
    client: ReturnType<typeof useClient>;
    id: string;
  } | null>(null);
  useEffect(() => {
    if (!providerReady || status !== "not-found" || thread !== null) {
      return;
    }
    let cancelled = false;
    void client
      .fetchThread(id)
      .then((fetched) => {
        if (!cancelled && fetched === null) {
          setConfirmedFor({ client, id });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client, id, providerReady, status, thread]);
  const missing =
    confirmedFor !== null &&
    confirmedFor.client === client &&
    confirmedFor.id === id &&
    status === "not-found";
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
      composer.scrollIntoView?.({ block: "center" });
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

  // Before the thread loads stand in the loading line rather than 404ing a
  // thread created this session (flows#1); a failed load is a quiet
  // error line, never the not-found boundary (D-14). A seeded
  // server body renders through both states instead of blanking
  // back to nothing — gated on the seed prop itself so the
  // unseeded path is unchanged (code#9 landing behaviour).
  if (status === "loading" && initialThread === undefined) {
    return <p className="py-6 font-mono text-ui text-ink-soft">loading.</p>;
  }
  if (status === "error" && initialThread === undefined) {
    return <p className="py-6 font-mono text-ui text-ink-soft">something went wrong. try again in a moment.</p>;
  }
  if (thread === null) {
    // Unconfirmed not-found (the F-01 gate above) still stands in the
    // loading line; a confirmed missing never reaches here (it threw).
    return <p className="py-6 font-mono text-ui text-ink-soft">loading.</p>;
  }
  const contentLang =
    thread.lang !== "" && thread.lang !== "und" ? thread.lang : undefined;
  return (
    <div ref={pageRef} lang={contentLang}>
      <ThreadView key={meId ?? "signed-out"} thread={thread} variant="full" />
    </div>
  );
}
