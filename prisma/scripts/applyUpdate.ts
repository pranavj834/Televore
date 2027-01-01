// Brings a database up to date with downloaded shows. Everything happens in one
// transaction, which only goes through if:
// - the changes are exactly those that were previewed;
// - afterwards, the catalog matches the download (so a second run does nothing);
// - no mark, diary entry, Watchlist, interest, dropped show or account changed.

import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { dateOf, externalIdOf } from "./catalogFields";
import { isEmpty, planShow, type Conflict, type Decision, type Plan, type ShowRow } from "./planUpdate";
import type { CatalogShow } from "./tvmaze";

type Db = Prisma.TransactionClient;

export type Preview = { plans: Plan[]; conflicts: (Conflict & { show: string })[]; linked: number; code: string };
export type Options = {
  decisions?: Decision[];
  // The shows as they were first imported, by number. Only for giving rows from
  // then their provider IDs.
  original?: CatalogShow[];
};

const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;

async function readShows(db: Db, ids: string[]): Promise<ShowRow[]> {
  const shows = await db.show.findMany({
    where: { externalId: { in: ids } },
    include: {
      genres: { select: { genre: { select: { name: true } } } },
      seasons: {
        include: {
          _count: { select: { watchLogs: true } },
          episodes: { include: { _count: { select: { watchLogs: true, episodeWatches: true } } } },
        },
      },
    },
  });
  return shows.map(({ genres, seasons, ...show }) => ({
    ...show,
    genres: genres.map(({ genre }) => genre.name),
    seasons: seasons.map(({ _count, episodes, ...season }) => ({
      ...season,
      entries: _count.watchLogs,
      episodes: episodes.map(({ _count: counts, ...episode }) => ({ ...episode, entries: counts.watchLogs, marks: counts.episodeWatches })),
    })),
  }));
}

// Rows from before provider IDs were kept were imported from catalog.json by
// number. They get the ID that has the same number there, but only if the title
// and dates are the same too. Changes `rows`; returns what to save.
export function linkOriginals(rows: ShowRow[], original: CatalogShow[]) {
  const links: { seasons: [number, string][]; episodes: [number, string][] } = { seasons: [], episodes: [] };
  for (const row of rows) {
    const show = original.find((o) => externalIdOf(o) === row.externalId);
    for (const season of row.seasons) {
      const was = show?.seasons.find((s) => s.number === season.seasonNumber);
      if (!was) continue;
      const taken = row.seasons.some((s) => s.externalId === externalIdOf(was));
      if (season.externalId === null && !taken && season.title === was.name && day(season.premiereDate) === day(dateOf(was.premiereDate))) {
        links.seasons.push([season.id, (season.externalId = externalIdOf(was))]);
      }
      if (season.externalId !== externalIdOf(was)) continue; // not that season after all
      const known = new Set(row.seasons.flatMap((s) => s.episodes.map((e) => e.externalId)));
      for (const episode of season.episodes) {
        const e = was.episodes.find((o) => o.number === episode.episodeNumber);
        if (episode.externalId !== null || !e || known.has(externalIdOf(e))) continue;
        if (episode.title === e.name && day(episode.airDate) === day(dateOf(e.airdate))) {
          links.episodes.push([episode.id, (episode.externalId = externalIdOf(e))]);
        }
      }
    }
  }
  return links;
}

