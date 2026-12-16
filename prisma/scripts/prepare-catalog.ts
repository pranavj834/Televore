// Downloads the development TV catalog from TVmaze into prisma/data/catalog.json.
//
//   node prisma/scripts/prepare-catalog.ts
//
// This is a manual, one-off tool: the app never runs it, and it never touches
// the database. See prisma/data/README.md for the file format and licensing.

import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";

// ---------------------------------------------------------------------------
// Which shows to fetch
// ---------------------------------------------------------------------------

// Titles are ambiguous (TVmaze has several shows called "The Office"), so each
// show is pinned to a hand-checked TVmaze ID. The IMDb ID and premiere year are
// what we expect that ID to return; the script stops if they don't match.
type PinnedShow = {
  title: string;
  tvmazeId: number;
  imdbId: string;
  premiereYear: number;
};

const SHOWS: PinnedShow[] = [
  { title: "Breaking Bad", tvmazeId: 169, imdbId: "tt0903747", premiereYear: 2008 },
  { title: "Better Call Saul", tvmazeId: 618, imdbId: "tt3032476", premiereYear: 2015 },
  { title: "The Sopranos", tvmazeId: 527, imdbId: "tt0141842", premiereYear: 1999 },
  { title: "The Wire", tvmazeId: 179, imdbId: "tt0306414", premiereYear: 2002 },
  { title: "Mad Men", tvmazeId: 385, imdbId: "tt0804503", premiereYear: 2007 },
  { title: "Succession", tvmazeId: 23470, imdbId: "tt7660850", premiereYear: 2018 },

  { title: "True Detective", tvmazeId: 5, imdbId: "tt2356777", premiereYear: 2014 },
  { title: "Fargo", tvmazeId: 32, imdbId: "tt2802850", premiereYear: 2014 },
  { title: "Mindhunter", tvmazeId: 10822, imdbId: "tt5290382", premiereYear: 2017 },
  { title: "Sherlock", tvmazeId: 335, imdbId: "tt1475582", premiereYear: 2010 },
  { title: "Narcos", tvmazeId: 2705, imdbId: "tt2707408", premiereYear: 2015 },
  { title: "Dexter", tvmazeId: 161, imdbId: "tt0773262", premiereYear: 2006 },

  { title: "Dark", tvmazeId: 17861, imdbId: "tt5753856", premiereYear: 2017 },
  { title: "Game of Thrones", tvmazeId: 82, imdbId: "tt0944947", premiereYear: 2011 },
  { title: "House of the Dragon", tvmazeId: 44778, imdbId: "tt11198330", premiereYear: 2022 },
  { title: "Stranger Things", tvmazeId: 2993, imdbId: "tt4574334", premiereYear: 2016 },
  { title: "Severance", tvmazeId: 44933, imdbId: "tt11280740", premiereYear: 2022 },
  { title: "Black Mirror", tvmazeId: 305, imdbId: "tt2085059", premiereYear: 2011 },
  { title: "Lost", tvmazeId: 123, imdbId: "tt0411008", premiereYear: 2004 },
  // TVmaze lists the 1963 and 2023 runs of Doctor Who as separate shows.
  { title: "Doctor Who (2005)", tvmazeId: 210, imdbId: "tt0436992", premiereYear: 2005 },

  { title: "The Office (US)", tvmazeId: 526, imdbId: "tt0386676", premiereYear: 2005 },
  { title: "Friends", tvmazeId: 431, imdbId: "tt0108778", premiereYear: 1994 },
  { title: "Seinfeld", tvmazeId: 530, imdbId: "tt0098904", premiereYear: 1989 },
  { title: "Community", tvmazeId: 318, imdbId: "tt1439629", premiereYear: 2009 },
  { title: "Brooklyn Nine-Nine", tvmazeId: 49, imdbId: "tt2467372", premiereYear: 2013 },
  { title: "Arrested Development", tvmazeId: 321, imdbId: "tt0367279", premiereYear: 2003 },
  { title: "Fleabag", tvmazeId: 16149, imdbId: "tt5687612", premiereYear: 2016 },

  { title: "Chernobyl", tvmazeId: 30770, imdbId: "tt7366338", premiereYear: 2019 },
  { title: "The Queen's Gambit", tvmazeId: 41428, imdbId: "tt10048342", premiereYear: 2020 },
  { title: "Band of Brothers", tvmazeId: 465, imdbId: "tt0185906", premiereYear: 2001 },
  { title: "The Night Of", tvmazeId: 14157, imdbId: "tt2401256", premiereYear: 2016 },

  { title: "BoJack Horseman", tvmazeId: 184, imdbId: "tt3398228", premiereYear: 2014 },
  { title: "Arcane", tvmazeId: 55138, imdbId: "tt11126994", premiereYear: 2021 },
  { title: "Attack on Titan", tvmazeId: 919, imdbId: "tt2560140", premiereYear: 2013 },
  { title: "Death Note", tvmazeId: 40, imdbId: "tt0877057", premiereYear: 2006 },
  // The 2005 animated series, not the 2024 live-action remake (ID 38753).
  { title: "Avatar: The Last Airbender", tvmazeId: 555, imdbId: "tt0417299", premiereYear: 2005 },

  { title: "Sacred Games", tvmazeId: 18197, imdbId: "tt6077448", premiereYear: 2018 },
  { title: "Mirzapur", tvmazeId: 39868, imdbId: "tt6473300", premiereYear: 2018 },
  { title: "Panchayat", tvmazeId: 47014, imdbId: "tt12004706", premiereYear: 2020 },
  { title: "The Family Man", tvmazeId: 43728, imdbId: "tt9544034", premiereYear: 2019 },
];

