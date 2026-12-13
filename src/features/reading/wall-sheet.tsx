"use client";

// The reveal wall (daily line round, WP3): after a publish today, a quiet
// sheet offers other continuations of today's line — words only, at most
// six, in the client's stable per-viewer-per-day order (ruling T3). No
// bylines, times, counts or colours cross into the sheet; the words come
// from `getDailyWall` exactly as served and are never re-sorted here.
// Each card's words clamp to five lines (Opus taste round); tapping
// still opens the real thread, where signing appears as authored
// and stitching follows the normal rules. Report removes a card at once
// (and for this visit; the seam carries no wall-report state). The sheet
// never opens itself: the door lives on the thread, after the share slip.
// Sounds: the dialog's own sheet.open / sheet.close only — the wall is
// otherwise silent, like search (docs/SOUND.md, plan ruling T6).
import { useEffect, useState } from "react";
import { DAILY_WALL_MAX } from "@/domain/rules";
import type { DailyWallCard } from "@/domain/types";
import { errorCode } from "@/data/errors";
import { useClient, useStitched } from "@/data/provider";
import {
  Button,
  IntentLink,
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogTitle,
  ResponsiveDialogTrigger,
  Text,
  useToast,
} from "@/ui";
import { errorToastCopy } from "./format";

export const WALL_DOOR_COPY = "see other lines from today.";
export const WALL_EMPTY_COPY = "few lines so far.";

export function WallSheet({
  lineId,
  headText = null,
}: {
  /** today's line id (ruling: yesterday's wall does not exist) */
  lineId: string;
  /** today's line words, for context above the sample; null hides it */
  headText?: string | null;
}): React.ReactNode {
  const client = useClient();
  const toast = useToast();
  const threads = useStitched((state) => state.threads);
  const [open, setOpen] = useState(false);
  /* The dialog tree mounts on first intent (perf-nav F8): until the
     door is pressed the trigger stands alone, and a reader who never
     opens the wall never pays for its sheet. */
  const [everOpened, setEverOpened] = useState(false);
  /* Each opening is one fetch cycle; its result lands keyed by cycle, so
     a stale answer can never pose as the current sample (null result, or
     a result from an older cycle, still reads as loading). */
  const [cycle, setCycle] = useState(0);
  const [result, setResult] = useState<{ cycle: number; cards: DailyWallCard[] } | null>(null);
  /* Cards reported this visit stay removed across reopen (the seam has
     no wall-report state, so the removal rests here). */
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [reportingId, setReportingId] = useState<string | null>(null);
  const fetchWall = client.getDailyWall;

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setEverOpened(true);
      setCycle((current) => current + 1);
    }
  };

  useEffect(() => {
    if (cycle === 0 || fetchWall === undefined) {
      return;
    }
    let cancelled = false;
    fetchWall
      .call(client, lineId)
      .then((served) => {
        if (!cancelled) {
          /* At most six (ruling T3), defensively: the client caps its
             sample, and the sheet never shows more than that. */
          setResult({ cycle, cards: served.slice(0, DAILY_WALL_MAX) });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setResult({ cycle, cards: [] });
          toast(errorToastCopy(error));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [cycle, fetchWall, client, lineId, toast]);

  /* A client without the wall seam has no wall: no door at all. */
  if (fetchWall === undefined) {
    return null;
  }

  const loaded = result !== null && result.cycle === cycle ? result.cards : null;
  const shown =
    loaded === null ? null : loaded.filter((card) => !removedIds.includes(card.threadId));

  async function reportCard(card: DailyWallCard): Promise<void> {
    /* The wall projection carries no stitch id (that is the anonymity
       point), so the opening stitch is found in the reader's own
       snapshot by thread id — the id itself is acted on, never shown. */
    const opening = threads.find((thread) => thread.id === card.threadId)?.stitches[0];
    if (opening === undefined) {
      setRemovedIds((current) => [...current, card.threadId]);
      return;
    }
    setReportingId(card.threadId);
    try {
      await client.report(opening.id);
      setRemovedIds((current) => [...current, card.threadId]);
      toast("reported.");
    } catch (error) {
      if (errorCode(error) === "not-allowed") {
        /* Already reported (the note's duplicate): the card still goes. */
        setRemovedIds((current) => [...current, card.threadId]);
        toast("already reported.");
      } else {
        toast(errorToastCopy(error));
      }
    } finally {
      setReportingId(null);
    }
  }

  if (!everOpened) {
    return (
      <Button
        type="button"
        variant="muted"
        glyph="arrow-right"
        className="min-h-11 justify-start px-0"
        aria-haspopup="dialog"
        aria-expanded={false}
        onClick={() => handleOpenChange(true)}
      >
        {WALL_DOOR_COPY}
      </Button>
    );
  }

  return (
    <ResponsiveDialog open={open} onOpenChange={handleOpenChange}>
      <ResponsiveDialogTrigger variant="muted" glyph="arrow-right" className="min-h-11 justify-start px-0">
        {WALL_DOOR_COPY}
      </ResponsiveDialogTrigger>
      <ResponsiveDialogContent>
        <ResponsiveDialogTitle>other lines from today.</ResponsiveDialogTitle>
        <ResponsiveDialogDescription>
          tap a line to open its thread.
        </ResponsiveDialogDescription>
        {headText !== null && headText !== "" ? (
          <div data-wall-head="" className="flex flex-col gap-1">
            <Text variant="micro" className="text-ink-faint">
              today&apos;s line.
            </Text>
            <p className="font-serif text-piece italic wrap-anywhere text-ink-soft">{headText}</p>
          </div>
        ) : null}
        {shown === null ? (
          <p aria-live="polite" className="font-mono text-ui text-ink-soft">
            loading.
          </p>
        ) : shown.length === 0 ? (
          <p data-wall-empty="" className="font-mono text-ui text-ink-soft">
            {WALL_EMPTY_COPY}
          </p>
        ) : (
          <ul data-daily-wall="" className="flex max-h-96 flex-col divide-y divide-rule overflow-y-auto">
            {shown.map((card) => (
              <li key={card.threadId} className="flex items-start gap-3 py-3">
                <IntentLink
                  href={{ pathname: `/t/${card.threadId}`, hash: "add" }}
                  onClick={() => setOpen(false)}
                  aria-label={`open this thread: ${card.text}`}
                  className="line-clamp-5 min-w-0 flex-1 font-serif text-piece wrap-anywhere text-ink underline-offset-4 decoration-rule-strong transition-colors duration-quick ease-ink hover:underline active:text-ink pointer-coarse:-my-2 pointer-coarse:py-2"
                >
                  {card.text}
                </IntentLink>
                <Button
                  type="button"
                  variant="muted"
                  size="sm"
                  aria-label="report this line"
                  className="shrink-0 px-0 pointer-coarse:min-h-11"
                  disabled={reportingId === card.threadId}
                  onClick={() => void reportCard(card)}
                >
                  report
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center justify-end">
          <ResponsiveDialogClose variant="muted" glyph="x">close</ResponsiveDialogClose>
        </div>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
