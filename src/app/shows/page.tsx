import Form from "next/form";
import { Suspense } from "react";
import LoadingShows from "./LoadingShows";
import ShowResults from "./ShowResults";
import { parseFilter } from "@/lib/catalog/browse";

const MAX_QUERY_LENGTH = 100;

export default async function ShowsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // Reading searchParams also makes Next.js render this page on each visit, so
  // the list always comes from the database and is never saved at build time.
  const { q, page: pages, letter } = await searchParams;
  const page = Array.isArray(pages) ? pages[0] : pages;
  // A URL like ?q=a&q=b gives an array; use the first value.
  const query = ((Array.isArray(q) ? q[0] : q) ?? "")
    .trim()
    .slice(0, MAX_QUERY_LENGTH)
    .replace(/\p{Surrogate}/gu, ""); // half an emoji, if the limit cut one

  // A search always covers the whole catalog.
  const filter = query === "" ? parseFilter(Array.isArray(letter) ? letter[0] : letter) : null;

  return (
    <div>
      <h1 className="font-display text-5xl font-semibold tracking-tight">Shows</h1>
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
          className="min-w-0 flex-1 rounded-full border border-line bg-white px-5 py-2.5 focus:border-ink focus:outline-none"
        />
        <button
          type="submit"
          className="rounded-full bg-ink px-5 py-2.5 font-medium text-paper hover:bg-pop"
        >
          Search
        </button>
      </Form>

      {/* The rest of the page appears at once, even if the database is slow.
          The key shows the loading message again for each new search, letter or page. */}
      <Suspense key={`${query} ${filter} ${page}`} fallback={<LoadingShows />}>
        <ShowResults query={query} filter={filter} page={page} />
      </Suspense>
    </div>
  );
}
