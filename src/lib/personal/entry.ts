// What goes into an entry, and the rules it follows. The form and the server
// both use these, so they can't disagree.

import type { Day } from "./days";

export type Entry = {
  id: number; // goes up with each new entry
  isViewing: boolean; // otherwise it's just a rating and/or review
  finishedOn: Day | null; // a viewing can have no date
  saidRewatch: boolean; // they said so themselves, see isRewatch
  rating: string | null; // exact, see rating.ts; "0" is a rating
  review: string | null;
  version: string; // changes with each edit
};

// What decides an entry's place, and whether it's a rewatch.
export type Filed = Pick<Entry, "id" | "isViewing" | "finishedOn" | "saidRewatch">;
export type Dated = { id: number; finishedOn: Day | null };

// Whether another viewing was finished earlier, or on the same day but logged
// earlier. `id` is Infinity for an entry that isn't saved yet. Viewings without
// a date are neither before nor after anything.
export const hasEarlierViewing = ({ id, finishedOn }: Dated, entries: Dated[]) =>
  finishedOn !== null &&
  entries.some((other) => other.finishedOn !== null && (other.finishedOn < finishedOn || (other.finishedOn === finishedOn && other.id < id)));

// Worked out each time, not saved, so adding, editing or deleting an entry can
// never leave another one wrong. `entries` are all those about the same item.
export const isRewatch = (entry: Filed, entries: Filed[]) =>
  entry.isViewing && (entry.saidRewatch || hasEarlierViewing(entry, entries));

// The order entries are shown in, wherever that is: undated ones first, newest
// created first, and then by date, the latest first (on the same day, the one
// created last).
//
// Among the undated viewings of the same item, rewatches go above first-time
// ones: they swap places with each other only, so everything else stays put.
export function orderEntries<T extends Filed>(entries: T[], itemOf: (entry: T) => string): T[] {
  const newest = entries.toSorted((a, b) => b.id - a.id);
  const undated = newest.filter((entry) => entry.finishedOn === null);
  const viewings = Map.groupBy(undated.filter((entry) => entry.isViewing), itemOf);
  // Sorting keeps the order of those that are equal.
  for (const same of viewings.values()) same.sort((a, b) => Number(b.saidRewatch) - Number(a.saidRewatch));
  return [
    ...undated.map((entry) => (entry.isViewing ? viewings.get(itemOf(entry))!.shift()! : entry)),
    ...newest.filter((entry) => entry.finishedOn !== null).sort((a, b) => (a.finishedOn! < b.finishedOn! ? 1 : a.finishedOn! > b.finishedOn! ? -1 : 0)),
  ];
}

// The rating that counts as theirs now, of entries about the same item: that of the
// latest date, or if none with a rating has a date, the one added last.
export function latestRating(entries: Pick<Entry, "id" | "finishedOn" | "rating">[]): string | null {
  const [latest] = entries
    .filter((entry) => entry.rating !== null)
    .sort((a, b) => (a.finishedOn === b.finishedOn ? b.id - a.id : (a.finishedOn ?? "") < (b.finishedOn ?? "") ? 1 : -1));
  return latest?.rating ?? null;
}

// Longer ones are cut off at first.
export const isLongReview = (review: string) => review.length > 240 || review.split("\n").length > 6;

export const REVIEW_LENGTH = 10_000;

// Characters as people count them, and as PostgreSQL does: an emoji is one.
export const reviewLength = (review: string) => [...review].length;

// Without the space around it. Null if there's nothing to read in it, such as
// only spaces or invisible characters.
export function cleanReview(typed: string): string | null {
  const review = typed.replaceAll("\0", "").trim(); // PostgreSQL can't store \0
  return /[^\s\p{C}\p{Z}]/u.test(review) ? review : null;
}
