"use client";

import { useEffect, useRef, useState } from "react";
import {
  addDays, addMonths, clampDay, daysInMonth, firstDay, firstWeekday, formatFullDay, fromDay, MONTHS, nearestDay, toDay,
  type Day, type Range,
} from "@/lib/personal/days";

const CELL =
  "rounded-xl text-sm font-medium transition-colors hover:bg-ink/10 disabled:text-ink-soft/40 disabled:hover:bg-transparent " +
  "aria-current:font-bold aria-current:underline aria-pressed:bg-ink aria-pressed:font-semibold aria-pressed:text-paper";
const decadeOf = (year: number) => Math.floor(year / 10) * 10;

// A month of days. Its title zooms out to the months of the year, and then to
// the years of the decade. With the keyboard: arrows, Page Up and Down, Home and End.
export default function Calendar({ value, range, onPick }: { value: Day | null; range: Range; onPick: (day: Day) => void }) {
  const { today } = range;
  const [cursor, setCursor] = useState<Day>(clampDay(value ?? today, range)); // the day the keyboard is on; its month is shown
  const [view, setView] = useState<"days" | "months" | "years">("days");
  const box = useRef<HTMLDivElement>(null);
  const moved = useRef(false); // follow the cursor with the keyboard focus
  const { year, month, day } = fromDay(cursor);
  const [first, last] = [firstDay(range), today];
  const [firstYear, lastYear] = [fromDay(first).year, fromDay(last).year];
  const decade = decadeOf(year);

  useEffect(() => {
    if (moved.current) box.current?.querySelector<HTMLElement>("[data-cursor=true]")?.focus();
    moved.current = false;
  }, [cursor, view]);

  const moveTo = (next: Day, nextView = view) => {
    moved.current = true;
    setCursor(clampDay(next, range));
    setView(nextView);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const weekday = (firstWeekday(year, month) + day - 1) % 7;
    const next = {
      ArrowLeft: () => addDays(cursor, -1),
      ArrowRight: () => addDays(cursor, 1),
      ArrowUp: () => addDays(cursor, -7),
      ArrowDown: () => addDays(cursor, 7),
      Home: () => addDays(cursor, -weekday),
      End: () => addDays(cursor, 6 - weekday),
      PageUp: () => addMonths(cursor, event.shiftKey ? -12 : -1, range),
      PageDown: () => addMonths(cursor, event.shiftKey ? 12 : 1, range),
    }[event.key];
    if (!next) return;
    event.preventDefault();
    moveTo(next());
  };

  const step = { days: 1, months: 12, years: 120 }[view];
  const title = view === "days" ? `${MONTHS[month - 1]} ${year}` : view === "months" ? `${year}` : `${decade}s`;
  const atStart = view === "days" ? cursor.slice(0, 7) === first.slice(0, 7) : view === "months" ? year === firstYear : decade === decadeOf(firstYear);
  const atEnd = view === "days" ? cursor.slice(0, 7) === last.slice(0, 7) : view === "months" ? year === lastYear : decade === decadeOf(lastYear);
  const arrow = (label: string, path: string, months: number, stop: boolean) => (
    <button
      type="button"
      aria-label={label}
      aria-disabled={stop}
      onClick={() => !stop && setCursor(addMonths(cursor, months, range))}
      className="grid size-10 place-items-center rounded-xl hover:bg-ink/10 aria-disabled:opacity-30 aria-disabled:hover:bg-transparent"
    >
      <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={path} />
      </svg>
    </button>
  );

  return (
    <div ref={box} data-calendar={view}>
      <div className="flex items-center justify-between">
        {arrow("Earlier", "m10 3-5 5 5 5", -step, atStart)}
        <button
          type="button"
          aria-live="polite"
          aria-disabled={view === "years"}
          onClick={() => view !== "years" && moveTo(cursor, view === "days" ? "months" : "years")}
          className="rounded-xl px-4 py-1.5 text-lg font-bold tracking-tight hover:bg-ink/10 aria-disabled:cursor-default aria-disabled:hover:bg-transparent"
        >
          {title}
        </button>
        {arrow("Later", "m6 3 5 5-5 5", step, atEnd)}
      </div>

      {view === "days" && (
        <div role="group" aria-label={title} onKeyDown={onKeyDown} className="mt-1 grid grid-cols-7 text-center">
          {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((name) => (
            <span key={name} aria-hidden="true" className="py-1 text-xs text-ink-soft">{name}</span>
          ))}
          {Array.from({ length: daysInMonth(year, month) }, (_, i) => {
            const date = toDay(year, month, i + 1);
            return (
              <button
                key={date}
                type="button"
                data-day={date}
                data-cursor={date === cursor}
                tabIndex={date === cursor ? 0 : -1}
                disabled={date < first || date > last}
                aria-label={formatFullDay(date)}
                aria-pressed={date === value}
                aria-current={date === today ? "date" : undefined}
                onClick={() => onPick(date)}
                className={`h-9 ${CELL}`}
                style={i === 0 ? { gridColumnStart: firstWeekday(year, month) + 1 } : undefined}
              >
                {i + 1}
              </button>
            );
          })}
        </div>
      )}

      {view === "months" && (
        <div role="group" aria-label={title} className="mt-2 grid grid-cols-3 gap-1">
          {MONTHS.map((name, i) => (
            <button
              key={name}
              type="button"
              data-cursor={i + 1 === month}
              disabled={toDay(year, i + 1, daysInMonth(year, i + 1)) < first || toDay(year, i + 1, 1) > last}
              aria-label={`${name} ${year}`}
              aria-pressed={value?.slice(0, 7) === toDay(year, i + 1, 1).slice(0, 7)}
              onClick={() => moveTo(nearestDay(year, i + 1, day, range), "days")}
              className={`h-12 ${CELL}`}
            >
              {name.slice(0, 3)}
            </button>
          ))}
        </div>
      )}

      {view === "years" && (
        <div role="group" aria-label={title} className="mt-2 grid grid-cols-5 gap-1">
          {Array.from({ length: 10 }, (_, i) => decade + i).map((y) => (
            <button
              key={y}
              type="button"
              data-cursor={y === year}
              disabled={y < firstYear || y > lastYear}
              aria-pressed={value !== null && fromDay(value).year === y}
              onClick={() => moveTo(nearestDay(y, month, day, range), "months")}
              className={`h-12 ${CELL}`}
            >
              {y}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
