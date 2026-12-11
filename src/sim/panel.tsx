"use client";

// Simulator controls. Fake on purpose: dashed borders and a micro label keep
// this apart from product UI. Deleted with src/sim one day.
import { useState } from "react";
import { useClient, useStitched } from "@/data/provider";
import { localDate } from "@/domain/rules";
import { Button, Separator, Sheet, Text, Toggle } from "@/ui";
import type { SimClient } from "./client";

type PanelButtonProps = {
  label: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
};

function PanelButton({ label, disabled = false, danger = false, onClick }: PanelButtonProps) {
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
      {label}
    </Button>
  );
}

export function SimPanel() {
  const client = useClient() as SimClient;
  const [open, setOpen] = useState(false);
  const state = useStitched((current) => current);
  const me = state.me;
  const autoOn = client.isAutoActivityOn();

  return (
    <div className="fixed bottom-4 left-4 z-50 flex flex-col items-start gap-2">
      {open ? (
        <Sheet float className="w-72 border-dashed p-4">
          <div className="flex flex-col gap-3">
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
            <div className="flex flex-col gap-1">
              {me === null ? (
                <PanelButton
                  label="sign in as a random pen name"
                  onClick={() => client.signInRandom()}
                />
              ) : (
                <PanelButton label="sign out" onClick={() => client.signOut()} />
              )}
              <PanelButton
                label="someone stitches my latest thread"
                disabled={me === null}
                onClick={() => client.stitchLatestMineNow()}
              />
              <PanelButton
                label="a new thread arrives"
                onClick={() => client.newThreadArrivesNow()}
              />
              <PanelButton
                label="knot a random open thread with my stitch"
                disabled={me === null}
                onClick={() => client.knotRandomOpenThreadImIn()}
              />
              <PanelButton
                label="give me a writing history"
                disabled={me === null}
                onClick={() => client.giveWritingHistory()}
              />
            </div>
            <Separator />
            <div className="flex flex-col gap-1">
              <PanelButton
                label="skip to tomorrow"
                onClick={() => client.skipToTomorrow()}
              />
              <PanelButton
                label="skip a day without writing"
                onClick={() => client.skipDayWithoutWriting()}
              />
              <PanelButton
                label="refill my spool"
                disabled={me === null}
                onClick={() => client.refillSpool()}
              />
            </div>
            <Separator />
            <div className="flex items-center justify-between gap-3">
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
          </div>
        </Sheet>
      ) : null}
      <Button
        variant="secondary"
        size="sm"
        className="border-dashed shadow-sheet"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Text variant="micro" as="span">
          simulator
        </Text>
      </Button>
    </div>
  );
}
