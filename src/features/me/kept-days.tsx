import type { ReactNode } from "react";
import { Text } from "@/ui";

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
        className="size-2 rounded-full border border-ink-soft bg-transparent"
      />
    );
  }
  if (day.state === "missed") {
    return (
      <span
        data-date={day.date}
        data-state={day.state}
        title={day.date}
        className="h-px w-2 bg-ink-soft"
      />
    );
  }
  return (
    <span
      data-date={day.date}
      data-state={day.state}
      title={day.date}
      className="size-2 rounded-full bg-ink-ghost"
    />
  );
}

function dayLabel(day: MonthDay): string {
  const year = Number(day.date.slice(0, 4));
  const monthNumber = Number(day.date.slice(5, 7));
  const dayNumber = Number(day.date.slice(8, 10));
  const spoken = new Date(year, monthNumber - 1, dayNumber).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
  });
  return `${spoken}, ${day.state}`;
}

/** One month of kept days: ink dots, hollow rings for freezes, faint dashes for misses. Cells are 2rem; only the weeks of the month render. */
export function KeptDays({ month, today }: { month: MonthDay[]; today: string }): ReactNode {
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

  return (
    <div className="flex w-fit flex-col gap-3">
      <Text variant="micro">{monthLabel}</Text>
      <div aria-hidden="true" className="flex flex-col gap-1">
        <div className="flex gap-1">
          {WEEKDAYS.map((day, index) => (
            <span
              key={`${day}-${index}`}
              className="flex size-8 items-center justify-center font-mono text-micro text-ink-faint"
            >
              {day}
            </span>
          ))}
        </div>
        {weeks.map((week, weekIndex) => (
          <div key={weekIndex} className="flex gap-1">
            {week.map((day, dayIndex) =>
              day === null ? (
                <span key={`blank-${dayIndex}`} className="size-8" />
              ) : (
                <span key={day.date} className="flex size-8 items-center justify-center">
                  <DayMark day={day} today={today} />
                </span>
              ),
            )}
          </div>
        ))}
      </div>
      <ul className="sr-only">
        {month.map((day) => (
          <li key={day.date}>{dayLabel(day)}</li>
        ))}
      </ul>
    </div>
  );
}
