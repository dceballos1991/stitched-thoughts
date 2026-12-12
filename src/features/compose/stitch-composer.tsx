"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { errorCode } from "@/data/errors";
import { useClient, useStitched } from "@/data/provider";
import {
  canAddStitch,
  collapseBlankLines,
  countWords,
  isFull,
  keptDays,
  LIMITS,
  STITCH_MAX_WORDS,
  stitchWordLimit,
  THREAD_MAX_WORDS,
  threadWords,
  visibleStitches,
  wordsLeftToday,
  type StitchBlock,
} from "@/domain/rules";
import type { Signature, Stitch, StitchDraft, Thread } from "@/domain/types";
import { READBACK_OPEN_EVENT } from "@/features/reading/thread-body";
import { HandMarkDialog } from "@/features/hand";
import { WriteFirstGate, type HeldPublish } from "@/features/gates/write-first";
import { ScriptMeter } from "@/features/gates/script-meter";
import { KnotMark } from "@/features/reading/knot-mark";
import { Button, Textarea, Toggle, useSoundOptional, useToast } from "@/ui";
import { usePublishSequelSounds, useTypingSound, useWordLimitSound } from "./sound-hooks";
import {
  composeErrorCopy,
  consumeHandOfferPending,
  DRAFT_DISCARD_FAILED_COPY,
  DRAFT_SAVE_DEBOUNCE_MS,
  DRAFT_SAVE_FAILED_COPY,
  DraftBanner,
  handOfferDismissed,
  handOfferDue,
  handOfferPendingFor,
  insertSeedAt,
  INVITED_KNOTTED_COPY,
  ReadBackPreview,
  rememberHandOfferDismissed,
  SECOND_READ_FAILED_COPY,
  SecondReadOffer,
  SeedInsert,
  signingStatement,
  SignatureControl,
  STITCH_BLOCK_COPY,
  stitchLimitReason,
  ThresholdAnnouncer,
  wordsLabel,
  ZeroWordsHint,
} from "./controls";

const EMPTY_DRAFTS: StitchDraft[] = [];

/** Pause after publish before the auto-knot sound, so the two moments land in sequence. */
export const AUTOKNOT_DELAY_MS = 200;

/** localStorage key remembering that the hand-mark offer was dismissed. */
export { HAND_OFFER_KEY } from "./controls";

