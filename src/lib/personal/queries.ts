// Reads the signed-in person's own data. The only place that does.
//
// None of these functions takes a user ID: each one asks the session who is
// signed in (requireUser), and only looks for that person's rows. So a page
// can't pass on an ID from the address, a form or a cookie, even by mistake,
// and a page that forgets to check still gives nothing away. Signed-out
// visitors are sent to sign in, and then back to the page.
//
// They return only what the pages show. Anything added here must be
// something its owner may see, and be filtered by `userId: user.id`.

import "server-only";

import { requireUser, getCurrentUser } from "@/lib/auth/session";
import { episodeKey } from "@/lib/catalog/episodeItems";
import { episodeCode, episodeTitle } from "@/lib/catalog/format";
import { loadForPage, type Loaded } from "@/lib/catalog/load";
import { episodePath, seasonPath, showPath } from "@/lib/catalog/paths";
import prisma from "@/lib/prisma";
import { orderUndated, type Entry } from "./entry";

export type Profile = { displayName: string; handle: string | null; email: string; joined: Date };

export async function getMyProfile(): Promise<Profile> {
  const user = await requireUser("/profile");
  const { email, createdAt } = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
    select: { email: true, createdAt: true },
  });
  return { displayName: user.displayName, handle: user.displayUsername ?? user.username, email, joined: createdAt };
}

export type Settings = { displayName: string; handle: string | null; email: string; emailVerified: boolean };

export async function getMySettings(): Promise<Settings> {
  const user = await requireUser("/settings");
  const { email, emailVerified } = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
    select: { email: true, emailVerified: true },
  });
  return { displayName: user.displayName, handle: user.displayUsername ?? user.username, email, emailVerified };
}

export type DiaryEntry = { key: number; finishedOn: Date; title: string; detail: string | null; href: string };

const DIARY_LENGTH = 100; // the most recent ones

export async function getMyDiary(): Promise<DiaryEntry[]> {
  const user = await requireUser("/diary");
  const show = { select: { id: true, title: true } } as const;
  const season = { select: { seasonNumber: true, show } } as const;
  const logs = await prisma.watchLog.findMany({
    where: { userId: user.id, finishedOn: { not: null } },
    orderBy: [{ finishedOn: "desc" }, { id: "desc" }],
    take: DIARY_LENGTH,
    select: {
      id: true,
      finishedOn: true,
      show,
      season,
      episode: { select: { episodeNumber: true, title: true, season } },
    },
  });
  // Each entry is about exactly one of a show, a season or an episode.
  return logs.flatMap(({ id: key, finishedOn, show, season, episode }): DiaryEntry[] => {
    if (!finishedOn) return []; // not selected, which TypeScript can't know
    if (episode) {
      const { seasonNumber, show } = episode.season;
      const { episodeNumber } = episode;
      const detail = `${episodeCode(seasonNumber, episodeNumber)} · ${episodeTitle(episode.title, episodeNumber)}`;
      return [{ key, finishedOn, title: show.title, detail, href: episodePath(show.id, seasonNumber, episodeNumber) }];
    }
    if (season) {
      const { seasonNumber, show } = season;
      return [{ key, finishedOn, title: show.title, detail: `Season ${seasonNumber}`, href: seasonPath(show.id, seasonNumber) }];
    }
    return show ? [{ key, finishedOn, title: show.title, detail: null, href: showPath(show.id) }] : [];
  });
}

export type LibraryShow = { id: number; title: string; posterUrl: string | null; href: string };

// Every show they have marked or logged, or part of it.
export async function getMyLibrary(): Promise<LibraryShow[]> {
  const user = await requireUser("/library");
  const mine = { watchLogs: { some: { userId: user.id } } };
  const seen = { episodeWatches: { some: { userId: user.id } } };
  const shows = await prisma.show.findMany({
    where: { OR: [mine, { seasons: { some: { OR: [mine, { episodes: { some: { OR: [mine, seen] } } }] } } }] },
    orderBy: [{ title: "asc" }, { id: "asc" }],
    select: { id: true, title: true, posterUrl: true },
  });
  return shows.map((show) => ({ ...show, href: showPath(show.id) }));
}

// A show, a season (with its number) or an episode (with both numbers).
export type CatalogItem = { showId: number; seasonNumber?: number; episodeNumber?: number };

export type Activity =
  | { signedIn: false }
  | {
      signedIn: true;
      owner: string; // whose this is, to start afresh if someone else signs in
      watched: string[]; // the watched episodes of the season or show, as EpisodeItem keys
      entries: Entry[]; // about exactly this item, the undated ones first, then the latest
    };

// For the public catalog pages, so visitors aren't sent away.
export async function getMyActivity({ showId, seasonNumber, episodeNumber }: CatalogItem): Promise<Activity> {
  const user = await getCurrentUser();
  if (!user) return { signedIn: false };
  const about =
    seasonNumber === undefined
      ? { showId }
      : episodeNumber === undefined
        ? { season: { showId, seasonNumber } }
        : { episode: { episodeNumber, season: { showId, seasonNumber } } };
  const [entries, marks] = await Promise.all([
    prisma.watchLog.findMany({
      where: { userId: user.id, ...about },
      orderBy: [{ finishedOn: { sort: "desc", nulls: "first" } }, { id: "desc" }], // IDs go up with each new entry
      select: { id: true, isViewing: true, finishedOn: true, isRewatch: true, rating: true, review: true, updatedAt: true },
    }),
    // For an episode, those of its whole season: the page lists them.
    prisma.episodeWatch.findMany({
      where: { userId: user.id, episode: { season: { showId, seasonNumber } } },
      select: { episode: { select: { episodeNumber: true, season: { select: { seasonNumber: true } } } } },
    }),
  ]);
  const mine = entries.map(({ finishedOn, isRewatch, rating, updatedAt, ...entry }) => ({
    ...entry,
    saidRewatch: isRewatch,
    finishedOn: finishedOn && finishedOn.toISOString().slice(0, 10),
    rating: rating && rating.toFixed(), // all its digits, and never "1e-7"
    version: updatedAt.toISOString(),
  }));
  return {
    signedIn: true,
    owner: user.id,
    watched: marks.map(({ episode }) => episodeKey(episode.season.seasonNumber, episode.episodeNumber)),
    entries: [
      ...orderUndated(mine.filter((entry) => entry.finishedOn === null), () => ""), // all about the same item
      ...mine.filter((entry) => entry.finishedOn !== null),
    ],
  };
}

// If this fails, the rest of the page still works.
export const loadMyActivity = (item: CatalogItem) =>
  loadForPage(() => getMyActivity(item), { where: "your corner", doing: "loading someone's own activity", ...item });

// For the ticks in the episode lists. None for visitors, or if it couldn't be loaded.
export const marksOf = (showId: number, activity: Loaded<Activity>) =>
  activity.ok && activity.data.signedIn ? { showId, watched: activity.data.watched } : undefined;
