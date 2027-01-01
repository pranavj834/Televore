import type { Metadata } from "next";
import LoadError from "@/components/LoadError";
import LibraryShows from "@/components/library/LibraryShows";
import { loadForPage } from "@/lib/catalog/load";
import { getMyLibrary } from "@/lib/personal/queries";

export const metadata: Metadata = { title: "Library | Televore", robots: { index: false } };

export default async function LibraryPage() {
  const loaded = await loadForPage(getMyLibrary, { where: "/library", doing: "loading a library" });
  if (loaded.ok) return <LibraryShows shows={loaded.data} />;
  return (
    <>
      <div className="head"><h1 className="h1">Library</h1></div>
      <LoadError problem={loaded.problem} reference={loaded.reference} subject="library" />
    </>
  );
}
