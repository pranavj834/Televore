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

import { getCurrentUser, loadCurrentUser, requireUser } from "@/lib/auth/session";
import { enlarged } from "@/lib/catalog/artworkPath";
import { namesOf, sortByTitle } from "@/lib/catalog/browse";
import { episodeKey } from "@/lib/catalog/episodeItems";
import { episodeCode, episodeTitle, formatRuntime, formatYears, isUpcoming, seasonLabel, summarize } from "@/lib/catalog/format";
import { firstAirDay, isOut, listingOf } from "@/lib/catalog/listing";
import { getListings } from "@/lib/catalog/queries";
import { loadForPage, type Loaded } from "@/lib/catalog/load";
import { lookOf, posterOf, postersOf } from "@/lib/catalog/looks";
import { episodePath, seasonPath, showPath } from "@/lib/catalog/paths";
import type { Color } from "@/lib/design/colors";
import type { Interest, Prisma } from "@/generated/prisma/client";
import prisma from "@/lib/prisma";
import { searchShows } from "@/lib/search/searchShows";
import type { Day, Month } from "./days";
import { isSearching, type DiarySearch } from "./diaryPath";
import { isRewatch, latestRating, orderEntries, type Dated, type Entry } from "./entry";
import { findEntries } from "./findEntries";
import { WATCHLIST_ORDER } from "./watchlistOrder";
import { getDropped, getFacts, getNextEpisodes, type ShowFacts } from "./facts";
import { isComplete, statusOf, toHours, type Progress, type Status } from "./progress";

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

function toDay(date: Date): Day;
function toDay(date: Date | null): Day | null;
function toDay(date: Date | null) {
  return date && date.toISOString().slice(0, 10);
}

export type DiaryEntry = Entry & {
  title: string; // of the show
  detail: string | null; // which season or episode
  href: string;
  rewatch: boolean;
  about: string; // which of the items below
  poster: string | null;
  color: Color; // of the show
};
// What the form needs to know about a show, season or episode.
export type DiaryItem = {
  item: CatalogItem;
  viewings: Dated[]; // the dated ones, for telling rewatches
  firstAired: Day | null;
  aired: number; // how many episodes
  unwatched: boolean; // there's something left to mark as watched
};
export type Entries = { entries: DiaryEntry[]; items: Record<string, DiaryItem> };
export type Diary = {
  owner: string; // whose this is, as in Activity
  month: Month; // the one shown
  entries: DiaryEntry[]; // with a date in that month
  undated: DiaryEntry[];
  items: Record<string, DiaryItem>;
  earlier: Month | null; // the nearest months with entries
  later: Month | null;
  page: number; // of the undated ones
  pages: number;
  isEmpty: boolean; // nothing was ever logged
};

const DIARY_PAGE = 50; // undated entries, or those found

// Which entries there are, and what decides their place: see orderEntries.
const FILED = { id: true, isViewing: true, finishedOn: true, isRewatch: true, showId: true, seasonId: true, episodeId: true } as const;
const toFiled = ({ id, isViewing, finishedOn, isRewatch: saidRewatch, showId, seasonId, episodeId }: Prisma.WatchLogGetPayload<{ select: typeof FILED }>) => ({
  id, isViewing, finishedOn: toDay(finishedOn), saidRewatch, about: `${showId} ${seasonId} ${episodeId}`, showId, seasonId, episodeId,
});
type FiledEntry = ReturnType<typeof toFiled>;

