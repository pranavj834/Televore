// Works out how much of a season or show someone has watched. A season or show
// has no "watched" mark of its own: it's watched when all its aired episodes are.

import type { EpisodeItem } from "@/lib/catalog/episodeItems";

export type Progress = { aired: number; watched: number };

// Episodes that haven't aired, or that have no date yet, don't count: they
// aren't marked with their season either (see setWatched in changes.ts).
export function progressOf(
  episodes: Pick<EpisodeItem, "key" | "airDate" | "upcoming">[],
  watchedKeys: Iterable<string>,
): Progress {
  const watched = new Set(watchedKeys);
  const aired = episodes.filter((episode) => episode.airDate !== null && !episode.upcoming);
  return { aired: aired.length, watched: aired.filter((episode) => watched.has(episode.key)).length };
}

export const isComplete = ({ aired, watched }: Progress) => aired > 0 && watched === aired;
