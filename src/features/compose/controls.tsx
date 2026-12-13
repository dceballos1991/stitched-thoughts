"use client";

import { useEffect, useId, useRef, useState } from "react";
import { errorCode, type StitchedErrorCode } from "@/data/errors";
import { useStitched } from "@/data/provider";
import {
  collapseBlankLines,
  countForText,
  countWords,
  LIMITS,
  STITCH_MAX_WORDS,
  threadColors,
  type StitchBlock,
} from "@/domain/rules";
import type { Form, Signature, Stitch, Thread } from "@/domain/types";
import { KnotMark } from "@/features/reading/knot-mark";
import { dailyShareText } from "@/features/share/daily-share";
import {
  Button,
  Glyph,
  cx,
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogTitle,
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
  useSoundOptional,
  useToast,
} from "@/ui";

/** Autosave pause for resting drafts (idea 2): typing settles before it rests. */
export const DRAFT_SAVE_DEBOUNCE_MS = 400;

/** Quiet toasts when a draft write fails (code#10): silent data loss is not silence. */
export const DRAFT_SAVE_FAILED_COPY = "your words could not be saved.";
export const DRAFT_DISCARD_FAILED_COPY = "your draft could not be discarded.";

/** The clear action and its undo toast (wave 2, W6). */
export const CLEAR_COPY = "clear.";
export const CLEARED_COPY = "cleared.";
export const CLEARED_UNDO_COPY = "undo.";

/** A draft resting on a thread that can take no more words (code#3). */
export const STRANDED_DRAFT_COPY = "it can no longer be added.";

/** An outside invite landing on a knotted thread (flows#1): no composer, one line. */
export const INVITED_KNOTTED_COPY = "this thread was knotted before you arrived.";

/** localStorage key remembering that the hand-mark offer was dismissed. */
export const HAND_OFFER_KEY = "st-hand-offer";

export function handOfferDismissed(): boolean {
  try {
    return window.localStorage.getItem(HAND_OFFER_KEY) !== null;
  } catch {
    return false;
  }
}

export function rememberHandOfferDismissed(): void {
  try {
    window.localStorage.setItem(HAND_OFFER_KEY, "dismissed");
  } catch {
    // Storage unavailable: the in-session dismissal still holds.
  }
}

/**
 * The hand-mark offer is due once, right after the first named stitch —
 * an opening stitch counts (code#2) — when no mark exists yet and the
 * offer was never dismissed. Shared by both publish paths.
 */
/** Session handoff for the hand-mark offer (code#2): publishing from the
 *  new-thread sheet navigates at once, and the sheet's entry point may
 *  unmount before its delayed offer could open — so the opening marks
 *  the offer pending for its thread, and that thread's composer picks it
 *  up on mount (whichever surface opens first wins; the other stands
 *  down). */
export const HAND_OFFER_PENDING_KEY = "st-hand-offer-pending";

export function markHandOfferPending(threadId: string): void {
  try {
    window.sessionStorage.setItem(HAND_OFFER_PENDING_KEY, threadId);
  } catch {
    // Storage unavailable: the publishing entry point's own timer remains.
  }
}

/** Peek without consuming: the thread composer schedules its opening and
 *  consumes only when the timer fires, so a remount in between (dev
 *  StrictMode double-effects clear the first timer) can schedule again. */
export function handOfferPendingFor(threadId: string): boolean {
  try {
    return window.sessionStorage.getItem(HAND_OFFER_PENDING_KEY) === threadId;
  } catch {
    return false;
  }
}

export function consumeHandOfferPending(threadId: string): boolean {
  try {
    if (window.sessionStorage.getItem(HAND_OFFER_PENDING_KEY) !== threadId) {
      return false;
    }
    window.sessionStorage.removeItem(HAND_OFFER_PENDING_KEY);
    return true;
  } catch {
    return false;
  }
}

export function handOfferDue({
  signature,
  namedMineBefore,
  hasHandMark,
  dismissed,
}: {
  signature: Signature;
  namedMineBefore: number;
  hasHandMark: boolean;
  dismissed: boolean;
}): boolean {
  return signature === "named" && namedMineBefore === 0 && !hasHandMark && !dismissed;
}

/**
 * Read back (code#6): a static typeset preview of the words as readers
 * will see them — no knots, no notes, no actions. A pause, never a gate.
 */