// One month of everything they logged, and the entries without a date. An
// entry's place, and whether it's a rewatch, depends on the others, so those few
// facts are read for all of them, and the rest only for what's shown.
export async function getMyDiary({ month, page: wanted = 1 }: { month?: Month; page?: number } = {}): Promise<Diary> {
  const user = await requireUser("/diary");
  const all = (await prisma.watchLog.findMany({ where: { userId: user.id }, select: FILED })).map(toFiled);
  const ordered = orderEntries(all, (entry) => entry.about);
  const shownMonth = month ?? toDay(new Date()).slice(0, 7);
  const undated = ordered.filter((entry) => entry.finishedOn === null);
  const months = [...new Set(ordered.flatMap((entry) => entry.finishedOn?.slice(0, 7) ?? []))]; // the latest first
  const { page, pages, from } = pageAt(undated.length, wanted);
  const { entries, items } = await readEntries(user.id, all, [
    ...undated.slice(from, from + DIARY_PAGE),
    ...ordered.filter((entry) => entry.finishedOn?.startsWith(shownMonth)),
  ]);
  return {
    owner: user.id,
    month: shownMonth,
    entries: entries.filter((entry) => entry.finishedOn !== null),
    undated: entries.filter((entry) => entry.finishedOn === null),
    items,
    earlier: months.find((other) => other < shownMonth) ?? null,
    later: months.findLast((other) => other > shownMonth) ?? null,
    page,
    pages,
    isEmpty: all.length === 0,
  };
}

export type FoundInDiary = Entries & {
  owner: string;
  count: number; // on all pages
  isClosest: boolean; // see findEntries
  deep: number[]; // whose review has what was searched for further down
  page: number;
  pages: number;
  isEmpty: boolean;
};

// Searches everything they logged, whatever the month: the latest first, and then those
// without a date, in the same order as in the Diary.
export async function searchMyDiary({ query, only }: Pick<DiarySearch, "query" | "only">, wanted = 1): Promise<FoundInDiary> {
  const user = await requireUser("/diary");
  const withText = query !== "";
  const [logs, rows] = await Promise.all([
    prisma.watchLog.findMany({ where: { userId: user.id }, select: FILED }),
    // What entries are about, in one go. Reviews can be long: only if they're searched.
    prisma.$queryRaw<{
      id: number; rated: boolean; reviewed: boolean; review: string | null; seasonNumber: number | null; episodeNumber: number | null; episodeTitle: string | null;
      showId: number; title: string; externalId: string | null;
    }[]>`
      SELECT w.id, w.rating IS NOT NULL AS rated, w.review IS NOT NULL AS reviewed, CASE WHEN ${withText}::boolean THEN w.review END AS review,
        se."seasonNumber", e."episodeNumber", e.title AS "episodeTitle", s.id AS "showId", s.title, s."externalId"
      FROM "WatchLog" w
      LEFT JOIN "Episode" e ON e.id = w."episodeId"
      LEFT JOIN "Season" se ON se.id = COALESCE(w."seasonId", e."seasonId")
      JOIN "Show" s ON s.id = COALESCE(w."showId", se."showId")
      WHERE w."userId" = ${user.id}`,
  ]);
  const all = logs.map(toFiled);
  const sameItem = Map.groupBy(all, (entry) => entry.about);
  const facts = new Map(rows.map((row) => [row.id, row]));
  const found = withText
    ? findEntries(rows.map(({ showId, title, externalId, ...row }) => ({ ...row, show: { id: showId, title, externalId } })), query)
    : null;
  const fits = {
    rated: ({ id }: FiledEntry) => facts.get(id)!.rated,
    reviewed: ({ id }: FiledEntry) => facts.get(id)!.reviewed,
    rewatches: (entry: FiledEntry) => isRewatch(entry, sameItem.get(entry.about)!),
    undated: ({ finishedOn }: FiledEntry) => finishedOn === null,
  };
  const ordered = orderEntries(all, (entry) => entry.about).filter((entry) => facts.has(entry.id) && (!found || found.ids.has(entry.id)) && only.every((option) => fits[option](entry)));
  const matching = [...ordered.filter(({ finishedOn }) => finishedOn !== null), ...ordered.filter(({ finishedOn }) => finishedOn === null)];
  const { page, pages, from } = pageAt(matching.length, wanted);
  const shown = matching.slice(from, from + DIARY_PAGE);
  return {
    owner: user.id,
    ...(await readEntries(user.id, all, shown)),
    count: matching.length,
    isClosest: found?.isClosest ?? false,
    deep: shown.filter(({ id }) => found?.deep.has(id)).map(({ id }) => id),
    page,
    pages,
    isEmpty: all.length === 0,
  };
}

