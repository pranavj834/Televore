// The migration that lets people order their Watchlist, run on shows that were saved
// before it.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { Client } from "pg";
import { createEmptyDatabase } from "./setup";

const MIGRATION = "20270101180000_add_watchlist_position";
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

test("every saved show stays exactly as it was, without a position", async () => {
  await client.query(`
    INSERT INTO "User" (id, email, "displayName", "updatedAt") VALUES ('u', 'u@example.com', 'U', now()), ('v', 'v@example.com', 'V', now());
    INSERT INTO "Show" (title, "updatedAt") VALUES ('A', now()), ('B', now()), ('C', now());
    INSERT INTO "WatchlistItem" ("userId", "showId", "addedAt") VALUES
      ('u', 1, '2026-03-04 05:06:07.089'), ('u', 2, '2026-01-01'), ('u', 3, '2026-03-04 05:06:07.089'), ('v', 1, '2026-02-02');`);
  const rows = async () => (await client.query('SELECT * FROM "WatchlistItem" ORDER BY "userId", "showId"')).rows as Record<string, unknown>[];
  const earlier = await rows();
  await client.query(read(MIGRATION));
  assert.deepEqual(await rows(), earlier.map((row) => ({ ...row, position: null })));
});
