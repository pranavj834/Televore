import { starFill } from "@/lib/personal/rating";

const PATH = "M12.0 3.2L14.6 9.2L21.1 9.8L16.2 14.2L17.6 20.6L12.0 17.2L6.4 20.6L7.8 14.2L2.9 9.8L9.4 9.2Z";

// One star, filled from the left by `fill` (0 to 1). Dashed: not rated.
export function Star({ fill, dashed, className = "size-5" }: { fill: number; dashed: boolean; className?: string }) {
  const star = (paint: string) => (
    <svg viewBox="0 0 24 24" className={`${className} max-w-none`} fill={paint} stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeDasharray={dashed ? "2.6 2.6" : undefined}>
      <path d={PATH} />
    </svg>
  );
  return (
    <span aria-hidden="true" className="relative block text-pop">
      {star("none")}
      {/* The star itself goes from 2 to 22 of the 24 units its picture is wide. */}
      <span className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: fill === 0 ? 0 : `${((2 + 20 * fill) / 24) * 100}%` }}>
        {star("currentColor")}
      </span>
    </span>
  );
}

// Someone's own rating: coral and out of 5, unlike TVmaze's.
export default function Stars({ rating }: { rating: string }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2">
      <span className="flex">
        {[1, 2, 3, 4, 5].map((star) => (
          <Star key={star} fill={starFill(rating, star)} dashed={false} />
        ))}
      </span>
      {/* However many decimals there are, all of them are shown. */}
      <span className="min-w-0 font-display text-lg leading-tight font-semibold wrap-anywhere lining-nums text-ink">
        {rating}
        <span className="sr-only"> out of 5</span>
      </span>
    </span>
  );
}
