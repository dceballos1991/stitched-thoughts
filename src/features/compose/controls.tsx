"use client";

import { errorCode, type StitchedErrorCode } from "@/data/errors";
import { STITCH_MAX_WORDS } from "@/domain/rules";
import type { Signature } from "@/domain/types";
import { cx, SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@/ui";

export const NO_WORDS_COPY = "No words left today. Your spool refills at midnight.";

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
  empty: "words need a letter or a number",
  "too-long": "a stitch is at most 50 words.",
  "thread-full": "the thread has no room left for that many words.",
  "title-too-long": "Titles are up to 6 words.",
  "invalid-pen-name": "that pen name does not work.",
  "not-found": "that thread could not be found.",
  "not-allowed": "that is not allowed here.",
  unknown: "something went wrong. try again.",
};

export function composeErrorCopy(error: unknown): string {
  return COMPOSE_ERROR_COPY[errorCode(error)];
}

function words(n: number): string {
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
    return `the thread has ${words(limit)} of room`;
  }
  if (spoolLeft === limit) {
    return `your spool has ${words(limit)} left today`;
  }
  return null;
}

/** The day's seed, offered as a quiet nudge on its own line under the textarea. */
export function SeedHint({ seed }: { seed: string }) {
  return <p className="whitespace-nowrap font-mono text-meta text-ink-faint">{"today's seed: "}{seed}</p>;
}

/** Shown when the writing holds characters but no word a letter or digit makes. */
export function ZeroWordsHint() {
  return <p className="font-mono text-meta text-danger">words need a letter or a number</p>;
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
}: {
  count: number;
  limit?: number;
  wordsLeft: number;
}) {
  const remaining = wordsLeft - count;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-meta text-ink-soft">
      <span className={cx("whitespace-nowrap", count > limit ? "text-danger" : undefined)}>
        {count} / {limit}
      </span>
      <span className={cx("whitespace-nowrap", remaining < 0 ? "text-danger" : undefined)}>
        {remaining >= 0 ? `${remaining} left today` : `over by ${-remaining}`}
      </span>
    </div>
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
    <SegmentedControl aria-label="Sign as" value={value} onValueChange={(next) => onChange(next as Signature)}>
      <SegmentedControlIndicator />
      <SegmentedControlItem value="named" casing="none">
        {penName}
      </SegmentedControlItem>
      <SegmentedControlItem value="anonymous" casing="none">anonymous</SegmentedControlItem>
    </SegmentedControl>
  );
}
