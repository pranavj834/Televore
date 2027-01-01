// Works out how each show looks on the pages: the strongest color of its
// poster, and a wide photo for the places a tall poster doesn't fit. Writes
// src/lib/catalog/showLooks.json, and showPosters.json for the posters that are
// replaced or enlarged. The app reads those; it never contacts TVmaze's API itself.
//
//   npx tsx prisma/scripts/download-looks.mts
//
// 1,000 shows take about 11 minutes. If it's interrupted, run it again: it
// continues where it stopped. Delete downloads/looks to start afresh.

import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { isSmall } from "../../src/lib/catalog/enlarge";
import { DOWNLOADS, fetchJson, forEachOf, readJson, SELECTION_FILE, writeWhole, type SelectedShow, type TvmazeShow } from "./tvmaze";

const DIR = path.join(DOWNLOADS, "looks");
const OUTPUT = path.join(process.cwd(), "src", "lib", "catalog", "showLooks.json");
const POSTERS_OUTPUT = path.join(process.cwd(), "src", "lib", "catalog", "showPosters.json");
const selection = await readJson<SelectedShow[]>(SELECTION_FILE);

// Chosen by eye, by TVmaze ID: people or places, without the title printed on
// them where possible (the photo's own ID), and colors that suit the show
// better than the strongest one of its poster (a hue and a chroma, in OKLCH).
const PHOTOS: Record<number, number> = { 5: 411384, 32: 544431, 40: 555953, 49: 544233, 82: 530046, 123: 547246, 161: 553392, 169: 544351, 179: 547242, 184: 1005339, 210: 576110, 305: 544091, 318: 554125, 321: 554172, 335: 544235, 385: 14639, 431: 544492, 465: 631598, 526: 674604, 527: 555122, 530: 546024, 555: 545828, 618: 1005937, 919: 546016, 2705: 547269, 2993: 1018062, 10822: 544103, 14157: 174200, 16149: 1306920, 17861: 544313, 18197: 553476, 23470: 544104, 30770: 544237, 39868: 689126, 41428: 694690, 43728: 566249, 44778: 1206535, 44933: 985858, 55138: 983482 };
// Posters that look better than the one in the catalog: with the whole title rather
// than a cut one, larger, or for the show rather than for one season. The rest keep it.
const POSTERS: Record<number, number> = { 2: 404836, 41: 404930, 53: 354982, 76: 537, 79: 747870, 109: 285674, 112: 935, 142: 1974, 157: 117415, 290: 332952, 329: 511800, 434: 399401, 526: 1476394, 530: 747790, 536: 1108209, 552: 674656, 576: 11819, 581: 763987, 590: 1136830, 749: 15162, 780: 511810, 1031: 720512, 1775: 407454, 2956: 1629981, 3101: 42705, 3255: 43421, 3391: 44304, 18381: 971839, 22371: 394335, 23470: 975799, 28136: 1206758, 30715: 406030, 31364: 333905, 31396: 1596783, 33320: 457078, 34891: 1117174, 37854: 864521, 39647: 561571, 40493: 513385, 41135: 582115, 41469: 1247194, 41821: 680293, 43450: 898033, 43687: 1201164, 44885: 1097201, 45419: 893815, 47014: 619801, 48108: 1612703, 49041: 1256071, 50701: 1201113, 51121: 1386643, 53647: 1435809, 55350: 1241924, 55536: 1202607, 56448: 1312415, 58177: 1500898, 58952: 1374652, 59896: 965887, 60310: 1285361, 63965: 1075661, 64501: 1449191, 65038: 1065244, 65679: 1077316, 71269: 1392339, 77417: 1535172, 77768: 1465590, 79937: 1525896, 81094: 1478827, 85269: 1476999 };
const COLORS: Record<number, [hue: number, chroma: number]> = { 44778: [27, 0.15], 32: [185, 0.09], 47014: [140, 0.11], 526: [82, 0.15], 82: [247, 0.09] };

// --- What TVmaze has --------------------------------------------------------

type Resolution = { url: string; width: number; height: number };
type ShowImage = { id: number; type: string | null; main: boolean; resolutions: { original: Resolution; medium?: Resolution } };
const imagesFile = (id: number) => path.join(DIR, `${id}.json`);
const posterFile = (id: number, poster: ShowImage) => path.join(DIR, `${id}${poster.main ? "" : `-${poster.id}`}.jpg`);
const httpsOf = (url: string) => url.replace(/^http:/, "https:");

const missing = selection.filter(({ tvmazeId }) => !existsSync(imagesFile(tvmazeId)));
console.log(`${missing.length} of ${selection.length} shows to ask TVmaze about, about ${Math.ceil((missing.length * 0.65) / 60)} min`);
await forEachOf(missing, async ({ tvmazeId }) => {
  await writeWhole(imagesFile(tvmazeId), JSON.stringify((await fetchJson<ShowImage[]>(`/shows/${tvmazeId}/images`)) ?? []));
});

// --- Colors -----------------------------------------------------------------

