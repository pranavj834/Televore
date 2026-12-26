// Finds shows by title, by other names (see references.ts and
// otherTitles.json), and by words in their description.
//
// This runs in JavaScript on shows already read from the database, which is
// fast enough for about a thousand shows. Beyond that, move the matching into
// PostgreSQL (for example with the pg_trgm extension and full-text search).

import {
  FILLER_WORDS,
  findInDescription,
  findMisspelledInDescription,
  prepareDescription,
  type PreparedDescription,
} from "./descriptions";
import { splitCountry } from "./countries";
import otherTitles from "./otherTitles.json";
import {
  compareMatches,
  hasTypos,
  matchLoosely,
  matchText,
  NO_MATCH,
  prepare,
  Rank,
  type Match,
  type PreparedText,
} from "./matchText";
import { hasForeignLetters, normalize } from "./normalize";
import { REFERENCES, type Reference } from "./references";
import { soundKey, transliterate } from "./transliterate";

export type SearchableShow = {
  title: string;
  externalId: string | null;
  description: string | null;
  // Tell apart shows with the same title.
  premiereDate?: Date | null;
  country?: string | null;
};

// Why a show was found. `reason` is written to be shown to the user.
export type ReasonKind = "title" | Reference["kind"] | "foreign title" | "description";
type Found = Match & { kind: ReasonKind; reason: string };

export type SearchResult<T> = { show: T; kind: ReasonKind; reason: string };
export type SearchResults<T> = {
  results: SearchResult<T>[];
  // True if no name matched what was typed, and these are the nearest shows.
  isClosest: boolean;
};

const NOTHING: Found = { ...NO_MATCH, kind: "title", reason: "" };

// ---------------------------------------------------------------------------
// Other names, prepared once, when the server starts
// ---------------------------------------------------------------------------

type OtherName = {
  name: string;
  text: PreparedText;
  kind: ReasonKind;
  position: number; // 0 for the show a reference is most relevant to
};
type ForeignName = OtherName & { latin: PreparedText | null };

// Maps rather than objects, so that an ID such as "constructor" doesn't find a
// built-in property.
const referencesByShow = new Map<string, OtherName[]>();
for (const { name, kind, showIds } of REFERENCES) {
  showIds.forEach((showId, position) => {
    const others = referencesByShow.get(showId) ?? [];
    referencesByShow.set(showId, [...others, { name, kind, position, text: prepare(name) }]);
  });
}

// Titles in other alphabets, and those in the same one: translations and
// nicknames, such as "Money Heist" and "HIMYM".
type OtherTitles = { foreign: ForeignName[]; alternative: OtherName[] };
const NO_TITLES: OtherTitles = { foreign: [], alternative: [] };
const titlesByShow = new Map<string, OtherTitles>(
  Object.entries(otherTitles as Record<string, string[]>).map(([showId, names]) => {
    const isForeign = (name: string) => hasForeignLetters(normalize(name));
    return [showId, {
      alternative: names
        .filter((name) => !isForeign(name))
        .map((name) => ({ name, kind: "alternative title", position: 0, text: prepare(name) })),
      foreign: names.filter(isForeign).map((name) => {
        const latin = transliterate(normalize(name));
        return {
          name,
          kind: "foreign title",
          position: 0,
          text: prepare(name),
          // Chinese characters can't be written by sound.
          latin: hasForeignLetters(latin) ? null : prepare(latin),
        };
      }),
    }];
  }),
);

const REASON_LABELS: Record<Exclude<ReasonKind, "title" | "description">, string> = {
  "alternative title": "Also known as",
  character: "Character",
  location: "Location",
  organization: "Organization",
  other: "Known for",
  "foreign title": "Title in another language",
};

// ---------------------------------------------------------------------------
// Matching names
// ---------------------------------------------------------------------------

// What was typed, prepared for comparing.
type Query = {
  text: PreparedText;
  isForeign: boolean;
  latin: PreparedText | null; // how it sounds, if it is in another alphabet
};

