"use client";

// The kept-days record: a year of month keys (jan..dec with kept
// counts) over one month of numbered days and their marks, with a
// selected-day panel and a vertical visual key that always stands.
// Hover, focus or tap settles the day's private record in a sunken
// panel under the grid. Month states replay the domain freeze walk
// (chronological, so a past month never changes) stopped at each
// month's own end. User words say "bridged", never "frozen".
import { useMemo, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { FREEZES_PER_MONTH } from "@/domain/rules";
import type { PrivateDayStats } from "@/data/client";
import { IconButton, Text, cx } from "@/ui";

type MonthDay = { date: string; state: "kept" | "bridged" | "missed" | "future" };

const WEEKDAYS = ["s", "m", "t", "w", "t", "f", "s"] as const;
const MONTH_SHORT = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"] as const;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function monthKeyOf(year: number, month: number): string {
  return `${year}-${pad(month)}`;
}

function formatDate(year: number, month: number, day: number): string {
  return `${year}-${pad(month)}-${pad(day)}`;
}

function shiftDay(date: string, delta: number): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const next = new Date(year, month - 1, day + delta);
  return formatDate(next.getFullYear(), next.getMonth() + 1, next.getDate());
}

/**
 * Every day of one month, or null when the month is still ahead.
 * Freezes are allocated with the domain walk (chronological, two
 * per month, only inside a run), stopped at the month's end — so a
 * past month reads exactly as it read when it was current. The
 * current month stops at today; an unkept today is still to come.
 */
function monthStates(keptDates: readonly string[], year: number, month: number, today: string): MonthDay[] | null {
  const key = monthKeyOf(year, month);
  if (key > today.slice(0, 7)) {
    return null;
  }
  const kept = new Set(keptDates);
  const daysInMonth = new Date(year, month, 0).getDate();
  const monthEnd = formatDate(year, month, daysInMonth);
  const bridged = new Set<string>();
  if (kept.size > 0) {
    const earliest = [...kept].reduce((min, date) => (date < min ? date : min));
    const end =
      monthEnd < today ? monthEnd : kept.has(today) ? today : shiftDay(today, -1);
    const freezesByMonth = new Map<string, number>();
    let currentRun = 0;
    let cursor = earliest;
    while (cursor <= end) {
      if (kept.has(cursor)) {
        currentRun += 1;
      } else if (currentRun > 0) {
        const monthKey = cursor.slice(0, 7);
        const used = freezesByMonth.get(monthKey) ?? 0;
        if (used < FREEZES_PER_MONTH) {
          freezesByMonth.set(monthKey, used + 1);
          bridged.add(cursor);
          currentRun += 1;
        } else {
          currentRun = 0;
        }
      } else {
        currentRun = 0;
      }
      cursor = shiftDay(cursor, 1);
    }
  }
  const keptToday = kept.has(today);
  const states: MonthDay[] = [];
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = formatDate(year, month, day);
    let state: MonthDay["state"];
    if (date > today) {
      state = "future";
    } else if (date === today) {
      state = keptToday ? "kept" : "future";
    } else if (kept.has(date)) {
      state = "kept";
    } else if (bridged.has(date)) {
      state = "bridged";
    } else {
      state = "missed";
    }
    states.push({ date, state });
  }
  return states;
}

function spokenDate(date: string): string {
  const year = Number(date.slice(0, 4));
  const monthNumber = Number(date.slice(5, 7));
  const dayNumber = Number(date.slice(8, 10));
  return new Date(year, monthNumber - 1, dayNumber)
    .toLocaleDateString("en-US", { month: "long", day: "numeric" })
    .toLowerCase();
}

function monthLabelOf(year: number, month: number): string {
  return new Date(year, month - 1, 1)
    .toLocaleDateString("en-US", { month: "long", year: "numeric" })
    .toLowerCase();
}

function stateWord(state: MonthDay["state"]): string {
  if (state === "missed") return "not kept";
  if (state === "future") return "still to come";
  return state;
}