// The strongest color of a poster, as a hue and a chroma. Colors count for more
// the stronger they are, so a red coat wins over a large grey sky.
async function colorOf(poster: Buffer): Promise<[number, number]> {
  const data = await sharp(poster).resize(48, 72, { fit: "fill" }).toColorspace("srgb").removeAlpha().raw().toBuffer();
  const bins = Array.from({ length: 24 }, () => [0, 0, 0]);
  const linear = (value: number) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);
  for (let i = 0; i < data.length; i += 3) {
    const [r, g, b] = [linear(data[i]), linear(data[i + 1]), linear(data[i + 2])];
    const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b);
    const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b);
    const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
    const lightness = 0.2105 * l + 0.7936 * m - 0.0041 * s;
    const x = 1.978 * l - 2.4286 * m + 0.4506 * s;
    const y = 0.0259 * l + 0.7828 * m - 0.8087 * s;
    const chroma = Math.hypot(x, y);
    if (lightness < 0.2 || lightness > 0.96) continue;
    const bin = bins[Math.floor(((Math.atan2(y, x) / Math.PI + 1) / 2) * 24) % 24];
    bin[0] += chroma * chroma;
    bin[1] += x * chroma;
    bin[2] += y * chroma;
  }
  const [weight, x, y] = bins.sort((a, b) => b[0] - a[0])[0];
  const hue = Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
  return [hue, Number(Math.min(0.15, 0.025 + Math.sqrt(weight / (48 * 72)) * 1.6).toFixed(3))];
}

// The poster in the catalog. TVmaze may have changed its main one since.
async function catalogPosterOf(id: number, images: ShowImage[]): Promise<ShowImage | undefined> {
  const file = path.join(DOWNLOADS, "shows", `${id}.json`);
  const url = existsSync(file) ? (await readJson<TvmazeShow>(file)).image?.original : undefined;
  const posters = images.filter((image) => image.type === "poster");
  return images.find((image) => httpsOf(image.resolutions.original.url) === url) ?? posters.find((image) => image.main) ?? images.find((image) => image.main) ?? posters[0];
}

async function download(id: number, poster: ShowImage): Promise<Buffer> {
  const file = posterFile(id, poster);
  if (existsSync(file)) return readFile(file);
  const { medium, original } = poster.resolutions;
  const response = await fetch(httpsOf((medium ?? original).url), { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Poster of show ${id}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  await mkdir(DIR, { recursive: true });
  await writeFile(file, bytes);
  return bytes;
}

// --- Wide photos ------------------------------------------------------------

// TVmaze's main background, or else its first one that is sharp and close to 16:9.
function wideOf(id: number, images: ShowImage[]): string | undefined {
  const wide = images.filter(({ type, resolutions: { original } }) => type === "background" && original.width >= 1000 && Math.abs(original.width / original.height - 16 / 9) < 0.2);
  const chosen = images.find((image) => image.id === PHOTOS[id]) ?? wide.find((image) => image.main) ?? wide[0];
  return chosen && httpsOf(chosen.resolutions.original.url);
}

// --- Together ---------------------------------------------------------------

const looks = new Map<number, string>();
// By the address in the catalog, so that a new poster in the catalog is shown as it is.
const posters = new Map<number, string>();
await forEachOf(selection, async ({ tvmazeId, title }) => {
  const images = await readJson<ShowImage[]>(imagesFile(tvmazeId));
  const listed = await catalogPosterOf(tvmazeId, images);
  if (!listed) return console.log(`No poster for ${title}`);
  const chosen = images.find((image) => image.id === POSTERS[tvmazeId]);
  if (POSTERS[tvmazeId] && !chosen) console.log(`The chosen poster for ${title} is gone`);
  const poster = chosen ?? listed;
  const { url, width, height } = poster.resolutions.original;
  const small = isSmall(width, height);
  if (chosen || small) posters.set(tvmazeId, `${JSON.stringify(httpsOf(listed.resolutions.original.url))}: ${JSON.stringify({ url: httpsOf(url), small })}`);
  const color = COLORS[tvmazeId] ?? (await colorOf(await download(tvmazeId, listed))); // also if another one is shown, so that the show keeps its color;
  looks.set(tvmazeId, JSON.stringify({ hue: color[0], chroma: color[1], wide: wideOf(tvmazeId, images) }));
});
const lines = selection.flatMap(({ tvmazeId }) => (looks.has(tvmazeId) ? `  "tvmaze:${tvmazeId}": ${looks.get(tvmazeId)}` : []));
await writeWhole(OUTPUT, `{\n${lines.join(",\n")}\n}\n`);
await writeWhole(POSTERS_OUTPUT, `{\n${selection.flatMap(({ tvmazeId }) => (posters.has(tvmazeId) ? `  ${posters.get(tvmazeId)}` : [])).join(",\n")}\n}\n`);
console.log(`${lines.length} shows, ${lines.filter((line) => line.includes("wide")).length} with a wide photo; ${posters.size} posters are replaced or enlarged`);
