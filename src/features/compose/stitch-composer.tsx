"use client";

import { useState } from "react";
import { useClient, useStitched } from "@/data/provider";
import {
  canAddStitch,
  countWords,
  isFull,
  keptDays,
  stitchWordLimit,
  THREAD_MAX_WORDS,
  threadWords,
  wordsLeftToday,
  type StitchBlock,
} from "@/domain/rules";
import type { Signature, Thread } from "@/domain/types";
import { HandMarkDialog } from "@/features/hand";
import { SignInDialog } from "@/features/me";
import { KnotMark } from "@/features/reading/knot-mark";
import { Button, Textarea, useSoundOptional, useToast } from "@/ui";
import { usePublishSequelSounds, useTypingSound, useWordLimitSound } from "./sound-hooks";
import {
  composeErrorCopy,
  NO_WORDS_COPY,
  SeedHint,
  SignatureControl,
  stitchLimitReason,
  WordCounts,
  ZeroWordsHint,
} from "./controls";

/** localStorage key remembering that the hand-mark offer was dismissed. */
export const HAND_OFFER_KEY = "st-hand-offer";

function handOfferDismissed(): boolean {
  try {
    return window.localStorage.getItem(HAND_OFFER_KEY) !== null;
  } catch {
    return false;
  }
}

function rememberHandOfferDismissed(): void {
  try {
    window.localStorage.setItem(HAND_OFFER_KEY, "dismissed");
  } catch {
    // Storage unavailable: the in-session dismissal still holds.
  }
}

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
  const now = useStitched((state) => state.now);
  const allThreads = useStitched((state) => state.threads);
  const sound = useSoundOptional();
  const typing = useTypingSound();
  const publishSequel = usePublishSequelSounds();
  const [text, setText] = useState("");
  const [signatureChoice, setSignatureChoice] = useState<Signature | null>(null);
  const [signInOpen, setSignInOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [showHandOffer, setShowHandOffer] = useState(false);
  const [handDialogOpen, setHandDialogOpen] = useState(false);

  const dismissHandOffer = () => {
    setShowHandOffer(false);
    rememberHandOfferDismissed();
  };

  const drawHandOffer = () => {
    setShowHandOffer(false);
    rememberHandOfferDismissed();
    setHandDialogOpen(true);
  };

  /* Offered once, quietly, right after the first named stitch (never a
     modal, never again once dismissed). Rendered in both the gate branch
     below — publishing usually makes this stitch the latest, which gates
     the composer — and under the composer itself. */
  const handOffer = (
    <>
      {showHandOffer ? (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-rule pt-4">
          <p className="font-serif text-meta text-ink-soft italic">
            sign your work? make a hand mark — it appears when people look closer.
          </p>
          <Button type="button" variant="secondary" size="sm" onClick={drawHandOffer}>
            draw it
          </Button>
          <Button type="button" variant="quiet" size="sm" onClick={dismissHandOffer}>
            not now
          </Button>
        </div>
      ) : null}
      <HandMarkDialog open={handDialogOpen} onOpenChange={setHandDialogOpen} />
    </>
  );

  /* Sound hooks run before the gate return, on the same pure counts. */
  const draftCount = countWords(text);
  const draftLimit = stitchWordLimit(thread, me);
  useWordLimitSound(draftCount, draftLimit);

  const gate = canAddStitch(thread, me);
  if (!gate.ok) {
    return (
      <>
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
        {handOffer}
      </>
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
    const keptTodayBefore = keptDays(me.keptDates, now).keptToday;
    const wordsLeftBefore = wordsLeftToday(me);
    const hadHandMark = Boolean(me.handMark);
    const namedMineIds = new Set<string>();
    for (const candidate of [thread, ...allThreads]) {
      for (const entry of candidate.stitches) {
        if (entry.isMine && entry.signature === "named") {
          namedMineIds.add(entry.id);
        }
      }
    }
    const namedMineBefore = namedMineIds.size;
    try {
      const stitch = await client.addStitch({ threadId: thread.id, text: text.trim(), signature });
      const updated: Thread = { ...thread, stitches: [...thread.stitches, stitch] };
      setText("");
      sound?.play("stitch.publish");
      if (isFull(updated)) {
        sound?.play("thread.autoknot");
        const hands = new Set(updated.stitches.map((entry) => entry.hand)).size;
        toast(`stitched. the thread is knotted — ${hands === 1 ? "1 hand" : `${hands} hands`}.`);
      } else {
        toast("stitched.");
      }
      publishSequel({
        seal: !keptTodayBefore,
        spoolEmpty: wordsLeftBefore - countWords(stitch.text) === 0,
      });
      if (
        signature === "named" &&
        namedMineBefore === 0 &&
        !hadHandMark &&
        !handOfferDismissed()
      ) {
        setShowHandOffer(true);
      }
    } catch (error) {
      /* The toast explains the failure on screen, so no error sound. */
      toast(composeErrorCopy(error));
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {/* The next stitch in the thread: the textarea shares the stitch
          text's left edge, and the open seam continues down beside it to a
          hollow knot at its first line. */}
      <div className="relative">
        <span
          aria-hidden="true"
          data-composer-seam=""
          className="absolute inset-y-0 -left-3 w-px -translate-x-1/2 bg-rule-strong sm:-left-6"
        />
        <span
          aria-hidden="true"
          data-composer-knot=""
          className="absolute top-2 -left-3 -translate-x-1/2 sm:-left-6"
        >
          <KnotMark variant="next" />
        </span>
        <Textarea
          aria-label="Add a stitch"
          placeholder="continue the thread..."
          autosize
          value={text}
          onValueChange={setText}
          onKeyDown={typing.onKeyDown}
        />
      </div>
      {punctuationOnly ? <ZeroWordsHint /> : null}
      <SeedHint seed={seed} />
      {/* Footer: above 1024px one row (signature left; counts then the
          button right). At 1024px and below it stacks: the signature row
          full width, then counts left and the button right. */}
      <div className="flex flex-col gap-3 pt-1 wide:flex-row wide:items-center wide:justify-between wide:gap-4">
        <div className="w-full wide:w-auto">
          {lockedSignature !== undefined ? (
            <p className="font-mono text-meta text-ink-soft">
              signing as {lockedSignature === "named" ? (me?.penName ?? "anonymous") : "anonymous"}, like before
            </p>
          ) : (
            <SignatureControl value={signature} onChange={setSignatureChoice} penName={me?.penName ?? ""} />
          )}
        </div>
        <div className="flex items-center justify-between gap-4 wide:justify-end">
          <WordCounts count={count} limit={limit} wordsLeft={left} />
          <Button type="button" variant="primary" disabled={!canPublish} onClick={() => void publish()}>
            add a stitch
          </Button>
        </div>
      </div>
      {reason !== null ? <p className="font-mono text-meta text-ink-faint">{reason}</p> : null}
      {handOffer}
    </div>
  );
}
