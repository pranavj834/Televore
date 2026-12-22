// Run with: npm run test:integration
//
// Checks that AUTH_IP_ADDRESS_HEADERS decides which address the per-IP rate
// limits use (see docs/deployment.md). A separate file, because the setting is
// read when the app starts, and each test file runs in its own process.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, mock, test } from "node:test";
import { createTestDatabase } from "./setup";

const BASE = "http://localhost:4321";
const inboxDir = mkdtempSync(path.join(tmpdir(), "afterwatch-test-inbox-"));
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let handleAuthRequest: typeof import("../../src/lib/auth/handler").handleAuthRequest;
let prisma: typeof import("../../src/lib/prisma").default;

before(async () => {
  database = await createTestDatabase();
  Object.assign(process.env, {
    DATABASE_URL: database.url,
    BETTER_AUTH_URL: BASE,
    BETTER_AUTH_SECRET: randomBytes(32).toString("base64"),
    DEV_INBOX_DIR: inboxDir,
    NODE_ENV: "test",
    // As a host that puts the visitor's address in X-Real-IP would need.
    AUTH_IP_ADDRESS_HEADERS: "x-real-ip",
  });
  for (const method of ["log", "info", "warn", "error"] as const) mock.method(console, method, () => {});
  ({ handleAuthRequest } = await import("../../src/lib/auth/handler"));
  ({ default: prisma } = await import("../../src/lib/prisma"));
});

after(async () => {
  mock.restoreAll();
  await prisma?.$disconnect();
  await database?.drop();
  rmSync(inboxDir, { recursive: true, force: true });
});

test("the configured header decides the address, not a made-up X-Forwarded-For", async () => {
  const signIn = (forwardedFor: string) =>
    handleAuthRequest(
      new Request(`${BASE}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: BASE,
          "x-real-ip": "198.51.100.7", // set by the host
          "x-forwarded-for": forwardedFor, // made up by the visitor
        },
        body: JSON.stringify({ email: `${forwardedFor}@example.com`, password: "not the right password" }),
      }),
    );

  const statuses = [];
  for (let i = 1; i <= 6; i++) statuses.push((await signIn(`203.0.113.${i}`)).status);
  // Changing X-Forwarded-For every time doesn't help: still limited after 5.
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
  const keys = (await prisma.rateLimit.findMany()).map((row) => row.key);
  assert.deepEqual(keys, ["198.51.100.7|/sign-in/email"]);
});
