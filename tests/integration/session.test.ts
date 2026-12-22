// Run with: npm run test:integration
//
// The session helpers that pages use (src/lib/auth/session.ts), with a real
// database and real Better Auth sessions. Only Next.js's `headers()` is
// replaced, since there's no page request here: each test decides which
// cookie the "request" carries.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, mock, test } from "node:test";
import { DatabaseRelay } from "../e2e/helpers";
import { createTestDatabase } from "./setup";

const BASE = "http://localhost:4321";
const SESSION_COOKIE = "afterwatch.session_token";
const inboxDir = mkdtempSync(path.join(tmpdir(), "afterwatch-test-inbox-"));
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let relay: DatabaseRelay;
let session: typeof import("../../src/lib/auth/session");
let handleAuthRequest: typeof import("../../src/lib/auth/handler").handleAuthRequest;
let prisma: typeof import("../../src/lib/prisma").default;

// What `headers()` returns in the current test.
let requestHeaders = new Headers();
let cookieChanges = 0;
const realFetch = globalThis.fetch;
const logged: string[] = [];

before(async () => {
  database = await createTestDatabase();
  relay = new DatabaseRelay(database.url);
  Object.assign(process.env, {
    DATABASE_URL: await relay.start(),
    BETTER_AUTH_URL: BASE,
    BETTER_AUTH_SECRET: randomBytes(32).toString("base64"),
    DEV_INBOX_DIR: inboxDir,
    NODE_ENV: "test",
  });
  for (const method of ["log", "info", "warn", "error"] as const) {
    mock.method(console, method, (...args: unknown[]) => logged.push(args.map(String).join(" ")));
  }
  // No leaked passwords: Have I Been Pwned answers without a match.
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://api.pwnedpasswords.com/")) return new Response("");
    return realFetch(input, init);
  }) as typeof fetch;
  mock.module("next/headers", {
    namedExports: {
      headers: async () => requestHeaders,
      // As in a page, where cookies can't be changed.
      cookies: async () => ({
        get: () => undefined,
        set() {
          cookieChanges++;
          throw new Error("Cookies can only be modified in a Server Action or Route Handler.");
        },
      }),
    },
  });
  // The version of next/navigation that Next.js uses for pages on the server
  // (its build swaps it in; here it has to be done by hand). The real redirect().
  mock.module("next/navigation", {
    namedExports: await import("next/dist/client/components/navigation.react-server.js"),
  });

  session = await import("../../src/lib/auth/session");
  ({ handleAuthRequest } = await import("../../src/lib/auth/handler"));
  ({ default: prisma } = await import("../../src/lib/prisma"));
});

after(async () => {
  globalThis.fetch = realFetch;
  mock.restoreAll();
  await prisma?.$disconnect();
  relay?.stop();
  await database?.drop();
  rmSync(inboxDir, { recursive: true, force: true });
});

afterEach(() => {
  relay.set("on");
  requestHeaders = new Headers();
});

let n = 0;
// A confirmed account, signed in: returns its session cookie.
async function signedInPerson() {
  const i = ++n;
  const account = { email: `helper${i}@example.com`, username: `Helper_${i}`, password: `a long password number ${i}` };
  const post = (route: string, body: object) =>
    handleAuthRequest(
      new Request(`${BASE}/api/auth${route}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": `10.9.0.${i}` },
        body: JSON.stringify(body),
      }),
    );
  assert.equal((await post("/sign-up/email", account)).status, 200);
  await prisma.user.update({ where: { email: account.email }, data: { emailVerified: true } });
  const response = await post("/sign-in/email", { email: account.email, password: account.password });
  assert.equal(response.status, 200);
  const cookie = response.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`))!.split(";")[0];
  const user = (await prisma.user.findUnique({ where: { email: account.email } }))!;
  return { ...account, cookie, user };
}

const withCookie = (cookie: string) => (requestHeaders = new Headers({ cookie }));

// The address `redirect()` would send the browser to, or null if it didn't.
async function redirectedTo(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (error) {
    const digest = (error as { digest?: string }).digest ?? "";
    if (!digest.startsWith("NEXT_REDIRECT")) throw error;
    return digest.split(";")[2];
  }
}

