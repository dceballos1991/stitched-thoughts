"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { StitchedError, errorCode } from "@/data/errors";
import { useClient, useStitched } from "@/data/provider";
import {
  canAddStitch,
  collapseBlankLines,
  countForText,
  countWords,
  defaultStrand,
  isFull,
  keptDays,
  LIMITS,
  STITCH_MAX_WORDS,
  strandOf,
  strandPaths,
  threadWords,
  visibleStitches,
  wordsLeftToday,
  type StitchBlock,
} from "@/domain/rules";
import type { Signature, Stitch, StitchDraft, Thread } from "@/domain/types";
import { READBACK_OPEN_EVENT } from "@/features/reading/thread-body";
import { HandMarkDialog } from "@/features/hand";
import { WriteFirstGate, type HeldPublish } from "@/features/gates/write-first";
import { KnotMark } from "@/features/reading/knot-mark";
import { Button, Textarea, Toggle, cx, useSoundOptional, useToast } from "@/ui";
import { usePublishSequelSounds, useTypingSound, useWordLimitSound } from "./sound-hooks";
import {
  ClearButton,
  CLEAR_COPY,
  CLEARED_COPY,
  CLEARED_UNDO_COPY,
  CollisionPanel,
  composeErrorCopy,
  consumeHandOfferPending,
  DRAFT_DISCARD_FAILED_COPY,
  DRAFT_SAVE_DEBOUNCE_MS,
  DRAFT_SAVE_FAILED_COPY,
  handOfferDismissed,
  handOfferDue,
  handOfferPendingFor,
  insertSeedAt,
  INVITED_KNOTTED_COPY,
  limitReasonFor,
  ReadBackPreview,
  rememberHandOfferDismissed,
  resolveSignature,
  SECOND_READ_FAILED_COPY,
  SecondReadOffer,
  signingStatement,
  STITCH_BLOCK_COPY,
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

/** The composer's visible meter, compact ("0/50"): the count against
 *  the stitch cap at a glance. The full sentence (count in words, what
 *  the spool holds after) stays for assistive technology in visually
 *  hidden spans, and surfaces in words when a limit binds (the reason
 *  line) or after publishing (the toast). Signed out there is no spool
 *  to promise, so only the count sentence hides there. */
function CompactMeter({ text }: { text: string }) {
  const me = useStitched((state) => state.me);
  const counted = countForText(text);
  const cap = LIMITS[counted.unit].stitch;
  const unitWord = counted.unit === "word" ? "words" : "characters";
  const over = counted.units > cap;
  let spoolSentence: string | null = null;
  if (me !== null) {
    const poolLeft = Math.max(0, LIMITS[counted.unit].spool - me.spoolByUnit[counted.unit]);
    const remaining = poolLeft - counted.units;
    spoolSentence =
      remaining >= 0
        ? `${remaining === 1 ? "1 word" : `${remaining} ${unitWord}`} left today`
        : `over by ${-remaining === 1 ? "1 word" : `${-remaining} ${unitWord}`}`;
  }
  return (
    <span className={cx("font-mono text-meta whitespace-nowrap text-ink-soft", over && "text-danger")}>
      {counted.units}/{cap}
      <span className="sr-only">{` ${counted.units} / ${cap} ${unitWord}`}</span>
      {spoolSentence !== null ? <span className="sr-only">{` ${spoolSentence}`}</span> : null}
    </span>
  );
}

/** The end of the strand a fresh composer writes to: the default strand's
 *  last stitch (rules §9 — the stitch the writer was reading). */
function defaultEndId(thread: Thread): string | null {
  const path = defaultStrand(thread);
  return path[path.length - 1]?.id ?? null;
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

/** One publish attempt (ST3): the words, the signing, and the stitch they
 *  continue. A collision retry reuses the same attempt shape with a new
 *  target — after the unseen stitches, or as a strand from where the
 *  writer was — and the same clientMutationId, per the seam contract. */
type PublishAttempt = {
  text: string;
  signature: Signature;
  afterStitchId: string | null;
  startStrand: boolean;
};

/**
 * Inline composer at the end of a full thread view. Renders the reason
 * instead when canAddStitch is not ok. `strandTargetId` is the thread
 * page's held split target ("start a strand from here."): while it
 * names a stitch in this thread, the aim is that stitch and publishing
 * carries `startStrand` — a deliberate sibling continuation. A target
 * on another strand (the reader switched strands after arming) does
 * not hold; the aim falls back to the captured strand end.
 * `onStrandPublished` fires after that split publishes, so the page
 * can release the target.
 */
export function StitchComposer({
  thread,
  strandTargetId = null,
  onStrandPublished,
  onCollisionChange,
}: {
  thread: Thread;
  strandTargetId?: string | null;
  onStrandPublished?: () => void;
  /**
   * The open collision's unseen stitch ids (null when none): the page
   * marks those stitches in the reading column as the new arrival, so
   * the panel's copy reads as a quotation of them (thread F15).
   */
  onCollisionChange?: (newStitchIds: string[] | null) => void;
}): React.ReactNode {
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
  const adoptedRef = useRef(adoptedAt);
  const draftsRef = useRef(drafts);
  const typedRef = useRef(false);
  const [readBack, setReadBack] = useState(false);
  /* Brief wash on the seed word after an insert (wave 2, W8). */
  const [seedFlash, setSeedFlash] = useState(false);
  const seedFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (seedFlashTimerRef.current !== null) {
        clearTimeout(seedFlashTimerRef.current);
      }
    };
  }, []);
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
  /* The stitch this writer is continuing (strands round, ST3; rules §2):
     captured when the composer opens on a thread — the default strand's
     end as first read — and re-aimed only by the writer's own publish and
     by an explicit collision choice. A stitch landing from another hand
     while they write never moves the aim silently: publish then answers
     `thread-moved` and the collision panel offers the two choices. */
  const [aim, setAim] = useState<{ threadId: string; stitchId: string | null }>(() => ({
    threadId: thread.id,
    stitchId: defaultEndId(thread),
  }));
  /* The open collision, once a publish answers `thread-moved` (ST3):
     the stitch the writer was on, and the unseen stitches under it. */
  const [collision, setCollision] = useState<{
    afterStitchId: string | null;
    newStitches: Stitch[];
  } | null>(null);
  useEffect(() => {
    onCollisionChange?.(collision === null ? null : collision.newStitches.map((stitch) => stitch.id));
    // onCollisionChange is the page's stable setter; collision drives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collision]);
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

  /* The hand-mark offer waits for the writer's next interaction
     (ux-thread F16): publishing lands focus on the new stitch first, and
     only the next tap or keypress brings the sheet — never a timer over
     the landed stitch. */
  const handOfferDisarmRef = useRef<(() => void) | null>(null);
  const armHandOffer = useCallback((open: () => void) => {
    handOfferDisarmRef.current?.();
    const fire = () => {
      disarm();
      open();
    };
    const disarm = () => {
      window.removeEventListener("pointerdown", fire, true);
      window.removeEventListener("keydown", onKey, true);
      if (handOfferDisarmRef.current === disarm) {
        handOfferDisarmRef.current = null;
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Shift" || event.key === "Control" || event.key === "Alt" || event.key === "Meta") {
        return;
      }
      fire();
    };
    handOfferDisarmRef.current = disarm;
    window.addEventListener("pointerdown", fire, true);
    window.addEventListener("keydown", onKey, true);
  }, []);
  useEffect(() => {
    return () => handOfferDisarmRef.current?.();
  }, []);

  /* Mobile keyboard (ux-explore F-04): when the visual viewport shrinks
     around the focused textarea, centre it so the draft and its seal of
     seam stay in view instead of scrolling blind. */
  useEffect(() => {
    const viewport = window.visualViewport;
    if (viewport === null || viewport === undefined) {
      return;
    }
    const onResize = () => {
      if (document.activeElement === textareaRef.current) {
        textareaRef.current?.scrollIntoView({ block: "center" });
      }
    };
    viewport.addEventListener("resize", onResize);
    return () => viewport.removeEventListener("resize", onResize);
  }, []);

  const readBackRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!readBack) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      readBackRef.current?.scrollIntoView?.({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [readBack]);

  /* A named opening that was this writer's first (code#2) marks its
     offer pending for the thread; the publishing entry point may already
     have unmounted on navigation, so this composer — rendered in both
     the gate and writable branches below — picks the offer up here. */
  useEffect(() => {
    if (!handOfferPendingFor(thread.id)) {
      return;
    }
    armHandOffer(() => {
      if (consumeHandOfferPending(thread.id)) {
        setHandOfferOpen(true);
      }
    });
    return () => handOfferDisarmRef.current?.();
  }, [thread.id, armHandOffer]);
  const describedByBase = useId();
  const countsId = `${describedByBase}-counts`;
  const zeroHintId = `${describedByBase}-zero-hint`;
  const reasonId = `${describedByBase}-reason`;

  /* The aim, resolved for this thread: the page's held split target
     while it stands in the thread as read (the deliberate-split door),
     else the captured stitch while it still stands, else the default
     strand's end (a thread switch or a vanished stitch re-aims at
     what can be read now). */
  const splitTargetId =
    strandTargetId !== null && thread.stitches.some((stitch) => stitch.id === strandTargetId)
      ? strandTargetId
      : null;
  const capturedAimStitchId =
    aim.threadId === thread.id &&
    (aim.stitchId === null || thread.stitches.some((stitch) => stitch.id === aim.stitchId))
      ? aim.stitchId
      : defaultEndId(thread);
  const aimStitchId = splitTargetId ?? capturedAimStitchId;

  /* The gate verdict and the thread-closed fact, both pure: the autosave
     and the stranded-draft rendering below read them before any return.
     The gate reads along the aim's strand (ST0 `canAddStitch` with a
     target): twice-in-row, caps and a knotted strand end all speak for
     the path the writer is actually continuing. */
  const gate = canAddStitch(thread, me, "word", aimStitchId);
  const threadClosed = thread.knottedAt !== null || isFull(thread);
  /* Write-first (D-17, plan 14b): signed-out and unclaimed writers
     compose freely here; publish interrupts to the sign-in gate. */
  const needsClaim = me === null || !me.claimed;
  /* Signed out there is no spool yet (spoolLeftToday reads 0), so the
     trial is bounded by the stitch/thread caps only; the real spool
     is checked after claim, server-side. */
  const effectiveLeft = me === null ? LIMITS.word.spool : wordsLeftToday(me);
  /* Strand-aware limit (ST3; rules §4): the word room is the aim path's
     room under the 500-word per-strand cap, never the whole thread's —
     on an unsplit thread the path is the thread, so copy and counts
     there are unchanged. */
  const aimPath = aimStitchId !== null ? strandOf(thread, aimStitchId) : defaultStrand(thread);
  const strandRoom = LIMITS.word.thread - threadWords({ stitches: aimPath });
  const effectiveLimit =
    me === null
      ? Math.max(0, Math.min(STITCH_MAX_WORDS, strandRoom))
      : Math.max(0, Math.min(STITCH_MAX_WORDS, wordsLeftToday(me), strandRoom));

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
    setAim({ threadId: thread.id, stitchId: defaultEndId(thread) });
    setCollision(null);
  }

  const changeText = (next: string) => {
    typedRef.current = true;
    suppressSaveRef.current = false;
    setRejected(false);
    setSecondReadAsked(false);
    setText(next);
  };

  /* Ask for the consented second read (plan 20): the data-layer
     `requestSecondRead` binds WP-D's `submitSecondRead` core in the
     http arm and the fake's settle path in the sim arm. Failures are
     stated quietly, never a door that pretends. */
  const askSecondRead = async () => {
    setSecondReadBusy(true);
    try {
      if (typeof client.requestSecondRead !== "function") {
        throw new Error("second read unavailable");
      }
      await client.requestSecondRead({
        text: text.trim(),
        threadId: thread.id,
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

  /* Clear (wave 2, W6): empties the composer in one tap beside the
     input, never asking for confirmation. With words in it, an undo
     toast restores them (the pending discard lands first, so the
     restored words save after it, never under it). Empty clears the
     resting draft silently. */
  const clearComposer = () => {
    const prevText = text;
    const prevSignature = signatureChoice;
    const prevAdoptedAt = adoptedAt;
    const prevCollision = collision;
    const hadWords = prevText.trim() !== "";
    suppressSaveRef.current = true;
    typedRef.current = true;
    adoptedRef.current = null;
    setAdoptedAt(null);
    setText("");
    setSignatureChoice(null);
    setCollision(null);
    setReadBack(false);
    discardPendingRef.current = (async () => {
      try {
        await client.discardDraft?.({ kind: "stitch", threadId: thread.id });
      } catch {
        toast(DRAFT_DISCARD_FAILED_COPY);
      }
    })();
    if (hadWords) {
      toast(CLEARED_COPY, {
        action: {
          label: CLEARED_UNDO_COPY,
          onAction: () => {
            suppressSaveRef.current = false;
            typedRef.current = true;
            adoptedRef.current = prevAdoptedAt;
            setAdoptedAt(prevAdoptedAt);
            setText(prevText);
            setSignatureChoice(prevSignature);
            setCollision(prevCollision);
            requestAnimationFrame(() => textareaRef.current?.focus());
          },
        },
      });
    }
    requestAnimationFrame(() => textareaRef.current?.focus());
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
        <div>
          <ClearButton onClear={clearComposer} />
        </div>
      </div>
    ) : null;

  /* An open collision keeps the composer (panel, editable draft) standing
     even when the world moved under it — their stitch may have closed the
     aim strand, but starting a strand from where the writer was is still
     theirs to choose. */
  if (threadClosed && collision === null) {
    /* A closed thread never shows a composer (ruling R5) — signed out
       included: write-first composes only where writing is possible.
       The reason stands in mono, never the serif reading voice. An
       outside invite keeps its own line (flows#1); a resting draft
       still shows its words read-only below, with discard. */
    return (
      <>
        <div ref={composerRootRef} className="flex flex-col gap-3">
          <p ref={statusRef} tabIndex={-1} className="font-mono text-ui text-ink-soft outline-none">
            {invitedNext ? INVITED_KNOTTED_COPY : BLOCKED_COPY.knotted}
          </p>
          {strandedBlock}
        </div>
        {handOffer}
      </>
    );
  }
  if (!gate.ok && gate.reason !== "signed-out" && collision === null) {
    /* Blocked for this thread (twice-in-row, max-per-hand,
       no words): the reason in words, mono like DraftBanner, no
       composer. Signed-out never lands here — write-first composes
       below and asks at publish. */
    return (
      <>
        <div ref={composerRootRef} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p ref={statusRef} tabIndex={-1} className="font-mono text-ui text-ink-soft outline-none">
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
  const signature: Signature = lockedSignature ?? resolveSignature(signatureChoice, me);
  const count = countWords(text);
  const left = effectiveLeft;
  const limit = effectiveLimit;
  const reason = limitReasonFor(
    count,
    limit,
    strandRoom,
    left,
    strandPaths(thread).length > 1 ? "strand" : "thread",
  );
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
    parentStitchId: aimStitchId,
    hand: mine?.hand ?? "hand-readback",
    signature,
    penName: signature === "named" ? (me?.penName ?? null) : null,
    isMine: true,
    ...(signature === "named" && me?.handMark ? { handMark: me.handMark } : {}),
    text: trimmedText,
    createdAt: now,
  };
  /* Read back shows only the last stitch and the draft (ux-thread F14):
     the seam the draft extends, not a reprint of the whole thread. */
  const visibleNow = visibleStitches(thread, me);
  const lastVisible = visibleNow.length > 0 ? [visibleNow[visibleNow.length - 1]] : [];
  const previewList = count > 0 ? [...lastVisible, draftStitch] : lastVisible;

  /* "use seed" inserts the word at the caret, deleting nothing (W8). */
  const insertSeed = () => {
    if (seed === "") {
      return;
    }
    const start = textareaRef.current?.selectionStart ?? cursorRef.current ?? text.length;
    const result = insertSeedAt(text, seed, start);
    changeText(result.text);
    cursorRef.current = result.cursor;
    setSeedFlash(true);
    if (seedFlashTimerRef.current !== null) {
      clearTimeout(seedFlashTimerRef.current);
    }
    seedFlashTimerRef.current = setTimeout(() => setSeedFlash(false), 1400);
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

  /* One publish attempt, shared by the ordinary publish and by both
     collision choices (ST3): the seam carries the aim (`afterStitchId`)
     every time, so a stitch that landed unseen under it answers
     `thread-moved` instead of being silently written over (rules §2).
     That verdict opens the collision panel — no toast, because the
     panel explains in words — and the draft stays exactly as written. */
  async function runPublish(attempt: PublishAttempt) {
    const currentMe = client.getSnapshot().me;
    if (currentMe === null || !currentMe.claimed) {
      return;
    }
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
        signature: attempt.signature,
        namedMineBefore,
        hasHandMark: hadHandMark,
        dismissed: handOfferDismissed(),
      });
      const stitch = await client.addStitch({
        threadId: thread.id,
        text: attempt.text.trim(),
        signature: attempt.signature,
        clientMutationId: mutationId,
        afterStitchId: attempt.afterStitchId,
        ...(attempt.startStrand ? { startStrand: true } : {}),
      });
      setMutationId(mintMutationId());
      setAim({ threadId: thread.id, stitchId: stitch.id });
      setCollision(null);
      /* The split the page armed is spent by publishing it: release
         the held target so the next stitch continues the new tail. */
      if (attempt.startStrand) {
        onStrandPublished?.();
      }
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
      /* The offer is a sheet of its own, on the writer's next
         interaction — never words inside the toast, where it could be
         covered, and never a timed sheet over the just-landed stitch. */
      if (willOfferHand) {
        armHandOffer(() => setHandOfferOpen(true));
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
      const newStitches =
        error instanceof StitchedError && error.code === "thread-moved"
          ? error.newStitches
          : undefined;
      if (newStitches !== undefined && newStitches.length > 0) {
        /* Collision is never silent and never auto-picked (rules §2):
           the unseen stitches stand in the panel, the draft below
           stays editable, and only the writer's choice publishes. A
           second move keeps the original stitch for the strand choice
           and refreshes what "after theirs" would continue. */
        setCollision((prev) => ({
          afterStitchId: prev?.afterStitchId ?? attempt.afterStitchId,
          newStitches,
        }));
      } else {
        /* The toast explains the failure on screen, so no error sound.
           A moderation reject keeps the words editable and offers the
           consented second read beside them (plan 20). */
        if (errorCode(error) === "not-a-stitch") {
          setRejected(true);
        }
        toast(composeErrorCopy(error));
      }
    } finally {
      setPublishing(false);
    }
  }

  async function publishHeld(held: HeldPublish) {
    if (held.draft.kind !== "stitch" || !canPublish) {
      return;
    }
    const currentMe = client.getSnapshot().me;
    if (currentMe === null || !currentMe.claimed) {
      return;
    }
    await runPublish({
      text: held.draft.text,
      signature: held.draft.signature ?? resolveSignature(null, currentMe),
      afterStitchId: aimStitchId,
      /* A held split target (the page's "start a strand from here.")
         publishes as a deliberate sibling continuation, never a
         silent overwrite of the stitch that already continues it. */
      startStrand: splitTargetId !== null,
    });
  }

  /* The collision choices (ST3, plan item 5): equal weight, never
     auto-picked. "add mine after theirs" retries after the last unseen
     stitch; "start a strand from where i was" retries as a sibling
     continuation of the stitch the writer was on. Both reuse the same
     clientMutationId, and both publish the words as they stand now —
     the writer may edit first, since nothing publishes until a choice
     is pressed. A refusal (the strand limits, the spool) toasts in
     words and the panel stays for the other choice. */
  async function chooseCollision(startStrand: boolean) {
    if (collision === null || publishing || count === 0) {
      return;
    }
    const lastNew = collision.newStitches[collision.newStitches.length - 1];
    if (!startStrand && lastNew === undefined) {
      return;
    }
    await runPublish({
      text,
      signature,
      afterStitchId: startStrand ? collision.afterStitchId : (lastNew?.id ?? null),
      startStrand,
    });
  }

  return (
    <div ref={composerRootRef} className="flex flex-col gap-3">
      {invitedNext && needsClaim ? (
        <p className="font-mono text-meta text-ink-faint">
          reading needs no account. writing asks for a pen name at publish.
        </p>
      ) : null}

      {readBack ? (
        /* Read back (idea 4, code#6): a static typeset preview — the
           words as readers will see them, draft in place, with no knots,
           notes or actions. Turning the toggle off returns to the same
           words, still editable. */
        <div ref={readBackRef} className="flex flex-col gap-2">
          <p className="font-mono text-meta text-ink-soft">once added, a stitch stays. short is fine.</p>
          <ReadBackPreview stitches={previewList} form={thread.form} />
        </div>
      ) : (
        <>
          {/* The next stitch in the thread: the textarea shares the stitch
              text's left edge, and the open seam continues down beside it to a
              hollow knot at its first line. */}
          <div className="relative border-b border-rule transition-colors duration-calm ease-ink focus-within:border-ink">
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
              className="focus:placeholder:text-ink"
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
      {/* The collision panel stands below the draft (ux-thread F15):
          the words stay in view and editable above it, the choices
          directly under them. */}
      {collision !== null ? (
        <CollisionPanel
          thread={thread}
          newStitches={collision.newStitches}
          disabled={publishing || count === 0}
          onAddAfterTheirs={() => void chooseCollision(false)}
          onStartStrand={() => void chooseCollision(true)}
        />
      ) : null}
      <ThresholdAnnouncer count={count} limit={limit} wordsLeft={left} />
      {/* Helper row: the day's seed as a quiet tappable word that
          inserts itself, clear only while there are words to clear,
          and the read-back preview toggle at the right. The signing
          choice used to sit here too; it lives in the footer now. */}
      {seed !== "" && left > 0 || text !== "" || count > 0 || readBack ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            {seed !== "" && left > 0 ? (
              <Button
                type="button"
                variant="quiet"
                size="sm"
                glyph="plus"
                className={cx("-ml-3 px-3", seedFlash && "bg-ink-wash text-ink")}
                data-seed-flash={seedFlash ? "" : undefined}
                onClick={insertSeed}
              >
                {`seed: ${seed}.`}
              </Button>
            ) : null}
            {text !== "" ? (
              <Button type="button" variant="muted" size="sm" glyph="x" className="px-0" onClick={clearComposer}>
                {CLEAR_COPY}
              </Button>
            ) : null}
          </div>
          {count > 0 || readBack ? (
            <Toggle
              pressed={readBack}
              className="shrink-0 px-2 text-meta"
              onPressedChange={(next) => {
                setReadBack(next);
                if (next) {
                  window.dispatchEvent(new Event(READBACK_OPEN_EVENT));
                } else {
                  requestAnimationFrame(() => textareaRef.current?.focus());
                }
              }}
            >
              preview in the thread.
            </Toggle>
          ) : null}
        </div>
      ) : null}
      {/* Footer: one row — signing as a quiet text toggle at the left
          ("as ddd." ↔ "anonymous."; signed out or thread-locked it is
          plain words, never a door), the compact meter and publish at
          the right. On coarse pointers the row alone docks to the
          bottom (the helper row scrolls away) under a hairline, with
          its bottom padding clearing the phone's home indicator, so
          the keyboard cannot bury it. */}
      <div
        className={cx(
          "pb-2 pointer-coarse:sticky pointer-coarse:bottom-0 pointer-coarse:z-10 pointer-coarse:border-t pointer-coarse:border-rule pointer-coarse:bg-texture-paper pointer-coarse:pt-2 pointer-coarse:pb-safe-3",
        )}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {me === null ? (
            <p className="font-mono text-meta text-ink-soft">signing asks for a pen name at publish.</p>
          ) : lockedSignature !== undefined ? (
            <span className="font-mono text-meta text-ink-soft">
              {signature === "named" ? `as ${me.penName.trim() || "named"}.` : "anonymous."}
            </span>
          ) : (
            <Button
              type="button"
              variant="muted"
              size="sm"
              glyph="swap"
              className="px-0"
              aria-label={`${signingStatement({ signature, penName: me.penName, carriedOver })} change signing.`}
              onClick={() => changeSignature(signature === "named" ? "anonymous" : "named")}
            >
              <span className="max-w-44 truncate">
                {signature === "named" ? `as ${me.penName.trim() || "named"}.` : "anonymous."}
              </span>
            </Button>
          )}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
            <span id={countsId}>
              <CompactMeter text={text} />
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
        {reason !== null ? (
          <p id={reasonId} className="mt-2 font-mono text-meta text-ink-soft">
            {reason}
          </p>
        ) : null}
      </div>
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
