"use client";

// The garden clock (W12): session timer and live word count with
// rolling digits, mono, micro and faint, beside the controls. The timer is
// two NumberFlow values (minutes, seconds padded to two digits); the
// count is a plain integer. Reduced motion stops the roll. One
// baseline-aligned row carries digits and labels at the same size, so
// the colon and words never jump between baselines; the timer keeps a
// fixed m:ss width, so rolling never shifts the count.
import NumberFlow from "@number-flow/react";
import { memo } from "react";
import { formatGardenTimer, gardenTimerParts } from "./garden-timer";

function GardenClockInner({
  words,
  elapsedMs,
  animated,
}: {
  words: number;
  elapsedMs: number;
  animated: boolean;
}) {
  const { minutes, seconds } = gardenTimerParts(elapsedMs);
  return (
    <span
      className="inline-flex items-baseline font-mono text-micro leading-micro tabular-nums text-ink-faint"
      aria-label={`${formatGardenTimer(elapsedMs)}, ${words} ${words === 1 ? "word" : "words"}`}
    >
      <span aria-hidden="true" className="inline-flex min-w-garden-clock shrink-0 items-baseline tabular-nums">
        <NumberFlow value={minutes} animated={animated} className="inline-flex shrink-0 items-baseline tabular-nums" />
        <span className="shrink-0">:</span>
        <NumberFlow value={seconds} format={{ minimumIntegerDigits: 2 }} animated={animated} className="inline-flex shrink-0 items-baseline tabular-nums" />
      </span>
      <span aria-hidden="true" className="mx-1.5 shrink-0">·</span>
      <span aria-hidden="true" className="inline-flex items-baseline tabular-nums">
        <NumberFlow value={words} animated={animated} className="inline-flex shrink-0 items-baseline tabular-nums" />
        <span className="ml-1 shrink-0">{words === 1 ? "word" : "words"}</span>
      </span>
    </span>
  );
}

/** Memoized: the garden re-renders per keystroke, the clock only on change. */
export const GardenClock = memo(GardenClockInner);
