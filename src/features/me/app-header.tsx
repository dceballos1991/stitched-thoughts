"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, CircleUserRound } from "lucide-react";
import { useClient, useNotificationsPage, useStitched } from "@/data/provider";
import { SPOOL_WORDS, keptToday, threadColors, visibleStitches, wordsLeftToday } from "@/domain/rules";
import type { Me, Notification, Stitch, Thread } from "@/domain/types";
import {
  Button,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Meter,
  MeterIndicator,
  MeterTrack,
  MeterValue,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
  SoundToggle,
  Text,
  useToast,
} from "@/ui";
import { SearchEntry } from "@/features/search";
import { moderationCategorySentence } from "@/lib/notifications/bell-payload";
import { ago, bellStitchStartsStrand, quoteLead, stitchActorName, strandEndForStitch, truncateWords } from "../reading/format";
import { useNotificationSounds } from "./notification-sounds";
import { SignInDialog } from "./sign-in-dialog";

function threadLabel(thread: Thread | undefined): string {
  if (thread === undefined) {
    return "this thread";
  }
  if (thread.title !== null) {
    return thread.title;
  }
  const opening = thread.stitches[0];
  if (opening === undefined) {
    return "this thread";
  }
  const { text, hasMore } = truncateWords(opening.text.trim(), 5);
  return hasMore ? `${text}...` : text;
}

/**
 * The stitch a bell row quotes: the notice's own recorded stitch, and
 * only that one (privacy F16). Resolved against visible stitches only
 * (code#4): a blocked hand's stitch never quotes, and a notice without
 * a recorded stitch — or whose stitch is blocked or gone — quotes
 * nothing. There is no latest-stitch fallback: guessing a stitch for
 * an unrecorded notice could credit one writer with another's
 * anonymous words.
 */
function bellStitch(
  notification: Notification,
  thread: Thread | undefined,
  me: Me | null,
): Stitch | undefined {
  if (thread === undefined || notification.stitchId === undefined) {
    return undefined;
  }
  return visibleStitches(thread, me).find((stitch) => stitch.id === notification.stitchId);
}

const bellRowLink =
  "block min-h-11 rounded-xs px-2 py-2 transition-colors duration-calm ease-ink hover:bg-ink-wash focus-visible:bg-ink-wash";

/**
 * One bell row, whole-row link: stitched rows quote the new stitch's
 * first words in serif italic behind its thread-colour rule and land on
 * the new stitches (#new); invited rows land in the composer;
 * knotted rows land on the thread's end (#new, nothing new to rule).
 */
