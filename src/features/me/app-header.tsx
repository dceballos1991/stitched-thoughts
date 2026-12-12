"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { Bell, User } from "lucide-react";
import { useClient, useStitched } from "@/data/provider";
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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useSoundOptional,
  useToast,
  type SoundSetting,
} from "@/ui";
import { nextSoundSetting } from "@/styles/sound-tokens";
import { SearchEntry } from "@/features/search";
import { ago, quoteLead, stitchActorName, truncateWords } from "../reading/format";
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
 * The stitch a bell row quotes: the notice's own stitch when recorded,
 * else the latest other hand's stitch at or before the notice. Resolved
 * against visible stitches only (code#4): a blocked hand's stitch never
 * quotes, and a recorded stitch that is blocked or gone resolves to
 * nothing rather than falling through to a later stitch.
 */
function bellStitch(
  notification: Notification,
  thread: Thread | undefined,
  me: Me | null,
): Stitch | undefined {
  if (thread === undefined) {
    return undefined;
  }
  const visible = visibleStitches(thread, me);
  if (notification.stitchId !== undefined) {
    return visible.find((stitch) => stitch.id === notification.stitchId);
  }
  if (notification.kind !== "stitched") {
    return visible[visible.length - 1];
  }
  const at = Date.parse(notification.createdAt);
  const before = visible.filter(
    (stitch) => !stitch.isMine && (Number.isNaN(at) || Date.parse(stitch.createdAt) <= at),
  );
  if (before.length > 0) {
    return before[before.length - 1];
  }
  const others = visible.filter((stitch) => !stitch.isMine);
  return others[others.length - 1] ?? visible[visible.length - 1];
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
    return (
      <Link
        href={{ pathname: `/t/${notification.threadId}`, hash: "new" }}
        onClick={onNavigate}
        {...ruleProps}
      >
        <span className="block font-mono text-ui text-ink">
          {`${actor} continued: `}
          {lead !== null && lead.text !== "" ? (
            <span className="font-serif italic">{`"${lead.text}${lead.hasMore ? "..." : ""}"`}</span>
          ) : null}
        </span>
        <span className="mt-0.5 block font-mono text-meta text-ink-faint">
          {label} · <span className="whitespace-nowrap">{when}</span>
        </span>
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
      <span className="mt-0.5 block font-mono text-meta text-ink-faint">
        {label} · <span className="whitespace-nowrap">{when}</span>
      </span>
    </Link>
  );
}

function spoolTooltip(wordsLeft: number): string {
  return wordsLeft === 1 ? "1 word left today" : `${wordsLeft} words left today`;
}

/**
 * The spool: a quiet meter of the words left today. No control, just a
 * reading — deliberately not a tab stop; the valuetext ("N words left
 * today") carries the meaning, and the track drops away below `sm` so
 * the header fits phone widths.
 */
function SpoolMeter({ wordsLeft }: { wordsLeft: number }): ReactNode {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Meter
            value={wordsLeft}
            max={SPOOL_WORDS}
            format={(value) => `${value}`}
            getValueLabel={(value) => (value === 1 ? "1 word left today" : `${value} words left today`)}
            aria-label="words left today"
            className={wordsLeft === 0 ? "shrink-0 gap-1 text-ink-faint sm:gap-2" : "shrink-0 gap-1 sm:gap-2"}
          >
            <MeterValue />
            <MeterTrack className="hidden sm:block">
              <MeterIndicator />
            </MeterTrack>
          </Meter>
        }
      />
      <TooltipContent sideOffset={6}>{spoolTooltip(wordsLeft)}</TooltipContent>
    </Tooltip>
  );
}

const SOUND_STATE_WORDS: Record<SoundSetting, string> = {
  off: "off",
  sounds: "sounds on",
  music: "sounds and music on",
};