// Anything that isn't a page there is becomes the nearest one.
function pageAt(count: number, wanted: number) {
  const pages = Math.max(1, Math.ceil(count / DIARY_PAGE));
  const page = Number.isInteger(wanted) ? Math.min(pages, Math.max(1, wanted)) : 1;
  return { page, pages, from: (page - 1) * DIARY_PAGE };
}

// The Diary page: a month of it, or what was searched for.
export async function getMyDiaryPage(search: DiarySearch, { month, page }: { month?: Month; page: number }) {
  return isSearching(search)
    ? { found: await searchMyDiary(search, page), diary: null }
    : { found: null, diary: await getMyDiary({ month, page }) };
}

// Everything they logged about a show, its seasons and its episodes, for its page. Or
// about one of its seasons with the episodes, or about one episode.
export async function getMyShowEntries(showId: number, { seasonId, episodeId }: { seasonId?: number; episodeId?: number } = {}): Promise<Entries> {
  const user = await getCurrentUser();
  if (!user) return { entries: [], items: {} };
  const about = episodeId !== undefined
    ? { episodeId }
    : seasonId !== undefined
      ? { OR: [{ seasonId }, { episode: { seasonId } }] }
      : { OR: [{ showId }, { season: { showId } }, { episode: { season: { showId } } }] };
  const all = (await prisma.watchLog.findMany({ where: { userId: user.id, ...about }, select: FILED })).map(toFiled);
  return readEntries(user.id, all, orderEntries(all, (entry) => entry.about));
}

// Reads the `shown` entries, and what the form needs to know about their items.
// `all` has at least every entry about those items.
async function readEntries(userId: string, all: FiledEntry[], shown: FiledEntry[]): Promise<Entries> {
  const sameItem = Map.groupBy(all, (entry) => entry.about);

  const show = { select: { id: true, title: true, premiereDate: true, country: true, posterUrl: true, externalId: true } } as const;
  const season = { select: { id: true, seasonNumber: true, removedAt: true, show } } as const;
  const idsOf = (key: "showId" | "seasonId" | "episodeId") => [...new Set(shown.flatMap((entry) => entry[key] ?? []))];
  const [logs, episodes] = await Promise.all([
    prisma.watchLog.findMany({
      where: { userId: userId, id: { in: shown.map((entry) => entry.id) } },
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
        episodeWatches: { where: { userId: userId }, select: { episodeId: true } },
      },
    }),
  ]);
  const listings = await getListings([...new Set(episodes.map((episode) => episode.season.showId))]);
  const details = new Map(logs.map((log) => [log.id, log]));
  const names = await tellApart(logs.flatMap((log) => log.show ?? log.season?.show ?? log.episode?.season.show ?? []));
  const items: Entries["items"] = {};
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
        // An episode without an air date can be marked too.
        unwatched: episodeId !== null ? !its.some(isMarked) : aired.length > 0 && !isComplete({ aired: aired.length, watched: aired.filter(isMarked).length }),
      };
    }
    // The entry itself and its version come from the same reading, so editing
    // can't overwrite a change made in between.
    const its = log.show ?? log.season?.show ?? log.episode?.season.show;
    return [{
      ...toEntry(log), title: names.get(item.showId)!, detail, href, rewatch: isRewatch(filedEntry, same), about,
      poster: posterOf(its?.posterUrl ?? null), color: lookOf(its?.externalId ?? null).color,
    }];
  });
  return { entries, items };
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

// What to call each show, by ID, among all those in the catalog: see namesOf.
type Named = { id: number; title: string; premiereDate: Date | null; country: string | null };
async function tellApart(shows: Named[]) {
  const all = await prisma.show.findMany({ where: { title: { in: shows.map((show) => show.title) } }, select: { title: true, premiereDate: true } });
  return namesOf(shows, all);
}

export type LibraryShow = {
  id: number; title: string; posterUrl: string | null; glowUrl: string | null; wide: string | null; color: Color; href: string; progress: Progress; gaps: boolean;
  status: Status | null; // null if they only logged or rated it
  rating: string | null; // their latest one of the whole show
  minutes: number; // the runtimes of what they've watched, as far as known; once each
};

