"use client";

// The timeline: Open / Knotted / Following, threads separated by space and a
// hairline. The start-a-thread hero entry (wave 2b) is the first thing
// in the column, above the tabs, signed in or out. The reading-language
// line is out of the feed top (W14): signed in it lives only on /me;
// signed out a quiet footer under the threads carries it.
// Plan 14b: every tab is a paged hook over FeedCard projections
// (useFeedPage + sentinel loadMore); the whole-corpus snapshot is
// never read here. Your-move heads come verbatim from the poll
// (plan 08) where the client carries them; clients without heads
// (simulator/fakes) keep the legacy snapshot derivation.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  dailyDoors,
  isFull,
  languageName,
  normalizeReadLanguages,
  seedFeed,
  unseenStitches,
  wordsLeftToday,
} from "@/domain/rules";
import type { ClientState, Thread, YourMoveHead } from "@/domain/types";
import { useClient, useFeedPage, useStitched, type FeedPageHook } from "@/data/provider";
import {
  Button,
  IntentLink,
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogTitle,
  ResponsiveDialogTrigger,
  Tabs,
  TabsIndicator,
  TabsList,
  TabsPanel,
  TabsTab,
  useToast,
} from "@/ui";
import { ReadLanguagesControl } from "@/features/me/languages";
import { DRAFT_DISCARD_FAILED_COPY, STRANDED_DRAFT_COPY } from "@/features/compose/controls";
import { FeedCardView } from "./feed-card-view";
import { stitchActorName, threadLabel, yourMoveParts } from "./format";
import { DoorsStrip } from "./daily-strip";
import { HeroEntry } from "./hero-entry";
import { TodaySections } from "./today-sections";
import { FeedShell } from "./shells";

function EmptyLine({ children }: { children: ReactNode }): ReactNode {
  return <p className="py-10 font-mono text-ui text-ink-soft">{children}</p>;
}

/** The reading languages as one natural list ("english", "english and
 *  spanish", "english, spanish and french"); an empty stored list
 *  reads every language, so it names them all. */
