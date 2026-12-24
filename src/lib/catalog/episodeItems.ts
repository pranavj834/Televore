// The episode details that lists and previews need, worked out on the server so
// that dates are formatted the same way everywhere (see formatDate).

import {
  episodeCode,
  episodeTitle,
  formatDate,
  formatRating,
  formatRuntime,
  isUpcoming,
} from "./format";
import { episodePath } from "./paths";

export type EpisodeItem = {
  key: string;
  seasonNumber: number;
  episodeNumber: number;
  title: string;
  code: string;
  href: string;
  airDate: string | null; // as shown, "Jan 20, 2008"
  airDay: string | null; // "2008-01-20"
  upcoming: boolean;
  runtime: string | null;
  rating: string | null;
  description: string | null;
  imageUrl: string | null;
};

export type EpisodeRow = {
  episodeNumber: number;
  title: string | null;
  airDate: Date | null;
  runtimeMinutes: number | null;
  description: string | null;
  imageUrl: string | null;
  externalRating: number | null;
};

export const episodeKey = (seasonNumber: number, episodeNumber: number) => `${seasonNumber}-${episodeNumber}`;

export function toEpisodeItem(showId: number, seasonNumber: number, row: EpisodeRow): EpisodeItem {
  return {
    key: episodeKey(seasonNumber, row.episodeNumber),
    seasonNumber,
    episodeNumber: row.episodeNumber,
    title: episodeTitle(row.title, row.episodeNumber),
    code: episodeCode(seasonNumber, row.episodeNumber),
    href: episodePath(showId, seasonNumber, row.episodeNumber),
    airDate: formatDate(row.airDate),
    airDay: row.airDate && row.airDate.toISOString().slice(0, 10),
    upcoming: isUpcoming(row.airDate),
    runtime: formatRuntime(row.runtimeMinutes),
    rating: formatRating(row.externalRating),
    description: row.description,
    imageUrl: row.imageUrl,
  };
}
