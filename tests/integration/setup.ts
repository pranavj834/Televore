// Gives integration tests a database of their own: created empty, brought up to
// date with our migrations, and deleted afterwards. The development database
// is never touched.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { PrismaPg } from "@prisma/adapter-pg";
import { Client } from "pg";
import { PrismaClient } from "@/generated/prisma/client";
import { applyUpdate, previewUpdate } from "../../prisma/scripts/applyUpdate";
import type { Catalog } from "../../prisma/scripts/tvmaze";

if (!process.env.DATABASE_URL) process.loadEnvFile(".env");

const devUrl = new URL(process.env.DATABASE_URL!);

function urlFor(database: string) {
  const url = new URL(devUrl);
  url.pathname = `/${database}`;
  return url.href;
}

async function admin<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: urlFor("postgres") });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

export async function createTestDatabase(): Promise<{ url: string; drop: () => Promise<void> }> {
  const { url, drop } = await createEmptyDatabase();
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "ignore",
  });
  return { url, drop };
}

// The 40 shows of catalog.json.
export async function importFirstShows(url: string) {
  const { shows } = JSON.parse(readFileSync("prisma/data/catalog.json", "utf8")) as Catalog;
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    const { code } = await previewUpdate(prisma, shows);
    await applyUpdate(prisma, shows, code);
  } finally {
    await prisma.$disconnect();
  }
}

// Without any tables.
export async function createEmptyDatabase() {
  const name = `afterwatch_test_${randomBytes(4).toString("hex")}`;
  await admin((client) => client.query(`CREATE DATABASE ${name}`));
  return { url: urlFor(name), drop: () => dropDatabase(name) };
}

// PostgreSQL sometimes refuses for a moment ("permission denied to terminate
// process") while one of its own background workers is visiting the database.
export async function dropDatabase(name: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      await admin((client) => client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
      return;
    } catch (error) {
      if ((error as { code?: string }).code !== "42501" || attempt === 10) throw error;
      await sleep(500);
    }
  }
}
