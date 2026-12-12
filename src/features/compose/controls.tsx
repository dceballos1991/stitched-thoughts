"use client";

import { useEffect, useRef, useState } from "react";
import { errorCode, type StitchedErrorCode } from "@/data/errors";
import { STITCH_MAX_WORDS, type StitchBlock } from "@/domain/rules";
import type { Signature } from "@/domain/types";
import { Button, cx, SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@/ui";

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
  "title-too-long": "titles are up to 6 words.",
  "invalid-pen-name": "that pen name does not work.",
  "not-found": "that thread could not be found.",
  "not-allowed": "that is not allowed here.",
  unknown: "something went wrong. try again.",
};

export function composeErrorCopy(error: unknown): string {
  return COMPOSE_ERROR_COPY[errorCode(error)];
}

export function wordsLabel(n: number): string {
  return n === 1 ? "1 word" : `${n} words`;
}

/**
 * Why the stitch limit sits below 50: the thread's remaining room or the
 * spool, whichever binds. `threadRoom` is null for a thread not yet opened.
 */
export function stitchLimitReason(limit: number, threadRoom: number | null, spoolLeft: number): string | null {
  if (limit >= STITCH_MAX_WORDS) {
    return null;
  }
  if (threadRoom !== null && threadRoom === limit && threadRoom <= spoolLeft) {
    return limit === 1 ? "this thread has room for 1 more word." : `this thread has room for ${limit} more words.`;
  }
  if (spoolLeft === limit) {
    return `your spool has ${wordsLabel(limit)} left today.`;
  }
  return null;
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
export function SeedInsert({ seed, onUseSeed }: { seed: string; onUseSeed: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p className="font-mono text-meta text-ink-faint">{"today's seed: "}{seed}</p>
      <Button type="button" variant="quiet" size="sm" onClick={onUseSeed}>
        use seed
      </Button>
    </div>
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

/** Named (shown as the pen name, in its own casing — design#23) or anonymous, for this stitch. */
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
    <SegmentedControl aria-label="sign as" value={value} onValueChange={(next) => onChange(next as Signature)}>
      <SegmentedControlIndicator />
      <SegmentedControlItem value="named" casing="none">
        {penName}
      </SegmentedControlItem>
      <SegmentedControlItem value="anonymous" casing="none">anonymous</SegmentedControlItem>
    </SegmentedControl>
  );
}
