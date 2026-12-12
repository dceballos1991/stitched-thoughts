"use client";

// Simulator letters surface (plan 21 WP-S, ruling G6): preference
// toggles for the demo writer plus the fake "letters sent" outbox —
// what WP-C would have queued, derived by ./letters. Nothing here
// sends, navigates, or carries a real deep link; the action words
// in each fake letter are inert spans. Deleted with src/sim (D-43).
import { useClient, useStitched } from "@/data/provider";
import { localDate } from "@/domain/rules";
import type {
  EmailPreferences,
  LineCadence,
  LifecycleWindow,
} from "@/domain/types";
import {
  Button,
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
  Text,
  Toggle,
} from "@/ui";
import type { SimClient } from "./client";
import {
  SIM_LETTER_STREAM_LABELS,
  isSimPaused,
  simLettersFor,
  simPauseUntilDate,
  type SimLetter,
} from "./letters";
import type { ReactNode } from "react";

const STREAM_TOGGLES: Array<{
  key: "digest" | "invites" | "boundMonth" | "productNotes";
  label: string;
}> = [
  { key: "digest", label: "a thread you are in moved" },
  { key: "invites", label: "invited to add a stitch" },
  { key: "boundMonth", label: "your month, bound" },
  { key: "productNotes", label: "product notes" },
];

/** The real letter's one tap, shown inert: a span, never a link. */
const INERT_ACTIONS: Record<SimLetter["templateKey"], string | null> = {
  "line-letter": "continue it.",
  "thread-digest": "read it whole.",
  "invite-prompt": "add a stitch.",
  "onboarding-door": null,
  "onboarding-read": null,
  "return-touch": null,
  "bound-month": "open your month.",
  "product-note": null,
};

function LettersGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 max-sm:gap-0">
      <Text variant="micro" className="px-3">
        {title}
      </Text>
      {children}
    </div>
  );
}

export function SimLettersPanel() {
  const client = useClient() as SimClient;
  const state = useStitched((current) => current);
  const me = state.me;
  const signedIn = me !== null;
  const prefs: EmailPreferences = state.emailPreferences ?? {
    lineCadence: "off",
    lineWindow: null,
    digest: false,
    invites: false,
    boundMonth: false,
    productNotes: false,
    pausedUntil: null,
  };
  const today = localDate(state.now);
  const paused = isSimPaused(prefs, today);
  const letters = simLettersFor({
    prefs,
    notifications: state.notifications,
    dailyLineText: state.dailyLine?.text ?? null,
    keptDates: me?.keptDates ?? [],
    todaySpoolDay: today,
  });

  const apply = (next: EmailPreferences) => {
    void client.setEmailPreferences(next);
  };

  return (
    <LettersGroup title="letters">
      <Text variant="meta" className="px-3">
        fake outbox. nothing is sent from the simulator.
      </Text>
      <div className="flex flex-col gap-1 px-3">
        <Text variant="meta" as="span">
          today&apos;s line
        </Text>
        <SegmentedControl
          aria-label="today's line letters"
          value={prefs.lineCadence}
          disabled={!signedIn}
          onValueChange={(value) => {
            const lineCadence = value as LineCadence;
            apply({
              ...prefs,
              lineCadence,
              lineWindow: lineCadence === "off" ? null : prefs.lineWindow,
            });
          }}
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="off" casing="none">
            off
          </SegmentedControlItem>
          <SegmentedControlItem value="weekly" casing="none">
            weekly
          </SegmentedControlItem>
          <SegmentedControlItem value="daily" casing="none">
            daily
          </SegmentedControlItem>
        </SegmentedControl>
      </div>
      {prefs.lineCadence !== "off" ? (
        <div className="flex flex-col gap-1 px-3">
          <SegmentedControl
            aria-label="letter window"
            value={prefs.lineWindow ?? ""}
            disabled={!signedIn}
            onValueChange={(value) =>
              apply({ ...prefs, lineWindow: value as LifecycleWindow })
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
          {prefs.lineWindow === null ? (
            <Text variant="meta" as="span">
              choose morning or evening.
            </Text>
          ) : null}
        </div>
      ) : null}
      {STREAM_TOGGLES.map((stream) => (
        <div
          key={stream.key}
          className="flex min-h-8 w-full items-center justify-between gap-3 px-3"
        >
          <Text variant="meta" as="span">
            {stream.label}
          </Text>
          <Toggle
            pressed={prefs[stream.key]}
            disabled={!signedIn}
            onPressedChange={(pressed) => apply({ ...prefs, [stream.key]: pressed })}
            aria-label={stream.label}
            className="h-8 px-3"
          >
            {prefs[stream.key] ? "on" : "off"}
          </Toggle>
        </div>
      ))}
      <div className="flex flex-col gap-1 px-3">
        {paused ? (
          <Text variant="meta" as="span">
            paused until {prefs.pausedUntil}.
          </Text>
        ) : null}
        <Button
          variant="quiet"
          size="sm"
          disabled={!signedIn}
          onClick={() =>
            apply({
              ...prefs,
              pausedUntil: paused ? null : simPauseUntilDate(state.now),
            })
          }
          className="w-full justify-start"
        >
          <span className="mr-auto whitespace-nowrap text-left">
            {paused ? "resume letters" : "pause letters for a month"}
          </span>
        </Button>
      </div>
      <LettersGroup title="letters sent">
        {!signedIn ? (
          <Text variant="meta" className="px-3">
            sign in to change these. nothing is queued while signed out.
          </Text>
        ) : paused ? (
          <Text variant="meta" className="px-3">
            letters are paused. nothing is queued.
          </Text>
        ) : letters.length === 0 ? (
          <Text variant="meta" className="px-3">
            nothing queued yet. tick a stream above.
          </Text>
        ) : (
          <>
            <Text variant="meta" className="px-3">
              links in these letters do nothing here.
            </Text>
            {letters.map((letter) => {
              const action = INERT_ACTIONS[letter.templateKey];
              return (
                <div key={letter.id} className="flex flex-col gap-0.5 px-3">
                  <Text variant="meta" as="div" className="text-ink">
                    {letter.subject}
                  </Text>
                  <Text variant="meta" as="div">
                    {letter.bodyLine}
                  </Text>
                  {letter.detail !== null ? (
                    <Text variant="meta" as="div" className="text-ink-faint">
                      {letter.detail}
                    </Text>
                  ) : null}
                  <Text variant="meta" as="div" className="text-ink-faint">
                    {SIM_LETTER_STREAM_LABELS[letter.stream]} · queued for{" "}
                    {letter.scheduledLabel} · not sent
                  </Text>
                  {action !== null ? (
                    <Text
                      variant="meta"
                      as="span"
                      aria-disabled="true"
                      className="opacity-60"
                    >
                      {action}
                    </Text>
                  ) : null}
                </div>
              );
            })}
          </>
        )}
      </LettersGroup>
    </LettersGroup>
  );
}