function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function DayMark({ day, today }: { day: MonthDay; today: string }): ReactNode {
  const isTodayKept = day.date === today && day.state === "kept";
  if (day.state === "kept") {
    return (
      <span
        data-date={day.date}
        data-state={day.state}
        className={isTodayKept ? "size-2.5 rounded-full bg-seal" : "size-2.5 rounded-full bg-ink"}
      />
    );
  }
  if (day.state === "bridged") {
    return (
      <span
        data-date={day.date}
        data-state={day.state}
        className="size-2.5 rounded-full border border-ink bg-transparent"
      />
    );
  }
  if (day.state === "missed") {
    return <span data-date={day.date} data-state={day.state} className="h-px w-2.5 bg-rule-strong" />;
  }
  return <span data-date={day.date} data-state={day.state} className="size-1 rounded-full bg-rule-strong" />;
}

function LegendSwatch({ state }: { state: "kept" | "today" | "bridged" | "missed" | "future" }): ReactNode {
  if (state === "kept") {
    return <span aria-hidden="true" className="size-2.5 rounded-full bg-ink" />;
  }
  if (state === "today") {
    return <span aria-hidden="true" className="size-2.5 rounded-full bg-seal" />;
  }
  if (state === "bridged") {
    return <span aria-hidden="true" className="size-2.5 rounded-full border border-ink bg-transparent" />;
  }
  if (state === "missed") {
    return <span aria-hidden="true" className="h-px w-2.5 bg-rule-strong" />;
  }
  return <span aria-hidden="true" className="size-1 rounded-full bg-rule-strong" />;
}

/**
 * The visual key, always visible: each mark drawn at calendar size
 * beside its bold name and one-line meaning, like a graph legend.
 */
