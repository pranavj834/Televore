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

type Dated = { id: number; finishedOn: Day | null };

// Whether another viewing was finished earlier, or on the same day but logged
// earlier. `id` is Infinity for an entry that isn't saved yet. Viewings without
// a date are neither before nor after anything.
export const hasEarlierViewing = ({ id, finishedOn }: Dated, entries: Dated[]) =>
  finishedOn !== null &&
  entries.some((other) => other.finishedOn !== null && (other.finishedOn < finishedOn || (other.finishedOn === finishedOn && other.id < id)));

// Worked out each time, not saved, so adding, editing or deleting an entry can
// never leave another one wrong. `entries` are all those about the same item.
export const isRewatch = (entry: Entry, entries: Entry[]) =>
  entry.isViewing && (entry.saidRewatch || hasEarlierViewing(entry, entries));

// Puts the undated entries, newest created first, in the order they're shown.
// Among the undated viewings of the same item, rewatches go above first-time
// ones: they swap places with each other only, so everything else stays put.
export function orderUndated<T extends { id: number; isViewing: boolean; saidRewatch: boolean }>(
  entries: T[],
  itemOf: (entry: T) => string,
): T[] {
  const viewings = new Map<string, T[]>();
  for (const entry of entries) {
    if (entry.isViewing) viewings.set(itemOf(entry), [...(viewings.get(itemOf(entry)) ?? []), entry]);
  }
  // Sorting keeps the order of those that are equal.
  for (const same of viewings.values()) same.sort((a, b) => Number(b.saidRewatch) - Number(a.saidRewatch));
  return entries.map((entry) => (entry.isViewing ? viewings.get(itemOf(entry))!.shift()! : entry));
}

export const REVIEW_LENGTH = 10_000;

// Characters as people count them, and as PostgreSQL does: an emoji is one.
export const reviewLength = (review: string) => [...review].length;

// Without the space around it. Null if there's nothing to read in it, such as
// only spaces or invisible characters.
export function cleanReview(typed: string): string | null {
  const review = typed.replaceAll("\0", "").trim(); // PostgreSQL can't store \0
  return /[^\s\p{C}\p{Z}]/u.test(review) ? review : null;
}
