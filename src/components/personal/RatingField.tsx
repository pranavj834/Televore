"use client";

import { useId } from "react";
import { parseRating } from "@/lib/personal/rating";
import StarButtons from "./StarButtons";

const SMALL = "text-sm font-semibold text-ink-soft underline-offset-2 hover:text-ink hover:underline";

// The stars and the number are one value: what's typed. Changing either
// changes both.
export default function RatingField({ value, onChange }: { value: string; onChange: (typed: string) => void }) {
  const id = useId();
  const parsed = parseRating(value);
  const rating = parsed.ok ? parsed.rating : null;
  const problem = parsed.ok || /^[.,]$/.test(value) ? null : parsed.problem; // "." may become ".5"

  return (
    <div>
      <label htmlFor={id} className="label">Rating</label>
      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
        <StarButtons rating={rating} onRate={(stars) => onChange(String(stars))} />
        <span className="flex items-baseline gap-1.5">
          <input
            id={id}
            name="rating"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            inputMode="decimal"
            autoComplete="off"
            aria-invalid={problem ? true : undefined}
            aria-describedby={`${id}-note`}
            className="field field-sizing-content w-auto! max-w-56 min-w-23 text-center text-xl font-bold! lining-nums"
          />
          <span className="text-sm text-ink-soft">/ 5</span>
        </span>
        {value !== "" && <button type="button" onClick={() => onChange("")} className={SMALL}>Clear</button>}
      </div>
      <p id={`${id}-note`} role="status" className={`hint empty:hidden ${problem ? "wrong" : ""}`}>
        {problem ?? (rating === "0" && "Zero stars. It knows what it did.")}
      </p>
    </div>
  );
}
