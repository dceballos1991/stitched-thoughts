"use client";

import { useState } from "react";
import { useClient, useStitched } from "@/data/provider";
import {
  canAddStitch,
  countWords,
  isFull,
  stitchWordLimit,
  THREAD_MAX_WORDS,
  threadWords,
  wordsLeftToday,
  type StitchBlock,
} from "@/domain/rules";
import type { Signature, Thread } from "@/domain/types";
import { SignInDialog } from "@/features/me";
import { Button, Textarea, useToast } from "@/ui";
import {
  composeErrorCopy,
  NO_WORDS_COPY,
  SeedHint,
  SignatureControl,
  stitchLimitReason,
  WordCounts,
  ZeroWordsHint,
} from "./controls";

const BLOCKED_COPY: Record<StitchBlock, string> = {
  "signed-out": "sign in to add a stitch.",
  knotted: "this thread is knotted.",
  "twice-in-row": "your stitch is the latest. wait for another hand.",
  "max-per-hand": "you've added your two stitches here.",
  "no-words": NO_WORDS_COPY,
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
              sign in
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
  const limit = stitchWordLimit(thread, me);
  const reason = stitchLimitReason(limit, THREAD_MAX_WORDS - threadWords(thread), left);
  const punctuationOnly = text.trim() !== "" && count === 0;
  const canPublish = count > 0 && count <= limit && !publishing;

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
        toast(`stitched. the thread is knotted — ${hands === 1 ? "1 hand" : `${hands} hands`}.`);
      } else {
        toast("stitched.");
      }
    } catch (error) {
      toast(composeErrorCopy(error));
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Textarea
        aria-label="Add a stitch"
        placeholder="continue the thread…"
        autosize
        value={text}
        onValueChange={setText}
      />
      {punctuationOnly ? <ZeroWordsHint /> : null}
      <div className="flex flex-col gap-3 pt-1">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {lockedSignature !== undefined ? (
            <p className="font-mono text-meta text-ink-soft">
              signing as {lockedSignature === "named" ? (me?.penName ?? "anonymous") : "anonymous"}, like before
            </p>
          ) : (
            <SignatureControl value={signature} onChange={setSignatureChoice} penName={me?.penName ?? ""} />
          )}
          <SeedHint seed={seed} />
          <div className="ml-auto">
            <WordCounts count={count} limit={limit} wordsLeft={left} />
          </div>
        </div>
        {reason !== null ? <p className="font-mono text-meta text-ink-faint">{reason}</p> : null}
        <div className="flex justify-end">
          <Button type="button" variant="primary" disabled={!canPublish} onClick={() => void publish()}>
            add a stitch
          </Button>
        </div>
      </div>
    </div>
  );
}
