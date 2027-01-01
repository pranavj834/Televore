// Puts the catalog in pages. Browsing and searching always cover every show;
// only what a page displays is limited.

import { rainbowPlace, type Color } from "@/lib/design/colors";
import { normalize } from "@/lib/search/normalize";

export const SHOWS_PER_PAGE = 50;
export const MAX_QUERY_LENGTH = 100;

const withoutArticle = (title: string) => title.replace(/^(the|an|a)\s+(?=\S)/i, "");
const { compare } = new Intl.Collator("en", { sensitivity: "base", numeric: true, ignorePunctuation: true });

// By title, as in a library: "The Office" is under O.
export const sortByTitle = <T extends { title: string }>(shows: T[]) =>
  shows
    .map((show) => ({ show, key: withoutArticle(show.title) }))
    .sort((a, b) => compare(a.key, b.key))
    .map(({ show }) => show);

// What the list can be narrowed to, as in the address.
export const NUMBERS = "0-9";
export const OTHER = "other"; // titles in other alphabets, and those with only symbols
export const FILTERS = [NUMBERS, ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ", OTHER];

// "O" for "The Office", and "E" for "Élite".
export function filterOf(title: string): string {
  const first = normalize(withoutArticle(title))[0]?.toUpperCase() ?? "";
  if (/^\d$/.test(first)) return NUMBERS;
  return /^[A-Z]$/.test(first) ? first : OTHER;
}

// Anything unknown means all shows.
export const parseFilter = (value: string | undefined) =>
  FILTERS.find((filter) => filter.toLowerCase() === value?.toLowerCase()) ?? null;

// Anything that isn't a page there is becomes the nearest one.
export function pageOf<T>(items: T[], wanted: unknown) {
  const pages = Math.max(1, Math.ceil(items.length / SHOWS_PER_PAGE));
  const number = Number(wanted);
  const page = Number.isInteger(number) ? Math.min(pages, Math.max(1, number)) : 1;
  return { page, pages, shown: items.slice((page - 1) * SHOWS_PER_PAGE, page * SHOWS_PER_PAGE) };
}

// The orders the list can be in. A search has its own: the best match first.
export const SORTS = { color: "By color", rating: "Highest rated", new: "Newest first", title: "A to Z" };
export type Sort = keyof typeof SORTS;
export const parseSort = (value: string | undefined): Sort | null =>
  value !== undefined && Object.hasOwn(SORTS, value) ? (value as Sort) : null;

type Sortable = { title: string; premiereDate: Date | null; externalRating: number | null; color: Color };
// Shows that are equal stay in order of title. Without a rating or date, last.
export function sortShows<T extends Sortable>(shows: T[], sort: Sort): T[] {
  const byTitle = sortByTitle(shows);
  const last = -Infinity;
  switch (sort) {
    case "title": return byTitle;
    case "color": return byTitle.sort((a, b) => rainbowPlace(a.color) - rainbowPlace(b.color));
    case "rating": return byTitle.sort((a, b) => descending(a.externalRating ?? last, b.externalRating ?? last));
    case "new": return byTitle.sort((a, b) => descending(Number(a.premiereDate ?? last), Number(b.premiereDate ?? last)));
  }
}
const descending = (a: number, b: number) => (a === b ? 0 : a < b ? 1 : -1);

// Where the list is, as an address. The defaults are left out.
export type Place = { query?: string; genre?: string | null; sort?: Sort | null; filter?: string | null; page?: number };
export function showsPath({ query = "", genre = null, sort = null, filter = null, page = 1 }: Place) {
  const isDefault = sort === null || (query === "" && sort === "color");
  const params = new URLSearchParams({
    ...(query && { q: query }), ...(genre && { genre }), ...(!isDefault && { sort }), ...(filter && { letter: filter }), ...(page > 1 && { page: String(page) }),
  });
  return params.size > 0 ? `/shows?${params}` : "/shows";
}

// Adds the year to titles that another show in the catalog (`all`) has too: "The
// Office (2001)". And the country if that year is the same: "The Traitors
// (Australia, 2022)". Returns what to call each show, by ID.
type Named = { id: number; title: string; premiereDate: Date | null; country: string | null };
export function namesOf(shows: Named[], all: Pick<Named, "title" | "premiereDate">[]): Map<number, string> {
  const shared = Map.groupBy(all, (show) => show.title);
  return new Map(shows.map(({ id, title, premiereDate, country }) => {
    const [year, others] = [premiereDate?.getUTCFullYear(), shared.get(title) ?? []];
    if (others.length <= 1) return [id, title];
    const isSameYear = others.filter((show) => show.premiereDate?.getUTCFullYear() === year).length > 1;
    const details = [isSameYear && country, year].filter(Boolean).join(", ");
    return [id, details ? `${title} (${details})` : title];
  }));
}
