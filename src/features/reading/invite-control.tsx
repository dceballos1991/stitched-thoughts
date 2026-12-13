"use client";

// "invite a writer" — on the full thread view for participants, and beside
// follow in a stitch's note for its author. The sheet lists candidates
// (followed first, labelled "following") with one recent line by each
// writer as a taster; a writer already invited to this thread reads
// "invited" and its row is disabled, so no one is invited twice.
import { useMemo, useState, type ReactNode } from "react";
import { canInvite, inviteCandidates, recentLineByWriter } from "@/domain/rules";
import type { Thread } from "@/domain/types";
import { useClient, useStitched } from "@/data/provider";
import {
  Button,
  Input,
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogTitle,
  ResponsiveDialogTrigger,
  cx,
  useSoundOptional,
  useToast,
} from "@/ui";
import { errorToastCopy } from "./format";

function InviteSheet({
  thread,
  open,
  onOpenChange,
  trigger,
  candidate,
}: {
  thread: Thread;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactNode;
  /** pre-filter to this writer (opened from their stitch note) */
  candidate?: string;
}): ReactNode {
  const client = useClient();
  const toast = useToast();
  const sound = useSoundOptional();
  const state = useStitched((clientState) => clientState);
  const [filter, setFilter] = useState("");
  const [inviting, setInviting] = useState<string | null>(null);

  /* Opening from a stitch note pre-filters to its author. */
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setFilter(candidate ?? "");
    }
  }

  const candidates = useMemo(() => inviteCandidates(state, thread), [state, thread]);
  const followed = useMemo(
    () => new Set(state.me?.following ?? []),
    [state.me?.following],
  );
  const invited = useMemo(
    () =>
      new Set(
        (state.sentInvites ?? [])
          .filter((entry) => entry.threadId === thread.id)
          .map((entry) => entry.penName),
      ),
    [state.sentInvites, thread.id],
  );
  const query = filter.trim().toLowerCase();
  const shown =
    query === ""
      ? candidates
      : candidates.filter((penName) => penName.toLowerCase().includes(query));

  async function invite(penName: string) {
    setInviting(penName);
    try {
      await client.invite({ threadId: thread.id, penName });
      sound?.play("invite.send");
      toast(`invited ${penName}.`);
      onOpenChange(false);
      setFilter("");
    } catch (error) {
      toast(errorToastCopy(error));
    } finally {
      setInviting(null);
    }
  }

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      {trigger}
      {/* As in the share sheet (F1): focus entering this sheet must
          not settle the stitch note that owns it. */}
      <ResponsiveDialogContent
        onBlur={(event) => {
          if (open) {
            event.stopPropagation();
          }
        }}
      >
        <ResponsiveDialogTitle>invite a writer</ResponsiveDialogTitle>
        <ResponsiveDialogDescription>
          they get a quiet invitation to this thread.
        </ResponsiveDialogDescription>
        <Input
          aria-label="filter pen names"
          placeholder="filter pen names"
          value={filter}
          onValueChange={setFilter}
        />
        {candidates.length === 0 ? (
          <p aria-live="polite" className="font-mono text-ui text-ink-soft">no one to invite yet.</p>
        ) : shown.length === 0 ? (
          <p aria-live="polite" className="font-mono text-ui text-ink-soft">no pen names match.</p>
        ) : (
          <div
            /* The bottom fade stands only where the list actually
               scrolls (F25), so a short list never fades its last row. */
            className={cx(
              "flex max-h-80 flex-col divide-y divide-rule overflow-y-auto",
              shown.length > 6 ? "mask-fade-b" : null,
            )}
          >
            {shown.map((penName) => {
              const alreadyInvited = invited.has(penName);
              const isFollowing = followed.has(penName);
              const taster = recentLineByWriter(state, penName);
              return (
                <Button
                  key={penName}
                  type="button"
                  variant="quiet"
                  aria-label={
                    alreadyInvited
                      ? `${penName} (invited)`
                      : isFollowing
                        ? `${penName} (following)`
                        : penName
                  }
                  disabled={inviting !== null || alreadyInvited}
                  onClick={() => void invite(penName)}
                  className="h-auto w-full flex-col items-stretch justify-center gap-0.5 border-t border-t-rule px-2 py-3 text-left whitespace-normal first:border-t-0 hover:bg-ink-wash"
                >
                  <span className="flex w-full min-w-0 items-center justify-between gap-3">
                    <span className="min-w-0 truncate">{penName}</span>
                    {alreadyInvited ? (
                      <span aria-hidden="true" className="shrink-0 font-mono text-meta text-ink-faint">
                        invited
                      </span>
                    ) : isFollowing ? (
                      <span aria-hidden="true" className="shrink-0 font-mono text-meta text-ink-faint">
                        following
                      </span>
                    ) : null}
                  </span>
                  {taster !== null ? (
                    <span className="block w-full truncate font-serif text-meta text-ink-soft italic">
                      {taster}
                    </span>
                  ) : null}
                </Button>
              );
            })}
          </div>
        )}
        <div className="flex items-center justify-end">
          <ResponsiveDialogClose variant="muted" glyph="x">close</ResponsiveDialogClose>
        </div>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

/** The thread footer door, for participants only (canInvite). */
export function InviteControl({ thread }: { thread: Thread }): React.ReactNode {
  const me = useStitched((state) => state.me);
  const [open, setOpen] = useState(false);
  if (!canInvite(thread, me)) {
    return null;
  }
  return (
    <InviteSheet
      thread={thread}
      open={open}
      onOpenChange={setOpen}
      trigger={
        <ResponsiveDialogTrigger variant="muted" glyph="plus" className="min-h-11 px-0">
          invite a writer
        </ResponsiveDialogTrigger>
      }
    />
  );
}

/**
 * "invite a writer" beside follow in a stitch note, pre-filtered to that
 * stitch's author. Hidden unless I may invite to this thread and the
 * author is not me.
 */
export function InviteAuthorButton({
  thread,
  penName,
  onOpenChange,
}: {
  thread: Thread;
  penName: string;
  /** notified alongside the sheet's own state (the note hides while open, flows#6) */
  onOpenChange?: (open: boolean) => void;
}): React.ReactNode {
  const state = useStitched((clientState) => clientState);
  const [open, setOpen] = useState(false);
  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  const me = state.me;
  if (
    !canInvite(thread, me) ||
    me === null ||
    me.penName === penName ||
    !inviteCandidates(state, thread).includes(penName)
  ) {
    return null;
  }
  return (
    <InviteSheet
      thread={thread}
      open={open}
      onOpenChange={handleOpenChange}
      candidate={penName}
      trigger={
        <ResponsiveDialogTrigger
          render={
            <Button
              type="button"
              variant="muted"
              size="sm"
              glyph="plus"
              className="-ml-3 px-3 pointer-coarse:min-h-11"
              aria-label="invite a writer"
            >
              invite a writer
            </Button>
          }
        />
      }
    />
  );
}
