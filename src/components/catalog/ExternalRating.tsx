// TVmaze's average rating, styled and labelled so it can't be mistaken for the
// visitor's own rating. Shows nothing when TVmaze has no rating.
export default function ExternalRating({
  rating,
  size = "large",
}: {
  rating: string | null;
  size?: "large" | "small";
}) {
  if (rating === null) return null;
  if (size === "small") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sun/70 px-2 py-0.5 text-xs font-semibold text-ink">
        <span aria-hidden="true">★</span>
        {rating}
        <span className="sr-only"> out of 10 on TVmaze</span>
      </span>
    );
  }
  return (
    <div className="inline-flex items-center gap-3 rounded-2xl bg-sun px-4 py-2 text-ink shadow-[0_6px_20px_-8px] shadow-sun">
      <span aria-hidden="true" className="text-xl">★</span>
      <span>
        <span className="font-display text-3xl leading-none font-semibold">{rating}</span>
        <span className="text-sm font-medium"> / 10</span>
      </span>
      <span className="border-l border-ink/20 pl-3 text-xs leading-tight font-semibold tracking-wide uppercase">
        TVmaze
        <br />
        rating
      </span>
    </div>
  );
}
