"use client";

// The doors strip on Open (daily line WP1, ruling T2; standalone since
// wave 2b): three compact rows under a quiet heading, one thread per
// stretch from the domain's dailyDoors pick, first words clipped to
// one line beside a quiet stretch label, no card chrome heavier than
// the feed. Hidden when fewer than three doors are eligible.
// Eligibility is stated per row in a quiet footer; stitching a door
// refills its slot with the next waiting thread.
//
// Wave 2b removed the today block that used to carry this strip (and
// the seed strip inside it): today's line and seed now ride the home
// hero entry's chips above the tabs (see hero-entry.tsx).
import { useMemo } from "react";
import { canAddStitch, dailyDoors, openBucket } from "@/domain/rules";
import type { OpenBucket } from "@/domain/rules";
import type { Me, Thread } from "@/domain/types";
import { useStitched } from "@/data/provider";
import { IntentLink } from "@/ui";
import { STITCH_BLOCK_COPY } from "@/features/compose/controls";

/** The stretch labels on door rows (ruling T2) — the one place a stretch is ever named. */
const STRETCH_LABELS: Record<OpenBucket, string> = {
  "just-opened": "just opened.",
  moving: "moving.",
  "nearly-knotted": "nearly knotted.",
};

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
