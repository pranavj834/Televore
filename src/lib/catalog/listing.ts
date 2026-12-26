// What the provider's list of a show says, and what it leaves open. TVmaze has
// seasons without episodes, episodes without dates, and whole years missing.
// Nothing is filled in here: these only decide what can honestly be said.

import { isUpcoming, isYear } from "./format";

// What's needed of the show to judge one of its seasons or episodes.
export type Listing = {
  ended: boolean;
  lastAired: number; // the latest season with an episode that has aired, or -1
};

type Dated = { airDate: Date | null };
type ListedSeason = { seasonNumber: number; premiereDate: Date | null; episodes: (Dated & { episodeNumber: number })[] };

export const hasAired = ({ airDate }: Dated) => airDate !== null && !isUpcoming(airDate);

export const listingOf = (status: string | null, seasons: { seasonNumber: number; episodes: Dated[] }[]): Listing => ({
  ended: status === "Ended",
  lastAired: Math.max(-1, ...seasons.filter(({ episodes }) => episodes.some(hasAired)).map(({ seasonNumber }) => seasonNumber)),
});

// Whether an episode is out, and so counts towards progress. One without a date
// may still be on its way, but not if the show has ended or a later season aired.
export const isOut = (episode: Dated, seasonNumber: number, { ended, lastAired }: Listing) =>
  episode.airDate === null ? ended || seasonNumber < lastAired : !isUpcoming(episode.airDate);

// The first day any of these can have been seen. Unknown if one that's out has
// no date: it may have come before the others.
export const firstAirDay = (episodes: { airDay: string | null; isOut: boolean }[]) =>
  episodes.some(({ airDay, isOut }) => airDay === null && isOut)
    ? null
    : (episodes.flatMap(({ airDay }) => airDay ?? []).sort()[0] ?? null);

// A season without episodes is only upcoming if it has a date. Otherwise it
// may be ("undated"), or the episodes are simply missing.
export type SeasonState = "listed" | "upcoming" | "undated" | "missing";
export function seasonState({ seasonNumber, premiereDate, episodes }: ListedSeason, { ended, lastAired }: Listing): SeasonState {
  if (episodes.length > 0) return "listed";
  if (isUpcoming(premiereDate)) return "upcoming";
  return premiereDate === null && !ended && seasonNumber > lastAired ? "undated" : "missing";
}

// The first and last dates of a season's episodes. The provider's own dates for
// a season often disagree with those.
export function airDates(episodes: Dated[]): { first: Date; last: Date } | null {
  const dates = episodes.flatMap(({ airDate }) => airDate ?? []).sort((a, b) => Number(a) - Number(b));
  return dates.length > 0 ? { first: dates[0], last: dates.at(-1)! } : null;
}

// The next thing with a date: an episode, or else a season.
export function nextUp(seasons: ListedSeason[]) {
  return seasons
    .flatMap(({ seasonNumber, premiereDate, episodes }) => [
      ...episodes.map(({ episodeNumber, airDate }) => ({ seasonNumber, episodeNumber, date: airDate })),
      ...(episodes.length === 0 ? [{ seasonNumber, episodeNumber: null, date: premiereDate }] : []),
    ])
    .filter((item): item is typeof item & { date: Date } => isUpcoming(item.date))
    .sort((a, b) => Number(a.date) - Number(b.date))[0] ?? null;
}

const skips = (numbers: number[]) => new Set(numbers).size > 0 && Math.max(...numbers) - Math.min(...numbers) + 1 > new Set(numbers).size;

// Numbers skipped between seasons that have episodes: [1991, 1992, 2006].
export function skippedSeasons(seasons: { seasonNumber: number; episodes: unknown[] }[]): number[] {
  const numbers = seasons.filter(({ episodes }) => episodes.length > 0).map(({ seasonNumber }) => seasonNumber).sort((a, b) => a - b);
  return numbers.slice(1).flatMap((number, i) => Array.from({ length: number - numbers[i] - 1 }, (_, step) => numbers[i] + 1 + step));
}

// Whether numbers are skipped, so that having seen everything listed may not be
// having seen everything. It can't be known: some shows did skip years.
export const hasGaps = (seasons: { seasonNumber: number; episodes: { episodeNumber: number }[] }[]) =>
  skippedSeasons(seasons).length > 0 || seasons.some(({ episodes }) => skips(episodes.map(({ episodeNumber }) => episodeNumber)));

// The same for one season. A year of a daily show can have any number of
// episodes, so there's no telling whether the list has all of them.
export const isPartial = (season: Parameters<typeof hasGaps>[0][number]) => isYear(season.seasonNumber) || hasGaps([season]);

// "1964–1977, 1979 and 1980": three or more in a row become a range.
export function listNumbers(numbers: number[]): string {
  const runs: number[][] = [];
  for (const number of numbers) {
    if (runs.at(-1)?.at(-1) === number - 1) runs.at(-1)!.push(number);
    else runs.push([number]);
  }
  const parts = runs.flatMap((run) => (run.length > 2 ? [`${run[0]}–${run.at(-1)}`] : run.map(String)));
  return new Intl.ListFormat("en-GB").format(parts);
}