export function ReadBackPreview({ stitches, form }: { stitches: Stitch[]; form: Form }) {
  const preLine = form === "poem" || form === "lyric";
  return (
    <div data-read-back-preview="" className="flex flex-col gap-3">
      {stitches.map((stitch) => (
        <p
          key={stitch.id}
          className={cx("font-serif text-piece wrap-anywhere text-ink", preLine ? "whitespace-pre-line" : undefined)}
        >
          {collapseBlankLines(stitch.text)}
        </p>
      ))}
    </div>
  );
}

/**
 * Signing, stated in words (idea 3): every composer says how this stitch
 * will sign before it is sent. Locked says why ("as this thread asks");
 * a carried-over choice says so ("as last time").
 */
export function signingStatement({
  signature,
  penName,
  locked = false,
  carriedOver = false,
}: {
  signature: Signature;
  penName: string;
  locked?: boolean;
  carriedOver?: boolean;
}): string {
  const who = signature === "named" ? `signing as ${penName.trim() || "named"}` : "anonymous";
  if (locked) {
    return signature === "named" ? `${who}, as this thread asks.` : "anonymous, as this thread asks.";
  }
  return carriedOver ? `${who}, as last time.` : `${who}.`;
}

/**
 * The signature a composer starts with (wave 2, W3): the writer's last
 * choice when they have made one, else their pen name when claimed —
 * anonymous is the one-tap alternative. Writers without a claimed pen
 * name keep the old flow and start anonymous.
 */
export function defaultSignature(
  me: { claimed?: boolean; lastSignature?: Signature | null } | null | undefined,
): Signature {
  if (me?.lastSignature != null) {
    return me.lastSignature;
  }
  return me?.claimed ? "named" : "anonymous";
}

/** An explicit choice wins; otherwise the default above applies. */
export function resolveSignature(
  choice: Signature | null | undefined,
  me: { claimed?: boolean; lastSignature?: Signature | null } | null | undefined,
): Signature {
  return choice ?? defaultSignature(me);
}

/**
 * The clear action beside the input (wave 2, W6): one quiet text button
 * that empties the composer. Clearing never asks for confirmation; with
 * words in it, the caller offers an undo toast instead.
 */
export function ClearButton({ onClear }: { onClear: () => void }) {
  return (
    <Button type="button" variant="muted" size="sm" glyph="x" className="-mx-3" onClick={onClear}>
      {CLEAR_COPY}
    </Button>
  );
}

/**
 * Why this hand cannot stitch right now, in words before any tap
 * (council-final #15/#21): cards and the thread footer state the reason
 * from the domain's canAddStitch verdict instead of offering a door.
 */
export const STITCH_BLOCK_COPY: Record<StitchBlock, string> = {
  "signed-out": "sign in to add a stitch.",
  knotted: "this thread is knotted.",
  "twice-in-row": "you wrote last — wait for another hand.",
  "max-per-hand": "your two stitches are in.",
  "no-words": "no words left today — back tomorrow.",
  // Strands (ST0): publish-time split gates; the composer surfaces
  // them in words if a race lands there despite canSplitFrom.
  "strand-limit": "this thread already has three strands.",
  "continuation-limit": "that stitch already continues two ways.",
};

export const NO_WORDS_COPY = STITCH_BLOCK_COPY["no-words"];

/*
 * StitchedError codes mapped to quiet copy (code#11): the UI never shows
 * `error.message`, which belongs to the client that threw it.
 */