describe("getCurrentUser", () => {
  test("a valid session gives the person, without their email address", async () => {
    const person = await signedInPerson();
    withCookie(person.cookie);
    const user = await session.getCurrentUser();
    assert.deepEqual(user, {
      id: person.user.id,
      username: "helper_" + n,
      displayUsername: person.username,
      displayName: person.username,
    });
    assert.ok(!JSON.stringify(user).includes("@"), "no email address");
  });

  test("no cookie, a made-up cookie or a tampered one: signed out", async () => {
    assert.equal(await session.getCurrentUser(), null);
    withCookie(`${SESSION_COOKIE}=${randomBytes(24).toString("base64url")}.${randomBytes(32).toString("base64url")}`);
    assert.equal(await session.getCurrentUser(), null);

    const person = await signedInPerson();
    const [token, signature] = person.cookie.split("=")[1].split(".");
    withCookie(`${SESSION_COOKIE}=${token}x.${signature}`);
    assert.equal(await session.getCurrentUser(), null);
  });

  test("a signed-out, expired or revoked session counts as signed out", async () => {
    const expired = await signedInPerson();
    await prisma.session.updateMany({ where: { userId: expired.user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    withCookie(expired.cookie);
    assert.equal(await session.getCurrentUser(), null);

    const revoked = await signedInPerson(); // e.g. after a password reset elsewhere
    await prisma.session.deleteMany({ where: { userId: revoked.user.id } });
    withCookie(revoked.cookie);
    assert.equal(await session.getCurrentUser(), null);
  });

  test("throws if the database can't be reached, rather than pretending nobody is signed in", async () => {
    const person = await signedInPerson();
    withCookie(person.cookie);
    relay.set("off");
    await assert.rejects(session.getCurrentUser());
  });

  test("never extends the session (pages can't renew its cookie)", async () => {
    const person = await signedInPerson();
    const nearlyOver = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    await prisma.session.updateMany({ where: { userId: person.user.id }, data: { expiresAt: nearlyOver } });
    withCookie(person.cookie);
    cookieChanges = 0;
    assert.ok(await session.getCurrentUser());
    const after = await prisma.session.findFirst({ where: { userId: person.user.id } });
    assert.equal(after?.expiresAt.getTime(), nearlyOver.getTime(), "left for /api/auth/get-session to renew");
    assert.equal(cookieChanges, 0);
  });
});

describe("requireUser", () => {
  test("gives the signed-in person", async () => {
    const person = await signedInPerson();
    withCookie(person.cookie);
    const user = await session.requireUser("/diary");
    assert.equal(user.id, person.user.id);
  });

  test("sends anyone else to sign in, and back afterwards", async () => {
    assert.equal(await redirectedTo(() => session.requireUser("/diary")), "/sign-in?next=%2Fdiary");
    assert.equal(await redirectedTo(() => session.requireUser("/")), "/sign-in");
    // Never back to another site.
    assert.equal(await redirectedTo(() => session.requireUser("//evil.example/x")), "/sign-in");
  });
});

describe("loadCurrentUser", () => {
  test("signed in, or not", async () => {
    assert.deepEqual(await session.loadCurrentUser("test"), { ok: true, data: null });
    const person = await signedInPerson();
    withCookie(person.cookie);
    const loaded = await session.loadCurrentUser("test");
    assert.ok(loaded.ok && loaded.data?.id === person.user.id);
  });

  test("a database outage is reported and logged, not thrown", async () => {
    const person = await signedInPerson();
    withCookie(person.cookie);
    relay.set("off");
    const loaded = await session.loadCurrentUser("navbar");
    assert.equal(loaded.ok, false);
    assert.ok(!loaded.ok && loaded.problem === "unavailable" && /^\w+$/.test(loaded.reference));
    const line = logged.find((entry) => !loaded.ok && entry.includes(loaded.reference));
    assert.ok(line?.includes('"where":"navbar"'), "logged with where it happened");
    assert.ok(!line!.includes(person.cookie.split("=")[1]), "without the session token");
  });
});
