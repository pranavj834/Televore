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
import { readDevInbox } from "../../src/lib/email/devInbox";
import { DatabaseRelay } from "../e2e/helpers";
import { createTestDatabase } from "./setup";

const BASE = "http://localhost:4321";
const SESSION_COOKIE = "afterwatch.session_token";
const inboxDir = mkdtempSync(path.join(tmpdir(), "afterwatch-test-inbox-"));
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let relay: DatabaseRelay;
let personal: typeof import("../../src/lib/personal/queries");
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
  personal = await import("../../src/lib/personal/queries");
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
  assert.equal((await post("/registration/start", account)).status, 200);
  const sent = (await readDevInbox()).find((email) => email.to === account.email)!;
  const token = new URL(sent.link).searchParams.get("token");
  assert.equal((await post("/registration/finish", { ...account, token })).status, 200);
  await prisma.session.deleteMany({ where: { user: { email: account.email } } }); // one session, below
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
    // With a cookie whose session is over (or never existed), it says so.
    withCookie(`theme=dark; ${SESSION_COOKIE}=made.up`);
    assert.equal(await redirectedTo(() => session.requireUser("/diary")), "/sign-in?next=%2Fdiary&ended=1");
    withCookie(`__Secure-${SESSION_COOKIE}=made.up`); // its name over https
    assert.equal(await redirectedTo(() => session.requireUser("/")), "/sign-in?ended=1");
    withCookie("theme=dark");
    assert.equal(await redirectedTo(() => session.requireUser("/")), "/sign-in");
    // Never back to another site.
    assert.equal(await redirectedTo(() => session.requireUser("//evil.example/x")), "/sign-in");
  });
});

