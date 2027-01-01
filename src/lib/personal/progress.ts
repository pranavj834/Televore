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

// Where someone stands with a show: what they dropped (see getDropped in facts.ts), or
// what follows from what they watched. Null if they haven't started it.
export type Status = "WATCHING" | "DROPPED" | "FINISHED";
export const statusOf = (progress: Progress, isDropped: boolean): Status | null =>
  isDropped ? "DROPPED" : isComplete(progress) ? "FINISHED" : progress.watched > 0 ? "WATCHING" : null;

// What to watch next, as getNextEpisodes in facts.ts: the first unwatched episode
// after the latest one watched, or if there is none, the first one missed. The
// episodes are in order. Returns its key.
export function nextEpisode(episodes: Pick<EpisodeItem, "key" | "isOut">[], watchedKeys: Iterable<string>): string | null {
  const watched = new Set(watchedKeys);
  const reached = episodes.findLastIndex(({ key }) => watched.has(key));
  const isNext = ({ key, isOut }: Pick<EpisodeItem, "key" | "isOut">) => isOut && !watched.has(key);
  return (episodes.slice(reached + 1).find(isNext) ?? episodes.find(isNext))?.key ?? null;
}

// Whole hours, and at least one: these are estimates.
export const toHours = (minutes: number) => Math.max(1, Math.round(minutes / 60));
