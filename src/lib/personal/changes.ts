// Changes the signed-in person's own data. The only place that does.
//
// As in queries.ts, nobody can pass in whose data it is: every function asks
// the session, and only touches that person's rows. What the browser sends is
// checked here, since anyone can call the actions with anything (actions.ts).
// Database problems are thrown, for the actions to log and explain.

import "server-only";

import { z } from "zod";
import { Interest, Prisma } from "@/generated/prisma/client";
import { getCurrentUser } from "@/lib/auth/session";
import { firstAirDay, isOut } from "@/lib/catalog/listing";
import { getListings } from "@/lib/catalog/queries";
import prisma from "@/lib/prisma";
import { WATCHLIST_ORDER } from "./watchlistOrder";
import { isDay, rangeFor, todayIn, type Day } from "./days";
import { cleanReview, REVIEW_LENGTH, reviewLength } from "./entry";
import { getDropped, getFacts } from "./facts";
import { moveTo } from "./order";
import { parseRating } from "./rating";

export type Refusal =
  | "signed-out"
  | "not-found"
  | "upcoming"
  | "invalid" // the form checks the same rules, so this shouldn't come up
  | "future"
  | "too-early" // before it aired
  | "gone" // the entry was deleted
  | "not-saved" // on the Watchlist, or not anymore
  | "not-started" // so there's nothing to drop
  | "nothing-left" // to watch, so nothing to drop either
  | "changed"; // the entry was edited somewhere else meanwhile
type Refused = { ok: false; reason: Refusal };
const refuse = (reason: Refusal): Refused => ({ ok: false, reason });

const id = z.number().int().min(1).max(2_147_483_647); // a PostgreSQL integer
const number = id.or(z.literal(0));
// A show, a season (with its number) or an episode (with both numbers), and
// which one the page was showing: see CatalogItem.
const itemRule = z
  .object({ showId: id, seasonNumber: number.optional(), episodeNumber: number.optional(), rowId: id.optional() })
  .refine((item) => item.episodeNumber === undefined || item.seasonNumber !== undefined);
type Item = z.infer<typeof itemRule>;

// The item's episodes, among those still listed. Prisma ignores conditions that
// are undefined, so a show matches all of its episodes, and a season its own.
const episodesOf = ({ showId, seasonNumber, episodeNumber, rowId }: Item) => ({
  id: episodeNumber !== undefined ? rowId : undefined,
  episodeNumber,
  removedAt: null,
  season: { id: episodeNumber === undefined && seasonNumber !== undefined ? rowId : undefined, showId, seasonNumber, removedAt: null },
});

// Episodes this person has no viewings of. A rating or review alone says
// nothing about whether something was watched.
const notLogged = (userId: string) => ({ watchLogs: { none: { userId, isViewing: true } } });

async function findEpisodes(where: Prisma.EpisodeWhereInput): Promise<Found[]> {
  const episodes = await prisma.episode.findMany({
    where,
    select: { id: true, airDate: true, seasonId: true, season: { select: { seasonNumber: true, showId: true } } },
  });
  if (episodes.length === 0) return [];
  const { showId } = episodes[0].season; // they're all from one show
  const listing = (await getListings([showId])).get(showId)!;
  return episodes.map(({ season, ...episode }) => ({ ...episode, isOut: isOut(episode, season.seasonNumber, listing) }));
}

// An episode without a date can be marked on its own. As part of a season it's
// left out if it may still be on its way.
const isAvailable = ({ airDate, isOut }: Found, single: boolean) => isOut || (single && airDate === null);