function mintMutationId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `mutation-${Date.now()}`;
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
  /* An in-flight draft discard: the next autosave waits for it, so a slow
     discard can never land after (and delete) freshly typed words (code#10). */
  const discardPendingRef = useRef<Promise<void> | null>(null);
  /* A save failure toasts once until a save lands again (code#10). */
  const saveFailureNoticedRef = useRef(false);
  /* The outside-invite sign-in ask latches per writing attempt (code#12):
     dismissing it once is an answer, not a prompt per keystroke. */
  const signInRequestedRef = useRef(false);
  /* One clientMutationId per publish attempt sequence (plan 15
     contract): minted once per sequence, reused on retry/resume,
     re-minted on success or thread switch. Held in state so the
     gate's held prop never reads a ref during render. */
  const [mutationId, setMutationId] = useState<string>(mintMutationId);
  const [publishing, setPublishing] = useState(false);
  /* Second-read offer (plan 20 WP-C): shown after a not-a-stitch reject
     until the words change or the ask lands. */
  const [rejected, setRejected] = useState(false);
  const [secondReadAsked, setSecondReadAsked] = useState(false);
  const [secondReadBusy, setSecondReadBusy] = useState(false);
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
  const scheduleAfterPublish = useCallback((ms: number, run: () => void) => {
    const timer = setTimeout(() => {
      pendingTimersRef.current.delete(timer);
      run();
    }, ms);
    pendingTimersRef.current.add(timer);
  }, []);

  /* A named opening that was this writer's first (code#2) marks its
     offer pending for the thread; the publishing entry point may already
     have unmounted on navigation, so this composer — rendered in both
     the gate and writable branches below — picks the offer up here. */
  useEffect(() => {
    if (handOfferPendingFor(thread.id)) {
      scheduleAfterPublish(450, () => {
        if (consumeHandOfferPending(thread.id)) {
          setHandOfferOpen(true);
        }
      });
    }
  }, [thread.id, scheduleAfterPublish]);
  const describedByBase = useId();
  const countsId = `${describedByBase}-counts`;
  const zeroHintId = `${describedByBase}-zero-hint`;
  const reasonId = `${describedByBase}-reason`;

  /* The gate verdict and the thread-closed fact, both pure: the autosave
     and the stranded-draft rendering below read them before any return. */
  const gate = canAddStitch(thread, me);
  const threadClosed = thread.knottedAt !== null || isFull(thread);
  /* Write-first (D-17, plan 14b): signed-out and unclaimed writers
     compose freely here; publish interrupts to the sign-in gate. */
  const needsClaim = me === null || !me.claimed;
  /* Signed out there is no spool yet (spoolLeftToday reads 0), so the
     trial is bounded by the stitch/thread caps only; the real spool
     is checked after claim, server-side. */
  const effectiveLeft = me === null ? LIMITS.word.spool : wordsLeftToday(me);
  const effectiveLimit =
    me === null
      ? Math.max(0, Math.min(STITCH_MAX_WORDS, LIMITS.word.thread - threadWords(thread)))
      : stitchWordLimit(thread, me);

  /* A reused composer instance following a thread-prop change starts over
     for the new thread (code#1): its own resting draft (if any) is adopted
     and nothing of the old thread's words, signing or read-back state
     survives into the new thread. Adjusted during render, like
     FullThread's entry capture, so no commit ever pairs the old words
     with the new thread id. */
  const [composerThreadId, setComposerThreadId] = useState(thread.id);
  if (composerThreadId !== thread.id) {
    setComposerThreadId(thread.id);
    const nextDraft = drafts.find(
      (draft): draft is StitchDraft => draft.kind === "stitch" && draft.threadId === thread.id,
    );
    setText(nextDraft?.text ?? "");
    setSignatureChoice(nextDraft?.signature ?? null);
    setAdoptedAt(nextDraft?.updatedAt ?? null);
    setReadBack(false);
    setHandOfferOpen(false);
    setRejected(false);
    setSecondReadAsked(false);
    setMutationId(mintMutationId());
  }

  const changeText = (next: string) => {
    typedRef.current = true;
    suppressSaveRef.current = false;
    setRejected(false);
    setSecondReadAsked(false);
    setText(next);
  };

  /* Ask for the consented second read (plan 20): WP-D owns the intake
     action in src/lib/moderation/actions; imported by computed
     specifier until it lands, failures stated quietly, never a door
     that pretends. Integrator aligns the call shape with WP-D. */
  const askSecondRead = async () => {
    setSecondReadBusy(true);
    try {
      const specifier = "@/lib/moderation/actions";
      const actions = (await import(specifier)) as {
        requestSecondRead?: (input: {
          text: string;
          threadId: string;
          signature: Signature;
        }) => Promise<unknown>;
      };
      if (typeof actions.requestSecondRead !== "function") {
        throw new Error("second read unavailable");
      }
      await actions.requestSecondRead({
        text: text.trim(),
        threadId: thread.id,
        signature,
      });
      setSecondReadAsked(true);
    } catch {
      toast(SECOND_READ_FAILED_COPY);
    } finally {
      setSecondReadBusy(false);
    }
  };

  const changeSignature = (next: Signature) => {
    typedRef.current = true;
    suppressSaveRef.current = false;
    setSignatureChoice(next);
  };

  useEffect(() => {
    draftsRef.current = drafts;
  });

  /* The ref half of the thread-switch reset (code#1), ordered before the
     adopt and autosave effects below: on the switch commit they read
     typed/adopted as the new thread's, never the old thread's. */
  useEffect(() => {
    const live = draftsRef.current.find(
      (entry): entry is StitchDraft => entry.kind === "stitch" && entry.threadId === thread.id,
    );
    adoptedRef.current = live?.updatedAt ?? null;
    typedRef.current = false;
    suppressSaveRef.current = false;
    discardPendingRef.current = null;
    saveFailureNoticedRef.current = false;
    signInRequestedRef.current = false;
    cursorRef.current = null;
  }, [thread.id]);

  /* Adopt a resting draft whenever one rests here and this visit has not
     typed (code#11): a draft arriving after mount — from an async client,
     another tab, or a thread showing again — is picked up with its words
     and signing, never overwritten by the still-empty initial state.
     Typing in this visit marks itself, so mid-draft autosaves are never
     announced as found-again. */
  useEffect(() => {
    if (typedRef.current) {
      return;
    }
    const live = drafts.find(
      (entry): entry is StitchDraft => entry.kind === "stitch" && entry.threadId === thread.id,
    );
    if (live !== undefined && live.updatedAt !== adoptedRef.current) {
      adoptedRef.current = live.updatedAt;
      setAdoptedAt(live.updatedAt);
      setText(live.text);
      setSignatureChoice(live.signature);
    }
  }, [drafts, thread.id]);

  /* Adopt a resting draft when this thread is shown again. The router may
     keep a visited thread alive, so mount alone is not the only arrival:
     pageshow/popstate and cache-restore effect re-runs all land here. */
  useEffect(() => {
    const adopt = () => {
      if (typedRef.current) {
        return;
      }
      const live = draftsRef.current.find(
        (entry): entry is StitchDraft => entry.kind === "stitch" && entry.threadId === thread.id,
      );
      if (live !== undefined && live.updatedAt !== adoptedRef.current) {
        adoptedRef.current = live.updatedAt;
        setAdoptedAt(live.updatedAt);
        setText(live.text);
        setSignatureChoice(live.signature);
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
     settle. Saving blank words rests nothing (the client drops the draft).
     Untouched state never autosaves (code#11): the empty mount state, a
     just-adopted resting draft and a thread-switch reset are already
     settled in the store, and saving them could only delete a resting
     draft this visit never saw. A closed thread takes no new draft
     either (code#3); its resting words stay readable below. A pending
     discard lands first, so order is call order (code#10). */
  useEffect(() => {
    if (suppressSaveRef.current || !typedRef.current || threadClosed) {
      return;
    }
    const timer = setTimeout(() => {
      void (async () => {
        const pendingDiscard = discardPendingRef.current;
        if (pendingDiscard !== null) {
          await pendingDiscard;
        }
        if (suppressSaveRef.current) {
          return;
        }
        try {
          await client.saveDraft?.({
            kind: "stitch",
            threadId: thread.id,
            text,
            signature: signatureChoice,
            updatedAt: new Date().toISOString(),
          });
          saveFailureNoticedRef.current = false;
        } catch {
          if (!saveFailureNoticedRef.current) {
            saveFailureNoticedRef.current = true;
            toast(DRAFT_SAVE_FAILED_COPY);
          }
        }
      })();
    }, DRAFT_SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [client, signatureChoice, text, thread.id, threadClosed, toast]);

  const discardRestored = () => {
    suppressSaveRef.current = true;
    typedRef.current = true;
    adoptedRef.current = null;
    setAdoptedAt(null);
    setText("");
    setSignatureChoice(null);
    discardPendingRef.current = (async () => {
      try {
        await client.discardDraft?.({ kind: "stitch", threadId: thread.id });
      } catch {
        toast(DRAFT_DISCARD_FAILED_COPY);
      }
    })();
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
  const draftLimit = effectiveLimit;
  useWordLimitSound(draftCount, draftLimit);

  /* A resting draft on a thread that can take no more words (code#3):
     the words stay readable, read-only, with the one discard. Nothing
     here is stranded — the feed line offers the same discard. */
  const strandedBlock =
    threadClosed && text.trim() !== "" ? (
      <div className="flex flex-col gap-2">
        <p className="font-serif text-piece wrap-anywhere text-ink">{collapseBlankLines(text)}</p>
        <DraftBanner onDiscard={discardRestored} />
      </div>
    ) : null;

  if (invitedNext && threadClosed) {
    /* An outside invite to a knotted (or full) thread (flows#1): the
       finished thread itself, no composer, one quiet line. A resting
       draft still shows its words read-only below, with discard. */
    return (
      <>
        <div ref={composerRootRef} className="flex flex-col gap-2">
          <p className="font-mono text-meta text-ink-soft">{INVITED_KNOTTED_COPY}</p>
          {strandedBlock}
        </div>
        {handOffer}
      </>
    );
  }
  if (!gate.ok && gate.reason !== "signed-out") {
    /* Blocked for this thread (knotted, twice-in-row, max-per-hand,
       no words): the reason in words, no composer. Signed-out never
       lands here — write-first composes below and asks at publish. */
    return (
      <>
        <div ref={composerRootRef} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p ref={statusRef} tabIndex={-1} className="font-serif text-piece text-ink-soft outline-none">
              {BLOCKED_COPY[gate.reason]}
            </p>
          </div>
          {gate.reason === "knotted" ? strandedBlock : null}
        </div>
        {handOffer}
      </>
    );
  }

  const mine = thread.stitches.find((stitch) => stitch.isMine);
  const lockedSignature = mine?.signature;
  const signature: Signature = lockedSignature ?? signatureChoice ?? me?.lastSignature ?? "anonymous";
  const count = countWords(text);
  const left = effectiveLeft;
  const limit = effectiveLimit;
  const reason = stitchLimitReason(limit, THREAD_MAX_WORDS - threadWords(thread), left);
  const punctuationOnly = text.trim() !== "" && count === 0;
  const canPublish = count > 0 && count <= limit && !publishing;
  const describedBy = [countsId, punctuationOnly ? zeroHintId : null, reason !== null ? reasonId : null]
    .filter((id) => id !== null)
    .join(" ");
  const carriedOver =
    lockedSignature === undefined && signatureChoice === null && me?.lastSignature != null;
  /* Read back (idea 4): the words exactly as readers will see them, with
     this draft in place at the end — a static typeset preview (code#6). */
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

  /* The held draft carries the resolved signing choice; publishing
     reads only from it (plan 15 contract), so a claim that lands
     mid-attempt publishes exactly what was held. */
  function heldDraft(): HeldPublish {
    return {
      draft: {
        kind: "stitch",
        threadId: thread.id,
        text,
        signature,
        updatedAt: new Date().toISOString(),
      },
      clientMutationId: mutationId,
    };
  }

  async function publishHeld(held: HeldPublish) {
    if (held.draft.kind !== "stitch" || !canPublish) {
      return;
    }
    const currentMe = client.getSnapshot().me;
    if (currentMe === null || !currentMe.claimed) {
      return;
    }
    const heldSignature: Signature =
      held.draft.signature ?? currentMe.lastSignature ?? "anonymous";
    setPublishing(true);
    try {
      const keptTodayBefore = keptDays(currentMe.keptDates, now).keptToday;
      const wordsLeftBefore = wordsLeftToday(currentMe);
      const hadHandMark = Boolean(currentMe.handMark);
      const namedMineBefore = await client
        .getMyStats()
        .then((stats) => stats.namedStitches)
        .catch(() => 0);
      const willOfferHand = handOfferDue({
        signature: heldSignature,
        namedMineBefore,
        hasHandMark: hadHandMark,
        dismissed: handOfferDismissed(),
      });
      const stitch = await client.addStitch({
        threadId: held.draft.threadId,
        text: held.draft.text.trim(),
        signature: heldSignature,
        clientMutationId: held.clientMutationId,
      });
      setMutationId(mintMutationId());
      const updated: Thread = { ...thread, stitches: [...thread.stitches, stitch] };
      const wordsAfter = wordsLeftBefore - countWords(stitch.text);
      /* Published words no longer rest: the draft is spent, quietly. */
      suppressSaveRef.current = true;
      adoptedRef.current = null;
      setAdoptedAt(null);
      setReadBack(false);
      discardPendingRef.current = (async () => {
        try {
          await client.discardDraft?.({ kind: "stitch", threadId: thread.id });
        } catch {
          toast(DRAFT_DISCARD_FAILED_COPY);
        }
      })();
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
      /* The toast explains the failure on screen, so no error sound.
         A moderation reject keeps the words editable and offers the
         consented second read beside them (plan 20). */
      if (errorCode(error) === "not-a-stitch") {
        setRejected(true);
      }
      toast(composeErrorCopy(error));
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div ref={composerRootRef} className="flex flex-col gap-2">
      {invitedNext && needsClaim ? (
        <p className="font-mono text-meta text-ink-faint">
          reading needs no account. writing asks for a pen name at publish.
        </p>
      ) : null}
      {restored ? <DraftBanner onDiscard={discardRestored} /> : null}
      {readBack ? (
        /* Read back (idea 4, code#6): a static typeset preview — the
           words as readers will see them, draft in place, with no knots,
           notes or actions. Turning the toggle off returns to the same
           words, still editable. */
        <div className="flex flex-col gap-2">
          <p className="font-mono text-meta text-ink-soft">once added, a stitch stays. short is fine.</p>
          <ReadBackPreview stitches={previewList} form={thread.form} />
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
      {/* Footer (flows#8): the signing statement takes its own full-width
          row, so it never wraps mid-sentence against the counts and the
          button. The signing control, counts and button share the row
          below. */}
      <div className="flex flex-col gap-3 pt-1">
        <p className="font-mono text-meta text-ink-soft">
          {signingStatement({
            signature,
            penName: me?.penName ?? "",
            locked: lockedSignature !== undefined,
            carriedOver,
          })}
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          {lockedSignature !== undefined ? null : (
            <SignatureControl value={signature} onChange={changeSignature} penName={me?.penName ?? ""} />
          )}
          <div className="ml-auto flex items-center gap-4">
            <span id={countsId}>
              <ScriptMeter text={text} />
            </span>
            <WriteFirstGate
              held={heldDraft()}
              onPublishReady={(held) => void publishHeld(held)}
            >
              <Button type="button" variant="primary" disabled={!canPublish}>
                add a stitch
              </Button>
            </WriteFirstGate>
          </div>
        </div>
      </div>
      {reason !== null ? (
        <p id={reasonId} className="font-mono text-meta text-ink-faint">
          {reason}
        </p>
      ) : null}
      {rejected ? (
        <SecondReadOffer
          asked={secondReadAsked}
          busy={secondReadBusy}
          onAsk={() => void askSecondRead()}
        />
      ) : null}
      {handOffer}
    </div>
  );
}
