// Imports prisma/data/catalog.json into the database in DATABASE_URL, then
// reads it back and checks that it matches.
//
//   npx tsx prisma/scripts/import-catalog.ts
//
// Safe to run repeatedly: missing rows are added, rows that differ from the
// catalog are updated, and no show, season, episode or genre is ever deleted,
// so their IDs stay the same. The only thing removed is a link between a show
// and a genre that the catalog no longer lists for it. Users and their watch
// logs are never touched. Specials are skipped because our Episode model
// needs an episode number.

import "dotenv/config"; // must come first: the Prisma client reads DATABASE_URL
import { readFile } from "node:fs/promises";
import path from "node:path";
import prisma from "@/lib/prisma";
import {
  episodeFields,
  episodeNumberOf,
  externalIdOf,
  findChanges,
  genreNamesOf,
  seasonFields,
  showFields,
  type CatalogShow,
} from "./catalogFields";
import type { Catalog } from "./prepare-catalog";

const FILE = path.join(process.cwd(), "prisma", "data", "catalog.json");

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

type Database = Pick<typeof prisma, "show" | "season" | "episode" | "genre" | "showGenre">;

// Loads a show with its seasons, episodes and genres, or null if it isn't
// there yet.
const findShow = (db: Database, show: CatalogShow) =>
  db.show.findUnique({
    where: { externalId: externalIdOf(show) },
    include: {
      seasons: { include: { episodes: true } },
      genres: { include: { genre: true } },
    },
  });

type Counts = Record<
  "shows" | "seasons" | "episodes" | "genres" | "showGenres",
  { created: number; updated: number; unchanged: number; removed: number }
>;

// Adds the catalog's genres that the database doesn't have yet, and returns
// the ID of every catalog genre by name.
async function importGenres(db: Database, catalog: Catalog, counts: Counts) {
  const names = [...new Set(catalog.shows.flatMap(genreNamesOf))];
  const existing = await db.genre.findMany({ where: { name: { in: names } } });
  const missing = names.filter((name) => !existing.some((genre) => genre.name === name));
  if (missing.length > 0) {
    await db.genre.createMany({ data: missing.map((name) => ({ name })) });
  }
  counts.genres.created += missing.length;
  counts.genres.unchanged += existing.length;

  const genres = await db.genre.findMany({ where: { name: { in: names } } });
  return new Map(genres.map((genre) => [genre.name, genre.id]));
}

// Makes a show's genre links match the catalog. An empty genre list in the
// catalog means "unknown", so the links are then left as they are.
async function importShowGenres(
  db: Database,
  showId: number,
  names: string[],
  linkedGenreIds: number[],
  genreIds: Map<string, number>,
  counts: Counts,
) {
  if (names.length === 0) return;
  const wanted = names.map((name) => genreIds.get(name)!);
  const added = wanted.filter((id) => !linkedGenreIds.includes(id));
  const removed = linkedGenreIds.filter((id) => !wanted.includes(id));

  if (added.length > 0) {
    await db.showGenre.createMany({ data: added.map((genreId) => ({ showId, genreId })) });
  }
  if (removed.length > 0) {
    await db.showGenre.deleteMany({ where: { showId, genreId: { in: removed } } });
  }
  counts.showGenres.created += added.length;
  counts.showGenres.removed += removed.length;
  counts.showGenres.unchanged += wanted.length - added.length;
}

async function importCatalog(db: Database, catalog: Catalog) {
  const zero = () => ({ created: 0, updated: 0, unchanged: 0, removed: 0 });
  const counts: Counts = {
    shows: zero(),
    seasons: zero(),
    episodes: zero(),
    genres: zero(),
    showGenres: zero(),
  };
  const genreIds = await importGenres(db, catalog, counts);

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

    const linkedGenreIds = showRow?.genres.map((link) => link.genreId) ?? [];
    await importShowGenres(db, showId, genreNamesOf(show), linkedGenreIds, genreIds, counts);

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
  const matched = { shows: 0, seasons: 0, episodes: 0, showGenres: 0 };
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

    const linked = showRow.genres.map((link) => link.genre.name).sort();
    const listed = genreNamesOf(show).sort();
    if (listed.length > 0 && linked.join() !== listed.join()) {
      problems.push(`${show.name}: genres are ${linked.join(", ")}, not ${listed.join(", ")}`);
    } else matched.showGenres += linked.length;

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
  const genreLinks = catalog.shows.flatMap(genreNamesOf).length;
  console.log(`  genres:   ${matched.showGenres} of ${genreLinks} show-genre links match`);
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
