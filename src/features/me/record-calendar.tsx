"use client";

// The kept-days record, minimalist: a month label with quiet
// arrows over one month of small marks — ink dots for kept days,
// hollow rings for rest days, faint dashes for days not kept —
// headed by weekday letters (s m t w t f s) and with no day
// numbers except today and the selected day. No card, border or
// background; swipe (or the arrows, or the arrow keys) moves
// between months, and tap, hover or focus settles the day's
// quiet line under the grid. Month states replay the domain
// freeze walk (chronological, so a past month never changes)
// stopped at each month's own end. User words say "rest day",
// never "freeze".
import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { FREEZES_PER_MONTH } from "@/domain/rules";
import type { PrivateDayStats } from "@/data/client";
import { IconButton, Text, cx } from "@/ui";

type MonthDay = { date: string; state: "kept" | "bridged" | "missed" | "future" };

const WEEKDAYS = ["s", "m", "t", "w", "t", "f", "s"] as const;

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
 * Rest days are allocated with the domain walk (chronological,
 * two per month, only inside a run), stopped at the month's
 * end — so a past month reads exactly as it read when it was
 * current. The current month stops at today; an unkept today is
 * still to come.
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
  if (state === "bridged") return "rested";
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
        className={isTodayKept ? "size-2 rounded-full bg-seal" : "size-2 rounded-full bg-ink"}
      />
    );
  }
  if (day.state === "bridged") {
    return (
      <span
        data-date={day.date}
        data-state={day.state}
        className="size-2 rounded-full border border-ink bg-transparent"
      />
    );
  }
  if (day.state === "missed") {
    return <span data-date={day.date} data-state={day.state} className="h-px w-2 bg-rule-strong" />;
  }
  return <span data-date={day.date} data-state={day.state} className="size-1 rounded-full bg-rule-strong" />;
}

function LegendSwatch({ state }: { state: "kept" | "today" | "bridged" | "missed" | "future" }): ReactNode {
  if (state === "kept") {
    return <span aria-hidden="true" className="size-2 rounded-full bg-ink" />;
  }
  if (state === "today") {
    return <span aria-hidden="true" className="size-2 rounded-full bg-seal" />;
  }
  if (state === "bridged") {
    return <span aria-hidden="true" className="size-2 rounded-full border border-ink bg-transparent" />;
  }
  if (state === "missed") {
    return <span aria-hidden="true" className="h-px w-2 bg-rule-strong" />;
  }
  return <span aria-hidden="true" className="size-1 rounded-full bg-rule-strong" />;
}

/**
 * The visual key, always visible: each mark drawn at calendar
 * size beside its bold name and one-line meaning, like a graph
 * legend, with the rest-day allowance spelled out once.
 */
