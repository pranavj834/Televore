import Link from "next/link";
import LoadError from "@/components/LoadError";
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
    return <p className="mt-6 text-gray-600">There are no shows here yet.</p>;
  }
  const rows = search
    ? search.results
    : shows.map((show) => ({ show, reason: undefined }));

  return (
    <>
      {search && (
        <p className="mt-4 text-gray-600">
          <span role="status">{describeResults(query, search)}</span>{" "}
          <Link href="/shows" className="text-blue-600 underline">
            Show all
          </Link>
        </p>
      )}

      {rows.length > 0 && (
        <>
          <ul className="mt-6 divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white">
            {rows.map(({ show, reason }) => (
              <li key={show.id} className="px-4 py-3">
                {show.title}
                {reason && (
                  <span className="block text-sm text-gray-600">{reason}</span>
                )}
              </li>
            ))}
          </ul>
          {/* Required by the catalog's license; see prisma/data/README.md. */}
          <p className="mt-4 text-sm text-gray-600">
            Show data from{" "}
            <a href="https://www.tvmaze.com" className="underline">
              TVmaze
            </a>
            , licensed under{" "}
            <a
              href="https://creativecommons.org/licenses/by-sa/4.0/"
              className="underline"
            >
              CC BY-SA 4.0
            </a>
            .
          </p>
        </>
      )}
    </>
  );
}