function prepareQuery(query: string): Query {
  const text = prepare(query);
  const isForeign = hasForeignLetters(text.plain);
  const latin = isForeign ? transliterate(text.plain) : "";
  return {
    text,
    isForeign,
    latin: latin === "" || hasForeignLetters(latin) ? null : prepare(latin),
  };
}

type PreparedShow = {
  country: string | null;
  text: PreparedText;
  references: OtherName[];
  otherTitles: OtherName[];
  foreignNames: ForeignName[];
  description: () => PreparedDescription; // prepared only if it is needed
};

// Runs a function the first time its result is needed, and remembers it.
function once<T>(create: () => T): () => T {
  let value: { result: T } | undefined;
  return () => (value ??= { result: create() }).result;
}

function explainTitle(rank: number, query: string): string {
  if (rank <= Rank.exactWithoutArticle) return "Title match";
  if (rank === Rank.initials) return "Initials of the title";
  if (rank <= Rank.middleOfWord) return `Title contains “${query}”`;
  return hasTypos(rank) ? "Similar title" : "Title contains these words";
}

function matchTitle(query: PreparedText, title: PreparedText): Found {
  const match = matchText(query, title);
  return { ...match, kind: "title", reason: explainTitle(match.rank, query.plain) };
}

// An exact name comes just after an exact title, and before titles that only
// contain it: "got" is first of all Game of Thrones, then America's Got Talent.
// A partial one comes after partial titles. Otherwise, it comes just after a title with as many typos.
function foundOtherName(match: Match, { name, kind, position }: OtherName): Found {
  const base =
    match.rank <= Rank.exactWithoutArticle
      ? Rank.exactWithoutArticle
      : match.rank <= Rank.middleOfWord
        ? Rank.middleOfWord
        : match.rank;
  const label = kind === "title" ? "Title" : REASON_LABELS[kind as keyof typeof REASON_LABELS];
  return {
    rank: base + 0.5 + position * 0.01,
    distance: match.distance,
    kind,
    reason: `${label}: “${name}”`,
  };
}

const isFiller = (text: string) =>
  text.split(" ").every((word) => FILLER_WORDS.has(word));

function matchReference(query: PreparedText, reference: OtherName): Found {
  // These would match too many names.
  if (query.plain.length < 3) return NOTHING;
  const match = matchText(query, reference.text);
  if (match.rank > Rank.exactWithoutArticle && isFiller(query.plain)) return NOTHING;

  // So would initials, and letters from the middle of a word, unless the rest
  // is nearly all there: "eisenberg" for "Heisenberg".
  if (match.rank === Rank.initials || match.rank === Rank.middleOfWord) {
    if (query.plain.length < 4 || match.distance > 1) return NOTHING;
    const rank = Rank.wholeTitle + match.distance * 2;
    return foundOtherName({ ...match, rank }, reference);
  }
  // A short misspelled word is too weak to match part of a name.
  if (hasTypos(match.rank) && query.plain.length < 6 && match.distance > 1) return NOTHING;
  return foundOtherName(match, reference);
}

function matchOtherTitle(query: PreparedText, title: OtherName): Found {
  const match = matchLoosely(query, title.text);
  if (match.rank === Infinity || (match.rank > Rank.exactWithoutArticle && isFiller(query.plain))) return NOTHING;
  return foundOtherName(match, title);
}

function matchForeignName(query: PreparedText, name: ForeignName): Found {
  const match = matchText(query, name.text);
  if (match.rank === Rank.initials) return NOTHING;
  // One letter is only enough if it is the whole name, like "闇" for "Dark".
  if (query.plain.length < 2 && match.rank !== Rank.exact) return NOTHING;
  return foundOtherName(match, name);
}

// Compares how two texts sound, for spellings too different to be typos, such
// as "breiking bed" and "breaking bad".
function matchSound(query: PreparedText, text: PreparedText): Match {
  const queryKey = soundKey(query.plain);
  const textKey = soundKey(text.plain);
  // Shorter keys are shared by too many words.
  if (queryKey.length < 4 || !textKey.startsWith(queryKey)) return NO_MATCH;
  const isWhole = queryKey === textKey;
  return {
    rank: (isWhole ? Rank.wholeTitle : Rank.partOfTitle) + 2,
    distance: textKey.length - queryKey.length,
  };
}

