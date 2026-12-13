"use client";

// The letters preference centre (plan 21 WP-D, D-54): one plain
// section for /me holding every lifecycle stream behind its own
// choice (unticked by default, except a weekly letter ticked at
// signup under G1 as amended 2026-12-12) — today's line (cadence and window),
// the thread-moved digest, invite prompts, the bound month, product
// notes — plus a month of pause that never withdraws consent. All
// state rides the client seam (get/setEmailPreferences); the server
// diffs streams through the consent ledger, so a save here is
// withdrawable just as fully from a footer link or one-click.
// Self-contained in src/features/letters (WP-D build note): the
// integrator mounts <LetterPreferences /> on /me in one line.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useClient } from "@/data/provider";
import { errorCode } from "@/data/errors";
import { DEFAULT_EMAIL_PREFERENCES } from "@/domain/rules";
import type {
  EmailPreferences,
  LifecycleWindow,
  LineCadence,
} from "@/domain/types";
import {
  Button,
  Checkbox,
  CheckboxIndicator,
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
  Text,
  useToast,
} from "@/ui";
import {
  isPausedOn,
  lineWindowMissing,
  localDateIso,
  pauseForAMonth,
  sameEmailPreferences,
} from "./prefs";

export type LetterPreferencesProps = {
  /** Skip the seam read and start from these preferences. */
  initial?: EmailPreferences;
  /** Seam overrides (tests, host wiring). Both or neither. */
  load?: () => Promise<EmailPreferences>;
  save?: (prefs: EmailPreferences) => Promise<void>;
};

const CADENCES: { value: LineCadence; label: string }[] = [
  { value: "off", label: "off" },
  { value: "weekly", label: "weekly" },
  { value: "daily", label: "daily" },
];

const WINDOWS: { value: LifecycleWindow; label: string }[] = [
  { value: "morning", label: "morning" },
  { value: "evening", label: "evening" },
];

