// The still pieces of the walkthrough: the spool meter, a thread card,
// the knotted colophon, today's givens, the kept-days month, hand marks
// and the garden margins. Each is typeset from the same tokens and kit
// the real surfaces use, held still and small; the pieces that invite a
// tap live in reveal-demo and strands-demo instead. Still replicas are
// aria-hidden — the words beside them carry the meaning for everyone.

import type { ReactNode } from "react";
import { Meter, MeterIndicator, MeterTrack, Text } from "@/ui";
import { KnotMark } from "@/features/reading/knot-mark";
import { HandMarkView } from "@/features/hand";
import { DEMO_MARKS, DEMO_MONTH, type DemoDay } from "./demo-data";

/** The spool at rest: a number, its thread of a line, the day's remainder. */
export function SpoolDemo(): ReactNode {
  return (
    <div data-about-spool="" className="flex items-center gap-3">
      <Text variant="ui" className="shrink-0 text-ink">
        62 words left.
      </Text>
      <div className="min-w-0 flex-1">
        <Meter value={62} max={100} aria-label="62 words left today" className="w-full">
          <MeterTrack className="h-0.5 w-full bg-rule-strong">
            <MeterIndicator />
          </MeterTrack>
        </Meter>
      </div>
    </div>
  );
}

/** A thread card at rest: meta line, the opening words standing in for a title. */
export function ThreadCardDemo(): ReactNode {
  const forms = ["story", "poem", "lyric", "fragment"] as const;
  return (
    <div data-about-card="" aria-hidden="true" className="flex flex-col gap-3">
      <p className="font-mono text-meta text-ink-faint">fragment · 4 hands · seed: kettle</p>
      <p className="font-serif text-piece italic text-ink">the ferry light stayed on long after</p>
      <div className="flex flex-wrap gap-2 pt-1">
        {forms.map((form) => (
          <span
            key={form}
            className={
              form === "fragment"
                ? "inline-flex h-9 items-center rounded-xs border border-rule bg-paper-sunken px-3 font-mono text-ui text-ink"
                : "inline-flex h-9 items-center rounded-xs border border-rule-strong px-3 font-mono text-ui text-ink-soft"
            }
          >
            {form}
          </span>
        ))}
      </div>
    </div>
  );
}