// Marks an episode, or all aired episodes of a season or show, as watched. No
// dates and no diary entries. `added` lists the episodes that weren't marked
// yet, so that undoing it leaves the others alone.
export async function markWatched(sent: unknown): Promise<{ ok: true; added: number[] } | Refused> {
  const user = await getCurrentUser();
  if (!user) return refuse("signed-out");
  const item = itemRule.safeParse(sent);
  if (!item.success) return refuse("not-found");

  const found = await findEpisodes(episodesOf(item.data));
  if (found.length === 0) return refuse("not-found");
  const single = item.data.episodeNumber !== undefined;
  const episodes = found.filter((episode) => isAvailable(episode, single));
  if (episodes.length === 0) return refuse("upcoming");

  const added = await prisma.episodeWatch.createManyAndReturn({
    data: episodes.map((episode) => ({ userId: user.id, episodeId: episode.id })),
    skipDuplicates: true,
    select: { episodeId: true },
  });
  return { ok: true, added: added.map((mark) => mark.episodeId) };
}

// Marks an episode and everything out before it in the show as watched. Can be
// undone as above.
export async function markWatchedUpTo(sent: unknown): Promise<{ ok: true; added: number[] } | Refused> {
  const user = await getCurrentUser();
  if (!user) return refuse("signed-out");
  const item = itemRule.safeParse(sent);
  if (!item.success || item.data.episodeNumber === undefined) return refuse("not-found");
  const { showId, seasonNumber, episodeNumber } = item.data;

  const [last] = await findEpisodes(episodesOf(item.data));
  if (!last) return refuse("not-found");
  if (!isAvailable(last, true)) return refuse("upcoming");
  const before = await findEpisodes({
    removedAt: null,
    season: { showId, removedAt: null },
    OR: [{ season: { seasonNumber: { lt: seasonNumber } } }, { episodeNumber: { lt: episodeNumber }, season: { seasonNumber } }],
  });
  const added = await prisma.episodeWatch.createManyAndReturn({
    ...marksFor(user.id, [...before.filter((episode) => episode.isOut), last]),
    select: { episodeId: true },
  });
  return { ok: true, added: added.map((mark) => mark.episodeId) };
}

// Removes the marks of an episode, or of a whole season or show. Episodes with
// viewings of their own stay marked: `kept` says how many. Entries are never
// deleted here.
export async function unmarkWatched(sent: unknown): Promise<{ ok: true; kept: number } | Refused> {
  const user = await getCurrentUser();
  if (!user) return refuse("signed-out");
  const item = itemRule.safeParse(sent);
  if (!item.success) return refuse("not-found");

  const episode = episodesOf(item.data);
  await prisma.episodeWatch.deleteMany({
    where: { userId: user.id, episode: { ...episode, ...notLogged(user.id) } },
  });
  return { ok: true, kept: await prisma.episodeWatch.count({ where: { userId: user.id, episode } }) };
}

// Takes back a markWatched, given what it added.
export async function undoMarkWatched(sent: unknown): Promise<{ ok: true } | Refused> {
  const user = await getCurrentUser();
  if (!user) return refuse("signed-out");
  const added = z.array(id).max(20_000).safeParse(sent);
  if (!added.success) return refuse("not-found");

  await prisma.episodeWatch.deleteMany({
    where: { userId: user.id, episodeId: { in: added.data }, episode: notLogged(user.id) },
  });
  return { ok: true };
}

// What the form sends. `markWatched` is the choice to mark the item as watched
// as well, where the entry itself doesn't.
const contentRule = z
  .object({
    isViewing: z.boolean(),
    finishedOn: z.string().refine(isDay).nullable(),
    isRewatch: z.boolean(),
    markWatched: z.boolean(),
    rating: z.string(),
    review: z.string(),
    timeZone: z.string().max(100),
  })
  .transform(({ isViewing, finishedOn, isRewatch, markWatched, rating: typed, review: written, timeZone }, context) => {
    const rating = parseRating(typed);
    const review = cleanReview(written);
    // Only a viewing has a date, and only a viewing can be without a rating and review.
    const makesSense = isViewing || (finishedOn === null && ((rating.ok && rating.rating !== null) || review !== null));
    if (!rating.ok || !makesSense || reviewLength(review ?? "") > REVIEW_LENGTH) {
      context.addIssue({ code: "custom" });
      return z.NEVER;
    }
    return {
      finishedOn,
      markWatched,
      today: todayIn(timeZone), // where the person is, which can be a day ahead of the server
      data: {
        isViewing,
        finishedOn: finishedOn === null ? null : new Date(finishedOn),
        isRewatch: isRewatch && isViewing,
        rating: rating.rating, // as text, so that no digit is lost
        review,
      },
    };
  });