// The shows they have marked or logged, or part of them.
async function readLibraryIds(userId: string) {
  // From their own rows to the shows: asking of every show in the catalog whether it's
  // one of theirs takes much longer. Marks of episodes that are no longer listed are
  // kept, but don't count: there would be no way to remove such a show from the Library.
  const mine = await prisma.$queryRaw<{ showId: number }[]>`
    SELECT "showId" FROM "WatchLog" WHERE "userId" = ${userId} AND "showId" IS NOT NULL
    UNION SELECT se."showId" FROM "WatchLog" w JOIN "Season" se ON se.id = w."seasonId" WHERE w."userId" = ${userId}
    UNION SELECT se."showId" FROM "Season" se WHERE se.id IN (
      SELECT e."seasonId" FROM "WatchLog" w JOIN "Episode" e ON e.id = w."episodeId" WHERE w."userId" = ${userId}
      UNION SELECT e."seasonId" FROM "EpisodeWatch" w JOIN "Episode" e ON e.id = w."episodeId" AND e."removedAt" IS NULL WHERE w."userId" = ${userId}
    )`;
  // (One they dropped stays, even if they unmarked all of it: it has to be somewhere.)
  const dropped = await getDropped(userId);
  return { ids: [...new Set([...mine.map(({ showId }) => showId), ...dropped])], dropped };
}

// Which shows of their Library a search finds, also by other names and in other languages,
// as in the catalog. Null for visitors.
export async function findInMyLibrary(query: string): Promise<{ ids: number[]; isClosest: boolean } | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  const { ids } = await readLibraryIds(user.id);
  const shows = await prisma.show.findMany({
    where: { id: { in: ids } },
    orderBy: [{ title: "asc" }, { id: "asc" }],
    select: { id: true, title: true, externalId: true, premiereDate: true, country: true },
  });
  const names = await tellApart(shows); // as the Library calls them
  const { results, isClosest } = searchShows(shows.map((show) => ({ ...show, title: names.get(show.id)!, description: null })), query);
  return { ids: results.map(({ show }) => show.id), isClosest: isClosest && results.length > 0 };
}

// Every show in their Library, and how far they are.
export async function getMyLibrary(): Promise<LibraryShow[]> {
  const user = await requireUser("/library");
  const { ids, dropped } = await readLibraryIds(user.id);
  const shows = await prisma.show.findMany({
    where: { id: { in: ids } },
    orderBy: [{ title: "asc" }, { id: "asc" }],
    select: {
      id: true, title: true, posterUrl: true, premiereDate: true, country: true, externalId: true,
      watchLogs: { where: { userId: user.id, rating: { not: null } }, select: ENTRY },
    },
  });
  // Counted in the database: large collections have tens of thousands of episodes. The
  // same ones count as on the show's own page (see progressOf).
  const [names, facts] = await Promise.all([tellApart(shows), getFacts(user.id, shows.map(({ id }) => id))]);
  return shows.map(({ id, posterUrl, externalId, watchLogs }) => {
    const its = facts.get(id); // none if it has no episodes
    const progress = { aired: its?.aired ?? 0, watched: its?.watched ?? 0 };
    return {
      id, title: names.get(id)!, ...postersOf(posterUrl), ...lookOf(externalId), href: showPath(id),
      progress,
      status: statusOf(progress, dropped.has(id)),
      gaps: its?.gaps ?? false,
      rating: latestRating(watchLogs.map(toEntry)),
      minutes: its?.minutesWatched ?? 0,
    };
  });
}

export type WatchlistShow = {
  id: number; title: string; posterUrl: string | null; glowUrl: string | null; wide: string | null; color: Color; href: string; addedAt: string; position: number | null;
  years: string | null;
  genres: string[];
  description: string | null;
  progress: Progress;
  dropped: boolean;
  minutesLeft: number | null; // of what's out and unwatched; null if a runtime isn't known
  next: NextEpisode | null; // null if there's nothing out that they haven't watched
};
export type Watchlist = { owner: string; shows: WatchlistShow[] }; // whose this is, as in Activity

