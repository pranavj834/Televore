"use client";

import { useId } from "react";
import { parseRating } from "@/lib/personal/rating";
import StarButtons from "./StarButtons";

const SMALL = "text-sm font-semibold text-ink-soft underline-offset-2 hover:text-pop hover:underline";

// The stars and the number are one value: what's typed. Changing either
// changes both.
export default function RatingField({ value, onChange }: { value: string; onChange: (typed: string) => void }) {
  const id = useId();
  const parsed = parseRating(value);
  const rating = parsed.ok ? parsed.rating : null;
  const problem = parsed.ok || /^[.,]$/.test(value) ? null : parsed.problem; // "." may become ".5"

  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold text-ink">Rating</label>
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
            className="w-20 rounded-xl border border-line bg-white px-3 py-1.5 text-center font-display text-xl font-semibold text-ink lining-nums hover:border-ink-soft/60 focus:border-ink focus:outline-2 focus:outline-offset-2 focus:outline-pop aria-invalid:border-pop"
          />
          <span className="text-sm text-ink-soft">/ 5</span>
        </span>
        {value !== "" && <button type="button" onClick={() => onChange("")} className={SMALL}>Clear</button>}
      </div>
      <p id={`${id}-note`} role="status" className={`text-sm ${problem ? "font-medium text-pop" : "text-ink-soft italic"}`}>
        {problem ?? (rating === "0" && "Zero stars. It knows what it did.")}
      </p>
    </div>
  );
}
