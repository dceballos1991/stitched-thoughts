"use client";

// Your hand mark, drawn once and kept on file. The pad does the ritual;
// this dialog does the keeping: save through the client, failures mapped
// to quiet copy, and removal when a mark already sits on file.

import { useState, type ReactNode } from "react";
import { useClient, useStitched } from "@/data/provider";
import { errorCode, type StitchedErrorCode } from "@/data/errors";
import {
  Button,
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogTitle,
  Text,
  useSoundOptional,
  useToast,
} from "@/ui";
import { HandMarkPad, type HandMarkDraft } from "./hand-mark-pad";

function errorCopy(code: StitchedErrorCode): string {
  if (code === "not-found") return "your hand mark could not be saved. try again.";
  if (code === "not-allowed") return "you cannot change your hand mark right now.";
  return "something went wrong. try again.";
}

export function HandMarkDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): ReactNode {
  const client = useClient();
  const toast = useToast();
  const sound = useSoundOptional();
  const me = useStitched((state) => state.me);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  const handleOpenChange = (next: boolean) => {
    if (!next) setError(null);
    onOpenChange(next);
  };

  const save = async (mark: HandMarkDraft): Promise<void> => {
    setError(null);
    try {
      await client.setHandMark(mark);
      toast("hand mark saved.");
      handleOpenChange(false);
    } catch (caught) {
      sound?.play("error");
      setError(errorCopy(errorCode(caught)));
    }
  };

  const remove = async (): Promise<void> => {
    setRemoving(true);
    setError(null);
    try {
      await client.setHandMark(null);
      toast("your hand mark is removed.");
      handleOpenChange(false);
    } catch (caught) {
      sound?.play("error");
      setError(errorCopy(errorCode(caught)));
    } finally {
      setRemoving(false);
    }
  };

  const existing = me?.handMark ?? null;

  return (
    <ResponsiveDialog open={open} onOpenChange={handleOpenChange}>
      <ResponsiveDialogContent>
        <ResponsiveDialogTitle>your hand mark</ResponsiveDialogTitle>
        <ResponsiveDialogDescription>
          draw your name, initials, or a small mark. hold still to let the ink pool. or focus the pad and use the
          arrow keys to move the nib — space lays ink, enter lifts the stroke. or type your initials below and have a
          mark made for you.
        </ResponsiveDialogDescription>
        <HandMarkPad
          onSave={save}
          onCancel={() => handleOpenChange(false)}
          initial={existing}
          penName={me?.penName ?? ""}
        />
        {error !== null ? (
          <Text variant="meta" className="text-danger" role="alert">
            {error}
          </Text>
        ) : null}
        {existing !== null ? (
          <div className="flex justify-center">
            <Button variant="quiet" size="sm" disabled={removing} onClick={() => void remove()}>
              remove hand mark
            </Button>
          </div>
        ) : null}
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
