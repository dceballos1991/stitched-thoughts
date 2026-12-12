"use client";

// The timeline: Open / Knotted / Following, threads separated by space and a
// hairline. Signed out, a quiet three-line intro sits above the tabs.
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { followingFeed, isFull, knottedFeed, openFeed, unseenStitches, wordsLeftToday } from "@/domain/rules";
import type { ClientState, Stitch, Thread } from "@/domain/types";
import { useClient, useStitched } from "@/data/provider";
import { Button, Tabs, TabsIndicator, TabsList, TabsPanel, TabsTab, useToast } from "@/ui";
import { NewThreadPrompt } from "@/features/compose";
import { DRAFT_DISCARD_FAILED_COPY, STRANDED_DRAFT_COPY } from "@/features/compose/controls";
import { stitchActorName, threadLabel, yourMoveText } from "./format";
import { DailyStrip } from "./daily-strip";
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
  const client = useClient();
  const toast = useToast();
  const state = useStitched(
    (clientState: ClientState) => clientState,
  );
  const signedOut = state.me === null;

  const open = useMemo(() => openFeed(state), [state]);
  const knotted = useMemo(() => knottedFeed(state), [state]);
  const following = useMemo(() => followingFeed(state), [state]);
  // At zero words left, starting a thread is a dead end: name the spool instead.
  const spoolSpent = state.me !== null && wordsLeftToday(state.me) === 0;
  /* Drafts that rest (idea 2): one quiet line on Open, only while a draft
     exists — the newest stitch draft, else the new-thread draft. */
  const restingDrafts = state.drafts ?? [];
  const newestStitchDraft = restingDrafts
    .filter((draft) => draft.kind === "stitch")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const restingDraft = newestStitchDraft ?? restingDrafts.find((draft) => draft.kind === "new-thread");
  const restingThread =
    restingDraft?.kind === "stitch"
      ? state.threads.find((thread) => thread.id === restingDraft.threadId)
      : undefined;
  const restingLabel =
    restingThread !== undefined ? threadLabel(restingThread).replace(/[.,;:]+$/u, "") : "";
  /* A draft on a knotted or full thread can no longer be added anywhere
     (code#3): the line says so and offers the one discard, here on the
     feed and read-only on the thread page — nothing stays stranded. A
     stitch draft whose thread is gone entirely is stranded the same way,
     never the not-yet-opened line. */
  const strandedDraft =
    restingDraft?.kind === "stitch" &&
    (restingThread === undefined || restingThread.knottedAt !== null || isFull(restingThread));
  const discardStranded = () => {
    if (restingDraft?.kind !== "stitch") {
      return;
    }
    const threadId = restingDraft.threadId;
    void (async () => {
      try {
        await client.discardDraft?.({ kind: "stitch", threadId });
      } catch {
        toast(DRAFT_DISCARD_FAILED_COPY);
      }
    })();
  };

  /* Your move: at most three uncounted lines for open threads that moved
     since I last looked (stitched or opened by me) — newest move first.
     Nothing moved, nothing shows; knotted threads leave with the Open
     shell and still arrive through the bell. */
  const yourMove = useMemo((): { thread: Thread; stitch: Stitch }[] => {
    if (state.me === null) {
      return [];
    }
    const openIds = new Set(open.map((thread) => thread.id));
    const moved: { thread: Thread; stitch: Stitch }[] = [];
    for (const thread of state.threads) {
      if (!openIds.has(thread.id)) {
        continue;
      }
      const unseen = unseenStitches(thread, state.me);
      const stitch = unseen[unseen.length - 1];
      if (stitch !== undefined) {
        moved.push({ thread, stitch });
      }
    }
    moved.sort((a, b) => {
      const byTime = Date.parse(b.stitch.createdAt) - Date.parse(a.stitch.createdAt);
      if (byTime !== 0) {
        return byTime;
      }
      return a.thread.id < b.thread.id ? -1 : a.thread.id > b.thread.id ? 1 : 0;
    });
    return moved.slice(0, 3);
  }, [state, open]);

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

      {yourMove.length > 0 ? (
        <section data-your-move="" aria-label="your move" className="mb-6">
          <ul className="flex flex-col">
            {yourMove.map(({ thread, stitch }) => (
              <li key={thread.id}>
                <Link
                  href={{ pathname: `/t/${thread.id}`, hash: "new" }}
                  className="inline-flex min-h-11 items-center font-mono text-ui text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline"
                >
                  {yourMoveText(stitchActorName(stitch), thread)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Tabs defaultValue="open">
        <TabsList aria-label="threads">
          <TabsTab value="open">open</TabsTab>
          <TabsTab value="knotted">knotted</TabsTab>
          {signedOut ? null : <TabsTab value="following">following</TabsTab>}
          <TabsIndicator />
        </TabsList>

        <TabsPanel value="open">
          {!signedOut && restingDraft !== undefined ? (
            <div className="mb-4">
              {strandedDraft ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="font-mono text-ui text-ink-soft">
                    {restingThread !== undefined && restingLabel !== ""
                      ? `a draft is resting in ${restingLabel}. ${STRANDED_DRAFT_COPY}`
                      : `a draft is resting. ${STRANDED_DRAFT_COPY}`}
                  </p>
                  <Button type="button" variant="quiet" size="sm" onClick={discardStranded}>
                    discard
                  </Button>
                </div>
              ) : restingDraft.kind === "stitch" && restingThread !== undefined && restingLabel !== "" ? (
                <Link
                  href={`/t/${restingDraft.threadId}`}
                  className="inline-flex min-h-11 items-center font-mono text-ui text-ink-soft decoration-rule-strong underline-offset-4 transition-colors duration-calm ease-ink hover:text-ink hover:underline"
                >
                  {`a draft is resting in ${restingLabel}.`}
                </Link>
              ) : (
                <p className="font-mono text-ui text-ink-soft">a draft is resting, not yet opened.</p>
              )}
            </div>
          ) : null}
          {/* The daily round (ruling T1 order): the one today block, then
              the doors strip, then the feed with its start prompt. */}
          <DailyStrip />
          <div className="mt-4 mb-6">
            <NewThreadPrompt />
          </div>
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