type Content = z.infer<typeof contentRule>;
type Found = { id: number; seasonId: number; airDate: Date | null; isOut: boolean };

const dayOf = (date: Date | null): Day | null => date && date.toISOString().slice(0, 10);

// Whether it can have been finished that day: not in the future, and not before
// it first aired, if that's known.
function dateProblem({ finishedOn, today }: Content, episodes: Found[]): Refused | null {
  if (finishedOn === null) return null;
  const { earliest } = rangeFor([firstAirDay(episodes.map(({ airDate, isOut }) => ({ airDay: dayOf(airDate), isOut })))], today);
  if (finishedOn > today) return refuse("future");
  return earliest !== null && finishedOn < earliest ? refuse("too-early") : null;
}

// The episodes that become watched with an entry. They get no dates or entries.
// - An episode: with a viewing, or if asked for.
// - A season or show: those that had aired by the day it was finished, and those
//   that are out with no known date. If they didn't say when they finished,
//   there's no telling which, so all that are out if asked for, or none.
function episodesToMark(episodes: Found[], single: boolean, { data, markWatched }: Content) {
  if (single) return data.isViewing || markWatched ? episodes : [];
  const { finishedOn } = data;
  if (finishedOn === null && !markWatched) return [];
  return episodes.filter(({ airDate, isOut }) => isOut && (finishedOn === null || airDate === null || airDate <= finishedOn));
}

const marksFor = (userId: string, episodes: Found[]) => ({
  data: episodes.map((episode) => ({ userId, episodeId: episode.id })),
  skipDuplicates: true,
});

// Adds an entry: a viewing, or just a rating and/or review. Always a new one,
// so earlier ones stay as they were. Only sending the same form again (its
// `requestId`), after an answer got lost, saves over what it had saved.
export async function addEntry(sent: unknown): Promise<{ ok: true } | Refused> {
  const user = await getCurrentUser();
  if (!user) return refuse("signed-out");
  const form = z.object({ item: itemRule, requestId: z.uuid(), content: contentRule }).safeParse(sent);
  if (!form.success) return refuse("invalid");
  const { item, requestId, content } = form.data;

  const found = await findEpisodes(episodesOf(item));
  if (found.length === 0) return refuse("not-found");
  const single = item.episodeNumber !== undefined;
  if (!found.some((episode) => isAvailable(episode, single))) return refuse("upcoming");
  const problem = dateProblem(content, found);
  if (problem) return problem;

  const about = single
    ? ({ scope: "EPISODE", episodeId: found[0].id } as const)
    : item.seasonNumber !== undefined
      ? ({ scope: "SEASON", seasonId: found[0].seasonId } as const)
      : ({ scope: "SHOW", showId: item.showId } as const);
  await prisma.$transaction([
    prisma.watchLog.upsert({
      where: { userId_requestId: { userId: user.id, requestId } },
      create: { userId: user.id, requestId, ...about, ...content.data },
      update: content.data,
    }),
    prisma.episodeWatch.createMany(marksFor(user.id, episodesToMark(found, single, content))),
  ]);
  return { ok: true };
}