// ---------------------------------------------------------------------------
// Shape of the data. Field names are TVmaze's own.
// ---------------------------------------------------------------------------

type Image = { medium: string; original: string };

type Channel = {
  id: number;
  name: string;
  country: { name: string; code: string; timezone: string } | null;
  officialSite: string | null;
};

type TvmazeShow = {
  id: number;
  url: string;
  name: string;
  type: string | null;
  language: string | null;
  genres: string[];
  status: string | null;
  runtime: number | null;
  averageRuntime: number | null;
  premiered: string | null;
  ended: string | null;
  officialSite: string | null;
  schedule: { time: string | null; days: string[] };
  rating: { average: number | null };
  weight: number;
  network: Channel | null;
  webChannel: Channel | null;
  dvdCountry: Channel["country"];
  externals: {
    tvrage: number | null;
    thetvdb: number | null;
    imdb: string | null;
  };
  image: Image | null;
  summary: string | null; // HTML
  updated: number; // Unix seconds
};

type TvmazeSeason = {
  id: number;
  url: string;
  number: number;
  name: string | null;
  episodeOrder: number | null; // how many episodes TVmaze says were ordered
  premiereDate: string | null;
  endDate: string | null;
  network: Channel | null;
  webChannel: Channel | null;
  image: Image | null;
  summary: string | null; // HTML
};

type TvmazeEpisode = {
  id: number;
  url: string;
  name: string | null;
  season: number;
  number: number | null; // always null for specials
  type: "regular" | "significant_special" | "insignificant_special";
  airdate: string | null;
  airtime: string | null;
  airstamp: string | null;
  runtime: number | null;
  rating: { average: number | null };
  image: Image | null;
  summary: string | null; // HTML
};

export type CatalogSeason = TvmazeSeason & { episodes: TvmazeEpisode[] };

export type CatalogShow = TvmazeShow & {
  requestedTitle: string;
  seasons: CatalogSeason[];
  specials: TvmazeEpisode[];
};

export type Catalog = {
  source: {
    name: string;
    url: string;
    license: string;
    licenseUrl: string;
    attribution: string;
    changes: string;
  };
  generatedAt: string;
  shows: CatalogShow[];
};

// ---------------------------------------------------------------------------
// Talking to the API
// ---------------------------------------------------------------------------

const API = "https://api.tvmaze.com";
const OUTPUT = path.join(import.meta.dirname, "..", "data", "catalog.json");

