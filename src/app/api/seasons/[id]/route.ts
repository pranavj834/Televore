// A season's episodes, for the season list of shows that have too many
// episodes to send them all with the page. Public, like the pages themselves.

import { toEpisodeItem } from "@/lib/catalog/episodeItems";
import { loadForPage } from "@/lib/catalog/load";
import { parseRouteNumber } from "@/lib/catalog/paths";
import { getSeasonEpisodes } from "@/lib/catalog/queries";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const seasonId = parseRouteNumber((await params).id, 1);
  if (seasonId === null) return Response.json(null, { status: 404 });
  const loaded = await loadForPage(() => getSeasonEpisodes(seasonId), {
    where: "/api/seasons/[id]",
    doing: "loading a season's episodes",
    seasonId,
  });
  if (!loaded.ok) return Response.json(null, { status: 503 });
  const season = loaded.data;
  if (!season) return Response.json(null, { status: 404 });
  return Response.json(season.episodes.map((episode) => toEpisodeItem(season.showId, season, episode, season.listing)));
}
