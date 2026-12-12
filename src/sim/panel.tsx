"use client";

// Simulator controls. Fake on purpose: dashed borders and a micro label keep
// this apart from product UI. Deleted with src/sim one day.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useClient, useStitched } from "@/data/provider";
import { localDate } from "@/domain/rules";
import { Button, Separator, Sheet, Text, Toggle } from "@/ui";
import type { SimClient } from "./client";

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
          ? "w-full justify-start text-danger hover:text-danger"
          : "w-full justify-start"
      }
    >
      <span className="mr-auto whitespace-nowrap text-left">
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
        <span className="shrink-0 whitespace-nowrap text-micro tracking-normal text-ink-faint no-underline">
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

  return (
    <div className="fixed bottom-3 left-3 z-50 flex flex-col items-start gap-2 pb-3 sm:bottom-4 sm:left-4 sm:pb-0">
      {open ? (
        <Sheet float className="w-80 border-dashed p-4 sm:w-96 max-sm:p-3">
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
              {me !== null ? (
                <Text variant="meta">signed in as {me.penName}</Text>
              ) : (
                <Text variant="meta">signed out</Text>
              )}
            </div>
            <Separator />
            <PanelGroup title="identity">
              {me === null ? (
                <PanelButton
                  label="sign in as a random pen name"
                  onClick={() => client.signInRandom()}
                />
              ) : (
                <PanelButton label="sign out" onClick={() => client.signOut()} />
              )}
              <PanelButton
                label="give me a writing history"
                shortLabel="a writing history"
                disabled={me === null}
                hint={signInHint}
                onClick={() => client.giveWritingHistory()}
              />
              <PanelButton
                label="refill my spool"
                disabled={me === null}
                hint={signInHint}
                onClick={() => client.refillSpool()}
              />
              <PanelButton
                label="clear my hand mark"
                disabled={me === null}
                hint={signInHint}
                onClick={() => client.setHandMark(null)}
              />
            </PanelGroup>
            <Separator />
            <PanelGroup title="world">
              <PanelButton
                label="someone stitches my thread"
                shortLabel="someone stitches"
                disabled={me === null}
                hint={signInHint}
                onClick={() => client.stitchLatestMineNow()}
              />
              <PanelButton
                label="someone stitches a thread i opened"
                shortLabel="someone stitches (opened)"
                disabled={me === null}
                hint={signInHint}
                onClick={() => client.stitchOpenedThreadNow()}
              />
              <PanelButton
                label="someone invites me to a thread"
                shortLabel="someone invites me"
                disabled={me === null}
                hint={signInHint}
                onClick={() => client.inviteMeNow()}
              />
              <PanelButton
                label="a new thread arrives"
                onClick={() => client.newThreadArrivesNow()}
              />
              <PanelButton
                label="knot a thread I am in"
                disabled={me === null}
                hint={signInHint}
                onClick={() => client.knotRandomOpenThreadImIn()}
              />
            </PanelGroup>
            <Separator />
            <PanelGroup title="time">
              <PanelButton
                label="skip to tomorrow"
                onClick={() => client.skipToTomorrow()}
              />
              <PanelButton
                label="skip a day without writing"
                onClick={() => client.skipDayWithoutWriting()}
              />
            </PanelGroup>
            <Separator />
            <PanelGroup title="settings">
              <div className="flex min-h-8 w-full items-center justify-between gap-3 px-3">
                <Text variant="meta">auto activity</Text>
                <Toggle
                  pressed={autoOn}
                  onPressedChange={(pressed) => client.setAutoActivity(pressed)}
                  aria-label="auto activity"
                  className="h-8 px-3"
                >
                  {autoOn ? "on" : "off"}
                </Toggle>
              </div>
              <PanelButton
                label="reset all simulator data"
                danger
                onClick={() => client.reset()}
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
        onClick={() => setOpen((value) => !value)}
        className={`border-dashed shadow-sheet max-sm:px-2 max-sm:transition-opacity max-sm:duration-calm max-sm:hover:opacity-100 max-sm:focus-visible:opacity-100 ${
          open ? "max-sm:opacity-100" : "max-sm:opacity-50"
        }`}
      >
        <Text variant="micro" as="span" className="hidden sm:inline">
          simulator
        </Text>
        <Text variant="micro" as="span" className="sm:hidden">
          sim
        </Text>
      </Button>
    </div>
  );
}