// TVmaze allows at least 20 calls per 10 seconds, i.e. one every 500 ms.
const REQUEST_GAP_MS = 600;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 5;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Requests run one at a time. Rate limiting (429), server errors (5xx) and
// network failures are retried with growing pauses; anything else, such as a
// 404, will not fix itself, so it fails straight away.
async function fetchJson<T>(endpoint: string): Promise<T> {
  let problem = "";

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    await sleep(REQUEST_GAP_MS);

    let response: Response | undefined;
    try {
      response = await fetch(API + endpoint, {
        headers: { "User-Agent": "tv-catalog-prep-script/1.0" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.ok) return cleanUp(await response.json()) as T;
      problem = `HTTP ${response.status}`;
    } catch (error) {
      problem = String(error);
    }

    if (response && !response.ok && response.status !== 429 && response.status < 500) {
      break;
    }
    if (attempt < MAX_ATTEMPTS) {
      const retryAfter = Number(response?.headers.get("retry-after")) || 0;
      const seconds = Math.max(retryAfter, 2 ** attempt);
      console.warn(`  ${endpoint}: ${problem}, retrying in ${seconds}s`);
      await sleep(seconds * 1000);
    }
  }

  throw new Error(`${endpoint} failed: ${problem}`);
}

// The only two changes made to TVmaze's data: API navigation links are dropped,
// and "" becomes null so that "missing" is always written the same way.
function cleanUp(value: unknown): unknown {
  if (value === "") return null;
  if (Array.isArray(value)) return value.map(cleanUp);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== "_links")
        .map(([key, inner]) => [key, cleanUp(inner)]),
    );
  }
  return value;
}

// ---------------------------------------------------------------------------
// Building the catalog
// ---------------------------------------------------------------------------

function checkIdentity(pinned: PinnedShow, show: TvmazeShow) {
  const year = Number(show.premiered?.slice(0, 4));
  if (
    show.id !== pinned.tvmazeId ||
    show.externals.imdb !== pinned.imdbId ||
    year !== pinned.premiereYear
  ) {
    throw new Error(
      `${pinned.title}: TVmaze ID ${pinned.tvmazeId} returned "${show.name}" ` +
        `(${show.premiered}, ${show.externals.imdb}), expected ` +
        `${pinned.premiereYear}, ${pinned.imdbId}`,
    );
  }
}

async function fetchShow(pinned: PinnedShow): Promise<CatalogShow> {
  const id = pinned.tvmazeId;
  const show = await fetchJson<TvmazeShow>(`/shows/${id}`);
  checkIdentity(pinned, show);

  const seasons = await fetchJson<TvmazeSeason[]>(`/shows/${id}/seasons`);
  const episodes = await fetchJson<TvmazeEpisode[]>(
    `/shows/${id}/episodes?specials=1`,
  );

  // Our Episode table needs an episode number, and specials don't have one,
  // so they are kept in their own list instead of being given a made-up number.
  const regular = episodes.filter((e) => e.type === "regular" && e.number !== null);
  const specials = episodes.filter((e) => !regular.includes(e));

  const seasonNumbers = new Set(seasons.map((s) => s.number));
  const orphan = regular.find((e) => !seasonNumbers.has(e.season));
  if (orphan) {
    throw new Error(`${pinned.title}: episode ${orphan.url} has no matching season`);
  }

  return {
    requestedTitle: pinned.title,
    ...show,
    seasons: seasons.map((season) => ({
      ...season,
      episodes: regular.filter((e) => e.season === season.number),
    })),
    specials,
  };
}

async function main() {
  const shows: CatalogShow[] = [];
  const failures: string[] = [];

  for (const [index, pinned] of SHOWS.entries()) {
    console.log(`[${index + 1}/${SHOWS.length}] ${pinned.title}`);
    try {
      shows.push(await fetchShow(pinned));
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }

  // Never replace a complete catalog with a partial one.
  if (failures.length > 0) {
    console.error(`\nNothing was saved. ${failures.length} show(s) failed:`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
    return;
  }

  const catalog: Catalog = {
    source: {
      name: "TVmaze",
      url: "https://www.tvmaze.com",
      license: "CC BY-SA 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
      attribution: "TV data provided by TVmaze.com",
      changes:
        "Selected shows only; episodes grouped by season with specials listed " +
        "separately; _links removed; empty strings replaced with null.",
    },
    generatedAt: new Date().toISOString(),
    shows,
  };

  // Write to a temporary file first so an interrupted run can't leave a
  // half-written catalog behind.
  await mkdir(path.dirname(OUTPUT), { recursive: true });
  await writeFile(`${OUTPUT}.tmp`, JSON.stringify(catalog, null, 2) + "\n");
  await rename(`${OUTPUT}.tmp`, OUTPUT);
  console.log(`\nSaved ${shows.length} shows to ${OUTPUT}`);
}

await main();
