"use client";

import { useState } from "react";
import { starFill } from "@/lib/personal/rating";
import { Star } from "./Stars";

// Five stars to click. They show `rating`, or up to where the mouse is.
export default function StarButtons({ rating, onRate }: { rating: string | null; onRate: (stars: number) => void }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const shown = hovered === null ? rating : String(hovered);
  return (
    <div role="group" aria-label="Stars" className="-mx-1 flex" onPointerLeave={() => setHovered(null)}>
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          data-star={star}
          aria-label={star === 1 ? "1 star" : `${star} stars`}
          aria-pressed={rating === String(star)}
          onPointerEnter={(event) => event.pointerType === "mouse" && setHovered(star)}
          onClick={() => {
            setHovered(null);
            onRate(star);
          }}
          className="p-1 transition-transform hover:scale-110 active:scale-95"
        >
          <Star fill={starFill(shown, star)} dashed={shown === null} className="size-8" />
        </button>
      ))}
    </div>
  );
}
