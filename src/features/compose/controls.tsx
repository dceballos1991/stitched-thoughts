"use client";

import { STITCH_MAX_WORDS } from "@/domain/rules";
import type { Signature } from "@/domain/types";
import { cx, SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@/ui";

/** The day's seed, offered as a quiet nudge under the writing. */
export function SeedHint({ seed }: { seed: string }) {
  return <p className="font-mono text-meta text-ink-faint">{"today's seed: "}{seed}</p>;
}

/** Live word counts: this stitch against its limit, and words left in today's spool after it. */
export function WordCounts({ count, wordsLeft }: { count: number; wordsLeft: number }) {
  const remaining = wordsLeft - count;
  return (
    <div className="flex items-center gap-4 font-mono text-meta text-ink-soft">
      <span className={cx(count > STITCH_MAX_WORDS ? "text-danger" : undefined)}>
        {count} / {STITCH_MAX_WORDS}
      </span>
      <span className={cx(count > wordsLeft ? "text-danger" : undefined)}>{remaining} left today</span>
    </div>
  );
}

/** Named (shown as the pen name) or anonymous, for this stitch. */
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
      <SegmentedControlItem value="named">{penName}</SegmentedControlItem>
      <SegmentedControlItem value="anonymous">anonymous</SegmentedControlItem>
    </SegmentedControl>
  );
}
