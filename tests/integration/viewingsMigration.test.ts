// The migration that tells viewings from ratings and reviews on their own, run
// on entries that were saved before it.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { Client } from "pg";
import { createEmptyDatabase } from "./setup";

const MIGRATION = "20261224200000_split_viewings_from_ratings";
const read = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8");
let database: Awaited<ReturnType<typeof createEmptyDatabase>>;
let client: Client;

before(async () => {
  database = await createEmptyDatabase();
  client = new Client({ connectionString: database.url });
  await client.connect();
  const names = readdirSync("prisma/migrations").filter((name) => /^\d/.test(name) && name < MIGRATION).sort();
  for (const name of names) await client.query(read(name));
});

after(async () => {
  await client?.end();
  await database?.drop();
});

test("every entry stays exactly as it was, and is told apart by its date", async () => {
  await client.query(`
    INSERT INTO "User" (id, email, "displayName", "updatedAt") VALUES ('u', 'u@example.com', 'U', now());
    INSERT INTO "Show" (title, "updatedAt") VALUES ('S', now());
    INSERT INTO "WatchLog" ("userId", scope, "showId", "finishedOn", "isRewatch", rating, review, "requestId", "updatedAt") VALUES
      ('u', 'SHOW', 1, '2024-01-01', false, NULL, NULL, gen_random_uuid(), '2024-01-02'),
      ('u', 'SHOW', 1, '2025-01-01', true, 4.3333333333333333333333, 'Again', gen_random_uuid(), '2025-01-02'),
      ('u', 'SHOW', 1, NULL, false, 0, NULL, gen_random_uuid(), '2025-01-03'),
      ('u', 'SHOW', 1, NULL, false, NULL, 'Hm', gen_random_uuid(), '2025-01-04');`);
  const rows = async () => (await client.query('SELECT * FROM "WatchLog" ORDER BY id')).rows as Record<string, unknown>[];
  const earlier = await rows();
  await client.query(read(MIGRATION));
  const later = await rows();
  assert.deepEqual(later.map(({ isViewing }) => isViewing), [true, true, false, false]);
  assert.deepEqual(later.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== "isViewing"))), earlier);

  const add = (values: string) =>
    client.query(`INSERT INTO "WatchLog" ("userId", scope, "showId", "isViewing", "finishedOn", "isRewatch", rating, "requestId", "updatedAt") VALUES ('u', 'SHOW', 1, ${values}, gen_random_uuid(), now())`);
  await add("true, NULL, true, NULL"); // a viewing says enough by itself
  await assert.rejects(add("false, NULL, false, NULL"), /not_empty_check/);
  await assert.rejects(add("false, '2024-01-01', false, 3"), /viewing_check/);
  await assert.rejects(add("false, NULL, true, 3"), /viewing_check/);
});
