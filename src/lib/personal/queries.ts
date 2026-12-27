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
import { sortByTitle } from "@/lib/catalog/browse";
import { episodeKey } from "@/lib/catalog/episodeItems";
import { episodeCode, episodeTitle, seasonLabel } from "@/lib/catalog/format";
import { firstAirDay, hasGaps, isOut, listingOf } from "@/lib/catalog/listing";
import { getListings } from "@/lib/catalog/queries";
import { loadForPage, type Loaded } from "@/lib/catalog/load";
import { episodePath, seasonPath, showPath } from "@/lib/catalog/paths";
import type { Interest, Prisma } from "@/generated/prisma/client";
import prisma from "@/lib/prisma";
import type { Day } from "./days";
import { isRewatch, orderEntries, type Dated, type Entry } from "./entry";
import { isComplete, type Progress } from "./progress";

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

const toDay = (date: Date | null): Day | null => date && date.toISOString().slice(0, 10);

export type DiaryEntry = Entry & {
  title: string; // of the show
  detail: string | null; // which season or episode
  href: string;
  rewatch: boolean;
  about: string; // which of the items below
};
// What the form needs to know about a show, season or episode.
export type DiaryItem = {
  item: CatalogItem;
  viewings: Dated[]; // the dated ones, for telling rewatches
  firstAired: Day | null;
  aired: number; // how many episodes
  unwatched: boolean; // there's something left to mark as watched
};
export type Diary = {
  owner: string; // whose this is, as in Activity
  entries: DiaryEntry[];
  items: Record<string, DiaryItem>;
  page: number;
  pages: number;
};

const DIARY_PAGE = 50; // entries

// One page of everything they logged: viewings, ratings and reviews. An entry's
// place, and whether it's a rewatch, depends on the others, so those few facts
// are read for all of them, and the rest only for this page.
export async function getMyDiary(wanted = 1): Promise<Diary> {
  const user = await requireUser("/diary");
  const all = await prisma.watchLog.findMany({
    where: { userId: user.id },
    select: { id: true, isViewing: true, finishedOn: true, isRewatch: true, showId: true, seasonId: true, episodeId: true },
  });
  const filed = all.map(({ id, isViewing, finishedOn, isRewatch: saidRewatch, showId, seasonId, episodeId }) => ({
    id, isViewing, finishedOn: toDay(finishedOn), saidRewatch, about: `${showId} ${seasonId} ${episodeId}`, showId, seasonId, episodeId,
  }));
  const pages = Math.max(1, Math.ceil(filed.length / DIARY_PAGE));
  const page = Number.isInteger(wanted) ? Math.min(pages, Math.max(1, wanted)) : 1;
  const shown = orderEntries(filed, (entry) => entry.about).slice((page - 1) * DIARY_PAGE, page * DIARY_PAGE);
  const sameItem = Map.groupBy(filed, (entry) => entry.about);

  const show = { select: { id: true, title: true, premiereDate: true, country: true } } as const;
  const season = { select: { id: true, seasonNumber: true, removedAt: true, show } } as const;
  const idsOf = (key: "showId" | "seasonId" | "episodeId") => [...new Set(shown.flatMap((entry) => entry[key] ?? []))];
  const [logs, episodes] = await Promise.all([
    prisma.watchLog.findMany({
      where: { userId: user.id, id: { in: shown.map((entry) => entry.id) } },
      select: { ...ENTRY, show, season, episode: { select: { id: true, episodeNumber: true, title: true, removedAt: true, season } } },
    }),
    prisma.episode.findMany({
      where: {
        OR: [
          { id: { in: idsOf("episodeId") } }, // even if it's no longer listed
          { removedAt: null, OR: [{ seasonId: { in: idsOf("seasonId") } }, { season: { showId: { in: idsOf("showId") } } }] },
        ],
      },
      select: {
        id: true, seasonId: true, airDate: true, removedAt: true,
        season: { select: { showId: true, seasonNumber: true } },
        episodeWatches: { where: { userId: user.id }, select: { episodeId: true } },
      },
    }),
  ]);
  const listings = await getListings([...new Set(episodes.map((episode) => episode.season.showId))]);
  const details = new Map(logs.map((log) => [log.id, log]));
  const names = await tellApart(logs.flatMap((log) => log.show ?? log.season?.show ?? log.episode?.season.show ?? []));
  const items: Diary["items"] = {};
  const entries = shown.flatMap((filedEntry): DiaryEntry[] => {
    const { id, about, showId, seasonId, episodeId } = filedEntry;
    const log = details.get(id);
    const place = log && placeOf(log);
    if (!place) return []; // deleted just now
    const { item, detail, href } = place;
    const same = sameItem.get(about)!;
    if (!items[about]) {
      const its = episodes.filter((episode) =>
        episodeId !== null ? episode.id === episodeId : episode.removedAt !== null ? false : seasonId !== null ? episode.seasonId === seasonId : episode.season.showId === showId,
      );
      const isMarked = ({ episodeWatches }: (typeof its)[number]) => episodeWatches.length > 0;
      const isEpisodeOut = (episode: (typeof its)[number]) => isOut(episode, episode.season.seasonNumber, listings.get(episode.season.showId)!);
      const aired = its.filter(isEpisodeOut);
      items[about] = {
        item,
        viewings: same.filter(({ finishedOn }) => finishedOn !== null).map(({ id, finishedOn }) => ({ id, finishedOn })),
        firstAired: firstAirDay(its.map((episode) => ({ airDay: toDay(episode.airDate), isOut: isEpisodeOut(episode) }))),
        aired: aired.length,
        // As in PersonalSpace: an episode without an air date can be marked too.
        unwatched: episodeId !== null ? !its.some(isMarked) : aired.length > 0 && !isComplete({ aired: aired.length, watched: aired.filter(isMarked).length }),
      };
    }
    // The entry itself and its version come from the same reading, so editing
    // can't overwrite a change made in between.
    return [{ ...toEntry(log), title: names.get(item.showId)!, detail, href, rewatch: isRewatch(filedEntry, same), about }];
  });
  return { owner: user.id, entries, items, page, pages };
}

