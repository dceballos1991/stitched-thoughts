"use client";

// One month of kept days: ink dots, hollow rings for freezes, faint
// dashes for days not kept. Since wave 2 (W11) each day in the
// account's span is also a quiet button: hover, focus or tap settles
// that day's line underneath (words written, stitches, threads
// opened, from the owner-only private record). Cells are full-height
// touch targets in a fluid seven-column grid; only the weeks of the
// month render. `fromDate` (the account's first kept day, or today
// before the first kept day) bounds interactivity and the spoken
// list, so days before the account existed render blank and are
// never called not kept (ruling R3). The legend stays available
// under the grid as a quiet "what the marks mean." disclosure, open
// on first view.
import { useState, type ReactNode } from "react";
import type { PrivateDayStats } from "@/data/client";
import { Button, Text, cx } from "@/ui";

type MonthDay = { date: string; state: "kept" | "frozen" | "missed" | "future" };

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"] as const;

function DayMark({ day, today }: { day: MonthDay; today: string }): ReactNode {
  const isTodayKept = day.date === today && day.state === "kept";
  if (day.state === "kept") {
    return (
      <span
        data-date={day.date}
        data-state={day.state}
        title={day.date}
        className={isTodayKept ? "size-2 rounded-full bg-seal" : "size-2 rounded-full bg-ink"}
      />
    );
  }
  if (day.state === "frozen") {
    return (
      <span
        data-date={day.date}
        data-state={day.state}
        title={day.date}
        className="size-2 rounded-full border border-ink bg-transparent"
      />
    );
  }
  if (day.state === "missed") {
    return (
      <span
        data-date={day.date}
        data-state={day.state}
        title={day.date}
        className="h-px w-2 bg-rule-strong"
      />
    );
  }
  return (
    <span
      data-date={day.date}
      data-state={day.state}
      title={day.date}
      className="size-1 rounded-full bg-rule-strong"
    />
  );
}

function spokenDate(date: string): string {
  const year = Number(date.slice(0, 4));
  const monthNumber = Number(date.slice(5, 7));
  const dayNumber = Number(date.slice(8, 10));
  return new Date(year, monthNumber - 1, dayNumber).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
  });
}

function dayLabel(day: MonthDay): string {
  return `${spokenDate(day.date)}, ${day.state === "missed" ? "not kept" : day.state}`;
}

function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The one line a settled day speaks: its state, then its private record when one exists. */
function dayDetail(day: MonthDay, stats: PrivateDayStats | undefined): string {
  const spoken = spokenDate(day.date);
  if (stats !== undefined) {
    return (
      `${spoken}, kept: ${counted(stats.words, "word", "words")} written · ` +
      `${counted(stats.stitches, "stitch", "stitches")} · ` +
      `${counted(stats.threadsOpened, "thread opened", "threads opened")}.`
    );
  }
  if (day.state === "kept") {
    return `${spoken}, kept.`;
  }
  if (day.state === "frozen") {
    return `${spoken}: frozen. nothing written.`;
  }
  if (day.state === "missed") {
    return `${spoken}: not kept. nothing written.`;
  }
  return `${spoken}, still to come.`;
}