async function preview(db: Db, shows: CatalogShow[], { decisions = [], original = [] }: Options) {
  const rows = await readShows(db, shows.map(externalIdOf));
  const links = linkOriginals(rows, original);
  const byId = new Map(rows.map((row) => [row.externalId, row]));

  // Provider IDs are unique, so one that moved to another show would clash.
  const owners = new Map<string, number>();
  const seasonIds = shows.flatMap((show) => show.seasons.map(externalIdOf));
  for (const { externalId, showId } of await db.season.findMany({ where: { externalId: { in: seasonIds } }, select: { externalId: true, showId: true } })) {
    owners.set(`season ${externalId}`, showId);
  }
  for (const { externalId, season } of await db.episode.findMany({ where: { externalId: { not: null } }, select: { externalId: true, season: { select: { showId: true } } } })) {
    owners.set(`episode ${externalId}`, season.showId);
  }

  const plans: Plan[] = [];
  const conflicts: Preview["conflicts"] = [];
  for (const show of shows) {
    const row = byId.get(externalIdOf(show)) ?? null;
    const planned = planShow(row, show, decisions);
    for (const [kind, records] of [["season", show.seasons], ["episode", show.seasons.flatMap((s) => s.episodes)]] as const) {
      for (const record of records) {
        const owner = owners.get(`${kind} ${externalIdOf(record)}`);
        if (owner !== undefined && owner !== row?.id) {
          planned.conflicts.push({ kind, id: externalIdOf(record), title: record.name, problem: `belongs to another show (row ${owner}) in the database` });
        }
      }
    }
    // One conflict, and the show is left alone altogether.
    if (planned.conflicts.length > 0) conflicts.push(...planned.conflicts.map((conflict) => ({ ...conflict, show: show.name })));
    else if (!isEmpty(planned.plan)) plans.push(planned.plan);
  }
  // How many marks and entries there are can change between preview and update
  // without changing what the update does.
  const text = JSON.stringify([plans, links], (key, value) => (key === "marks" || key === "entries" ? undefined : value));
  const code = createHash("sha256").update(text).digest("hex").slice(0, 8);
  return { plans, conflicts, links, linked: links.seasons.length + links.episodes.length, code };
}

// Every row of personal data as one fingerprint, and what each mark and entry
// refers to. Better Auth's own tables aren't changed by an update either, but
// sessions come and go.
async function personalData(db: Db) {
  const [row] = await db.$queryRaw<object[]>`
    SELECT
      (SELECT md5(coalesce(string_agg(w::text, '|' ORDER BY w."userId", w."episodeId"), '')) FROM "EpisodeWatch" w) AS marks,
      (SELECT md5(coalesce(string_agg(l::text, '|' ORDER BY l.id), '')) FROM "WatchLog" l) AS entries,
      (SELECT md5(coalesce(string_agg(i::text, '|' ORDER BY i."userId", i."showId"), '')) FROM "WatchlistItem" i) AS watchlists,
      (SELECT md5(coalesce(string_agg(i::text, '|' ORDER BY i."userId", i."showId"), '')) FROM "ShowInterest" i) AS interests,
      (SELECT md5(coalesce(string_agg(s::text, '|' ORDER BY s."userId", s."showId"), '')) FROM "DroppedShow" s) AS dropped,
      (SELECT md5(coalesce(string_agg(u::text, '|' ORDER BY u.id), '')) FROM "User" u) AS accounts`;
  return JSON.stringify(row);
}

const CHUNK = 1000;
async function inChunks<T>(items: T[], save: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < items.length; i += CHUNK) await save(items.slice(i, i + CHUNK));
}

async function setIds(db: Db, table: "Season" | "Episode", links: [number, string][]) {
  await inChunks(links, async (chunk) => {
    const values = [chunk.map(([id]) => id), chunk.map(([, externalId]) => externalId)];
    await db.$executeRawUnsafe(
      `UPDATE "${table}" t SET "externalId" = v.e FROM unnest($1::int[], $2::text[]) AS v(id, e) WHERE t.id = v.id AND t."externalId" IS NULL`,
      ...values,
    );
  });
}

