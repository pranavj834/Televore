import type { Metadata } from "next";
import Link from "next/link";
import LoadError from "@/components/LoadError";
import Artwork from "@/components/catalog/Artwork";
import PersonalPage, { NothingYet } from "@/components/personal/PersonalPage";
import { loadForPage } from "@/lib/catalog/load";
import { getMyLibrary } from "@/lib/personal/queries";

export const metadata: Metadata = { title: "Library | Afterwatch", robots: { index: false } };

export default async function LibraryPage() {
  const loaded = await loadForPage(getMyLibrary, { where: "/library", doing: "loading a library" });
  return (
    <PersonalPage title="Library" intro="The shows you’ve been watching. Only you can see this.">
      {!loaded.ok ? (
        <LoadError problem={loaded.problem} reference={loaded.reference} subject="library" />
      ) : loaded.data.length === 0 ? (
        <NothingYet>Your library is empty. Once you can log what you watch, those shows will appear here.</NothingYet>
      ) : (
        <ul className="mt-8 grid grid-cols-2 gap-6 sm:grid-cols-3 md:grid-cols-4">
          {loaded.data.map((show) => (
            <li key={show.id}>
              <Link href={show.href} className="group block">
                <Artwork
                  src={show.posterUrl}
                  alt=""
                  label={show.title}
                  shape="poster"
                  sizes="(min-width: 768px) 14rem, 45vw"
                  className="rounded-2xl"
                />
                <span className="mt-2 block font-semibold group-hover:text-pop group-hover:underline">{show.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PersonalPage>
  );
}
