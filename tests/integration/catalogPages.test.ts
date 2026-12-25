// What the season and episode pages read: by ID, by number, and around gaps.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createTestDatabase } from "./setup";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let prisma: typeof import("../../src/lib/prisma").default;
let queries: typeof import("../../src/lib/catalog/queries");

before(async () => {
  database = await createTestDatabase();
  process.env.DATABASE_URL = database.url;
  ({ default: prisma } = await import("../../src/lib/prisma"));
  queries = await import("../../src/lib/catalog/queries");
});
after(async () => {
  await prisma?.$disconnect();
  await database?.drop();
});

test("an ID finds what was renumbered, a number what has it now, and steps skip what's gone", async () => {
  const episodes = (...titles: string[]) => ({ create: titles.map((title, i) => ({ title, episodeNumber: i + 1 })) });
  const show = await prisma.show.create({
    data: {
      title: "Show",
      seasons: { create: [
        { seasonNumber: 1, episodes: episodes("1a", "1b") }, { seasonNumber: 2 }, // announced
        { seasonNumber: 3, episodes: episodes("3a", "3b") },
        { seasonNumber: 4, removedAt: new Date(), episodes: { create: { title: "gone", episodeNumber: 1, removedAt: new Date() } } },
      ] },
    },
    include: { seasons: { include: { episodes: true }, orderBy: { seasonNumber: "asc" } } },
  });
  const other = await prisma.show.create({ data: { title: "Other" } });
  const [one, , three, gone] = show.seasons;
  const steps = async (season: number, episode: number, id: number | null = null) => {
    const found = await queries.getEpisode(show.id, season, episode, id);
    return found && [found.previous?.episode.title ?? null, found.episode.title, found.next?.episode.title ?? null];
  };
  assert.deepEqual(await steps(1, 1), [null, "1a", "1b"]);
  assert.deepEqual(await steps(1, 2), ["1a", "1b", "3a"]);
  assert.deepEqual(await steps(3, 1), ["1b", "3a", "3b"]);
  assert.deepEqual(await steps(3, 2), ["3a", "3b", null]);
  assert.equal(await steps(2, 1), null);

  // The numbers in an address with an ID may be out of date.
  assert.deepEqual(await steps(9, 9, three.episodes[0].id), ["1b", "3a", "3b"]);
  assert.equal((await queries.getSeason(show.id, 9, one.id))?.seasonNumber, 1);
  assert.equal((await queries.getSeason(show.id, 3, null))?.id, three.id);
  // Nothing from another show, or that's no longer listed.
  assert.equal(await queries.getSeason(other.id, 1, one.id), null);
  assert.equal(await queries.getEpisode(other.id, 1, 1, one.episodes[0].id), null);
  assert.equal(await queries.getSeason(show.id, 4, gone.id), null);
  assert.equal(await steps(4, 1, gone.episodes[0].id), null);
  assert.equal(await queries.getSeasonEpisodes(gone.id), null);
  assert.deepEqual((await queries.getSeasonEpisodes(three.id))?.episodes.map(({ title }) => title), ["3a", "3b"]);
  assert.equal((await queries.getShowEpisodes(show.id)).length, 4);
});
