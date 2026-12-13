"use client";

import type { Me, Thread } from "@/domain/types";
import { useClient, useStitched } from "@/data/provider";
import { Toggle, cx, useSoundOptional, useToast } from "@/ui";
import { errorToastCopy, threadLabel } from "./format";

/**
 * Where the hanging ribbon (KeepRibbon below) needs its space held
 * clear of the text on a card. The reservation depends on sign-in
 * only — never on the kept state or the title — so pressing keep
 * can never add or remove a spacer and reflow the lines around the
 * ribbon: the tall kept ribbon always grows inside space the text
 * has already yielded. The button is a fixed 44x44 box at
 * `right-3`; a titled card's title reserves the right edge
 * (`pr-12`), and the first text block carries a float spacer
 * (`data-ribbon-spacer`, h-12 x w-14 + ml-2: the first ~two lines
 * wrap clear of the ribbon and the measure below is untouched):
 * in the daily-line head when one stands first, else in the first
 * stitch. Signed out there is no ribbon and no reservation.
 */
export function ribbonReservation(thread: Thread, me: Me | null) {
  const headPresent = thread.dailyLineHead !== null && thread.dailyLineHead !== "";
  return {
    head: me !== null && headPresent,
    body: me !== null && !headPresent,
  };
}

/**
 * Private bookmark ribbon (keep-k1, GROW variant): a fixed 44x44
 * button box (the usual touch target, identical kept or unkept)
 * with the ribbon drawn inside it, anchored to the top edge. The
 * ribbon may overflow the box's bottom edge when kept — it hangs
 * over whatever follows, pointer-events none, above neighbours —
 * so pressing keep never changes any layout box: no height, width
 * or spacer ever moves.
 *
 * Unkept, a short pale outline tab (28px, `fill-paper-raised`,
 * `text-rule-strong`; hover deepens the outline a step). Kept, a
 * long ink-filled ribbon (48px) is revealed over it from the top
 * down (clip-path, globals.css `.keep-ribbon-fill`): the outline
 * fills with ink while the notched tail extends past it, with a
 * slight overshoot that settles — like the ribbon being pulled
 * down. Un-keep runs the same clip back up, handing the short
 * outline tab back with no pop. The fill is ink, not the seal: the
 * seal is at most one per screen (the kept-day mark), and a feed of
 * vermilion ribbons would flood it; solid ink tabs stay scannable.
 * Reduced motion removes the transition (globals.css), leaving an
 * instant swap. Hidden signed out. By default the parent positions
 * the button absolute (cards: the article is relative, the title
 * reserves the right edge by `pr-12`, and the first text lines by a
 * float spacer — see ribbonReservation); the full thread header
 * passes a static position instead. The tooltip (`title`) repeats
 * the aria-label; the toggle sounds the existing keep.on/keep.off
 * recipes (`sound={false}` stands the wrapper's own toggle sound
 * down, as before).
 */
export function KeepRibbon({
  thread,
  className,
}: {
  thread: Thread;
  /** Positioning override: by default the ribbon hangs absolute at
   * the parent's top right (cards); the full thread header passes a
   * static position so the ribbon stands in its first row. */
  className?: string;
}) {
  const client = useClient();
  const toast = useToast();
  const sound = useSoundOptional();
  const me = useStitched((state) => state.me);
  if (me === null) {
    return null;
  }
  const kept = me.keeps.includes(thread.id);
  const label = kept ? "kept" : `keep ${threadLabel(thread)}`;
  return (
    <Toggle
      sound={false}
      aria-label={label}
      title={label}
      variant="icon"
      pressed={kept}
      className={cx(
        "group absolute top-0 right-3 z-10 h-11 w-11 shrink-0 items-start justify-center overflow-visible px-0 hover:bg-transparent active:bg-transparent",
        className,
      )}
      onPressedChange={async (next) => {
        try {
          await client.toggleKeep(thread.id);
          sound?.play(next ? "keep.on" : "keep.off");
        } catch (error) {
          toast(errorToastCopy(error));
        }
      }}
    >
      <span
        aria-hidden="true"
        data-keep-ribbon=""
        className="pointer-events-none absolute inset-x-0 top-0 z-10 h-12 overflow-visible"
      >
        <svg
          aria-hidden="true"
          data-keep-fill=""
          data-kept={kept}
          viewBox="0 0 14 48"
          className="keep-ribbon-fill absolute top-0 left-1/2 z-10 h-12 w-3.5 -translate-x-1/2 fill-ink text-ink"
        >
          <path d="M1 1h12v46L7 40 1 47Z" stroke="currentColor" strokeWidth="1.25" />
        </svg>
        <svg
          aria-hidden="true"
          data-keep-outline=""
          viewBox="0 0 14 28"
          className="absolute top-0 left-1/2 h-7 w-3.5 -translate-x-1/2 fill-paper-raised text-rule-strong group-hover:text-ink-soft"
        >
          <path d="M1 1h12v26L7 20 1 27Z" stroke="currentColor" strokeWidth="1.25" />
        </svg>
      </span>
    </Toggle>
  );
}
