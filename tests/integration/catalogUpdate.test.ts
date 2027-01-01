// The catalog update on a real database: the awkward things a provider can do,
// and that everyone's history stays with the episode it was about.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { applyUpdate, previewUpdate, type Options } from "../../prisma/scripts/applyUpdate";
import type { Decision } from "../../prisma/scripts/planUpdate";
import type { CatalogShow } from "../../prisma/scripts/tvmaze";
import { createTestDatabase } from "./setup";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let prisma: PrismaClient;

before(async () => {
  database = await createTestDatabase();
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.url }) });
});
after(async () => {
  await prisma?.$disconnect();
  await database?.drop();
});
beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "User", "Show", "Genre" CASCADE');
  await prisma.user.create({ data: { id: "u", email: "u@example.com", displayName: "U" } });
});

type Ep = [id: number, title: string | null, date?: string | null];
// Seasons as lists of episodes, numbered in order.
function makeShow(seasons: { id: number; number?: number; episodes: Ep[] }[], more: Partial<CatalogShow> = {}): CatalogShow {
  return {
    id: 1, name: "Show", language: "English", status: "Running", premiered: "2020-01-01", ended: null, averageRuntime: 60,
    rating: { average: 7 }, genres: ["Drama"], image: null, summary: "<p>About.</p>", specials: [],
    seasons: seasons.map((season, i) => ({
      id: season.id, number: season.number ?? i + 1, name: null, summary: null, image: null, premiereDate: null, endDate: null,
      episodes: season.episodes.map(([id, name, airdate], j) => ({
        id, name, season: season.number ?? i + 1, number: j + 1, type: "regular", airdate: airdate === undefined ? `2020-01-${String(id % 28 + 1).padStart(2, "0")}` : airdate,
        runtime: 60, rating: { average: null }, image: null, summary: null,
      })),
    })),
    ...more,
  } as unknown as CatalogShow;
}
const A: Ep = [11, "Apple"], B: Ep = [12, "Banana"], C: Ep = [13, "Cherry"], D: Ep = [14, "Date"], E: Ep = [15, "Elder"];

async function update(show: CatalogShow, options: Options = {}) {
  const { code } = await previewUpdate(prisma, [show], options);
  return applyUpdate(prisma, [show], code, options);
}
// Marks and reviews an episode, or reviews a season, with a review that names it.
async function mark(title: string) {
  const { id } = await prisma.episode.findFirstOrThrow({ where: { title } });
  await prisma.episodeWatch.create({ data: { userId: "u", episodeId: id } });
  await prisma.watchLog.create({ data: { userId: "u", scope: "EPISODE", episodeId: id, isViewing: true, rating: "4.5", review: title, requestId: randomUUID() } });
}
const reviewSeason = async (externalId: string) => {
  const { id } = await prisma.season.findUniqueOrThrow({ where: { externalId } });
  await prisma.watchLog.create({ data: { userId: "u", scope: "SEASON", seasonId: id, isViewing: true, review: externalId, requestId: randomUUID() } });
};
// "S1E2 Banana", in order: with those no longer listed, and without.
const listed = async () =>
  (await prisma.episode.findMany({ include: { season: true }, orderBy: [{ season: { seasonNumber: "asc" } }, { episodeNumber: "asc" }, { id: "asc" }] }))
    .map((e) => `S${e.season.seasonNumber}E${e.episodeNumber} ${e.title}`);
const current = async () =>
  (await prisma.episode.findMany({ where: { removedAt: null }, include: { season: true }, orderBy: [{ season: { seasonNumber: "asc" } }, { episodeNumber: "asc" }] }))
    .map((e) => `S${e.season.seasonNumber}E${e.episodeNumber} ${e.title}`);
