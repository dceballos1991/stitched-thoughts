"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useClient, useStitched } from "@/data/provider";
import { keptDays, localDate } from "@/domain/rules";
import type { MyStats, Thread } from "@/domain/types";
import { Button, Text, useToast } from "@/ui";
import { HandMarkDialog, HandMarkView } from "@/features/hand";
import { ThreadView } from "@/features/reading";
import { FollowButton, PenNameLink } from "@/features/people";
import { KeptDays } from "./kept-days";
import { ReadLanguagesControl } from "./languages";
import { SignInDialog } from "./sign-in-dialog";

function Section({
  title,
  emptyText,
  isEmpty,
  children,
  id,
}: {
  title: string;
  emptyText: string;
  isEmpty: boolean;
  children: ReactNode;
  id?: string;
}): ReactNode {
  return (
    <section id={id} className="flex flex-col gap-6 border-t border-rule pt-8">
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

function stitchWord(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * "your writing — only you see this.": my live counts, anonymous work
 * included (round 3, decision 7), as quiet mono lines. No big numbers.
 * The counts refetch whenever the writing behind them changes (code#19):
 * keyed on my stitches per thread plus my keeps, so a clock tick that
 * only advances `now` never refetches pointlessly. A failed fetch leaves
 * a quiet line in place of the numbers (and keeps any numbers already
 * showing) instead of a heading over nothing.
 */
function YourWriting(): ReactNode {
  const client = useClient();
  const toast = useToast();
  const threads = useStitched((state) => state.threads);
  const me = useStitched((state) => state.me);
  const [stats, setStats] = useState<MyStats | null>(null);
  const [failed, setFailed] = useState(false);

  const statsKey = ((): string => {
    const parts: string[] = [me?.penName ?? "", [...(me?.keeps ?? [])].sort().join(",")];
    for (const thread of threads) {
      let named = 0;
      let anonymous = 0;
      for (const stitch of thread.stitches) {
        if (!stitch.isMine) continue;
        if (stitch.signature === "named") named += 1;
        else anonymous += 1;
      }
      if (named + anonymous > 0) parts.push(`${thread.id}:${named}/${anonymous}`);
    }
    return parts.join("|");
  })();

  useEffect(() => {
    let live = true;
    client
      .getMyStats()
      .then((mine) => {
        if (live) {
          setStats(mine);
          setFailed(false);
        }
      })
      .catch(() => {
        if (live) {
          setFailed(true);
          toast("something went wrong. try again.");
        }
      });
    return () => {
      live = false;
    };
  }, [client, statsKey, toast]);

  const lines: string[] =
    stats === null
      ? []
      : [
          `${stitchWord(stats.threadsStitched, "thread", "threads")} stitched.`,
          `${stitchWord(stats.namedStitches, "named stitch", "named stitches")}.`,
          // Null without recent auth: the line simply stays home.
          ...(stats.anonymousStitches !== null
            ? [`${stitchWord(stats.anonymousStitches, "anonymous stitch", "anonymous stitches")}.`]
            : []),
          `kept ${stats.keptCount} ${stats.keptCount === 1 ? "time" : "times"}.`,
        ];

  return (
    <section className="flex flex-col gap-6 border-t border-rule pt-8">
      <Text as="h2" variant="micro">
        your writing — only you see this.
      </Text>
      {lines.length > 0 ? (
        <div className="flex flex-col gap-2">
          {lines.map((line) => (
            <Text key={line} variant="meta" className="text-ink-soft">
              {line}
            </Text>
          ))}
        </div>
      ) : null}
      {failed ? (
        <Text variant="meta" className="text-ink-faint">
          your counts could not load. try again in a moment.
        </Text>
      ) : null}
    </section>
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
  const readLanguages = useStitched((state) => state.readLanguages);
  const [signInOpen, setSignInOpen] = useState(false);
  const [handOpen, setHandOpen] = useState(false);
  const [removingHand, setRemovingHand] = useState(false);

  if (!ready) {
    return null;
  }

  const saveReadLanguages = async (langs: string[]): Promise<void> => {
    try {
      await client.setReadLanguages(langs);
    } catch {
      toast("something went wrong. try again.");
    }
  };

  const languagesSection = (
    <Section title="languages i read" emptyText="" isEmpty={false} id="languages">
      <ReadLanguagesControl
        value={readLanguages}
        onChange={(langs) => void saveReadLanguages(langs)}
      />
    </Section>
  );

  if (me === null) {
    return (
      <div className="flex flex-col gap-12">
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
        {languagesSection}
      </div>
    );
  }

  const kept = keptDays(me.keptDates, now);
  const today = localDate(now);
  const myThreads = threads.filter((thread) => thread.stitches.some((stitch) => stitch.isMine));
  const keepIds = new Set(me.keeps);
  const keptThreads = threads.filter((thread) => keepIds.has(thread.id));
  /* Threads holding one of my anonymous stitches, newest anonymous stitch
     first. Only I ever see this list (round 3, decision 7). */
  const anonymousThreads = threads
    .filter((thread) =>
      thread.stitches.some((stitch) => stitch.isMine && stitch.signature === "anonymous"),
    )
    .sort((a, b) => {
      const latestAnonymous = (thread: Thread): number => {
        let latest = 0;
        for (const stitch of thread.stitches) {
          if (stitch.isMine && stitch.signature === "anonymous") {
            const at = Date.parse(stitch.createdAt);
            if (!Number.isNaN(at) && at > latest) {
              latest = at;
            }
          }
        }
        return latest;
      };
      const byTime = latestAnonymous(b) - latestAnonymous(a);
      if (byTime !== 0) {
        return byTime;
      }
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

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

      <YourWriting />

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

      <Section
        title="your anonymous stitches — only you see these."
        emptyText="you have no anonymous stitches yet."
        isEmpty={anonymousThreads.length === 0}
      >
        <ThreadList threads={anonymousThreads} />
      </Section>

      <Section title="kept threads" emptyText="threads you keep rest here." isEmpty={keptThreads.length === 0}>
        <ThreadList threads={keptThreads} />
      </Section>

      {languagesSection}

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
