// Turns catalog values into the words shown on the pages.

// Dates are calendar days stored as midnight UTC, so they are always shown in
// UTC. Shown in the server's or visitor's time zone, they could move a day.
const DATE = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

export const formatDate = (date: Date | null): string | null =>
  date === null ? null : DATE.format(date);

const dayOf = (date: Date) => date.toISOString().slice(0, 10);

// True for a date after today (in UTC), such as an episode that hasn't aired.
export const isUpcoming = (date: Date | null, today = new Date()) =>
  date !== null && dayOf(date) > dayOf(today);

// "2008–2013", "2016–present" (still running), "2014–" (status unknown).
export function formatYears(
  premiere: Date | null,
  end: Date | null,
  status: string | null,
): string | null {
  if (premiere === null) return null;
  const start = premiere.getUTCFullYear();
  if (end !== null) {
    const last = end.getUTCFullYear();
    return last === start ? `${start}` : `${start}–${last}`;
  }
  if (status === "Running") return `${start}–present`;
  return status === "Ended" ? `${start}` : `${start}–`;
}

// "45 min", "60 min", "2 h", "7 h 42 min": minutes up to two hours, as TV
// listings do. Null for a missing or nonsensical runtime.
export function formatRuntime(minutes: number | null): string | null {
  if (minutes === null || !Number.isFinite(minutes) || minutes <= 0) return null;
  const whole = Math.round(minutes);
  if (whole < 120) return `${whole} min`;
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

// TVmaze's ratings go from 0 to 10: "8.0", "9.2".
export const formatRating = (rating: number | null): string | null =>
  rating === null || !Number.isFinite(rating) ? null : rating.toFixed(1);

// How many characters the longest part has that can't be split over two lines.
export const longestWord = (text: string) => Math.max(1, ...text.split(/[\s-]+/).map((word) => word.length));

// "1 episode", "62 episodes", "1,024 episodes".
export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

// Some shows number their seasons by year, especially daily ones.
export const isYear = (seasonNumber: number) => seasonNumber >= 1900 && seasonNumber < 2100;

// "Season 2", or "1987 season".
export const seasonLabel = (seasonNumber: number) =>
  isYear(seasonNumber) ? `${seasonNumber} season` : `Season ${seasonNumber}`;

// "S2 E5", or "1987 E5".
export const episodeCode = (seasonNumber: number, episodeNumber: number) =>
  `${isYear(seasonNumber) ? "" : "S"}${seasonNumber} E${episodeNumber}`;

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// When a season aired: "2008", or for one that's called 1982 already, what the
// list covers of that year: "Jan 4 – Jan 15".
export function formatSeasonDates(seasonNumber: number, { first, last }: { first: Date; last: Date }): string {
  if (!isYear(seasonNumber)) return String(first.getUTCFullYear());
  const isInYear = [first, last].every((date) => date.getUTCFullYear() === seasonNumber);
  const [from, to] = [first, last].map((date) => (isInYear ? DAY : DATE).format(date));
  return from === to ? from : `${from} – ${to}`;
}

export const episodeTitle = (title: string | null, episodeNumber: number) =>
  title?.trim() || `Episode ${episodeNumber}`;

// A season is "Season 2" or "1987 season"; TVmaze's own name for it, like "Book Two: Earth",
// becomes a subtitle unless it just repeats the number or the show's title,
// or only says which episodes it has, counted from the first season: "#9 - #52".
const EPISODE_RANGE = /^#\d+\s*[-–—]\s*(#?\d+)?$/;
export function seasonName(seasonNumber: number, title: string | null, showTitle: string) {
  const name = seasonLabel(seasonNumber);
  const subtitle = title?.trim() ?? "";
  const simple = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const isLeftOut =
    subtitle === "" || EPISODE_RANGE.test(subtitle) || [simple(name), `season ${seasonNumber}`, `s${seasonNumber}`, String(seasonNumber), simple(showTitle)].includes(simple(subtitle));
  return { name, subtitle: isLeftOut ? null : subtitle };
}

// Splits a description into paragraphs. The catalog import separates them
// with a blank line; single line breaks inside a paragraph are kept.
export const paragraphs = (text: string | null): string[] =>
  (text ?? "")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== "");

// A short version of a description for search engines and link previews.
export function summarize(text: string | null, maxLength = 160): string | undefined {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  if (flat === "") return undefined;
  if (flat.length <= maxLength) return flat;
  const cut = flat.slice(0, maxLength - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), maxLength / 2))}…`;
}

// "2001 · United Kingdom · BBC Two": what tells apart shows with the same title.
export const formatOrigin = ({ premiereDate, country, network }: { premiereDate: Date | null; country: string | null; network: string | null }) =>
  [premiereDate?.getUTCFullYear(), country, network].filter(Boolean).join(" · ");
