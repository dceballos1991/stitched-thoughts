"use client";

// The claim-screen letters offer (plan 21 WP-D, G1): separate,
// unticked choices at pen-name claim, never bundled with the terms
// or the 16+ attestation, and never preselected. Ticking the line
// letter takes the weekly ticked default with no window chosen —
// the writer picks morning or evening, or the save drops the line
// (claimPreferencesToSave). Controlled and pure: the claim screen
// owns the value, and the integrator's hook saves it after a
// successful claim (see the WP-D build note for the exact lines).
import type { ReactNode } from "react";
import type {
  EmailPreferences,
  LifecycleWindow,
  LineCadence,
} from "@/domain/types";
import {
  Checkbox,
  CheckboxIndicator,
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
  Text,
} from "@/ui";
import { lineWindowMissing } from "./prefs";

function OfferRow({
  label,
  description,
  checked,
  onChecked,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChecked: (next: boolean) => void;
}): ReactNode {
  return (
    <div className="flex flex-col gap-1">
      <label className="flex min-h-11 cursor-pointer items-center gap-3 font-mono text-ui text-ink-soft">
        <Checkbox
          checked={checked}
          onCheckedChange={(next) => onChecked(next === true)}
          aria-label={label}
        >
          <CheckboxIndicator />
        </Checkbox>
        {label}
      </label>
      <Text variant="meta" className="text-ink-faint">
        {description}
      </Text>
    </div>
  );
}

export function ClaimLettersOffer({
  value,
  onChange,
}: {
  value: EmailPreferences;
  onChange: (prefs: EmailPreferences) => void;
}): ReactNode {
  const patch = (next: Partial<EmailPreferences>): void => {
    onChange({ ...value, ...next });
  };
  const lineOn = value.lineCadence !== "off";

  return (
    <div className="flex flex-col gap-3">
      <span className="font-mono text-meta text-ink-soft">letters, if you like.</span>
      <OfferRow
        label="today's line letter."
        description="today's line in your inbox, weekly unless you choose daily. unticked means nothing sends."
        checked={lineOn}
        onChecked={(next) =>
          patch(
            next
              ? { lineCadence: "weekly" }
              : { lineCadence: "off", lineWindow: null },
          )
        }
      />
      {lineOn ? (
        <div className="flex flex-col gap-2">
          <SegmentedControl
            aria-label="today's line cadence."
            value={value.lineCadence}
            onValueChange={(next) => patch({ lineCadence: next as LineCadence })}
          >
            <SegmentedControlIndicator />
            <SegmentedControlItem value="weekly" casing="none">
              weekly
            </SegmentedControlItem>
            <SegmentedControlItem value="daily" casing="none">
              daily
            </SegmentedControlItem>
          </SegmentedControl>
          <SegmentedControl
            aria-label="today's line window."
            value={value.lineWindow ?? undefined}
            onValueChange={(next) =>
              patch({ lineWindow: next as LifecycleWindow })
            }
          >
            <SegmentedControlIndicator />
            <SegmentedControlItem value="morning" casing="none">
              morning
            </SegmentedControlItem>
            <SegmentedControlItem value="evening" casing="none">
              evening
            </SegmentedControlItem>
          </SegmentedControl>
          {lineWindowMissing(value) ? (
            <Text variant="meta" className="text-ink-soft">
              choose morning or evening. until you do, no line letter saves.
            </Text>
          ) : null}
        </div>
      ) : null}
      <OfferRow
        label="a thread you are in moved."
        description="at most one letter a day. no words from the thread ride along."
        checked={value.digest}
        onChecked={(next) => patch({ digest: next })}
      />
      <Text variant="meta" className="text-ink-faint">
        you can change every tick on your page, any time.
      </Text>
    </div>
  );
}
