// Chooses the shows for the catalog from TVmaze's list of all shows, and
// writes prisma/data/catalog-selection.json. The criteria are explained in
// prisma/data/README.md.
//
//   npx tsx prisma/scripts/select-catalog.mts
//
// Shows that are in the selection already always stay in it.

import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { DATA, DOWNLOADS, readJson, SELECTION_FILE, writeWhole, type Catalog, type SelectedShow, type TvmazeShow } from "./tvmaze";

const TOTAL = 1000;

// How many shows to have, at least, of each kind, counting those chosen before.
// Targets, not strict quotas: if there aren't enough, there are fewer.
const LANGUAGES: Record<string, number> = {
  Japanese: 45, Korean: 32, Spanish: 28, French: 20, Hindi: 20, German: 15, Chinese: 12, Turkish: 10, Danish: 9,
  Swedish: 9, Italian: 8, Norwegian: 8, Portuguese: 8, Russian: 6, Thai: 7, Dutch: 6, Hebrew: 6, Polish: 5, Arabic: 5,
  Finnish: 3, Icelandic: 3, Ukrainian: 2, Czech: 2, Greek: 2, Hungarian: 2, Tagalog: 3, Tamil: 3, Telugu: 2, Bengali: 2,
  Urdu: 3, Welsh: 2, Irish: 1, Indonesian: 2, Vietnamese: 1, Romanian: 1, Serbian: 1, Catalan: 1,
};
const FORMATS: Record<string, number> = {
  Animation: 110, Documentary: 55, Reality: 50, "Game Show": 20, "Talk Show": 14, Variety: 18, "Panel Show": 10,
};
const DECADES: Record<string, number> = {
  "195": 12, "196": 26, "197": 26, "198": 36, "199": 62, "200": 100, "201": 130, "202": 105,
};
const COUNTRIES: Record<string, number> = { GB: 120, CA: 25, AU: 20, IE: 8, NZ: 8, ZA: 3, NG: 2, BR: 5, MX: 6, AR: 4, CO: 4 };
const GENRES: Record<string, number> = {
  War: 20, Western: 15, Legal: 15, Medical: 15, Espionage: 15, Horror: 30, Supernatural: 40, Music: 20, Sports: 15, Food: 15,
  Nature: 12, Travel: 10, Children: 35, Family: 40, History: 45, Fantasy: 60, "Science-Fiction": 80, Romance: 70, DIY: 6,
};

// Landmarks that the rules below happened to miss. A judgement, not a measure.
const HAND_PICKED: Record<number, string> = {
  38963: "The Mandalorian", 768: "Planet Earth", 41821: "Bluey", 138: "The Leftovers", 52341: "Andor", 3934: "Borgen",
  367: "Six Feet Under", 33320: "Derry Girls", 537: "30 Rock", 142: "Veep", 157: "The Americans", 194: "Hannibal",
  29575: "Watchmen", 755: "Freaks and Geeks", 1254: "My So-Called Life", 551: "Curb Your Enthusiasm", 383: "Peep Show",
  1667: "The Thick of It", 1292: "The Office", 548: "Skins", 2071: "Fullmetal Alchemist: Brotherhood", 8244: "Monster",
  1615: "Steven Universe", 912: "The Boondocks", 51127: "Scam 1992: The Harshad Mehta Story", 49403: "Kota Factory",
  12899: "Shtisel", 38317: "I May Destroy You", 42361: "Normal People", 44909: "Reservation Dogs", 8246: "The Civil War",
  5515: "Roots", 1104: "I, Claudius", 470: "The Prisoner", 1526: "RuPaul's Drag Race", 55350: "Abbott Elementary",
  5967: "Insecure", 30202: "When They See Us",
};

// Of every six shows chosen, one is lesser-known. The others are the most
// popular; hundreds are equally popular, and for three of them the rating
// decides between those. It never excludes a show.
const TURNS = ["popular", "rated", "popular", "rated", "rated", "lesser-known"] as const;

// Events and broadcasts, rather than series to follow.
const OTHER_TYPES = ["News", "Sports", "Award Show"];

const DIR = path.join(DOWNLOADS, "index");
const today = new Date().toISOString().slice(0, 10);
const pages = (await readdir(DIR)).filter((name) => name.endsWith(".json"));
const all = (await Promise.all(pages.map((name) => readJson<TvmazeShow[]>(path.join(DIR, name))))).flat();
const byId = new Map(all.map((show) => [show.id, show]));

const isEligible = (show: TvmazeShow) =>
  !!show.name && !!show.summary && !!show.image && !!show.language && !!show.premiered && show.premiered <= today &&
  show.status !== "In Development" && !!show.type && !OTHER_TYPES.includes(show.type) && !show.genres.includes("Adult");