function NotificationRow({
  notification,
  thread,
  me,
  now,
  onNavigate,
}: {
  notification: Notification;
  thread: Thread | undefined;
  me: Me | null;
  now: string;
  onNavigate: () => void;
}): ReactNode {
  const visibleThread =
    thread !== undefined ? { ...thread, stitches: visibleStitches(thread, me) } : undefined;
  const label = threadLabel(visibleThread);
  const when = ago(notification.createdAt, now).long;
  const stitch = bellStitch(notification, thread, me);
  const color =
    thread !== undefined && stitch !== undefined
      ? (threadColors(thread).get(stitch.hand) ?? 1)
      : null;
  const ruleProps =
    color === null
      ? { className: `${bellRowLink} border-l-2 border-rule-strong` }
      : {
          "data-thread": color,
          className: `${bellRowLink} border-l-2 border-thread`,
        };

  if (notification.kind === "stitched") {
    const lead = stitch !== undefined ? quoteLead(stitch.text, 6) : null;
    // A recorded stitch is authoritative for its signature; without one a
    // null pen name on the notice itself means an anonymous stitcher. When
    // no visible stitch resolves (blocked or gone), the row stays
    // words-free and nameless: "someone continued." (code#4).
    const actor =
      stitch === undefined && thread !== undefined
        ? "someone"
        : (notification.penName ??
          (notification.stitchId !== undefined && stitch !== undefined
            ? stitchActorName(stitch)
            : "someone"));
    /* Path-only copy (strands round, ST3): the verb speaks for the
       stitch's own path — a sibling that split away "started a strand",
       the line's next step simply "continued". The landing names the
       stitch's strand (?s=<endStitchId>, the ST2 contract) beside #new,
       so the reader arrives on the path the notice is about. */
    const verb =
      stitch !== undefined && thread !== undefined && bellStitchStartsStrand(thread, stitch.id)
        ? "started a strand"
        : "continued";
    const strandEnd =
      stitch !== undefined && thread !== undefined ? strandEndForStitch(thread, stitch.id) : null;
    return (
      <Link
        href={
          strandEnd !== null
            ? { pathname: `/t/${notification.threadId}`, query: { s: strandEnd }, hash: "new" }
            : { pathname: `/t/${notification.threadId}`, hash: "new" }
        }
        onClick={onNavigate}
        {...ruleProps}
      >
        <span className="block font-mono text-ui text-ink">
          {`${actor} ${verb}: `}
          {lead !== null && lead.text !== "" ? (
            <span className="font-serif italic">{`"${lead.text}${lead.hasMore ? "..." : ""}"`}</span>
          ) : null}
        </span>
        <span className="mt-0.5 block font-mono text-meta text-ink-faint">{label}</span>
        <span className="block font-mono text-meta text-ink-faint">{when}</span>
      </Link>
    );
  }

  if (notification.kind === "knotted") {
    const hands = new Set((visibleThread?.stitches ?? []).map((entry) => entry.hand)).size;
    return (
      <Link
        href={{ pathname: `/t/${notification.threadId}`, hash: "new" }}
        onClick={onNavigate}
        {...ruleProps}
      >
        <span className="block font-mono text-ui text-ink">
          {`${label} was knotted. ${hands} ${hands === 1 ? "hand" : "hands"}.`}
        </span>
        <span className="mt-0.5 block font-mono text-meta text-ink-faint">{when}</span>
      </Link>
    );
  }

  if (notification.kind === "moderation") {
    // A steward hid this writer's stitch: no actor name, no quote, no
    // colour — the row only says something was hidden, and where.
    // AI hides (plan 20) carry a category sentence instead, with the
    // second-read route in words; human hides keep the line above.
    const categorySentence = moderationCategorySentence(
      notification.moderationCategory ?? null,
    );
    return (
      <Link
        href={{ pathname: `/t/${notification.threadId}`, hash: "new" }}
        onClick={onNavigate}
        className={`${bellRowLink} border-l-2 border-rule-strong`}
      >
        <span className="block font-mono text-ui text-ink">
          {categorySentence ?? `${label} was hidden by a steward.`}
        </span>
        {categorySentence ? (
          <span className="mt-0.5 block font-mono text-meta text-ink-faint">{label}</span>
        ) : null}
        <span className={`${categorySentence ? "" : "mt-0.5 "}block font-mono text-meta text-ink-faint`}>
          {when}
        </span>
      </Link>
    );
  }

  // Privacy F12: the actor is a pen name only when the inviter has a
  // named stitch in this thread; otherwise the notice carries null
  // and the row reads "someone invited you…".
  const actor = notification.penName ?? "someone";
  return (
    <Link
      href={{ pathname: `/t/${notification.threadId}`, hash: "add" }}
      onClick={onNavigate}
      className={`${bellRowLink} border-l-2 border-rule-strong`}
    >
      <span className="block font-mono text-ui text-ink">
        {`${actor} invited you to add a stitch`}
      </span>
      <span className="mt-0.5 block font-mono text-meta text-ink-faint">{label}</span>
      <span className="block font-mono text-meta text-ink-faint">{when}</span>
    </Link>
  );
}

/*
 * Prototype switch (mhdr-b): ?mh=b1 folds the phone bar into the
 * account hub, ?mh=b2 draws the spool as a thread under the bar.
 * Read once on mount; absent or unknown means the header as shipped.
 * Both variants only restyle below `sm` — desktop markup is unchanged.
 */
type MhVariant = "b1" | "b2" | null;

function useMhVariant(): MhVariant {
  const mh = useSyncExternalStore(
    () => () => {},
    () => new URLSearchParams(window.location.search).get("mh"),
    () => null,
  );
  return mh === "b1" ? "b1" : mh === "b2" ? "b2" : null;
}

/**
 * The spool (R7): always readable without a hover — below `sm` the
 * number carries its unit ("77 words."), at `sm` and up the track sits
 * beside a visible "words left" caption — and tapping it explains the
 * spool in a popover (touch reaches taps, never tooltips). The meter's
 * valuetext stays the screen-reader reading.
 */
