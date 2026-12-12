"use client";

// The fork chooser (binding plan §3, loom ref): in the reading column
// where the strands part, one quiet tab per ending. A tab is told by
// its dyes — a short horizontal thread sample in that strand's hand
// colours — its ending's first words in serif italic, and its stitch
// count and knot state; the strand being read is underlined. Choosing
// re-flows the column below the split (the caller owns the strand).
//
// Tabs are kit Toggle buttons (aria-pressed), not document tabs: there
// is no panel behind them, the column below the split is the reading.
import { Toggle, cx, useSoundOptional } from "@/ui";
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
  const sound = useSoundOptional();
  if (tabs.length <= 1) {
    return null;
  }
  return (
    <div data-fork-chooser="" className="flex flex-col gap-2">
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
                "group h-auto min-h-11 min-w-0 flex-1 flex-col items-stretch justify-start gap-2 px-2 py-2 text-left pointer-coarse:h-auto",
                selected ? "bg-paper-raised shadow-sheet hover:bg-paper-raised" : "hover:bg-ink-wash",
              )}
              onPressedChange={(pressed) => {
                if (pressed && !selected) {
                  sound?.play("nav.tab");
                  onPick(tab.endStitchId);
                }
              }}
            >
              <span
                aria-hidden="true"
                data-fork-sample=""
                className={cx(
                  "flex h-2 w-full shrink-0 overflow-hidden rounded-full transition-opacity duration-calm ease-ink",
                  selected ? "opacity-100" : "opacity-45 group-hover:opacity-70",
                )}
              >
                {tab.colors.map((color, index) => (
                  <span
                    key={index}
                    data-thread={Math.min(6, Math.max(1, Math.round(color)))}
                    className="h-full flex-1 bg-thread"
                  />
                ))}
              </span>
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
