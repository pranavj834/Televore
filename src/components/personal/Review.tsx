"use client";

import { useState } from "react";
import { isLongReview } from "@/lib/personal/entry";

// Someone's own review, cut off at first if it's long.
export default function Review({ text, isOpen = false }: { text: string; isOpen?: boolean }) {
  const [whole, setWhole] = useState(isOpen);
  const long = isLongReview(text);
  return (
    <div className="review">
      <p className={`quote ${long && !whole ? "line-clamp-6" : ""}`}>{text}</p>
      {long && (
        <button
          type="button"
          aria-expanded={whole}
          onClick={() => setWhole(!whole)}
          className="more-link"
        >
          {whole ? "Less" : "More"}
        </button>
      )}
    </div>
  );
}
