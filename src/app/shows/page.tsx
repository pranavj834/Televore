import Form from "next/form";
import { Suspense } from "react";
import LoadingShows from "./LoadingShows";
import ShowResults from "./ShowResults";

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

  return (
    <div>
      <h1 className="text-3xl font-bold">Shows</h1>
      <Form action="/shows" role="search" className="mt-6 flex gap-3">
        {/* The key resets the field when the URL changes, for example after
            going back or clicking "Shows" in the navbar. */}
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

      {/* The rest of the page appears at once, even if the database is slow.
          The key shows the loading message again for each new search. */}
      <Suspense key={query} fallback={<LoadingShows />}>
        <ShowResults query={query} />
      </Suspense>
    </div>
  );
}