const ENTRY = { id: true, isViewing: true, finishedOn: true, isRewatch: true, rating: true, review: true, updatedAt: true } as const;

const toEntry = ({ id, isViewing, finishedOn, isRewatch, rating, review, updatedAt }: Prisma.WatchLogGetPayload<{ select: typeof ENTRY }>): Entry => ({
  id,
  isViewing,
  finishedOn: toDay(finishedOn),
  saidRewatch: isRewatch,
  rating: rating && rating.toFixed(), // all its digits, and never "1e-7"
  review,
  version: updatedAt.toISOString(),
});

type InShow = { show: { id: number; title: string } };
type InSeason = InShow & { id: number; seasonNumber: number; removedAt: Date | null };

// What an entry is about: exactly one of a show, a season or an episode. If the
// provider no longer lists it, it has no page: its number may now belong to
// something else, so the entry leads to the show instead.
function placeOf({ show, season, episode }: {
  show: InShow["show"] | null;
  season: InSeason | null;
  episode: { id: number; episodeNumber: number; title: string | null; removedAt: Date | null; season: InSeason } | null;
}) {
  const removed = " · no longer listed";
  if (episode) {
    const { episodeNumber, removedAt, season: { seasonNumber, show } } = episode;
    const detail = `${episodeCode(seasonNumber, episodeNumber)} · ${episodeTitle(episode.title, episodeNumber)}`;
    const item = { showId: show.id, seasonNumber, episodeNumber };
    return removedAt
      ? { detail: detail + removed, href: showPath(show.id), item }
      : { detail, href: episodePath(show.id, episode.season, episode), item };
  }
  if (season) {
    const { seasonNumber, removedAt, show } = season;
    const detail = seasonLabel(seasonNumber);
    const item = { showId: show.id, seasonNumber };
    return removedAt
      ? { detail: detail + removed, href: showPath(show.id), item }
      : { detail, href: seasonPath(show.id, season), item };
  }
  return show && { detail: null, href: showPath(show.id), item: { showId: show.id } };
}

// Adds the year to titles that another show in the catalog has too: "The Office
// (2001)". And the country if that year is the same: "The Traitors (Australia,
// 2022)". Returns what to call each show, by ID.
async function tellApart(shows: { id: number; title: string; premiereDate: Date | null; country: string | null }[]) {
  const all = await prisma.show.findMany({ where: { title: { in: shows.map((show) => show.title) } }, select: { title: true, premiereDate: true } });
  const shared = Map.groupBy(all, (show) => show.title);
  return new Map(shows.map(({ id, title, premiereDate, country }) => {
    const [year, others] = [premiereDate?.getUTCFullYear(), shared.get(title)!];
    if (others.length === 1) return [id, title];
    const isSameYear = others.filter((show) => show.premiereDate?.getUTCFullYear() === year).length > 1;
    const details = [isSameYear && country, year].filter(Boolean).join(", ");
    return [id, details ? `${title} (${details})` : title];
  }));
}

export type LibraryShow = { id: number; title: string; posterUrl: string | null; href: string; progress: Progress; gaps: boolean };

// Every show they have marked or logged, or part of it, and how far they are.
export async function getMyLibrary(): Promise<LibraryShow[]> {
  const user = await requireUser("/library");
  const mine = { watchLogs: { some: { userId: user.id } } };
  // Marks of episodes that are no longer listed are kept, but don't count: there
  // would be no way to remove such a show from the Library.
  const seen = { removedAt: null, episodeWatches: { some: { userId: user.id } } };
  const shows = await prisma.show.findMany({
    where: { OR: [mine, { seasons: { some: { OR: [mine, { episodes: { some: { OR: [mine, seen] } } }] } } }] },
    orderBy: [{ title: "asc" }, { id: "asc" }],
    select: {
      id: true, title: true, posterUrl: true, premiereDate: true, country: true, status: true,
      seasons: {
        where: { removedAt: null },
        select: {
          seasonNumber: true,
          episodes: {
            where: { removedAt: null },
            select: { episodeNumber: true, airDate: true, episodeWatches: { where: { userId: user.id }, select: { episodeId: true } } },
          },
        },
      },
    },
  });
  const names = await tellApart(shows);
  return shows.map(({ id, posterUrl, status, seasons }) => {
    // The same episodes count as on the show's own page (see progressOf).
    const listing = listingOf(status, seasons);
    const its = seasons.flatMap(({ seasonNumber, episodes }) => episodes.filter((episode) => isOut(episode, seasonNumber, listing)));
    const watched = its.filter(({ episodeWatches }) => episodeWatches.length > 0).length;
    return { id, title: names.get(id)!, posterUrl, href: showPath(id), progress: { aired: its.length, watched }, gaps: hasGaps(seasons) };
  });
}

