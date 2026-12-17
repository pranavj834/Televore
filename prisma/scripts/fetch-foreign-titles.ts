// Downloads the shows' titles in other alphabets from Wikidata and saves them
// to src/lib/search/foreignTitles.json, so that searching for "進撃の巨人" can find
// "Attack on Titan". The running app never contacts Wikidata.
//
//   node prisma/scripts/fetch-foreign-titles.ts
//
// Shows are looked up by IMDb ID. Wikidata's data is public domain (CC0). Anyone
// can edit it, so look over the changes before committing them.

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Catalog } from "./prepare-catalog";

const ROOT = path.join(import.meta.dirname, "..", "..");
const CATALOG_FILE = path.join(ROOT, "prisma", "data", "catalog.json");
const OUTPUT_FILE = path.join(ROOT, "src", "lib", "search", "foreignTitles.json");

const catalog: Catalog = JSON.parse(await readFile(CATALOG_FILE, "utf8"));
const imdbIds = catalog.shows.map((show) => show.externals.imdb);

// Names (rdfs:label) and alternative names (skos:altLabel) in every language.
const query = `
  SELECT ?imdb ?name WHERE {
    VALUES ?imdb { ${imdbIds.map((id) => `"${id}"`).join(" ")} }
    ?item wdt:P345 ?imdb; rdfs:label|skos:altLabel ?name.
  }`;
const response = await fetch("https://query.wikidata.org/sparql", {
  method: "POST",
  headers: {
    Accept: "application/sparql-results+json",
    "User-Agent": "foreign-title-script/1.0",
  },
  body: new URLSearchParams({ query }),
});
if (!response.ok) throw new Error(`Wikidata returned ${response.status}`);

const { results } = (await response.json()) as {
  results: { bindings: { imdb: { value: string }; name: { value: string } }[] };
};

// Keyed by Show.externalId, which stays the same if a title changes.
const foreignTitles: Record<string, string[]> = {};
for (const show of catalog.shows) {
  const names = results.bindings
    .filter((row) => row.imdb.value === show.externals.imdb)
    // Remove notes such as "(TV series)" from the end.
    .map((row) => row.name.value.replace(/\s*[(（][^()（）]*[)）]\s*$/, "").trim())
    // Keep names written mostly in another alphabet.
    .filter((name) => {
      const letters = name.match(/\p{L}/gu) ?? [];
      const latin = name.match(/\p{Script=Latin}/gu) ?? [];
      return letters.length > latin.length * 2;
    });
  foreignTitles[`tvmaze:${show.id}`] = [...new Set(names)].sort();
}

await writeFile(OUTPUT_FILE, `${JSON.stringify(foreignTitles, null, 2)}\n`);

for (const show of catalog.shows) {
  console.log(`${show.name}: ${foreignTitles[`tvmaze:${show.id}`].length}`);
}
