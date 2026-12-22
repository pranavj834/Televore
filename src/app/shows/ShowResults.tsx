import Link from "next/link";
import LoadError from "@/components/LoadError";
import TvmazeCredit from "@/components/catalog/TvmazeCredit";
import { showPath } from "@/lib/catalog/paths";
import prisma from "@/lib/prisma";
import { searchShows, type SearchResults } from "@/lib/search/searchShows";
import { logServerError } from "@/lib/serverErrors";

async function loadResults(query: string) {
  const shows = await prisma.show.findMany({
    select: { id: true, title: true, externalId: true, description: true },
  });

  // Prisma's orderBy can't ignore case, so sort here instead.
  shows.sort((a, b) =>
    a.title.localeCompare(b.title, "en", { sensitivity: "base" }),
  );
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

export default async function ShowResults({ query }: { query: string }) {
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

      {rows.length > 0 && (
        <>
          <ul className="mt-6 divide-y divide-line overflow-hidden rounded-2xl bg-white/70 ring-1 ring-line">
            {rows.map(({ show, reason }) => (
              <li key={show.id}>
                <Link
                  href={showPath(show.id)}
                  className="group flex items-center gap-4 px-4 py-3 transition-colors hover:bg-paper-deep"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-display text-lg font-semibold group-hover:text-pop">
                      {show.title}
                    </span>
                    {reason && <span className="block text-sm text-ink-soft">{reason}</span>}
                  </span>
                  <span aria-hidden="true" className="text-ink-soft transition-transform group-hover:translate-x-1 group-hover:text-pop">
                    →
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-4">
            <TvmazeCredit />
          </div>
        </>
      )}
    </>
  );
}
