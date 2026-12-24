"use client";

import { useState } from "react";
import { isLongReview } from "@/lib/personal/entry";

// Someone's own review, cut off at first if it's long.
export default function Review({ text }: { text: string }) {
  const [whole, setWhole] = useState(false);
  const long = isLongReview(text);
  return (
    <div>
      <p className={`wrap-anywhere whitespace-pre-line ${long && !whole ? "line-clamp-6" : ""}`}>{text}</p>
      {long && (
        <button
          type="button"
          aria-expanded={whole}
          onClick={() => setWhole(!whole)}
          className="mt-1 text-sm font-semibold text-ink-soft underline-offset-2 hover:text-pop hover:underline"
        >
          {whole ? "Less" : "More"}
        </button>
      )}
    </div>
  );
}