function SpoolMeter({ wordsLeft }: { wordsLeft: number }): ReactNode {
  const unit = wordsLeft === 1 ? "word" : "words";
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="quiet"
            aria-label={`your spool. ${wordsLeft} ${unit} left today.`}
            className="min-h-11 shrink-0 px-1 hover:no-underline focus-visible:-outline-offset-2"
          >
            <span className="font-mono text-micro tracking-normal text-ink sm:hidden">
              {`${wordsLeft}`}
            </span>
            <Meter
              value={wordsLeft}
              max={SPOOL_WORDS}
              format={(value) => `${value}`}
              getValueLabel={(value) => (value === 1 ? "1 word left today" : `${value} words left today`)}
              aria-label="words left today"
              className={wordsLeft === 0 ? "hidden shrink-0 gap-3 text-ink-faint sm:flex" : "hidden shrink-0 gap-3 sm:flex"}
            >
              <MeterValue />
              <MeterTrack>
                <MeterIndicator />
              </MeterTrack>
            </Meter>
            <span className="hidden font-mono text-micro text-ink-faint sm:inline">words left</span>
          </Button>
        }
      />
      <PopoverContent variant="plain" align="end" sideOffset={8} className="w-64">
        <div className="flex flex-col gap-2">
          <PopoverTitle className="font-mono text-micro text-ink-soft">words left today.</PopoverTitle>
          <Text variant="ui" className="text-ink-soft">
            {`${wordsLeft} ${unit} left today. a new spool arrives at midnight, and reading is free.`}
          </Text>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/* Bell rows page through the notifications hook (poll cursor walks);
   the facade slice alone never caps history. Shared by the bell
   popover and the b1 hub's notifications section. */
function useNotificationData() {
  const client = useClient();
  // Plan 14b: bell rows page through the notifications hook (poll
  // cursor walks); the facade slice alone never caps history.
  const { rows: notifications, nextCursor, loadMore } = useNotificationsPage();
  const snapshotThreads = useStitched((state) => state.threads);
  const me = useStitched((state) => state.me);
  const now = useStitched((state) => state.now);
  // Threads are resolved lazily per notice (quote-only-own-stitch,
  // plan 14b): the snapshot cache first, a fetchThread per missing
  // thread after — never a corpus scan, never a latest-stitch guess.
  const [fetchedThreads, setFetchedThreads] = useState<Record<string, Thread>>({});
  const attemptedRef = useRef<Set<string>>(new Set());

  const threadsById = useMemo(() => {
    const map = new Map<string, Thread>();
    for (const thread of snapshotThreads) {
      map.set(thread.id, thread);
    }
    for (const [threadId, thread] of Object.entries(fetchedThreads)) {
      map.set(threadId, thread);
    }
    return map;
  }, [snapshotThreads, fetchedThreads]);
  const visible = useMemo(
    () =>
      [...notifications]
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, 20),
    [notifications],
  );
  useEffect(() => {
    for (const notification of visible) {
      const threadId = notification.threadId;
      if (threadsById.has(threadId) || attemptedRef.current.has(threadId)) {
        continue;
      }
      attemptedRef.current.add(threadId);
      void client
        .fetchThread(threadId)
        .then((thread) => {
          if (thread !== null) {
            setFetchedThreads((prev) =>
              prev[thread.id] === thread ? prev : { ...prev, [thread.id]: thread },
            );
          }
        })
        .catch(() => undefined);
    }
  }, [client, visible, threadsById]);
  const unreadCount = notifications.filter((notification) => !notification.read).length;
  return {
    visible,
    nextCursor,
    loadMore,
    threadsById,
    unreadCount,
    hasUnread: unreadCount > 0,
    me,
    now,
  };
}

