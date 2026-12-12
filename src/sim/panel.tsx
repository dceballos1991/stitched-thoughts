"use client";

// Simulator controls. Fake on purpose: dashed borders and a micro label keep
// this apart from product UI. Deleted with src/sim one day.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useClient, useStitched } from "@/data/provider";
import { localDate } from "@/domain/rules";
import { Button, Separator, Sheet, Text, Toggle } from "@/ui";
import type { SimClient } from "./client";
import { SimLettersPanel } from "./outbox-panel";

type PanelButtonProps = {
  label: string;
  /** Shorter label for narrow screens, where label + hint must stay one line. */
  shortLabel?: string;
  /** Why the action is unavailable, shown at the right of the same row. */
  hint?: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
};

function PanelButton({
  label,
  shortLabel,
  hint,
  disabled = false,
  danger = false,
  onClick,
}: PanelButtonProps) {
  return (
    <Button
      variant="quiet"
      size="sm"
      disabled={disabled}
      onClick={onClick}
      className={
        danger
          ? "w-full justify-start text-danger hover:text-danger max-sm:h-auto max-sm:flex-col max-sm:items-start max-sm:py-2"
          : "w-full justify-start max-sm:h-auto max-sm:flex-col max-sm:items-start max-sm:py-2"
      }
    >
      <span className="mr-auto whitespace-normal text-left sm:whitespace-nowrap">
        {shortLabel ? (
          <>
            <span className="hidden sm:inline">{label}</span>
            <span className="sm:hidden">{shortLabel}</span>
          </>
        ) : (
          label
        )}
      </span>
      {hint ? (
        <span className="shrink-0 whitespace-normal text-micro tracking-normal text-ink-faint no-underline sm:whitespace-nowrap">
          {hint}
        </span>
      ) : null}
    </Button>
  );
}

function PanelGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 max-sm:gap-0">
      <Text variant="micro" className="px-3">
        {title}
      </Text>
      {children}
    </div>
  );
}

