"use client";

// The fork chooser (binding plan §3, loom ref): in the reading column
// where the strands part, one quiet tab per ending. A tab is told by
// its ending's first words in serif italic and its stitch count and
// knot state; the strand being read lifts onto a raised sheet with
// its words in full ink and an ink rule under them. Choosing
// re-flows the column below the split (the caller owns the strand).
//
// Tabs are kit Toggle buttons (aria-pressed), not document tabs: there
// is no panel behind them, the column below the split is the reading.
import { Toggle, cx } from "@/ui";
import { strandLengthLabel, type ForkTab } from "./model";

export function ForkChooser({
  tabs,
  activeEndId,
  onPick,
}: {
  tabs: ForkTab[];
  activeEndId: string;
  onPick: (endStitchId: string) => void;
}) {
  if (tabs.length <= 1) {
    return null;
  }
  return (
    <div data-fork-chooser="" className="flex flex-col gap-3">
      <p className="font-mono text-meta text-ink-soft">this thread splits here. choose a strand.</p>
      <div role="group" aria-label="strands" className="flex gap-2">
        {tabs.map((tab) => {
          const selected = tab.endStitchId === activeEndId;
          const meta = `${strandLengthLabel(tab.length)}${tab.knotted ? " knotted." : ""}`;
          return (
            <Toggle
              key={tab.endStitchId}
              variant="icon"
              pressed={selected}
              data-fork-tab={tab.endStitchId}
              {...(selected ? { "data-selected": "true" } : {})}
              aria-label={`strand ending ${tab.lead}: ${meta}`}
              className={cx(
                "group h-auto min-h-11 min-w-0 flex-1 flex-col items-stretch justify-start gap-1.5 px-3 py-3 text-left pointer-coarse:h-auto",
                selected ? "bg-paper-raised shadow-sheet hover:bg-paper-raised" : "hover:bg-ink-wash",
              )}
              onPressedChange={(pressed) => {
                /* The press sound is the Toggle wrapper's (W2); the
                   chooser only picks. Pressing the current strand
                   changes nothing and sounds nothing. */
                if (pressed && !selected) {
                  onPick(tab.endStitchId);
                }
              }}
            >
              <span
                className={cx(
                  "min-w-0 font-serif text-meta italic",
                  selected ? "text-ink" : "text-ink-soft",
                )}
              >
                {/* One clamped line (F19): leads wrapped to one or two
                    lines per tab, so underlines sat at ragged heights. */}
                <span className="line-clamp-1">{tab.lead}</span>
              </span>
              <span className="flex min-h-8 flex-col font-mono text-micro text-ink-faint">
                <span>{strandLengthLabel(tab.length)}</span>
                {tab.knotted ? <span>knotted.</span> : null}
              </span>
              <span
                aria-hidden="true"
                className={cx(
                  "mt-auto h-px w-full transition-colors duration-calm ease-ink",
                  selected ? "bg-ink" : "bg-rule group-hover:bg-rule-strong",
                )}
              />
            </Toggle>
          );
        })}
      </div>
    </div>
  );
}