function StreamRow({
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

function PreferencesForm({
  initial,
  load,
  save,
}: {
  initial?: EmailPreferences;
  load: () => Promise<EmailPreferences>;
  save: (prefs: EmailPreferences) => Promise<void>;
}): ReactNode {
  const toast = useToast();
  const [saved, setSaved] = useState<EmailPreferences | null>(
    initial ? { ...initial } : null,
  );
  const [draft, setDraft] = useState<EmailPreferences | null>(
    initial ? { ...initial } : null,
  );
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [today] = useState(() => localDateIso(new Date()));

  useEffect(() => {
    if (initial) {
      return;
    }
    let live = true;
    void load()
      .then((prefs) => {
        if (live) {
          setSaved({ ...prefs });
          setDraft({ ...prefs });
          setLoadFailed(false);
        }
      })
      .catch(() => {
        if (live) {
          setLoadFailed(true);
        }
      });
    return () => {
      live = false;
    };
  }, [initial, load, attempt]);

  const patch = useCallback((next: Partial<EmailPreferences>): void => {
    setDraft((prev) => (prev === null ? prev : { ...prev, ...next }));
  }, []);

  const saveDraft = async (): Promise<void> => {
    if (draft === null) {
      return;
    }
    setBusy(true);
    try {
      await save(draft);
      setSaved({ ...draft });
      toast("your letters are saved.");
    } catch (error) {
      const code = errorCode(error);
      toast(
        code === "signed-out" || code === "not-allowed"
          ? "sign in again to save your letters."
          : code === "rate-limited"
            ? "too many tries. wait a moment and try again."
            : "something went wrong. try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  if (draft === null || saved === null) {
    return (
      <section className="flex flex-col gap-6 border-t border-rule pt-8">
        <Text as="h2" variant="micro">
          letters.
        </Text>
        {loadFailed ? (
          <div className="flex flex-col items-start gap-3">
            <Text variant="meta" className="text-ink-soft">
              your letters could not load. try again in a moment.
            </Text>
            <Button
              type="button"
              variant="quiet"
              size="sm"
              onClick={() => setAttempt((n) => n + 1)}
            >
              try again
            </Button>
          </div>
        ) : (
          <Text variant="meta" className="text-ink-soft">
            loading your letters.
          </Text>
        )}
      </section>
    );
  }

  const dirty = !sameEmailPreferences(draft, saved);
  const needsWindow = lineWindowMissing(draft);
  const paused = isPausedOn(draft, today);

  return (
    <section className="flex flex-col gap-6 border-t border-rule pt-8">
      <Text as="h2" variant="micro">
        letters.
      </Text>
      <Text variant="meta" className="text-ink-soft">
        letters reach your inbox only where you tick them here. if you left
        the weekly letter ticked when you joined, it is ticked here too. no
        letter quotes a stitch — the line letter carries today&apos;s line
        only.
      </Text>

      <div className="flex flex-col gap-3">
        <StreamRow
          label="today's line letter."
          description="today's line, in your inbox. weekly is the gentle default; daily is one tap more."
          checked={draft.lineCadence !== "off"}
          onChecked={(next) =>
            patch(
              next
                ? { lineCadence: "weekly" }
                : { lineCadence: "off", lineWindow: null },
            )
          }
        />
        <SegmentedControl
          aria-label="today's line cadence."
          value={draft.lineCadence}
          onValueChange={(next) => {
            const cadence = next as LineCadence;
            patch(
              cadence === "off"
                ? { lineCadence: cadence, lineWindow: null }
                : { lineCadence: cadence },
            );
          }}
        >
          <SegmentedControlIndicator />
          {CADENCES.map((option) => (
            <SegmentedControlItem
              key={option.value}
              value={option.value}
              casing="none"
            >
              {option.label}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
        {draft.lineCadence !== "off" ? (
          <div className="flex flex-col gap-2">
            <SegmentedControl
              aria-label="today's line window."
              value={draft.lineWindow ?? undefined}
              onValueChange={(next) =>
                patch({ lineWindow: next as LifecycleWindow })
              }
            >
              <SegmentedControlIndicator />
              {WINDOWS.map((option) => (
                <SegmentedControlItem
                  key={option.value}
                  value={option.value}
                  casing="none"
                >
                  {option.label}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
            <Text variant="meta" className="text-ink-faint">
              in the timezone on your page, even when you travel. nothing
              sends between 21:00 and 07:00.
            </Text>
            {needsWindow ? (
              <Text variant="meta" className="text-ink-soft">
                choose morning or evening to save the line letter.
              </Text>
            ) : null}
          </div>
        ) : null}
      </div>

      <StreamRow
        label="a thread you are in moved."
        description="at most one letter a day, carrying the memory of your bell since you last read. no words from the thread ride along."
        checked={draft.digest}
        onChecked={(next) => patch({ digest: next })}
      />
      <StreamRow
        label="you were invited to add a stitch."
        description="one quiet prompt, two days after an invite you have not opened. never repeated."
        checked={draft.invites}
        onChecked={(next) => patch({ invites: next })}
      />
      <StreamRow
        label="your month, bound."
        description="at month end, a link to your page. nothing is attached."
        checked={draft.boundMonth}
        onChecked={(next) => patch({ boundMonth: next })}
      />
      <StreamRow
        label="product notes."
        description="rare and plain, when something material changes. at most quarterly."
        checked={draft.productNotes}
        onChecked={(next) => patch({ productNotes: next })}
      />

      <div className="flex flex-col gap-3">
        <Text variant="meta" className="text-ink-soft">
          {paused
            ? `letters are paused until ${draft.pausedUntil}. pausing is not withdrawing consent — your ticks stay as they are.`
            : "resting letters does not withdraw consent. your ticks stay as they are."}
        </Text>
        <div>
          {paused ? (
            <Button
              type="button"
              variant="quiet"
              size="sm"
              onClick={() => patch({ pausedUntil: null })}
            >
              resume letters
            </Button>
          ) : (
            <Button
              type="button"
              variant="quiet"
              size="sm"
              onClick={() => patch({ pausedUntil: pauseForAMonth(new Date()) })}
            >
              pause for a month
            </Button>
          )}
        </div>
      </div>

      <Text variant="meta" className="text-ink-faint">
        withdrawing is just as easy: untick here, use the link in any
        letter&apos;s footer, or the one-click unsubscribe in your inbox.
        none of them asks you to sign in.
      </Text>

      <div>
        <Button
          type="button"
          variant="primary"
          disabled={busy || !dirty || needsWindow}
          onClick={() => void saveDraft()}
        >
          save letters
        </Button>
      </div>
    </section>
  );
}

function PreferencesViaClient(
  props: LetterPreferencesProps,
): ReactNode {
  const client = useClient();
  const load = useCallback(async (): Promise<EmailPreferences> => {
    if (typeof client.getEmailPreferences !== "function") {
      return { ...DEFAULT_EMAIL_PREFERENCES };
    }
    return client.getEmailPreferences();
  }, [client]);
  const save = useCallback(
    async (prefs: EmailPreferences): Promise<void> => {
      if (typeof client.setEmailPreferences !== "function") {
        throw new Error("not-allowed");
      }
      await client.setEmailPreferences(prefs);
    },
    [client],
  );
  return <PreferencesForm initial={props.initial} load={load} save={save} />;
}

/**
 * The /me letters section. Mount inside the signed-in branch of
 * /me (the integrator's one line, see the WP-D build note); with no
 * injected load/save it rides the client seam, so the simulator
 * shows the same centre over its in-memory stub.
 */
export function LetterPreferences(
  props: LetterPreferencesProps = {},
): ReactNode {
  if (props.load && props.save) {
    return (
      <PreferencesForm initial={props.initial} load={props.load} save={props.save} />
    );
  }
  return <PreferencesViaClient {...props} />;
}
