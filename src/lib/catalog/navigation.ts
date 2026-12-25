// Works out which season comes before and after the current one.

// The seasons either side of the current one, including announced seasons
// that have no episodes yet, since they have pages too.
export function adjacentSeasons<T extends { seasonNumber: number }>(
  seasons: T[],
  seasonNumber: number,
): { previous: T | null; next: T | null } {
  const sorted = [...seasons].sort((a, b) => a.seasonNumber - b.seasonNumber);
  const index = sorted.findIndex((season) => season.seasonNumber === seasonNumber);
  if (index === -1) return { previous: null, next: null };
  return { previous: sorted[index - 1] ?? null, next: sorted[index + 1] ?? null };
}
