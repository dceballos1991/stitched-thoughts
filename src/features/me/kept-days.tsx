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

/** One month of kept days: ink dots, hollow rings for freezes, faint dashes for misses. */
export function KeptDays({ month, today }: { month: MonthDay[]; today: string }): ReactNode {
  const first = month[0];
  const year = first === undefined ? 0 : Number(first.date.slice(0, 4));
  const monthNumber = first === undefined ? 1 : Number(first.date.slice(5, 7));
  const offset = new Date(year, monthNumber - 1, 1).getDay();
  const monthLabel = new Date(year, monthNumber - 1, 1).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  return (
    <div className="flex w-full max-w-64 flex-col gap-3">
      <Text variant="micro">{monthLabel}</Text>
      <div aria-hidden="true">
        <div className="grid grid-cols-7 gap-2">
          {WEEKDAYS.map((day, index) => (
            <span key={`${day}-${index}`} className="text-center font-mono text-micro text-ink-faint">
              {day}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-2">
          {Array.from({ length: offset }, (_, index) => (
            <span key={`blank-${index}`} className="size-2 justify-self-center" />
          ))}
          {month.map((day) => (
            <span key={day.date} className="flex items-center justify-center">
              <DayMark day={day} today={today} />
            </span>
          ))}
        </div>
      </div>
      <ul className="sr-only">
        {month.map((day) => (
          <li key={day.date}>{dayLabel(day)}</li>
        ))}
      </ul>
    </div>
  );
}