// Every show they saved: in their own order, or the latest first.
export async function getMyWatchlist(): Promise<Watchlist> {
  const user = await requireUser("/watchlist");
  const items = await prisma.watchlistItem.findMany({
    where: { userId: user.id },
    orderBy: WATCHLIST_ORDER,
    select: { addedAt: true, position: true, show: { select: SHOWN } },
  });
  const shows = items.map(({ show }) => show);
  const ids = shows.map((show) => show.id);
  const [names, facts, next, dropped] = await Promise.all([tellApart(shows), getFacts(user.id, ids), readNext(user.id, ids), getDropped(user.id, ids)]);
  return {
    owner: user.id,
    shows: items.map(({ show, addedAt, position }) => {
      const its = facts.get(show.id);
      return {
        ...toShown(show, names),
        addedAt: addedAt.toISOString(),
        position,
        progress: { aired: its?.aired ?? 0, watched: its?.watched ?? 0 },
        dropped: dropped.has(show.id),
        minutesLeft: its && its.unknownLeft === 0 ? its.minutesLeft : null,
        next: next.get(show.id) ?? null,
      };
    }),
  };
}

// What Home and the Watchlist show of a show.
const SHOWN = {
  id: true, title: true, posterUrl: true, premiereDate: true, endDate: true, status: true, country: true, externalId: true, description: true,
  genres: { select: { genre: { select: { name: true } } } },
} as const;
const toShown = (show: Prisma.ShowGetPayload<{ select: typeof SHOWN }>, names: Map<number, string>) => ({
  id: show.id,
  title: names.get(show.id)!,
  ...postersOf(show.posterUrl),
  ...lookOf(show.externalId),
  href: showPath(show.id),
  years: formatYears(show.premiereDate, show.endDate, show.status),
  genres: show.genres.map((link) => link.genre.name).sort(),
  description: summarize(show.description, 400) ?? null,
});

export type NextEpisode = { id: number; seasonNumber: number; episodeNumber: number; code: string; title: string };

async function readNext(userId: string, showIds: number[]): Promise<Map<number, NextEpisode>> {
  const next = await getNextEpisodes(userId, showIds);
  const episodes = await prisma.episode.findMany({
    where: { id: { in: [...next.values()] } },
    select: { id: true, episodeNumber: true, title: true, season: { select: { showId: true, seasonNumber: true } } },
  });
  return new Map(episodes.map(({ id, episodeNumber, title, season: { showId, seasonNumber } }) => [
    showId,
    { id, seasonNumber, episodeNumber, code: episodeCode(seasonNumber, episodeNumber), title: episodeTitle(title, episodeNumber) },
  ]));
}

// A show in progress: the next episode, and how far they are in its season.
export type InProgress = Pick<WatchlistShow, "id" | "title" | "posterUrl" | "glowUrl" | "wide" | "color" | "href"> & {
  next: NextEpisode & { description: string | null; runtime: string | null; imageUrl: string | null };
  season: { name: string; watched: boolean[]; at: number; left: number; more: boolean }; // `left` are out; `more` are still to come
  isLast: boolean; // it's all that's left of what's out
  isAll: boolean; // and nothing more is coming, as far as is known
};
export type Home = {
  owner: string;
  watching: InProgress[]; // the one they watched last comes first
  saved: { id: number; title: string; posterUrl: string | null; href: string; hours: number | null }[]; // and not started
  recent: DiaryEntry[]; // the latest with a date
};

const IN_PROGRESS = 12; // Home shows fewer, but keeps its places while episodes are ticked off

// The shows they have started: the one they watched last, or took up again, comes first.
async function readStarted(userId: string): Promise<number[]> {
  const rows = await prisma.$queryRaw<{ showId: number }[]>`
    SELECT se."showId" FROM "EpisodeWatch" w
    JOIN "Episode" e ON e.id = w."episodeId" AND e."removedAt" IS NULL
    JOIN "Season" se ON se.id = e."seasonId" AND se."removedAt" IS NULL
    LEFT JOIN "DroppedShow" d ON d."userId" = w."userId" AND d."showId" = se."showId"
    WHERE w."userId" = ${userId}
    GROUP BY se."showId" ORDER BY GREATEST(MAX(w."createdAt"), MAX(d."resumedAt")) DESC, se."showId"`;
  return rows.map(({ showId }) => showId);
}

