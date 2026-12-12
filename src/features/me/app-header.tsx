"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, Check } from "lucide-react";
import { useClient, useNotificationsPage, useStitched } from "@/data/provider";
import { SPOOL_WORDS, keptToday, threadColors, visibleStitches, wordsLeftToday } from "@/domain/rules";
import type { Me, Notification, Stitch, Thread } from "@/domain/types";
import {
  Button,
  IconButton,
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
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
  SOUND_CHOICE_LABELS,
  SoundToggle,
  Text,
  useSoundOptional,
  useToast,
  type SoundSetting,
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
              {`${wordsLeft} ${unit}.`}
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

function NotificationsButton(): ReactNode {
  const client = useClient();
  const toast = useToast();
  // Plan 14b: bell rows page through the notifications hook (poll
  // cursor walks); the facade slice alone never caps history.
  const { rows: notifications, nextCursor, loadMore } = useNotificationsPage();
  const snapshotThreads = useStitched((state) => state.threads);
  const me = useStitched((state) => state.me);
  const now = useStitched((state) => state.now);
  const [open, setOpen] = useState(false);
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
  const hasUnread = unreadCount > 0;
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
            className="relative size-11 shrink-0 focus-visible:-outline-offset-2"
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
          {visible.length === 0 ? (
            <div className="border-t border-rule pt-2">
              <Text variant="ui" className="text-ink-soft">
                nothing yet. stitches, knots, and invites land here.
              </Text>
            </div>
          ) : (
            <>
              <ul className="flex max-h-80 flex-col divide-y divide-rule overflow-y-auto">
                {visible.map((notification) => (
                  <li key={notification.id}>
                    <NotificationRow
                      notification={notification}
                      thread={threadsById.get(notification.threadId)}
                      me={me}
                      now={now}
                      onNavigate={() => setOpen(false)}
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
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Sticky app header: wordmark, then the spool meter, notifications and the pen-name menu (sign in when signed out). */
export function AppHeader(): ReactNode {
  const client = useClient();
  const router = useRouter();
  const toast = useToast();
  const sound = useSoundOptional();
  const me = useStitched((state) => state.me);
  const ready = useStitched((state) => state.ready);
  const stateNow = useStitched((state) => state.now);
  const [signInOpen, setSignInOpen] = useState(false);
  useNotificationSounds();

  const wordsLeft = wordsLeftToday(me);
  const soundSetting: SoundSetting = sound?.setting ?? "sounds";

  /* The account-menu copy of the sound menu: below `sm` the header
     bell steps aside and these radio items carry the same three
     choices, with the same switch sounds. */
  const chooseSound = (next: SoundSetting) => {
    if (sound === null || next === soundSetting) {
      return;
    }
    if (next === "off") {
      sound.play("sound.off");
      sound.setSetting("off");
    } else {
      sound.setSetting(next);
      sound.play("sound.on");
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-rule bg-texture-paper">
      {/* Below sm the right padding steps down (flows#7): signed in, the
          cluster otherwise runs flush to the 320px edge with no breathing
          room; at sm and up the header keeps its full padding. */}
      <div className="mx-auto flex h-14 w-full max-w-column items-center justify-between gap-0 pl-10 pr-1 sm:gap-4 sm:pl-12 sm:pr-6 wide:pl-6">
        {/* Below sm the wordmark wraps to two stacked lines at the same
            text-ui size (R8) instead of shrinking or pushing the
            signed-in cluster off a 320px header (UXME-30). */}
        <Link
          href="/"
          className="flex min-h-11 max-w-16 flex-wrap items-center font-serif text-ui text-ink focus-visible:-outline-offset-2 sm:max-w-none sm:flex-nowrap sm:whitespace-nowrap sm:text-title"
        >
          Stitched Thoughts
        </Link>
        {!ready ? null : me === null ? (
          <div className="flex shrink-0 items-center gap-0 sm:gap-1">
            <SearchEntry />
            <SoundToggle className="size-11 shrink-0" />
            <Button variant="quiet" className="min-h-11 shrink-0 px-1.5 sm:px-4" onClick={() => setSignInOpen(true)}>
              sign in
            </Button>
          </div>
        ) : (
          <div className="flex min-w-0 shrink-0 items-center gap-0 sm:gap-4">
            <SearchEntry />
            <SpoolMeter wordsLeft={wordsLeft} />
            {keptToday(me, stateNow) ? (
              <span
                data-seal-dot=""
                role="img"
                aria-label="today is kept."
                className="ml-0.5 size-2 shrink-0 rounded-full bg-seal sm:ml-0"
              />
            ) : null}
            <div className="flex shrink-0 items-center gap-0 sm:gap-2">
              <span className="hidden sm:inline-flex">
                <SoundToggle className="size-11 shrink-0" />
              </span>
              <NotificationsButton />
              <Menu
                onAction={(value) => {
                  if (value === "sign-out") {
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
                  }
                }}
              >
                <MenuTrigger variant="quiet" aria-label={me.penName} className="min-h-11 min-w-11 shrink-0 px-0.5 focus-visible:-outline-offset-2 sm:px-2">
                  <span className="max-w-12 truncate sm:max-w-32">{me.penName}</span>
                </MenuTrigger>
                <MenuContent align="end" sideOffset={8}>
                  <div className="px-2 pb-1 pt-1.5 font-mono text-micro text-ink-faint">{me.penName}</div>
                  <MenuItem render={<Link href="/me" />}>your page</MenuItem>
                  <MenuItem render={<Link href="/me#kept" />}>kept days</MenuItem>
                  <MenuItem render={<Link href="/me#hand" />}>your hand</MenuItem>
                  <MenuItem render={<Link href="/me#languages" />}>languages i read</MenuItem>
                  <MenuSeparator />
                  <MenuGroup>
                    <MenuGroupLabel className="sm:hidden">sound</MenuGroupLabel>
                    <MenuRadioGroup value={soundSetting} onValueChange={(next) => chooseSound(next as SoundSetting)}>
                      {(["off", "sounds", "music"] as SoundSetting[]).map((choice) => (
                        <MenuRadioItem key={choice} value={choice}>
                          <MenuItemIndicator>
                            <Check className="size-4" strokeWidth={1.5} aria-hidden="true" />
                          </MenuItemIndicator>
                          {SOUND_CHOICE_LABELS[choice]}
                        </MenuRadioItem>
                      ))}
                    </MenuRadioGroup>
                  </MenuGroup>
                  <MenuSeparator />
                  <MenuItem value="sign-out">sign out</MenuItem>
                </MenuContent>
              </Menu>
            </div>
          </div>
        )}
      </div>
      <SignInDialog open={signInOpen} onOpenChange={setSignInOpen} />
    </header>
  );
}
