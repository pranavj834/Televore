// Addresses of the show, season and episode pages. Our links have the number of
// a season or episode and its database ID, which the catalog update never
// changes: /shows/1/seasons/2-45/episodes/3-678. If the provider renumbers it,
// the ID still finds it. Addresses with only the numbers work too, and lead to
// whatever has that number now.

export type SeasonRef = { id: number; seasonNumber: number };
export type EpisodeRef = { id: number; episodeNumber: number };

export const showPath = (showId: number) => `/shows/${showId}`;

export const seasonPath = (showId: number, { id, seasonNumber }: SeasonRef) =>
  `${showPath(showId)}/seasons/${seasonNumber}-${id}`;

export const episodePath = (showId: number, season: SeasonRef, { id, episodeNumber }: EpisodeRef) =>
  `${seasonPath(showId, season)}/episodes/${episodeNumber}-${id}`;

// The largest value a PostgreSQL integer column can hold.
const MAX_ID = 2_147_483_647;

// Reads a number from part of a URL. Only plain whole numbers are accepted:
// "12", but not "012", "+12", "1.5", "1e3", " 12" or anything too big for the
// database. Returns null for anything else, which pages turn into a 404.
export function parseRouteNumber(segment: string, min = 0): number | null {
  if (!/^(0|[1-9][0-9]{0,9})$/.test(segment)) return null;
  const value = Number(segment);
  return value >= min && value <= MAX_ID ? value : null;
}

// Reads "3" or "3-678" from part of a URL: a number, and an ID if there is one.
export function parseNumberAndId(segment: string): { number: number; id: number | null } | null {
  const [first, second, ...rest] = segment.split("-");
  const number = parseRouteNumber(first);
  const id = second === undefined ? null : parseRouteNumber(second, 1);
  if (number === null || rest.length > 0 || (second !== undefined && id === null)) return null;
  return { number, id };
}

// The show's page on TVmaze, for attribution. Only TVmaze IDs are linked.
export function tvmazeUrl(externalId: string | null): string | null {
  const match = externalId?.match(/^tvmaze:([0-9]+)$/);
  return match ? `https://www.tvmaze.com/shows/${match[1]}` : null;
}
