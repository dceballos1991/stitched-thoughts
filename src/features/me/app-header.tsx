"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { useClient, useStitched } from "@/data/provider";
import { wordsLeftToday } from "@/domain/rules";
import type { Notification, Thread } from "@/domain/types";
import {
  Button,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Text,
} from "@/ui";
import { NewThreadButton } from "@/features/compose";
import { SignInDialog } from "./sign-in-dialog";

function threadLabel(thread: Thread | undefined): string {
  if (thread === undefined) {
    return "this thread";
  }
  if (thread.title !== null) {
    return thread.title;
  }
  const opening = thread.stitches[0];
  return opening === undefined ? "this thread" : opening.text;
}

function notificationLabel(notification: Notification, thread: Thread | undefined): string {
  const title = threadLabel(thread);
  if (notification.kind === "knotted") {
    const hands = new Set((thread?.stitches ?? []).map((stitch) => stitch.hand)).size;
    return `${title} was knotted. ${hands} ${hands === 1 ? "hand" : "hands"}.`;
  }
  if (notification.penName !== null) {
    return `${notification.penName} added a stitch to ${title}`;
  }
  return `Someone added a stitch to ${title}`;
}

function NotificationsButton(): ReactNode {
  const client = useClient();
  const notifications = useStitched((state) => state.notifications);
  const threads = useStitched((state) => state.threads);
  const [open, setOpen] = useState(false);

  const threadsById = useMemo(() => new Map(threads.map((thread) => [thread.id, thread])), [threads]);
  const hasUnread = notifications.some((notification) => !notification.read);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      void client.markNotificationsRead();
    }
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        render={
          <IconButton aria-label="notifications" variant="quiet" className="relative size-11 sm:size-9">
            <Bell className="size-4" strokeWidth={1.25} aria-hidden="true" />
            {hasUnread ? (
              <span aria-hidden="true" className="absolute right-2 top-2 size-1.5 rounded-full bg-seal" />
            ) : null}
          </IconButton>
        }
      />
      <PopoverContent align="end" sideOffset={8} className="w-80">
        <div className="flex flex-col gap-2">
          <Text variant="micro">notifications</Text>
          {notifications.length === 0 ? (
            <Text variant="meta">Nothing yet.</Text>
          ) : (
            <ul className="flex flex-col">
              {notifications.map((notification) => (
                <li key={notification.id}>
                  <Link
                    href={`/t/${notification.threadId}`}
                    onClick={() => setOpen(false)}
                    className="block rounded-xs px-2 py-2 font-mono text-ui text-ink transition-colors duration-calm ease-ink hover:bg-ink-ghost"
                  >
                    {notificationLabel(notification, threadsById.get(notification.threadId))}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Sticky app header: wordmark, words left today, write button (from compose), notifications, account menu / sign in. */
export function AppHeader(): ReactNode {
  const client = useClient();
  const me = useStitched((state) => state.me);
  const [signInOpen, setSignInOpen] = useState(false);

  const wordsLeft = wordsLeftToday(me);
  const wordsLeftWide = wordsLeft === 0 ? "no words left today" : `${wordsLeft} words left`;

  return (
    <header className="sticky top-0 z-40 border-b border-rule bg-texture-paper">
      <div className="mx-auto flex max-w-column items-center justify-between gap-3 px-6 py-2">
        <Link
          href="/"
          className="flex min-h-11 items-center font-serif text-title text-ink"
        >
          Stitched Thoughts
        </Link>
        {me === null ? (
          <div className="flex items-center gap-3">
            <Button variant="quiet" className="min-h-11" onClick={() => setSignInOpen(true)}>
              sign in
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-1 sm:gap-3">
            <span className="flex min-h-11 items-center font-mono text-meta text-ink-soft">
              <span className="hidden sm:inline">{wordsLeftWide}</span>
              <span className="sm:hidden">{wordsLeft}</span>
            </span>
            <NewThreadButton variant="header" />
            <NotificationsButton />
            <Menu
              onAction={(value) => {
                if (value === "sign-out") {
                  void client.signOut();
                }
              }}
            >
              <MenuTrigger variant="quiet" className="max-w-44 min-h-11 truncate px-2">
                {me.penName}
              </MenuTrigger>
              <MenuContent align="end" sideOffset={8}>
                <MenuItem render={<Link href="/me" />}>your page</MenuItem>
                <MenuSeparator />
                <MenuItem value="sign-out">sign out</MenuItem>
              </MenuContent>
            </Menu>
          </div>
        )}
      </div>
      <SignInDialog open={signInOpen} onOpenChange={setSignInOpen} />
    </header>
  );
}
