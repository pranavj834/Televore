// Searches show descriptions by keyword, for searches such as "chemistry
// teacher" or "mob family". It matches words, not meaning.

import { countTypos } from "./matchText";
import { normalize } from "./normalize";

// Words too common to say anything about a show.
export const FILLER_WORDS = new Set(
  (
    "a an the that this these those and or but of in on at to for from by with " +
    "about as is are was were be been being has have had do does did it its he " +
    "she they them his her their him who whom whose which what when where why " +
    "how not no so if into out up down over than then there here i me my you " +
    "your we us our one some any all more most very just can will would could " +
    "should may might must also only " +
    "show shows series tv season seasons episode episodes watch called named something"
  ).split(" "),
);

// Words that mean nearly the same thing. A word may only be in one group.
const SYNONYMS = [
  "cop police policeman detective officer sheriff",
  "mob mafia gangster mobster",
  "funny comedy sitcom humor hilarious",
  "lawyer attorney solicitor",
  "alien extraterrestrial",
  "war battle combat",
  "killer murderer murder",
  "drug meth cocaine narcotics",
  "kid child children boy girl",
  "boss manager ceo",
  "scary horror horrifying terrifying",
  "spy espionage secret intelligence",
  "rich wealthy privileged millionaire",
  "prison jail",
  "supernatural paranormal",
].map((group) => group.split(" "));

// Removes common endings, so that "killers" matches "killer" and "solving"
// matches "solve". The result isn't always a real word.
function stem(word: string): string {
  if (!/^[a-z]{4,}$/.test(word)) return word;
  const result = word
    .replace(/ies$/, "y")
    .replace(/([^s])s$/, "$1")
    .replace(/(?<=[a-z]{3})(ing|ed)$/, "")
    .replace(/(?<=[a-z]{3})e$/, "");
  return result.replace(/([bdgmnprt])\1$/, "$1");
}

const SYNONYM_STEMS = new Map(
  SYNONYMS.flatMap((group) => {
    const stems = group.map(stem);
    return stems.map((word) => [word, stems] as const);
  }),
);

export type PreparedDescription = Map<string, string>; // stem -> word as written

export function prepareDescription(description: string | null): PreparedDescription {
  const words = normalize(description ?? "").split(" ");
  return new Map(
    words
      .filter((word) => word !== "" && !FILLER_WORDS.has(word))
      .map((word) => [stem(word), word]),
  );
}

// The word in the description that matches a search word, if there is one.
export function findInDescription(
  word: string,
  description: PreparedDescription,
): { word: string; isSynonym: boolean } | undefined {
  const searched = stem(word);
  const exact = description.get(searched);
  if (exact !== undefined) return { word: exact, isSynonym: false };
  for (const synonym of SYNONYM_STEMS.get(searched) ?? []) {
    const found = description.get(synonym);
    if (found !== undefined) return { word: found, isSynonym: true };
  }
  return undefined;
}

// The same, but allowing one typo in longer words.
export function findMisspelledInDescription(
  word: string,
  description: PreparedDescription,
): string | undefined {
  if (word.length < 7) return undefined;
  return [...description.values()].find((written) => countTypos(word, written, 1) === 1);
}
