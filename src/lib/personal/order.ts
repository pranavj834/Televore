// Putting the Watchlist in an order. Moves are told by where a show goes, next to another
// one, and not as a whole list: the page can be showing only some of the shows (those of one
// length), or not know yet what was changed elsewhere. All the others keep their order.

// Before or after another show, in front of all, or after all.
export type Place = { before: number } | { after: number } | "front" | "end";

// The same IDs in their new order. Null if `id` or the one it goes next to isn't there.
export function moveTo(ids: number[], id: number, place: Place): number[] | null {
  if (!ids.includes(id)) return null;
  const others = ids.filter((other) => other !== id);
  if (place === "front") return [id, ...others];
  if (place === "end") return [...others, id];
  const next = "before" in place ? place.before : place.after;
  if (next === id) return ids;
  const at = others.indexOf(next);
  if (at === -1) return null;
  return others.toSpliced("before" in place ? at : at + 1, 0, id);
}

// Where a show stands now, to put it back there later.
export function placeOf(ids: number[], id: number): Place {
  const at = ids.indexOf(id);
  return at <= 0 ? "front" : { after: ids[at - 1] };
}
