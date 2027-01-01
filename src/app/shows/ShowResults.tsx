import Link from "@/components/shell/Link";
import LoadError from "@/components/LoadError";
import TvmazeCredit from "@/components/catalog/TvmazeCredit";
import WatchlistError from "@/components/personal/WatchlistError";
import ShowWall, { type WallShow } from "@/components/shows/ShowWall";
import { filterOf, FILTERS, namesOf, OTHER, pageOf, showsPath, sortShows, type Sort } from "@/lib/catalog/browse";
import { formatRating, formatYears, plural, summarize } from "@/lib/catalog/format";
import { loadForPage } from "@/lib/catalog/load";
import { lookOf } from "@/lib/catalog/looks";
import { showPath } from "@/lib/catalog/paths";
import { getDescriptions, getSearchableShows } from "@/lib/catalog/queries";
import { loadMyFacts, loadMyWatchlistIds } from "@/lib/personal/queries";
import { searchShows, type SearchResults } from "@/lib/search/searchShows";

export type Wanted = { query: string; genre: string | null; sort: Sort | null; filter: string | null; page?: string };

async function loadResults({ query, genre, sort, filter, page: wantedPage }: Wanted) {
  const all = (await getSearchableShows(query !== "")).map((show) => ({ ...show, color: lookOf(show.externalId).color }));
  const search: SearchResults<(typeof all)[number]> | null = query === "" ? null : searchShows(all, query);
  const reasons = new Map(search?.results.map(({ show, reason }) => [show.id, reason]));
  const inGenre = (search ? search.results.map(({ show }) => show) : all).filter((show) => genre === null || show.genres.includes(genre));
  const matching = inGenre.filter((show) => filter === null || filterOf(show.title) === filter);
  const { page, pages, shown } = pageOf<(typeof all)[number]>(sort === null ? matching : sortShows(matching, sort), wantedPage);

  const ids = shown.map((show) => show.id);
  const [facts, descriptions] = await Promise.all([loadMyFacts(ids), getDescriptions(ids)]);
  const names = namesOf(shown, all);
  return {
    isEmpty: all.length === 0,
    count: matching.length,
    isClosest: search?.isClosest ?? false,
    letters: new Set(inGenre.map((show) => filterOf(show.title))),
    page,
    pages,
    shows: shown.map((show): WallShow => {
      const its = facts.get(show.id);
      return {
        id: show.id,
        title: names.get(show.id)!,
        href: showPath(show.id),
        posterUrl: show.posterUrl,
        glowUrl: show.glowUrl,
        wide: lookOf(show.externalId).wide,
        color: show.color,
        origin: [formatYears(show.premiereDate, show.endDate, show.status), show.network ?? show.country].filter(Boolean).join(" · "),
        genres: [...show.genres].sort().join(", "),
        description: summarize(descriptions.get(show.id) ?? null, 400) ?? null,
        size: [its && plural(its.seasons, "season"), its && plural(its.episodes, "episode")].filter(Boolean).join(" · "),
        rating: formatRating(show.externalRating),
        watched: its?.watched ?? 0,
        aired: its?.aired ?? 0,
        reason: reasons.get(show.id),
      };
    }),
  };
}

function describeResults({ query, genre }: Wanted, count: number, isClosest: boolean) {
  const where = genre === null ? "" : ` in ${genre}`;
  if (count === 0) return `No shows found for “${query}”${where}.`;
  if (isClosest) return `Closest ${count === 1 ? "match" : "matches"} for “${query}”${where}:`;
  return `${count} ${count === 1 ? "show" : "shows"} found for “${query}”${where}.`;
}

// Neither of these throws, except Next.js's own signals. What's wrong is said in the
// results rather than in error.tsx, so that the filters stay.
export const loadShowResults = (wanted: Wanted) =>
  Promise.all([
    loadMyWatchlistIds(),
    loadForPage(() => loadResults(wanted), { where: "/shows", doing: "loading shows", searchLength: wanted.query.length }), // not the search itself, which is private
  ]);

export default async function ShowResults({ wanted, coming }: { wanted: Wanted; coming: ReturnType<typeof loadShowResults> }) {
  const { query, genre, sort, filter } = wanted;
  const [mine, loaded] = await coming;
  if (!loaded.ok) return <LoadError problem={loaded.problem} reference={loaded.reference} />;

  const { isEmpty, count, isClosest, letters, page, pages, shows } = loaded.data;
  if (isEmpty) return <div className="sheet none"><p>There are no shows here yet.</p></div>;
  const saved = mine.ok ? mine.data : null;
  const pagePath = (number: number) => showsPath({ query, genre, sort: filter ? null : sort, filter, page: number });

  return (
    <>
      {query !== "" && <p role="status" className="mb-4 font-semibold wrap-anywhere">{describeResults(wanted, count, isClosest)}</p>}

      {query === "" && sort === "title" && (
        <nav aria-label="Shows by first letter" className="letters">
          <ul>
            {[null, ...FILTERS].map((option) => {
              const label = option === null ? "All" : option === OTHER ? "Other alphabets" : option;
              return (
                <li key={label}>
                  {option === null || letters.has(option) ? (
                    <Link href={option === null ? showsPath({ genre, sort }) : showsPath({ genre, filter: option })} aria-current={option === filter ? "page" : undefined}>{label}</Link>
                  ) : (
                    <span>{label}<span className="sr-only"> (no shows)</span></span>
                  )}
                </li>
              );
            })}
          </ul>
        </nav>
      )}

      {!mine.ok && shows.length > 0 && <WatchlistError reference={mine.reference} />}
      {shows.length > 0 ? (
        // The key: nothing carries over to another list, or another person.
        <ShowWall key={`${saved?.owner} ${shows.map(({ id }) => id)}`} shows={shows} saved={saved && shows.filter(({ id }) => saved.ids.has(id)).map(({ id }) => id)} />
      ) : (
        query === "" && <div className="sheet none"><p>No shows{genre && ` in ${genre}`}{filter && ` under ${filter === OTHER ? "other alphabets" : filter}`}.</p></div>
      )}
      {genre !== null && shows.length === 0 && <p className="mt-4"><Link href={showsPath({ query, sort })} className="btn main">Show all genres</Link></p>}

      {pages > 1 && (
        <nav aria-label="Pages of shows" className="pages">
          {page > 1 && <Link rel="prev" href={pagePath(page - 1)} className="btn">Previous</Link>}
          <span>{page} of {pages}</span>
          {page < pages && <Link rel="next" href={pagePath(page + 1)} className="btn">Next</Link>}
        </nav>
      )}
      <div className="credit"><TvmazeCredit /></div>
    </>
  );
}
