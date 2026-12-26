// Recognizes a country in a search, as in "office us" and "the british office".
// Expects normalized text; see normalize.ts.

import { normalize } from "./normalize";

// Besides the country's name in the catalog: abbreviations and adjectives.
const OTHER_NAMES: Record<string, string> = {
  "United States": "us, usa, u s, u s a, america, american",
  "United Kingdom": "uk, u k, gb, britain, great britain, british, england, english",
  Australia: "au, aus, australian",
  Canada: "canadian",
  "New Zealand": "nz",
  Ireland: "irish",
  India: "indian, hindi",
  Japan: "jp, japanese",
  "Korea, Republic of": "korea, south korea, korean, kr",
  China: "chinese",
  "Taiwan, Province of China": "taiwan, taiwanese",
  France: "fr, french",
  Germany: "de, german",
  Spain: "spanish",
  Italy: "italian",
  Mexico: "mexican",
  Brazil: "brazilian",
  Argentina: "argentinian",
  Colombia: "colombian",
  Sweden: "swedish",
  Norway: "norwegian",
  Denmark: "danish",
  Finland: "finnish",
  Belgium: "belgian",
  Turkey: "turkish",
  Israel: "israeli",
  "Russian Federation": "russia, russian",
  Ukraine: "ukrainian",
  "Czech Republic": "czech",
};

const cache = new Map<string, string[]>();
function namesOf(country: string): string[] {
  let names = cache.get(country);
  if (!names) cache.set(country, (names = [country, ...(OTHER_NAMES[country] ?? "").split(", ").filter(Boolean)].map(normalize)));
  return names;
}

// Splits "office us" into what's searched for, "office", and the countries it
// can mean. More than one split is possible, so all are returned.
export function splitCountry(typed: string, countries: Iterable<string>): { title: string; country: string }[] {
  const text = typed.replace(/^the /, "");
  // Also countries that no show is from.
  return [...new Set([...Object.keys(OTHER_NAMES), ...countries])].flatMap((country) =>
    namesOf(country).flatMap((name) => [
      ...(text.endsWith(` ${name}`) ? [{ title: text.slice(0, -name.length - 1), country }] : []),
      ...(text.startsWith(`${name} `) ? [{ title: text.slice(name.length + 1), country }] : []),
    ]),
  );
}