export const COMPOSE_ERROR_COPY: Record<StitchedErrorCode, string> = {
  "signed-out": "sign in to write here.",
  knotted: STITCH_BLOCK_COPY.knotted,
  "twice-in-row": STITCH_BLOCK_COPY["twice-in-row"],
  "max-per-hand": STITCH_BLOCK_COPY["max-per-hand"],
  "no-words": NO_WORDS_COPY,
  empty: "words need a letter or a number.",
  "too-long": "a stitch is at most 50 words and 400 characters.",
  "thread-full": "this thread has no room left.",
  "title-too-long": "that title is too long.",
  "invalid-pen-name": "that pen name does not work.",
  "invalid-tags": "those tags do not work.",
  "not-found": "that thread could not be found.",
  "not-allowed": "that is not allowed here.",
  "rate-limited": "slow down a moment, then try again.",
  offline: "you appear to be offline.",
  "invalid-hand-mark": "that hand mark could not be kept. draw it larger, with fewer, simpler strokes.",
  "not-a-stitch": "this one doesn't read as a stitch yet. your words are kept.",
  "second-read": "this one is waiting for a second read. your words are kept.",
  // Strands (ST0): shown only if the collision sheet (ST3) cannot
  // take the error; the draft itself is never lost either way.
  "thread-moved": "someone stitched while you wrote. your words are kept.",
  "strand-limit": STITCH_BLOCK_COPY["strand-limit"],
  "continuation-limit": STITCH_BLOCK_COPY["continuation-limit"],
  unknown: "something went wrong. try again.",
};

export function composeErrorCopy(error: unknown): string {
  return COMPOSE_ERROR_COPY[errorCode(error)];
}

/**
 * The second-read offer (plan 20, WP-C): beside a kept draft after a
 * `not-a-stitch` reject, the writer may consent to a tier-2 read of
 * the same words. Submitting is the writer's own act (drafts otherwise
 * never leave the device, D-19); the intake action is WP-D's.
 */
export const SECOND_READ_OFFER_COPY = "ask for a second read";
export const SECOND_READ_ASKED_COPY = "a second read was asked for.";
export const SECOND_READ_FAILED_COPY = "that second read could not be sent. try again.";

export function SecondReadOffer({
  asked,
  busy = false,
  onAsk,
}: {
  asked: boolean;
  busy?: boolean;
  onAsk: () => void;
}) {
  if (asked) {
    return (
      <p className="font-mono text-meta text-ink-soft">
        {SECOND_READ_ASKED_COPY}
      </p>
    );
  }
  return (
    <p className="font-mono text-meta text-ink-soft">
      <Button type="button" variant="muted" size="sm" glyph="arrow-right" className="-ml-3" disabled={busy} onClick={onAsk}>
        {SECOND_READ_OFFER_COPY}
      </Button>
    </p>
  );
}

export function wordsLabel(n: number): string {
  return n === 1 ? "1 word" : `${n} words`;
}

/**
 * Why the stitch limit sits below 50: the thread's remaining room or the
 * spool, whichever binds. `threadRoom` is null for a thread not yet opened.
 */
export function stitchLimitReason(
  limit: number,
  threadRoom: number | null,
  spoolLeft: number,
  roomLabel: "thread" | "strand" = "thread",
): string | null {
  if (limit >= STITCH_MAX_WORDS) {
    return null;
  }
  if (threadRoom !== null && threadRoom === limit && threadRoom <= spoolLeft) {
    return limit === 1
      ? `this ${roomLabel} has room for 1 more word.`
      : `this ${roomLabel} has room for ${limit} more words.`;
  }
  if (spoolLeft === limit) {
    return `your spool has ${wordsLabel(limit)} left today.`;
  }
  return null;
}

/** The limit sentence when the 50-word stitch cap itself binds (ux-explore F-16):
 *  over-limit state must say why in words, never colour alone. */
export const STITCH_LIMIT_COPY = "a stitch is at most 50 words and 400 characters.";

export function limitReasonFor(
  count: number,
  limit: number,
  threadRoom: number | null,
  spoolLeft: number,
  roomLabel: "thread" | "strand" = "thread",
): string | null {
  return stitchLimitReason(limit, threadRoom, spoolLeft, roomLabel) ?? (count > limit ? STITCH_LIMIT_COPY : null);
}

/**
 * The composer's live meter (ux-thread F7/F12): signed in it mirrors the
 * gates ScriptMeter — count against the stitch cap plus what the spool
 * holds after — on one nowrap line. Signed out there is no spool to
 * promise, so only the count against the stitch cap shows.
 *
 * `compact` (the 480px sheet footer, wave 4 sheets): the short form
 * at every width — "8/50 · 92 left today" — so meter and actions
 * share one row inside the sheet. The inline stitch composer keeps
 * the full form.
 */
