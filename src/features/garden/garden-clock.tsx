"use client";

// The garden clock (W12): session timer and live word count with
// rolling digits, mono and faint, beside the controls. The timer is
// two NumberFlow values (minutes, seconds padded to two digits); the
// count is a plain integer. Reduced motion stops the roll.
import NumberFlow from "@number-flow/react";
import { formatGardenTimer, gardenTimerParts } from "./garden-timer";

export function GardenClock({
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
    <span className="font-mono text-meta text-ink-faint" aria-label={`${formatGardenTimer(elapsedMs)}, ${words} ${words === 1 ? "word" : "words"}`}>
      <span aria-hidden="true">
        <NumberFlow value={minutes} animated={animated} className="inline-flex" />
        <span>:</span>
        <NumberFlow value={seconds} format={{ minimumIntegerDigits: 2 }} animated={animated} className="inline-flex" />
        <span> · </span>
        <NumberFlow value={words} animated={animated} className="inline-flex" />
        <span>{words === 1 ? " word" : " words"}</span>
      </span>
    </span>
  );
}
