"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { Bell, User } from "lucide-react";
import { useClient, useStitched } from "@/data/provider";
import { SPOOL_WORDS, wordsLeftToday } from "@/domain/rules";
import type { Notification, Thread } from "@/domain/types";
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
import { PenNameLink } from "@/features/people";
import { truncateWords } from "../reading/format";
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

function NotificationLabel({
  notification,
  thread,
  onNavigate,
}: {
  notification: Notification;
  thread: Thread | undefined;
  onNavigate: () => void;
}): ReactNode {
  const title = (
    <Link
      href={`/t/${notification.threadId}`}
      onClick={onNavigate}
      className="underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:underline"
    >
      {threadLabel(thread)}
    </Link>
  );
  if (notification.kind === "knotted") {
    const hands = new Set((thread?.stitches ?? []).map((stitch) => stitch.hand)).size;
    return (
      <>
        {title}
        {` was knotted. ${hands} ${hands === 1 ? "hand" : "hands"}.`}
      </>
    );
  }
  if (notification.penName !== null) {
    return (
      <>
        <span onClick={onNavigate}>
          <PenNameLink penName={notification.penName} />
        </span>
        {notification.kind === "invited"
          ? " invited you to add a stitch to "
          : " added a stitch to "}
        {title}
      </>
    );
  }
  return (
    <>
      {"someone added a stitch to "}
      {title}
    </>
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
            {hasUnread ? (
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
                  <div className="flex min-h-11 items-center rounded-xs px-2 py-2 font-mono text-ui text-ink">
                    <span className="min-w-0">
                      <NotificationLabel
                        notification={notification}
                        thread={threadsById.get(notification.threadId)}
                        onNavigate={() => setOpen(false)}
                      />
                    </span>
                  </div>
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
      <div className="mx-auto flex h-14 w-full max-w-column items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6">
        <Link
          href="/"
          className="flex min-h-11 shrink-0 items-center whitespace-nowrap font-serif text-meta text-ink sm:text-title"
        >
          Stitched Thoughts
        </Link>
        {!ready ? null : me === null ? (
          <div className="flex shrink-0 items-center gap-1">
            <SoundToggle className="size-11 shrink-0" />
            <Button variant="quiet" className="min-h-11 shrink-0" onClick={() => setSignInOpen(true)}>
              sign in
            </Button>
          </div>
        ) : (
          <div className="flex min-w-0 shrink-0 items-center gap-2 sm:gap-4">
            <SpoolMeter wordsLeft={wordsLeft} />
            <div className="flex shrink-0 items-center gap-1">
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
                <MenuTrigger variant="quiet" aria-label={me.penName} className="min-h-11 min-w-11 shrink-0 px-2">
                  <span className="hidden max-w-32 truncate sm:block">{me.penName}</span>
                  <User className="size-4 sm:hidden" strokeWidth={1.5} aria-hidden="true" />
                </MenuTrigger>
                <MenuContent align="end" sideOffset={8}>
                  <MenuItem render={<Link href="/me" />}>your page</MenuItem>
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
