// Reads shows, seasons and episodes for their pages. Each function returns
// null when the record doesn't exist. React's cache() means a page and its
// metadata share one database query per visit.
//
// Seasons and episodes that the provider no longer lists are left out: they
// only remain for the diary.

import { cache } from "react";
import prisma from "@/lib/prisma";

const current = { removedAt: null } as const;

const episodeFields = {
  id: true,
  episodeNumber: true,
  title: true,
  airDate: true,
  runtimeMinutes: true,
  description: true,
  imageUrl: true,
  externalRating: true,
} as const;

export const getShow = cache((showId: number) =>
  prisma.show.findUnique({
    where: { id: showId },
    select: {
      id: true,
      title: true,
      description: true,
      posterUrl: true,
      externalId: true,
      language: true,
      country: true,
      network: true,
      status: true,
      premiereDate: true,
      endDate: true,
      averageRuntimeMinutes: true,
      externalRating: true,
      genres: { select: { genre: { select: { name: true } } } },
      seasons: {
        where: current,
        orderBy: { seasonNumber: "asc" },
        select: {
          id: true,
          seasonNumber: true,
          title: true,
          premiereDate: true,
          endDate: true,
          // Only what counting takes: some shows have 10,000 episodes.
          episodes: { where: current, orderBy: { episodeNumber: "asc" }, select: { episodeNumber: true, airDate: true } },
        },
      },
    },
  }),
);

// All episodes of a show, for shows that don't have too many.
export const getShowEpisodes = (showId: number) =>
  prisma.episode.findMany({
    where: { ...current, season: { showId, ...current } },
    orderBy: { episodeNumber: "asc" },
    select: { ...episodeFields, seasonId: true },
  });

export const getSeasonEpisodes = (seasonId: number) =>
  prisma.season.findFirst({
    where: { id: seasonId, ...current },
    select: {
      id: true,
      showId: true,
      seasonNumber: true,
      episodes: { where: current, orderBy: { episodeNumber: "asc" }, select: episodeFields },
    },
  });

// By its ID if the address has one, and otherwise by its number.
export const getSeason = cache((showId: number, seasonNumber: number, seasonId: number | null) =>
  prisma.season.findFirst({
    where: { showId, ...(seasonId === null ? { seasonNumber } : { id: seasonId }), ...current },
    select: {
      id: true,
      seasonNumber: true,
      title: true,
      description: true,
      posterUrl: true,
      premiereDate: true,
      endDate: true,
      episodes: { where: current, orderBy: { episodeNumber: "asc" }, select: episodeFields },
      show: {
        select: {
          id: true,
          title: true,
          posterUrl: true,
          externalId: true,
          seasons: { where: current, orderBy: { seasonNumber: "asc" }, select: { id: true, seasonNumber: true, title: true } },
        },
      },
    },
  }),
);

// Loads the episode's season with all its episodes, and the episodes just
// before and after that season, for the previous and next links.
export const getEpisode = cache(
  async (showId: number, seasonNumber: number, episodeNumber: number, episodeId: number | null) => {
    const season = await prisma.season.findFirst({
      where: {
        showId,
        ...(episodeId === null ? { seasonNumber } : { episodes: { some: { id: episodeId, ...current } } }),
        ...current,
      },
      select: {
        id: true,
        seasonNumber: true,
        title: true,
        posterUrl: true,
        episodes: { where: current, orderBy: { episodeNumber: "asc" }, select: episodeFields },
        show: { select: { id: true, title: true, posterUrl: true, externalId: true } },
      },
    });
    const index = season?.episodes.findIndex((e) => (episodeId === null ? e.episodeNumber === episodeNumber : e.id === episodeId)) ?? -1;
    if (!season || index === -1) return null;

    const inSeason = (step: number) => season.episodes[index + step] && { season, episode: season.episodes[index + step] };
    const [previous, next] = await Promise.all([
      inSeason(-1) ?? nearestEpisode(showId, season.seasonNumber, "before"),
      inSeason(1) ?? nearestEpisode(showId, season.seasonNumber, "after"),
    ]);
    return { season, episode: season.episodes[index], previous, next };
  },
);

// The last episode before a season, or the first one after it. Seasons without
// episodes are skipped: after a season finale comes the next premiere.
async function nearestEpisode(showId: number, seasonNumber: number, side: "before" | "after") {
  const order = side === "before" ? "desc" : "asc";
  const episode = await prisma.episode.findFirst({
    where: { ...current, season: { showId, ...current, seasonNumber: side === "before" ? { lt: seasonNumber } : { gt: seasonNumber } } },
    orderBy: [{ season: { seasonNumber: order } }, { episodeNumber: order }],
    select: { id: true, episodeNumber: true, title: true, season: { select: { id: true, seasonNumber: true } } },
  });
  return episode && { season: episode.season, episode };
}
