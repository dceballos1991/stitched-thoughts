"use client";

// The claim-screen letters offer (G1 amended 2026-12-12 by founder,
// W13 same day): two quiet boxes at pen-name claim — the weekly
// letter pre-checked except in the EU/EEA, UK and Switzerland,
// where it starts unchecked, the daily line always unticked.
// Separate from the terms and the 16+
// attestation, link-free, and light: no cadence or window pickers
// here (a signup grant carries no window; the writer chooses one on
// their page). The pair is interlocked to the single-cadence model:
// ticking daily keeps weekly ticked, and unticking weekly unticks
// daily — both ticked records daily, which includes the weekly
// letter. Controlled and pure: the claim screen owns the value and
// submits it with the pen name (source "signup" in the ledger).
import type { ReactNode } from "react";
import type { SignupLetters } from "@/domain/types";
import { Checkbox, CheckboxIndicator, Text } from "@/ui";

export function ClaimLettersOffer({
  value,
  onChange,
}: {
  value: SignupLetters;
  onChange: (letters: SignupLetters) => void;
}): ReactNode {
  const setWeekly = (next: boolean): void => {
    onChange(next ? { weekly: true, daily: value.daily } : { weekly: false, daily: false });
  };
  const setDaily = (next: boolean): void => {
    onChange(next ? { weekly: true, daily: true } : { weekly: value.weekly, daily: false });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="flex min-h-11 cursor-pointer items-center gap-3 font-mono text-ui text-ink-soft">
          <Checkbox
            checked={value.weekly}
            onCheckedChange={(next) => setWeekly(next === true)}
            aria-label="a weekly letter."
          >
            <CheckboxIndicator />
          </Checkbox>
          a weekly letter.
        </label>
      </div>
      <div className="flex flex-col gap-1">
        <label className="flex min-h-11 cursor-pointer items-center gap-3 font-mono text-ui text-ink-soft">
          <Checkbox
            checked={value.daily}
            onCheckedChange={(next) => setDaily(next === true)}
            aria-label="a daily line."
          >
            <CheckboxIndicator />
          </Checkbox>
          a daily line.
        </label>
      </div>
      <Text variant="meta" className="text-ink-faint">
        words from the desk. change anytime on your page.
      </Text>
    </div>
  );
}