// Matches a search in another alphabet by how it sounds: "дарк" for "Dark".
function matchSpelling(typed: string, latin: PreparedText, show: PreparedShow): Found {
  const bestOf = (find: (match: Match) => Found, text: PreparedText) => {
    const spelling = matchText(latin, text);
    // Initials and middles of words say too little once spelling is uncertain.
    const isWeak = spelling.rank === Rank.initials || spelling.rank === Rank.middleOfWord;
    const match = [isWeak ? NO_MATCH : spelling, matchSound(latin, text)]
      .sort(compareMatches)[0];
    return match.rank === Infinity ? NOTHING : find(match);
  };
  if (latin.plain.length < 3) return NOTHING;

  const title = bestOf(
    (match) => ({
      ...match,
      rank: match.rank + 0.2, // just after the same match in the same alphabet
      kind: "title",
      reason: `Title sounds like “${typed}”`,
    }),
    show.text,
  );
  const references = show.references.map((reference) =>
    bestOf((match) => foundOtherName(match, reference), reference.text),
  );
  return [title, ...references].sort(compareMatches)[0];
}

// The best match among a show's title and its other names.
function matchNames(query: Query, show: PreparedShow): Found {
  const found = [matchTitle(query.text, show.text)];
  if (query.isForeign) {
    for (const name of show.foreignNames) found.push(matchForeignName(query.text, name));
    if (query.latin) found.push(matchSpelling(query.text.plain, query.latin, show));
  } else {
    for (const reference of show.references) found.push(matchReference(query.text, reference));
    for (const title of show.otherTitles) found.push(matchOtherTitle(query.text, title));
  }
  return found.sort(compareMatches)[0];
}

// Matches a foreign title typed in Latin letters: "igra prestolov" for "Игра
// престолов". Only whole titles, as these are easily confused with other words.
function matchRomanized(query: Query, show: PreparedShow): Found {
  if (query.isForeign || query.text.plain.length < 6) return NOTHING;
  return show.foreignNames
    .map((name) => {
      if (name.latin === null) return NOTHING;
      const match = matchText(query.text, name.latin);
      const isClose = match.distance <= (query.text.plain.length < 10 ? 1 : 2);
      if (!isClose) return NOTHING;
      return foundOtherName({ ...match, rank: Rank.wholeTitle + 2 + match.distance }, name);
    })
    .reduce((best, match) => (compareMatches(match, best) < 0 ? match : best), NOTHING);
}

// ---------------------------------------------------------------------------
// Matching descriptions, and only some of the words
// ---------------------------------------------------------------------------

// After every match by name, including those with the most typos.
const DESCRIPTION_RANK = 20;
// Added for each word that fits nothing, so that fitting more words always wins.
const MISSING_WORD = 100;

// How much a word tells us: a word in every description is worth nothing.
type Weigh = (word: string) => number;

function matchDescription(words: string[], show: PreparedShow, weigh: Weigh): Found {
  const found = words
    .map((word) => {
      const description = show.description();
      const match = findInDescription(word, description);
      const misspelled = match ? undefined : findMisspelledInDescription(word, description);
      return {
        searched: word,
        written: match?.word ?? misspelled,
        isExact: match !== undefined && !match.isSynonym,
      };
    })
    .filter((result) => result.written !== undefined);
  const missing = words.length - found.length;
  if (found.length === 0) return NOTHING;
  // If some words are missing, those found must say most of what was typed:
  // "let" and "make" are no reason to suggest a show for "let's make a deal".
  const total = (list: string[]) => list.reduce((sum, word) => sum + weigh(word), 0);
  if (missing > 0 && (found.length < 2 || total(found.map((result) => result.searched)) < 0.7 * total(words))) return NOTHING;
  const inexact = found.filter((result) => !result.isExact).length;
  const mentioned = [...new Set(found.map((result) => `“${result.written}”`))];
  return {
    rank: DESCRIPTION_RANK + missing * MISSING_WORD + inexact,
    distance: -found.reduce((total, result) => total + weigh(result.searched), 0),
    kind: "description",
    reason: `Description mentions ${mentioned.join(", ")}`,
  };
}

