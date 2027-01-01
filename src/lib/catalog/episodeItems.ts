// The episode details that lists and previews need, worked out on the server so
// that dates are formatted the same way everywhere (see formatDate).

import { enlarged } from "./artworkPath";
import {
  episodeCode,
  episodeTitle,
  formatDate,
  formatRating,
  formatRuntime,
  isUpcoming,
} from "./format";
import { isOut, type Listing } from "./listing";
import { episodePath, type SeasonRef } from "./paths";

export type EpisodeItem = {
  id: number;
  key: string;
  seasonNumber: number;
  episodeNumber: number;
  title: string;
  code: string;
  href: string;
  airDate: string | null; // as shown, "Jan 20, 2008"
  airDay: string | null; // "2008-01-20"
  upcoming: boolean;
  isOut: boolean; // counts towards progress; see listing.ts
  runtime: string | null;
  rating: string | null;
  description: string | null;
  imageUrl: string | null;
};

// What's needed to work out someone's progress.
export type EpisodeDates = Pick<EpisodeItem, "key" | "airDate" | "airDay" | "upcoming" | "isOut">;

export const toEpisodeDates = (seasonNumber: number, row: { episodeNumber: number; airDate: Date | null }, listing: Listing): EpisodeDates => ({
  key: episodeKey(seasonNumber, row.episodeNumber),
  airDate: formatDate(row.airDate),
  airDay: row.airDate && row.airDate.toISOString().slice(0, 10),
  upcoming: isUpcoming(row.airDate),
  isOut: isOut(row, seasonNumber, listing),
});

export type EpisodeRow = {
  id: number;
  episodeNumber: number;
  title: string | null;
  airDate: Date | null;
  runtimeMinutes: number | null;
  description: string | null;
  imageUrl: string | null;
  externalRating: number | null;
};

export const episodeKey = (seasonNumber: number, episodeNumber: number) => `${seasonNumber}-${episodeNumber}`;

export function toEpisodeItem(showId: number, season: SeasonRef, row: EpisodeRow, listing: Listing): EpisodeItem {
  const { seasonNumber } = season;
  return {
    id: row.id,
    ...toEpisodeDates(seasonNumber, row, listing),
    seasonNumber,
    episodeNumber: row.episodeNumber,
    title: episodeTitle(row.title, row.episodeNumber),
    code: episodeCode(seasonNumber, row.episodeNumber),
    href: episodePath(showId, season, row),
    runtime: formatRuntime(row.runtimeMinutes),
    rating: formatRating(row.externalRating),
    description: row.description,
    imageUrl: enlarged(row.imageUrl),
  };
}
