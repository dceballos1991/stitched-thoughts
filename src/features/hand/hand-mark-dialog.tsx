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

function errorCopy(code: StitchedErrorCode, message = ""): string {
  if (code === "invalid-hand-mark") {
    // Say why the mark was refused, in plain words. The keeper's reason
    // rides on the error where the wire carries it (the simulator keeps
    // it verbatim); where only the code arrives, the last line still
    // names the likely shape of the problem.
    if (message.includes("too large")) {
      return "that mark is too detailed to keep. draw it more simply, with fewer fine lines.";
    }
    if (message.includes("three outline points")) {
      return "that mark came out too small to keep. draw it a little larger.";
    }
    if (message.includes("inside its box")) {
      return "part of that mark falls outside its frame. draw it inside the pad.";
    }
    if (message.includes("between 1 and")) {
      return "that mark has more strokes than can be kept. draw it with fewer, simpler strokes.";
    }
    if (message.includes("box")) {
      return "that mark's frame does not work. draw it again inside the pad, away from the edges.";
    }
    return "that hand mark could not be kept. draw it larger, with fewer, simpler strokes.";
  }
  if (code === "not-found") return "your hand mark could not be saved. your account was not found, so sign in again and draw it once more.";
  if (code === "not-allowed") return "you cannot change your hand mark right now.";
  // AI moderation codes (plan 20) never arise from a hand-mark save;
  // named here so the sweep is explicit, copy stays generic.
  if (code === "not-a-stitch" || code === "second-read") return "something went wrong. try again.";
  return "your hand mark could not be saved just now. your drawing is still on the pad.";
}

export function HandMarkDialog({
  open,
  onOpenChange,
  offer = false,
  onDismiss,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** the one-time offer after a first named stitch: a sheet, never a toast */
  offer?: boolean;
  /** called when the offer closes without saving (or saves), so it is not offered again */
  onDismiss?: () => void;
}): ReactNode {
  const client = useClient();
  const toast = useToast();
  const sound = useSoundOptional();
  const me = useStitched((state) => state.me);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setError(null);
      if (offer) onDismiss?.();
    }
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
      setError(errorCopy(errorCode(caught), caught instanceof Error ? caught.message : ""));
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
        <ResponsiveDialogTitle>{offer ? "a hand mark, if you like." : "your hand mark"}</ResponsiveDialogTitle>
        <ResponsiveDialogDescription>
          {offer ? (
            "draw your pen name, your initials, or a small mark — or type your initials below and have one made. it appears beside your named stitches, on your page, and in the colophon under the closing knot. hold still to let the ink pool."
          ) : (
            <>
              {/* UXME-24: the keyboard sentence rests only where a
                  fine pointer can use it; touch phones get one line. */}
              {"draw your name, initials, or a small mark. hold still to let the ink pool."}
              <span className="hidden pointer-fine:inline">
                {" focus the pad and use the arrow keys to move the nib — space lays ink, enter lifts the stroke."}
              </span>
              {" or type your initials below and have a mark made for you."}
            </>
          )}
        </ResponsiveDialogDescription>
        <HandMarkPad
          onSave={save}
          onCancel={() => handleOpenChange(false)}
          cancelLabel={offer ? "not now" : "cancel"}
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
            <Button variant="danger" size="sm" glyph="x" disabled={removing} onClick={() => void remove()}>
              remove hand mark
            </Button>
          </div>
        ) : null}
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
