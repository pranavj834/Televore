"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import { clampDay, daysInMonth, fromDay, MONTHS, nearestDay, type Day, type Range } from "@/lib/personal/days";

const ROW = 40; // px; matches h-10
const SETTLED_MS = 120; // without scrolling
const YEARS_BACK = 100; // on the wheel, if nothing says when it first aired

// Month, day and year to scroll, as phones do. Only days that can be
// chosen are offered.
export default function DateWheels({ value, range, onChange }: { value: Day; range: Range; onChange: (day: Day) => void }) {
  const { year, month, day } = fromDay(clampDay(value, range));
  const last = fromDay(range.today);
  const first = range.earliest ? fromDay(range.earliest) : { year: Math.min(last.year - YEARS_BACK, year), month: 1, day: 1 };
  // The first and last year can begin and end halfway.
  const firstMonth = year === first.year ? first.month : 1;
  const lastMonth = year === last.year ? last.month : 12;
  const firstDate = year === first.year && month === first.month ? first.day : 1;
  const lastDate = year === last.year && month === last.month ? last.day : daysInMonth(year, month);
  const change = (y: number, m: number, d: number) => onChange(nearestDay(y, m, d, range));
  const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i));

  return (
    <div className="relative flex gap-2">
      <div aria-hidden="true" className="absolute inset-x-0 top-1/2 h-10 -translate-y-1/2 rounded-xl bg-pop-soft" />
      <Wheel label="Month" options={MONTHS.slice(firstMonth - 1, lastMonth)} index={month - firstMonth} onChange={(i) => change(year, firstMonth + i, day)} className="flex-[1.6]" />
      <Wheel label="Day" options={numbers(firstDate, lastDate)} index={day - firstDate} onChange={(i) => change(year, month, firstDate + i)} className="flex-1" />
      <Wheel label="Year" options={numbers(first.year, last.year)} index={year - first.year} onChange={(i) => change(first.year + i, month, day)} className="flex-1" />
    </div>
  );
}

// To the keyboard and screen readers, a number that goes up and down.
function Wheel({ label, options, index, onChange, className }: {
  label: string;
  options: string[];
  index: number;
  onChange: (index: number) => void;
  className: string;
}) {
  const wheel = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined); // set while it's moving

  const settle = useEffectEvent(() => {
    timer.current = undefined;
    const at = Math.min(options.length - 1, Math.max(0, Math.round(wheel.current!.scrollTop / ROW)));
    if (at !== index) onChange(at);
  });

  useEffect(() => {
    const element = wheel.current!;
    const onScroll = () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => settle(), SETTLED_MS);
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearTimeout(timer.current);
      element.removeEventListener("scroll", onScroll);
    };
  }, []);

  // Turns to a date chosen in another way, but never away from a finger.
  useLayoutEffect(() => {
    const element = wheel.current!;
    if (timer.current === undefined && Math.round(element.scrollTop / ROW) !== index) element.scrollTop = index * ROW;
  }, [index, options.length]);

  const turnTo = (next: number) => {
    const at = Math.min(options.length - 1, Math.max(0, next));
    clearTimeout(timer.current);
    timer.current = undefined;
    if (at !== index) onChange(at);
  };

  return (
    <div
      ref={wheel}
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={1}
      aria-valuemax={options.length}
      aria-valuenow={index + 1}
      aria-valuetext={options[index]}
      onKeyDown={(event) => {
        const step = { ArrowUp: -1, ArrowDown: 1, PageUp: -5, PageDown: 5, Home: -options.length, End: options.length }[event.key];
        if (step === undefined) return;
        event.preventDefault();
        turnTo(index + step);
      }}
      className={`wheel relative h-50 snap-y snap-mandatory overflow-y-scroll overscroll-contain py-20 text-center ${className}`}
    >
      {options.map((option, i) => (
        <div
          key={option}
          aria-hidden="true"
          onClick={() => turnTo(i)}
          className={`flex h-10 snap-center items-center justify-center text-lg ${i === index ? "font-semibold text-ink" : "text-ink-soft"}`}
        >
          {option}
        </div>
      ))}
    </div>
  );
}
