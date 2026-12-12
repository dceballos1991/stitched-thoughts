"use client";

import { useState, type ReactNode } from "react";
import { useClient, useStitched } from "@/data/provider";
import { keptDays, localDate } from "@/domain/rules";
import type { Thread } from "@/domain/types";
import { Button, Text, useToast } from "@/ui";
import { HandMarkDialog, HandMarkView } from "@/features/hand";
import { ThreadView } from "@/features/reading";
import { FollowButton, PenNameLink } from "@/features/people";
import { KeptDays } from "./kept-days";
import { SignInDialog } from "./sign-in-dialog";

function Section({
  title,
  emptyText,
  isEmpty,
  children,
}: {
  title: string;
  emptyText: string;
  isEmpty: boolean;
  children: ReactNode;
}): ReactNode {
  return (
    <section className="flex flex-col gap-6 border-t border-rule pt-8">
      <Text as="h2" variant="micro">
        {title}
      </Text>
      {isEmpty ? (
        <Text variant="meta" className="font-serif italic text-ink-soft">
          {emptyText}
        </Text>
      ) : children}
    </section>
  );
}

function ThreadList({ threads }: { threads: Thread[] }): ReactNode {
  if (threads.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-10">
      {threads.map((thread) => (
        <ThreadView key={thread.id} thread={thread} variant="card" />
      ))}
    </div>
  );
}

/** The /me page: pen name, kept days, your threads, kept threads, and who you follow. */
export function MePage(): ReactNode {
  const client = useClient();
  const toast = useToast();
  const me = useStitched((state) => state.me);
  const ready = useStitched((state) => state.ready);
  const threads = useStitched((state) => state.threads);
  const now = useStitched((state) => state.now);
  const [signInOpen, setSignInOpen] = useState(false);
  const [handOpen, setHandOpen] = useState(false);
  const [removingHand, setRemovingHand] = useState(false);

  if (!ready) {
    return null;
  }

  if (me === null) {
    return (
      <div className="flex flex-col gap-6">
        <Text as="h1" variant="display">
          your page
        </Text>
        <Text variant="meta">sign in to see your kept days, your threads, and the threads you keep.</Text>
        <div>
          <Button variant="primary" className="min-h-11" onClick={() => setSignInOpen(true)}>
            sign in
          </Button>
        </div>
        <SignInDialog open={signInOpen} onOpenChange={setSignInOpen} />
      </div>
    );
  }

  const kept = keptDays(me.keptDates, now);
  const today = localDate(now);
  const myThreads = threads.filter((thread) => thread.stitches.some((stitch) => stitch.isMine));
  const keepIds = new Set(me.keeps);
  const keptThreads = threads.filter((thread) => keepIds.has(thread.id));

  const runText = `${kept.currentRun} ${kept.currentRun === 1 ? "day" : "days"} in a row`;
  const totalText = `${kept.total} kept ${kept.total === 1 ? "day" : "days"}`;
  /* The run is named only once it means something; below two days the
     lifetime total carries the line on its own. */
  const keptLine = kept.currentRun >= 2 ? `${runText} · ${totalText}` : totalText;
  const freezesText = `${kept.freezesLeftThisMonth} ${kept.freezesLeftThisMonth === 1 ? "freeze" : "freezes"} left this month`;
  const fromDate = me.keptDates.length > 0 ? [...me.keptDates].sort()[0] : today;

  const removeHandMark = async (): Promise<void> => {
    setRemovingHand(true);
    try {
      await client.setHandMark(null);
      toast("your hand mark is removed.");
    } catch {
      toast("something went wrong. try again.");
    } finally {
      setRemovingHand(false);
    }
  };

  return (
    <div className="flex flex-col gap-12">
      <div className="flex flex-col gap-8">
        <Text as="h1" variant="display">
          {me.penName}
        </Text>
        <div className="flex flex-col gap-4">
          <KeptDays month={kept.month} today={today} fromDate={fromDate} showLegend={kept.total === 0} />
          <div className="flex flex-col gap-2">
            <Text variant="meta" className="text-ink-faint">
              {freezesText}
            </Text>
            <Text variant="meta">{keptLine}</Text>
          </div>
        </div>
      </div>

      <section className="flex flex-col gap-6 border-t border-rule pt-8">
        <Text as="h2" variant="micro">
          your hand
        </Text>
        {me.handMark ? (
          <>
            <HandMarkView mark={me.handMark} penName={me.penName} size="profile" />
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => setHandOpen(true)}>
                redraw
              </Button>
              <Button
                variant="quiet"
                size="sm"
                disabled={removingHand}
                onClick={() => void removeHandMark()}
              >
                remove
              </Button>
            </div>
          </>
        ) : (
          <>
            <Text variant="meta" className="font-serif italic text-ink-soft">
              no hand mark yet. draw one if you like — it shows beside your named stitches.
            </Text>
            <div>
              <Button variant="secondary" size="sm" onClick={() => setHandOpen(true)}>
                make your hand mark
              </Button>
            </div>
          </>
        )}
        <HandMarkDialog open={handOpen} onOpenChange={setHandOpen} />
      </section>

      <Section title="your threads" emptyText="you have not stitched a thread yet." isEmpty={myThreads.length === 0}>
        <ThreadList threads={myThreads} />
      </Section>

      <Section title="kept threads" emptyText="threads you keep rest here." isEmpty={keptThreads.length === 0}>
        <ThreadList threads={keptThreads} />
      </Section>

      <Section
        title="following"
        emptyText="pen names you follow rest here."
        isEmpty={me.following.length === 0}
      >
        {me.following.length === 0 ? null : (
          <ul className="flex flex-col divide-y divide-rule">
            {me.following.map((penName) => (
              <li key={penName} className="flex items-center justify-between gap-4 py-3">
                <PenNameLink penName={penName} className="font-mono text-ui" />
                <FollowButton penName={penName} />
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
