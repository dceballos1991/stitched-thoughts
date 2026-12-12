"use client";

// "invite a writer" on the full thread view, for participants only
// (canInvite). Opens a quiet sheet listing inviteCandidates — pen names you
// follow first, labelled "following" — with a filter. Choosing one invites
// them; errors map to quiet copy and never show the client message.
import { useMemo, useState } from "react";
import { canInvite, inviteCandidates } from "@/domain/rules";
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
  useSoundOptional,
  useToast,
} from "@/ui";
import { errorToastCopy } from "./format";

export function InviteControl({ thread }: { thread: Thread }): React.ReactNode {
  const client = useClient();
  const toast = useToast();
  const sound = useSoundOptional();
  const state = useStitched((clientState) => clientState);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [inviting, setInviting] = useState<string | null>(null);

  const candidates = useMemo(() => inviteCandidates(state, thread), [state, thread]);
  const followed = useMemo(
    () => new Set(state.me?.following ?? []),
    [state.me?.following],
  );
  const query = filter.trim().toLowerCase();
  const shown =
    query === ""
      ? candidates
      : candidates.filter((penName) => penName.toLowerCase().includes(query));

  if (!canInvite(thread, state.me)) {
    return null;
  }

  async function invite(penName: string) {
    setInviting(penName);
    try {
      await client.invite({ threadId: thread.id, penName });
      sound?.play("invite.send");
      toast(`invited ${penName}.`);
      setOpen(false);
      setFilter("");
    } catch (error) {
      toast(errorToastCopy(error));
    } finally {
      setInviting(null);
    }
  }

  return (
    <ResponsiveDialog open={open} onOpenChange={setOpen}>
      <ResponsiveDialogTrigger variant="quiet">invite a writer</ResponsiveDialogTrigger>
      <ResponsiveDialogContent>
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
          <div className="flex max-h-80 flex-col divide-y divide-rule overflow-y-auto">
            {shown.map((penName) => (
              <Button
                key={penName}
                type="button"
                variant="quiet"
                aria-label={followed.has(penName) ? `${penName} (following)` : penName}
                disabled={inviting !== null}
                onClick={() => void invite(penName)}
                className="w-full justify-between px-2"
              >
                <span className="min-w-0 truncate">{penName}</span>
                {followed.has(penName) ? (
                  <span aria-hidden="true" className="shrink-0 font-mono text-meta text-ink-faint">
                    following
                  </span>
                ) : null}
              </Button>
            ))}
          </div>
        )}
        <div className="flex items-center justify-end">
          <ResponsiveDialogClose variant="quiet">close</ResponsiveDialogClose>
        </div>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
