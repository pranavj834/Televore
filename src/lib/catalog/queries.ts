// Reads shows, seasons and episodes for their pages. Each function returns
// null when the record doesn't exist. React's cache() means a page and its
// metadata share one database query per visit.

import { cache } from "react";
import prisma from "@/lib/prisma";

const episodeFields = {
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
      status: true,
      premiereDate: true,
      endDate: true,
      averageRuntimeMinutes: true,
      externalRating: true,
      genres: { select: { genre: { select: { name: true } } } },
      seasons: {
        orderBy: { seasonNumber: "asc" },
        select: {
          seasonNumber: true,
          title: true,
          premiereDate: true,
          endDate: true,
          episodes: { orderBy: { episodeNumber: "asc" }, select: episodeFields },
        },
      },
    },
  }),
);

export const getSeason = cache((showId: number, seasonNumber: number) =>
  prisma.season.findUnique({
    where: { showId_seasonNumber: { showId, seasonNumber } },
    select: {
      seasonNumber: true,
      title: true,
      description: true,
      posterUrl: true,
      premiereDate: true,
      endDate: true,
      episodes: { orderBy: { episodeNumber: "asc" }, select: episodeFields },
      show: {
        select: {
          id: true,
          title: true,
          posterUrl: true,
          externalId: true,
          seasons: { orderBy: { seasonNumber: "asc" }, select: { seasonNumber: true, title: true } },
        },
      },
    },
  }),
);

// Loads the episode's season with all its episodes, and an outline of the
// show's other seasons for the previous and next links.
export const getEpisode = cache(
  async (showId: number, seasonNumber: number, episodeNumber: number) => {
    const season = await prisma.season.findUnique({
      where: { showId_seasonNumber: { showId, seasonNumber } },
      select: {
        seasonNumber: true,
        title: true,
        posterUrl: true,
        episodes: { orderBy: { episodeNumber: "asc" }, select: episodeFields },
        show: {
          select: {
            id: true,
            title: true,
            posterUrl: true,
            externalId: true,
            seasons: {
              orderBy: { seasonNumber: "asc" },
              select: {
                seasonNumber: true,
                episodes: {
                  orderBy: { episodeNumber: "asc" },
                  select: { episodeNumber: true, title: true },
                },
              },
            },
          },
        },
      },
    });
    const episode = season?.episodes.find((e) => e.episodeNumber === episodeNumber);
    return season && episode ? { season, episode } : null;
  },
);