export function SimPanel() {
  const client = useClient() as SimClient;
  const [open, setOpen] = useState(false);
  /* flows#9: why the last world button could not act, shown in the panel. */
  const [hint, setHint] = useState<string | null>(null);
  const runBoolean =
    (act: () => boolean, why: string) =>
    () =>
      setHint(act() ? null : why);
  const runVoid =
    (act: () => void) =>
    () => {
      act();
      setHint(null);
    };
  const state = useStitched((current) => current);
  const me = state.me;
  const autoOn = client.isAutoActivityOn();
  const signInHint = me === null ? "sign in first" : undefined;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);

  // Opening moves focus into the panel; Escape closes and returns it (a11y#29).
  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  /*
   * flows#10: the toggle owns the bottom-left corner; the panel is
   * anchored above it (bottom-full) and can never overlap its hit
   * area, and the toggle stacks above the panel. The reset button is
   * named "reset all data" so no other button's name contains
   * "simulator": a loose role query for the toggle stays unambiguous.
   */
  return (
    <div className="fixed bottom-6 left-3 z-50 sm:bottom-4 sm:left-4">
      <div className="relative">
        {open ? (
          <Sheet
            float
            className="absolute bottom-full left-0 mb-2 max-h-96 w-72 overflow-y-auto border-dashed p-4 sm:max-h-dvh sm:w-96 max-sm:p-3"
          >
          <div
            ref={panelRef}
            role="dialog"
            aria-label="simulator"
            id="simulator-panel"
            tabIndex={-1}
            className="flex flex-col gap-3 outline-none max-sm:gap-2"
          >
            <div className="flex flex-col gap-1">
              <Text variant="micro">simulator</Text>
              <Text variant="meta">
                {localDate(state.now)} · seed {state.seed}
              </Text>
              <Text variant="meta">
                fake moderation on: mash, spam and legal tripwires refuse or hold stitches
              </Text>
              {me !== null ? (
                <Text variant="meta">signed in as {me.penName}</Text>
              ) : (
                <Text variant="meta">signed out</Text>
              )}
              {hint !== null ? (
                <Text variant="meta" role="status">
                  {hint}
                </Text>
              ) : null}
            </div>
            <Separator />
            <PanelGroup title="identity">
              {me === null ? (
                <PanelButton
                  label="sign in as a random pen name"
                  onClick={runVoid(() => client.signInRandom())}
                />
              ) : (
                <PanelButton label="sign out" onClick={runVoid(() => client.signOut())} />
              )}
              <PanelButton
                label="give me a writing history"
                shortLabel="a writing history"
                disabled={me === null}
                hint={signInHint}
                onClick={runVoid(() => client.giveWritingHistory())}
              />
              <PanelButton
                label="refill my spool"
                disabled={me === null}
                hint={signInHint}
                onClick={runVoid(() => client.refillSpool())}
              />
              <PanelButton
                label="clear my hand mark"
                disabled={me === null}
                hint={signInHint}
                onClick={runVoid(() => void client.setHandMark(null))}
              />
            </PanelGroup>
            <Separator />
            <PanelGroup title="world">
              <PanelButton
                label="someone stitches my thread"
                shortLabel="someone stitches"
                disabled={me === null}
                hint={signInHint}
                onClick={runBoolean(
                  () => client.stitchLatestMineNow(),
                  "no open thread of mine to stitch.",
                )}
              />
              <PanelButton
                label="someone stitches a thread i opened"
                shortLabel="someone stitches (opened)"
                disabled={me === null}
                hint={signInHint}
                onClick={runBoolean(
                  () => client.stitchOpenedThreadNow(),
                  "no thread it can stitch.",
                )}
              />
              <PanelButton
                label="someone invites me to a thread"
                shortLabel="someone invites me"
                disabled={me === null}
                hint={signInHint}
                onClick={runBoolean(
                  () => client.inviteMeNow(),
                  "no one it can invite from.",
                )}
              />
              <PanelButton
                label="a new thread arrives"
                onClick={runBoolean(
                  () => client.newThreadArrivesNow(),
                  "no new thread arrived.",
                )}
              />
              <PanelButton
                label="knot a thread I am in"
                disabled={me === null}
                hint={signInHint}
                onClick={runBoolean(
                  () => client.knotRandomOpenThreadImIn(),
                  "no open thread of mine to knot.",
                )}
              />
            </PanelGroup>
            <Separator />
            <PanelGroup title="strands">
              <PanelButton
                label="someone stitches while i write"
                shortLabel="stitches while i write"
                onClick={runBoolean(
                  () => client.stitchWhileIWriteNow(),
                  "no thread to stitch.",
                )}
              />
            </PanelGroup>
            <Separator />
            <SimLettersPanel />
            <Separator />
            <PanelGroup title="time">
              <PanelButton
                label="skip to tomorrow"
                onClick={runVoid(() => client.skipToTomorrow())}
              />
              <PanelButton
                label="skip a day without writing"
                onClick={runVoid(() => client.skipDayWithoutWriting())}
              />
            </PanelGroup>
            <Separator />
            <PanelGroup title="settings">
              <div className="flex min-h-8 w-full items-center justify-between gap-3 px-3">
                <Text variant="meta">auto activity</Text>
                <Toggle
                  pressed={autoOn}
                  onPressedChange={(pressed) => {
                    client.setAutoActivity(pressed);
                    setHint(null);
                  }}
                  aria-label="auto activity"
                  className="h-8 px-3"
                >
                  {autoOn ? "on" : "off"}
                </Toggle>
              </div>
              <PanelButton
                label="reset all data"
                danger
                onClick={runVoid(() => client.reset())}
              />
            </PanelGroup>
            </div>
          </Sheet>
        ) : null}
        <Button
          ref={toggleRef}
          variant="secondary"
          size="sm"
          aria-label="simulator"
          aria-expanded={open}
          aria-controls="simulator-panel"
          onClick={() => {
            setOpen((value) => !value);
            setHint(null);
          }}
          className="relative z-10 border-dashed bg-paper-raised shadow-sheet max-sm:px-2"
        >
          <Text variant="micro" as="span" className="hidden sm:inline">
            simulator
          </Text>
          <Text variant="micro" as="span" className="sm:hidden">
            sim
          </Text>
        </Button>
      </div>
    </div>
  );
}
