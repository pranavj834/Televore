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
import { episodeCode, episodeTitle } from "@/lib/catalog/format";
import { episodePath, seasonPath, showPath } from "@/lib/catalog/paths";
import prisma from "@/lib/prisma";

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

export type DiaryEntry = { key: number; watchedAt: Date; title: string; detail: string | null; href: string };

const DIARY_LENGTH = 100; // the most recent ones

export async function getMyDiary(): Promise<DiaryEntry[]> {
  const user = await requireUser("/diary");
  const show = { select: { id: true, title: true } } as const;
  const season = { select: { seasonNumber: true, show } } as const;
  const logs = await prisma.watchLog.findMany({
    where: { userId: user.id },
    orderBy: [{ watchedAt: "desc" }, { id: "desc" }],
    take: DIARY_LENGTH,
    select: {
      id: true,
      watchedAt: true,
      show,
      season,
      episode: { select: { episodeNumber: true, title: true, season } },
    },
  });
  // Each entry is about exactly one of a show, a season or an episode.
  return logs.flatMap(({ id: key, watchedAt, show, season, episode }): DiaryEntry[] => {
    if (episode) {
      const { seasonNumber, show } = episode.season;
      const { episodeNumber } = episode;
      const detail = `${episodeCode(seasonNumber, episodeNumber)} · ${episodeTitle(episode.title, episodeNumber)}`;
      return [{ key, watchedAt, title: show.title, detail, href: episodePath(show.id, seasonNumber, episodeNumber) }];
    }
    if (season) {
      const { seasonNumber, show } = season;
      return [{ key, watchedAt, title: show.title, detail: `Season ${seasonNumber}`, href: seasonPath(show.id, seasonNumber) }];
    }
    return show ? [{ key, watchedAt, title: show.title, detail: null, href: showPath(show.id) }] : [];
  });
}

export type LibraryShow = { id: number; title: string; posterUrl: string | null; href: string };

// Every show they have logged, or logged part of.
export async function getMyLibrary(): Promise<LibraryShow[]> {
  const user = await requireUser("/library");
  const mine = { watchLogs: { some: { userId: user.id } } };
  const shows = await prisma.show.findMany({
    where: { OR: [mine, { seasons: { some: { OR: [mine, { episodes: { some: mine } }] } } }] },
    orderBy: [{ title: "asc" }, { id: "asc" }],
    select: { id: true, title: true, posterUrl: true },
  });
  return shows.map((show) => ({ ...show, href: showPath(show.id) }));
}

// A show, a season (with its number) or an episode (with both numbers).
export type CatalogItem = { showId: number; seasonNumber?: number; episodeNumber?: number };

export type Activity = { signedIn: false } | { signedIn: true; times: number; lastWatched: Date | null };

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
  const { _count, _max } = await prisma.watchLog.aggregate({
    where: { userId: user.id, ...about },
    _count: true,
    _max: { watchedAt: true },
  });
  return { signedIn: true, times: _count, lastWatched: _max.watchedAt };
}
