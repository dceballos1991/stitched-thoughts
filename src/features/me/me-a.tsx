"use client";

// Direction a /me: one calm column. Identity first (pen name, hand
// mark, one-line summary), then the kept-days year record with its
// visual legend, then your writing, kept threads and following as
// quiet lists with counts. Everything configurable — hand editing,
// languages, letters, account, safety, sign out — lives on /settings.
// Data rides the same owner-only seams as the default page:
// useProfilePage for named threads, fetchThread for keeps,
// getPrivateStats for the day record, fetchMyAnonymousThreads only
// once recent auth allows it.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  useClient,
  useProfilePage,
  useSignInGate,
  useStitched,
} from "@/data/provider";
import { keptDays, localDate } from "@/domain/rules";
import type { FeedCard, Thread } from "@/domain/types";
import type { PrivateStats } from "@/data/client";
import { Button, Text, useToast } from "@/ui";
import { HandMarkView } from "@/features/hand";
import { FollowButton, PenNameLink } from "@/features/people";
import { ago, truncateWords } from "../reading/format";
import { YearKeptDays } from "./kept-days-a";

function SectionHead({ title, aside }: { title: string; aside?: string }): ReactNode {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <Text as="h2" variant="micro">
        {title}
      </Text>
      {aside !== undefined ? (
        <Text variant="meta" className="text-ink-faint">
          {aside}
        </Text>
      ) : null}
    </div>
  );
}

