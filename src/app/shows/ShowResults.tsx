import Link from "next/link";
import LoadError from "@/components/LoadError";
import TvmazeCredit from "@/components/catalog/TvmazeCredit";
import WatchlistButton from "@/components/personal/WatchlistButton";
import WatchlistError from "@/components/personal/WatchlistError";
import { filterOf, FILTERS, OTHER, pageOf, showsPath, sortByTitle } from "@/lib/catalog/browse";
import { formatOrigin, plural } from "@/lib/catalog/format";
import { showPath } from "@/lib/catalog/paths";
import { loadMyWatchlistIds } from "@/lib/personal/queries";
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

export default async function ShowResults({ query, filter, page: wantedPage }: { query: string; filter: string | null; page?: string }) {
  let loaded: Awaited<ReturnType<typeof loadResults>>;
  const watchlist = loadMyWatchlistIds(); // at the same time; never throws, except Next.js's own signals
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
  const mine = await watchlist;
  const saved = mine.ok ? mine.data : null;
  if (shows.length === 0) {
    return <p className="mt-6 text-ink-soft">There are no shows here yet.</p>;
  }
  const rows = search
    ? search.results
    : shows.filter((show) => filter === null || filterOf(show.title) === filter).map((show) => ({ show, reason: undefined }));
  const { page, pages, shown } = pageOf<(typeof rows)[number]>(rows, wantedPage);
  const used = new Set(shows.map((show) => filterOf(show.title)));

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

      {!search && shows.length > 0 && (
        <nav aria-label="Shows by first letter" className="mt-6">
          <ul className="flex flex-wrap gap-1 text-sm font-semibold">
            {[null, ...FILTERS].map((option) => {
              const label = option === null ? "All" : option === OTHER ? "Other alphabets" : option;
              const shape = "grid h-8 min-w-8 place-items-center rounded-full px-2";
              return (
                <li key={label}>
                  {option === null || used.has(option) ? (
                    <Link
                      href={showsPath({ filter: option })}
                      aria-current={option === filter ? "page" : undefined}
                      className={`${shape} transition-colors hover:bg-ink hover:text-paper aria-[current=page]:bg-pop aria-[current=page]:text-paper`}
                    >
                      {label}
                    </Link>
                  ) : (
                    <span className={`${shape} text-ink-soft/50`}>
                      {label}
                      <span className="sr-only"> (no shows)</span>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-sm text-ink-soft">
            {plural(rows.length, "show")}
            {filter && ` under ${filter === OTHER ? "other alphabets" : filter}`}
          </p>
        </nav>
      )}

      {rows.length > 0 && (
        <>
          {!mine.ok && <WatchlistError reference={mine.reference} />}
          <ul className="mt-6 divide-y divide-line overflow-hidden rounded-2xl bg-white/70 ring-1 ring-line">
            {shown.map(({ show, reason }) => (
              <li key={show.id} className="flex flex-wrap items-center transition-colors hover:bg-paper-deep">
                <Link
                  href={showPath(show.id)}
                  className="group flex min-w-0 flex-1 items-center gap-4 px-4 py-3"
                >
                  <span className="min-w-0 flex-1 wrap-anywhere">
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
                {saved && <WatchlistButton key={saved.owner} compact showId={show.id} title={show.title} saved={saved.ids.has(show.id)} />}
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <nav aria-label="Pages of shows" className="mt-6 flex items-center justify-between gap-4 font-semibold">
              <span className="flex-1">
                {page > 1 && <Link rel="prev" href={showsPath({ query, filter, page: page - 1 })} className="hover:text-pop hover:underline">← Previous</Link>}
              </span>
              <span className="text-sm font-normal text-ink-soft">{page} of {pages}</span>
              <span className="flex-1 text-right">
                {page < pages && <Link rel="next" href={showsPath({ query, filter, page: page + 1 })} className="hover:text-pop hover:underline">Next →</Link>}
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
