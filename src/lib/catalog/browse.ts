// Puts the catalog in pages. Browsing and searching always cover every show;
// only what a page displays is limited.

export const SHOWS_PER_PAGE = 50;

const withoutArticle = (title: string) => title.replace(/^(the|an|a)\s+(?=\S)/i, "");
const { compare } = new Intl.Collator("en", { sensitivity: "base", numeric: true, ignorePunctuation: true });

// By title, as in a library: "The Office" is under O.
export const sortByTitle = <T extends { title: string }>(shows: T[]) =>
  shows
    .map((show) => ({ show, key: withoutArticle(show.title) }))
    .sort((a, b) => compare(a.key, b.key))
    .map(({ show }) => show);

// "O" for "The Office", and "#" for numbers, symbols and other alphabets.
export function letterOf(title: string): string {
  const first = withoutArticle(title).normalize("NFKD").match(/[\p{L}\p{N}]/u)?.[0].toUpperCase() ?? "";
  return /^[A-Z]$/.test(first) ? first : "#";
}

// The page each letter starts on, in the order they come in.
export function letterPages(sorted: { title: string }[]) {
  const pages = new Map<string, number>();
  sorted.forEach(({ title }, index) => {
    const letter = letterOf(title);
    if (!pages.has(letter)) pages.set(letter, Math.floor(index / SHOWS_PER_PAGE) + 1);
  });
  return [...pages].map(([letter, page]) => ({ letter, page }));
}

// Anything that isn't a page there is becomes the nearest one.
export function pageOf<T>(items: T[], wanted: unknown) {
  const pages = Math.max(1, Math.ceil(items.length / SHOWS_PER_PAGE));
  const number = Number(wanted);
  const page = Number.isInteger(number) ? Math.min(pages, Math.max(1, number)) : 1;
  return { page, pages, shown: items.slice((page - 1) * SHOWS_PER_PAGE, page * SHOWS_PER_PAGE) };
}

export function showsPath(query: string, page = 1) {
  const params = new URLSearchParams({ ...(query && { q: query }), ...(page > 1 && { page: String(page) }) });
  return params.size > 0 ? `/shows?${params}` : "/shows";
}
