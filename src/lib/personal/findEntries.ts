// Finds entries of someone's Diary by what they're about and what was written in them.
//
// Every word has to be somewhere in an entry: in the show's title, the episode's, or the
// review. "s2", "2x05" and "season 2 episode 5" mean a place, unless that's just what a
// title or review says. A show is also found by its other names, as in the catalog.

import { hasForeignLetters, normalize } from "@/lib/search/normalize";
import { matchLoosely, prepare } from "@/lib/search/matchText";
import { searchShows } from "@/lib/search/searchShows";

export type FindableEntry = {
  id: number;
  show: { id: number; title: string; externalId: string | null };
  seasonNumber: number | null;
  episodeNumber: number | null;
  episodeTitle: string | null;
  review: string | null;
};
export type FoundEntries = {
  ids: Set<number>;
  isClosest: boolean; // nothing was found as typed: these are about something spelled much like it
  deep: Set<number>; // found by something further down in a long review
};

type Place = { season: number | null; episode: number | null; words: string };
const PLACE = /\b(?:(\d+)x(\d+)|(\d{4}) season|s(?:eason)? ?(\d+)(?: ?e(?:p(?:isode)?)? ?(\d+))?|e(?:p(?:isode)?)? ?(\d+))\b/g;

function parse(query: string) {
  const places: Place[] = [];
  const number = (text: string | undefined) => (text === undefined ? null : Number(text));
  const rest = normalize(query).replace(PLACE, (words, s1, e1, year, s2, e2, e3) => {
    places.push({ season: number(s1 ?? year ?? s2), episode: number(e1 ?? e2 ?? e3), words });
    return " ";
  });
  return { places, words: [...new Set(rest.split(" ").filter(Boolean))], rest: rest.replace(/ +/g, " ").trim() };
}

// `text` has a space at both ends. A word may be unfinished; a number may not: 1 isn't 10.
function hasWord(text: string, word: string) {
  if (/^\d+$/.test(word)) return text.includes(` ${word} `);
  return text.includes(hasForeignLetters(word) ? word : ` ${word}`); // not every script has spaces
}

// What can be read of a review before it's opened: see Review.tsx.
const startOf = (review: string) => review.split("\n").slice(0, 6).join("\n").slice(0, 240);

export function findEntries(entries: FindableEntry[], query: string): FoundEntries {
  const none: FoundEntries = { ids: new Set(), isClosest: false, deep: new Set() };
  // Only symbols, such as an emoji: exactly as it's written.
  if (normalize(query) === "") {
    return { ...none, ids: new Set(entries.filter(({ show, episodeTitle, review }) => query !== "" && [show.title, episodeTitle, review].some((text) => text?.includes(query))).map(({ id }) => id)) };
  }

  const { places, words, rest } = parse(query);
  const shows = [...new Map(entries.map(({ show }) => [show.id, { ...show, description: null }])).values()];
  const named = searchShows(shows, rest);
  const namedIds = new Set(named.results.map(({ show }) => show.id));

  const titles = new Map<string, string>(); // the same ones come by many times
  const plain = (title: string) => titles.get(title) ?? titles.set(title, normalize(title)).get(title)!;
  const matches = (entry: FindableEntry, review: string) => {
    const { show, seasonNumber, episodeNumber, episodeTitle } = entry;
    const text = ` ${plain(show.title)} ${episodeTitle ? plain(episodeTitle) : ""} ${review} `;
    const isThere = ({ season, episode, words }: Place) =>
      ((season === null || season === seasonNumber) && (episode === null || episode === episodeNumber)) || text.includes(` ${words} `);
    if (!places.every(isThere)) return false;
    if (words.length === 0 || (!named.isClosest && namedIds.has(show.id))) return true;
    const all = seasonNumber === null ? text : `${text}${seasonNumber} `; // "1987 E5"
    return words.every((word) => hasWord(all, word));
  };

  const found = { ...none };
  for (const entry of entries) {
    if (!matches(entry, entry.review ? normalize(entry.review) : "")) continue;
    found.ids.add(entry.id);
    if (entry.review && entry.review !== startOf(entry.review) && !matches(entry, normalize(startOf(entry.review)))) found.deep.add(entry.id);
  }
  if (found.ids.size > 0 || rest === "") return found;

  // Nothing at all: a typo in the name of a show, or of an episode.
  const typed = prepare(rest);
  const close = new Map<string, boolean>();
  const isClose = (title: string) => close.get(title) ?? close.set(title, matchLoosely(typed, prepare(title)).rank < Infinity).get(title)!;
  const atPlace = (entry: FindableEntry) => places.every(({ season, episode }) => (season === null || season === entry.seasonNumber) && (episode === null || episode === entry.episodeNumber));
  const similar = entries.filter((entry) => atPlace(entry) && (namedIds.has(entry.show.id) || (entry.episodeTitle !== null && isClose(entry.episodeTitle))));
  return { ...none, ids: new Set(similar.map(({ id }) => id)), isClosest: similar.length > 0 };
}
