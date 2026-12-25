// Downloads TVmaze's list of all its shows (without episodes), which
// select-catalog.mts chooses from. About 5 minutes; continues where it stopped.
//
//   npx tsx prisma/scripts/download-index.mts

import { existsSync } from "node:fs";
import path from "node:path";
import { DOWNLOADS, fetchJson, forEachOf, writeWhole, type TvmazeShow } from "./tvmaze";

let last = Infinity; // the first page that doesn't exist
let saved = 0;
await forEachOf(Array.from({ length: 1000 }, (_, page) => page), async (page) => {
  const file = path.join(DOWNLOADS, "index", `${page}.json`);
  if (page >= last || existsSync(file)) return;
  const shows = await fetchJson<TvmazeShow[]>(`/shows?page=${page}`);
  if (shows === null) {
    last = Math.min(last, page);
    return;
  }
  await writeWhole(file, JSON.stringify(shows));
  if (++saved % 50 === 0) console.log(`${saved} pages saved`);
});
console.log(`Done: ${saved} new pages; the list ends before page ${last}.`);
