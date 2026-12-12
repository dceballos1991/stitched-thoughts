"use client";

// The timeline: Open / Knotted / Following, threads separated by space and a
// hairline. Signed out, a quiet three-line intro sits above the tabs.
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { followingFeed, knottedFeed, openFeed, wordsLeftToday } from "@/domain/rules";
import type { ClientState, Thread } from "@/domain/types";
import { useStitched } from "@/data/provider";
import { Tabs, TabsIndicator, TabsList, TabsPanel, TabsTab } from "@/ui";
import { NewThreadPrompt } from "@/features/compose";
import { SeedStrip } from "./seed-strip";
import { ThreadView } from "./thread-view";

const PAGE_SIZE = 30;

/**
 * A windowed thread list (perf#4): render the first page of cards, then
 * grow by a page as a sentinel nears the viewport, so the feed still
 * feels endless while DOM cost stays bounded. Cards carry
 * content-visibility:auto beyond the fold. Without IntersectionObserver
 * (older engines, tests) every thread renders.
 */
function ThreadList({ threads }: { threads: Thread[] }): ReactNode {
  const [count, setCount] = useState(PAGE_SIZE);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const shown = threads.slice(0, count);
  const hasMore = count < threads.length;

  useEffect(() => {
    const el = sentinelRef.current;
    if (el === null || typeof IntersectionObserver === "undefined") {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setCount((current) => Math.min(threads.length, current + PAGE_SIZE));
        }
      },
      { rootMargin: "1200px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [threads.length, count]);

  // No observer available: fall back to rendering the whole list.
  const renderAll = typeof IntersectionObserver === "undefined";
  const visible = renderAll ? threads : shown;

  return (
    <div className="flex flex-col divide-y divide-rule">
      {visible.map((thread) => (
        <div key={thread.id} className="cv-auto py-10 first:pt-4 last:pb-2">
          <ThreadView thread={thread} variant="card" />
        </div>
      ))}
      {renderAll || !hasMore ? null : <div ref={sentinelRef} aria-hidden="true" />}
    </div>
  );
}

function EmptyLine({ children }: { children: ReactNode }): ReactNode {
  return <p className="py-6 font-mono text-ui text-ink-soft">{children}</p>;
}

export function Feed(): React.ReactNode {
  const state = useStitched(
    (clientState: ClientState) => clientState,
  );
  const signedOut = state.me === null;

  const open = useMemo(() => openFeed(state), [state]);
  const knotted = useMemo(() => knottedFeed(state), [state]);
  const following = useMemo(() => followingFeed(state), [state]);
  // At zero words left, starting a thread is a dead end: name the spool instead.
  const spoolSpent = state.me !== null && wordsLeftToday(state.me) === 0;

  // Until the client is ready the snapshot may be the server one; render
  // nothing rather than flashing signed-out or empty states (flows#1).
  if (!state.ready) {
    return null;
  }

  return (
    <div>
      <h1 className="sr-only">stitched thoughts</h1>
      {signedOut ? (
        <div className="mb-10 flex flex-col gap-1">
          <p className="font-serif text-title text-balance text-ink-soft">A few words a day.</p>
          <p className="font-serif text-title text-balance text-ink-soft">Continue someone’s thread.</p>
          <p className="font-serif text-title text-balance text-ink-soft">...or start a thread for others.</p>
        </div>
      ) : null}

      <Tabs defaultValue="open">
        <TabsList aria-label="threads">
          <TabsTab value="open">open</TabsTab>
          <TabsTab value="knotted">knotted</TabsTab>
          {signedOut ? null : <TabsTab value="following">following</TabsTab>}
          <TabsIndicator />
        </TabsList>

        <TabsPanel value="open">
          <div className="mb-6">
            <NewThreadPrompt />
          </div>
          <SeedStrip />
          {open.length > 0 ? (
            <ThreadList threads={open} />
          ) : spoolSpent ? (
            <EmptyLine>nothing open right now. no words left today.</EmptyLine>
          ) : (
            <EmptyLine>nothing open right now. start a thread.</EmptyLine>
          )}
        </TabsPanel>

        <TabsPanel value="knotted">
          {knotted.length > 0 ? (
            <ThreadList threads={knotted} />
          ) : (
            <EmptyLine>nothing knotted yet.</EmptyLine>
          )}
        </TabsPanel>

        {signedOut ? null : (
          <TabsPanel value="following">
            {following.length > 0 ? (
              <ThreadList threads={following} />
            ) : (
              <EmptyLine>
                follow a pen name from any stitch to see their threads here.
              </EmptyLine>
            )}
          </TabsPanel>
        )}
      </Tabs>
    </div>
  );
}
