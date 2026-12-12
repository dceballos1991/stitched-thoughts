import { useState, type ReactNode } from "react";
import { Button, Text } from "@/ui";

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

function dayLabel(day: MonthDay): string {
  const year = Number(day.date.slice(0, 4));
  const monthNumber = Number(day.date.slice(5, 7));
  const dayNumber = Number(day.date.slice(8, 10));
  const spoken = new Date(year, monthNumber - 1, dayNumber).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
  });
  return `${spoken}, ${day.state === "missed" ? "not kept" : day.state}`;
}

/**
 * One month of kept days: ink dots, hollow rings for freezes, faint
 * dashes for days not kept. Cells are 2rem; only the weeks of the month
 * render. `fromDate` (the account's first kept day, or today before the
 * first kept day) bounds both the grid and the spoken list: days before
 * the account existed render blank and are never called not kept
 * (ruling R3). The legend stays available under the grid as a quiet
 * "what the marks mean." disclosure, open on first view.
 */
export function KeptDays({
  month,
  today,
  fromDate,
}: {
  month: MonthDay[];
  today: string;
  fromDate?: string;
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
              day === null || (fromDate !== undefined && day.date < fromDate) ? (
                <span key={day === null ? `blank-${dayIndex}` : day.date} className="size-8" />
              ) : (
                <span key={day.date} className="flex size-8 items-center justify-center">
                  <DayMark day={day} today={today} />
                </span>
              ),
            )}
          </div>
        ))}
      </div>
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
