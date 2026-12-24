// Changes the signed-in person's own data. The only place that does.
//
// As in queries.ts, nobody can pass in whose data it is: every function asks
// the session, and only touches that person's rows. What the browser sends is
// checked here, since anyone can call the actions with anything (actions.ts).
// Database problems are thrown, for the actions to log and explain.

import "server-only";

import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { isUpcoming } from "@/lib/catalog/format";
import prisma from "@/lib/prisma";

export type Refusal = "signed-out" | "not-found" | "upcoming";
type Refused = { ok: false; reason: Refusal };
const refuse = (reason: Refusal): Refused => ({ ok: false, reason });

const id = z.number().int().min(1).max(2_147_483_647); // a PostgreSQL integer
const number = id.or(z.literal(0));
// A show, a season (with its number) or an episode (with both numbers).
const itemRule = z
  .object({ showId: id, seasonNumber: number.optional(), episodeNumber: number.optional() })
  .refine((item) => item.episodeNumber === undefined || item.seasonNumber !== undefined);
type Item = z.infer<typeof itemRule>;

// The item's episodes. Prisma ignores conditions that are undefined, so a show
// matches all of its episodes, and a season its own.
const episodesOf = ({ showId, seasonNumber, episodeNumber }: Item) => ({
  episodeNumber,
  season: { showId, seasonNumber },
});

// Marks an episode, or all aired episodes of a season or show, as watched. No
// dates and no diary entries. `added` lists the episodes that weren't marked
// yet, so that undoing it leaves the others alone.
export async function markWatched(sent: unknown): Promise<{ ok: true; added: number[] } | Refused> {
  const user = await getCurrentUser();
  if (!user) return refuse("signed-out");
  const item = itemRule.safeParse(sent);
  if (!item.success) return refuse("not-found");

  const found = await prisma.episode.findMany({ where: episodesOf(item.data), select: { id: true, airDate: true } });
  if (found.length === 0) return refuse("not-found");
  const single = item.data.episodeNumber !== undefined;
  // An old episode whose date is missing can be marked on its own. As part of
  // a season it's left out, because it may just as well be announced.
  const episodes = found.filter(({ airDate }) => !isUpcoming(airDate) && (single || airDate !== null));
  if (episodes.length === 0) return refuse("upcoming");

  const added = await prisma.episodeWatch.createManyAndReturn({
    data: episodes.map((episode) => ({ userId: user.id, episodeId: episode.id })),
    skipDuplicates: true,
    select: { episodeId: true },
  });
  return { ok: true, added: added.map((mark) => mark.episodeId) };
}

// Removes the marks of an episode, or of a whole season or show. Episodes with
// diary entries, ratings or reviews of their own stay marked: `kept` says how
// many. Those entries are never deleted here.
export async function unmarkWatched(sent: unknown): Promise<{ ok: true; kept: number } | Refused> {
  const user = await getCurrentUser();
  if (!user) return refuse("signed-out");
  const item = itemRule.safeParse(sent);
  if (!item.success) return refuse("not-found");

  const episode = episodesOf(item.data);
  await prisma.episodeWatch.deleteMany({
    where: { userId: user.id, episode: { ...episode, watchLogs: { none: { userId: user.id } } } },
  });
  return { ok: true, kept: await prisma.episodeWatch.count({ where: { userId: user.id, episode } }) };
}

// Takes back a markWatched, given what it added.
export async function undoMarkWatched(sent: unknown): Promise<{ ok: true } | Refused> {
  const user = await getCurrentUser();
  if (!user) return refuse("signed-out");
  const added = z.array(id).max(10_000).safeParse(sent);
  if (!added.success) return refuse("not-found");

  await prisma.episodeWatch.deleteMany({
    where: { userId: user.id, episodeId: { in: added.data }, episode: { watchLogs: { none: { userId: user.id } } } },
  });
  return { ok: true };
}