export type WatchlistShow = { id: number; title: string; posterUrl: string | null; href: string; addedAt: string };
export type Watchlist = { owner: string; shows: WatchlistShow[] }; // whose this is, as in Activity

// Every show they saved, by title as on the Shows page.
export async function getMyWatchlist(): Promise<Watchlist> {
  const user = await requireUser("/watchlist");
  const shows = await prisma.show.findMany({
    where: { watchlistItems: { some: { userId: user.id } } },
    orderBy: [{ premiereDate: "asc" }, { id: "asc" }], // among those with the same title
    select: {
      id: true, title: true, posterUrl: true, premiereDate: true, country: true,
      watchlistItems: { where: { userId: user.id }, select: { addedAt: true } },
    },
  }).then(sortByTitle);
  const names = await tellApart(shows);
  return { owner: user.id, shows: shows.map(({ id, posterUrl, watchlistItems }) => ({ id, title: names.get(id)!, posterUrl, href: showPath(id), addedAt: watchlistItems[0].addedAt.toISOString() })) };
}

// Which shows are on their Watchlist, for the buttons in the list of shows.
// Null for visitors. If this fails, the list still works, and says so.
export const loadMyWatchlistIds = (): Promise<Loaded<{ owner: string; ids: Set<number> } | null>> =>
  loadForPage(async () => {
    const user = await getCurrentUser();
    if (!user) return null;
    const items = await prisma.watchlistItem.findMany({ where: { userId: user.id }, select: { showId: true } });
    return { owner: user.id, ids: new Set(items.map((item) => item.showId)) };
  }, { where: "/shows", doing: "loading which shows are on a watchlist" });

// A show, a season (with its number) or an episode (with both numbers).
// `rowId` is the season's or episode's own ID. Pages send it with changes: a
// catalog update can give a number to another episode while a page is open.
export type CatalogItem = { showId: number; seasonNumber?: number; episodeNumber?: number; rowId?: number };

export type Activity =
  | { signedIn: false }
  | {
      signedIn: true;
      owner: string; // whose this is, to start afresh if someone else signs in
      watched: string[]; // the watched episodes of the season or show, as EpisodeItem keys
      entries: Entry[]; // about exactly this item, in order
      show?: { watchlisted: boolean; interest: Interest | null }; // only for a show itself
    };

// For the public catalog pages, so visitors aren't sent away.
export async function getMyActivity({ showId, seasonNumber, episodeNumber }: CatalogItem): Promise<Activity> {
  const user = await getCurrentUser();
  if (!user) return { signedIn: false };
  const about =
    seasonNumber === undefined
      ? { showId }
      : episodeNumber === undefined
        ? { season: { showId, seasonNumber, removedAt: null } }
        : { episode: { episodeNumber, removedAt: null, season: { showId, seasonNumber } } };
  const ofShow = { where: { userId_showId: { userId: user.id, showId } } };
  const [entries, marks, show] = await Promise.all([
    prisma.watchLog.findMany({
      where: { userId: user.id, ...about },
      select: ENTRY,
    }),
    // For an episode, those of its whole season: the page lists them.
    prisma.episodeWatch.findMany({
      where: { userId: user.id, episode: { removedAt: null, season: { showId, seasonNumber } } },
      select: { episode: { select: { episodeNumber: true, season: { select: { seasonNumber: true } } } } },
    }),
    seasonNumber === undefined &&
      Promise.all([prisma.watchlistItem.findUnique(ofShow), prisma.showInterest.findUnique(ofShow)]),
  ]);
  return {
    signedIn: true,
    owner: user.id,
    watched: marks.map(({ episode }) => episodeKey(episode.season.seasonNumber, episode.episodeNumber)),
    entries: orderEntries(entries.map(toEntry), () => ""), // all about the same item
    ...(show && { show: { watchlisted: show[0] !== null, interest: show[1]?.interest ?? null } }),
  };
}

// If this fails, the rest of the page still works.
export const loadMyActivity = (item: CatalogItem) =>
  loadForPage(() => getMyActivity(item), { where: "your corner", doing: "loading someone's own activity", ...item });

// For the ticks in the episode lists. None for visitors, or if it couldn't be loaded.
export const marksOf = (showId: number, activity: Loaded<Activity>) =>
  activity.ok && activity.data.signedIn ? { showId, watched: activity.data.watched } : undefined;