function readingLanguageNames(codes: readonly string[]): string {
  const names = normalizeReadLanguages(codes).map((code) => languageName(code).toLowerCase());
  if (names.length === 0) {
    return "all languages";
  }
  if (names.length === 1) {
    return names[0] ?? "";
  }
  if (names.length === 2) {
    return `${names[0]} and ${names[1]}`;
  }
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * The signed-out reading line (ruling W14): signed in, the languages
 * setting lives only on /me and the feed says nothing; signed out,
 * one quiet footer line names what is being read and "change." opens
 * the same picker /me uses. Persistence is unchanged — the client's
 * signed-out path keeps the choice on this device.
 */
function SignedOutReadingFooter({
  readLanguages,
  onChange,
}: {
  readLanguages: readonly string[];
  onChange: (langs: string[]) => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <footer className="mt-6 flex flex-wrap items-center gap-x-2 border-t border-rule pt-4">
      <p className="font-mono text-meta text-ink-faint">
        {`reading in ${readingLanguageNames(readLanguages)}.`}
      </p>
      <ResponsiveDialog open={open} onOpenChange={setOpen}>
        <ResponsiveDialogTrigger variant="quiet" size="sm" className="min-h-11">
          change.
        </ResponsiveDialogTrigger>
        <ResponsiveDialogContent>
          <ResponsiveDialogTitle>languages i read</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>choose the languages you read.</ResponsiveDialogDescription>
          <ReadLanguagesControl value={readLanguages} onChange={onChange} />
          <div className="flex items-center justify-end">
            <ResponsiveDialogClose variant="quiet">close</ResponsiveDialogClose>
          </div>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
      <span aria-hidden="true" className="font-mono text-meta text-ink-faint">
        ·
      </span>
      <Link
        href="/about"
        className="inline-flex min-h-11 items-center font-mono text-meta text-ink-faint decoration-rule-strong underline-offset-4 transition-colors duration-calm ease-ink hover:text-ink hover:underline"
      >
        about.
      </Link>
    </footer>
  );
}

/**
 * One paged tab's cards: loaded pages append through the sentinel
 * (loadMore), never re-rendering the whole corpus. Duplicate ids
 * across pages (open-feed rotation under concurrent stitches, E36)
 * render once. Open additionally holds seed/door picks below the
 * first three fresh cards (R1 dedupe): the first screenful never
 * repeats an invitation above it, and no pick is dropped.
 */
function CardList({
  page,
  emptyLine,
  freshFirstIds,
}: {
  page: FeedPageHook;
  emptyLine: ReactNode;
  freshFirstIds?: ReadonlySet<string>;
}): ReactNode {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const { status, cards, nextCursor, loadMore, retry } = page;

  useEffect(() => {
    const el = sentinelRef.current;
    if (el === null || typeof IntersectionObserver === "undefined") {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadMore();
        }
      },
      { rootMargin: "1200px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [loadMore, nextCursor, cards.length]);

  if (cards.length === 0) {
    if (status === "error") {
      return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-6">
          <p className="font-mono text-ui text-ink-soft">something went wrong. try again in a moment.</p>
          <Button
            type="button"
            variant="quiet"
            size="sm"
            onClick={() => {
              void retry();
            }}
          >
            try again.
          </Button>
        </div>
      );
    }
    if (status === "loading") {
      return <EmptyLine>loading the threads.</EmptyLine>;
    }
    return <>{emptyLine}</>;
  }

  const seen = new Set<string>();
  const firstFresh: typeof cards = [];
  const deferred: typeof cards = [];
  const rest: typeof cards = [];
  for (const card of cards) {
    if (seen.has(card.id)) {
      continue;
    }
    seen.add(card.id);
    if (freshFirstIds?.has(card.id) && firstFresh.length < 3) {
      deferred.push(card);
    } else if (
      freshFirstIds !== undefined &&
      !freshFirstIds.has(card.id) &&
      firstFresh.length < 3
    ) {
      firstFresh.push(card);
    } else {
      rest.push(card);
    }
  }
  return (
    <div className="flex flex-col divide-y divide-rule">
      {[...firstFresh, ...deferred, ...rest].map((card) => (
        <div key={card.id} className="py-10 first:pt-8 last:pb-6">
          <FeedCardView card={card} />
        </div>
      ))}
      {nextCursor !== null ? (
        <div ref={sentinelRef} aria-hidden="true" />
      ) : (
        <p className="py-4 font-mono text-meta text-ink-faint">that&apos;s all for now.</p>
      )}
    </div>
  );
}

type YourMoveCapable = { getYourMoveHeads?: () => YourMoveHead[] };

export function Feed(): React.ReactNode {
  const client = useClient();
  const toast = useToast();
  const state = useStitched((clientState: ClientState) => clientState);
  const signedOut = state.me === null;
  /* R1 dedupe picks (U6): computed before the page hooks so the open
     page's first load can carry them as a first-page exclusion. */
  const freshFirstIds = useMemo((): ReadonlySet<string> => {
    const ids = new Set<string>();
    for (const thread of seedFeed(state)) {
      ids.add(thread.id);
    }
    for (const thread of dailyDoors(state)) {
      ids.add(thread.id);
    }
    return ids;
  }, [state]);
  const openPage = useFeedPage("open", [...freshFirstIds]);
  const knottedPage = useFeedPage("knotted");
  const followingPage = useFeedPage("following");

  // At zero words left, starting a thread is a dead end: name the spool instead.
  const spoolSpent = state.me !== null && wordsLeftToday(state.me) === 0;
  /* Drafts that rest (idea 2): one quiet line on Open, only while a draft
     exists — the newest stitch draft, else the new-thread draft. The
     resting thread is fetched whole on deposit (the thread cache is
     per-surface now, never the corpus), for its label and its closed
     state only. */
  const restingDrafts = state.drafts ?? [];
  const newestStitchDraft = restingDrafts
    .filter((draft) => draft.kind === "stitch")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const restingDraft = newestStitchDraft ?? restingDrafts.find((draft) => draft.kind === "new-thread");
  const restingThreadId = restingDraft?.kind === "stitch" ? restingDraft.threadId : null;
  const [restingThread, setRestingThread] = useState<{
    threadId: string;
    thread: Thread | null;
  } | null>(null);
  useEffect(() => {
    if (restingThreadId === null) {
      return;
    }
    let cancelled = false;
    void client
      .fetchThread(restingThreadId)
      .then((thread) => {
        if (!cancelled) {
          setRestingThread({ threadId: restingThreadId, thread });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRestingThread({ threadId: restingThreadId, thread: null });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [client, restingThreadId]);
  const restingThreadLoaded =
    restingThread !== null && restingThread.threadId === restingThreadId
      ? restingThread.thread
      : undefined;
  const restingLabel =
    restingThreadLoaded != null ? threadLabel(restingThreadLoaded).replace(/[.,;:]+$/u, "") : "";
  /* A draft on a knotted or full thread can no longer be added anywhere
     (code#3): the line says so and offers the one clear. A stitch
     draft whose thread is gone entirely is stranded the same way once
     the fetch has answered. */
  const strandedDraft =
    restingDraft?.kind === "stitch" &&
    restingThreadLoaded !== undefined &&
    (restingThreadLoaded === null ||
      restingThreadLoaded.knottedAt !== null ||
      isFull(restingThreadLoaded));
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

  /* The signed-out footer picker (W14) saves through the same client
     call /me uses; signed out that is the on-device choice, signed in
     it never renders here at all. */
  const saveReadLanguages = (langs: string[]): void => {
    void client.setReadLanguages(langs).catch(() => {
      toast("something went wrong. try again.");
    });
  };

  /* Your move: at most three uncounted lines for open threads that moved
     since I last looked (stitched or opened by me) — newest move first.
     The HTTP client carries plan 08's heads verbatim (server order);
     simulator/fake clients derive the same lines from their snapshot
     threads as before. Nothing moved, nothing shows. */
  const yourMoveHeads = (client as YourMoveCapable).getYourMoveHeads?.();
  const yourMove = useMemo((): { thread: Thread; stitch: Thread["stitches"][number] }[] => {
    if (yourMoveHeads !== undefined || state.me === null) {
      return [];
    }
    const openIds = new Set(openPage.cards.map((card) => card.id));
    const moved: { thread: Thread; stitch: Thread["stitches"][number] }[] = [];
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
  }, [state, yourMoveHeads, openPage.cards]);

  /* R1 dedupe (above): seed and door picks stay out of the first cards
     shown, so no opening is listed twice above the first feed card.
     The client-side hold below the first three fresh cards remains the
     belt to the first-page exclusion's braces. */

  // Until the client is ready the snapshot may be the server one; render
  // nothing rather than flashing signed-out or empty states (flows#1).
  if (!state.ready) {
    return <FeedShell />;
  }

  return (
    <div>
      <h1 className="sr-only">stitched thoughts</h1>
      {/* The start-a-thread entry first (wave 2b), above the tabs and
          above your-move: the signed-out intro it replaces is gone.
          Today's givens stand in their own two sections under it
          (today-sections.tsx): today's line, then today's seed. */}
      <HeroEntry />
      <TodaySections />

      {yourMoveHeads !== undefined ? (
        yourMoveHeads.length > 0 ? (
          <section data-your-move="" aria-label="your move" className="mb-4">
            <ul className="flex flex-col gap-1">
              {yourMoveHeads.slice(0, 3).map((head) => {
                const parts = yourMoveParts(head.actorPenName ?? "someone", head.threadLabel);
                return (
                  <li key={head.threadId}>
                    <IntentLink
                      href={{ pathname: `/t/${head.threadId}`, hash: "new" }}
                      className="inline-flex min-h-11 items-center font-mono text-ui text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline"
                    >
                      <span>{`${parts.actor} continued `}</span>
                      <span className="font-serif italic">{`"${parts.label}"`}</span>
                      {!parts.truncated ? <span>.</span> : null}
                    </IntentLink>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null
      ) : yourMove.length > 0 ? (
        <section data-your-move="" aria-label="your move" className="mb-4">
          <ul className="flex flex-col gap-1">
            {yourMove.map(({ thread, stitch }) => {
              const parts = yourMoveParts(stitchActorName(stitch), threadLabel(thread));
              return (
                <li key={thread.id}>
                  <IntentLink
                    href={{ pathname: `/t/${thread.id}`, hash: "new" }}
                    className="inline-flex min-h-11 items-center font-mono text-ui text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline"
                  >
                    <span>{`${parts.actor} continued `}</span>
                    <span className="font-serif italic">{`"${parts.label}"`}</span>
                    {!parts.truncated ? <span>.</span> : null}
                  </IntentLink>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <Tabs defaultValue="open">
        <TabsList aria-label="threads">
          <TabsTab value="open" className="normal-case">
            open
          </TabsTab>
          <TabsTab value="knotted" className="normal-case">
            knotted
          </TabsTab>
          {signedOut ? null : (
            <TabsTab value="following" className="normal-case">
              following
            </TabsTab>
          )}
          <TabsIndicator />
        </TabsList>

        <TabsPanel value="open">
          {!signedOut &&
          restingDraft !== undefined &&
          (strandedDraft ||
            (restingDraft.kind === "stitch" && restingThreadLoaded != null && restingLabel !== "")) ? (
            <div className="mb-2">
              {strandedDraft ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="font-mono text-ui text-ink-soft">
                    {restingThreadLoaded != null && restingLabel !== ""
                      ? `${restingLabel}: ${STRANDED_DRAFT_COPY}`
                      : STRANDED_DRAFT_COPY}
                  </p>
                  <Button type="button" variant="quiet" size="sm" onClick={discardStranded}>
                    clear.
                  </Button>
                </div>
              ) : (
                <IntentLink
                  href={`/t/${(restingDraft as Extract<typeof restingDraft, { kind: "stitch" }>).threadId}`}
                  className="inline-flex min-h-11 items-center font-mono text-ui text-ink-soft decoration-rule-strong underline-offset-4 transition-colors duration-calm ease-ink hover:text-ink hover:underline"
                >
                  {`your draft is in ${restingLabel}.`}
                </IntentLink>
              )}
            </div>
          ) : null}
          {/* The doors strip stands at the head of the Open tab,
              under the today sections above the tabs; under three
              eligible doors it hides, as always. */}
          <DoorsStrip />
          <CardList
            freshFirstIds={freshFirstIds}
            page={openPage}
            emptyLine={
              spoolSpent ? (
                <EmptyLine>nothing open right now. no words left today.</EmptyLine>
              ) : (
                <EmptyLine>nothing open right now. start a thread.</EmptyLine>
              )
            }
          />
        </TabsPanel>

        <TabsPanel value="knotted">
          <CardList page={knottedPage} emptyLine={<EmptyLine>nothing knotted yet.</EmptyLine>} />
        </TabsPanel>

        {signedOut ? null : (
          <TabsPanel value="following">
            <CardList
              page={followingPage}
              emptyLine={
                <EmptyLine>
                  follow a pen name from a stitch note to see their threads here.{" "}
                  <Link
                    href="/search"
                    className="underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline"
                  >
                    search writers.
                  </Link>
                </EmptyLine>
              }
            />
          </TabsPanel>
        )}
      </Tabs>

      {/* W14: the reading-language line leaves the feed top. Signed
          in it is gone entirely (the setting lives on /me); signed
          out it rests as this quiet footer under the threads. */}
      {signedOut ? (
        <SignedOutReadingFooter readLanguages={state.readLanguages} onChange={saveReadLanguages} />
      ) : null}
    </div>
  );
}
