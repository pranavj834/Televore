// Compares what someone typed with a title or nickname, allowing for partial
// text, abbreviations and typos. Used by searchShows.ts.

import { normalize } from "./normalize";

const FULL_FORMS = new Map([
  ["dr", "doctor"],
  ["mr", "mister"],
  ["st", "saint"],
  ["vs", "versus"],
  ...["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"]
    .map((word, number) => [word, String(number)] as const),
]);

// Rewrites normalized text so different ways of writing it become the same:
// "dr who" becomes "doctor who", and "brooklyn nine nine" "brooklyn 99".
function expand(text: string): string {
  return text
    .split(" ")
    .map((word) => FULL_FORMS.get(word) ?? word)
    .join(" ")
    .replace(/\b(\d) (?=\d\b)/g, "$1");
}

const withoutArticle = (text: string) => text.replace(/^(the|an|a) /, "");
const withoutSpaces = (text: string) => text.replaceAll(" ", "");

// "game of thrones" becomes "got". Numbers are kept whole: "b99".
const initials = (text: string) =>
  text
    .split(" ")
    .map((word) => (/^\d/.test(word) ? word : word[0]))
    .join("");

// ---------------------------------------------------------------------------
// Typos: letters added, missing, changed, or swapped with their neighbour
// ---------------------------------------------------------------------------

// Counts the typos between `a` and every possible start of `b`: the result's
// item j is for the first j letters (optimal string alignment distance). Stops
// early, returning nothing, once they must all be over `limit`.
function countTyposToStarts(a: string, b: string, limit: number): number[] {
  let beforeLast: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  let lastFewest = 0;
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let fewest = i;
    for (let j = 1; j <= b.length; j++) {
      const changed = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + changed);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j], beforeLast[j - 2] + 1);
      }
      if (row[j] < fewest) fewest = row[j];
    }
    // Both rows matter, because a swap looks back two rows.
    if (fewest > limit && lastFewest >= limit) return [];
    beforeLast = last;
    last = row;
    lastFewest = fewest;
  }
  return last;
}

// Typos between two texts, or Infinity if there are more than `limit`. Skips
// the slow count when the lengths alone rule out a match, as they usually do.
export function countTypos(a: string, b: string, limit = Infinity): number {
  if (Math.abs(a.length - b.length) > limit) return Infinity;
  const typos = countTyposToStarts(a, b, limit)[b.length] ?? Infinity;
  return typos <= limit ? typos : Infinity;
}

// Like countTypos, but `a` may be only the start of `b`, as in "minhunt" for
// "mindhunter".
function countTyposAtStart(a: string, b: string, limit: number): number {
  if (a.length - b.length > limit) return Infinity;
  const typos = Math.min(
    ...countTyposToStarts(a, b.slice(0, a.length + limit), limit),
  );
  return typos <= limit ? typos : Infinity;
}

// The longer the text, the more typos it may have. Short ones would otherwise
// match too much: "lost" and "dark" are only three typos apart.
function allowedInWord(length: number): number {
  if (length < 4) return 0;
  return length < 7 ? 1 : 2;
}
// A whole title is stronger evidence than one word, so it may have more.
// This goes by the longer of the two, since the typos may be missing letters.
function allowedInTitle(query: string, title: string): number {
  if (query.length < 3) return 0;
  const length = Math.max(query.length, title.length);
  if (length < 7) return 1;
  if (length < 9) return 2;
  return length < 13 ? 3 : 4;
}
// The start of a word or title is weaker evidence, so it may have fewer.
function allowedInStart(length: number): number {
  if (length < 6) return 0;
  return length < 9 ? 1 : 2;
}

// Whether `short` is `word` with letters left out of the middle, such as "bros"
// for "brothers". Shorter ones are too ambiguous, so they need a FULL_FORMS entry.
function isShortened(short: string, word: string): boolean {
  if (short.length < 4 || short[0] !== word[0] || short.at(-1) !== word.at(-1)) {
    return false;
  }
  let found = 0;
  for (const letter of word) if (letter === short[found]) found++;
  return found === short.length;
}

// Typos between one search word and one title word, which may be unfinished. A
// shortened word counts as one.
function countTyposInWord(word: string, titleWord: string): number {
  if (titleWord.startsWith(word)) return 0;
  if (isShortened(word, titleWord)) return 1;
  return Math.min(
    countTypos(word, titleWord, allowedInWord(Math.min(word.length, titleWord.length))),
    countTyposAtStart(word, titleWord, allowedInStart(word.length)),
  );
}

// Typos needed to match every search word to a word in the title, in any
// order, or Infinity if a word has no close match.
function countTyposInWords(query: string[], title: string[]): number {
  let total = 0;
  for (const word of query) {
    total += Math.min(...title.map((titleWord) => countTyposInWord(word, titleWord)));
    if (total === Infinity) break;
  }
  return total;
}

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

