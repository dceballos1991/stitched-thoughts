"use client";

// Direction a kept-days record: a compact year strip (one cell per
// month, kept-day count inside), the month itself at full column
// width, and a visual legend under the calendar — each symbol drawn
// exactly as it renders in the grid, beside its meaning. Day states
// reuse the domain keptDays walk per month (freezes allocate
// chronologically, so a past month's states never change). Hover,
// focus or tap settles the day's private line under the grid.
import { useState, type ReactNode } from "react";
import type { PrivateDayStats } from "@/data/client";
import { FREEZES_PER_MONTH, keptDays } from "@/domain/rules";
import { Text, cx } from "@/ui";

type MonthDay = { date: string; state: "kept" | "frozen" | "missed" | "future" };

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"] as const;
const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
] as const;
const MONTH_SHORT = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"] as const;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * Freeze allocation by the domain rule (chronological walk from the
 * first kept day, FREEZES_PER_MONTH per month), for days up to `end`.
 * Past months need their final states, which keptDays — asked at a
 * day inside the month — cannot give for the month's last day (it
 * reads as still to come). The current month keeps the domain call.
 */
function frozenUpTo(keptDates: string[], end: string): Set<string> {
  const frozen = new Set<string>();
  if (keptDates.length === 0) {
    return frozen;
  }
  const kept = new Set(keptDates);
  let run = 0;
  const usedByMonth = new Map<string, number>();
  const earliest = [...keptDates].sort()[0];
  const cursor = new Date(
    Number(earliest.slice(0, 4)),
    Number(earliest.slice(5, 7)) - 1,
    Number(earliest.slice(8, 10)),
  );
  while (isoOf(cursor) <= end) {
    const date = isoOf(cursor);
    if (kept.has(date)) {
      run += 1;
    } else if (run > 0) {
      const monthKey = date.slice(0, 7);
      const used = usedByMonth.get(monthKey) ?? 0;
      if (used < FREEZES_PER_MONTH) {
        usedByMonth.set(monthKey, used + 1);
        frozen.add(date);
        run += 1;
      } else {
        run = 0;
      }
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return frozen;
}

function monthDaysFor(keptDates: string[], year: number, monthIndex: number, today: string): MonthDay[] {
  const isCurrent = `${year}-${pad2(monthIndex + 1)}` === today.slice(0, 7);
  if (isCurrent) {
    return keptDays(keptDates, today).month;
  }
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  const kept = new Set(keptDates);
  const frozen = frozenUpTo(keptDates, `${year}-${pad2(monthIndex + 1)}-${pad2(lastDay)}`);
  const days: MonthDay[] = [];
  for (let day = 1; day <= lastDay; day += 1) {
    const date = `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
    const state: MonthDay["state"] = kept.has(date) ? "kept" : frozen.has(date) ? "frozen" : "missed";
    days.push({ date, state });
  }
  return days;
}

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
  return new Date(year, monthNumber - 1, dayNumber)
    .toLocaleDateString("en-US", { month: "long", day: "numeric" })
    .toLowerCase();
}

function stateWords(day: MonthDay, today: string): string {
  if (day.state === "kept") return "kept";
  if (day.state === "frozen") return "bridged by a freeze";
  if (day.state === "missed") return "not kept";
  return day.date === today ? "today, nothing written yet" : "still to come";
}

function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The one line a settled day speaks: its state, then its private record when one exists. */
function dayDetail(day: MonthDay, stats: PrivateDayStats | undefined, today: string): string {
  const spoken = spokenDate(day.date);
  if (day.date === today && day.state === "future") {
    return `${spoken}, today. nothing written yet — one stitch keeps the day.`;
  }
  if (stats !== undefined) {
    return (
      `${spoken}, kept — ${counted(stats.words, "word", "words")} written, ` +
      `${counted(stats.stitches, "stitch", "stitches")}, ` +
      `${counted(stats.threadsOpened, "thread opened", "threads opened")}.`
    );
  }
  if (day.state === "kept") {
    return `${spoken}, kept.`;
  }
  if (day.state === "frozen") {
    return `${spoken}, bridged by a freeze. nothing written.`;
  }
  if (day.state === "missed") {
    return `${spoken}, not kept. nothing written.`;
  }
  return `${spoken}, still to come.`;
}

/** One legend entry: the symbol exactly as drawn, beside its meaning. */
function LegendItem({ symbol, term, gloss }: { symbol: ReactNode; term: string; gloss: string }): ReactNode {
  return (
    <li className="flex items-center gap-2">
      <span aria-hidden="true" className="flex w-4 shrink-0 items-center justify-center">
        {symbol}
      </span>
      <span className="font-mono text-meta">
        <span className="text-ink">{term}</span>{" "}
        <span className="text-ink-faint">{gloss}</span>
      </span>
    </li>
  );
}

export function YearKeptDays({
  keptDates,
  today,
  fromDate,
  statsByDate,
  summaryLines,
}: {
  keptDates: string[];
  today: string;
  fromDate?: string;
  statsByDate?: ReadonlyMap<string, PrivateDayStats>;
  summaryLines: string[];
}): ReactNode {
  const year = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7)) - 1;
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const monthKey = (monthIndex: number): string => `${year}-${pad2(monthIndex + 1)}`;
  const firstMonthKey = fromDate === undefined ? "" : fromDate.slice(0, 7);
  const beforeAccount = (monthIndex: number): boolean =>
    fromDate !== undefined && monthKey(monthIndex) < firstMonthKey;

  // Kept counts for the year strip, from the same per-month walk the
  // grid draws, so strip and calendar can never disagree.
  const keptByMonth = MONTHS.map((_, monthIndex) => {
    if (monthIndex > currentMonth || beforeAccount(monthIndex)) {
      return null;
    }
    return monthDaysFor(keptDates, year, monthIndex, today).filter((d) => d.state === "kept").length;
  });

  const shownMonth = monthDaysFor(keptDates, year, selectedMonth, today);
  const first = shownMonth[0];
  const offset = first === undefined ? 0 : new Date(year, selectedMonth, 1).getDay();
  const cells: Array<MonthDay | null> = [...Array.from({ length: offset }, () => null), ...shownMonth];
  const allWeeks: Array<Array<MonthDay | null>> = [];
  for (let index = 0; index < cells.length; index += 7) {
    allWeeks.push(cells.slice(index, index + 7));
  }
  // Weeks lying wholly before the account's first kept day collapse
  // away: a month the writer was not yet present for starts at their
  // first day, not at an empty row.
  const weeks = allWeeks.filter((week) =>
    week.some((day) => day !== null && (fromDate === undefined || day.date >= fromDate)),
  );

  const interactive = (day: MonthDay): boolean =>
    day.state !== "future" && (fromDate === undefined || day.date >= fromDate);
  const defaultDay =
    shownMonth.find((day) => day.date === today) ??
    [...shownMonth].filter(interactive).reverse()[0] ??
    first;
  const selected = shownMonth.find((day) => day.date === selectedDate) ?? defaultDay;
  const shownKept = shownMonth.filter((day) => day.state === "kept").length;

  return (
    <div className="flex flex-col gap-4">
      {/* Year strip: twelve quiet cells, tap a month to open it below. */}
      <div className="grid grid-cols-4 gap-1 sm:grid-cols-6" role="group" aria-label={`${year}, month by month`}>
        {MONTHS.map((name, monthIndex) => {
          const keptCount = keptByMonth[monthIndex];
          const isFuture = monthIndex > currentMonth;
          const disabled = isFuture || beforeAccount(monthIndex) || keptCount === null;
          const isSelected = monthIndex === selectedMonth;
          return (
            <button
              key={name}
              type="button"
              disabled={disabled}
              aria-pressed={isSelected}
              aria-label={
                isFuture
                  ? `${name} ${year}, still to come`
                  : `${name} ${year}, ${keptCount ?? 0} kept days`
              }
              onClick={() => {
                setSelectedMonth(monthIndex);
                setSelectedDate(null);
              }}
              className={cx(
                "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xs px-1 transition-colors duration-calm ease-ink",
                disabled
                  ? "text-ink-faint"
                  : "text-ink-soft hover:bg-ink-wash focus-visible:bg-ink-wash",
                isSelected && !disabled ? "bg-ink-wash text-ink" : "",
              )}
            >
              <span className="font-mono text-micro uppercase">{MONTH_SHORT[monthIndex]}</span>
              <span className="font-mono text-meta">
                {beforeAccount(monthIndex) ? "" : isFuture ? "·" : keptCount}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col">
        <div className="flex items-baseline justify-between gap-4 pb-1">
          <Text variant="micro">
            {MONTHS[selectedMonth]} {year}
          </Text>
          <Text variant="meta" className="text-ink-faint">
            {shownKept} kept
          </Text>
        </div>
        <div aria-hidden="true" className="grid grid-cols-7">
          {WEEKDAYS.map((day, index) => (
            <span
              key={`${day}-${index}`}
              className="flex items-center justify-center py-1.5 font-mono text-micro text-ink-faint"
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
                  aria-label={`${spokenDate(day.date)}, ${stateWords(day, today)}${statsByDate?.get(day.date) !== undefined ? `. ${dayDetail(day, statsByDate.get(day.date), today)}` : ""}`}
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

      {/* The settled day, on a reserved line so the legend never jumps. */}
      <Text variant="meta" className="min-h-5 text-ink-soft">
        {selected !== undefined ? dayDetail(selected, statsByDate?.get(selected.date), today) : ""}
      </Text>

      {/* Visual legend: each mark drawn as it appears above, with its meaning. */}
      <ul aria-label="what the marks mean" className="flex flex-wrap gap-x-6 gap-y-2 border-t border-rule pt-4">
        <LegendItem
          symbol={<span className="size-2 rounded-full bg-ink" />}
          term="kept."
          gloss="you wrote that day."
        />
        <LegendItem
          symbol={<span className="size-2 rounded-full bg-seal" />}
          term="today, kept."
          gloss="the seal marks today."
        />
        <LegendItem
          symbol={<span className="size-2 rounded-full border border-ink bg-transparent" />}
          term="bridged."
          gloss="a freeze covered the day."
        />
        <LegendItem
          symbol={<span className="h-px w-2 bg-rule-strong" />}
          term="not kept."
          gloss="nothing written."
        />
        <LegendItem
          symbol={<span className="size-1 rounded-full bg-rule-strong" />}
          term="still to come."
          gloss="the day is ahead."
        />
      </ul>

      {summaryLines.length > 0 ? (
        <div className="flex flex-col gap-1">
          {summaryLines.map((line) => (
            <Text key={line} variant="meta" className="text-ink-soft">
              {line}
            </Text>
          ))}
        </div>
      ) : null}
    </div>
  );
}