// Changes one entry. `version` is the one that was on screen: if the entry has
// been edited since, nothing is overwritten.
export async function editEntry(sent: unknown): Promise<{ ok: true } | Refused> {
  const user = await getCurrentUser();
  if (!user) return refuse("signed-out");
  const form = z.object({ id, version: z.iso.datetime(), content: contentRule }).safeParse(sent);
  if (!form.success) return refuse("invalid");
  const { version, content } = form.data;
  const mine = { id: form.data.id, userId: user.id };

  const entry = await prisma.watchLog.findFirst({
    where: mine,
    select: { finishedOn: true, showId: true, seasonId: true, episodeId: true },
  });
  if (!entry) return refuse("gone");
  const single = entry.episodeId !== null;
  const episodes = await findEpisodes(
    single ? { id: entry.episodeId! } : { removedAt: null, ...(entry.seasonId !== null ? { seasonId: entry.seasonId } : { season: { showId: entry.showId! } }) },
  );
  // A date that stays the same is fine, even if the catalog's dates changed
  // since. Nor does it bring back marks that were removed; a new one can mean
  // more episodes.
  const sameDate = content.finishedOn !== null && content.finishedOn === dayOf(entry.finishedOn);
  const problem = sameDate ? null : dateProblem(content, episodes);
  if (problem) return problem;
  const toMark = sameDate && !single ? [] : episodesToMark(episodes, single, content);

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.watchLog.updateMany({ where: { ...mine, updatedAt: new Date(version) }, data: content.data });
    if (count === 0) return refuse((await tx.watchLog.count({ where: mine })) > 0 ? "changed" : "gone");
    await tx.episodeWatch.createMany(marksFor(user.id, toMark));
    return { ok: true };
  });
}

// Deletes one entry, and nothing else: its episodes stay watched. If it's
// already gone, that's what was asked for.
export async function deleteEntry(sent: unknown): Promise<{ ok: true } | Refused> {
  const user = await getCurrentUser();
  if (!user) return refuse("signed-out");
  const entry = id.safeParse(sent);
  if (!entry.success) return refuse("invalid");
  await prisma.watchLog.deleteMany({ where: { id: entry.data, userId: user.id } });
  return { ok: true };
}

export type WasSaved = { addedAt: string | null; position: number | null };
const showExists = async (showId: number) => (await prisma.show.count({ where: { id: showId } })) > 0;

// Puts a show on their Watchlist, or takes it off. The page says which of the
// two it wants, so asking twice does no harm. Changes nothing else about the show.
//
// Removing gives back when it had been added and where it stood, if it was there. Sending
// that along when saving it again restores the entry. If it has been saved again
// meanwhile, there's still one entry, and the earlier date counts.
export async function setWatchlisted(sent: unknown): Promise<{ ok: true } & WasSaved | Refused> {
  const user = await getCurrentUser();
  if (!user) return refuse("signed-out");
  const wanted = z.object({ showId: id, saved: z.boolean(), addedAt: z.iso.datetime().nullish(), position: id.nullish() }).safeParse(sent);
  if (!wanted.success) return refuse("invalid");
  const { showId, saved } = wanted.data;
  const item = { userId: user.id, showId };

  if (!saved) {
    const removed = await prisma.watchlistItem.delete({ where: { userId_showId: item } }).catch((error) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") return null; // it wasn't there
      throw error;
    });
    return { ok: true, addedAt: removed && removed.addedAt.toISOString(), position: removed && removed.position };
  }
  if (!(await showExists(showId))) return refuse("not-found");
  const now = new Date();
  const before = wanted.data.addedAt ? new Date(wanted.data.addedAt) : now;
  const addedAt = before < now ? before : now;
  const entry = { addedAt, position: wanted.data.position ?? null };
  await prisma.$transaction([
    prisma.watchlistItem.createMany({ data: { ...item, ...entry }, skipDuplicates: true }),
    prisma.watchlistItem.updateMany({ where: { ...item, addedAt: { gt: addedAt } }, data: entry }),
  ]);
  return { ok: true, addedAt: null, position: null };
}

