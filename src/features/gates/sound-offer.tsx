"use client";

/*
  SoundOffer (Gate S, D-18): the one-time "the desk has sounds" offer.
  It renders only when this account's sound key is still unset (no
  explicit choice persisted under the per-account key) and the writer
  has published ever — any kept date, not today (E45). Dismissing
  persists off under the account key, so the offer never repeats for
  that account; accepting enters sounds mode. Signed-out readers and
  writers who have never published see nothing.
*/
import { useCallback } from "react";
import { useStitched } from "@/data/provider";
import { Button, useSoundOptional } from "@/ui";

export const SOUND_OFFER_COPY = "the desk has sounds. turn them on?";

export function useSoundOffer(): {
  shouldOffer: boolean;
  accept: () => void;
  dismiss: () => void;
} {
  const me = useStitched((state) => state.me);
  const sound = useSoundOptional();
  const shouldOffer =
    me !== null &&
    me.keptDates.length > 0 &&
    sound !== null &&
    sound.storageKey != null &&
    sound.hasExplicitSetting === false;

  const accept = useCallback(() => {
    sound?.setSetting("sounds");
  }, [sound]);

  const dismiss = useCallback(() => {
    sound?.setSetting("off");
  }, [sound]);

  return { shouldOffer, accept, dismiss };
}

export function SoundOffer({
  onAccept,
  onDismiss,
}: {
  onAccept?: () => void;
  onDismiss?: () => void;
}) {
  const { shouldOffer, accept, dismiss } = useSoundOffer();
  if (!shouldOffer) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="font-mono text-ui text-ink-soft">{SOUND_OFFER_COPY}</span>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        glyph="check"
        onClick={() => {
          accept();
          onAccept?.();
        }}
      >
        turn them on
      </Button>
      <Button
        type="button"
        variant="muted"
        size="sm"
        glyph="x"
        onClick={() => {
          dismiss();
          onDismiss?.();
        }}
      >
        not now
      </Button>
    </div>
  );
}
