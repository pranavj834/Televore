// Reads shows, seasons and episodes for their pages. Each function returns
// null when the record doesn't exist. React's cache() means a page and its
// metadata share one database query per visit.
//
// Seasons and episodes that the provider no longer lists are left out: they
// only remain for the diary.

import { cache } from "react";
import prisma from "@/lib/prisma";
import { enlarged } from "./artworkPath";
import { sortByTitle } from "./browse";
import type { Listing } from "./listing";
import { postersOf } from "./looks";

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

const withPoster = <T extends { posterUrl: string | null }>(show: T) => ({ ...show, ...postersOf(show.posterUrl) });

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
  }).then((show) => show && withPoster(show)),
);

// Every show, with what the list, its orders and the search need. Descriptions are
// most of the text, and only needed for searching.
export const getSearchableShows = (withDescriptions = true) =>
  prisma.show.findMany({
    select: {
      id: true, title: true, externalId: true, posterUrl: true, status: true, premiereDate: true, endDate: true, country: true, network: true, externalRating: true,
      description: withDescriptions,
      genres: { select: { genre: { select: { name: true } } } },
    },
  }).then((shows) => shows.map(({ genres, ...show }) => ({ ...withPoster(show), genres: genres.map((link) => link.genre.name) }))).then(sortByTitle);

export const getDescriptions = async (showIds: number[]) =>
  new Map((await prisma.show.findMany({ where: { id: { in: showIds } }, select: { id: true, description: true } })).map((show) => [show.id, show.description]));

// Those that a show has, by name.
export const getGenres = () => prisma.genre.findMany({ where: { shows: { some: {} } }, orderBy: { name: "asc" }, select: { name: true } }).then((genres) => genres.map(({ name }) => name));

// All episodes of a show, for shows that don't have too many.
export const getShowEpisodes = (showId: number) =>
  prisma.episode.findMany({
    where: { ...current, season: { showId, ...current } },
    orderBy: { episodeNumber: "asc" },
    select: { ...episodeFields, seasonId: true },
  });

// For pages that don't read the whole show. As listingOf, but in the database.
export async function getListings(showIds: number[]): Promise<Map<number, Listing>> {
  const today = new Date(new Date().toISOString().slice(0, 10));
  const shows = await prisma.show.findMany({
    where: { id: { in: showIds } },
    select: {
      id: true,
      status: true,
      seasons: {
        where: { ...current, episodes: { some: { ...current, airDate: { lte: today } } } },
        orderBy: { seasonNumber: "desc" },
        take: 1,
        select: { seasonNumber: true },
      },
    },
  });
  return new Map(shows.map(({ id, status, seasons }) => [id, { ended: status === "Ended", lastAired: seasons[0]?.seasonNumber ?? -1 }]));
}

const getListing = cache(async (showId: number) => (await getListings([showId])).get(showId) ?? { ended: false, lastAired: -1 });

export async function getSeasonEpisodes(seasonId: number) {
  const season = await prisma.season.findFirst({
    where: { id: seasonId, ...current },
    select: {
      id: true,
      showId: true,
      seasonNumber: true,
      episodes: { where: current, orderBy: { episodeNumber: "asc" }, select: episodeFields },
    },
  });
  return season && { ...season, listing: await getListing(season.showId) };
}

// By its ID if the address has one, and otherwise by its number.
export const getSeason = cache(async (showId: number, seasonNumber: number, seasonId: number | null) => {
  const season = await prisma.season.findFirst({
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
  });
  return season && { ...season, posterUrl: enlarged(season.posterUrl), show: withPoster(season.show), listing: await getListing(showId) };
});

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
    const [previous, next, listing] = await Promise.all([
      inSeason(-1) ?? nearestEpisode(showId, season.seasonNumber, "before"),
      inSeason(1) ?? nearestEpisode(showId, season.seasonNumber, "after"),
      getListing(showId),
    ]);
    return { season: { ...season, posterUrl: enlarged(season.posterUrl), show: withPoster(season.show) }, episode: season.episodes[index], previous, next, listing };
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
