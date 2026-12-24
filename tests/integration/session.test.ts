// Run with: npm run test:integration
//
// The session helpers that pages use (src/lib/auth/session.ts), with a real
// database and real Better Auth sessions. Only Next.js's `headers()` is
// replaced, since there's no page request here: each test decides which
// cookie the "request" carries.

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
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
let changes: typeof import("../../src/lib/personal/changes");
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
  changes = await import("../../src/lib/personal/changes");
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
        userId, scope, finishedOn: day(d), review: `private note of ${userId}`, rating: "4.77", requestId: randomUUID(),
        ...(scope === "SHOW" ? { showId: show.id } : scope === "SEASON" ? { seasonId: show.seasons[0].id } : { episodeId: show.seasons[0].episodes[0].id }),
      },
    });

  const mine = (person: { user: { id: string } }) => ({ signedIn: true, owner: person.user.id, watched: [] as string[] });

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
    assert.deepEqual(diary.map(({ title, detail, href, finishedOn }) => [title, detail, href, finishedOn.getUTCDate()]), [
      ["Alpha", "S1 E2 · Alpha episode", `/shows/${alpha.id}/seasons/1/episodes/2`, 4],
      ["Alpha", "S1 E2 · Alpha episode", `/shows/${alpha.id}/seasons/1/episodes/2`, 3],
      ["Alpha", "Season 1", `/shows/${alpha.id}/seasons/1`, 2],
      ["Alpha", null, `/shows/${alpha.id}`, 1],
    ]);
    assert.doesNotMatch(JSON.stringify(diary), /private note|4\.77/, "only what the page shows");
    assert.deepEqual((await personal.getMyLibrary()).map((show) => show.title), ["Alpha"]);
    assert.equal((await personal.getMyProfile()).email, a.email);
    assert.deepEqual(await personal.getMyActivity(episode), { ...mine(a), times: 2, lastFinished: day(4) });
    assert.deepEqual(await personal.getMyActivity({ showId: alpha.id, seasonNumber: 1 }), { ...mine(a), times: 1, lastFinished: day(2) });
    assert.deepEqual(await personal.getMyActivity({ showId: alpha.id }), { ...mine(a), times: 1, lastFinished: day(1) });

    withCookie(b.cookie);
    assert.deepEqual((await personal.getMyDiary()).map((entry) => entry.title), ["Beta"]);
    assert.deepEqual((await personal.getMyLibrary()).map((show) => show.title), ["Beta"], "also through an episode");
    assert.equal((await personal.getMyProfile()).email, b.email);
    assert.deepEqual(await personal.getMyActivity(episode), { ...mine(b), times: 0, lastFinished: null });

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
    assert.deepEqual(await personal.getMyActivity(item), { ...mine(b), times: 0, lastFinished: null });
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