export function ComposerMeter({ text, compact = false }: { text: string; compact?: boolean }) {
  const me = useStitched((state) => state.me);
  const counted = countForText(text);
  const unitWord = counted.unit === "word" ? "words" : "characters";
  const overStitchLimit = counted.units > LIMITS[counted.unit].stitch;
  const capLabel = `${counted.units} / ${LIMITS[counted.unit].stitch} ${unitWord}`;
  const capShort = `${counted.units}/${LIMITS[counted.unit].stitch}`;
  /* The full count stands from sm up; below it the short form keeps
     the one-row footer (meter left, actions right) on one line. The
     hidden form leaves the a11y tree with its display:none. */
  const cap = (
    <>
      <span className={cx("hidden sm:inline", overStitchLimit ? "text-danger" : undefined)}>{capLabel}</span>
      <span className={cx("sm:hidden", overStitchLimit ? "text-danger" : undefined)}>{capShort}</span>
    </>
  );
  const capShown = compact ? (
    <span className={cx(overStitchLimit ? "text-danger" : undefined)}>{capShort}</span>
  ) : (
    cap
  );
  if (me === null) {
    return (
      <span
        className={cx("font-mono text-meta whitespace-nowrap text-ink-soft", overStitchLimit ? "text-danger" : undefined)}
      >
        {capShown}
      </span>
    );
  }
  const poolLeft = Math.max(0, LIMITS[counted.unit].spool - me.spoolByUnit[counted.unit]);
  const remaining = poolLeft - counted.units;
  const remainingLabel =
    remaining >= 0
      ? `${remaining === 1 ? "1 word" : `${remaining} ${unitWord}`} left today`
      : `over by ${-remaining === 1 ? "1 word" : `${-remaining} ${unitWord}`}`;
  const remainingShort = remaining >= 0 ? `${remaining} left` : `over by ${-remaining}`;
  /* Compact remainder: "92 left today" from sm up, "92 left" below —
     the sheet footer row must fit 480px on desktop and 342px on
     phones alike. */
  const remainingCompact =
    remaining >= 0 ? (
      <>
        <span className="hidden sm:inline">{`${remaining} left today`}</span>
        <span className="sm:hidden">{remainingShort}</span>
      </>
    ) : (
      `over by ${-remaining}`
    );
  return (
    <span className="flex items-center gap-x-2 font-mono text-meta whitespace-nowrap text-ink-soft">
      <span className={cx("whitespace-nowrap", overStitchLimit ? "text-danger" : undefined)}>{capShown}</span>
      <span aria-hidden="true" className="text-ink-faint">
        ·
      </span>
      <span className={cx("whitespace-nowrap text-ink-faint", remaining < 0 ? "text-danger" : undefined)}>
        {compact ? (
          remainingCompact
        ) : (
          <>
            <span className="hidden sm:inline">{remainingLabel}</span>
            <span className="sm:hidden">{remainingShort}</span>
          </>
        )}
      </span>
    </span>
  );
}

/** The collision moment (strands round, plan item 5): someone stitched
 *  onto the very stitch the writer was continuing while they wrote. */
export const COLLISION_HEADING_COPY = "someone stitched while you wrote.";
/** The writer's own words beside the panel are untouched and still editable. */
export const COLLISION_KEPT_COPY = "your words are kept.";
/** Choice one: publish after the last unseen stitch (the writer may edit
 *  their words first; nothing publishes until a choice is made). */
export const COLLISION_ADD_AFTER_COPY = "add mine after theirs.";
/** Choice two: publish as a sibling continuation of the stitch they were on. */
export const COLLISION_START_STRAND_COPY = "start a strand from where i was.";

/**
 * The collision panel (binding rules §2, plan item 5): quiet, inside the
 * composer, never a modal. Their stitch stands in serif with its hand
 * colour knot and its byline — pen name when signed, "anonymous" when
 * not — then the two choices of equal weight, stacked. The draft below
 * stays editable; the caller publishes only when a choice is pressed.
 * No sound of its own: the panel itself explains, so no error token
 * plays (docs/SOUND.md).
 */
