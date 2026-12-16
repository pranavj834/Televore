// Imports prisma/data/catalog.json into the database in DATABASE_URL, then
// reads it back and checks that it matches.
//
//   npx tsx prisma/scripts/import-catalog.ts
//
// Safe to run repeatedly: missing rows are added, rows that differ from the
// catalog are updated, and nothing is ever deleted. Specials are skipped
// because our Episode model needs an episode number.

import "dotenv/config"; // must come first: the Prisma client reads DATABASE_URL
import { readFile } from "node:fs/promises";
import path from "node:path";
import prisma from "@/lib/prisma";
import type { Catalog } from "./prepare-catalog";

type CatalogShow = Catalog["shows"][number];
type CatalogSeason = CatalogShow["seasons"][number];
type CatalogEpisode = CatalogSeason["episodes"][number];

const FILE = path.join(process.cwd(), "prisma", "data", "catalog.json");

// ---------------------------------------------------------------------------
// Catalog record -> database columns
// ---------------------------------------------------------------------------

function htmlToText(html: string): string {
  return html
    .replace(/<\/p>\s*<p>/gi, "\n\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, "&") // last, so "&amp;lt;" becomes "&lt;" and not "<"
    .trim();
}

// The prefix says which provider the ID belongs to.
const externalIdOf = (show: CatalogShow) => `tvmaze:${show.id}`;

const showFields = (show: CatalogShow) => ({
  title: show.name,
  description: show.summary === null ? null : htmlToText(show.summary),
  posterUrl: show.image?.original ?? null,
});

const seasonFields = (season: CatalogSeason) => ({
  title: season.name,
});

const episodeFields = (episode: CatalogEpisode) => ({
  title: episode.name,
  // A calendar date, stored as midnight UTC.
  airDate: episode.airdate === null ? null : new Date(`${episode.airdate}T00:00:00Z`),
  runtimeMinutes: episode.runtime,
});

// prepare-catalog.ts only puts numbered episodes in a season, so this is a
// safety check that also tells TypeScript the number isn't null.
function episodeNumberOf(episode: CatalogEpisode): number {
  if (episode.number === null) {
    throw new Error(`Episode ${episode.url} has no episode number`);
  }
  return episode.number;
}

// Returns the fields of `row` that need changing to match the catalog, or null
// if there are none. A null in the catalog means "unknown", so it never erases
// a value that is already in the database.
function findChanges<T extends object>(row: NoInfer<T>, wanted: T): Partial<T> | null {
  const changes: Partial<T> = {};
  for (const key of Object.keys(wanted) as (keyof T)[]) {
    const current = row[key];
    const value = wanted[key];
    const same =
      value instanceof Date && current instanceof Date
        ? value.getTime() === current.getTime()
        : value === current;
    if (value !== null && !same) changes[key] = value;
  }
  return Object.keys(changes).length > 0 ? changes : null;
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

type Database = Pick<typeof prisma, "show" | "season" | "episode">;

// Loads a show with its seasons and episodes, or null if it isn't there yet.
const findShow = (db: Database, show: CatalogShow) =>
  db.show.findUnique({
    where: { externalId: externalIdOf(show) },
    include: { seasons: { include: { episodes: true } } },
  });

async function importCatalog(db: Database, catalog: Catalog) {
  const counts = {
    shows: { created: 0, updated: 0, unchanged: 0 },
    seasons: { created: 0, updated: 0, unchanged: 0 },
    episodes: { created: 0, updated: 0, unchanged: 0 },
  };

  for (const show of catalog.shows) {
    const showRow = await findShow(db, show);
    let showId: number;

    if (!showRow) {
      const data = { externalId: externalIdOf(show), ...showFields(show) };
      showId = (await db.show.create({ data })).id;
      counts.shows.created++;
    } else {
      showId = showRow.id;
      const data = findChanges(showRow, showFields(show));
      if (data) await db.show.update({ where: { id: showId }, data });
      counts.shows[data ? "updated" : "unchanged"]++;
    }

    for (const season of show.seasons) {
      const seasonRow = showRow?.seasons.find((s) => s.seasonNumber === season.number);
      let seasonId: number;

      if (!seasonRow) {
        const data = { showId, seasonNumber: season.number, ...seasonFields(season) };
        seasonId = (await db.season.create({ data })).id;
        counts.seasons.created++;
      } else {
        seasonId = seasonRow.id;
        const data = findChanges(seasonRow, seasonFields(season));
        if (data) await db.season.update({ where: { id: seasonId }, data });
        counts.seasons[data ? "updated" : "unchanged"]++;
      }

      const newEpisodes = [];
      for (const episode of season.episodes) {
        const episodeNumber = episodeNumberOf(episode);
        const row = seasonRow?.episodes.find((e) => e.episodeNumber === episodeNumber);

        if (!row) {
          newEpisodes.push({ seasonId, episodeNumber, ...episodeFields(episode) });
          counts.episodes.created++;
        } else {
          const data = findChanges(row, episodeFields(episode));
          if (data) await db.episode.update({ where: { id: row.id }, data });
          counts.episodes[data ? "updated" : "unchanged"]++;
        }
      }
      if (newEpisodes.length > 0) {
        await db.episode.createMany({ data: newEpisodes });
      }
    }
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

// Reads everything back and compares it with the catalog, field by field.
async function verifyImport(db: Database, catalog: Catalog) {
  const matched = { shows: 0, seasons: 0, episodes: 0 };
  const problems: string[] = [];
  // Rows under a catalog show that the catalog doesn't have. They are left
  // alone, since someone may have logged them, but are worth knowing about.
  const extras: string[] = [];

  for (const show of catalog.shows) {
    const showRow = await findShow(db, show);
    if (!showRow) {
      problems.push(`${show.name}: missing`);
      continue;
    }
    if (findChanges(showRow, showFields(show))) problems.push(`${show.name}: differs`);
    else matched.shows++;

    for (const season of show.seasons) {
      const label = `${show.name} S${season.number}`;
      const seasonRow = showRow.seasons.find((s) => s.seasonNumber === season.number);
      if (!seasonRow) {
        problems.push(`${label}: missing`);
        continue;
      }
      if (findChanges(seasonRow, seasonFields(season))) problems.push(`${label}: differs`);
      else matched.seasons++;

      for (const episode of season.episodes) {
        const row = seasonRow.episodes.find((e) => e.episodeNumber === episode.number);
        if (!row) problems.push(`${label}E${episode.number}: missing`);
        else if (findChanges(row, episodeFields(episode))) {
          problems.push(`${label}E${episode.number}: differs`);
        } else matched.episodes++;
      }

      for (const row of seasonRow.episodes) {
        if (!season.episodes.some((e) => e.number === row.episodeNumber)) {
          extras.push(`${label}E${row.episodeNumber}`);
        }
      }
    }

    for (const row of showRow.seasons) {
      if (!show.seasons.some((s) => s.number === row.seasonNumber)) {
        extras.push(`${show.name} S${row.seasonNumber}`);
      }
    }
  }
  return { matched, problems, extras };
}

// ---------------------------------------------------------------------------

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const { host, pathname } = new URL(process.env.DATABASE_URL);
  console.log(`Importing into ${host}${pathname}\n`);

  const catalog: Catalog = JSON.parse(await readFile(FILE, "utf8"));

  // One transaction: if anything fails, the database is left as it was.
  const counts = await prisma.$transaction((tx) => importCatalog(tx, catalog), {
    timeout: 120_000,
  });
  console.table(counts);

  const { matched, problems, extras } = await verifyImport(prisma, catalog);
  const seasons = catalog.shows.flatMap((show) => show.seasons);
  const episodes = seasons.flatMap((season) => season.episodes);
  const specials = catalog.shows.flatMap((show) => show.specials);

  console.log("\nVerified against the catalog:");
  console.log(`  shows:    ${matched.shows} of ${catalog.shows.length} match`);
  console.log(`  seasons:  ${matched.seasons} of ${seasons.length} match`);
  console.log(`  episodes: ${matched.episodes} of ${episodes.length} match`);
  console.log(`  specials: ${specials.length} skipped`);

  if (extras.length > 0) {
    console.log(`\nIn the database but not the catalog (left alone): ${extras.join(", ")}`);
  }
  if (problems.length > 0) {
    console.error(`\n${problems.length} problem(s):\n  ${problems.join("\n  ")}`);
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
