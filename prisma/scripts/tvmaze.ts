// The shape of TVmaze's data, and polite access to its API. Shared by the
// catalog scripts; the app itself never contacts TVmaze.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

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

export type TvmazeShow = {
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
  weight: number; // TVmaze's measure of current popularity, 0 to 100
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

export type TvmazeSeason = {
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

export type TvmazeEpisode = {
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
  seasons: CatalogSeason[];
  specials: TvmazeEpisode[];
};

// prisma/data/catalog.json: the first 40 shows, as first imported.
export type Catalog = { generatedAt: string; shows: CatalogShow[] };

// A line of prisma/data/catalog-selection.json. The IMDb ID and premiere year
// are what the TVmaze ID should return, so that a mix-up is noticed.
export type SelectedShow = {
  tvmazeId: number;
  title: string;
  premiereYear: number;
  imdbId: string | null;
};

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

export const DATA = path.join(process.cwd(), "prisma", "data");
export const DOWNLOADS = path.join(DATA, "downloads"); // not committed
export const SELECTION_FILE = path.join(DATA, "catalog-selection.json");

export const readJson = async <T>(file: string): Promise<T> => JSON.parse(await readFile(file, "utf8"));

// Through a temporary file, so that an interruption can't leave half a file.
export async function writeWhole(file: string, text: string) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, text);
  await rename(`${file}.tmp`, file);
}

// ---------------------------------------------------------------------------
// Talking to the API
// ---------------------------------------------------------------------------

const API = "https://api.tvmaze.com";
// TVmaze allows at least 20 calls per 10 seconds, i.e. one every 500 ms.
const REQUEST_GAP_MS = 600;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 5;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// When the next request may start. Requests can overlap while TVmaze is
// answering, but never start closer together than the gap.
let nextStart = 0;
async function takeTurn() {
  const start = Math.max(Date.now(), nextStart);
  nextStart = start + REQUEST_GAP_MS;
  await sleep(start - Date.now());
}

// Returns null if TVmaze doesn't have it (404). Rate limiting (429), server
// errors and network failures are retried, with growing pauses for everyone.
export async function fetchJson<T>(endpoint: string): Promise<T | null> {
  let problem = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    await takeTurn();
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
    if (response?.status === 404) return null;
    if (response && !response.ok && response.status !== 429 && response.status < 500) break;
    const seconds = Math.max(Number(response?.headers.get("retry-after")) || 0, 2 ** attempt);
    nextStart = Math.max(nextStart, Date.now() + seconds * 1000);
  }
  throw new Error(`${endpoint} failed: ${problem}`);
}

// Runs `work` for every item, a few at a time (the gap above still applies).
export async function forEachOf<T>(items: T[], work: (item: T) => Promise<void>) {
  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
  };
  await Promise.all(Array.from({ length: 4 }, worker));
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
