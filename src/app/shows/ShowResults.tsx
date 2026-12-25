import Link from "next/link";
import LoadError from "@/components/LoadError";
import TvmazeCredit from "@/components/catalog/TvmazeCredit";
import { letterOf, letterPages, pageOf, showsPath, sortByTitle } from "@/lib/catalog/browse";
import { formatOrigin } from "@/lib/catalog/format";
import { showPath } from "@/lib/catalog/paths";
import prisma from "@/lib/prisma";
import { searchShows, type SearchResults } from "@/lib/search/searchShows";
import { logServerError } from "@/lib/serverErrors";

async function loadResults(query: string) {
  const shows = await prisma.show.findMany({
    // Descriptions are most of the text, and only needed for searching.
    select: { id: true, title: true, externalId: true, premiereDate: true, country: true, network: true, description: query !== "" },
  }).then(sortByTitle);
  const search: SearchResults<(typeof shows)[number]> | null =
    query === "" ? null : searchShows(shows, query);
  return { shows, search };
}

function describeResults(query: string, { results, isClosest }: SearchResults<unknown>) {
  const { length } = results;
  if (length === 0) return `No shows found for “${query}”.`;
  if (isClosest) return `Closest ${length === 1 ? "match" : "matches"} for “${query}”:`;
  return `${length} ${length === 1 ? "show" : "shows"} found for “${query}”.`;
}

export default async function ShowResults({ query, page: wantedPage }: { query: string; page?: string }) {
  let loaded: Awaited<ReturnType<typeof loadResults>>;
  try {
    loaded = await loadResults(query);
  } catch (error) {
    // Handled here rather than in error.tsx, so that the search field stays.
    const { problem, reference } = logServerError(error, {
      where: "/shows",
      doing: "loading shows",
      searchLength: query.length, // not the search itself, which is private
    });
    return <LoadError problem={problem} reference={reference} />;
  }

  const { shows, search } = loaded;
  if (shows.length === 0) {
    return <p className="mt-6 text-ink-soft">There are no shows here yet.</p>;
  }
  const rows = search
    ? search.results
    : shows.map((show) => ({ show, reason: undefined }));
  const { page, pages, shown } = pageOf<(typeof rows)[number]>(rows, wantedPage);
  const letters = !search && pages > 1 ? letterPages(shows) : [];

  return (
    <>
      {search && (
        <p className="mt-4 text-ink-soft">
          <span role="status">{describeResults(query, search)}</span>{" "}
          <Link href="/shows" className="text-pop underline underline-offset-2">
            Show all
          </Link>
        </p>
      )}

      {letters.length > 0 && (
        <nav aria-label="Shows by first letter" className="mt-6">
          <ul className="flex flex-wrap gap-1">
            {letters.map((letter) => (
              <li key={letter.letter}>
                <Link
                  href={`${showsPath("", letter.page)}#letter-${letter.letter}`}
                  className="grid size-8 place-items-center rounded-full text-sm font-semibold transition-colors hover:bg-ink hover:text-paper"
                >
                  {letter.letter}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {rows.length > 0 && (
        <>
          <ul className="mt-6 divide-y divide-line overflow-hidden rounded-2xl bg-white/70 ring-1 ring-line">
            {shown.map(({ show, reason }, index) => (
              <li
                key={show.id}
                id={!search && (index === 0 || letterOf(shown[index - 1].show.title) !== letterOf(show.title)) ? `letter-${letterOf(show.title)}` : undefined}
                className="scroll-mt-24"
              >
                <Link
                  href={showPath(show.id)}
                  className="group flex items-center gap-4 px-4 py-3 transition-colors hover:bg-paper-deep"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-display text-lg font-semibold group-hover:text-pop">
                      {show.title}
                    </span>
                    <span className="block text-sm text-ink-soft">{formatOrigin(show)}</span>
                    {reason && <span className="block text-sm text-ink-soft">{reason}</span>}
                  </span>
                  <span aria-hidden="true" className="text-ink-soft transition-transform group-hover:translate-x-1 group-hover:text-pop">
                    →
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <nav aria-label="Pages of shows" className="mt-6 flex items-center justify-between gap-4 font-semibold">
              <span className="flex-1">
                {page > 1 && <Link rel="prev" href={showsPath(query, page - 1)} className="hover:text-pop hover:underline">← Previous</Link>}
              </span>
              <span className="text-sm font-normal text-ink-soft">{page} of {pages}</span>
              <span className="flex-1 text-right">
                {page < pages && <Link rel="next" href={showsPath(query, page + 1)} className="hover:text-pop hover:underline">Next →</Link>}
              </span>
            </nav>
          )}
          <div className="mt-4">
            <TvmazeCredit />
          </div>
        </>
      )}
    </>
  );
}
