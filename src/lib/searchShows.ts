// Searches show titles, allowing for partial titles and small typos.
//
// This runs in JavaScript on the titles already read from the database, which
// is fine for a small catalog. If it grows to many thousands of shows, move
// the matching into PostgreSQL (for example with the pg_trgm extension).

// Lowercase, without accents or punctuation: "The Queen's Gambit" becomes
// "the queens gambit".
function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const withoutArticle = (text: string) => text.replace(/^(the|an|a) /, "");
const withoutSpaces = (text: string) => text.replaceAll(" ", "");

// Words under four letters must be spelled correctly, or too many titles
// would match.
function allowedTypos(length: number): number {
  if (length < 4) return 0;
  return length < 7 ? 1 : 2;
}

// The number of typos between two strings: letters added, missing, changed, or
// swapped with their neighbour (optimal string alignment distance).
function countTypos(a: string, b: string): number {
  // rows[i][j] = typos between the first i letters of a and first j of b.
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    rows[i] = [i];
    for (let j = 1; j <= b.length; j++) {
      const changed = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(
        rows[i - 1][j] + 1,
        rows[i][j - 1] + 1,
        rows[i - 1][j - 1] + changed,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
      }
    }
  }
  return rows[a.length][b.length];
}

// Typos between the search and the whole title, or null if there are too many.
// Ignoring spaces lets "breakingbad" and "mind hunter" match.
function countWholeTypos(query: string, title: string): number | null {
  const joinedQuery = withoutSpaces(query);
  const typos = Math.min(
    countTypos(joinedQuery, withoutSpaces(title)),
    countTypos(joinedQuery, withoutSpaces(withoutArticle(title))),
  );
  // A whole title is strong evidence, so even three letters may have a typo.
  const allowed = joinedQuery.length === 3 ? 1 : allowedTypos(joinedQuery.length);
  return typos <= allowed ? typos : null;
}

// Typos needed to match every search word to a word in the title, in any
// order, or null if a word has no close match.
function countWordTypos(query: string, title: string): number | null {
  const titleWords = title.split(" ");
  let total = 0;
  for (const word of query.split(" ")) {
    const typos = Math.min(
      ...titleWords.map((titleWord) =>
        titleWord.startsWith(word) ? 0 : countTypos(word, titleWord),
      ),
    );
    if (typos > allowedTypos(word.length)) return null;
    total += typos;
  }
  return total;
}

// How well a title matches: 0 is best, null is no match. Both arguments must
// already be normalized.
function scoreTitle(query: string, title: string): number | null {
  if (title === query) return 0;

  const shortQuery = withoutArticle(query);
  const shortTitle = withoutArticle(title);
  if (shortTitle === shortQuery) return 1; // "office" -> "The Office"
  if (title.startsWith(query) || shortTitle.startsWith(query)) return 2;
  if (title.includes(` ${query}`)) return 3; // start of a later word
  if (title.includes(query)) return 4; // anywhere else

  // From here on, fewer typos is better. With equally many, matching the whole
  // title beats matching only some of its words.
  const wholeTypos = countWholeTypos(query, title);
  const wordTypos = countWordTypos(shortQuery, shortTitle);
  const score = Math.min(
    wholeTypos === null ? Infinity : 5 + wholeTypos * 2,
    wordTypos === null ? Infinity : 6 + wordTypos * 2,
  );
  return score === Infinity ? null : score;
}

// Returns the matching shows, best match first. Equally good matches keep the
// order they were passed in.
export function searchShows<T extends { title: string }>(
  shows: T[],
  query: string,
): T[] {
  const normalizedQuery = normalize(query);
  if (normalizedQuery === "") return []; // nothing but punctuation

  return shows
    .flatMap((show) => {
      const score = scoreTitle(normalizedQuery, normalize(show.title));
      return score === null ? [] : [{ show, score }];
    })
    .sort((a, b) => a.score - b.score)
    .map((result) => result.show);
}
