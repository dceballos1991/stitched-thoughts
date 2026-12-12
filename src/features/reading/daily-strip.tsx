"use client";

// The daily round on Open (daily line WP1), under the your-move lines and
// above the feed, in ruling order (T1): one "today" block, then the doors
// strip. The today block merges the seed strip and today's line into a
// single band — seed word and gloss on its first line (the seed strip, in
// seed-strip.tsx, unchanged in behaviour), then the line in serif italic,
// then "continue it, if you want." with its button. The seed keeps working
// exactly as before for writers who ignore the line (ruling T7), and a
// null line hides only the line part. At zero words left (signed in) the
// continue invitation gives way to the footer "no words left today."
// rather than a door that only apologises.
//
// The doors strip stays light (ruling T2): three compact rows, one thread
// per stretch from the domain's dailyDoors pick, first words clipped to
// one line beside a quiet stretch label, no card chrome heavier than the
// feed. Hidden when fewer than three doors are eligible — an empty room is
// never announced. Eligibility is stated per row in a quiet footer (the
// spool, or the thread's own reason in the composer's words); stitching a
// door ends it with my stitch, so the domain pick drops it and the next
// waiting thread refills the slot (WP0).
import { useMemo } from "react";
import Link from "next/link";
import { canAddStitch, dailyDoors, openBucket, wordsLeftToday } from "@/domain/rules";
import type { OpenBucket } from "@/domain/rules";
import type { Me, Thread } from "@/domain/types";
import { useStitched } from "@/data/provider";
import { NewThreadButton } from "@/features/compose";
import { STITCH_BLOCK_COPY } from "@/features/compose/controls";
import { SeedStrip } from "./seed-strip";

/** The stretch labels on door rows (ruling T2) — the one place a stretch is ever named. */
const STRETCH_LABELS: Record<OpenBucket, string> = {
  "just-opened": "just opened.",
  moving: "moving.",
  "nearly-knotted": "nearly knotted.",
};

/**
 * Today's line inside the today block: the line itself in serif italic,
 * then the invitation. The button is the ordinary new-thread entry point;
 * WP2 pins today's line as the thread's head through this same door
 * (`dailyLineId` in `openThread`), so one seam collects it here.
 */
function LinePart(): React.ReactNode {
  const state = useStitched((clientState) => clientState);
  const line = state.dailyLine ?? null;
  if (line === null || line.text.trim() === "") {
    return null;
  }
  const spoolSpent = state.me !== null && wordsLeftToday(state.me) === 0;
  return (
    <div data-daily-line="" className="flex flex-col gap-2">
      <p className="font-mono text-micro uppercase text-ink-faint">today&apos;s line</p>
      <p className="font-serif text-piece italic text-ink">{line.text}</p>
      {spoolSpent ? (
        <p className="font-mono text-ui text-ink-soft">no words left today.</p>
      ) : (
        <>
          <p className="font-mono text-ui text-ink-soft">continue it, if you want.</p>
          {/* Pull the quiet button to the column's text edge, like every
              other quiet action (the seed door does the same). */}
          <div className="-ml-4">
            <NewThreadButton variant="inline" />
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The one today block (ruling T1): the seed strip carrying the line under
 * its first line when there is a seed; a plain band with just the line
 * when there is not; nothing at all when neither is carried.
 */
function TodayBlock(): React.ReactNode {
  const state = useStitched((clientState) => clientState);
  const line = state.dailyLine ?? null;
  const hasLine = line !== null && line.text.trim() !== "";
  if (state.seed === "" && !hasLine) {
    return null;
  }
  if (state.seed === "") {
    return (
      <section data-today-block="" aria-label="today" className="border-b border-rule pb-6">
        <LinePart />
      </section>
    );
  }
  return (
    <div data-today-block="">
      <SeedStrip>
        <LinePart />
      </SeedStrip>
    </div>
  );
}

/**
 * One door row: the thread's opening words clipped to one line, the
 * stretch label at the right, and — when this hand cannot stitch there —
 * a quiet footer stating why, in words before any tap. Reading is always
 * free, so the row links regardless; a stitchable door (or a signed-out
 * reader, whom the thread page will ask to sign in) lands on the add hash, like
 * the feed cards' "add a stitch".
 */
function DoorRow({ thread, me }: { thread: Thread; me: Me | null }): React.ReactNode {
  const gate = canAddStitch(thread, me);
  const footer =
    !gate.ok && gate.reason === "no-words"
      ? "no words left today."
      : !gate.ok && (gate.reason === "twice-in-row" || gate.reason === "max-per-hand")
        ? STITCH_BLOCK_COPY[gate.reason]
        : null;
  const href =
    gate.ok || gate.reason === "signed-out"
      ? { pathname: `/t/${thread.id}`, hash: "add" }
      : `/t/${thread.id}`;
  const opening = thread.stitches[0];
  const lead = opening === undefined ? "" : opening.text.trim().replace(/\s+/gu, " ");
  return (
    <Link href={href} data-door-row="" className="block min-h-11 py-2">
      <span className="flex items-baseline justify-between gap-4">
        <span className="min-w-0 truncate font-serif text-ui text-ink sm:text-piece">{lead}</span>
        <span className="shrink-0 whitespace-nowrap font-mono text-meta text-ink-faint">
          {STRETCH_LABELS[openBucket(thread)]}
        </span>
      </span>
      {footer === null ? null : (
        <span className="mt-1 block font-mono text-meta text-ink-soft">{footer}</span>
      )}
    </Link>
  );
}

/**
 * Three doors (ruling T2): the domain's stable pick for the day, one
 * thread per stretch. Hidden under three — it never announces an empty
 * room. No counts, names, or reasons for a door's place are shown.
 */
export function DoorsStrip(): React.ReactNode {
  const state = useStitched((clientState) => clientState);
  const doors = useMemo(() => dailyDoors(state), [state]);
  if (doors.length < 3) {
    return null;
  }
  return (
    <section
      data-doors=""
      aria-label="three threads open today"
      className="border-b border-rule pt-4 pb-2"
    >
      <div className="flex flex-col divide-y divide-rule">
        {doors.map((thread) => (
          <DoorRow key={thread.id} thread={thread} me={state.me} />
        ))}
      </div>
    </section>
  );
}

/** The daily round on Open: the today block, then the doors strip (ruling T1 order). */
export function DailyStrip(): React.ReactNode {
  return (
    <>
      <TodayBlock />
      <DoorsStrip />
    </>
  );
}