function EmptyLine({ children }: { children: ReactNode }): ReactNode {
  return (
    <Text variant="meta" className="font-serif italic text-ink-soft">
      {children}
    </Text>
  );
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function threadHeading(thread: Thread): string {
  if (thread.title !== null) {
    return thread.title;
  }
  const opening = thread.stitches[0]?.text.trim() ?? "";
  const { text, hasMore } = truncateWords(opening, 7);
  return hasMore ? `${text}…` : text;
}

/** One quiet list row: the thread's words in serif, its shape in mono meta beneath. */
function ThreadRow({
  href,
  heading,
  meta,
}: {
  href: string;
  heading: string;
  meta: string;
}): ReactNode {
  return (
    <li>
      <Link
        href={href}
        className="group flex min-h-11 flex-col justify-center gap-0.5 rounded-xs py-2.5 outline-offset-2 transition-colors duration-calm ease-ink hover:bg-ink-wash focus-visible:bg-ink-wash"
      >
        <span className="truncate font-serif text-ui text-ink decoration-rule-strong underline-offset-4 group-hover:underline">
          {heading}
        </span>
        <span className="font-mono text-micro text-ink-faint">{meta}</span>
      </Link>
    </li>
  );
}

function namedMeta(card: FeedCard, now: string): string {
  const parts = [card.form, plural(card.stitchCount, "stitch", "stitches")];
  if (card.knottedAt !== null) {
    parts.push("knotted");
  } else {
    parts.push(ago(card.lastStitchAt, now).long);
  }
  return parts.join(" · ");
}

function anonMeta(thread: Thread, now: string): string {
  const last = thread.stitches[thread.stitches.length - 1];
  const parts = [thread.form, plural(thread.stitches.length, "stitch", "stitches")];
  if (thread.knottedAt !== null) {
    parts.push("knotted");
  } else if (last !== undefined) {
    parts.push(ago(last.createdAt, now).long);
  }
  return parts.join(" · ");
}

const quietLink =
  "inline-flex min-h-11 items-center font-mono text-ui text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline";

export function CalmMePage(): ReactNode {
  const client = useClient();
  const gate = useSignInGate();
  const toast = useToast();
  const me = useStitched((state) => state.me);
  const ready = useStitched((state) => state.ready);
  const now = useStitched((state) => state.now);

  const myProfile = useProfilePage(me?.penName ?? "");

  // Per-day private record, refetched when the writing behind it
  // changes (same key as the default page).
  const statsKey =
    me === null
      ? ""
      : [
          me.id,
          me.penName,
          me.spoolByUnit.word,
          me.spoolByUnit.char,
          me.keeps.join(","),
          me.keptDates.join(","),
        ].join("|");
  const [statsState, setStatsState] = useState<{ key: string; stats: PrivateStats } | null>(null);
  const [statsFailedKey, setStatsFailedKey] = useState<string | null>(null);
  useEffect(() => {
    if (me === null || statsKey === "") {
      return;
    }
    let live = true;
    const key = statsKey;
    const load = client.getPrivateStats;
    (load === undefined
      ? Promise.resolve({ days: [], includesAnonymous: false } satisfies PrivateStats)
      : load.call(client))
      .then((mine) => {
        if (live) {
          setStatsState({ key, stats: mine });
          setStatsFailedKey((prev) => (prev === key ? null : prev));
        }
      })
      .catch(() => {
        if (live) {
          setStatsFailedKey(key);
          toast("something went wrong. try again.");
        }
      });
    return () => {
      live = false;
    };
  }, [client, me, statsKey, toast]);
  const stats = statsState !== null && statsState.key === statsKey ? statsState.stats : null;
  const statsFailed = statsFailedKey !== null && statsFailedKey === statsKey;
  const statsByDate = useMemo(
    () => new Map((stats?.days ?? []).map((day) => [day.date, day])),
    [stats],
  );

  // Kept threads, fetched per kept id in keep order.
  const keepsKey = me?.keeps.join(",") ?? "";
  const [keptState, setKeptState] = useState<{ key: string; threads: Thread[] } | null>(null);
  useEffect(() => {
    if (me === null) {
      return;
    }
    let live = true;
    const key = keepsKey;
    const ids = keepsKey === "" ? [] : keepsKey.split(",");
    void Promise.all(ids.map((threadId) => client.fetchThread(threadId).catch(() => null))).then(
      (fetched) => {
        if (!live) {
          return;
        }
        const threads = fetched
          .filter((thread): thread is Thread => thread !== null)
          .sort((a, b) =>
            a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt.localeCompare(b.createdAt),
          );
        setKeptState({ key, threads });
      },
    );
    return () => {
      live = false;
    };
  }, [client, me, keepsKey]);
  const keptThreads = keptState !== null && keptState.key === keepsKey ? keptState.threads : [];

  // Anonymous threads, only once the day record says recent auth allows.
  const anonAllowed = stats !== null && stats.includesAnonymous;
  const anonKey = anonAllowed ? `${me?.id ?? ""}|${statsKey}` : "";
  const [anonState, setAnonState] = useState<{ key: string; threads: Thread[] } | null>(null);
  useEffect(() => {
    if (me === null || !anonAllowed || client.fetchMyAnonymousThreads === undefined) {
      return;
    }
    let live = true;
    const key = anonKey;
    void client
      .fetchMyAnonymousThreads()
      .then((threads) => {
        if (live) {
          setAnonState({ key, threads });
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, me, anonAllowed, anonKey]);
  const anonymousThreads =
    anonState !== null && anonState.key === anonKey ? anonState.threads : [];

  if (!ready) {
    return null;
  }

  if (me === null) {
    return (
      <div className="flex flex-col gap-12">
        <div className="flex flex-col gap-5">
          <Text as="h1" variant="display">
            your page.
          </Text>
          <Text variant="meta" className="text-ink-soft">
            sign in to see your kept days, your writing, and the threads you keep.
          </Text>
          <div>
            <Button variant="primary" className="min-h-11" onClick={() => void gate.requestSignIn()}>
              sign in
            </Button>
          </div>
        </div>
        <footer className="flex items-center justify-between gap-4 border-t border-rule pt-6">
          <Link href="/settings" className={quietLink}>
            settings.
          </Link>
          <Text variant="meta" className="text-ink-faint">
            only you see this page.
          </Text>
        </footer>
      </div>
    );
  }

  const today = localDate(now);
  const kept = keptDays(me.keptDates, now);
  const myCards = myProfile.profile?.threads ?? [];
  const fromDate = me.keptDates.length > 0 ? [...me.keptDates].sort()[0] : today;

  // One-line identity summary.
  const since =
    me.keptDates.length > 0
      ? new Date(Number(fromDate.slice(0, 4)), Number(fromDate.slice(5, 7)) - 1, 1)
          .toLocaleDateString("en-US", { month: "long", year: "numeric" })
          .toLowerCase()
      : null;
  const summary =
    kept.total === 0
      ? "no days kept yet."
      : `${plural(kept.total, "kept day", "kept days")} since ${since}.`;

  // Kept-days summary lines under the legend.
  const yearPrefix = `${today.slice(0, 4)}-`;
  const yearDays = (stats?.days ?? []).filter((day) => day.date.startsWith(yearPrefix));
  const keptThisYear = me.keptDates.filter((date) => date.startsWith(yearPrefix)).length;
  const summaryLines: string[] = [];
  if (stats !== null) {
    // Zero parts hide, like the public profile line: a fresh year
    // reads as silence, not a row of zeros.
    const yearWords = yearDays.reduce((sum, day) => sum + day.words, 0);
    const yearStitches = yearDays.reduce((sum, day) => sum + day.stitches, 0);
    const yearThreads = yearDays.reduce((sum, day) => sum + day.threadsOpened, 0);
    const parts = [
      yearWords > 0 ? plural(yearWords, "word", "words") : null,
      yearStitches > 0 ? plural(yearStitches, "stitch", "stitches") : null,
      yearThreads > 0 ? plural(yearThreads, "thread opened", "threads opened") : null,
      keptThisYear > 0 ? plural(keptThisYear, "kept day", "kept days") : null,
    ].filter((part): part is string => part !== null);
    if (parts.length > 0) {
      summaryLines.push(`this year: ${parts.join(" · ")}.`);
    }
  }
  if (statsFailed) {
    summaryLines.push("your counts could not load. try again in a moment.");
  }
  summaryLines.push(
    `${plural(kept.freezesLeftThisMonth, "freeze", "freezes")} left this month.`,
  );

  const namedReady = myProfile.status === "ready";
  const anonReady = anonAllowed && anonState !== null && anonState.key === anonKey;
  const keptReady = keptState !== null && keptState.key === keepsKey;

  return (
    <div className="flex flex-col gap-10">
      {/* Identity: name, one-line summary, hand mark. */}
      <header className="flex flex-col gap-4">
        <Text variant="micro">your page.</Text>
        <Text as="h1" variant="display">
          {me.penName}
        </Text>
        <Text variant="meta" className="text-ink-soft">
          {summary}
        </Text>
        {me.handMark ? (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pt-2">
            <HandMarkView mark={me.handMark} penName={me.penName} size="note" />
            <Text variant="meta" className="min-w-48 flex-1 text-ink-soft">
              your hand mark signs your named stitches.{" "}
              <Link
                href="/settings#hand"
                className="underline decoration-rule-strong underline-offset-4 transition-colors duration-calm ease-ink hover:text-ink"
              >
                change it in settings.
              </Link>
            </Text>
          </div>
        ) : (
          <Text variant="meta" className="max-w-sm pt-2 text-ink-soft">
            no hand mark yet — a small sign for your named stitches.{" "}
            <Link
              href="/settings#hand"
              className="underline decoration-rule-strong underline-offset-4 transition-colors duration-calm ease-ink hover:text-ink"
            >
              draw one in settings.
            </Link>
          </Text>
        )}
      </header>

      {/* Kept days: the year at a glance, the month, the legend. */}
      <section className="flex flex-col gap-6 border-t border-rule pt-8">
        <SectionHead title="kept days." />
        {kept.total === 0 ? (
          <div className="flex flex-col items-start gap-2">
            <EmptyLine>one stitch today keeps the day.</EmptyLine>
            <Link href="/" className={quietLink}>
              start a thread.
            </Link>
          </div>
        ) : null}
        <YearKeptDays
          keptDates={me.keptDates}
          today={today}
          fromDate={fromDate}
          statsByDate={statsByDate}
          summaryLines={summaryLines}
        />
      </section>

      {/* Your writing: named threads, then anonymous stitches. */}
      <section className="flex flex-col gap-6 border-t border-rule pt-8">
        <SectionHead
          title="your writing."
          aside={
            namedReady && myCards.length > 0
              ? plural(myCards.length, "named thread", "named threads")
              : undefined
          }
        />
        <div className="flex flex-col gap-8">
          <div className="flex flex-col gap-3">
            <Text variant="micro" className="text-ink-soft">
              named threads.
            </Text>
            {namedReady && myCards.length === 0 ? (
              <EmptyLine>
                {anonymousThreads.length > 0
                  ? "no named stitches yet. your anonymous stitches are below."
                  : "you have not written in a thread yet."}
              </EmptyLine>
            ) : (
              <ul className="flex flex-col divide-y divide-rule">
                {myCards.map((card) => (
                  <ThreadRow
                    key={card.id}
                    href={`/t/${card.id}`}
                    heading={card.title ?? card.openingSnippet ?? "untitled thread."}
                    meta={namedMeta(card, now)}
                  />
                ))}
              </ul>
            )}
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between gap-4">
              <Text variant="micro" className="text-ink-soft">
                anonymous stitches.
              </Text>
              <Text variant="meta" className="text-ink-faint">
                only you see these.
              </Text>
            </div>
            {stats !== null && !stats.includesAnonymous ? (
              <div className="flex flex-col items-start gap-2">
                <Text variant="meta" className="text-ink-soft">
                  sign in again to see your anonymous stitches.
                </Text>
                <Button variant="secondary" size="sm" onClick={() => void gate.requestSignIn()}>
                  sign in again
                </Button>
              </div>
            ) : anonReady && anonymousThreads.length === 0 ? (
              <EmptyLine>no anonymous stitches yet.</EmptyLine>
            ) : (
              <ul className="flex flex-col divide-y divide-rule">
                {anonymousThreads.map((thread) => (
                  <ThreadRow
                    key={thread.id}
                    href={`/t/${thread.id}`}
                    heading={threadHeading(thread)}
                    meta={anonMeta(thread, now)}
                  />
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* Kept threads. */}
      <section className="flex flex-col gap-6 border-t border-rule pt-8">
        <SectionHead
          title="kept threads."
          aside={
            keptReady && keptThreads.length > 0
              ? plural(keptThreads.length, "thread kept", "threads kept")
              : undefined
          }
        />
        {keptReady && keptThreads.length === 0 ? (
          <EmptyLine>nothing kept yet. tap keep on a thread and it rests here.</EmptyLine>
        ) : (
          <ul className="flex flex-col divide-y divide-rule">
            {keptThreads.map((thread) => (
              <ThreadRow
                key={thread.id}
                href={`/t/${thread.id}`}
                heading={threadHeading(thread)}
                meta={`kept by you · ${anonMeta(thread, now)}`}
              />
            ))}
          </ul>
        )}
      </section>

      {/* Following. */}
      <section className="flex flex-col gap-6 border-t border-rule pt-8">
        <SectionHead
          title="following."
          aside={
            me.following.length > 0
              ? plural(me.following.length, "pen name", "pen names")
              : undefined
          }
        />
        {me.following.length === 0 ? (
          <EmptyLine>no pen names followed yet. follow a writer from their stitches.</EmptyLine>
        ) : (
          <ul className="flex flex-col divide-y divide-rule">
            {me.following.map((penName) => (
              <li key={penName} className="flex items-center justify-between gap-4 py-1">
                <PenNameLink penName={penName} className="font-mono text-ui" />
                <FollowButton penName={penName} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <footer className="flex items-center justify-between gap-4 border-t border-rule pt-6">
        <Link href="/settings" className={quietLink}>
          settings.
        </Link>
        <Text variant="meta" className="text-ink-faint">
          only you see this page.
        </Text>
      </footer>
    </div>
  );
}
