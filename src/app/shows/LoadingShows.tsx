// Shown while the shows are loading. The second message appears by itself after
// a few seconds. That is done with CSS (see globals.css), so that it works even
// if the page's JavaScript hasn't loaded yet.
export default function LoadingShows() {
  return (
    <div role="status" data-coming className="font-semibold">
      <p>Loading shows…</p>
      <p className="appear-after-3s mt-1">This is taking longer than usual.</p>
    </div>
  );
}