const eligible = all.filter(isEligible).sort((a, b) => b.weight - a.weight || a.id - b.id);
const byRating = eligible.toSorted((a, b) => b.weight - a.weight || (b.rating.average ?? 0) - (a.rating.average ?? 0) || a.id - b.id);
// Not the obscurest ones, which often have little information: someone rated
// them (however badly), and they are on IMDb too. In a fixed but arbitrary order.
const shuffled = (id: number) => (id * 2_654_435_761) % 4_294_967_296;
const lesserKnown = eligible
  .filter((show) => show.weight >= 30 && show.weight < 80 && show.rating.average !== null && show.externals.imdb)
  .sort((a, b) => shuffled(a.id) - shuffled(b.id));

const chosen = new Map<number, TvmazeShow>();
let added = 0;
function fill(target: number, matches: (show: TvmazeShow) => boolean) {
  let missing = target - [...chosen.values()].filter(matches).length;
  while (missing-- > 0) {
    const list = { popular: eligible, rated: byRating, "lesser-known": lesserKnown }[TURNS[added++ % TURNS.length]];
    const isNew = (show: TvmazeShow) => !chosen.has(show.id) && matches(show);
    const show = list.find(isNew) ?? eligible.find(isNew);
    if (!show) return;
    chosen.set(show.id, show);
  }
}

const first = await readJson<Catalog>(path.join(DATA, "catalog.json"));
const earlier = existsSync(SELECTION_FILE) ? await readJson<SelectedShow[]>(SELECTION_FILE) : [];
for (const id of [...first.shows.map((show) => show.id), ...earlier.map((show) => show.tvmazeId)]) {
  const show = byId.get(id);
  if (!show) throw new Error(`TVmaze no longer lists show ${id}`);
  chosen.set(id, show);
}

for (const [id, title] of Object.entries(HAND_PICKED)) {
  const show = byId.get(Number(id));
  if (show?.name !== title) throw new Error(`Show ${id} is ${show?.name}, not ${title}`);
  chosen.set(show.id, show);
}

const countryOf = (show: TvmazeShow) => (show.network ?? show.webChannel)?.country?.code;
for (const [language, target] of Object.entries(LANGUAGES)) fill(target, (show) => show.language === language);
for (const [type, target] of Object.entries(FORMATS)) fill(target, (show) => show.type === type);
for (const [code, target] of Object.entries(COUNTRIES)) fill(target, (show) => countryOf(show) === code);
for (const [genre, target] of Object.entries(GENRES)) fill(target, (show) => show.genres.includes(genre));
for (const [decade, target] of Object.entries(DECADES)) fill(target, (show) => show.premiered!.startsWith(decade) && show.type === "Scripted");
if (chosen.size > TOTAL) console.warn(`The targets add up to more than ${TOTAL} shows`);
fill(TOTAL, () => true);

const selection: SelectedShow[] = [...chosen.values()]
  .sort((a, b) => a.id - b.id)
  .map((show) => ({ tvmazeId: show.id, title: show.name, premiereYear: Number(show.premiered!.slice(0, 4)), imdbId: show.externals.imdb }));
await writeWhole(SELECTION_FILE, `[\n${selection.map((show) => `  ${JSON.stringify(show)}`).join(",\n")}\n]\n`);

// --- Report ----------------------------------------------------------------

const shows = [...chosen.values()];
function report(label: string, keysOf: (show: TvmazeShow) => (string | null | undefined)[]) {
  const counts = new Map<string, number>();
  for (const show of shows) for (const key of keysOf(show)) counts.set(key ?? "unknown", (counts.get(key ?? "unknown") ?? 0) + 1);
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  console.log(`\n${label} (${sorted.length}): ${sorted.map(([key, count]) => `${key} ${count}`).join(", ")}`);
}
const band = (value: number | null) => (value === null ? "none" : value < 5 ? "under 5" : value < 6 ? "5-6" : value < 7 ? "6-7" : value < 8 ? "7-8" : "8+");
console.log(`${shows.length} of ${eligible.length} eligible shows (${all.length} in all)`);
report("Languages", (show) => [show.language]);
report("Countries", (show) => [countryOf(show)]);
report("Formats", (show) => [show.type]);
report("Decades", (show) => [`${show.premiered!.slice(0, 3)}0s`]);
report("Genres", (show) => (show.genres.length > 0 ? show.genres : [null]));
report("Status", (show) => [show.status]);
report("TVmaze ratings", (show) => [band(show.rating.average)]);
report("Popularity", (show) => [show.weight >= 95 ? "95-100" : show.weight >= 80 ? "80-94" : show.weight >= 50 ? "50-79" : "under 50"]);