/** The knotted colophon sheet, as previewed before knotting and read after. */
export function KnottedDemo(): ReactNode {
  const entries = [
    { penName: "late_ferry", mark: DEMO_MARKS.lateFerry },
    { penName: "milo finch", mark: DEMO_MARKS.milo },
    { penName: "sabel", mark: DEMO_MARKS.sabel },
    { penName: "marrow", mark: DEMO_MARKS.marrow },
  ];
  return (
    <div
      data-about-knotted=""
      aria-hidden="true"
      className="flex flex-col gap-3 rounded-xs border border-rule bg-paper-raised p-4 shadow-sheet"
    >
      <span className="flex items-center gap-2">
        <KnotMark variant="closing" />
        <Text variant="micro" className="text-ink-faint">
          hands
        </Text>
      </span>
      <Text variant="meta" className="text-ink-faint">
        named hands. anonymous hands leave no mark.
      </Text>
      <ul className="flex flex-wrap gap-x-6 gap-y-4">
        {entries.map((entry) => (
          <li key={entry.penName} className="flex flex-col items-start gap-1.5">
            <span className="flex h-10 items-end">
              <HandMarkView mark={entry.mark} penName={entry.penName} size="colophon" className="w-14" />
            </span>
            <span className="font-mono text-meta text-ink-soft">{entry.penName}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Today's givens at rest: the line quoted mid-sentence, the seed with its meaning. */
export function TodayDemo(): ReactNode {
  return (
    <div data-about-today="" aria-hidden="true" className="flex flex-col gap-8">
      <div className="flex flex-col gap-3">
        <p className="font-mono text-micro uppercase text-ink-faint">today&apos;s line.</p>
        <p className="font-serif text-piece italic text-ink">&quot;the ferry was late again, and&quot;</p>
        <span className="inline-flex h-9 w-fit items-center rounded-xs border border-rule-strong px-3 font-mono text-ui text-ink">
          continue it.
        </span>
      </div>
      <div className="flex flex-col gap-3">
        <p className="font-mono text-micro uppercase text-ink-faint">today&apos;s seed.</p>
        <p className="font-serif text-title italic text-ink">kettle</p>
        <p className="font-mono text-meta text-ink-faint">a vessel for boiling water, with a spout and handle.</p>
        <span className="inline-flex h-9 w-fit items-center rounded-xs border border-rule-strong px-3 font-mono text-ui text-ink">
          start a thread on kettle.
        </span>
      </div>
    </div>
  );
}

function DayMark({ day }: { day: DemoDay }): ReactNode {
  if (day === "kept") return <span aria-hidden="true" className="size-2 rounded-full bg-ink" />;
  if (day === "today") return <span aria-hidden="true" className="size-2 rounded-full bg-seal" />;
  if (day === "rested") {
    return <span aria-hidden="true" className="size-2 rounded-full border border-ink bg-transparent" />;
  }
  if (day === "missed") return <span aria-hidden="true" className="h-px w-2 bg-rule-strong" />;
  return null;
}

/** One month of kept days: ink for written days, a ring for a rest day, the seal today. */
export function KeptDaysDemo(): ReactNode {
  return (
    <div data-about-kept="" aria-hidden="true" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-4">
        <p className="font-mono text-ui text-ink">december.</p>
        <p className="font-mono text-meta text-ink-faint">2 rest days left this month.</p>
      </div>
      <div className="grid grid-cols-7">
        {["s", "m", "t", "w", "t", "f", "s"].map((letter, index) => (
          <span key={index} className="grid h-7 place-items-center font-mono text-micro text-ink-faint">
            {letter}
          </span>
        ))}
        {DEMO_MONTH.map((day, index) => (
          <span key={index} className="grid h-8 place-items-center">
            <DayMark day={day} />
          </span>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1.5 pt-1">
        <span className="flex items-center gap-2 font-mono text-meta text-ink-soft">
          <span aria-hidden="true" className="size-2 rounded-full bg-ink" /> kept.
        </span>
        <span className="flex items-center gap-2 font-mono text-meta text-ink-soft">
          <span aria-hidden="true" className="size-2 rounded-full border border-ink" /> rested.
        </span>
        <span className="flex items-center gap-2 font-mono text-meta text-ink-soft">
          <span aria-hidden="true" className="size-2 rounded-full bg-seal" /> today, kept.
        </span>
      </div>
    </div>
  );
}

/** Three hand marks at profile size, names under each. */
export function HandMarksDemo(): ReactNode {
  const entries = [
    { penName: "late_ferry", mark: DEMO_MARKS.lateFerry },
    { penName: "marrow", mark: DEMO_MARKS.marrow },
    { penName: "wren adler", mark: DEMO_MARKS.wren },
  ];
  return (
    <div data-about-marks="" aria-hidden="true" className="flex flex-wrap gap-x-10 gap-y-6">
      {entries.map((entry) => (
        <div key={entry.penName} className="flex flex-col items-start gap-2">
          <HandMarkView mark={entry.mark} penName={entry.penName} size="profile" className="w-24" />
          <span className="font-mono text-meta text-ink-soft">{entry.penName}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * The garden margins at rest: ink plants along a ground line, dyed
 * sparingly by the thread colours, as typed margins settle. A still
 * picture of the living page — the garden itself grows as you type.
 */
export function GardenDemo(): ReactNode {
  return (
    <svg
      data-about-garden=""
      aria-hidden="true"
      viewBox="0 0 320 132"
      className="block h-auto w-full"
      role="presentation"
    >
      {/* distant drift seeds */}
      <circle cx="52" cy="26" r="1.6" className="fill-ink-faint" />
      <circle cx="148" cy="14" r="1.3" className="fill-ink-faint" />
      <circle cx="232" cy="32" r="1.6" className="fill-ink-faint" />
      <circle cx="296" cy="18" r="1.3" className="fill-ink-faint" />
      {/* plant one: tall, moss leaves */}
      <g data-thread="3">
        <path d="M42 118 C44 92 40 66 44 38" fill="none" className="stroke-ink-soft" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M43 84 C30 80 24 70 26 60 C36 62 42 70 43 84 Z" className="fill-thread" opacity="0.75" />
        <path d="M44 62 C54 54 62 54 68 58 C62 68 52 70 44 62 Z" className="fill-thread" opacity="0.75" />
        <circle cx="44" cy="34" r="4" className="fill-thread" />
      </g>
      {/* plant two: short, ochre buds */}
      <g data-thread="4">
        <path d="M102 118 C100 102 104 90 102 76" fill="none" className="stroke-ink-soft" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M102 92 C92 90 86 82 88 74 C96 76 101 82 102 92 Z" className="fill-thread" opacity="0.8" />
        <circle cx="102" cy="72" r="3.4" className="fill-thread" />
        <circle cx="94" cy="66" r="2.4" className="fill-thread" opacity="0.8" />
      </g>
      {/* plant three: reaching, plum leaves */}
      <g data-thread="5">
        <path d="M162 118 C166 94 158 70 164 44" fill="none" className="stroke-ink-soft" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M160 88 C148 84 142 74 144 64 C154 66 160 74 160 88 Z" className="fill-thread" opacity="0.75" />
        <path d="M163 66 C172 58 182 58 188 62 C182 72 172 74 163 66 Z" className="fill-thread" opacity="0.75" />
        <circle cx="164" cy="40" r="4.2" className="fill-thread" />
      </g>
      {/* plant four: a sprout, storm teal */}
      <g data-thread="6">
        <path d="M222 118 C224 108 222 100 224 92" fill="none" className="stroke-ink-soft" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M223 104 C214 102 208 96 210 88 C218 90 222 96 223 104 Z" className="fill-thread" opacity="0.85" />
        <path d="M224 102 C232 100 236 94 234 86 C227 88 224 94 224 102 Z" className="fill-thread" opacity="0.85" />
      </g>
      {/* plant five: grass tufts home, indigo berries */}
      <g data-thread="1">
        <path d="M272 118 C274 100 270 84 274 68" fill="none" className="stroke-ink-soft" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M268 118 C282 104 292 96 300 94 M278 118 C272 104 264 98 256 96" fill="none" className="stroke-ink-soft" strokeWidth="1.3" strokeLinecap="round" />
        <circle cx="274" cy="62" r="3.6" className="fill-thread" />
        <circle cx="266" cy="70" r="2.6" className="fill-thread" opacity="0.85" />
        <circle cx="282" cy="71" r="2.6" className="fill-thread" opacity="0.85" />
      </g>
      {/* the ground line */}
      <path d="M8 119 C90 116 230 121 312 118" fill="none" className="stroke-rule-strong" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}