function NotificationList({
  visible,
  threadsById,
  me,
  now,
  nextCursor,
  loadMore,
  onNavigate,
}: {
  visible: Notification[];
  threadsById: Map<string, Thread>;
  me: Me | null;
  now: string;
  nextCursor: string | null;
  loadMore: () => Promise<unknown>;
  onNavigate: () => void;
}): ReactNode {
  if (visible.length === 0) {
    return (
      <div className="border-t border-rule pt-2">
        <Text variant="ui" className="text-ink-soft">
          nothing yet. stitches, knots, and invites land here.
        </Text>
      </div>
    );
  }
  return (
    <>
      <ul className="flex max-h-80 flex-col divide-y divide-rule overflow-y-auto">
        {visible.map((notification) => (
          <li key={notification.id}>
            <NotificationRow
              notification={notification}
              thread={threadsById.get(notification.threadId)}
              me={me}
              now={now}
              onNavigate={onNavigate}
            />
          </li>
        ))}
      </ul>
      {nextCursor !== null ? (
        <div className="flex justify-center">
          <Button type="button" variant="quiet" size="sm" onClick={() => void loadMore()}>
            more.
          </Button>
        </div>
      ) : null}
    </>
  );
}

function NotificationsButton(): ReactNode {
  const client = useClient();
  const toast = useToast();
  const { visible, nextCursor, loadMore, threadsById, unreadCount, hasUnread, me, now } =
    useNotificationData();
  const [open, setOpen] = useState(false);
  /* One vermilion mark in the header (code#14, UXME-07): while today's
     seal dot shows beside the spool, the bell's dot goes ink instead of
     vermilion, so unread stays glanceable on kept days without a
     second seal-coloured mark. The count stays in the aria-label. */
  const sealShows = me !== null && keptToday(me, now);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      void client.markNotificationsRead().catch(() => {
        toast("something went wrong. try again.");
      });
    }
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        render={
          <IconButton
            aria-label={hasUnread ? `notifications, ${unreadCount} unread` : "notifications"}
            variant="quiet"
            className="relative h-11 w-8 shrink-0 pointer-coarse:w-11 focus-visible:-outline-offset-2 sm:size-11"
          >
            <Bell className="size-4" aria-hidden="true" />
            {hasUnread ? (
              <span
                aria-hidden="true"
                className={`absolute right-2.5 top-2.5 size-1.5 rounded-full ${sealShows ? "bg-ink" : "bg-seal"}`}
              />
            ) : null}
          </IconButton>
        }
      />
      <PopoverContent variant="plain" align="end" sideOffset={8} className="w-88">
        <div className="flex flex-col gap-2">
          <PopoverTitle className="font-mono text-micro text-ink-soft">notifications</PopoverTitle>
          <NotificationList
            visible={visible}
            threadsById={threadsById}
            me={me}
            now={now}
            nextCursor={nextCursor}
            loadMore={loadMore}
            onNavigate={() => setOpen(false)}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}

const hubLink =
  "flex min-h-11 items-center rounded-xs px-2 font-mono text-ui text-ink transition-colors duration-calm ease-ink hover:bg-ink-wash focus-visible:bg-ink-wash";

/**
 * b1 (phones only): the account mark is the hub. The bar keeps search,
 * sound and this mark (with the unread dot); spool, kept today, the
 * bell list and the pen name live in the sheet it opens, with the
 * account links and sign out below. Expanding notifications marks
 * them read, exactly as opening the bell does today.
 */