export function RecordLegend(): ReactNode {
  const items: { state: "kept" | "today" | "bridged" | "missed" | "future"; label: string; meaning: string }[] = [
    { state: "kept", label: "kept.", meaning: "you wrote that day." },
    { state: "today", label: "today, kept.", meaning: "the seal marks today." },
    { state: "bridged", label: "bridged.", meaning: "a freeze covered the day." },
    { state: "missed", label: "not kept.", meaning: "nothing written." },
    { state: "future", label: "still to come.", meaning: "the day is ahead." },
  ];
  return (
    <div data-testid="record-legend" className="flex flex-col gap-3">
      <Text variant="micro">what the marks mean.</Text>
      <ul aria-label="what the marks mean" className="flex flex-col gap-2.5">
        {items.map((item) => (
          <li key={item.label} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="flex w-5 shrink-0 items-center justify-center self-center">
              <LegendSwatch state={item.state} />
            </span>
            <span className="w-40 shrink-0 font-mono text-ui font-semibold whitespace-nowrap text-ink sm:w-48">
              {item.label}
            </span>
            <span className="basis-full pl-8 font-mono text-meta text-ink-faint sm:basis-auto sm:flex-1 sm:pl-0">
              {item.meaning}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The settled day, read in words: its state leads, then its record. */
function dayPanelLines(
  day: MonthDay | undefined,
  stats: PrivateDayStats | undefined,
  today: string,
  viewLabel: string,
  isCurrentMonth: boolean,
): { heading: string; meta: string | null } {
  // The mark's state leads: only a kept day carries a written record,
  // so a bridged day never reads as kept however the record is seeded.
  if (day !== undefined && day.state === "kept" && stats !== undefined) {
    return {
      heading: `${spokenDate(day.date)}, kept.`,
      meta:
        `${counted(stats.words, "word", "words")} written · ` +
        `${counted(stats.stitches, "stitch", "stitches")} · ` +
        `${counted(stats.threadsOpened, "thread opened", "threads opened")}.`,
    };
  }
  if (day !== undefined && day.state === "kept") {
    return { heading: `${spokenDate(day.date)}, kept.`, meta: "you wrote that day." };
  }
  if (day !== undefined && day.state === "bridged") {
    return {
      heading: `${spokenDate(day.date)}, bridged.`,
      meta: "a freeze covered the day.",
    };
  }
  if (day !== undefined && day.state === "missed") {
    return { heading: `${spokenDate(day.date)}, not kept.`, meta: "nothing written that day." };
  }
  if (!isCurrentMonth) {
    return { heading: `${viewLabel}, nothing kept yet.`, meta: null };
  }
  return {
    heading: `${spokenDate(today)}, today.`,
    meta: "nothing written yet — one stitch keeps the day.",
  };
}

export function RecordCalendar({
  keptDates,
  today,
  fromDate,
  freezesLeft,
  statsByDate,
}: {
  keptDates: readonly string[];
  today: string;
  fromDate: string;
  freezesLeft: number;
  statsByDate?: ReadonlyMap<string, PrivateDayStats>;
}): ReactNode {
  const keptKey = keptDates.join(",");
  const currentYear = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7));
  const fromKey = fromDate.slice(0, 7);
  const currentKey = today.slice(0, 7);

  const [view, setView] = useState<{ year: number; month: number }>({
    year: currentYear,
    month: currentMonth,
  });
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const month = useMemo(() => {
    const states = monthStates(keptDates, view.year, view.month, today);
    return states ?? [];
    // keptDates identity rides keptKey (the parent memoises the list).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keptKey, view.year, view.month, today]);

  const yearCounts = useMemo(() => {
    const list: { month: number; kept: number; selectable: boolean; ahead: boolean }[] = [];
    for (let m = 1; m <= 12; m += 1) {
      const key = monthKeyOf(view.year, m);
      const states = monthStates(keptDates, view.year, m, today);
      list.push({
        month: m,
        kept: states === null ? 0 : states.filter((day) => day.state === "kept").length,
        selectable: states !== null && key >= fromKey,
        ahead: states === null,
      });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keptKey, view.year, today, fromKey]);

  const viewKey = monthKeyOf(view.year, view.month);
  const canPrev = viewKey > fromKey;
  const canNext = viewKey < currentKey;

  const shiftMonth = (delta: number): void => {
    const serial = view.year * 12 + (view.month - 1) + delta;
    const year = Math.floor(serial / 12);
    const monthNumber = (serial % 12) + 1;
    const key = monthKeyOf(year, monthNumber);
    if (key < fromKey || key > currentKey) {
      return;
    }
    setView({ year, month: monthNumber });
    setSelectedDate(null);
  };

  const interactive = (day: MonthDay): boolean =>
    day.state !== "future" && day.date >= fromDate;

  const interactiveDays = month.filter(interactive);
  const defaultDay =
    interactiveDays.find((day) => day.date === today) ??
    interactiveDays[interactiveDays.length - 1];
  const selected =
    month.find((day) => day.date === selectedDate && interactive(day)) ?? defaultDay;
  const isCurrentMonth = viewKey === currentKey;
  const panel = dayPanelLines(
    selected,
    selected === undefined ? undefined : statsByDate?.get(selected.date),
    today,
    monthLabelOf(view.year, view.month),
    isCurrentMonth,
  );

  const offset = new Date(view.year, view.month - 1, 1).getDay();
  const cells: Array<MonthDay | null> = [...Array.from({ length: offset }, () => null), ...month];
  const allWeeks: Array<Array<MonthDay | null>> = [];
  for (let index = 0; index < cells.length; index += 7) {
    allWeeks.push(cells.slice(index, index + 7));
  }
  // Weeks lying wholly before the account's first kept day collapse
  // away: a fresh writer's calendar starts at today, not above it.
  const weeks = allWeeks.filter((week) =>
    week.some((day) => day !== null && day.date >= fromDate),
  );

  const spoken = month.filter((day) => day.state !== "future" && day.date >= fromDate);
  const summary = `${monthLabelOf(view.year, view.month)}: ${spoken.filter((day) => day.state === "kept").length} kept, ${spoken.filter((day) => day.state === "bridged").length} bridged, ${spoken.filter((day) => day.state === "missed").length} not kept.`;

  return (
    <section
      data-testid="record-sheet"
      aria-label="kept days record"
      className="flex flex-col gap-6 rounded-xs border border-rule bg-paper-raised p-4 shadow-sheet sm:p-6"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Text variant="micro">kept days.</Text>
          <Text as="h2" variant="title" className="truncate">
            {monthLabelOf(view.year, view.month)}
          </Text>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <IconButton
            type="button"
            variant="quiet"
            size="sm"
            aria-label="previous month."
            disabled={!canPrev}
            className={canPrev ? undefined : "opacity-40"}
            onClick={() => shiftMonth(-1)}
          >
            <ChevronLeft className="size-4" strokeWidth={1.25} aria-hidden="true" />
          </IconButton>
          <IconButton
            type="button"
            variant="quiet"
            size="sm"
            aria-label="next month."
            disabled={!canNext}
            className={canNext ? undefined : "opacity-40"}
            onClick={() => shiftMonth(1)}
          >
            <ChevronRight className="size-4" strokeWidth={1.25} aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-12" role="group" aria-label={`${view.year}, month by month`}>
          {yearCounts.map((entry) => {
            const isView = entry.month === view.month;
            const label = `${monthLabelOf(view.year, entry.month)}, ${entry.kept} ${entry.kept === 1 ? "kept day" : "kept days"}.`;
            return (
              <button
                key={entry.month}
                type="button"
                aria-label={label}
                aria-pressed={isView}
                disabled={!entry.selectable}
                onClick={() => {
                  setView({ year: view.year, month: entry.month });
                  setSelectedDate(null);
                }}
                className={cx(
                  "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xs px-1 py-2 transition-colors duration-calm ease-ink",
                  isView
                    ? "bg-ink-wash text-ink"
                    : "text-ink-soft hover:bg-ink-wash hover:text-ink focus-visible:bg-ink-wash",
                  !entry.selectable ? "cursor-default text-ink-faint hover:bg-transparent hover:text-ink-faint" : "",
                )}
              >
                <span className="font-mono text-micro uppercase">{MONTH_SHORT[entry.month - 1]}</span>
                <span className="font-mono text-micro">
                  {entry.selectable ? entry.kept : entry.ahead ? "·" : ""}
                </span>
              </button>
            );
          })}
        </div>
        <Text variant="meta" className="text-ink-faint">
          {`${view.year} so far. touch a month to read it.`}
        </Text>
      </div>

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
            {week.map((day, dayIndex) => {
              if (day === null || day.date < fromDate) {
                return <span key={day?.date ?? `blank-${dayIndex}`} className="flex h-11 items-center justify-center sm:h-12" />;
              }
              const dayNumber = Number(day.date.slice(8, 10));
              const numberClass = day.date === today ? "font-mono text-micro text-ink" : "font-mono text-micro text-ink-faint";
              if (!interactive(day)) {
                return (
                  <span key={day.date} aria-hidden="true" className="flex h-11 flex-col items-center justify-center gap-1 sm:h-12">
                    <span className={numberClass}>{dayNumber}</span>
                    <DayMark day={day} today={today} />
                  </span>
                );
              }
              const stats = statsByDate?.get(day.date);
              const lines = dayPanelLines(day, stats, today, monthLabelOf(view.year, view.month), isCurrentMonth);
              return (
                <button
                  key={day.date}
                  type="button"
                  data-date={day.date}
                  aria-pressed={selected?.date === day.date}
                  aria-label={`${spokenDate(day.date)}, ${stateWord(day.state)}.${lines.meta !== null && stats !== undefined ? ` ${lines.meta}` : ""}`}
                  onMouseEnter={() => setSelectedDate(day.date)}
                  onFocus={() => setSelectedDate(day.date)}
                  onClick={() => setSelectedDate(day.date)}
                  className={cx(
                    "flex h-11 w-full flex-col items-center justify-center gap-1 rounded-xs transition-colors duration-calm ease-ink hover:bg-ink-wash focus-visible:bg-ink-wash sm:h-12",
                    selected?.date === day.date ? "bg-ink-wash" : "",
                  )}
                >
                  <span className={numberClass}>{dayNumber}</span>
                  <DayMark day={day} today={today} />
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2">
        <div data-testid="day-panel" aria-live="polite" className="flex flex-col gap-1 rounded-xs bg-paper-sunken px-4 py-3">
          <Text variant="ui" className="text-ink">
            {panel.heading}
          </Text>
          {panel.meta !== null ? (
            <Text variant="meta" className="text-ink-soft">
              {panel.meta}
            </Text>
          ) : null}
        </div>
        <Text variant="meta" className="text-ink-faint">
          {`${freezesLeft} ${freezesLeft === 1 ? "freeze" : "freezes"} left this month.`}
        </Text>
      </div>

      <div className="border-t border-rule pt-5">
        <RecordLegend />
      </div>

      <p className="sr-only">{summary}</p>
      <ul aria-label={`${monthLabelOf(view.year, view.month)}, kept days`} className="sr-only">
        {spoken.map((day) => (
          <li key={day.date}>{`${spokenDate(day.date)}, ${stateWord(day.state)}`}</li>
        ))}
      </ul>
    </section>
  );
}
