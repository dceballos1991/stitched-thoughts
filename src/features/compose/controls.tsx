"use client";

import { useEffect, useRef, useState } from "react";
import { errorCode, type StitchedErrorCode } from "@/data/errors";
import { STITCH_MAX_WORDS } from "@/domain/rules";
import type { Signature } from "@/domain/types";
import { cx, SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@/ui";

export const NO_WORDS_COPY = "no words left today. your spool refills at midnight.";

/*
 * StitchedError codes mapped to quiet copy (code#11): the UI never shows
 * `error.message`, which belongs to the client that threw it.
 */
export const COMPOSE_ERROR_COPY: Record<StitchedErrorCode, string> = {
  "signed-out": "sign in to write here.",
  knotted: "this thread is knotted.",
  "twice-in-row": "your stitch is the latest. wait for another hand.",
  "max-per-hand": "you've added your two stitches here.",
  "no-words": NO_WORDS_COPY,
  empty: "words need a letter or a number.",
  "too-long": "a stitch is at most 50 words.",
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

/** The day's seed, offered as a quiet nudge on its own line under the textarea. */
export function SeedHint({ seed }: { seed: string }) {
  return <p className="whitespace-nowrap font-mono text-meta text-ink-faint">{"today's seed: "}{seed}</p>;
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