export async function getMyHome(): Promise<Home> {
  const user = await requireUser("/");
  const [allStarted, dropped, logged] = await Promise.all([
    readStarted(user.id),
    getDropped(user.id),
    prisma.watchLog.findMany({ where: { userId: user.id }, select: FILED }),
  ]);
  const startedIds = allStarted.filter((id) => !dropped.has(id));
  // Of large collections, most are finished: go through them until there are enough.
  const next = new Map<number, number>();
  for (let from = 0, count = 3 * IN_PROGRESS; from < startedIds.length && next.size < IN_PROGRESS; from += count, count *= 4) {
    (await getNextEpisodes(user.id, startedIds.slice(from, from + count))).forEach((episodeId, showId) => next.set(showId, episodeId));
  }
  const showIds = startedIds.filter((id) => next.has(id)).slice(0, IN_PROGRESS);

  const all = logged.map(toFiled);
  const latest = orderEntries(all, (entry) => entry.about).filter((entry) => entry.finishedOn !== null).slice(0, 3);
  const [shows, facts, episodes, waiting, { entries: recent }] = await Promise.all([
    prisma.show.findMany({ where: { id: { in: showIds } }, select: SHOWN }),
    getFacts(user.id, showIds),
    prisma.episode.findMany({
      where: { id: { in: showIds.map((id) => next.get(id)!) } },
      select: {
        id: true, episodeNumber: true, title: true, description: true, runtimeMinutes: true, imageUrl: true,
        season: {
          select: {
            showId: true, seasonNumber: true,
            episodes: {
              where: { removedAt: null }, orderBy: { episodeNumber: "asc" },
              select: { id: true, airDate: true, episodeWatches: { where: { userId: user.id }, select: { episodeId: true } } },
            },
          },
        },
      },
    }),
    readWaiting(user.id, [...new Set([...allStarted, ...dropped])]),
    readEntries(user.id, all, latest),
  ]);
  const [names, listings] = await Promise.all([tellApart(shows), getListings(showIds)]);

  const watching = showIds.flatMap((showId): InProgress[] => {
    const show = shows.find(({ id }) => id === showId);
    const episode = episodes.find(({ season }) => season.showId === showId);
    const its = facts.get(showId);
    if (!show || !episode || !its) return []; // the catalog changed just now
    const { seasonNumber, episodes: inSeason } = episode.season;
    const unwatched = inSeason.filter(({ episodeWatches }) => episodeWatches.length === 0);
    const out = unwatched.filter((other) => isOut(other, seasonNumber, listings.get(showId)!));
    const isLast = its.aired - its.watched === 1;
    const { id, title, posterUrl, glowUrl, wide, color, href } = toShown(show, names);
    return [{
      id, title, posterUrl, glowUrl, wide, color, href,
      next: {
        id: episode.id, seasonNumber, episodeNumber: episode.episodeNumber,
        code: episodeCode(seasonNumber, episode.episodeNumber),
        title: episodeTitle(episode.title, episode.episodeNumber),
        description: episode.description,
        runtime: formatRuntime(episode.runtimeMinutes),
        imageUrl: enlarged(episode.imageUrl),
      },
      season: {
        name: seasonLabel(seasonNumber),
        watched: inSeason.map(({ episodeWatches }) => episodeWatches.length > 0),
        at: inSeason.findIndex(({ id }) => id === episode.id),
        left: out.length,
        more: out.length < unwatched.length,
      },
      isLast,
      isAll: isLast && show.status === "Ended" && its.aired === its.episodes,
    }];
  });
  return { owner: user.id, watching, saved: waiting, recent };
}

