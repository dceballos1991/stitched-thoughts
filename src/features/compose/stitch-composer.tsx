"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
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
  insertSeedAt,
  SeedInsert,
  SignatureControl,
  STITCH_BLOCK_COPY,
  stitchLimitReason,
  ThresholdAnnouncer,
  WordCounts,
  wordsLabel,
  ZeroWordsHint,
} from "./controls";

/** Pause after publish before the auto-knot sound, so the two moments land in sequence. */
export const AUTOKNOT_DELAY_MS = 200;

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

function subscribeLocation(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  window.addEventListener("hashchange", onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener("hashchange", onChange);
  };
}

function invitedFromLocation(): boolean {
  try {
    return new URLSearchParams(window.location.search).has("next");
  } catch {
    return false;
  }
}

const BLOCKED_COPY: Record<StitchBlock, string> = STITCH_BLOCK_COPY;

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
  const [handOfferOpen, setHandOfferOpen] = useState(false);
  /* Landing from an outside invite (?next): the composer shows before any
     sign-in; signing in is asked for only when writing starts. Read from
     the location store so server and first client render agree. */
  const invitedNext = useSyncExternalStore(
    subscribeLocation,
    invitedFromLocation,
    () => false,
  );
  const statusRef = useRef<HTMLParagraphElement | null>(null);
  const composerRootRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const cursorRef = useRef<number | null>(null);
  /* Publish-sound and focus-landing timers, cancelled on unmount so a
     settled publish can never reach into a later screen. */
  const pendingTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const pendingFrameRef = useRef<number | null>(null);
  useEffect(() => {
    const timers = pendingTimersRef.current;
    return () => {
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
      if (pendingFrameRef.current !== null) {
        cancelAnimationFrame(pendingFrameRef.current);
        pendingFrameRef.current = null;
      }
    };
  }, []);
  const scheduleAfterPublish = (ms: number, run: () => void) => {
    const timer = setTimeout(() => {
      pendingTimersRef.current.delete(timer);
      run();
    }, ms);
    pendingTimersRef.current.add(timer);
  };
  const describedByBase = useId();
  const countsId = `${describedByBase}-counts`;
  const zeroHintId = `${describedByBase}-zero-hint`;
  const reasonId = `${describedByBase}-reason`;

  /* Offered once, as a sheet (never a toast, so nothing can cover it),
     right after the first named stitch; "not now" dismisses it for good
     through the dialog's onDismiss. Rendered in both the gate branch
     below — publishing usually makes this stitch the latest, which gates
     the composer — and under the composer itself. */
  const handOffer = (
    <HandMarkDialog
      offer
      open={handOfferOpen}
      onOpenChange={setHandOfferOpen}
      onDismiss={rememberHandOfferDismissed}
    />
  );

  /* Sound hooks run before the gate return, on the same pure counts. */
  const draftCount = countWords(text);
  const draftLimit = stitchWordLimit(thread, me);
  useWordLimitSound(draftCount, draftLimit);

  const gate = canAddStitch(thread, me);
  if (!gate.ok && gate.reason === "signed-out" && invitedNext) {
    /* An outside invite lands on the composer itself: reading needed no
       account, and signing in is asked for only when writing starts. */
    return (
      <>
        <div ref={composerRootRef} className="flex flex-col gap-2">
          <p className="font-mono text-meta text-ink-faint">
            reading needs no account. writing asks for a pen name.
          </p>
          <div className="relative border-b border-rule transition-colors duration-calm ease-ink focus-within:border-rule-strong">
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
              aria-label="add a stitch"
              placeholder="continue the thread..."
              autosize
              value={text}
              onValueChange={(value) => {
                setText(value);
                if (value.trim() !== "" && !signInOpen) {
                  setSignInOpen(true);
                }
              }}
              onKeyDown={typing.onKeyDown}
              onInput={typing.onInput}
            />
          </div>
          <div className="flex items-center gap-4">
            <Button type="button" variant="quiet" onClick={() => setSignInOpen(true)}>
              sign in
            </Button>
          </div>
          <SignInDialog open={signInOpen} onOpenChange={setSignInOpen} />
        </div>
        {handOffer}
      </>
    );
  }
  if (!gate.ok) {
    return (
      <>
        <div ref={composerRootRef} className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p ref={statusRef} tabIndex={-1} className="font-serif text-piece text-ink-soft outline-none">
            {BLOCKED_COPY[gate.reason]}
          </p>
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
  const describedBy = [countsId, punctuationOnly ? zeroHintId : null, reason !== null ? reasonId : null]
    .filter((id) => id !== null)
    .join(" ");

  /* "use seed" inserts the word at the cursor, deleting nothing. */
  const insertSeed = () => {
    if (seed === "") {
      return;
    }
    const start = textareaRef.current?.selectionStart ?? cursorRef.current ?? text.length;
    const result = insertSeedAt(text, seed, start);
    setText(result.text);
    cursorRef.current = result.cursor;
    requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (node !== null) {
        node.focus();
        node.setSelectionRange(result.cursor, result.cursor);
      }
    });
  };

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
    const willOfferHand =
      signature === "named" && namedMineBefore === 0 && !hadHandMark && !handOfferDismissed();
    try {
      const stitch = await client.addStitch({ threadId: thread.id, text: text.trim(), signature });
      const updated: Thread = { ...thread, stitches: [...thread.stitches, stitch] };
      const wordsAfter = wordsLeftBefore - countWords(stitch.text);
      setText("");
      sound?.play("stitch.publish");
      if (isFull(updated)) {
        /* Staggered like the seal sequel, so publish and auto-knot land
           as two moments instead of one layered cluster. */
        scheduleAfterPublish(AUTOKNOT_DELAY_MS, () => {
          sound?.play("thread.autoknot");
        });
        const hands = new Set(updated.stitches.map((entry) => entry.hand)).size;
        toast(
          `stitched. the thread is knotted — ${hands === 1 ? "1 hand" : `${hands} hands`}. ${wordsLabel(wordsAfter)} left today.`,
        );
      } else {
        toast(`stitched. ${wordsLabel(wordsAfter)} left today.`);
      }
      publishSequel({
        seal: !keptTodayBefore,
        spoolEmpty: wordsAfter === 0,
      });
      /* The offer is a sheet of its own, after the publish settles —
         never words inside the toast, where it could be covered. */
      if (willOfferHand) {
        scheduleAfterPublish(450, () => setHandOfferOpen(true));
      }
      /* Publishing lands focus on the new stitch's knot (my stitch is
         always the last visible one in this thread), never dropped on
         <body>; the gate status line is the fallback where no knot
         renders. Scoped to this thread's article because the router
         retains visited pages (with their knots) in the DOM, and
         retried briefly while the publish render settles. */
      const focusPublishedKnot = (): boolean => {
        const root = composerRootRef.current;
        const scope = root?.closest("article") ?? root?.parentElement ?? document;
        const knots = scope.querySelectorAll<HTMLElement>("[data-knot]");
        const knot = knots[knots.length - 1];
        if (knot === undefined) {
          return false;
        }
        knot.scrollIntoView?.({ block: "center" });
        knot.focus();
        return document.activeElement === knot;
      };
      let attempts = 0;
      const tryFocus = () => {
        pendingFrameRef.current = null;
        if (focusPublishedKnot()) {
          return;
        }
        attempts += 1;
        if (attempts <= 10) {
          scheduleAfterPublish(60, tryFocus);
        } else {
          statusRef.current?.focus();
        }
      };
      pendingFrameRef.current = requestAnimationFrame(tryFocus);
    } catch (error) {
      /* The toast explains the failure on screen, so no error sound. */
      toast(composeErrorCopy(error));
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div ref={composerRootRef} className="flex flex-col gap-2">
      {/* The next stitch in the thread: the textarea shares the stitch
          text's left edge, and the open seam continues down beside it to a
          hollow knot at its first line. */}
      <div className="relative border-b border-rule transition-colors duration-calm ease-ink focus-within:border-rule-strong">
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
          ref={textareaRef}
          aria-label="add a stitch"
          placeholder="continue the thread..."
          autosize
          value={text}
          onValueChange={setText}
          onKeyDown={typing.onKeyDown}
          onInput={typing.onInput}
          onSelect={(event) => {
            cursorRef.current = event.currentTarget.selectionStart;
          }}
          aria-describedby={describedBy}
        />
      </div>
      {punctuationOnly ? <ZeroWordsHint id={zeroHintId} /> : null}
      <ThresholdAnnouncer count={count} limit={limit} wordsLeft={left} />
      {seed !== "" && left > 0 ? <SeedInsert seed={seed} onUseSeed={insertSeed} /> : null}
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
          <WordCounts id={countsId} count={count} limit={limit} wordsLeft={left} />
          <Button type="button" variant="primary" disabled={!canPublish} onClick={() => void publish()}>
            add a stitch
          </Button>
        </div>
      </div>
      {reason !== null ? (
        <p id={reasonId} className="font-mono text-meta text-ink-faint">
          {reason}
        </p>
      ) : null}
      {handOffer}
    </div>
  );
}
