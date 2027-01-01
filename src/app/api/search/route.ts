// The best matches for what's being typed in the search field. The same search as
// on the Shows page, and as public.

import { MAX_QUERY_LENGTH, namesOf } from "@/lib/catalog/browse";
import { formatYears } from "@/lib/catalog/format";
import { loadForPage } from "@/lib/catalog/load";
import { showPath } from "@/lib/catalog/paths";
import { getSearchableShows } from "@/lib/catalog/queries";
import { isComplete } from "@/lib/personal/progress";
import { loadMyFacts } from "@/lib/personal/queries";
import { searchShows } from "@/lib/search/searchShows";

export type Suggestion = { id: number; title: string; href: string; poster: string | null; note: string };

const SUGGESTIONS = 6;
// What it says depends on who asks, and on what's typed: nobody should keep it.
const headers = { "cache-control": "private, no-store" };

export async function GET(request: Request) {
  const query = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, MAX_QUERY_LENGTH).replace(/\p{Surrogate}/gu, "");
  if (query === "") return Response.json([], { headers });
  const loaded = await loadForPage(async (): Promise<Suggestion[]> => {
    const all = await getSearchableShows();
    const shows = searchShows(all, query).results.slice(0, SUGGESTIONS).map(({ show }) => show);
    const [names, facts] = [namesOf(shows, all), await loadMyFacts(shows.map(({ id }) => id))];
    return shows.map((show) => {
      const { watched = 0, aired = 0 } = facts.get(show.id) ?? {};
      const progress = watched === 0 ? null : isComplete({ watched, aired }) ? "Watched" : `${watched} of ${aired} watched`;
      return {
        id: show.id,
        title: names.get(show.id)!,
        href: showPath(show.id),
        poster: show.posterUrl,
        note: [formatYears(show.premiereDate, show.endDate, show.status), progress].filter(Boolean).join(" · "),
      };
    });
  }, { where: "/api/search", doing: "suggesting shows", searchLength: query.length }); // not the search itself, which is private
  return loaded.ok ? Response.json(loaded.data, { headers }) : Response.json(null, { status: 503, headers });
}