// How well a title matches. Lower is better, and Infinity is no match.
export const Rank = {
  exact: 0,
  exactWithoutArticle: 1, // "office" -> "The Office"
  start: 2, // "house" -> "House of the Dragon"
  startOfWord: 3, // "bad" -> "Breaking Bad"
  initials: 4, // "got" -> "Game of Thrones"
  middleOfWord: 5, // "hunter" -> "MINDHUNTER"
  // From here on, each typo adds 2. With equally many typos, matching the whole
  // title beats matching only part of it.
  wholeTitle: 6, // "breakingbad" -> "Breaking Bad"
  partOfTitle: 7, // "bad breaking" -> "Breaking Bad"
} as const;

export const hasTypos = (rank: number) => rank >= Rank.wholeTitle + 2;

// Normalized text and the variations of it used for comparing, worked out once
// because each text is compared many times.
type Form = {
  text: string;
  short: string; // without "the", "an" or "a"
  shortWords: string[];
  joined: string; // without spaces
  shortJoined: string;
  initials: string[];
};

function toForm(text: string): Form {
  const short = withoutArticle(text);
  return {
    text,
    short,
    shortWords: short.split(" "),
    joined: withoutSpaces(text),
    shortJoined: withoutSpaces(short),
    initials: [initials(text), initials(short)],
  };
}

// Text prepared for comparing, both as written and with abbreviations expanded.
export type PreparedText = { plain: string; forms: [Form, Form] };

export function prepare(text: string): PreparedText {
  const plain = normalize(text);
  const expanded = expand(plain);
  const form = toForm(plain);
  return { plain, forms: [form, expanded === plain ? form : toForm(expanded)] };
}

function rankTitle(query: Form, title: Form): number {
  if (title.text === query.text) return Rank.exact;
  if (title.short === query.short) return Rank.exactWithoutArticle;
  if (title.text.startsWith(query.text) || title.short.startsWith(query.text)) {
    return Rank.start;
  }
  if (title.text.includes(` ${query.text}`)) return Rank.startOfWord;
  if (query.joined.length > 1 && title.initials.includes(query.joined)) {
    return Rank.initials;
  }
  if (title.text.includes(query.text)) return Rank.middleOfWord;

  // Ignoring spaces finds "breakingbad", "mind hunter" and "gameof thrones".
  const joinedTitles =
    title.joined === title.shortJoined ? [title.joined] : [title.joined, title.shortJoined];
  const wholeTypos = Math.min(
    ...joinedTitles.map((joined) =>
      countTypos(query.joined, joined, allowedInTitle(query.joined, joined)),
    ),
  );
  const { length } = query.joined;
  const partTypos = Math.min(
    countTyposInWords(query.shortWords, title.shortWords),
    // Under four letters, the start of a title says too little.
    ...(length < 4 ? [] : joinedTitles).map((joined) =>
      countTyposAtStart(query.joined, joined, allowedInStart(length)),
    ),
  );
  return Math.min(
    Rank.wholeTitle + wholeTypos * 2,
    Rank.partOfTitle + partTypos * 2,
  );
}

export type Match = {
  rank: number; // see Rank
  distance: number; // breaks ties: typos between the search and the whole text
};

export const NO_MATCH: Match = { rank: Infinity, distance: Infinity };

export const compareMatches = (a: Match, b: Match) =>
  a.rank === b.rank ? a.distance - b.distance : a.rank - b.rank;

function compare(query: Form, text: Form): Match {
  const rank = rankTitle(query, text);
  if (rank === Infinity) return NO_MATCH;
  return { rank, distance: countTypos(query.joined, text.joined) };
}

export function matchText(query: PreparedText, text: PreparedText): Match {
  const plain = compare(query.forms[0], text.forms[0]);
  if (query.forms[0] === query.forms[1] && text.forms[0] === text.forms[1]) return plain;
  const full = compare(query.forms[1], text.forms[1]);
  return {
    rank: Math.min(plain.rank, full.rank),
    distance: Math.min(plain.distance, full.distance),
  };
}

// A stricter and much faster comparison, for the thousands of translated titles
// and nicknames: the whole title, a good part of it as written, or all of its
// words in another order. Typos only in the whole title, as in "mony heist".
export function matchLoosely({ forms: [query] }: PreparedText, { forms: [text] }: PreparedText): Match {
  const { length } = query.short;
  const at = (rank: number) => ({ rank, distance: Math.abs(query.joined.length - text.joined.length) });
  if (text.short === query.short) return length > 1 ? at(Rank.exactWithoutArticle) : NO_MATCH;
  // Less could be part of too many titles, or of a misspelled word.
  if (length < 5) return NO_MATCH;
  if (text.short.startsWith(query.short)) return at(Rank.start);
  if (text.text.includes(` ${query.short}`)) return at(Rank.startOfWord);
  if (length < 6) return NO_MATCH;
  // Among so many titles, some always look a bit like what was typed.
  const typos = countTypos(query.shortJoined, text.shortJoined, query.shortJoined.length < 10 ? 1 : 2);
  if (typos < Infinity) return { rank: Rank.wholeTitle + typos * 2, distance: typos };
  const hasWords = query.shortWords.length > 1 && query.shortWords.every((word) => text.shortWords.includes(word));
  return hasWords ? at(Rank.partOfTitle) : NO_MATCH;
}
