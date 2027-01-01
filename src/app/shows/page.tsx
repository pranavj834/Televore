import Link from "@/components/shell/Link";
import { Suspense } from "react";
import ShowFilters from "@/components/shows/ShowFilters";
import { MAX_QUERY_LENGTH, parseFilter, parseSort, showsPath } from "@/lib/catalog/browse";
import { loadForPage } from "@/lib/catalog/load";
import { getGenres } from "@/lib/catalog/queries";
import LoadingShows from "./LoadingShows";
import ShowResults, { loadShowResults } from "./ShowResults";

// A loading message that's gone again at once only makes a page restless: it's for
// when the shows take longer than this.
const SOON_MS = 400;

type Props = { searchParams: Promise<{ [key: string]: string | string[] | undefined }> };

// A URL like ?q=a&q=b gives an array; use the first value.
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function ShowsPage({ searchParams }: Props) {
  // Reading searchParams also makes Next.js render this page on each visit, so
  // the list always comes from the database and is never saved at build time.
  const params = await searchParams;
  const page = first(params.page);
  const query = (first(params.q) ?? "")
    .trim()
    .slice(0, MAX_QUERY_LENGTH)
    .replace(/\p{Surrogate}/gu, ""); // half an emoji, if the limit cut one
  const genre = first(params.genre)?.slice(0, MAX_QUERY_LENGTH) || null;

  // Letters go with the order of titles, and a search always covers all of them.
  const chosen = parseSort(first(params.sort));
  const letter = query === "" && (chosen === null || chosen === "title") ? parseFilter(first(params.letter)) : null;
  // Null for a search: the best match first.
  const sort = chosen ?? (query !== "" ? null : letter !== null ? "title" : "color");

  const wanted = { query, genre, sort, filter: letter, page };
  const coming = loadShowResults(wanted);
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([coming, new Promise((resolve) => (timer = setTimeout(resolve, SOON_MS)))]).finally(() => clearTimeout(timer));

  return (
    <>
      <div className="head">
        <h1 className="h1 wrap-anywhere">{query === "" ? "Shows" : `Shows matching “${query}”`}</h1>
        <div className="acts">
          {query !== "" && <Link href={showsPath({ genre })} className="btn">Clear search</Link>}
          <ShowFilters genres={loadGenres()} place={{ query, genre, sort, filter: letter }} />
        </div>
      </div>

      {/* The rest of the page appears soon, even if the database is slow.
          The key shows the loading message again for each new search, order or page. */}
      <Suspense key={[query, genre, sort, letter, page].join("\n")} fallback={<LoadingShows />}>
        <ShowResults wanted={wanted} coming={coming} />
      </Suspense>
    </>
  );
}

// If the genres can't be loaded, the list itself says what's wrong.
async function loadGenres() {
  const genres = await loadForPage(getGenres, { where: "/shows", doing: "loading genres" });
  return genres.ok ? genres.data : [];
}
