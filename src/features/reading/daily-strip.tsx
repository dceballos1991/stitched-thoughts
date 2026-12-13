"use client";

// The daily round on Open (daily line WP1, ruling T1; UX apply R1),
// under the your-move lines and above the feed: one compact "today"
// block — today's line quoted (its label on the first baseline, the
// words in serif italic inside quiet quote marks, then the one
// "continue it." door), then the seed word on one line. Seed rows and
// the doors sit behind one remembered "more ways in." disclosure
// (seed-strip.tsx), so the feed starts inside the first phone
// viewport. After a first publish today, a quiet wall link ("see
// other lines from today.") stands under the line. The seed keeps
// working exactly as before for writers who ignore the line (ruling
// T7), and a null line hides only the line part. At zero words left
// (signed in) the continue door gives way to "no words left today."
//
// The doors stay light (ruling T2): three compact rows under a quiet
// heading, one thread per stretch from the domain's dailyDoors pick,
// first words clipped to one line beside a quiet stretch label, no
// card chrome heavier than the feed. Hidden when fewer than three
// doors are eligible. Eligibility is stated per row in a quiet footer;
// stitching a door refills its slot with the next waiting thread.
import { useMemo } from "react";
import { canAddStitch, dailyDoors, keptToday, openBucket, wordsLeftToday } from "@/domain/rules";
import type { OpenBucket } from "@/domain/rules";
import type { Me, Thread } from "@/domain/types";
import { useStitched } from "@/data/provider";
import { IntentLink } from "@/ui";
import { DailyLineButton } from "@/features/compose";
import { STITCH_BLOCK_COPY } from "@/features/compose/controls";
import { MoreWaysIn, SeedStrip } from "./seed-strip";
import { WallSheet } from "./wall-sheet";

/** The stretch labels on door rows (ruling T2) — the one place a stretch is ever named. */
const STRETCH_LABELS: Record<OpenBucket, string> = {
  "just-opened": "just opened.",
  moving: "moving.",
  "nearly-knotted": "nearly knotted.",
};

/** The block's first label (Opus taste round): today's line leads the block. */
function LineLabel(): React.ReactNode {
  return <p className="font-mono text-micro uppercase text-ink-faint">today&apos;s line</p>;
}

/**
 * Today's line under its label: the line quoted in serif italic (the
 * mid-sentence fragment reads as a given, not a truncation — the same
 * quotes the composer pins), then the block's one line action —
 * "continue it." opening the line composer with today's line pinned
 * as the head, never an ordinary headless sheet. After a first
 * publish today, the same wall sheet stands under the line as a quiet
 * text link. At zero words left (signed in) the door gives way to
 * "no words left today."; the wall link stays. The block's only other
 * door is the seed strip's own, behind "more ways in." below.
 */
function LineBody(): React.ReactNode {
  const state = useStitched((clientState) => clientState);
  const line = state.dailyLine ?? null;
  if (line === null || line.text.trim() === "") {
    return null;
  }
  const spoolSpent = state.me !== null && wordsLeftToday(state.me) === 0;
  const wallOpen = keptToday(state.me, state.now);
  return (
    <div data-daily-line="" className="flex flex-col gap-2 pb-6">
      <p className="font-serif text-piece italic text-ink">&quot;{line.text}&quot;</p>
      {spoolSpent ? (
        <p className="font-mono text-ui text-ink-soft">no words left today.</p>
      ) : (
        <div>
          <DailyLineButton />
        </div>
      )}
      {wallOpen ? <WallSheet lineId={line.id} headText={line.text} /> : null}
    </div>
  );
}

/** The line alone (no seed): label over its body, with no collapse control. */
function LinePart(): React.ReactNode {
  return (
    <div className="flex flex-col gap-2">
      <LineLabel />
      <LineBody />
    </div>
  );
}

/**
 * The one today block (ruling T1; R1 compact): the line first — its
 * label as the seed strip's heading — then the seed word on one line,
 * with seed rows and doors behind "more ways in."; a plain band with
 * just the line (and the same disclosure for its doors) when there is
 * no seed; nothing at all when neither is carried.
 */
function TodayBlock(): React.ReactNode {
  const state = useStitched((clientState) => clientState);
  const line = state.dailyLine ?? null;
  const hasLine = line !== null && line.text.trim() !== "";
  const doors = useMemo(() => dailyDoors(state), [state]);
  const hasDoors = doors.length >= 3;
  if (state.seed === "" && !hasLine) {
    return null;
  }
  if (state.seed === "") {
    return (
      <section data-today-block="" aria-label="today" className="border-b border-rule pb-6">
        <LinePart />
        <MoreWaysIn hasContent={hasDoors}>
          <DoorsStrip threads={doors} />
        </MoreWaysIn>
      </section>
    );
  }
  return (
    <div data-today-block="">
      <SeedStrip
        heading={hasLine ? <LineLabel /> : undefined}
        doors={hasDoors ? <DoorsStrip threads={doors} /> : undefined}
        doorThreadIds={hasDoors ? doors.map((thread) => thread.id) : undefined}
      >
        {hasLine ? <LineBody /> : undefined}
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
    <IntentLink href={href} data-door-row="" className="block min-h-11 py-2 active:text-ink">
      <span className="flex flex-col items-start gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
        <span className="min-w-0 max-w-full truncate font-serif text-ui text-ink sm:text-piece">{lead}</span>
        <span className="shrink-0 whitespace-nowrap font-mono text-meta text-ink-faint">
          {STRETCH_LABELS[openBucket(thread)]}
        </span>
      </span>
      {footer === null ? null : (
        <span className="mt-1 block font-mono text-meta text-ink-soft">{footer}</span>
      )}
    </IntentLink>
  );
}

/**
 * Three doors (ruling T2; R1 placement): the domain's stable pick for
 * the day, one thread per stretch, under one quiet heading inside
 * "more ways in." Hidden under three — it never announces an empty
 * room. No counts, names, or reasons for a door's place are shown.
 */
export function DoorsStrip({ threads: given }: { threads?: Thread[] } = {}): React.ReactNode {
  const state = useStitched((clientState) => clientState);
  const picked = useMemo(() => dailyDoors(state), [state]);
  const doors = given ?? picked;
  if (doors.length < 3) {
    return null;
  }
  return (
    <section data-doors="" aria-label="three threads open today" className="flex flex-col gap-1 pt-3">
      <p className="font-mono text-micro uppercase text-ink-faint">three threads to continue.</p>
      <div className="flex flex-col divide-y divide-rule">
        {doors.map((thread) => (
          <DoorRow key={thread.id} thread={thread} me={state.me} />
        ))}
      </div>
    </section>
  );
}

/** The daily round on Open: the one compact today block (doors inside it, R1). */
export function DailyStrip(): React.ReactNode {
  return <TodayBlock />;
}
