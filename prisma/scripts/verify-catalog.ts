// Checks prisma/data/catalog.json and prints a report. Works offline.
//
//   node prisma/scripts/verify-catalog.ts
//
// Errors   = the data would not fit our Prisma schema (exit code 1).
// Warnings = gaps or inconsistencies in TVmaze's own data, reported as-is.

import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Catalog } from "./prepare-catalog";

const EXPECTED_SHOWS = 40;
const FILE = path.join(import.meta.dirname, "..", "data", "catalog.json");

const catalog: Catalog = JSON.parse(await readFile(FILE, "utf8"));
const errors: string[] = [];
const warnings: string[] = [];

function checkUnique(label: string, values: (string | number)[]) {
  const seen = new Set<string | number>();
  for (const value of values) {
    if (seen.has(value)) errors.push(`${label}: duplicate ${value}`);
    seen.add(value);
  }
}

const isDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

// --- Structure -------------------------------------------------------------

const shows = catalog.shows;
const seasons = shows.flatMap((show) => show.seasons);
const episodes = seasons.flatMap((season) => season.episodes);
const specials = shows.flatMap((show) => show.specials);

if (shows.length !== EXPECTED_SHOWS) {
  errors.push(`expected ${EXPECTED_SHOWS} shows, found ${shows.length}`);
}
checkUnique("show IDs", shows.map((show) => show.id));
checkUnique("season IDs", seasons.map((season) => season.id));
checkUnique("episode IDs", [...episodes, ...specials].map((e) => e.id));

for (const record of [...shows, ...seasons, ...episodes, ...specials]) {
  if (!record.id || !record.url?.startsWith("https://www.tvmaze.com/")) {
    errors.push(`record ${record.id} has no TVmaze ID or URL`);
  }
}

for (const show of shows) {
  const title = show.requestedTitle;
  if (!show.name) errors.push(`${title}: no name`);

  // Mirrors @@unique([showId, seasonNumber]).
  checkUnique(`${title} season numbers`, show.seasons.map((s) => s.number));

  for (const season of show.seasons) {
    const label = `${title} S${season.number}`;
    const numbers = season.episodes.map((e) => e.number ?? -1);

    // Mirrors @@unique([seasonId, episodeNumber]).
    checkUnique(`${label} episode numbers`, numbers);

    for (const episode of season.episodes) {
      const { number, type, airdate } = episode;
      if (type !== "regular" || !Number.isInteger(number)) {
        errors.push(`${label}: episode ${episode.id} is not a numbered regular episode`);
      }
      if (episode.season !== season.number) {
        errors.push(`${label}: episode ${episode.id} belongs to S${episode.season}`);
      }
      if (airdate && !isDate(airdate)) {
        errors.push(`${label}: episode ${episode.id} has bad airdate ${airdate}`);
      }
      if (airdate && airdate > catalog.generatedAt.slice(0, 10)) {
        warnings.push(`${label}E${number}: not aired yet (${airdate})`);
      }
    }

    if (season.episodes.length === 0) {
      warnings.push(`${label}: no regular episodes (premiere date: ${season.premiereDate})`);
    } else if (numbers.some((number, index) => number !== index + 1)) {
      warnings.push(`${label}: episode numbers are not 1..${numbers.length}`);
    }
    if (
      season.episodes.length > 0 &&
      season.episodeOrder !== null &&
      season.episodeOrder !== season.episodes.length
    ) {
      warnings.push(
        `${label}: TVmaze's episodeOrder is ${season.episodeOrder}, but it lists ${season.episodes.length}`,
      );
    }
  }

  const placeholders = show.seasons
    .flatMap((season) => season.episodes)
    .filter((e) => /^(tba|tbd|episode #?\d+)$/i.test(e.name ?? ""));
  if (placeholders.length > 0) {
    warnings.push(`${title}: ${placeholders.length} generic titles like "${placeholders[0].name}"`);
  }
}

// --- Counts ----------------------------------------------------------------

console.log(`Catalog generated ${catalog.generatedAt}`);
console.log(
  `${shows.length} shows, ${seasons.length} seasons, ` +
    `${episodes.length} regular episodes, ${specials.length} specials\n`,
);

console.table(
  shows.map((show) => {
    const all = show.seasons.flatMap((season) => season.episodes);
    return {
      show: show.requestedTitle,
      tvmazeId: show.id,
      status: show.status,
      seasons: show.seasons.length,
      episodes: all.length,
      specials: show.specials.length,
      noSummary: all.filter((e) => !e.summary).length,
      noImage: all.filter((e) => !e.image).length,
      noRuntime: all.filter((e) => !e.runtime).length,
      noAirdate: all.filter((e) => !e.airdate).length,
    };
  }),
);

// --- Missing metadata ------------------------------------------------------

// Counts every field that is null (or an empty list), whatever it is called.
function reportMissing(label: string, records: object[]) {
  const missing: Record<string, number> = {};
  for (const record of records) {
    for (const [key, value] of Object.entries(record)) {
      if (key === "seasons" || key === "episodes" || key === "specials") continue;
      // rating and externals are always objects; look inside them.
      const isGroup = key === "rating" || key === "externals";
      const fields = isGroup
        ? Object.entries(value).map(([inner, v]) => [`${key}.${inner}`, v] as const)
        : [[key, value] as const];
      for (const [name, v] of fields) {
        if (v === null || (Array.isArray(v) && v.length === 0)) {
          missing[name] = (missing[name] ?? 0) + 1;
        }
      }
    }
  }
  console.log(`\nMissing ${label} fields (of ${records.length}):`);
  for (const [name, count] of Object.entries(missing)) {
    console.log(`  ${name}: ${count}`);
  }
}

reportMissing("show", shows);
reportMissing("season", seasons);
reportMissing("regular episode", episodes);
reportMissing("special", specials);

console.log(`\nWarnings (${warnings.length}):`);
for (const warning of warnings) console.log(`  - ${warning}`);
console.log(`\nErrors (${errors.length}):`);
for (const error of errors) console.log(`  - ${error}`);

if (errors.length > 0) process.exitCode = 1;
