"use client";

import { useId, useRef, useState, useSyncExternalStore } from "react";
import { formatDay, type Day, type Range } from "@/lib/personal/days";
import Calendar from "./Calendar";
import DateWheels from "./DateWheels";

const PHONE = "(max-width: 639px), (pointer: coarse)";
const watchScreen = (onChange: () => void) => {
  const query = matchMedia(PHONE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

const QUIET = "text-sm font-semibold text-ink-soft underline-offset-2 hover:text-pop hover:underline";

// The day something was finished, or none. Opens a calendar, or wheels to
// scroll on phones and tablets.
export default function DateField({ value, range, onChange }: { value: Day | null; range: Range; onChange: (day: Day | null) => void }) {
  const { today } = range;
  const id = useId();
  const phone = useSyncExternalStore(watchScreen, () => matchMedia(PHONE).matches, () => false);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  return (
    <div>
      <p id={`${id}-label`} className="text-sm font-semibold text-ink">Finished on</p>
      <div className="mt-1.5 flex items-center gap-4">
        <button
          ref={button}
          id={`${id}-value`}
          type="button"
          data-date={value ?? "none"}
          aria-labelledby={`${id}-label ${id}-value`}
          aria-expanded={open}
          aria-controls={open ? `${id}-picker` : undefined}
          onClick={() => {
            if (!open && phone && value === null) onChange(today); // wheels always show a day
            setOpen(!open);
          }}
          className="group flex min-w-48 cursor-pointer items-center gap-2.5 rounded-xl border border-ink-soft/40 bg-white px-3.5 py-2 text-ink transition-colors hover:border-ink hover:bg-paper-deep aria-expanded:border-ink"
        >
          <svg aria-hidden="true" viewBox="0 0 20 20" className="size-5 shrink-0 text-pop" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4.5" width="14" height="12.5" rx="2.5" />
            <path d="M3 8.5h14M7 2.8v3.4M13 2.8v3.4" />
          </svg>
          {value === null ? "No date" : formatDay(value)}
          <svg aria-hidden="true" viewBox="0 0 16 16" className="ml-auto size-4 text-ink-soft transition-transform group-aria-expanded:rotate-180" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m3.5 6 4.5 4.5L12.5 6" />
          </svg>
        </button>
        <button
          type="button"
          onClick={() => {
            onChange(value === null ? today : null);
            close();
          }}
          className={QUIET}
        >
          {value === null ? "Today" : "No date"}
        </button>
      </div>
      {open && (
        <div id={`${id}-picker`} className="mt-3 rounded-2xl border border-line bg-white p-3">
          {phone ? (
            <DateWheels value={value ?? today} range={range} onChange={onChange} />
          ) : (
            <Calendar
              value={value}
              range={range}
              onPick={(day) => {
                onChange(day);
                close();
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
