// Works out how much of a season or show someone has watched. A season or show
// has no "watched" mark of its own: it's watched when all episodes that are out are.

import type { EpisodeItem } from "@/lib/catalog/episodeItems";

export type Progress = { aired: number; watched: number };

// Episodes that aren't out, or may not be, don't count (see isOut in listing.ts).
// They aren't marked with their season either (see markWatched in changes.ts).
export function progressOf(
  episodes: Pick<EpisodeItem, "key" | "isOut">[],
  watchedKeys: Iterable<string>,
): Progress {
  const watched = new Set(watchedKeys);
  const aired = episodes.filter((episode) => episode.isOut);
  return { aired: aired.length, watched: aired.filter((episode) => watched.has(episode.key)).length };
}

export const isComplete = ({ aired, watched }: Progress) => aired > 0 && watched === aired;
