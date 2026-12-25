// How a catalog.json record becomes database columns. Used by
// the catalog update, and kept separate so it can be tested without a database.

import type { CatalogSeason, CatalogShow, TvmazeEpisode } from "./tvmaze";

// ---------------------------------------------------------------------------
// HTML -> plain text
// ---------------------------------------------------------------------------

// Tags that start a new paragraph. TVmaze only uses <p>, but the others cost
// nothing to support.
const BLOCK_TAG = /<\/?(?:p|div|h[1-6]|ul|ol|li|blockquote)\b[^>]*>/gi;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

// Replaces &amp;, &#39;, &#x27; and the like. One pass over the text, so
// "&amp;lt;" correctly becomes "&lt;", not "<". Unknown ones are left as typed.
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (entity, name: string) => {
    if (name[0] !== "#") return NAMED_ENTITIES[name.toLowerCase()] ?? entity;
    const code = name[1] === "x" || name[1] === "X"
      ? parseInt(name.slice(2), 16)
      : parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  });
}

// Turns TVmaze's HTML summaries into plain text. Every word is kept; formatting
// such as bold and italics is dropped. Paragraphs are separated by a blank line
// and <br> by a line break. Returns null if there is no text at all.
export function htmlToText(html: string): string | null {
  const text = decodeEntities(
    html
      .replace(/\s+/g, " ") // line breaks in HTML source are just spaces
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(BLOCK_TAG, "\n\n")
      .replace(/<[^>]*>/g, ""), // other tags, like <b> and <i>
  )
    .replace(/[^\S\n]+/g, " ") // spaces, tabs and non-breaking spaces
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text === "" ? null : text;
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

// A calendar date like "2008-01-20", stored as midnight UTC.
export function dateOf(value: string | null): Date | null {
  if (value === null) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new Error(`Not a date: ${value}`);
  }
  return new Date(`${value}T00:00:00Z`);
}

const textOf = (html: string | null) => (html === null ? null : htmlToText(html));

// The prefix says which provider the ID belongs to.
export const externalIdOf = ({ id }: { id: number }) => `tvmaze:${id}`;

// Genre names without blanks or repeats, in the catalog's order.
export const genreNamesOf = (show: CatalogShow) => [
  ...new Set(show.genres.map((name) => name.trim()).filter((name) => name !== "")),
];

// ---------------------------------------------------------------------------
// Columns. Each function lists every column the catalog fills in; null means
// the catalog has no value.
// ---------------------------------------------------------------------------

export const showFields = (show: CatalogShow) => ({
  title: show.name,
  description: textOf(show.summary),
  posterUrl: show.image?.original ?? null,
  language: show.language,
  status: show.status,
  country: (show.network ?? show.webChannel)?.country?.name ?? null,
  network: (show.network ?? show.webChannel)?.name ?? null,
  premiereDate: dateOf(show.premiered),
  endDate: dateOf(show.ended),
  averageRuntimeMinutes: show.averageRuntime,
  externalRating: show.rating.average,
});

export const seasonFields = (season: CatalogSeason) => ({
  title: season.name,
  description: textOf(season.summary),
  posterUrl: season.image?.original ?? null,
  premiereDate: dateOf(season.premiereDate),
  endDate: dateOf(season.endDate),
});

export const episodeFields = (episode: TvmazeEpisode) => ({
  title: episode.name,
  airDate: dateOf(episode.airdate),
  runtimeMinutes: episode.runtime,
  description: textOf(episode.summary),
  imageUrl: episode.image?.original ?? null,
  externalRating: episode.rating.average,
});

// Returns the fields of `row` that need changing to match the catalog, or null
// if there are none. A null in the catalog means "unknown", so it never erases
// a value that is already in the database.
export function findChanges<T extends object>(row: NoInfer<T>, wanted: T): Partial<T> | null {
  const changes: Partial<T> = {};
  for (const key of Object.keys(wanted) as (keyof T)[]) {
    const current = row[key];
    const value = wanted[key];
    const same =
      value instanceof Date && current instanceof Date
        ? value.getTime() === current.getTime()
        : value === current;
    if (value !== null && !same) changes[key] = value;
  }
  return Object.keys(changes).length > 0 ? changes : null;
}
