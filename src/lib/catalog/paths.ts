// Addresses of the show, season and episode pages. A show is identified by its
// database ID, which the catalog import never changes; seasons and episodes by
// their numbers within it, which is also how the import matches them.

export const showPath = (showId: number) => `/shows/${showId}`;

export const seasonPath = (showId: number, seasonNumber: number) =>
  `${showPath(showId)}/seasons/${seasonNumber}`;

export const episodePath = (showId: number, seasonNumber: number, episodeNumber: number) =>
  `${seasonPath(showId, seasonNumber)}/episodes/${episodeNumber}`;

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

// The show's page on TVmaze, for attribution. Only TVmaze IDs are linked.
export function tvmazeUrl(externalId: string | null): string | null {
  const match = externalId?.match(/^tvmaze:([0-9]+)$/);
  return match ? `https://www.tvmaze.com/shows/${match[1]}` : null;
}
