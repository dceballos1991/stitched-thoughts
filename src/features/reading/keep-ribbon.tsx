"use client";

import { useEffect, useRef, useState } from "react";
import type { Thread } from "@/domain/types";
import { useClient, useStitched } from "@/data/provider";
import { Toggle, cx, useSoundOptional, useToast } from "@/ui";
import { errorToastCopy, threadLabel } from "./format";

/**
 * Private bookmark ribbon (wave 2b, keep prototype variant 2): a
 * notched paper ribbon hanging from the top edge at the right, where
 * a bookmark ribbon slips into a book — at the top right of the
 * title line on titled cards/threads, of the first line on untitled
 * ones. Unkept it is a pale outline tab (`fill-paper-raised`,
 * `text-rule-strong`); kept the fill sweeps to ink over ~180 ms with
 * a small transform-only pop from the top edge, so kept threads stay
 * visible as solid tabs while scanning and nothing around the ribbon
 * ever shifts. Hover only deepens the outline ink a step; the box
 * never changes background or opacity. Hidden signed out. By default
 * the parent positions it absolute (cards: the article is relative,
 * the title reserves the right edge by `pr-12`, and the first text
 * lines by a float spacer — see ribbonReservation — when signed in);
 * the full thread header passes a static position instead. The
 * footers no longer carry it. The tooltip (`title`) repeats
 * the aria-label; the toggle sounds the existing keep.on/keep.off
 * recipes (the wrapper's own toggle sound stands down via
 * `sound={false}`, as the shipped footer toggle did).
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
  const kept = me !== null && me.keeps.includes(thread.id);
  /* The keep pop: scaling rides transform only (globals.css), the box
     never changes size, so nothing around the ribbon shifts. Fires
     on the unkept → kept press only, never on first mount and never
     on un-keep (which just sweeps the fill back out). */
  const [popping, setPopping] = useState(false);
  const wasKeptRef = useRef(kept);
  useEffect(() => {
    const was = wasKeptRef.current;
    wasKeptRef.current = kept;
    if (kept && !was) {
      setPopping(true);
      const timer = setTimeout(() => setPopping(false), 420);
      return () => clearTimeout(timer);
    }
  }, [kept]);
  if (me === null) {
    return null;
  }
  const label = kept ? "kept" : `keep ${threadLabel(thread)}`;
  return (
    <Toggle
      sound={false}
      aria-label={label}
      title={label}
      variant="icon"
      pressed={kept}
      className={cx(
        "group absolute top-0 right-3 z-10 h-12 w-11 shrink-0 items-start justify-center px-0 hover:bg-transparent active:bg-transparent",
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
      <svg
        aria-hidden="true"
        viewBox="0 0 12 40"
        className={cx(
          "keep-ribbon-glyph shrink-0",
          popping && "keep-ribbon-pop",
          kept
            ? "h-12 fill-ink text-ink"
            : "h-12 fill-paper-raised text-rule-strong group-hover:text-ink-soft",
        )}
      >
        <path d="M1 1h10v38L6 32 1 39Z" stroke="currentColor" strokeWidth="1.25" />
      </svg>
    </Toggle>
  );
}
