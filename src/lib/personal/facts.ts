// Counts and next episodes, worked out in the database: some shows have 10,000
// episodes, too many to read just for counting.
//
// Only for queries.ts, which asks the session whose facts to look up.

import "server-only";

import { Prisma } from "@/generated/prisma/client";
import prisma from "@/lib/prisma";

export type ShowFacts = {
  showId: number;
  seasons: number; // with episodes
  episodes: number; // listed
  aired: number; // of those, how many are out
  watched: number; // of those, how many they have watched
  minutesLeft: number; // of what's out and unwatched, as far as runtimes are known
  unknownLeft: number; // how many of those have no known runtime
  minutesWatched: number; // of what's out and watched, as far as runtimes are known
  gaps: boolean; // numbers are skipped in the list: see hasGaps in listing.ts
};

// Every listed episode of the shows with its place in the show, whether it's
// out (as isOut in listing.ts) and whether this person has watched it. An episode
// without a runtime counts as an average one of its show.
const episodesOf = (userId: string | null, showIds: number[]) => {
  const today = new Date(new Date().toISOString().slice(0, 10));
  const tomorrow = new Date(Number(today) + 24 * 60 * 60 * 1000);
  // For a page of shows, an array of their seasons makes PostgreSQL go through the index,
  // which is faster than reading all episodes there are. For hundreds of shows it isn't.
  const ofShows =
    showIds.length <= 100
      ? Prisma.sql`e."seasonId" = ANY(ARRAY(SELECT id FROM "Season" WHERE "showId" = ANY(${showIds}::int[])))`
      : Prisma.sql`se."showId" = ANY(${showIds}::int[])`;
  return Prisma.sql`
    listed AS (
      SELECT se."showId", se."seasonNumber", e."episodeNumber", e.id, e."airDate", sh.status,
        COALESCE(NULLIF(e."runtimeMinutes", 0), NULLIF(sh."averageRuntimeMinutes", 0)) AS minutes
      FROM "Episode" e
      JOIN "Season" se ON se.id = e."seasonId" AND se."removedAt" IS NULL
      JOIN "Show" sh ON sh.id = se."showId"
      WHERE ${ofShows} AND e."removedAt" IS NULL
    ),
    latest AS (
      SELECT "showId", MAX("seasonNumber") AS season FROM listed WHERE "airDate" < ${tomorrow}::timestamp GROUP BY "showId"
    ),
    marked AS (
      SELECT listed.*,
        CASE WHEN "airDate" IS NULL
          THEN COALESCE(status = 'Ended', false) OR "seasonNumber" < COALESCE(latest.season, -1)
          ELSE "airDate" < ${tomorrow}::timestamp
        END AS "isOut",
        w."episodeId" IS NOT NULL AS seen,
        ROW_NUMBER() OVER (PARTITION BY listed."showId" ORDER BY "seasonNumber", "episodeNumber") AS place
      FROM listed
      LEFT JOIN latest ON latest."showId" = listed."showId"
      LEFT JOIN "EpisodeWatch" w ON w."episodeId" = listed.id AND w."userId" = ${userId}
    )`;
};

export async function getFacts(userId: string | null, showIds: number[]): Promise<Map<number, ShowFacts>> {
  if (showIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<ShowFacts[]>`
    WITH ${episodesOf(userId, showIds)},
    skipping AS (
      SELECT "showId",
        BOOL_OR(most - least + 1 > count) OR MAX("seasonNumber") - MIN("seasonNumber") + 1 > COUNT(*) AS gaps
      FROM (
        SELECT "showId", "seasonNumber", MAX("episodeNumber") AS most, MIN("episodeNumber") AS least, COUNT(DISTINCT "episodeNumber") AS count
        FROM listed GROUP BY "showId", "seasonNumber"
      ) AS numbers GROUP BY "showId"
    )
    SELECT marked."showId",
      COUNT(DISTINCT "seasonNumber")::int AS seasons,
      COUNT(*)::int AS episodes,
      (COUNT(*) FILTER (WHERE "isOut"))::int AS aired,
      (COUNT(*) FILTER (WHERE "isOut" AND seen))::int AS watched,
      COALESCE(SUM(minutes) FILTER (WHERE "isOut" AND NOT seen), 0)::int AS "minutesLeft",
      (COUNT(*) FILTER (WHERE "isOut" AND NOT seen AND minutes IS NULL))::int AS "unknownLeft",
      COALESCE(SUM(minutes) FILTER (WHERE "isOut" AND seen), 0)::int AS "minutesWatched",
      BOOL_OR(gaps) AS gaps
    FROM marked JOIN skipping ON skipping."showId" = marked."showId" GROUP BY marked."showId"`;
  return new Map(rows.map((row) => [row.showId, row]));
}

// Which shows they dropped, the latest first: of these, or of all. Not those where they
// have since watched everything that was out then: they went on after all, and what came
// out later isn't what they had dropped.
export async function getDropped(userId: string, showIds?: number[]): Promise<Set<number>> {
  const dropped = await prisma.droppedShow.findMany({
    where: { userId, showId: showIds && { in: showIds }, resumedAt: null },
    orderBy: [{ droppedAt: "desc" }, { showId: "asc" }],
    select: { showId: true },
  });
  if (dropped.length === 0) return new Set();
  const ids = dropped.map(({ showId }) => showId);
  const rows = await prisma.$queryRaw<{ showId: number }[]>`
    WITH ${episodesOf(userId, ids)}
    SELECT DISTINCT marked."showId" FROM marked
    JOIN "DroppedShow" d ON d."showId" = marked."showId" AND d."userId" = ${userId}
    WHERE "isOut" AND NOT seen AND ("airDate" IS NULL OR "airDate" < date_trunc('day', d."droppedAt") + interval '1 day')`;
  const isOpen = new Set(rows.map(({ showId }) => showId));
  return new Set(ids.filter((id) => isOpen.has(id)));
}

// What to watch next, by show: the first unwatched episode after the latest one
// watched, or if there is none, the first one missed. Only episodes that are out.
export async function getNextEpisodes(userId: string, showIds: number[]): Promise<Map<number, number>> {
  if (showIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<{ showId: number; id: number }[]>`
    WITH ${episodesOf(userId, showIds)},
    reached AS (SELECT "showId", MAX(place) AS place FROM marked WHERE seen GROUP BY "showId")
    SELECT DISTINCT ON (marked."showId") marked."showId", marked.id
    FROM marked LEFT JOIN reached ON reached."showId" = marked."showId"
    WHERE "isOut" AND NOT seen
    ORDER BY marked."showId", (marked.place > COALESCE(reached.place, 0)) DESC, marked.place`;
  return new Map(rows.map(({ showId, id }) => [showId, id]));
}
