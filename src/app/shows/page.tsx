import Form from "next/form";
import Link from "next/link";
import prisma from "@/lib/prisma";
import { searchShows, type SearchResults } from "@/lib/search/searchShows";

const MAX_QUERY_LENGTH = 100;

export default async function ShowsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // Reading searchParams also makes Next.js render this page on each visit, so
  // the list always comes from the database and is never saved at build time.
  const { q } = await searchParams;
  // A URL like ?q=a&q=b gives an array; use the first value.
  const query = ((Array.isArray(q) ? q[0] : q) ?? "")
    .trim()
    .slice(0, MAX_QUERY_LENGTH)
    .replace(/\p{Surrogate}/gu, ""); // half an emoji, if the limit cut one

  const shows = await prisma.show.findMany({
    select: { id: true, title: true, externalId: true, description: true },
  });

  // Prisma's orderBy can't ignore case, so sort here instead.
  shows.sort((a, b) =>
    a.title.localeCompare(b.title, "en", { sensitivity: "base" }),
  );

  const { results, isClosest }: SearchResults<(typeof shows)[number]> =
    query === ""
      ? { results: shows.map((show) => ({ show, kind: "title", reason: "" })), isClosest: false }
      : searchShows(shows, query);

  return (
    <div>
      <h1 className="text-3xl font-bold">Shows</h1>
      {shows.length === 0 ? (
        <p className="mt-3 text-gray-600">There are no shows here yet.</p>
      ) : (
        <>
          <Form action="/shows" role="search" className="mt-6 flex gap-3">
            {/* The key resets the field when the URL changes, for example
                after going back or clicking "Shows" in the navbar. */}
            <input
              key={query}
              type="search"
              name="q"
              defaultValue={query}
              maxLength={MAX_QUERY_LENGTH}
              placeholder="Search by title, character or description"
              aria-label="Search shows by title, character or description"
              className="min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-4 py-2"
            />
            <button
              type="submit"
              className="rounded-lg bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700"
            >
              Search
            </button>
          </Form>

          {query !== "" && (
            <p className="mt-4 text-gray-600">
              {results.length === 0
                ? `No shows found for “${query}”.`
                : isClosest
                  ? `Closest ${results.length === 1 ? "match" : "matches"} for “${query}”:`
                  : `${results.length} ${results.length === 1 ? "show" : "shows"} found for “${query}”.`}{" "}
              <Link href="/shows" className="text-blue-600 underline">
                Show all
              </Link>
            </p>
          )}

          {results.length > 0 && (
            <>
              <ul className="mt-6 divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white">
                {results.map(({ show, reason }) => (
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
      )}
    </div>
  );
}
