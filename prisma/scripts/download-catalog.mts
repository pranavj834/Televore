// Downloads the selected shows with their seasons and episodes, one file each,
// into prisma/data/downloads/shows. It never touches the database.
//
//   npx tsx prisma/scripts/download-catalog.mts            # what's missing
//   npx tsx prisma/scripts/download-catalog.mts --refresh  # everything again
//
// 1,000 shows take about 10 minutes. If it's interrupted, or some shows fail,
// run it again: without --refresh it only fetches what's missing. A show that
// fails keeps its earlier file.

import { existsSync } from "node:fs";
import path from "node:path";
import {
  DOWNLOADS, fetchJson, forEachOf, readJson, SELECTION_FILE, writeWhole,
  type CatalogShow, type SelectedShow, type TvmazeEpisode, type TvmazeSeason, type TvmazeShow,
} from "./tvmaze";

type Answer = TvmazeShow & { _embedded: { seasons: TvmazeSeason[]; episodeswithspecials: TvmazeEpisode[] } };

async function fetchShow({ tvmazeId, title, premiereYear, imdbId }: SelectedShow): Promise<CatalogShow> {
  const answer = await fetchJson<Answer>(`/shows/${tvmazeId}?embed[]=seasons&embed[]=episodeswithspecials`);
  if (!answer) throw new Error("TVmaze no longer has it");
  const { _embedded, ...show } = answer;
  const year = Number(show.premiered?.slice(0, 4));
  if (show.id !== tvmazeId || (imdbId && show.externals.imdb !== imdbId) || year !== premiereYear) {
    throw new Error(`expected "${title}" (${premiereYear}, ${imdbId}), got "${show.name}" (${year}, ${show.externals.imdb})`);
  }

  // Our Episode table needs an episode number, and specials don't have one, so
  // they are kept in their own list instead of being given a made-up number.
  const { seasons, episodeswithspecials: episodes } = _embedded;
  const regular = episodes.filter((e) => e.type === "regular" && e.number !== null);
  const orphan = regular.find((e) => !seasons.some((season) => season.number === e.season));
  if (orphan) throw new Error(`episode ${orphan.url} has no matching season`);
  return {
    ...show,
    seasons: seasons.map((season) => ({ ...season, episodes: regular.filter((e) => e.season === season.number) })),
    specials: episodes.filter((e) => !regular.includes(e)),
  };
}

const refresh = process.argv.includes("--refresh");
const fileOf = (show: SelectedShow) => path.join(DOWNLOADS, "shows", `${show.tvmazeId}.json`);
const selection = await readJson<SelectedShow[]>(SELECTION_FILE);
const wanted = selection.filter((show) => refresh || !existsSync(fileOf(show)));
console.log(`${wanted.length} of ${selection.length} shows to download, about ${Math.ceil((wanted.length * 0.65) / 60)} min`);

let saved = 0;
const failures: string[] = [];
await forEachOf(wanted, async (show) => {
  try {
    await writeWhole(fileOf(show), JSON.stringify(await fetchShow(show)));
    if (++saved % 100 === 0) console.log(`${saved} saved`);
  } catch (error) {
    failures.push(`${show.title} (${show.tvmazeId}): ${error instanceof Error ? error.message : error}`);
  }
});
console.log(`Saved ${saved} shows.`);
if (failures.length > 0) {
  console.error(`\n${failures.length} failed, and will be left as they are in the database:\n  ${failures.join("\n  ")}`);
  process.exitCode = 1;
}
