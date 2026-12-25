// Brings the database in DATABASE_URL up to date with the downloaded shows.
//
//   npx tsx prisma/scripts/update-catalog.ts                 # preview: changes nothing
//   npx tsx prisma/scripts/update-catalog.ts --apply <code>  # makes the previewed changes
//
// Applying saves a backup first. See prisma/data/README.md for the rules, and
// for what to do about conflicts.

import "dotenv/config"; // must come first: the Prisma client reads DATABASE_URL
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { applyUpdate, previewUpdate, type Preview } from "./applyUpdate";
import type { Decision } from "./planUpdate";
import { DATA, DOWNLOADS, readJson, SELECTION_FILE, type Catalog, type CatalogShow, type SelectedShow } from "./tvmaze";

const BACKUPS = path.join(process.cwd(), "..", "Afterwatch-backups");

function backUp(url: URL) {
  const installed = "C:/Program Files/PostgreSQL/17/bin";
  const tool = (name: string) => (existsSync(`${installed}/${name}.exe`) ? `${installed}/${name}.exe` : name);
  mkdirSync(BACKUPS, { recursive: true });
  const name = url.pathname.slice(1);
  const file = path.join(BACKUPS, `${name}_${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}_before_catalog_update.dump`);
  const env = { ...process.env, PGPASSWORD: decodeURIComponent(url.password) };
  const where = ["-h", url.hostname, "-p", url.port || "5432", "-U", decodeURIComponent(url.username)];
  execFileSync(tool("pg_dump"), [...where, "-Fc", "-f", file, name], { env });
  execFileSync(tool("pg_restore"), ["--list", file], { stdio: "ignore" }); // it can be read
  return file;
}

function describe({ plans, conflicts, linked, code }: Preview) {
  const sum = (count: (plan: Preview["plans"][number]) => number) => plans.reduce((total, plan) => total + count(plan), 0);
  if (linked > 0) console.log(`${linked} existing seasons and episodes get their TVmaze ID (number, title and date all match)\n`);
  const renumbered = plans.flatMap((plan) => plan.updateEpisodes.filter(({ from }) => from).map((episode) => ({ ...episode, show: plan.show })));
  console.table({
    shows: { new: sum((p) => (p.createShow ? 1 : 0)), changed: sum((p) => (p.updateShow ? 1 : 0)) },
    seasons: { new: sum((p) => p.createSeasons.length), changed: sum((p) => p.updateSeasons.length), removed: sum((p) => p.removeSeasons.length) },
    episodes: {
      new: sum((p) => p.createEpisodes.length), changed: sum((p) => p.updateEpisodes.length),
      renumbered: renumbered.length, removed: sum((p) => p.removeEpisodes.length),
    },
  });

  const list = (title: string, lines: string[]) => {
    if (lines.length > 0) console.log(`\n${title}:\n  ${lines.join("\n  ")}`);
  };
  const history = ({ marks, entries }: { marks: number; entries: number }) => (marks + entries > 0 ? `  <- ${marks} marks and ${entries} diary entries stay with it` : "");
  list("New seasons and episodes of shows already here", plans.filter((p) => !p.createShow && p.createSeasons.length + p.createEpisodes.length > 0)
    .map((p) => `${p.show}: ${p.createSeasons.length} seasons, ${p.createEpisodes.length} episodes`));
  list("Renumbered (the old address will lead to whatever has that number now)", renumbered.map((e) => `${e.show} ${e.from} -> ${e.label}${history(e)}`));
  list("No longer listed (kept for the diary, but not shown or counted)", plans.flatMap((p) => [
    ...p.removeSeasons.map(({ label }) => `${p.show} ${label}`),
    ...p.removeEpisodes.map((e) => `${p.show} ${e.label}${history(e)}`),
  ]));
  list(`CONFLICTS: ${new Set(conflicts.map(({ show }) => show)).size} shows are left as they are until these are decided`,
    conflicts.map(({ show, kind, id, title, problem }) => `${show}: ${kind} ${id} "${title}": ${problem}`));
  console.log(plans.length + linked === 0 ? "\nNothing to change." : `\nPreview code: ${code}`);
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const url = new URL(process.env.DATABASE_URL);
  const apply = process.argv.indexOf("--apply");
  const code = apply === -1 ? null : process.argv[apply + 1];
  if (code === undefined) throw new Error("--apply needs the code from the preview");
  console.log(`${code ? "Updating" : "Preview for"} ${url.host}${url.pathname}\n`);

  const selection = await readJson<SelectedShow[]>(SELECTION_FILE);
  const files = selection.map((show) => path.join(DOWNLOADS, "shows", `${show.tvmazeId}.json`));
  const missing = selection.filter((_, index) => !existsSync(files[index]));
  if (missing.length > 0) console.log(`Not downloaded, so left out: ${missing.map((show) => show.title).join(", ")}\n`);
  const shows = await Promise.all(files.filter((file) => existsSync(file)).map((file) => readJson<CatalogShow>(file)));
  const options = {
    decisions: await readJson<Decision[]>(path.join(DATA, "catalog-decisions.json")),
    original: (await readJson<Catalog>(path.join(DATA, "catalog.json"))).shows,
  };

  // Not the app's client, which gives up on anything that takes 8 seconds.
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
  try {
    if (code) {
      console.log(`Backup: ${backUp(url)}\n`);
      describe(await applyUpdate(prisma, shows, code, options));
      console.log("\nDone. The catalog matches the download, and no personal data changed.");
    } else {
      describe(await previewUpdate(prisma, shows, options));
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