describe("personal data", () => {
  const day = (d: number) => new Date(Date.UTC(2026, 0, d));
  // Two shows, each with a season and an episode.
  async function catalog() {
    const make = (title: string) =>
      prisma.show.create({
        data: { title, seasons: { create: { seasonNumber: 1, episodes: { create: { episodeNumber: 2, title: `${title} episode` } } } } },
        include: { seasons: { include: { episodes: true } } },
      });
    return [await make("Alpha"), await make("Beta")];
  }
  type Show = Awaited<ReturnType<typeof catalog>>[number];
  const log = (userId: string, scope: "SHOW" | "SEASON" | "EPISODE", show: Show, d: number) =>
    prisma.watchLog.create({
      data: {
        userId, scope, watchedAt: day(d), notes: `private note of ${userId}`, ratingValue: 77,
        ...(scope === "SHOW" ? { showId: show.id } : scope === "SEASON" ? { seasonId: show.seasons[0].id } : { episodeId: show.seasons[0].episodes[0].id }),
      },
    });

  test("everyone gets their own, and only that", async () => {
    const [alpha, beta] = await catalog();
    const [a, b, c] = [await signedInPerson(), await signedInPerson(), await signedInPerson()];
    await log(a.user.id, "SHOW", alpha, 1);
    await log(a.user.id, "SEASON", alpha, 2);
    await log(a.user.id, "EPISODE", alpha, 3);
    await log(a.user.id, "EPISODE", alpha, 4);
    await log(b.user.id, "EPISODE", beta, 5);
    const episode = { showId: alpha.id, seasonNumber: 1, episodeNumber: 2 };

    withCookie(a.cookie);
    const diary = await personal.getMyDiary();
    assert.deepEqual(diary.map(({ title, detail, href, watchedAt }) => [title, detail, href, watchedAt.getUTCDate()]), [
      ["Alpha", "S1 E2 · Alpha episode", `/shows/${alpha.id}/seasons/1/episodes/2`, 4],
      ["Alpha", "S1 E2 · Alpha episode", `/shows/${alpha.id}/seasons/1/episodes/2`, 3],
      ["Alpha", "Season 1", `/shows/${alpha.id}/seasons/1`, 2],
      ["Alpha", null, `/shows/${alpha.id}`, 1],
    ]);
    assert.doesNotMatch(JSON.stringify(diary), /private note|77/, "only what the page shows");
    assert.deepEqual((await personal.getMyLibrary()).map((show) => show.title), ["Alpha"]);
    assert.equal((await personal.getMyProfile()).email, a.email);
    assert.deepEqual(await personal.getMyActivity(episode), { signedIn: true, times: 2, lastWatched: day(4) });
    assert.deepEqual(await personal.getMyActivity({ showId: alpha.id, seasonNumber: 1 }), { signedIn: true, times: 1, lastWatched: day(2) });
    assert.deepEqual(await personal.getMyActivity({ showId: alpha.id }), { signedIn: true, times: 1, lastWatched: day(1) });

    withCookie(b.cookie);
    assert.deepEqual((await personal.getMyDiary()).map((entry) => entry.title), ["Beta"]);
    assert.deepEqual((await personal.getMyLibrary()).map((show) => show.title), ["Beta"], "also through an episode");
    assert.equal((await personal.getMyProfile()).email, b.email);
    assert.deepEqual(await personal.getMyActivity(episode), { signedIn: true, times: 0, lastWatched: null });

    withCookie(c.cookie);
    assert.deepEqual([await personal.getMyDiary(), await personal.getMyLibrary()], [[], []]);
  });

  test("settings: one's own, with the email address and whether it's confirmed", async () => {
    const [a, b] = [await signedInPerson(), await signedInPerson()];
    for (const person of [a, b]) {
      withCookie(person.cookie);
      assert.deepEqual(await personal.getMySettings(), {
        displayName: person.username, handle: person.username, email: person.email, emailVerified: true,
      });
    }
    requestHeaders = new Headers();
    assert.equal(await redirectedTo(personal.getMySettings), "/sign-in?next=%2Fsettings");
  });

  test("a user ID from the outside is ignored", async () => {
    const [alpha] = await catalog();
    const [a, b] = [await signedInPerson(), await signedInPerson()];
    await log(a.user.id, "SHOW", alpha, 1);
    requestHeaders = new Headers({ cookie: `userId=${a.user.id}; ${b.cookie}`, "x-user-id": a.user.id });
    // As if a page passed one on, which TypeScript wouldn't allow.
    const forced = [a.user.id, { userId: a.user.id }] as unknown as [];
    assert.deepEqual(await personal.getMyDiary(...forced), []);
    assert.deepEqual(await personal.getMyLibrary(...forced), []);
    assert.equal((await personal.getMyProfile(...forced)).email, b.email);
    const item = { showId: alpha.id, userId: a.user.id };
    assert.deepEqual(await personal.getMyActivity(item), { signedIn: true, times: 0, lastWatched: null });
  });

  test("without a valid session: sent to sign in, and nothing on catalog pages", async () => {
    const [alpha] = await catalog();
    const person = await signedInPerson();
    await log(person.user.id, "SHOW", alpha, 1);
    await prisma.session.updateMany({ where: { userId: person.user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    for (const [cookie, ended] of [["", ""], [person.cookie, "&ended=1"], [`${SESSION_COOKIE}=${person.user.id}`, "&ended=1"]]) {
      withCookie(cookie);
      assert.equal(await redirectedTo(personal.getMyDiary), `/sign-in?next=%2Fdiary${ended}`);
      assert.equal(await redirectedTo(personal.getMyLibrary), `/sign-in?next=%2Flibrary${ended}`);
      assert.equal(await redirectedTo(personal.getMyProfile), `/sign-in?next=%2Fprofile${ended}`);
      assert.deepEqual(await personal.getMyActivity({ showId: alpha.id }), { signedIn: false });
    }
  });

  test("a database outage is an error, not an empty diary or a sign-in page", async () => {
    const person = await signedInPerson();
    withCookie(person.cookie);
    relay.set("off");
    for (const read of [personal.getMyDiary, personal.getMyLibrary, personal.getMyProfile, personal.getMySettings, () => personal.getMyActivity({ showId: 1 })]) {
      await assert.rejects(read, (error) => !String((error as { digest?: string }).digest).startsWith("NEXT_REDIRECT"));
    }
  });

  test("one person can't change another's account or sessions through the API", async () => {
    const [a, b] = [await signedInPerson(), await signedInPerson()];
    const as = (cookie: string, route: string, body: object) =>
      handleAuthRequest(
        new Request(`${BASE}/api/auth${route}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: BASE, cookie, "x-forwarded-for": "10.9.9.9" },
          body: JSON.stringify(body),
        }),
      );
    await as(b.cookie, "/update-user", { name: "Changed", id: a.user.id, userId: a.user.id });
    assert.equal((await prisma.user.findUnique({ where: { id: a.user.id } }))?.displayName, a.username);
    const theirs = await prisma.session.findFirstOrThrow({ where: { userId: a.user.id } });
    await as(b.cookie, "/revoke-session", { token: theirs.token });
    await as(b.cookie, "/revoke-sessions", { userId: a.user.id });
    withCookie(a.cookie);
    assert.equal((await personal.getMyProfile()).email, a.email, "still signed in");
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