describe("marking as watched", () => {
  const DAY = 24 * 60 * 60 * 1000;
  // Season 1: three aired episodes. Season 2: one aired, one upcoming and one
  // without a date. Season 3: announced, without episodes.
  async function show() {
    const old = new Date("2020-01-05");
    const { id } = await prisma.show.create({
      data: {
        title: "Gamma",
        seasons: {
          create: [
            { seasonNumber: 1, episodes: { create: [1, 2, 3].map((episodeNumber) => ({ episodeNumber, airDate: old })) } },
            {
              seasonNumber: 2,
              episodes: {
                create: [
                  { episodeNumber: 1, airDate: old },
                  { episodeNumber: 2, airDate: new Date(Date.now() + 10 * DAY) },
                  { episodeNumber: 3 },
                ],
              },
            },
            { seasonNumber: 3 },
          ],
        },
      },
    });
    return id;
  }
  const watched = async (showId: number) => {
    const activity = await personal.getMyActivity({ showId });
    assert.ok(activity.signedIn);
    return activity.watched.sort();
  };
  const mark = async (item: object) => {
    const answer = await changes.markWatched(item);
    assert.ok(answer.ok, JSON.stringify(answer));
    return answer.added;
  };

  test("an episode, a season and a show: only what has aired, and no diary entries", async () => {
    const [showId, person] = [await show(), await signedInPerson()];
    withCookie(person.cookie);
    assert.equal((await mark({ showId, seasonNumber: 1, episodeNumber: 2 })).length, 1);
    assert.deepEqual(await watched(showId), ["1-2"]);
    assert.equal((await mark({ showId, seasonNumber: 1 })).length, 2, "one was marked already");
    assert.equal((await mark({ showId })).length, 1);
    assert.deepEqual(await watched(showId), ["1-1", "1-2", "1-3", "2-1"]);
    assert.equal((await mark({ showId })).length, 0, "again changes nothing");

    // An episode without a date can still be marked on its own.
    await mark({ showId, seasonNumber: 2, episodeNumber: 3 });
    assert.deepEqual(await watched(showId), ["1-1", "1-2", "1-3", "2-1", "2-3"]);

    assert.equal(await prisma.watchLog.count({ where: { userId: person.user.id } }), 0);
    assert.deepEqual(await personal.getMyDiary(), []);
    assert.deepEqual((await personal.getMyLibrary()).map(({ id }) => id), [showId]);
  });

  test("undo takes back only what was added", async () => {
    const showId = await show();
    withCookie((await signedInPerson()).cookie);
    await mark({ showId, seasonNumber: 1, episodeNumber: 3 });
    const added = await mark({ showId });
    assert.deepEqual(await changes.undoMarkWatched(added), { ok: true });
    assert.deepEqual(await watched(showId), ["1-3"]);
  });

  test("unmarking never touches entries, and keeps their episodes marked", async () => {
    const [showId, person] = [await show(), await signedInPerson()];
    withCookie(person.cookie);
    const added = await mark({ showId });
    const episode = await prisma.episode.findFirstOrThrow({ where: { episodeNumber: 2, season: { showId, seasonNumber: 1 } } });
    // One without a date, just a rating. And one about the season, which
    // doesn't keep any episode marked.
    await prisma.watchLog.create({ data: { userId: person.user.id, scope: "EPISODE", episodeId: episode.id, rating: 0, requestId: randomUUID() } });
    await prisma.watchLog.create({
      data: { userId: person.user.id, scope: "SEASON", seasonId: episode.seasonId, finishedOn: new Date("2026-01-01"), requestId: randomUUID() },
    });

    assert.deepEqual(await changes.unmarkWatched({ showId, seasonNumber: 1, episodeNumber: 2 }), { ok: true, kept: 1 });
    assert.deepEqual(await changes.undoMarkWatched(added), { ok: true });
    assert.deepEqual(await watched(showId), ["1-2"]);
    await mark({ showId });
    assert.deepEqual(await changes.unmarkWatched({ showId, seasonNumber: 1 }), { ok: true, kept: 1 });
    assert.deepEqual(await watched(showId), ["1-2", "2-1"], "other seasons stay");
    assert.equal(await prisma.watchLog.count({ where: { userId: person.user.id } }), 2);
  });

  test("nobody can change or see someone else's", async () => {
    const [showId, a, b] = [await show(), await signedInPerson(), await signedInPerson()];
    withCookie(a.cookie);
    const added = await mark({ showId });
    const all = await watched(showId);

    withCookie(b.cookie);
    assert.deepEqual(await watched(showId), []);
    await changes.undoMarkWatched(added);
    await changes.unmarkWatched({ showId, userId: a.user.id });
    await mark({ showId, seasonNumber: 1, episodeNumber: 1, userId: a.user.id });
    assert.deepEqual(await watched(showId), ["1-1"], "theirs, whatever ID was sent along");
    withCookie(a.cookie);
    assert.deepEqual(await watched(showId), all);
  });

  test("signed out or expired: refused, and nothing changes", async () => {
    const [showId, person] = [await show(), await signedInPerson()];
    withCookie(person.cookie);
    const added = await mark({ showId });
    await prisma.session.updateMany({ where: { userId: person.user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    for (const cookie of ["", person.cookie, `${SESSION_COOKIE}=made.up`]) {
      withCookie(cookie);
      for (const change of [() => changes.markWatched({ showId }), () => changes.unmarkWatched({ showId }), () => changes.undoMarkWatched(added)]) {
        assert.deepEqual(await change(), { ok: false, reason: "signed-out" });
      }
    }
    assert.equal(await prisma.episodeWatch.count({ where: { userId: person.user.id } }), 4);
  });

  test("what isn't out yet, doesn't exist or makes no sense is refused", async () => {
    const [showId, person] = [await show(), await signedInPerson()];
    withCookie(person.cookie);
    assert.deepEqual(await changes.markWatched({ showId, seasonNumber: 2, episodeNumber: 2 }), { ok: false, reason: "upcoming" });
    const nonsense = [
      { showId, seasonNumber: 3 }, { showId, seasonNumber: 9 }, { showId: 2_000_000_000 }, { showId: 2 ** 40 },
      { showId, episodeNumber: 1 }, { showId: String(showId) }, { showId: { gt: 0 } }, { showId, seasonNumber: { gte: 0 } },
      { showId, seasonNumber: null }, {}, null, undefined, "x", [showId],
    ];
    for (const sent of nonsense) {
      assert.deepEqual(await changes.markWatched(sent), { ok: false, reason: "not-found" }, JSON.stringify(sent));
    }
    for (const sent of nonsense.slice(4)) {
      assert.deepEqual(await changes.unmarkWatched(sent), { ok: false, reason: "not-found" }, JSON.stringify(sent));
    }
    for (const sent of [null, {}, ["1"], [1.5], [{ gt: 0 }], Array(10_001).fill(1)]) {
      assert.deepEqual(await changes.undoMarkWatched(sent), { ok: false, reason: "not-found" });
    }
    assert.equal(await prisma.episodeWatch.count({ where: { userId: person.user.id } }), 0);
  });

  test("the same change several times at once: each episode is marked, and counted, once", async () => {
    const showId = await show();
    withCookie((await signedInPerson()).cookie);
    const added = await Promise.all(Array.from({ length: 5 }, () => mark({ showId })));
    assert.equal(added.flat().length, 4);
    assert.equal((await watched(showId)).length, 4);
  });

  test("a database outage is an error, never a silent success", async () => {
    withCookie((await signedInPerson()).cookie);
    relay.set("off");
    await assert.rejects(changes.markWatched({ showId: 1 }));
    await assert.rejects(changes.unmarkWatched({ showId: 1 }));
  });

  test("ratings are stored exactly as entered, and zero isn't unrated", async () => {
    const [showId, person] = [await show(), await signedInPerson()];
    const store = async (rating: string | null) => {
      const { id } = await prisma.watchLog.create({
        data: { userId: person.user.id, scope: "SHOW", showId, rating, review: "x", requestId: randomUUID() },
      });
      return (await prisma.watchLog.findUniqueOrThrow({ where: { id } })).rating?.toFixed() ?? null;
    };
    for (const rating of ["0", "5", "4.3", "3.14159265358979323846264338327950288419716939937510", "0.00000000001"]) {
      assert.equal(await store(rating), rating.replace(/(\.\d*?)0+$/, "$1")); // "3.50" is 3.5
    }
    assert.equal(await store(null), null);
    for (const rating of ["-0.01", "5.01"]) await assert.rejects(store(rating));
  });

  test("deleting an account deletes its marks, but watched episodes can't be deleted", async () => {
    const [showId, person] = [await show(), await signedInPerson()];
    withCookie(person.cookie);
    await mark({ showId });
    await assert.rejects(prisma.episode.deleteMany({ where: { season: { showId } } }));
    await prisma.user.delete({ where: { id: person.user.id } });
    assert.equal(await prisma.episodeWatch.count({ where: { userId: person.user.id } }), 0);
  });
});
