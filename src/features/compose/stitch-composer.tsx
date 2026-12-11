"use client";

import { useState } from "react";
import { useClient, useStitched } from "@/data/provider";
import {
  canAddStitch,
  countWords,
  isFull,
  STITCH_MAX_WORDS,
  wordsLeftToday,
  type StitchBlock,
} from "@/domain/rules";
import type { Signature, Thread } from "@/domain/types";
import { SignInDialog } from "@/features/me";
import { Button, Textarea, useToast } from "@/ui";
import { SeedHint, SignatureControl, WordCounts } from "./controls";

const BLOCKED_COPY: Record<StitchBlock, string> = {
  "signed-out": "Sign in to add a stitch.",
  knotted: "This thread is knotted.",
  "twice-in-row": "Your stitch is the latest. Wait for another hand.",
  "max-per-hand": "You've added your two stitches here.",
  "no-words": "No words left today. Your spool refills at midnight.",
};

/** Inline composer at the end of a full thread view. Renders the reason instead when canAddStitch is not ok. */
export function StitchComposer({ thread }: { thread: Thread }): React.ReactNode {
  const client = useClient();
  const toast = useToast();
  const me = useStitched((state) => state.me);
  const seed = useStitched((state) => state.seed);
  const [text, setText] = useState("");
  const [signatureChoice, setSignatureChoice] = useState<Signature | null>(null);
  const [signInOpen, setSignInOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const gate = canAddStitch(thread, me);
  if (!gate.ok) {
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="font-serif text-piece text-ink-soft">{BLOCKED_COPY[gate.reason]}</p>
        {gate.reason === "signed-out" ? (
          <>
            <Button type="button" variant="quiet" onClick={() => setSignInOpen(true)}>
              Sign in
            </Button>
            <SignInDialog open={signInOpen} onOpenChange={setSignInOpen} />
          </>
        ) : null}
      </div>
    );
  }

  const mine = thread.stitches.find((stitch) => stitch.isMine);
  const lockedSignature = mine?.signature;
  const signature: Signature = lockedSignature ?? signatureChoice ?? me?.lastSignature ?? "anonymous";
  const count = countWords(text);
  const left = wordsLeftToday(me);
  const overLimit = count > STITCH_MAX_WORDS || count > left;
  const canPublish = count > 0 && !overLimit && !publishing;

  async function publish() {
    if (!canPublish || me === null) {
      return;
    }
    setPublishing(true);
    try {
      const stitch = await client.addStitch({ threadId: thread.id, text: text.trim(), signature });
      const updated: Thread = { ...thread, stitches: [...thread.stitches, stitch] };
      setText("");
      if (isFull(updated)) {
        const hands = new Set(updated.stitches.map((entry) => entry.hand)).size;
        toast(`Stitched. The thread is knotted — ${hands} hands.`);
      } else {
        toast("Stitched.");
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not add the stitch.");
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Textarea
        aria-label="Add a stitch"
        placeholder="continue the thread…"
        rows={3}
        value={text}
        onValueChange={setText}
      />
      <SeedHint seed={seed} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 pt-1">
        {lockedSignature !== undefined ? (
          <p className="font-mono text-meta text-ink-soft">
            signing as {lockedSignature === "named" ? (me?.penName ?? "anonymous") : "anonymous"}, like before
          </p>
        ) : (
          <SignatureControl value={signature} onChange={setSignatureChoice} penName={me?.penName ?? ""} />
        )}
        <div className="ml-auto">
          <WordCounts count={count} wordsLeft={left} />
        </div>
        <Button type="button" variant="primary" disabled={!canPublish} onClick={() => void publish()}>
          add stitch
        </Button>
      </div>
    </div>
  );
}
