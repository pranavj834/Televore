// The migrations that let people drop shows, run on what was there before them: the first
// also let them pause, which the second takes back.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { Client } from "pg";
import { createEmptyDatabase } from "./setup";

const [FIRST, SECOND] = ["20270101220000_add_show_status", "20270102030000_keep_only_dropped"];
const read = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8");
let database: Awaited<ReturnType<typeof createEmptyDatabase>>;
let client: Client;

before(async () => {
  database = await createEmptyDatabase();
  client = new Client({ connectionString: database.url });
  await client.connect();
  const names = readdirSync("prisma/migrations").filter((name) => /^\d/.test(name) && name < FIRST).sort();
  for (const name of names) await client.query(read(name));
});

after(async () => {
  await client?.end();
  await database?.drop();
});

test("everything stays exactly as it was, what was dropped stays dropped, and what was paused isn't", async () => {
  await client.query(`
    INSERT INTO "User" (id, email, "displayName", "updatedAt") VALUES ('u', 'u@example.com', 'U', now());
    INSERT INTO "Show" (title, "updatedAt") VALUES ('A', now()), ('B', now()), ('C', now());
    INSERT INTO "Season" ("showId", "seasonNumber", "updatedAt") VALUES (1, 1, now());
    INSERT INTO "Episode" ("seasonId", "episodeNumber", "updatedAt") VALUES (1, 1, now());
    INSERT INTO "EpisodeWatch" ("userId", "episodeId") VALUES ('u', 1);
    INSERT INTO "WatchLog" ("userId", scope, "showId", "isViewing", rating, review, "requestId", "updatedAt") VALUES ('u', 'SHOW', 1, false, 4.25, 'Fine', gen_random_uuid(), now());
    INSERT INTO "WatchlistItem" ("userId", "showId", position) VALUES ('u', 1, 1);
    INSERT INTO "ShowInterest" ("userId", "showId", interest, "updatedAt") VALUES ('u', 1, 'INTERESTED', now());`);
  const everything = async () => {
    const all: Record<string, unknown[]> = {};
    for (const table of ["User", "Show", "Season", "Episode", "EpisodeWatch", "WatchLog", "WatchlistItem", "ShowInterest"]) all[table] = (await client.query(`SELECT * FROM "${table}"`)).rows;
    return all;
  };
  const earlier = await everything();
  await client.query(read(FIRST));
  assert.deepEqual(await everything(), earlier);
  assert.equal((await client.query('SELECT * FROM "ShowStatus"')).rows.length, 0);

  await client.query(`INSERT INTO "ShowStatus" VALUES ('u', 1, 'PAUSED', '2027-01-01'), ('u', 2, 'DROPPED', '2027-01-01 02:03:04.567'), ('u', 3, 'WATCHING', '2027-01-01')`);
  await client.query(read(SECOND));
  assert.deepEqual(await everything(), earlier);
  assert.deepEqual((await client.query(`SELECT "userId", "showId", "droppedAt"::text AS at, "resumedAt" FROM "DroppedShow"`)).rows, [{ userId: "u", showId: 2, at: "2027-01-01 02:03:04.567", resumedAt: null }]);
});
