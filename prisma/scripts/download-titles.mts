// Collects the shows' other titles, for search: in other languages and
// alphabets, and nicknames. Writes src/lib/search/otherTitles.json, which the
// app reads; the app itself never contacts these services.
//
//   npx tsx prisma/scripts/download-titles.mts
//
// Nothing is made up. The titles come from:
// - TVmaze's list of each show's titles per country (CC BY-SA 4.0);
// - Wikidata's names and aliases (CC0), for the item with the show's IMDb ID.
//
// 1,000 shows take about 11 minutes. If it's interrupted, run it again: it
// continues where it stopped. Delete downloads/titles to start afresh.

import { existsSync } from "node:fs";
import path from "node:path";
import { normalize } from "../../src/lib/search/normalize";
import { DOWNLOADS, fetchJson, forEachOf, readJson, SELECTION_FILE, writeWhole, type SelectedShow } from "./tvmaze";

const DIR = path.join(DOWNLOADS, "titles");
const OUTPUT = path.join(process.cwd(), "src", "lib", "search", "otherTitles.json");
const selection = await readJson<SelectedShow[]>(SELECTION_FILE);

// --- TVmaze ----------------------------------------------------------------

type Aka = { name: string; country: { code: string } | null };
const akaFile = (id: number) => path.join(DIR, "tvmaze", `${id}.json`);
const missing = selection.filter(({ tvmazeId }) => !existsSync(akaFile(tvmazeId)));
console.log(`${missing.length} of ${selection.length} shows to ask TVmaze about, about ${Math.ceil((missing.length * 0.65) / 60)} min`);
await forEachOf(missing, async ({ tvmazeId }) => {
  await writeWhole(akaFile(tvmazeId), JSON.stringify((await fetchJson<Aka[]>(`/shows/${tvmazeId}/akas`)) ?? []));
});

// --- Wikidata --------------------------------------------------------------

// One file per show here too, by IMDb ID.
const BATCH = 60;
const nameFile = (imdbId: string) => path.join(DIR, "wikidata", `${imdbId}.json`);
const imdbIds = selection.flatMap(({ imdbId }) => imdbId ?? []);
const unasked = imdbIds.filter((id) => !existsSync(nameFile(id)));
for (let i = 0; i < unasked.length; i += BATCH) {
  const ids = unasked.slice(i, i + BATCH);
  const values = ids.map((id) => `"${id}"`).join(" ");
  const query = `SELECT ?imdb ?name WHERE { VALUES ?imdb { ${values} } ?item wdt:P345 ?imdb; rdfs:label|skos:altLabel|wdt:P1476|wdt:P1813 ?name. }`;
  const response = await fetch("https://query.wikidata.org/sparql", {
    method: "POST",
    headers: { Accept: "application/sparql-results+json", "User-Agent": "foreign-title-script/1.0" },
    body: new URLSearchParams({ query }),
  });
  if (!response.ok) throw new Error(`Wikidata returned ${response.status}; run this again later`);
  const { results } = (await response.json()) as { results: { bindings: { imdb: { value: string }; name: { value: string } }[] } };
  for (const id of ids) {
    await writeWhole(nameFile(id), JSON.stringify(results.bindings.filter((row) => row.imdb.value === id).map((row) => row.name.value)));
  }
  await new Promise((resolve) => setTimeout(resolve, 2_000));
}

// --- Together --------------------------------------------------------------

// Without notes such as "(TV series)" at the end.
const clean = (name: string) => name.replace(/\s*[(（][^()（）]*[)）]\s*$/, "").replace(/\s+/g, " ").trim();

const titles: Record<string, string[]> = {};
for (const { tvmazeId, title, imdbId } of selection) {
  const akas = (await readJson<Aka[]>(akaFile(tvmazeId))).map(({ name }) => name);
  // One spelling of each, as search sees them, and not the title itself.
  const seen = new Set([normalize(title), ""]);
  const names = [...akas, ...(imdbId ? await readJson<string[]>(nameFile(imdbId)) : [])].map(clean).filter((name) => {
    const plain = normalize(name);
    return !seen.has(plain) && seen.add(plain) && name.length <= 100;
  });
  if (names.length > 0) titles[`tvmaze:${tvmazeId}`] = names.sort();
}
const lines = Object.entries(titles).map(([id, names]) => `  ${JSON.stringify(id)}: ${JSON.stringify(names)}`);
await writeWhole(OUTPUT, `{\n${lines.join(",\n")}\n}\n`);
console.log(`${Object.values(titles).flat().length} titles of ${lines.length} shows`);
