import type { Metadata } from "next";
import LoadError from "@/components/LoadError";
import WatchlistShows from "@/components/personal/WatchlistShows";
import { loadForPage } from "@/lib/catalog/load";
import { getMyWatchlist } from "@/lib/personal/queries";

export const metadata: Metadata = { title: "Watchlist | Televore", robots: { index: false } };

export default async function WatchlistPage() {
  const loaded = await loadForPage(getMyWatchlist, { where: "/watchlist", doing: "loading a watchlist" });
  // The key: nothing carries over to another person.
  if (loaded.ok) return <WatchlistShows key={loaded.data.owner} shows={loaded.data.shows} />;
  return (
    <>
      <div className="head"><h1 className="h1">Watchlist</h1></div>
      <LoadError problem={loaded.problem} reference={loaded.reference} subject="watchlist" />
    </>
  );
}
