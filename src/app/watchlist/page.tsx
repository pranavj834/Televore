import type { Metadata } from "next";
import LoadError from "@/components/LoadError";
import PersonalPage from "@/components/personal/PersonalPage";
import WatchlistShows from "@/components/personal/WatchlistShows";
import { loadForPage } from "@/lib/catalog/load";
import { getMyWatchlist } from "@/lib/personal/queries";

export const metadata: Metadata = { title: "Watchlist | Afterwatch", robots: { index: false } };

export default async function WatchlistPage() {
  const loaded = await loadForPage(getMyWatchlist, { where: "/watchlist", doing: "loading a watchlist" });
  return (
    <PersonalPage title="Watchlist" intro="Shows you’ve saved. Only you can see this.">
      {loaded.ok ? (
        // The key: nothing carries over to another person.
        <WatchlistShows key={loaded.data.owner} shows={loaded.data.shows} />
      ) : (
        <LoadError problem={loaded.problem} reference={loaded.reference} subject="watchlist" />
      )}
    </PersonalPage>
  );
}