// Words that say something about a search rather than about a show, so that
// "進撃の巨人 anime" and "dark season 2" are still about one show.
const EXTRA_WORDS = new Set("anime cartoon cast drama full online original remake reboot stream streaming trailer version".split(" "));
const isExtra = (word: string) => EXTRA_WORDS.has(word) || /^\d+$/.test(word);

// Filler that can be dropped without changing what a title is: "that chess show".
const GENERIC = new Set("a an the that this show shows series tv season seasons episode episodes watch called named something".split(" "));
// And filler that descriptions of a show rarely have, so with one or two other
// words, such as "Love Is Blind", it's a title that isn't in the catalog.
const IN_TITLES = new Set("or no not only is are will must".split(" "));

// For searches like "meth teacher cartoon", where not every word fits a name. The
// others must be in the description, or say nothing: one word in common is no
// reason to suggest Pawn Stars for "paw patrol".
function matchSomeWords(words: Query[], show: PreparedShow): Found {
  const isReliable = (word: string, match: Found) => {
    if (match.rank === Infinity) return false;
    // Letters from the middle of a word, as in "ted" in "arrested".
    if (match.rank === Rank.middleOfWord) return false;
    // One word is weak evidence already, so other names must match as typed.
    return hasTypos(match.rank) ? match.kind === "title" && word.length >= 6 : true;
  };
  const matches = words
    .filter((word) => word.text.plain.length >= 3)
    // The title separately, as a nickname may be more alike but less reliable.
    .flatMap((word) => [matchTitle(word.text, show.text), matchNames(word, show)].map((match) => ({ word: word.text.plain, match })))
    .filter(({ word, match }) => isReliable(word, match));
  if (matches.length === 0) return NOTHING;
  const fits = new Set(matches.map(({ word }) => word));
  const others = words.map((word) => word.text.plain).filter((word) => !fits.has(word) && !isExtra(word));
  const missing = others.filter((word) => !findInDescription(word, show.description())).length;
  // At most one in three may fit nothing.
  if (missing * 3 > words.length) return NOTHING;
  const [best] = matches.map(({ match }) => match).sort(compareMatches);
  return { ...best, rank: best.rank + others.length + missing * MISSING_WORD };
}

// ---------------------------------------------------------------------------

// For shows that share their title: "The Office 2001".
function distinctTitles({ title, premiereDate }: SearchableShow): OtherName[] {
  if (!premiereDate) return [];
  const name = `${title} ${premiereDate.getUTCFullYear()}`;
  return [{ name, kind: "title", position: 0, text: remember("title", name, () => prepare(name)) }];
}

// Text prepared for searching, kept for the next search: the same thousand
// titles and descriptions come by every time.
const remembered = new Map<string, unknown>();
function remember<T>(kind: string, text: string, create: () => T): T {
  const key = `${kind} ${text}`;
  if (!remembered.has(key)) {
    if (remembered.size > 20_000) remembered.clear(); // texts that changed since
    remembered.set(key, create());
  }
  return remembered.get(key) as T;
}