export function CollisionPanel({
  thread,
  newStitches,
  disabled = false,
  onAddAfterTheirs,
  onStartStrand,
}: {
  thread: Thread;
  newStitches: Stitch[];
  disabled?: boolean;
  onAddAfterTheirs: () => void;
  onStartStrand: () => void;
}) {
  const combined: Thread = {
    ...thread,
    stitches: [
      ...thread.stitches,
      ...newStitches.filter((stitch) => !thread.stitches.some((entry) => entry.id === stitch.id)),
    ],
  };
  const colors = threadColors(combined);
  return (
    <div
      data-collision-panel=""
      className="flex flex-col gap-3 rounded-xs border border-rule bg-paper-raised p-4 shadow-sheet"
    >
      <p role="status" className="font-mono text-ui text-ink">
        {COLLISION_HEADING_COPY}
      </p>
      <div className="flex flex-col gap-3">
        {newStitches.map((stitch) => {
          const color = colors.get(stitch.hand) ?? 1;
          const who =
            stitch.signature === "named" && stitch.penName !== null ? stitch.penName : "anonymous";
          return (
            <div key={stitch.id} data-thread={color} className="flex gap-3">
              <span className="mt-1 shrink-0">
                <KnotMark variant="stitch" revealed />
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <p className="font-serif text-piece wrap-anywhere text-ink-soft">
                  {collapseBlankLines(stitch.text)}
                </p>
                <p className="font-mono text-meta text-ink-faint">
                  {`${who} · ${wordsLabel(countWords(stitch.text))}`}
                </p>
              </div>
            </div>
          );
        })}
      </div>
      <p className="font-mono text-meta text-ink-soft">{COLLISION_KEPT_COPY}</p>
      <div className="flex flex-col gap-3">
        <Button
          type="button"
          variant="secondary"
          className="w-full"
          disabled={disabled}
          onClick={onAddAfterTheirs}
        >
          {COLLISION_ADD_AFTER_COPY}
        </Button>
        <Button
          type="button"
          variant="secondary"
          className="w-full"
          disabled={disabled}
          onClick={onStartStrand}
        >
          {COLLISION_START_STRAND_COPY}
        </Button>
      </div>
    </div>
  );
}

/**
 * Insert the seed word at `start` in `text`, deleting nothing (council-final
 * #8): a space is added only where the neighbours need one, and the returned
 * cursor rests just after the seed word.
 */
export function insertSeedAt(
  text: string,
  seed: string,
  start: number,
): { text: string; cursor: number } {
  const at = Math.min(Math.max(start, 0), text.length);
  const before = text.slice(0, at);
  const after = text.slice(at);
  const spaceBefore = before !== "" && !/\s$/u.test(before);
  const spaceAfter = after !== "" && !/^\s/u.test(after);
  const inserted = `${spaceBefore ? " " : ""}${seed}${spaceAfter ? " " : ""}`;
  return {
    text: `${before}${inserted}${after}`,
    cursor: at + (spaceBefore ? 1 : 0) + seed.length,
  };
}