async function applyPlan(db: Db, plan: Plan, genreIds: Map<string, number>, now: Date) {
  const showId = plan.showId ?? (await db.show.create({ data: { ...plan.createShow!, externalId: plan.externalId } })).id;
  if (plan.updateShow) await db.show.update({ where: { id: showId }, data: plan.updateShow });
  if (plan.removeGenres.length > 0) await db.showGenre.deleteMany({ where: { showId, genre: { name: { in: plan.removeGenres } } } });
  if (plan.addGenres.length > 0) await db.showGenre.createMany({ data: plan.addGenres.map((name) => ({ showId, genreId: genreIds.get(name)! })) });

  // What's gone first, as others may get its number.
  const removedAt = now;
  await db.episode.updateMany({ where: { id: { in: plan.removeEpisodes.map(({ id }) => id) } }, data: { removedAt } });
  await db.season.updateMany({ where: { id: { in: plan.removeSeasons.map(({ id }) => id) } }, data: { removedAt } });

  // Numbers and IDs can swap places, but never exist twice, so those that
  // change make way first. (No real number is negative.)
  const parkNumbers = ({ data, ...change }: { data: { seasonNumber?: number; episodeNumber?: number }; season?: string | null }) =>
    data.seasonNumber !== undefined || data.episodeNumber !== undefined || !!change.season;
  for (const { id, ...change } of plan.updateSeasons) {
    const data = { ...(parkNumbers(change) && { seasonNumber: -id }), ...(change.data.externalId && { externalId: null }) };
    if (Object.keys(data).length > 0) await db.season.update({ where: { id }, data });
  }
  for (const { id, ...change } of plan.updateEpisodes) {
    const data = { ...(parkNumbers(change) && { episodeNumber: -id }), ...(change.data.externalId && { externalId: null }) };
    if (Object.keys(data).length > 0) await db.episode.update({ where: { id }, data });
  }

  for (const { id, data } of plan.updateSeasons) await db.season.update({ where: { id }, data });
  if (plan.createSeasons.length > 0) await db.season.createMany({ data: plan.createSeasons.map((season) => ({ ...season, showId })) });
  const seasons = await db.season.findMany({ where: { showId }, select: { id: true, externalId: true } });
  const seasonIds = new Map(seasons.map((season) => [season.externalId, season.id]));

  for (const { id, data, season, number } of plan.updateEpisodes) {
    // The number again, in case only the season changed.
    await db.episode.update({ where: { id }, data: { ...data, episodeNumber: number, ...(season && { seasonId: seasonIds.get(season)! }) } });
  }
  await inChunks(plan.createEpisodes, (chunk) =>
    db.episode.createMany({ data: chunk.map(({ season, ...episode }) => ({ ...episode, seasonId: seasonIds.get(season)! })) }),
  );
}

const TRANSACTION = { maxWait: 10_000, timeout: 600_000, isolationLevel: "RepeatableRead" } as const;

export const previewUpdate = (prisma: PrismaClient, shows: CatalogShow[], options: Options = {}): Promise<Preview> =>
  prisma.$transaction((db) => preview(db, shows, options), TRANSACTION);

// `code` comes from the preview.
export function applyUpdate(prisma: PrismaClient, shows: CatalogShow[], code: string, options: Options = {}): Promise<Preview> {
  return prisma.$transaction(async (db) => {
    const [{ free }] = await db.$queryRaw<{ free: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('catalog update')) AS free`;
    if (!free) throw new Error("Another catalog update is running");

    const planned = await preview(db, shows, options);
    if (planned.code !== code) throw new Error(`The changes are no longer those of preview ${code}. Look at the preview again.`);
    const before = await personalData(db);

    await setIds(db, "Season", planned.links.seasons);
    await setIds(db, "Episode", planned.links.episodes);
    const names = [...new Set(planned.plans.flatMap((plan) => plan.addGenres))];
    await db.genre.createMany({ data: names.map((name) => ({ name })), skipDuplicates: true });
    const genres = await db.genre.findMany({ where: { name: { in: names } } });
    const genreIds = new Map(genres.map((genre) => [genre.name, genre.id]));
    const now = new Date();
    for (const plan of planned.plans) await applyPlan(db, plan, genreIds, now);

    if ((await personalData(db)) !== before) throw new Error("Personal data would have changed");
    const after = await preview(db, shows, options);
    const settled = after.plans.length === 0 && after.linked === 0 && after.conflicts.length === planned.conflicts.length;
    if (!settled) throw new Error(`The catalog wouldn't match the download: ${after.plans.map((plan) => plan.show).join(", ")}`);
    return planned;
  }, TRANSACTION);
}