function NotificationsButton(): ReactNode {
  const client = useClient();
  const toast = useToast();
  const notifications = useStitched((state) => state.notifications);
  const threads = useStitched((state) => state.threads);
  const me = useStitched((state) => state.me);
  const now = useStitched((state) => state.now);
  const [open, setOpen] = useState(false);

  const threadsById = useMemo(() => new Map(threads.map((thread) => [thread.id, thread])), [threads]);
  const visible = useMemo(
    () =>
      [...notifications]
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, 20),
    [notifications],
  );
  const unreadCount = notifications.filter((notification) => !notification.read).length;
  const hasUnread = unreadCount > 0;
  /* One vermilion mark in the header (code#14): while today's seal dot
     shows beside the spool, the bell dot stands down; the unread count
     stays in the button's aria-label. */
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
            className="relative size-11 shrink-0"
          >
            <Bell className="size-4" aria-hidden="true" />
            {hasUnread && !sealShows ? (
              <span aria-hidden="true" className="absolute right-2.5 top-2.5 size-1.5 rounded-full bg-seal" />
            ) : null}
          </IconButton>
        }
      />
      <PopoverContent variant="plain" align="end" sideOffset={8} className="w-80">
        <div className="flex flex-col gap-2">
          <PopoverTitle className="font-mono text-micro text-ink-soft">notifications</PopoverTitle>
          {visible.length === 0 ? (
            <Text variant="meta">nothing yet.</Text>
          ) : (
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
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Sticky app header: wordmark, then the spool meter, notifications and the pen-name menu (sign in when signed out). */
export function AppHeader(): ReactNode {
  const client = useClient();
  const toast = useToast();
  const sound = useSoundOptional();
  const me = useStitched((state) => state.me);
  const ready = useStitched((state) => state.ready);
  const stateNow = useStitched((state) => state.now);
  const [signInOpen, setSignInOpen] = useState(false);
  useNotificationSounds();

  const wordsLeft = wordsLeftToday(me);
  const soundSetting: SoundSetting = sound?.setting ?? "sounds";

  /* The account-menu copy of the sound cycle: below `sm` the header
     toggle steps aside and this item carries the control. */
  const cycleSound = () => {
    if (sound === null) {
      return;
    }
    const next = nextSoundSetting(soundSetting);
    if (next === "off") {
      sound.play("sound.off", { force: true });
      sound.setSetting("off");
    } else {
      sound.setSetting(next);
      sound.play("sound.on", { force: true });
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-rule bg-texture-paper">
      {/* Below sm the right padding steps down (flows#7): signed in, the
          cluster otherwise runs flush to the 320px edge with no breathing
          room; at sm and up the header keeps its full padding. */}
      <div className="mx-auto flex h-14 w-full max-w-column items-center justify-between gap-1 pl-10 pr-2 sm:gap-4 sm:pl-12 sm:pr-6 wide:pl-6">
        <Link
          href="/"
          className="flex min-h-11 shrink-0 items-center whitespace-nowrap font-serif text-meta text-ink sm:text-title"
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
                className="size-2 shrink-0 rounded-full bg-seal"
              />
            ) : null}
            <div className="flex shrink-0 items-center gap-0 sm:gap-1">
              <span className="hidden sm:inline-flex">
                <SoundToggle className="size-11 shrink-0" />
              </span>
              <NotificationsButton />
              <Menu
                onAction={(value) => {
                  if (value === "sign-out") {
                    void client.signOut().catch(() => {
                      toast("something went wrong. try again.");
                    });
                  }
                  if (value === "sound-cycle") {
                    cycleSound();
                  }
                }}
              >
                <MenuTrigger variant="quiet" aria-label={me.penName} className="min-h-11 min-w-11 shrink-0 px-1 sm:px-2">
                  <span className="hidden max-w-32 truncate sm:block">{me.penName}</span>
                  <User className="size-4 sm:hidden" strokeWidth={1.5} aria-hidden="true" />
                </MenuTrigger>
                <MenuContent align="end" sideOffset={8}>
                  <MenuItem render={<Link href="/me" />}>your page</MenuItem>
                  <MenuItem render={<Link href="/me#languages" />}>languages i read</MenuItem>
                  <MenuItem value="sound-cycle">{`sound: ${SOUND_STATE_WORDS[soundSetting]}`}</MenuItem>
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