/** True when the seed word itself stands in the text (so a thread is never tagged wordlessly). */
export function textUsesSeed(text: string, seed: string): boolean {
  if (seed === "") {
    return false;
  }
  const escaped = seed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}([^\\p{L}\\p{N}]|$)`, "iu").test(text);
}

/**
 * The day's seed with its one action (council-final #8): "use seed" inserts
 * the word at the cursor in the active composer. It never replaces the
 * draft, never tags a thread wordlessly and never removes the word —
 * pressing it again inserts the word again.
 */
export function SeedInsert({
  seed,
  onUseSeed,
  highlight = false,
}: {
  seed: string;
  onUseSeed: () => void;
  /** Brief wash on the seed word right after an insert (wave 2, W8). */
  highlight?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="hidden shrink-0 font-mono text-meta text-ink-faint sm:inline">{"today's seed: "}</span>
      <span
        data-seed-flash={highlight ? "" : undefined}
        className={cx(
          "-mx-1 rounded-xs px-1 transition-colors duration-calm ease-ink",
          highlight ? "bg-ink-wash text-ink" : undefined,
        )}
      >
        <SeedWord seed={seed} className="shrink-0 font-mono text-meta text-ink-soft" />
      </span>
      <Button type="button" variant="secondary" size="sm" glyph="plus" className="shrink-0 whitespace-nowrap" onClick={onUseSeed}>
        use seed
      </Button>
    </div>
  );
}

/**
 * The seed word as a quiet tap target (idea 6, "seed, made legible"):
 * tapping it shows its one-line gloss from the client; tapping again
 * settles it back. Silent — no sound token exists for seed hide/show
 * (docs/SOUND.md). Without a gloss it is plain text, never a false door.
 * Parents place it in a wrapping row so the gloss line can take its own.
 */
export function SeedWord({ seed, className }: { seed: string; className?: string }) {
  const gloss = useStitched((state) => state.seedGloss ?? null);
  const [open, setOpen] = useState(false);
  const glossId = useId();
  if (seed === "") {
    return null;
  }
  if (gloss === null || gloss === "") {
    return <span className={className}>{seed}</span>;
  }
  return (
    <>
      <button
        type="button"
        className={cx(
          "inline-flex cursor-pointer items-center gap-1.5 transition-colors duration-quick ease-ink hover:text-ink active:text-ink pointer-coarse:min-h-11",
          className,
        )}
        aria-expanded={open}
        aria-controls={glossId}
        aria-label={`the seed ${seed}, ${open ? "hide its meaning" : "show its meaning"}`}
        onClick={() => setOpen((value) => !value)}
      >
        <Glyph name="chevron-down" />
        {seed}
      </button>
      {open ? (
        <p id={glossId} className="w-full font-mono text-meta text-ink-soft">
          {`${seed} — ${gloss}.`}
        </p>
      ) : null}
    </>
  );
}

/** Shown when the writing holds characters but no word a letter or digit makes. */
export function ZeroWordsHint({ id }: { id?: string }) {
  return (
    <p id={id} className="font-mono text-meta text-danger">
      words need a letter or a number.
    </p>
  );
}

/**
 * Live counts: this stitch against its limit (the spool or the thread may
 * cap it below 50), and what the spool holds after it. Over the spool reads
 * "over by n", never a negative remainder (code nit 25).
 */
export function WordCounts({
  count,
  limit = STITCH_MAX_WORDS,
  wordsLeft,
  id,
}: {
  count: number;
  limit?: number;
  wordsLeft: number;
  id?: string;
}) {
  const remaining = wordsLeft - count;
  return (
    <div id={id} className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-meta text-ink-soft">
      <span className={cx("whitespace-nowrap", count > limit ? "text-danger" : undefined)}>
        {count} / {limit} words
      </span>
      <span className={cx("whitespace-nowrap", remaining < 0 ? "text-danger" : undefined)}>
        {remaining >= 0 ? `${wordsLabel(remaining)} left today` : `over by ${wordsLabel(-remaining)}`}
      </span>
    </div>
  );
}

/** Pause before a threshold announcement, so steady typing stays quiet. */
export const THRESHOLD_ANNOUNCE_DEBOUNCE_MS = 600;

function thresholdMessage(count: number, limit: number, wordsLeft: number): string | null {
  if (count > limit) {
    return `over by ${wordsLabel(count - limit)}.`;
  }
  if (limit > 0 && count === limit) {
    return "word limit reached.";
  }
  if (count > 0 && wordsLeft - count === 0) {
    return "no words left today.";
  }
  return null;
}

/**
 * Debounced polite announcements at thresholds only (limit reached, over
 * the limit, spool spent by this draft): per-word counts never announce.
 * Re-announces on a fresh approach after the counts leave the threshold.
 */
export function ThresholdAnnouncer({
  count,
  limit,
  wordsLeft,
}: {
  count: number;
  limit: number;
  wordsLeft: number;
}): React.ReactNode {
  const [message, setMessage] = useState("");
  const announcedRef = useRef<string | null>(null);
  const pending = thresholdMessage(count, limit, wordsLeft);

  useEffect(() => {
    if (pending === null) {
      /* Leaving every threshold re-arms the next approach; the region
         renders empty below while no threshold holds. */
      announcedRef.current = null;
      return;
    }
    if (announcedRef.current === pending) {
      return;
    }
    const timer = setTimeout(() => {
      announcedRef.current = pending;
      setMessage(pending);
    }, THRESHOLD_ANNOUNCE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [pending]);

  /* The region mounts with the first pending threshold, a full debounce
     window before its text lands, and stays mounted (empty) after: the
     announced message is never cleared from state, only unrendered. */
  if (pending === null && message === "") {
    return null;
  }
  return (
    <p aria-live="polite" className="sr-only">
      {pending === null ? "" : message}
    </p>
  );
}

/**
 * Today's line pinned above the writing (daily line round, WP2): the
 * shared head typeset under its quiet label, uneditable and never part
 * of the textarea — its words spend no spool and count toward neither
 * cap. The head has no hand, so no stitch number, colour or byline
 * ever stands beside it.
 */
export function DailyLineHead({ text, id }: { text: string; id?: string }) {
  const head = text.trim();
  if (head === "") {
    return null;
  }
  return (
    <div id={id} data-daily-line-head="" className="flex flex-col gap-1">
      <p className="font-mono text-meta text-ink-faint">today&apos;s line.</p>
      <p className="font-serif text-piece italic text-ink">&quot;{head}&quot;</p>
    </div>
  );
}

/** Quiet copy for the published sheet's copy outcomes (daily line round). */
export const DAILY_SHARE_COPIED_COPY = "copied.";
export const DAILY_SHARE_COPY_FAILED_COPY = "couldn't copy the text. try again.";

/**
 * The share-first published sheet (daily line round, WP2): publishing a
 * line thread lands the writer here before their own thread, offering
 * the plain-text daily artifact for copying. Only the shared line
 * travels — no stitch is quoted — and the copy button is reachable
 * before any reveal wall exists. A confirmed copy plays `share`, like
 * every share in the app; a failure is stated in words. Closing the
 * sheet (the caller's onOpenChange) lands the writer in the thread.
 */
export function DailyShareSheet({
  thread,
  headText,
  seedWord,
  open,
  onOpenChange,
}: {
  thread: Thread | null;
  headText: string;
  seedWord: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const toast = useToast();
  const sound = useSoundOptional();
  if (thread === null) {
    return null;
  }
  const host = typeof window !== "undefined" && window.location.host !== "" ? window.location.host : undefined;
  const text = dailyShareText(thread, { headText, seedWord, ...(host !== undefined ? { host } : {}) });
  const lines = text.split("\n");

  const copy = async () => {
    try {
      const clipboard = navigator.clipboard;
      if (clipboard === undefined) {
        throw new Error("clipboard unavailable");
      }
      await clipboard.writeText(text);
      sound?.play("share");
      toast(DAILY_SHARE_COPIED_COPY);
    } catch {
      sound?.play("error");
      toast(DAILY_SHARE_COPY_FAILED_COPY);
    }
  };

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent>
        <ResponsiveDialogTitle>today&apos;s line</ResponsiveDialogTitle>
        <ResponsiveDialogDescription>only the shared line travels. no stitch is quoted.</ResponsiveDialogDescription>
        <div
          data-daily-share-preview=""
          className="flex flex-col gap-2 rounded-xs border border-rule bg-paper-raised bg-texture-paper p-4"
        >
          {lines.map((line, index) =>
            index === 1 ? (
              <p key={index} className="font-serif text-piece italic wrap-anywhere text-ink">
                {line}
              </p>
            ) : (
              <p key={index} className="font-mono text-meta wrap-anywhere text-ink-soft">
                {line}
              </p>
            ),
          )}
        </div>
        <div className="flex items-center justify-end gap-3">
          <ResponsiveDialogClose variant="muted" glyph="x">close</ResponsiveDialogClose>
          <Button type="button" variant="primary" glyph="copy" onClick={() => void copy()}>
            copy
          </Button>
        </div>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

/**
 * Named (shown as the pen name, in its own casing — design#23) or
 * anonymous, for this stitch. The wrapper hugs the control's content
 * (wave 2, W4): in a stretched column the segmented control would
 * otherwise span the full width on mobile.
 */
export function SignatureControl({
  value,
  onChange,
  penName,
}: {
  value: Signature;
  onChange: (signature: Signature) => void;
  penName: string;
}) {
  return (
    <div className="inline-flex w-fit max-w-full shrink-0">
      <SegmentedControl
        aria-label="sign as"
        value={value}
        onValueChange={(next) => onChange(next as Signature)}
        className="max-w-full"
      >
        <SegmentedControlIndicator />
        <SegmentedControlItem value="named" casing="none">
          <span className="max-w-44 truncate">{penName.trim() === "" ? "signed" : penName}</span>
        </SegmentedControlItem>
        <SegmentedControlItem value="anonymous" casing="none">anonymous</SegmentedControlItem>
      </SegmentedControl>
    </div>
  );
}