// The first shows on the Watchlist that they haven't started.
async function readWaiting(userId: string, startedIds: number[]): Promise<Home["saved"]> {
  const items = await prisma.watchlistItem.findMany({
    where: { userId, showId: { notIn: startedIds } },
    orderBy: WATCHLIST_ORDER,
    take: 4,
    select: { show: { select: { id: true, title: true, posterUrl: true, premiereDate: true, country: true } } },
  });
  const shows = items.map((item) => item.show);
  const [names, facts] = await Promise.all([tellApart(shows), getFacts(userId, shows.map(({ id }) => id))]);
  return shows.map(({ id, posterUrl }) => {
    const its = facts.get(id);
    const known = its && its.aired > 0 && its.unknownLeft === 0;
    return { id, title: names.get(id)!, posterUrl: posterOf(posterUrl), href: showPath(id), hours: known ? toHours(its.minutesLeft) : null };
  });
}

// How far they are in these shows, for the list of shows and the search. None for
// visitors, or if it can't be loaded: nothing on those pages depends on it.
export async function loadMyFacts(showIds: number[]): Promise<Map<number, ShowFacts>> {
  const user = await loadCurrentUser("/shows");
  return getFacts(user.ok && user.data ? user.data.id : null, showIds);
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
      show?: { watchlisted: boolean; interest: Interest | null; dropped: boolean }; // only for a show itself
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
      Promise.all([prisma.watchlistItem.findUnique(ofShow), prisma.showInterest.findUnique(ofShow), getDropped(user.id, [showId])]),
  ]);
  return {
    signedIn: true,
    owner: user.id,
    watched: marks.map(({ episode }) => episodeKey(episode.season.seasonNumber, episode.episodeNumber)),
    entries: orderEntries(entries.map(toEntry), () => ""), // all about the same item
    ...(show && { show: { watchlisted: show[0] !== null, interest: show[1]?.interest ?? null, dropped: show[2].has(showId) } }),
  };
}

// If this fails, the rest of the page still works.
export const loadMyActivity = (item: CatalogItem) =>
  loadForPage(() => getMyActivity(item), { where: "your activity", doing: "loading someone's own activity", ...item });

// The episode of a show that's up next, as an EpisodeItem key.
export async function getMyNext(showId: number): Promise<string | null> {
  const user = await getCurrentUser();
  const next = user && (await readNext(user.id, [showId])).get(showId);
  return next ? episodeKey(next.seasonNumber, next.episodeNumber) : null;
}

// What the page of a season or episode shows of whoever is signed in.
export async function loadMine(item: CatalogItem & { rowId: number }) {
  const { showId, episodeNumber, rowId } = item;
  const [activity, entries, next] = await Promise.all([
    loadMyActivity(item),
    loadForPage(() => getMyShowEntries(showId, episodeNumber === undefined ? { seasonId: rowId } : { episodeId: rowId }), { where: "your activity", doing: "loading someone's entries", ...item }),
    loadForPage(() => getMyNext(showId), { where: "your activity", doing: "loading what's up next", ...item }),
  ]);
  return {
    activity,
    mine: activity.ok && activity.data.signedIn ? activity.data : null, // null for visitors
    entries: entries.ok && entries.data.entries.length > 0 ? entries.data : null,
    next: next.ok ? next.data : null,
  };
}

// What the form for logging something from any page can choose from.
export type LogChoices = { shows: { id: number; title: string }[]; suggested: CatalogItem | null };

// Every show, and the episode they are probably about to log: the next one of the
// show they watched last, leaving out those they dropped. Null for visitors.
export async function getLogChoices(): Promise<LogChoices | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  const [shows, started, dropped] = await Promise.all([
    prisma.show.findMany({ select: { id: true, title: true, premiereDate: true, country: true } }),
    readStarted(user.id),
    getDropped(user.id),
  ]);
  const showId = started.find((id) => !dropped.has(id));
  const next = showId === undefined ? null : (await readNext(user.id, [showId])).get(showId);
  const names = namesOf(shows, shows);
  return {
    shows: sortByTitle(shows).map(({ id }) => ({ id, title: names.get(id)! })),
    suggested: showId === undefined ? null : next ? { showId, seasonNumber: next.seasonNumber, episodeNumber: next.episodeNumber } : { showId },
  };
}

