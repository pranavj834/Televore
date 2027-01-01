"use client";

import { useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { formatDay, type Day, type Range } from "@/lib/personal/days";
import Calendar from "./Calendar";
import DateWheels from "./DateWheels";

const PHONE = "(max-width: 639px), (pointer: coarse)";
const watchScreen = (onChange: () => void) => {
  const query = matchMedia(PHONE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

const QUIET = "text-sm font-semibold text-ink-soft underline-offset-2 hover:text-ink hover:underline";

// In a form that scrolls, on a small screen.
const showAll = (picker: HTMLElement | null) => picker?.scrollIntoView({ block: "nearest" });

// The day something was finished, or none. Opens a calendar, or wheels to
// scroll on phones and tablets. `children` go beside it.
export default function DateField({ value, range, onChange, children }: { value: Day | null; range: Range; onChange: (day: Day | null) => void; children?: ReactNode }) {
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
      <p id={`${id}-label`} className="label">Finished on</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-3">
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
          className="field group flex w-auto! min-w-52 items-center gap-2.5 transition-colors"
        >
          <svg aria-hidden="true" viewBox="0 0 20 20" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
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
        {children && <div className="sm:ml-auto">{children}</div>}
      </div>
      {open && (
        <div id={`${id}-picker`} ref={showAll} className="mt-3 scroll-m-3 rounded-2xl bg-white p-3 ring-1 ring-ink/10">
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
