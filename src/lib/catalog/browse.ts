// Puts the catalog in pages. Browsing and searching always cover every show;
// only what a page displays is limited.

import { normalize } from "@/lib/search/normalize";

export const SHOWS_PER_PAGE = 50;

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

export function showsPath({ query = "", filter = null, page = 1 }: { query?: string; filter?: string | null; page?: number }) {
  const params = new URLSearchParams({ ...(query && { q: query }), ...(filter && { letter: filter }), ...(page > 1 && { page: String(page) }) });
  return params.size > 0 ? `/shows?${params}` : "/shows";
}