// Finds the matching shows, best match first. Among equally good matches, the
// one closest to the search comes first; any still tied keep the order they
// were passed in.
export function searchShows<T extends SearchableShow>(
  shows: T[],
  search: string,
): SearchResults<T> {
  const typed = normalize(search);
  if (typed === "") return { results: [], isClosest: false };

  const byTitle = Map.groupBy(shows, (show) => show.title);
  const preparedShows = shows.map((show) => ({
    show,
    country: show.country ?? null,
    text: remember("title", show.title, () => prepare(show.title)),
    references: referencesByShow.get(show.externalId ?? "") ?? [],
    otherTitles: [
      ...(titlesByShow.get(show.externalId ?? "") ?? NO_TITLES).alternative,
      ...(byTitle.get(show.title)!.length > 1 ? distinctTitles(show) : []),
    ],
    foreignNames: (titlesByShow.get(show.externalId ?? "") ?? NO_TITLES).foreign,
    description: once(() => remember("description", show.description ?? "", () => prepareDescription(show.description))),
  }));
  // Keeps the best of several kinds of match for each show.
  const find = (...matchers: ((show: PreparedShow) => Found)[]) =>
    preparedShows
      .map((prepared) => ({
        show: prepared.show,
        ...matchers.map((match) => match(prepared)).sort(compareMatches)[0],
      }))
      .filter((result) => result.rank !== Infinity)
      .sort(compareMatches);
  const toResults = (found: ReturnType<typeof find>) =>
    found.map(({ show, kind, reason }) => ({ show, kind, reason }));

  // 1. Names that match as typed. If there are any, don't also guess at
  //    misspelled names.
  const query = prepareQuery(search);
  const named = find((show) => matchNames(query, show));
  const isTitle = named[0]?.kind === "title" && named[0].rank <= Rank.exactWithoutArticle;
  if (!isTitle) {
    // "office us": the show with that whole name from that country, then what
    // contains "office us" as typed. "The Last of Us" is a title, so not split.
    const splits = splitCountry(typed, new Set(shows.flatMap((show) => show.country ?? [])))
      .map(({ title, country }) => ({ title: prepare(title), country }));
    const withWholeName = (isWanted: (from: string, show: PreparedShow) => boolean) => splits.length === 0 ? [] : find((show) =>
      splits
        .filter(({ country }) => isWanted(country, show))
        .flatMap(({ title }) => [matchTitle(title, show.text), ...show.otherTitles.map((other) => matchOtherTitle(title, other))])
        .filter(({ rank }) => rank < Rank.start)
        .sort(compareMatches)[0] ?? NOTHING,
    );
    const fromThere = withWholeName((from, show) => from === show.country);
    if (fromThere.length > 0) {
      const chosen = new Set(fromThere.map(({ show }) => show));
      const others = named.filter(({ show, rank }) => !chosen.has(show) && !hasTypos(rank));
      return { results: toResults([...fromThere, ...others]), isClosest: false };
    }
    // "being human us", with only the British one in the catalog.
    if (named.length === 0 || hasTypos(named[0].rank)) {
      const elsewhere = withWholeName(() => true);
      if (elsewhere.length > 0) return { results: toResults(elsewhere), isClosest: true };
    }
  }
  if (named.length > 0 && !hasTypos(named[0].rank)) {
    const direct = named.filter((r) => r.kind === "title" || !hasTypos(r.rank));
    return { results: toResults(direct), isClosest: false };
  }

  // 2. Misspelled names, names without filler words, and descriptions.
  const words = [...new Set(typed.split(" ").filter((word) => !isFiller(word)))];
  if (words.length === 0) return { results: toResults(named), isClosest: true };
  const keyWords = prepareQuery(words.join(" "));
  const dropped = typed.split(" ").filter(isFiller);
  const isOnlyGeneric = dropped.every((word) => GENERIC.has(word));
  const looksLikeTitle = words.length < 3 && dropped.some((word) => IN_TITLES.has(word));
  const weigh: Weigh = (word) => {
    const count = preparedShows.filter((show) => findInDescription(word, show.description())).length;
    return Math.log(preparedShows.length / Math.max(count, 1)) + 0.1;
  };
  const weights = new Map(words.map((word) => [word, weigh(word)]));
  const inDescription = (show: PreparedShow) =>
    looksLikeTitle ? NOTHING : matchDescription(words, show, (word) => weights.get(word) ?? 0);
  const close = find(
    (show) => matchNames(query, show),
    (show) => {
      const match = matchNames(keyWords, show);
      // With other words gone, it takes more than a similar title.
      return isOnlyGeneric || !hasTypos(match.rank) ? match : NOTHING;
    },
    // Slow, as there are many foreign titles, so only if nothing else fits.
    (show) => (named.length === 0 ? matchRomanized(query, show) : NOTHING),
    inDescription,
  ).filter((result) => result.rank < MISSING_WORD);
  if (close.length > 0) return { results: toResults(close), isClosest: true };

  // 3. Shows that fit some of the words.
  const separateWords = words.map(prepareQuery);
  const partial = find((show) => matchSomeWords(separateWords, show), inDescription);
  return { results: toResults(partial), isClosest: true };
}
