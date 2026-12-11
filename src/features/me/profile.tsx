"use client";

import { useState, type ReactNode } from "react";
import { useClient, useStitched } from "@/data/provider";
import { keptDays, localDate } from "@/domain/rules";
import type { Thread } from "@/domain/types";
import { Button, Text, useToast } from "@/ui";
import { ThreadView } from "@/features/reading";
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

  if (!ready) {
    return null;
  }

  if (me === null) {
    return (
      <div className="flex flex-col gap-6">
        <Text as="h1" variant="display">
          Your page
        </Text>
        <Text variant="meta">Sign in to see your kept days, your threads, and the threads you keep.</Text>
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
  const freezesText = `${kept.freezesLeftThisMonth} ${kept.freezesLeftThisMonth === 1 ? "freeze" : "freezes"} left this month`;

  return (
    <div className="flex flex-col gap-12">
      <div className="flex flex-col gap-8">
        <Text as="h1" variant="display">
          {me.penName}
        </Text>
        <div className="flex flex-col gap-4">
          <KeptDays month={kept.month} today={today} />
          <div className="flex flex-col gap-2">
            <Text variant="meta" className="text-ink-faint">
              {freezesText}
            </Text>
            <Text variant="meta">
              {runText} · {totalText}
            </Text>
          </div>
        </div>
      </div>

      <Section title="your threads" emptyText="You have not stitched a thread yet." isEmpty={myThreads.length === 0}>
        <ThreadList threads={myThreads} />
      </Section>

      <Section title="kept" emptyText="Threads you keep will rest here." isEmpty={keptThreads.length === 0}>
        <ThreadList threads={keptThreads} />
      </Section>

      <Section
        title="following"
        emptyText="Pen names you follow will rest here."
        isEmpty={me.following.length === 0}
      >
        {me.following.length === 0 ? null : (
          <ul className="flex flex-col divide-y divide-rule">
            {me.following.map((penName) => (
              <li key={penName} className="flex items-center justify-between gap-4 py-3">
                <span className="font-mono text-ui text-ink">{penName}</span>
                <Button
                  variant="quiet"
                  size="sm"
                  className="min-h-11"
                  aria-label={`unfollow ${penName}`}
                  onClick={() => {
                    void client.toggleFollow(penName).catch(() => {
                      toast("Something went wrong. Try again.");
                    });
                  }}
                >
                  unfollow
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