function MobileAccountHub({
  me,
  wordsLeft,
  now,
  onSignOut,
}: {
  me: Me;
  wordsLeft: number;
  now: string;
  onSignOut: () => void;
}): ReactNode {
  const client = useClient();
  const toast = useToast();
  const { visible, nextCursor, loadMore, threadsById, unreadCount, hasUnread } =
    useNotificationData();
  const [open, setOpen] = useState(false);
  const [showList, setShowList] = useState(false);
  const kept = keptToday(me, now);
  const unit = wordsLeft === 1 ? "word" : "words";
  const close = () => {
    setOpen(false);
    setShowList(false);
  };
  const toggleList = () => {
    const next = !showList;
    setShowList(next);
    if (next) {
      void client.markNotificationsRead().catch(() => {
        toast("something went wrong. try again.");
      });
    }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="quiet"
            aria-label={
              hasUnread
                ? `${me.penName}. account, spool and notifications, ${unreadCount} unread`
                : `${me.penName}. account, spool and notifications`
            }
            className="relative min-h-11 min-w-11 shrink-0 px-1 focus-visible:-outline-offset-2"
          >
            <CircleUserRound aria-hidden="true" className="size-4" />
            {hasUnread ? (
              <span
                aria-hidden="true"
                className={`absolute right-2.5 top-2.5 size-1.5 rounded-full ${kept ? "bg-ink" : "bg-seal"}`}
              />
            ) : null}
          </Button>
        }
      />
      <PopoverContent variant="plain" align="end" sideOffset={8} className="w-80">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-0.5">
            <span className="font-mono text-micro text-ink-faint">pen name</span>
            <span className="font-mono text-ui text-ink">{me.penName}</span>
          </div>
          <div className="flex flex-col gap-2 border-t border-rule pt-3">
            <span className="font-mono text-micro text-ink-faint">words left today.</span>
            <span className="font-mono text-ui text-ink">{`${wordsLeft} ${unit} left today.`}</span>
            <Meter
              value={wordsLeft}
              max={SPOOL_WORDS}
              getValueLabel={(value) => (value === 1 ? "1 word left today" : `${value} words left today`)}
              aria-label="words left today"
              className="w-full"
            >
              <MeterTrack className="h-0.5 w-full bg-rule">
                <MeterIndicator />
              </MeterTrack>
            </Meter>
            <Text variant="meta" className="text-ink-faint">
              a new spool arrives at midnight, and reading is free.
            </Text>
          </div>
          <div className="flex min-h-11 items-center gap-2 border-t border-rule pt-3">
            {kept ? (
              <>
                <span
                  data-seal-dot=""
                  role="img"
                  aria-label="today is kept."
                  className="size-2 shrink-0 rounded-full bg-seal"
                />
                <span className="font-mono text-ui text-ink">today is kept.</span>
              </>
            ) : (
              <>
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full border border-rule-strong"
                />
                <span className="font-mono text-ui text-ink-soft">today is not kept yet.</span>
              </>
            )}
          </div>
          <div className="border-t border-rule pt-2">
            <Button
              type="button"
              variant="quiet"
              aria-expanded={showList}
              aria-label={
                hasUnread ? `notifications, ${unreadCount} unread` : "notifications"
              }
              onClick={toggleList}
              className="min-h-11 w-full justify-start gap-2 px-2 text-ui hover:no-underline focus-visible:-outline-offset-2"
            >
              <Bell className="size-4" aria-hidden="true" />
              <span>notifications</span>
              {hasUnread ? (
                <span
                  aria-hidden="true"
                  className={`size-1.5 rounded-full ${kept ? "bg-ink" : "bg-seal"}`}
                />
              ) : null}
            </Button>
            {showList ? (
              <div className="pt-1">
                <NotificationList
                  visible={visible}
                  threadsById={threadsById}
                  me={me}
                  now={now}
                  nextCursor={nextCursor}
                  loadMore={loadMore}
                  onNavigate={close}
                />
              </div>
            ) : null}
          </div>
          <nav aria-label="account" className="flex flex-col border-t border-rule pt-2">
            <Link href="/me" onClick={close} className={hubLink}>
              your page
            </Link>
            <Link href="/me#kept" onClick={close} className={hubLink}>
              kept days
            </Link>
            <Link href="/me#hand" onClick={close} className={hubLink}>
              your hand
            </Link>
            <Link href="/me#languages" onClick={close} className={hubLink}>
              languages i read
            </Link>
          </nav>
          <div className="border-t border-rule pt-2">
            <Button
              type="button"
              variant="quiet"
              onClick={() => {
                close();
                onSignOut();
              }}
              className="min-h-11 w-full justify-start px-2 text-ui hover:no-underline focus-visible:-outline-offset-2"
            >
              sign out
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * b2 (phones only): words left as a thin spool thread drawn under the
 * header hairline, across the column width. The row carries no count
 * of its own beyond the caption at its left and the seal at its right;
 * tapping anywhere on the 44px row explains the spool. The row sits
 * outside the sticky bar, so it scrolls away and only the bar sticks.
 */
function SpoolThreadLine({
  wordsLeft,
  kept,
}: {
  wordsLeft: number;
  kept: boolean;
}): ReactNode {
  const unit = wordsLeft === 1 ? "word" : "words";
  return (
    <div data-mh-spool-line="" className="sm:hidden">
      <div className="mx-auto flex w-full max-w-column items-center pl-5 pr-5 xs:pl-10 xs:pr-10">
        <Popover>
          <PopoverTrigger
            render={
              <Button
                type="button"
                variant="quiet"
                aria-label={`your spool. ${wordsLeft} ${unit} left today.`}
                className="min-h-11 w-full justify-start gap-3 px-0 hover:no-underline focus-visible:-outline-offset-2"
              >
                <span className="shrink-0 font-mono text-micro tracking-normal text-ink">
                  {`${wordsLeft} ${unit} left`}
                </span>
                <Meter
                  value={wordsLeft}
                  max={SPOOL_WORDS}
                  getValueLabel={(value) => (value === 1 ? "1 word left today" : `${value} words left today`)}
                  aria-label="words left today"
                  className={wordsLeft === 0 ? "min-w-0 flex-1 text-ink-faint" : "min-w-0 flex-1"}
                >
                  <MeterTrack className="h-0.5 w-full bg-rule-strong">
                    <MeterIndicator />
                  </MeterTrack>
                </Meter>
                {kept ? (
                  <span
                    data-seal-dot=""
                    role="img"
                    aria-label="today is kept."
                    className="size-2 shrink-0 rounded-full bg-seal"
                  />
                ) : null}
              </Button>
            }
          />
          <PopoverContent variant="plain" align="start" sideOffset={4} className="w-64">
            <div className="flex flex-col gap-2">
              <PopoverTitle className="font-mono text-micro text-ink-soft">words left today.</PopoverTitle>
              <Text variant="ui" className="text-ink-soft">
                {`${wordsLeft} ${unit} left today. a new spool arrives at midnight, and reading is free.`}
              </Text>
              {kept ? (
                <span className="flex items-center gap-2 font-mono text-meta text-ink-soft">
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-seal" />
                  today is kept.
                </span>
              ) : null}
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

/** Sticky app header: wordmark, then the spool meter, notifications and the pen-name menu (sign in when signed out). */
export function AppHeader(): ReactNode {
  const client = useClient();
  const router = useRouter();
  const toast = useToast();
  const me = useStitched((state) => state.me);
  const ready = useStitched((state) => state.ready);
  const stateNow = useStitched((state) => state.now);
  const [signInOpen, setSignInOpen] = useState(false);
  useNotificationSounds();

  const wordsLeft = wordsLeftToday(me);
  const variant = useMhVariant();
  const isB1 = variant === "b1";
  const isB2 = variant === "b2";
  const folded = isB1 || isB2;

  const handleSignOut = () => {
    void client
      .signOut()
      .then(() => {
        // Server components re-read the cleared session
        // cookie from the next look (plan 14b step 3).
        router.refresh();
      })
      .catch(() => {
        toast("something went wrong. try again.");
      });
  };

  /* The sound control lives in the header bar itself, the same in
     both states (W1): never inside the account menu. */

  return (
    <>
    <header data-mh={variant ?? "default"} className="sticky top-0 z-40 border-b border-rule bg-texture-paper">
      {/* Below sm the right padding steps down (flows#7): signed in, the
          cluster otherwise runs flush to the 320px edge with no breathing
          room; at sm and up the header keeps its full padding. */}
      <div className="mx-auto flex h-14 w-full max-w-column items-center justify-between gap-0 pl-4 pr-1 xs:gap-1 xs:pl-10 sm:gap-4 sm:pl-12 sm:pr-6 wide:pl-6">
        {/* The wordmark is always one line (founder, 2026-12-12; replaces
            R8's two-line wrap). Below sm the cluster makes room instead:
            the spool shows its number only and the pen name becomes an
            account mark. */}
        <Link
          href="/"
          className="flex min-h-11 shrink-0 items-center whitespace-nowrap font-serif text-ui text-ink focus-visible:-outline-offset-2 sm:text-title"
        >
          Stitched Thoughts
        </Link>
        {!ready ? null : me === null ? (
          <div className="flex shrink-0 items-center gap-0 sm:gap-1">
            <SearchEntry />
            <SoundToggle />
            <Button variant="quiet" className="min-h-11 shrink-0 px-1.5 sm:px-4" onClick={() => setSignInOpen(true)}>
              sign in
            </Button>
          </div>
        ) : (
          <div className="flex min-w-0 shrink-0 items-center gap-0 sm:gap-4">
            <SearchEntry />
            {folded ? (
              <div className="hidden shrink-0 sm:block">
                <SpoolMeter wordsLeft={wordsLeft} />
              </div>
            ) : (
              <SpoolMeter wordsLeft={wordsLeft} />
            )}
            {keptToday(me, stateNow) ? (
              <span
                data-seal-dot=""
                role="img"
                aria-label="today is kept."
                className={
                  folded
                    ? "ml-0.5 hidden size-2 shrink-0 rounded-full bg-seal sm:ml-0 sm:block"
                    : "ml-0.5 size-2 shrink-0 rounded-full bg-seal sm:ml-0"
                }
              />
            ) : null}
            <div className="flex shrink-0 items-center gap-0 sm:gap-2">
              <SoundToggle />
              {isB1 ? (
                <div className="hidden shrink-0 sm:block">
                  <NotificationsButton />
                </div>
              ) : (
                <NotificationsButton />
              )}
              {isB1 ? (
                <>
                  <div className="hidden shrink-0 sm:block">
                    <Menu
                      onAction={(value) => {
                        if (value === "sign-out") {
                          handleSignOut();
                        }
                      }}
                    >
                      <MenuTrigger variant="quiet" aria-label={me.penName} className="min-h-11 min-w-8 shrink-0 px-0.5 pointer-coarse:min-w-11 focus-visible:-outline-offset-2 sm:min-w-11 sm:px-2">
                        <CircleUserRound aria-hidden="true" className="size-4 sm:hidden" />
                        <span className="hidden max-w-32 truncate sm:inline">{me.penName}</span>
                      </MenuTrigger>
                      <MenuContent align="end" sideOffset={8}>
                        <div className="px-2 pb-1 pt-1.5 font-mono text-micro text-ink-faint">{me.penName}</div>
                        <MenuItem render={<Link href="/me" />}>your page</MenuItem>
                        <MenuItem render={<Link href="/me#kept" />}>kept days</MenuItem>
                        <MenuItem render={<Link href="/me#hand" />}>your hand</MenuItem>
                        <MenuItem render={<Link href="/me#languages" />}>languages i read</MenuItem>
                        <MenuSeparator />
                        <MenuItem value="sign-out">sign out</MenuItem>
                      </MenuContent>
                    </Menu>
                  </div>
                  <div className="shrink-0 sm:hidden">
                    <MobileAccountHub
                      me={me}
                      wordsLeft={wordsLeft}
                      now={stateNow}
                      onSignOut={handleSignOut}
                    />
                  </div>
                </>
              ) : (
                <Menu
                  onAction={(value) => {
                    if (value === "sign-out") {
                      handleSignOut();
                    }
                  }}
                >
                  <MenuTrigger variant="quiet" aria-label={me.penName} className="min-h-11 min-w-8 shrink-0 px-0.5 pointer-coarse:min-w-11 focus-visible:-outline-offset-2 sm:min-w-11 sm:px-2">
                    <CircleUserRound aria-hidden="true" className="size-4 sm:hidden" />
                    <span className="hidden max-w-32 truncate sm:inline">{me.penName}</span>
                  </MenuTrigger>
                  <MenuContent align="end" sideOffset={8}>
                    <div className="px-2 pb-1 pt-1.5 font-mono text-micro text-ink-faint">{me.penName}</div>
                    <MenuItem render={<Link href="/me" />}>your page</MenuItem>
                    <MenuItem render={<Link href="/me#kept" />}>kept days</MenuItem>
                    <MenuItem render={<Link href="/me#hand" />}>your hand</MenuItem>
                    <MenuItem render={<Link href="/me#languages" />}>languages i read</MenuItem>
                    <MenuSeparator />
                    <MenuItem value="sign-out">sign out</MenuItem>
                  </MenuContent>
                </Menu>
              )}
            </div>
          </div>
        )}
      </div>
      <SignInDialog open={signInOpen} onOpenChange={setSignInOpen} />
    </header>
    {isB2 && ready && me !== null ? (
      <SpoolThreadLine wordsLeft={wordsLeft} kept={keptToday(me, stateNow)} />
    ) : null}
    </>
  );
}