export function KeptDays({
  month,
  today,
  fromDate,
  statsByDate,
}: {
  month: MonthDay[];
  today: string;
  fromDate?: string;
  statsByDate?: ReadonlyMap<string, PrivateDayStats>;
}): ReactNode {
  const [legendOpen, setLegendOpen] = useState(true);
  const first = month[0];
  const year = first === undefined ? 0 : Number(first.date.slice(0, 4));
  const monthNumber = first === undefined ? 1 : Number(first.date.slice(5, 7));
  const offset = new Date(year, monthNumber - 1, 1).getDay();
  const monthLabel = new Date(year, monthNumber - 1, 1).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  const cells: Array<MonthDay | null> = [
    ...Array.from({ length: offset }, () => null),
    ...month,
  ];
  const weeks: Array<Array<MonthDay | null>> = [];
  for (let index = 0; index < cells.length; index += 7) {
    weeks.push(cells.slice(index, index + 7));
  }

  const spoken = month.filter(
    (day) => day.state !== "future" && (fromDate === undefined || day.date >= fromDate),
  );
  const keptCount = spoken.filter((day) => day.state === "kept").length;
  const frozenCount = spoken.filter((day) => day.state === "frozen").length;
  const notKeptCount = spoken.filter((day) => day.state === "missed").length;
  const summary =
    spoken.length === 0
      ? `${monthLabel}: no kept days yet.`
      : `${monthLabel}: ${keptCount} kept, ${frozenCount} frozen, ${notKeptCount} not kept.`;

  // The settled day: today when the month has it, else the last day
  // that has happened, else the month's first day.
  const defaultDay =
    month.find((day) => day.date === today) ??
    [...spoken].reverse()[0] ??
    first;
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const selected =
    month.find((day) => day.date === selectedDate) ?? defaultDay;

  const interactive = (day: MonthDay): boolean =>
    day.state !== "future" && (fromDate === undefined || day.date >= fromDate);

  return (
    <div className="flex w-full max-w-sm flex-col gap-3">
      <Text variant="micro">{monthLabel}</Text>
      <div className="flex flex-col">
        <div aria-hidden="true" className="grid grid-cols-7">
          {WEEKDAYS.map((day, index) => (
            <span
              key={`${day}-${index}`}
              className="flex items-center justify-center py-2 font-mono text-micro text-ink-faint"
            >
              {day}
            </span>
          ))}
        </div>
        {weeks.map((week, weekIndex) => (
          <div key={weekIndex} className="grid grid-cols-7">
            {week.map((day, dayIndex) =>
              day === null ? (
                <span key={`blank-${dayIndex}`} className="flex h-11 items-center justify-center" />
              ) : fromDate !== undefined && day.date < fromDate ? (
                <span key={day.date} className="flex h-11 items-center justify-center" />
              ) : interactive(day) ? (
                <button
                  key={day.date}
                  type="button"
                  data-date={day.date}
                  aria-pressed={selected?.date === day.date}
                  aria-label={`${dayLabel(day)}${statsByDate?.get(day.date) !== undefined ? `. ${dayDetail(day, statsByDate.get(day.date))}` : ""}`}
                  onMouseEnter={() => setSelectedDate(day.date)}
                  onFocus={() => setSelectedDate(day.date)}
                  onClick={() => setSelectedDate(day.date)}
                  className={cx(
                    "flex h-11 w-full items-center justify-center rounded-xs transition-colors duration-calm ease-ink hover:bg-ink-wash focus-visible:bg-ink-wash",
                    selected?.date === day.date ? "bg-ink-wash" : "",
                  )}
                >
                  <DayMark day={day} today={today} />
                </button>
              ) : (
                <span key={day.date} aria-hidden="true" className="flex h-11 items-center justify-center">
                  <DayMark day={day} today={today} />
                </span>
              ),
            )}
          </div>
        ))}
      </div>
      {selected !== undefined ? (
        <Text variant="meta" className="text-ink-soft">
          {dayDetail(selected, statsByDate?.get(selected.date))}
        </Text>
      ) : null}
      <div className="flex flex-col gap-1">
        <div>
          <Button
            type="button"
            variant="quiet"
            size="sm"
            aria-expanded={legendOpen}
            onClick={() => setLegendOpen((open) => !open)}
          >
            what the marks mean.
          </Button>
        </div>
        {legendOpen ? (
          <Text variant="meta" className="max-w-72 text-ink-faint">
            a dot is a kept day. a hollow ring is a freeze, a day quietly bridged. a dash is a day
            not kept.
          </Text>
        ) : null}
      </div>
      <p className="sr-only">{summary}</p>
      <ul aria-label={`${monthLabel}, kept days`} className="sr-only">
        {spoken.map((day) => (
          <li key={day.date}>{dayLabel(day)}</li>
        ))}
      </ul>
    </div>
  );
}