// Every review still sits on the episode it names.
async function historyIntact(count: number) {
  const logs = await prisma.watchLog.findMany({ where: { scope: "EPISODE" }, include: { episode: { include: { episodeWatches: true } } } });
  assert.equal(logs.length, count);
  for (const log of logs) {
    assert.equal(log.episode!.title, log.review);
    assert.equal(log.episode!.episodeWatches.length, 1);
  }
}
const conflictsOf = (result: { conflicts: { problem: string }[] }) => result.conflicts.map(({ problem }) => problem).join("; ");

describe("catalog update", () => {
  test("a new show, and running it again changes nothing", async () => {
    await update(makeShow([{ id: 1, episodes: [A, B] }]));
    assert.deepEqual(await current(), ["S1E1 Apple", "S1E2 Banana"]);
    const before = await prisma.episode.findMany({ orderBy: { id: "asc" } });
    const again = await update(makeShow([{ id: 1, episodes: [A, B] }]));
    assert.equal(again.plans.length + again.conflicts.length, 0);
    assert.deepEqual(await prisma.episode.findMany({ orderBy: { id: "asc" } }), before);
  });

  test("inserted, swapped and moved episodes take their history along", async () => {
    await update(makeShow([{ id: 1, episodes: [A, B, C] }]));
    for (const title of ["Apple", "Banana", "Cherry"]) await mark(title);
    await update(makeShow([{ id: 1, episodes: [D, B, A] }, { id: 2, episodes: [C, E] }]));
    assert.deepEqual(await current(), ["S1E1 Date", "S1E2 Banana", "S1E3 Apple", "S2E1 Cherry", "S2E2 Elder"]);
    await historyIntact(3);
  });

  test("renumbered seasons keep their reviews", async () => {
    await update(makeShow([{ id: 1, episodes: [A] }, { id: 2, episodes: [B] }]));
    await reviewSeason("tvmaze:1");
    await mark("Apple");
    await update(makeShow([{ id: 2, episodes: [B] }, { id: 1, episodes: [A] }]));
    assert.deepEqual(await current(), ["S1E1 Banana", "S2E1 Apple"]);
    const log = await prisma.watchLog.findFirstOrThrow({ where: { scope: "SEASON" }, include: { season: true } });
    assert.deepEqual([log.season!.externalId, log.season!.seasonNumber], ["tvmaze:1", 2]);
    await historyIntact(1);
  });

  test("a removed episode keeps its history, frees its number, and can come back", async () => {
    await update(makeShow([{ id: 1, episodes: [A, B, C] }]));
    await mark("Banana");
    await update(makeShow([{ id: 1, episodes: [A, C] }]));
    assert.deepEqual(await current(), ["S1E1 Apple", "S1E2 Cherry"]);
    assert.equal((await listed()).length, 3);
    await historyIntact(1);
    const { id } = await prisma.episode.findFirstOrThrow({ where: { title: "Banana" } });
    await update(makeShow([{ id: 1, episodes: [A, B, C] }]));
    assert.deepEqual(await current(), ["S1E1 Apple", "S1E2 Banana", "S1E3 Cherry"]);
    assert.equal((await prisma.episode.findFirstOrThrow({ where: { title: "Banana" } })).id, id);
    await historyIntact(1);
  });

  test("a recreated episode is a conflict: nothing changes until it's decided, once", async () => {
    await update(makeShow([{ id: 1, episodes: [A, B] }]));
    await mark("Banana");
    const recreated = makeShow([{ id: 1, episodes: [A, [99, "Banana", "2020-01-13"], C] }]);
    assert.match(conflictsOf(await update(recreated)), /may be the same one/);
    assert.deepEqual(await current(), ["S1E1 Apple", "S1E2 Banana"], "the whole show is left alone");

    const same: Decision = { kind: "episode", was: "tvmaze:12", title: "Banana", is: "tvmaze:99", why: "test" };
    await update(recreated, { decisions: [same] });
    assert.deepEqual(await listed(), ["S1E1 Apple", "S1E2 Banana", "S1E3 Cherry"]);
    assert.equal((await prisma.episode.findFirstOrThrow({ where: { title: "Banana" } })).externalId, "tvmaze:99");
    await historyIntact(1);
    assert.equal((await update(recreated, { decisions: [same] })).plans.length, 0);
  });

  test("or it's decided that it's another episode", async () => {
    await update(makeShow([{ id: 1, episodes: [A, B] }]));
    await mark("Banana");
    const recreated = makeShow([{ id: 1, episodes: [A, [99, "Banana"]] }]);
    await update(recreated, { decisions: [{ kind: "episode", was: "tvmaze:12", title: "Banana", is: null, why: "test" }] });
    assert.deepEqual(await listed(), ["S1E1 Apple", "S1E2 Banana", "S1E2 Banana"]);
    assert.equal(await prisma.episodeWatch.count({ where: { episode: { removedAt: null } } }), 0, "the new one isn't watched");
    await historyIntact(1);
  });

  test("titles that changed places under the same IDs are a conflict", async () => {
    await update(makeShow([{ id: 1, episodes: [A, B] }]));
    await mark("Apple");
    const swapped = makeShow([{ id: 1, episodes: [[11, "Banana"], [12, "Apple"]] }]);
    assert.match(conflictsOf(await update(swapped)), /has the title of/);
    await historyIntact(1);
    const why = "test";
    const decisions: Decision[] = [
      { kind: "episode", was: "tvmaze:11", title: "Apple", is: "tvmaze:12", why },
      { kind: "episode", was: "tvmaze:12", title: "Banana", is: "tvmaze:11", why },
    ];
    await update(swapped, { decisions });
    assert.deepEqual(await current(), ["S1E1 Banana", "S1E2 Apple"]);
    await historyIntact(1);
    assert.equal((await update(swapped, { decisions })).plans.length, 0, "and don't change back");
  });

  test("placeholders can get their real title and date", async () => {
    await update(makeShow([{ id: 1, episodes: [A, [12, "TBA", null], [13, "Episode 3", "2020-02-01"]] }]));
    const result = await update(makeShow([{ id: 1, episodes: [A, B, C] }]));
    assert.equal(result.conflicts.length, 0);
    assert.deepEqual(await current(), ["S1E1 Apple", "S1E2 Banana", "S1E3 Cherry"]);
  });

  test("a recreated season, a regrouped one with reviews, and a mass removal are conflicts", async () => {
    const first = makeShow([{ id: 1, episodes: [A, B, C, D] }]);
    await update(first);
    assert.match(conflictsOf(await update(makeShow([{ id: 5, episodes: [A, B, C, D] }]))), /may be the same one/);
    assert.match(conflictsOf(await update(makeShow([{ id: 1, episodes: [A] }]))), /3 of 4 episodes are gone/);
    const split = makeShow([{ id: 1, episodes: [A, B] }, { id: 2, episodes: [C, D] }]);
    await reviewSeason("tvmaze:1");
    assert.match(conflictsOf(await update(split)), /move into or out of it/);
    assert.deepEqual(await current(), ["S1E1 Apple", "S1E2 Banana", "S1E3 Cherry", "S1E4 Date"]);
    await update(split, { decisions: [{ kind: "season", was: "tvmaze:1", title: null, is: "tvmaze:1", why: "test" }] });
    assert.deepEqual(await current(), ["S1E1 Apple", "S1E2 Banana", "S2E1 Cherry", "S2E2 Date"]);
  });

  test("an ID that another show has, and faulty downloads, are conflicts", async () => {
    await update(makeShow([{ id: 1, episodes: [A] }]));
    assert.match(conflictsOf(await update(makeShow([{ id: 2, episodes: [A] }], { id: 2, name: "Other" }))), /belongs to another show/);
    assert.match(conflictsOf(await update(makeShow([{ id: 1, episodes: [A, A] }]))), /two episodes/);
    assert.equal(await prisma.show.count(), 1);
  });

  test("rows from before IDs were kept are only linked if everything matches", async () => {
    const show = makeShow([{ id: 1, episodes: [A, B] }]);
    await update(show);
    await mark("Banana");
    const forget = () => prisma.$transaction([prisma.season.updateMany({ data: { externalId: null } }), prisma.episode.updateMany({ data: { externalId: null } })]);
    await forget();
    assert.match(conflictsOf(await update(show)), /has no provider ID/, "never by number alone");
    await prisma.episode.updateMany({ where: { title: "Apple" }, data: { title: "Something else" } });
    assert.match(conflictsOf(await update(show, { original: [show] })), /has no provider ID/);
    await prisma.episode.updateMany({ where: { title: "Something else" }, data: { title: "Apple" } });
    // Linked by the first import, and renumbered in the same go.
    const result = await update(makeShow([{ id: 1, episodes: [B, A] }]), { original: [show] });
    assert.equal(result.conflicts.length, 0);
    assert.deepEqual(await current(), ["S1E1 Banana", "S1E2 Apple"]);
    await historyIntact(1);
  });

  test("Watchlists, interests and dropped shows stay with their show, whatever changes about it, and are checked", async () => {
    await update(makeShow([{ id: 1, episodes: [A, B, C, D, E] }]));
    const { id: showId } = await prisma.show.findFirstOrThrow();
    await prisma.watchlistItem.create({ data: { userId: "u", showId } });
    await prisma.showInterest.create({ data: { userId: "u", showId, interest: "NOT_INTERESTED" } });
    await prisma.droppedShow.create({ data: { userId: "u", showId } });
    const saved = async () => [await prisma.watchlistItem.findMany(), await prisma.showInterest.findMany(), await prisma.droppedShow.findMany()];
    const before = await saved();
    await update(makeShow([{ id: 1, number: 5, episodes: [E, B, A, C] }], { name: "Renamed" }));
    assert.equal((await prisma.show.findFirstOrThrow()).title, "Renamed");
    assert.deepEqual(await saved(), before);

    // An update that would touch any of them is undone.
    for (const table of ["WatchlistItem", "ShowInterest", "DroppedShow"]) {
      await prisma.$executeRawUnsafe(`CREATE FUNCTION lose() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN DELETE FROM "${table}"; RETURN NEW; END $$`);
      await prisma.$executeRawUnsafe('CREATE TRIGGER lose AFTER UPDATE ON "Show" FOR EACH ROW EXECUTE FUNCTION lose()');
      try {
        await assert.rejects(update(makeShow([{ id: 1, number: 5, episodes: [E, B, A, C] }], { name: "Again", summary: `<p>${table}</p>` })), /Personal data would have changed/);
      } finally {
        await prisma.$executeRawUnsafe("DROP FUNCTION lose() CASCADE");
      }
      assert.deepEqual(await saved(), before);
    }
  });

  test("only what was previewed is applied, and a failure undoes everything", async () => {
    await update(makeShow([{ id: 1, episodes: [A, B] }]));
    const next = makeShow([{ id: 1, episodes: [B, A] }]);
    const { code } = await previewUpdate(prisma, [next]);
    await assert.rejects(applyUpdate(prisma, [makeShow([{ id: 1, episodes: [B, A, C] }])], code), /no longer those of preview/);
    // Two shows with the same new ID: the second one can't be saved.
    const twins = [makeShow([{ id: 1, episodes: [B, A] }]), makeShow([{ id: 7, episodes: [C] }], { id: 2 }), makeShow([{ id: 7, episodes: [D] }], { id: 3 })];
    const preview = await previewUpdate(prisma, twins);
    await assert.rejects(applyUpdate(prisma, twins, preview.code), /Unique constraint/);
    assert.deepEqual(await current(), ["S1E1 Apple", "S1E2 Banana"]);
    assert.equal(await prisma.show.count(), 1);
  });
});
