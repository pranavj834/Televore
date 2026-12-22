// Works out which season or episode comes before and after the current one.

export type SeasonOutline = {
  seasonNumber: number;
  episodes: { episodeNumber: number; title: string | null }[];
};

export type EpisodeRef = { seasonNumber: number; episodeNumber: number; title: string | null };

// The episodes either side of the current one, across seasons: the episode
// after a season finale is the next season's premiere. Seasons without
// episodes are skipped.
export function adjacentEpisodes(
  seasons: SeasonOutline[],
  seasonNumber: number,
  episodeNumber: number,
): { previous: EpisodeRef | null; next: EpisodeRef | null } {
  const all = [...seasons]
    .sort((a, b) => a.seasonNumber - b.seasonNumber)
    .flatMap((season) =>
      [...season.episodes]
        .sort((a, b) => a.episodeNumber - b.episodeNumber)
        .map((episode) => ({ seasonNumber: season.seasonNumber, ...episode })),
    );
  const index = all.findIndex(
    (episode) => episode.seasonNumber === seasonNumber && episode.episodeNumber === episodeNumber,
  );
  if (index === -1) return { previous: null, next: null };
  return { previous: all[index - 1] ?? null, next: all[index + 1] ?? null };
}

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
