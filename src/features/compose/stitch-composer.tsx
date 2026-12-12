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
  visibleStitches,
  wordsLeftToday,
  type StitchBlock,
} from "@/domain/rules";
import type { Signature, Stitch, StitchDraft, Thread } from "@/domain/types";
import { HandMarkDialog } from "@/features/hand";
import { SignInDialog } from "@/features/me";
import { KnotMark } from "@/features/reading/knot-mark";
import { READBACK_OPEN_EVENT, ThreadBody } from "@/features/reading/thread-body";
import { Button, Textarea, Toggle, useSoundOptional, useToast } from "@/ui";
import { usePublishSequelSounds, useTypingSound, useWordLimitSound } from "./sound-hooks";
import {
  composeErrorCopy,
  DRAFT_SAVE_DEBOUNCE_MS,
  DraftBanner,
  insertSeedAt,
  SeedInsert,
  signingStatement,
  SignatureControl,
  STITCH_BLOCK_COPY,
  stitchLimitReason,
  ThresholdAnnouncer,
  WordCounts,
  wordsLabel,
  ZeroWordsHint,
} from "./controls";

const EMPTY_DRAFTS: StitchDraft[] = [];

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
  const drafts = useStitched((state) => state.drafts ?? EMPTY_DRAFTS);
  const sound = useSoundOptional();
  const typing = useTypingSound();
  const publishSequel = usePublishSequelSounds();
  /* A draft resting in this thread is picked up where it was left
     (idea 2): words and signing choice return, under the kept-aside row. */
  const initialDraft = drafts.find(
    (draft): draft is StitchDraft => draft.kind === "stitch" && draft.threadId === thread.id,
  );
  const [text, setText] = useState(initialDraft?.text ?? "");
  const [signatureChoice, setSignatureChoice] = useState<Signature | null>(initialDraft?.signature ?? null);
  /* The kept-aside row shows once a resting draft has been adopted — at
     mount, or when this thread is shown again after the router kept it
     alive (pageshow / popstate / cache restore all re-run the effect
     below). `adoptedAt` pins which rested words were adopted. */
  const [adoptedAt, setAdoptedAt] = useState<string | null>(initialDraft?.updatedAt ?? null);
  const restored = adoptedAt !== null;
  const adoptedRef = useRef(adoptedAt);
  const draftsRef = useRef(drafts);
  const typedRef = useRef(false);
  const [readBack, setReadBack] = useState(false);
  /* Autosave held off right after an explicit discard/publish, so a pending
     settle can never resurrect words just spent. */
  const suppressSaveRef = useRef(false);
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

  const changeText = (next: string) => {
    typedRef.current = true;
    suppressSaveRef.current = false;
    setText(next);
  };

  const changeSignature = (next: Signature) => {
    typedRef.current = true;
    suppressSaveRef.current = false;
    setSignatureChoice(next);
  };

  useEffect(() => {
    draftsRef.current = drafts;
  });

  /* Adopt a resting draft when this thread is shown again. The router may
     keep a visited thread alive, so mount alone is not the only arrival:
     pageshow/popstate and cache-restore effect re-runs all land here.
     Typing in this visit marks itself, so mid-draft autosaves are never
     announced as found-again; leaving resets the mark. */
  useEffect(() => {
    const adopt = () => {
      if (adoptedRef.current !== null || typedRef.current) {
        return;
      }
      const live = draftsRef.current.find(
        (entry): entry is StitchDraft => entry.kind === "stitch" && entry.threadId === thread.id,
      );
      if (live !== undefined) {
        adoptedRef.current = live.updatedAt;
        setAdoptedAt(live.updatedAt);
      }
    };
    const frame = requestAnimationFrame(adopt);
    window.addEventListener("pageshow", adopt);
    window.addEventListener("popstate", adopt);
    return () => {
      cancelAnimationFrame(frame);
      typedRef.current = false;
      window.removeEventListener("pageshow", adopt);
      window.removeEventListener("popstate", adopt);
    };
  }, [thread.id]);

  /* Autosave (idea 2): the words rest on this device a breath after they
     settle. Saving blank words rests nothing (the client drops the draft). */
  useEffect(() => {
    if (suppressSaveRef.current) {
      return;
    }
    const timer = setTimeout(() => {
      void client.saveDraft?.({
        kind: "stitch",
        threadId: thread.id,
        text,
        signature: signatureChoice,
        updatedAt: new Date().toISOString(),
      })?.catch(() => undefined);
    }, DRAFT_SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [client, signatureChoice, text, thread.id]);

  const discardRestored = () => {
    suppressSaveRef.current = true;
    adoptedRef.current = null;
    setAdoptedAt(null);
    setText("");
    setSignatureChoice(null);
    void client.discardDraft?.({ kind: "stitch", threadId: thread.id })?.catch(() => undefined);
  };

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
  const carriedOver =
    lockedSignature === undefined && signatureChoice === null && me?.lastSignature != null;
  /* Read back (idea 4): the thread exactly as readers will see it, with
     this draft in place at the end — same seam, knots and typesetting. */
  const trimmedText = text.trim();
  const draftStitch: Stitch = {
    id: "draft-readback",
    threadId: thread.id,
    hand: mine?.hand ?? "hand-readback",
    signature,
    penName: signature === "named" ? (me?.penName ?? null) : null,
    isMine: true,
    ...(signature === "named" && me?.handMark ? { handMark: me.handMark } : {}),
    text: trimmedText,
    createdAt: now,
  };
  const previewList = count > 0 ? [...visibleStitches(thread, me), draftStitch] : visibleStitches(thread, me);
  const previewThread: Thread = { ...thread, stitches: previewList };

  /* "use seed" inserts the word at the cursor, deleting nothing. */
  const insertSeed = () => {
    if (seed === "") {
      return;
    }
    const start = textareaRef.current?.selectionStart ?? cursorRef.current ?? text.length;
    const result = insertSeedAt(text, seed, start);
    changeText(result.text);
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
      /* Published words no longer rest: the draft is spent, quietly. */
      suppressSaveRef.current = true;
      adoptedRef.current = null;
      setAdoptedAt(null);
      setReadBack(false);
      void client.discardDraft?.({ kind: "stitch", threadId: thread.id })?.catch(() => undefined);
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
      {restored ? <DraftBanner onDiscard={discardRestored} /> : null}
      {readBack ? (
        /* Read back (idea 4): the thread as readers will see it, draft in
           place. Turning the toggle off returns to the same words. */
        <div className="flex flex-col gap-2">
          <p className="font-mono text-meta text-ink-soft">once added, a stitch stays. short is fine.</p>
          <ThreadBody
            thread={previewThread}
            stitches={previewList.map((stitch, index) => ({ stitch, index }))}
            me={me}
            client={client}
            now={now}
          />
        </div>
      ) : (
        <>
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
              onValueChange={changeText}
              onKeyDown={typing.onKeyDown}
              onInput={typing.onInput}
              onSelect={(event) => {
                cursorRef.current = event.currentTarget.selectionStart;
              }}
              aria-describedby={describedBy}
            />
          </div>
          {punctuationOnly ? <ZeroWordsHint id={zeroHintId} /> : null}
        </>
      )}
      <ThresholdAnnouncer count={count} limit={limit} wordsLeft={left} />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {seed !== "" && left > 0 ? <SeedInsert seed={seed} onUseSeed={insertSeed} /> : <span aria-hidden="true" />}
        <Toggle
          pressed={readBack}
          disabled={count === 0}
          className="shrink-0"
          onPressedChange={(next) => {
            setReadBack(next);
            if (next) {
              window.dispatchEvent(new Event(READBACK_OPEN_EVENT));
            } else {
              requestAnimationFrame(() => textareaRef.current?.focus());
            }
          }}
        >
          read it back
        </Toggle>
      </div>
      {/* Footer: above 1024px one row (signature left; counts then the
          button right). At 1024px and below it stacks: the signature row
          full width, then counts left and the button right. */}
      <div className="flex flex-col gap-3 pt-1 wide:flex-row wide:items-center wide:justify-between wide:gap-4">
        <div className="flex w-full flex-col gap-2 wide:w-auto">
          <p className="font-mono text-meta text-ink-soft">
            {signingStatement({
              signature,
              penName: me?.penName ?? "",
              locked: lockedSignature !== undefined,
              carriedOver,
            })}
          </p>
          {lockedSignature !== undefined ? null : (
            <SignatureControl value={signature} onChange={changeSignature} penName={me?.penName ?? ""} />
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
