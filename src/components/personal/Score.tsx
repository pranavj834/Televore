// Someone's own rating in short: a star and exactly the number they gave.
export default function Score({ rating }: { rating: string | null }) {
  if (rating === null) return null;
  return (
    <span className="score" title={rating.length > 6 ? rating : undefined}>
      <svg viewBox="0 0 20 19.5" aria-hidden="true">
        <path d="M10 1.6l2.6 5.5 6 .8-4.4 4.2 1.1 6L10 15.2 4.7 18.1l1.1-6L1.4 7.9l6-.8z" />
      </svg>
      <span className="n">
        <span className="sr-only">Rated </span>
        {rating}
        <span className="sr-only"> out of 5</span>
      </span>
    </span>
  );
}