// Puts a show somewhere else on their Watchlist. From the first time on, every show there
// has a position, in the order they were in.
export async function moveOnWatchlist(sent: unknown): Promise<{ ok: true } | Refused> {
  const user = await getCurrentUser();
  if (!user) return refuse("signed-out");
  const wanted = z.object({ showId: id, place: z.union([z.enum(["front", "end"]), z.strictObject({ before: id }), z.strictObject({ after: id })]) }).safeParse(sent);
  if (!wanted.success) return refuse("invalid");
  return prisma.$transaction(async (tx) => {
    // One move at a time, or two at once would mix up their positions.
    await tx.$queryRaw`SELECT 1 FROM "WatchlistItem" WHERE "userId" = ${user.id} ORDER BY "showId" FOR UPDATE`;
    const items = await tx.watchlistItem.findMany({ where: { userId: user.id }, orderBy: WATCHLIST_ORDER, select: { showId: true } });
    const ids = moveTo(items.map(({ showId }) => showId), wanted.data.showId, wanted.data.place);
    if (ids === null) return refuse("not-saved");
    await tx.$executeRaw`
      UPDATE "WatchlistItem" w SET position = o.place
      FROM unnest(${ids}::int[]) WITH ORDINALITY AS o(id, place)
      WHERE w."userId" = ${user.id} AND w."showId" = o.id AND w.position IS DISTINCT FROM o.place`;
    return { ok: true };
  });
}

export type WasDropped = { droppedAt: string; resumedAt: string | null } | null;

// Drops a show, or takes it up again. Changes nothing else: what they watched, logged,
// rated or saved stays as it is, so they go on exactly where they were.
//
// Gives back what was there before. Sending that as `was` instead undoes the change
// without a trace.
export async function setDropped(sent: unknown): Promise<{ ok: true; was: WasDropped } | Refused> {
  const user = await getCurrentUser();
  if (!user) return refuse("signed-out");
  const date = z.iso.datetime().transform((text) => new Date(Math.min(Date.parse(text), Date.now())));
  const wanted = z.union([
    z.strictObject({ showId: id, dropped: z.boolean() }),
    z.strictObject({ showId: id, was: z.object({ droppedAt: date, resumedAt: date.nullable() }).nullable() }),
  ]).safeParse(sent);
  if (!wanted.success) return refuse("invalid");
  const { showId } = wanted.data;
  const item = { userId: user.id, showId };

  if ("was" in wanted.data) {
    const { was } = wanted.data;
    if (was === null) await prisma.droppedShow.deleteMany({ where: item });
    else await prisma.droppedShow.updateMany({ where: item, data: was });
    return { ok: true, was: null };
  }

  const [before, isDropped] = await Promise.all([
    prisma.droppedShow.findUnique({ where: { userId_showId: item } }),
    getDropped(user.id, [showId]).then((dropped) => dropped.has(showId)),
  ]);
  const was = before && { droppedAt: before.droppedAt.toISOString(), resumedAt: before.resumedAt && before.resumedAt.toISOString() };
  // It's so already, e.g. from another tab: the first time counts.
  if (wanted.data.dropped === isDropped) return { ok: true, was };
  if (!wanted.data.dropped) {
    await prisma.droppedShow.updateMany({ where: item, data: { resumedAt: new Date() } });
    return { ok: true, was };
  }
  const { aired, watched } = (await getFacts(user.id, [showId])).get(showId) ?? { aired: 0, watched: 0 };
  if (watched === 0) return refuse((await showExists(showId)) ? "not-started" : "not-found");
  if (watched === aired) return refuse("nothing-left");
  const now = { droppedAt: new Date(), resumedAt: null };
  await prisma.droppedShow.upsert({ where: { userId_showId: item }, create: { ...item, ...now }, update: now });
  return { ok: true, was };
}

// Saves whether a show interests them; null makes it neutral again.
export async function setInterest(sent: unknown): Promise<{ ok: true } | Refused> {
  const user = await getCurrentUser();
  if (!user) return refuse("signed-out");
  const wanted = z.object({ showId: id, interest: z.enum(Interest).nullable() }).safeParse(sent);
  if (!wanted.success) return refuse("invalid");
  const { showId, interest } = wanted.data;
  const item = { userId: user.id, showId };

  if (interest === null) await prisma.showInterest.deleteMany({ where: item });
  else if (await showExists(showId)) await prisma.showInterest.upsert({ where: { userId_showId: item }, create: { ...item, interest }, update: { interest } });
  else return refuse("not-found");
  return { ok: true };
}