export function RecordLegend(): ReactNode {
  const items: { state: "kept" | "today" | "bridged" | "missed" | "future"; label: string; meaning: string }[] = [
    { state: "kept", label: "kept.", meaning: "you wrote that day." },
    { state: "today", label: "today, kept.", meaning: "the seal marks today." },
    { state: "bridged", label: "rested.", meaning: "a rest day covered it." },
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
      <Text variant="meta" className="text-ink-faint">
        two rest days a month, so one missed day never breaks your run.
      </Text>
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
  // The mark's state leads: only a kept day carries a written
  // record, so a rested day never reads as kept however the
  // record is seeded.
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
      heading: `${spokenDate(day.date)}, rested.`,
      meta: "a rest day covered it.",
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
  restDaysLeft,
  statsByDate,
}: {
  keptDates: readonly string[];
  today: string;
  fromDate: string;
  restDaysLeft: number;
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

  // Swipe between months: the grid follows the pointer a little
  // (with resistance past the turn threshold), then snaps back —
  // or settles into the neighbouring month when the drag passes
  // the threshold. Capture is taken only once the drag is real,
  // so a plain tap still selects its day. The transform is
  // written imperatively (no inline style object): the track
  // carries the transition classes, the drag overrides them.
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ id: number; startX: number; captured: boolean } | null>(null);
  const suppressClickRef = useRef(false);

  const dragThreshold = (): number => {
    const width = trackRef.current?.clientWidth ?? 0;
    return width > 0 ? Math.max(40, width * 0.18) : 48;
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    dragRef.current = { id: event.pointerId, startX: event.clientX, captured: false };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    const track = trackRef.current;
    if (drag === null || track === null || event.pointerId !== drag.id) {
      return;
    }
    const dx = event.clientX - drag.startX;
    if (!drag.captured) {
      if (Math.abs(dx) < 8) {
        return;
      }
      drag.captured = true;
      try {
        track.setPointerCapture(event.pointerId);
      } catch {
        /* capture is best-effort; moves still land on the track */
      }
    }
    const threshold = dragThreshold();
    const magnitude = Math.abs(dx);
    const follow =
      magnitude <= threshold
        ? dx
        : Math.sign(dx) * (threshold + (magnitude - threshold) * 0.35);
    track.style.transition = "none";
    track.style.transform = `translateX(${follow}px)`;
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    const track = trackRef.current;
    if (drag === null || event.pointerId !== drag.id) {
      return;
    }
    dragRef.current = null;
    const dx = event.clientX - drag.startX;
    if (track !== null) {
      track.style.transition = "";
      track.style.transform = "";
    }
    if (Math.abs(dx) >= dragThreshold()) {
      // A completed swipe must not also select the day it
      // started on; the click that follows is swallowed once.
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      shiftMonth(dx < 0 ? 1 : -1);
    }
  };

  const onSectionKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const delta =
      event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (delta === 0 || (delta < 0 && !canPrev) || (delta > 0 && !canNext)) {
      return;
    }
    event.preventDefault();
    shiftMonth(delta);
    // Turning the month unmounts the focused day; put focus on
    // the settled day of the new month (today when it has one,
    // else its last day) so the keys keep turning months.
    window.setTimeout(() => {
      const buttons = trackRef.current?.querySelectorAll<HTMLButtonElement>("button[data-date]");
      if (buttons === undefined || buttons.length === 0) {
        return;
      }
      const settled =
        [...buttons].find((button) => button.dataset.date === today) ??
        buttons[buttons.length - 1];
      settled.focus();
    }, 0);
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
  const summary = `${monthLabelOf(view.year, view.month)}: ${spoken.filter((day) => day.state === "kept").length} kept, ${spoken.filter((day) => day.state === "bridged").length} rested, ${spoken.filter((day) => day.state === "missed").length} not kept.`;

  const settleDay = (date: string): void => {
    if (dragRef.current?.captured === true || suppressClickRef.current) {
      return;
    }
    setSelectedDate(date);
  };

  const dayNumber = (day: MonthDay): ReactNode => {
    const shown = day.date === today || selected?.date === day.date;
    return (
      <span
        aria-hidden="true"
        className={cx(
          "font-mono text-micro leading-none",
          shown ? (day.date === today ? "text-ink" : "text-ink-soft") : "invisible",
        )}
      >
        {Number(day.date.slice(8, 10))}
      </span>
    );
  };

  return (
    <section
      data-testid="record-sheet"
      aria-label="kept days record"
      className="flex flex-col gap-5"
      onKeyDown={onSectionKeyDown}
    >
      <div className="flex w-full max-w-sm items-center justify-between gap-4">
        <Text as="h2" variant="title">
          {monthLabelOf(view.year, view.month)}
        </Text>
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

      <div
        ref={trackRef}
        data-testid="record-track"
        className="w-full max-w-sm touch-pan-y transition-transform duration-calm ease-ink will-change-transform select-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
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
              if (!interactive(day)) {
                return (
                  <span key={day.date} aria-hidden="true" className="flex h-11 flex-col items-center justify-center gap-1 sm:h-12">
                    {dayNumber(day)}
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
                  onMouseEnter={() => settleDay(day.date)}
                  onFocus={() => settleDay(day.date)}
                  onClick={() => settleDay(day.date)}
                  className={cx(
                    "flex h-11 w-full flex-col items-center justify-center gap-1 rounded-xs transition-colors duration-calm ease-ink hover:bg-ink-wash focus-visible:bg-ink-wash sm:h-12",
                    selected?.date === day.date ? "bg-ink-wash" : "",
                  )}
                >
                  {dayNumber(day)}
                  <DayMark day={day} today={today} />
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <div data-testid="day-panel" aria-live="polite" className="flex flex-col gap-1">
        <Text variant="meta" className="text-ink-soft">
          <span className="text-ink">{panel.heading}</span>
          {panel.meta !== null ? <span>{` ${panel.meta}`}</span> : null}
        </Text>
        <Text variant="meta" className="text-ink-faint">
          {`${restDaysLeft} ${restDaysLeft === 1 ? "rest day" : "rest days"} left this month.`}
        </Text>
      </div>

      <RecordLegend />

      <p className="sr-only">{summary}</p>
      <ul aria-label={`${monthLabelOf(view.year, view.month)}, kept days`} className="sr-only">
        {spoken.map((day) => (
          <li key={day.date}>{`${spokenDate(day.date)}, ${stateWord(day.state)}`}</li>
        ))}
      </ul>
    </section>
  );
}