// What the form needs to know about an item: as DiaryItem, for one that may not
// have been logged yet.
export type LogItem = Pick<DiaryItem, "viewings" | "firstAired" | "aired" | "unwatched"> & { isAvailable: boolean };
export type LogShow = LogItem & {
  id: number;
  title: string;
  posterUrl: string | null;
  color: Color;
  seasons: { id: number; seasonNumber: number; name: string }[];
  season: (LogItem & { seasonNumber: number; episodes: (LogItem & { id: number; episodeNumber: number; title: string })[] }) | null;
};

// One show, and one of its seasons with the episodes. Null for visitors, and
// undefined if there's no such show.
export async function getLogShow(showId: number, seasonNumber: number | null): Promise<LogShow | null | undefined> {
  const user = await getCurrentUser();
  if (!user) return null;
  const show = await prisma.show.findUnique({
    where: { id: showId },
    select: {
      id: true, title: true, posterUrl: true, premiereDate: true, country: true, externalId: true, status: true,
      seasons: {
        where: { removedAt: null, episodes: { some: { removedAt: null } } },
        orderBy: { seasonNumber: "asc" },
        select: {
          id: true, seasonNumber: true,
          episodes: {
            where: { removedAt: null }, orderBy: { episodeNumber: "asc" },
            select: { id: true, episodeNumber: true, title: true, airDate: true, episodeWatches: { where: { userId: user.id }, select: { episodeId: true } } },
          },
        },
      },
    },
  });
  if (!show) return undefined;
  const chosen = show.seasons.find((season) => season.seasonNumber === seasonNumber);
  const logs = await prisma.watchLog.findMany({
    where: { userId: user.id, isViewing: true, finishedOn: { not: null }, OR: [{ showId }, ...(chosen ? [{ seasonId: chosen.id }, { episode: { seasonId: chosen.id } }] : [])] },
    select: { id: true, finishedOn: true, showId: true, seasonId: true, episodeId: true },
  });
  const listing = listingOf(show.status, show.seasons);
  type Row = (typeof show.seasons)[number]["episodes"][number];
  const about = (episodes: { row: Row; seasonNumber: number }[], isAbout: (log: (typeof logs)[number]) => boolean, single = false): LogItem => {
    const out = episodes.filter(({ row, seasonNumber }) => isOut(row, seasonNumber, listing));
    const watched = (single ? episodes : out).filter(({ row }) => row.episodeWatches.length > 0).length;
    return {
      viewings: logs.filter(isAbout).map(({ id, finishedOn }) => ({ id, finishedOn: toDay(finishedOn) })),
      firstAired: firstAirDay(episodes.map(({ row, seasonNumber }) => ({ airDay: toDay(row.airDate), isOut: isOut(row, seasonNumber, listing) }))),
      aired: out.length,
      unwatched: single ? watched === 0 : out.length > watched,
      // As in changes.ts: an episode without a date can be logged on its own.
      isAvailable: single ? !isUpcoming(episodes[0].row.airDate) : out.length > 0,
    };
  };
  const rowsOf = (season: (typeof show.seasons)[number]) => season.episodes.map((row) => ({ row, seasonNumber: season.seasonNumber }));
  return {
    id: show.id,
    title: (await tellApart([show])).get(show.id)!,
    posterUrl: posterOf(show.posterUrl),
    color: lookOf(show.externalId).color,
    seasons: show.seasons.map((season) => ({ id: season.id, seasonNumber: season.seasonNumber, name: seasonLabel(season.seasonNumber) })),
    ...about(show.seasons.flatMap(rowsOf), (log) => log.showId === showId),
    season: chosen
      ? {
          seasonNumber: chosen.seasonNumber,
          ...about(rowsOf(chosen), (log) => log.seasonId === chosen.id),
          episodes: rowsOf(chosen).map((episode) => ({
            id: episode.row.id,
            episodeNumber: episode.row.episodeNumber,
            title: episodeTitle(episode.row.title, episode.row.episodeNumber),
            ...about([episode], (log) => log.episodeId === episode.row.id, true),
          })),
        }
      : null,
  };
}
