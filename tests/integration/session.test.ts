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
import { NO_COLOR } from "@/lib/design/colors";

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

// The whole diary, as someone sees it who goes through every page and month: the
// undated entries first, and then month by month, the latest first.
async function fullDiary() {
  const first = await personal.getMyDiary({ month: "9999-12" });
  const parts = [first];
  for (let page = 2; page <= first.pages; page++) parts.push(await personal.getMyDiary({ month: "9999-12", page }));
  for (let month = first.earlier; month; month = parts.at(-1)!.earlier) parts.push(await personal.getMyDiary({ month }));
  return {
    entries: [...parts.slice(0, first.pages).flatMap(({ undated }) => undated), ...parts.slice(first.pages).flatMap(({ entries }) => entries)],
    items: Object.assign({}, ...parts.map(({ items }) => items)) as (typeof first)["items"],
  };
}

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
        userId, scope, isViewing: true, finishedOn: day(d), review: `private note of ${userId}`, rating: "4.77", requestId: randomUUID(),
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
    const { entries: diary } = await fullDiary();
    const season = `/shows/${alpha.id}/seasons/1-${alpha.seasons[0].id}`;
    const at = { season, episode: `${season}/episodes/2-${alpha.seasons[0].episodes[0].id}` };
    assert.deepEqual(diary.map(({ title, detail, href, finishedOn }) => [title, detail, href, Number(finishedOn!.slice(8))]), [
      ["Alpha", "S1 E2 · Alpha episode", at.episode, 4],
      ["Alpha", "S1 E2 · Alpha episode", at.episode, 3],
      ["Alpha", "Season 1", at.season, 2],
      ["Alpha", null, `/shows/${alpha.id}`, 1],
    ]);
    assert.ok(diary.every(({ review, rating }) => review === `private note of ${a.user.id}` && rating === "4.77"));
    assert.deepEqual(diary.map(({ rewatch }) => rewatch), [true, false, false, false], "the season and show are other items");
    assert.deepEqual(Object.keys(diary[0]).sort(), ["about", "color", "detail", "finishedOn", "href", "id", "isViewing", "poster", "rating", "review", "rewatch", "saidRewatch", "title", "version"], "only what the page and its form need");
    assert.deepEqual((await personal.getMyLibrary()).map((show) => show.title), ["Alpha"]);
    assert.equal((await personal.getMyProfile()).email, a.email);
    const corner = async (item: Parameters<typeof personal.getMyActivity>[0]) => {
      const activity = await personal.getMyActivity(item);
      assert.ok(activity.signedIn && activity.owner === a.user.id);
      return activity.entries.map(({ finishedOn }) => finishedOn);
    };
    const text = (date: number) => day(date).toISOString().slice(0, 10);
    assert.deepEqual(await corner(episode), [text(4), text(3)]);
    assert.deepEqual(await corner({ showId: alpha.id, seasonNumber: 1 }), [text(2)]);
    assert.deepEqual(await corner({ showId: alpha.id }), [text(1)]);

    withCookie(b.cookie);
    assert.deepEqual((await fullDiary()).entries.map((entry) => entry.title), ["Beta"]);
    assert.deepEqual((await personal.getMyLibrary()).map((show) => show.title), ["Beta"], "also through an episode");
    assert.equal((await personal.getMyProfile()).email, b.email);
    assert.deepEqual(await personal.getMyActivity(episode), { ...mine(b), entries: [] });

    withCookie(c.cookie);
    assert.deepEqual([await personal.getMyDiary(), await personal.getMyLibrary()], [{ owner: c.user.id, month: new Date().toISOString().slice(0, 7), entries: [], undated: [], items: {}, earlier: null, later: null, page: 1, pages: 1, isEmpty: true }, []]);
  });

  test("shows with the same title are told apart by their year", async () => {
    const person = await signedInPerson();
    withCookie(person.cookie);
    for (const [title, year, country] of [["Twin", 2001, "Ireland"], ["Twin", 2005, "Ireland"], ["Twin", 2005, "Japan"], ["Single", 2005, "Japan"]] as const) {
      const show = await prisma.show.create({ data: { title, country, premiereDate: new Date(Date.UTC(year, 5)) } });
      await prisma.watchLog.create({ data: { userId: person.user.id, scope: "SHOW", showId: show.id, isViewing: true, requestId: randomUUID() } });
    }
    const titles = ["Single", "Twin (2001)", "Twin (Ireland, 2005)", "Twin (Japan, 2005)"];
    assert.deepEqual((await personal.getMyLibrary()).map(({ title }) => title), titles);
    assert.deepEqual((await fullDiary()).entries.map(({ title }) => title).sort(), titles);
  });

  test("what the catalog no longer lists stays in the diary, but isn't counted, or mixed up with what has its number now", async () => {
    const [alpha] = await catalog();
    const person = await signedInPerson();
    withCookie(person.cookie);
    const userId = person.user.id;
    const season = alpha.seasons[0];
    const old = season.episodes[0];
    const where = { showId: alpha.id, seasonNumber: 1, episodeNumber: 2 };
    await prisma.episode.update({ where: { id: old.id }, data: { airDate: day(1), removedAt: new Date() } });
    const now = await prisma.episode.create({ data: { seasonId: season.id, episodeNumber: 2, title: "New", airDate: day(1) } });
    await prisma.episodeWatch.create({ data: { userId, episodeId: old.id } });
    await log(userId, "EPISODE", alpha, 3);

    const { entries: [entry] } = await fullDiary();
    assert.deepEqual([entry.detail, entry.href], ["S1 E2 · Alpha episode · no longer listed", `/shows/${alpha.id}`]);
    assert.deepEqual(await personal.getMyActivity(where), { ...mine(person), entries: [] }, "nothing about the new episode 2");
    assert.deepEqual((await personal.getMyLibrary()).map(({ progress }) => progress), [{ aired: 1, watched: 0 }]);

    // A page from before the update still shows the old episode 2.
    assert.deepEqual(await changes.markWatched({ ...where, rowId: old.id }), { ok: false, reason: "not-found" });
    assert.deepEqual(await changes.markWatched({ ...where, rowId: now.id }), { ok: true, added: [now.id] });
    assert.deepEqual((await personal.getMyLibrary()).map(({ progress }) => progress), [{ aired: 1, watched: 1 }]);
    assert.deepEqual(await changes.unmarkWatched({ showId: alpha.id }), { ok: true, kept: 0 });
    assert.deepEqual(await prisma.episodeWatch.findMany({ where: { userId }, select: { episodeId: true } }), [{ episodeId: old.id }]);
    // The entry can still be edited.
    const content = { isViewing: true, finishedOn: null, isRewatch: false, markWatched: false, rating: "3", review: "", timeZone: "UTC" };
    assert.deepEqual(await changes.editEntry({ id: entry.id, version: entry.version, content }), { ok: true });

    await prisma.season.update({ where: { id: season.id }, data: { removedAt: new Date() } });
    await prisma.episode.update({ where: { id: now.id }, data: { removedAt: new Date() } });
    await prisma.watchLog.deleteMany({ where: { userId } });
    await log(userId, "SEASON", alpha, 4);
    const diary = await fullDiary();
    assert.deepEqual([diary.entries[0].detail, diary.entries[0].href], ["Season 1 · no longer listed", `/shows/${alpha.id}`]);
    assert.deepEqual(await changes.markWatched({ showId: alpha.id, seasonNumber: 1, rowId: season.id }), { ok: false, reason: "not-found" });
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
    await prisma.watchlistItem.create({ data: { userId: a.user.id, showId: alpha.id } });
    await prisma.showInterest.create({ data: { userId: a.user.id, showId: alpha.id, interest: "INTERESTED" } });
    requestHeaders = new Headers({ cookie: `userId=${a.user.id}; ${b.cookie}`, "x-user-id": a.user.id });
    // As if a page passed one on, which TypeScript wouldn't allow.
    const forced = [a.user.id, { userId: a.user.id }] as unknown as [];
    assert.ok((await personal.getMyDiary(...forced)).isEmpty);
    assert.deepEqual(await personal.getMyHome(...forced), { owner: b.user.id, watching: [], saved: [], recent: [] });
    assert.deepEqual(await personal.getMyShowEntries(alpha.id), { entries: [], items: {} });
    assert.deepEqual((await personal.getLogShow(alpha.id, null))!.viewings, []);
    assert.deepEqual(await personal.getMyLibrary(...forced), []);
    assert.equal((await personal.getMyProfile(...forced)).email, b.email);
    const item = { showId: alpha.id, userId: a.user.id };
    assert.deepEqual(await personal.getMyActivity(item), { ...mine(b), entries: [], show: { watchlisted: false, interest: null, dropped: false } });
    assert.deepEqual((await personal.getMyWatchlist(...forced)).shows, []);
  });

  const search = (query: string, only: Parameters<typeof personal.searchMyDiary>[0]["only"] = [], page = 1) => personal.searchMyDiary({ query, only }, page);

  test("searching the Diary and the Library finds one's own things, and nobody else's", async () => {
    const [alpha, beta] = await catalog();
    const [a, b, c] = [await signedInPerson(), await signedInPerson(), await signedInPerson()];
    await log(a.user.id, "EPISODE", alpha, 1);
    await log(a.user.id, "SHOW", beta, 2);
    await log(b.user.id, "EPISODE", beta, 3);
    for (const [person, diary, library] of [[a, ["Beta", "Alpha"], [alpha.id, beta.id]], [b, ["Beta"], [beta.id]], [c, [], []]] as const) {
      withCookie(person.cookie);
      // Everyone's review has "private note" in it, with the ID of who wrote it.
      for (const found of [await search("private note"), await search("", ["rated"]), await search("", ["reviewed"])]) {
        assert.deepEqual([found.owner, found.count, found.entries.map(({ title }) => title)], [person.user.id, diary.length, diary]);
        assert.ok(found.entries.every(({ review }) => review === `private note of ${person.user.id}`));
      }
      for (const other of [a, b, c]) if (other !== person) assert.equal((await search(other.user.id)).count, 0);
      const ids = (await Promise.all(["alpha", "beta"].map((query) => personal.findInMyLibrary(query)))).flatMap((found) => found!.ids);
      assert.deepEqual(ids, library);
      assert.deepEqual((await personal.findInMyLibrary("bteaa"))!.ids.filter((id) => !library.some((its) => its === id)), [], "also not as a close match");
    }
    // Whatever is sent along.
    requestHeaders = new Headers({ cookie: `userId=${a.user.id}; ${c.cookie}`, "x-user-id": a.user.id });
    const forced = { query: "private", only: [], userId: a.user.id, owner: a.user.id };
    assert.deepEqual(await personal.searchMyDiary(forced), { owner: c.user.id, entries: [], items: {}, count: 0, isClosest: false, deep: [], page: 1, pages: 1, isEmpty: true });
    withCookie("");
    assert.equal(await personal.findInMyLibrary("alpha"), null);
    assert.equal(await redirectedTo(() => search("private")), "/sign-in?next=%2Fdiary");
  });

  test("searches and filters of the Diary go together, whatever the month", async () => {
    const [alpha] = await catalog();
    const person = await signedInPerson();
    withCookie(person.cookie);
    const [{ id: seasonId, episodes: [{ id: episodeId }] }] = alpha.seasons;
    const add = (values: object) => prisma.watchLog.create({ data: { userId: person.user.id, scope: "SHOW", showId: alpha.id, isViewing: true, requestId: randomUUID(), ...values } });
    const exact = "4.3333333333333333333333";
    const first = await add({ finishedOn: new Date("2019-03-01"), rating: exact, review: "Café noir" });
    const again = await add({ finishedOn: new Date("2024-07-09"), review: "Still a café favourite" });
    const zero = await add({ rating: "0", isViewing: false });
    const season = await add({ scope: "SEASON", showId: null, seasonId, finishedOn: new Date("2021-01-01") });
    const episode = await add({ scope: "EPISODE", showId: null, episodeId, isRewatch: true, rating: "5" });
    const ids = async (...wanted: Parameters<typeof search>) => (await search(...wanted)).entries.map(({ id }) => id);

    // The latest first, and then those without a date, as in the Diary.
    assert.deepEqual(await ids("alpha"), [again.id, season.id, first.id, episode.id, zero.id]);
    assert.deepEqual(await ids("cafe"), [again.id, first.id]);
    assert.deepEqual(await ids("s1"), [season.id, episode.id]);
    assert.deepEqual(await ids("s1e2"), [episode.id]);
    assert.deepEqual(await ids("", ["rated"]), [first.id, episode.id, zero.id], "0 is a rating");
    assert.deepEqual(await ids("", ["reviewed"]), [again.id, first.id]);
    assert.deepEqual(await ids("", ["rewatches"]), [again.id, episode.id], "by date, and by what they said");
    assert.deepEqual(await ids("", ["undated"]), [episode.id, zero.id]);
    assert.deepEqual(await ids("", ["rated", "undated", "rewatches"]), [episode.id]);
    assert.deepEqual(await ids("cafe", ["rewatches"]), [again.id]);
    assert.deepEqual(await ids("cafe", ["undated"]), []);
    const { entries: [found], items } = await search("noir");
    assert.equal(found.rating, exact);
    // Everything that editing it needs is the same as in the Diary itself.
    const { entries, items: all } = await fullDiary();
    assert.deepEqual(found, entries.find(({ id }) => id === first.id));
    assert.deepEqual(items[found.about], all[found.about]);

    // No filter and no typo finds more than there is, and nothing is written.
    assert.deepEqual([(await search("alhpa")).isClosest, (await search("alhpa")).count, (await search("nothing like it")).count], [true, 5, 0]);
    await prisma.watchLog.createMany({ data: Array.from({ length: 120 }, () => ({ userId: person.user.id, scope: "SHOW" as const, showId: alpha.id, isViewing: true, requestId: randomUUID() })) });
    const pages = [await search("alpha", ["undated"]), await search("alpha", ["undated"], 2), await search("alpha", ["undated"], 99)];
    assert.deepEqual(pages.map(({ page, pages, count, entries }) => [page, pages, count, entries.length]), [[1, 3, 122, 50], [2, 3, 122, 50], [3, 3, 122, 22]]);
    assert.equal(new Set(pages.flatMap(({ entries }) => entries.map(({ id }) => id))).size, 122);
  });

  test("the Library is searched by what it calls a show, and by its other names", async () => {
    const person = await signedInPerson();
    withCookie(person.cookie);
    const make = async (title: string, externalId: string | null, year: number, isMine = true) => {
      const show = await prisma.show.create({ data: { title, externalId, premiereDate: new Date(Date.UTC(year, 5)), description: "A detective in Oslo." } });
      if (isMine) await prisma.watchLog.create({ data: { userId: person.user.id, scope: "SHOW", showId: show.id, isViewing: true, requestId: randomUUID() } });
      return show.id;
    };
    const bad = await make("Breaking Bad", "tvmaze:169", 2008);
    const twin = await make("Twin", null, 2001);
    await make("Twin", null, 2005, false);
    const find = async (query: string) => (await personal.findInMyLibrary(query))!;
    assert.deepEqual(await find("bad"), { ids: [bad], isClosest: false });
    assert.deepEqual(await find("Во все тяжкие"), { ids: [bad], isClosest: false });
    assert.deepEqual(await find("braeking bad"), { ids: [bad], isClosest: true });
    assert.deepEqual(await find("twin 2001"), { ids: [twin], isClosest: false });
    assert.deepEqual(await find("twin"), { ids: [twin], isClosest: false }, "not the one that isn't theirs");
    for (const query of ["oslo", "detective", "", "%", "'; --"]) assert.deepEqual((await find(query)).ids, [], "descriptions are for the catalog");
  });

  test("searching a large Diary stays quick", async (t) => {
    const person = await signedInPerson();
    withCookie(person.cookie);
    const [alpha, beta] = await catalog();
    await prisma.watchLog.createMany({
      data: Array.from({ length: 5_000 }, (_, i) => ({
        userId: person.user.id, scope: "SHOW" as const, showId: i % 2 ? alpha.id : beta.id, isViewing: true, requestId: randomUUID(), finishedOn: new Date(Date.UTC(2010, 0, 1 + i)),
        review: i % 3 === 0 ? `${"What a quiet, patient hour of television this was. ".repeat(8)}Number ${i}.` : null,
      })),
    });
    const start = performance.now();
    const found = await search("patient alpha", ["reviewed", "rewatches"]);
    const ms = Math.round(performance.now() - start);
    t.diagnostic(`5,000 entries: ${ms} ms`);
    assert.deepEqual([found.count, found.entries.length], [833, 50]);
    assert.ok(ms < 3_000, `${ms} ms`);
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
    for (const read of [personal.getMyDiary, () => search("x"), () => personal.findInMyLibrary("x"), personal.getMyHome, personal.getMyLibrary, personal.getMyProfile, personal.getMySettings, () => personal.getMyActivity({ showId: 1 })]) {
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
    assert.deepEqual((await fullDiary()).entries, []);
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
    const other = await prisma.episode.findFirstOrThrow({ where: { episodeNumber: 3, season: { showId, seasonNumber: 1 } } });
    // A viewing without a date. Just a rating, or a viewing of the season,
    // doesn't keep any episode marked.
    await prisma.watchLog.create({ data: { userId: person.user.id, scope: "EPISODE", episodeId: episode.id, isViewing: true, requestId: randomUUID() } });
    await prisma.watchLog.create({ data: { userId: person.user.id, scope: "EPISODE", episodeId: other.id, isViewing: false, rating: 0, requestId: randomUUID() } });
    await prisma.watchLog.create({
      data: { userId: person.user.id, scope: "SEASON", seasonId: episode.seasonId, isViewing: true, finishedOn: new Date("2026-01-01"), requestId: randomUUID() },
    });

    assert.deepEqual(await changes.unmarkWatched({ showId, seasonNumber: 1, episodeNumber: 2 }), { ok: true, kept: 1 });
    assert.deepEqual(await changes.undoMarkWatched(added), { ok: true });
    assert.deepEqual(await watched(showId), ["1-2"]);
    await mark({ showId });
    assert.deepEqual(await changes.unmarkWatched({ showId, seasonNumber: 1 }), { ok: true, kept: 1 });
    assert.deepEqual(await watched(showId), ["1-2", "2-1"], "other seasons stay");
    assert.equal(await prisma.watchLog.count({ where: { userId: person.user.id } }), 3);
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
    for (const sent of [null, {}, ["1"], [1.5], [{ gt: 0 }], Array(20_001).fill(1)]) {
      assert.deepEqual(await changes.undoMarkWatched(sent), { ok: false, reason: "not-found" });
    }
    assert.equal(await prisma.episodeWatch.count({ where: { userId: person.user.id } }), 0);
  });

  test("missing dates and gaps in the list don't make a show look finished", async () => {
    const person = await signedInPerson();
    withCookie(person.cookie);
    // Ended, with one known date, a season without episodes, and no season 2.
    const { id: showId } = await prisma.show.create({
      data: {
        title: "Undated",
        status: "Ended",
        seasons: { create: [
          { seasonNumber: 1, episodes: { create: [{ episodeNumber: 1 }, { episodeNumber: 2, airDate: new Date("2015-01-05") }, { episodeNumber: 3 }] } },
          { seasonNumber: 3, episodes: { create: [{ episodeNumber: 1 }] } },
          { seasonNumber: 8 },
        ] },
      },
    });
    const library = async () => (await personal.getMyLibrary()).map(({ progress, gaps }) => ({ ...progress, gaps }));
    await mark({ showId, seasonNumber: 1, episodeNumber: 2 });
    assert.deepEqual(await library(), [{ aired: 4, watched: 1, gaps: true }]);
    assert.equal((await mark({ showId, seasonNumber: 1 })).length, 2);
    assert.equal((await mark({ showId })).length, 1);
    assert.deepEqual(await library(), [{ aired: 4, watched: 4, gaps: true }]);
    assert.deepEqual(await changes.markWatched({ showId, seasonNumber: 8 }), { ok: false, reason: "not-found" });

    // A day before the only date that's known isn't refused: others may be older.
    const entry = { isViewing: true, finishedOn: "2012-06-01", isRewatch: false, markWatched: false, rating: "", review: "", timeZone: "UTC" };
    assert.deepEqual(await changes.addEntry({ item: { showId, seasonNumber: 1 }, requestId: randomUUID(), content: entry }), { ok: true });
    const { items } = await fullDiary();
    assert.deepEqual(Object.values(items).map(({ aired, firstAired, unwatched }) => ({ aired, firstAired, unwatched })), [{ aired: 3, firstAired: null, unwatched: false }]);

    // In a show that's still running, only what's older than its latest season.
    await prisma.show.update({ where: { id: showId }, data: { status: "Running" } });
    assert.deepEqual(await library(), [{ aired: 1, watched: 1, gaps: true }]);
    await prisma.episode.updateMany({ where: { season: { showId, seasonNumber: 3 } }, data: { airDate: new Date("2016-01-05") } });
    assert.deepEqual(await library(), [{ aired: 4, watched: 4, gaps: true }]);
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
        data: { userId: person.user.id, scope: "SHOW", showId, isViewing: false, rating, review: "x", requestId: randomUUID() },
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

describe("watchlist and interest", () => {
  const ok = { ok: true };
  const refused = (reason: string) => ({ ok: false, reason });
  const make = (title: string, more: object = {}) =>
    prisma.show.create({
      data: { title, ...more, seasons: { create: { seasonNumber: 1, episodes: { create: [1, 2].map((episodeNumber) => ({ episodeNumber, airDate: new Date("2020-01-05") })) } } } },
    });
  const setWatchlisted = async (showId: number, saved: boolean) => {
    const answer = await changes.setWatchlisted({ showId, saved });
    return answer.ok ? ok : answer;
  };
  const setInterest = (showId: number, interest: string | null) => changes.setInterest({ showId, interest });
  const titles = async () => (await personal.getMyWatchlist()).shows.map(({ title }) => title);
  const corner = async (showId: number) => {
    const activity = await personal.getMyActivity({ showId });
    assert.ok(activity.signedIn);
    return activity.show;
  };
  const ids = async () => {
    const loaded = await personal.loadMyWatchlistIds();
    assert.ok(loaded.ok);
    return loaded.data && [...loaded.data.ids];
  };
  // Everything about what they watched, exactly as stored.
  const history = async (userId: string) =>
    JSON.stringify([await prisma.watchLog.findMany({ where: { userId }, orderBy: { id: "asc" } }), await prisma.episodeWatch.findMany({ where: { userId }, orderBy: { episodeId: "asc" } })]);

  test("a better poster is shown, but the colors behind it stay those of the catalog's own", async () => {
    const { default: showPosters } = await import("../../src/lib/catalog/showPosters.json");
    const { postersOf } = await import("../../src/lib/catalog/looks");
    const [listed, { url }] = Object.entries(showPosters).find(([listed, { url, small }]) => url !== listed && !small)!;
    assert.deepEqual(postersOf(listed), { posterUrl: url, glowUrl: listed });
    assert.deepEqual(postersOf(null), { posterUrl: null, glowUrl: null });
  });

  test("saving and removing: the page, the corner and the list agree, and repeating is harmless", async () => {
    const [{ id: a }, { id: b }] = [await make("The Zebra"), await make("Yak")];
    const person = await signedInPerson();
    withCookie(person.cookie);
    assert.deepEqual([await titles(), await ids(), await corner(a)], [[], [], { watchlisted: false, interest: null, dropped: false }]);
    assert.deepEqual(await setWatchlisted(a, true), ok);
    const where = { userId_showId: { userId: person.user.id, showId: a } };
    const { addedAt } = await prisma.watchlistItem.findUniqueOrThrow({ where });
    assert.deepEqual(await Promise.all(Array.from({ length: 5 }, () => setWatchlisted(a, true))), Array(5).fill(ok));
    assert.deepEqual((await prisma.watchlistItem.findUniqueOrThrow({ where })).addedAt, addedAt, "still from the first time");
    await setWatchlisted(b, true);
    assert.deepEqual(await titles(), ["Yak", "The Zebra"], "the latest first");
    assert.deepEqual((await ids())!.sort(), [a, b].sort());
    assert.deepEqual(await corner(a), { watchlisted: true, interest: null, dropped: false });
    const { next, ...saved } = (await personal.getMyWatchlist()).shows[1];
    assert.deepEqual(saved, {
      id: a, title: "The Zebra", posterUrl: null, glowUrl: null, wide: null, color: NO_COLOR, href: `/shows/${a}`, addedAt: addedAt.toISOString(), position: null,
      years: null, genres: [], description: null, progress: { aired: 2, watched: 0 }, dropped: false, minutesLeft: null, // no runtimes: unknown, not guessed
    });
    assert.equal(next!.code, "S1 E1");
    for (let i = 0; i < 2; i++) assert.deepEqual(await setWatchlisted(a, false), ok);
    assert.deepEqual(await titles(), ["Yak"]);
    // A season's page says nothing about the show's.
    const season = await personal.getMyActivity({ showId: b, seasonNumber: 1 });
    assert.ok(season.signedIn && !("show" in season));
  });

  test("undoing a removal restores the entry, also if it was saved again meanwhile", async () => {
    const { id: showId } = await make("Quail");
    const person = await signedInPerson();
    withCookie(person.cookie);
    const original = "2026-03-04T05:06:07.089Z";
    await prisma.watchlistItem.create({ data: { userId: person.user.id, showId, addedAt: new Date(original) } });
    const dates = async () => (await prisma.watchlistItem.findMany({ where: { userId: person.user.id } })).map(({ addedAt }) => addedAt.toISOString());
    const remove = () => changes.setWatchlisted({ showId, saved: false });
    const undo = (addedAt: unknown = original) => changes.setWatchlisted({ showId, saved: true, addedAt });
    const done = { ok: true, addedAt: null, position: null };

    assert.deepEqual(await remove(), { ok: true, addedAt: original, position: null });
    assert.deepEqual(await remove(), done, "it was already gone");
    assert.deepEqual(await undo(), done);
    assert.deepEqual(await dates(), [original]);

    // Saved again, e.g. in another tab, before undoing: one entry, the original.
    await remove();
    await setWatchlisted(showId, true);
    assert.notDeepEqual(await dates(), [original]);
    await Promise.all([undo(), undo(), undo()]);
    assert.deepEqual(await dates(), [original]);
    // Never a later date than the entry has, nor one in the future.
    await undo("2026-05-01T00:00:00.000Z");
    assert.deepEqual(await dates(), [original]);
    await remove();
    await undo("2999-01-01T00:00:00.000Z");
    assert.ok((await dates())[0] <= new Date().toISOString());
    for (const addedAt of ["yesterday", 5, "2026-13-01T00:00:00Z"]) assert.deepEqual(await undo(addedAt), refused("invalid"));

    // Removing it several times at once: one answer has the date.
    const answers = await Promise.all(Array.from({ length: 5 }, remove));
    assert.ok(answers.every(({ ok }) => ok));
    assert.equal(answers.filter((answer) => answer.ok && answer.addedAt).length, 1);
    assert.deepEqual(await dates(), []);
  });

  const moved = (showId: unknown, place: unknown) => changes.moveOnWatchlist({ showId, place });
  const saveAll = async (...names: string[]) => {
    const shows = [];
    for (const name of names) {
      const { id } = await make(name);
      await setWatchlisted(id, true);
      await new Promise((resolve) => setTimeout(resolve, 2)); // not in the same millisecond
      shows.push(id);
    }
    return shows;
  };

  test("their own order: to the front, next to another one, and it stays", async () => {
    const person = await signedInPerson();
    withCookie(person.cookie);
    const [a, b, c, d] = await saveAll("A", "B", "C", "D");
    const positions = async () => (await prisma.watchlistItem.findMany({ where: { userId: person.user.id } })).map(({ position }) => position);
    const dates = async () => (await prisma.watchlistItem.findMany({ where: { userId: person.user.id }, orderBy: { showId: "asc" } })).map(({ addedAt }) => addedAt);
    const saved = await dates();
    assert.deepEqual(await titles(), ["D", "C", "B", "A"]);
    assert.deepEqual(await positions(), [null, null, null, null], "nothing until something is moved");

    assert.deepEqual(await moved(a, "front"), ok);
    assert.deepEqual(await titles(), ["A", "D", "C", "B"]);
    await moved(a, { after: c });
    assert.deepEqual(await titles(), ["D", "C", "A", "B"]);
    await moved(b, { before: c });
    await moved(d, "end");
    assert.deepEqual(await titles(), ["B", "C", "A", "D"]);
    await moved(d, "front");
    assert.deepEqual(await titles(), ["D", "B", "C", "A"]);
    for (let i = 0; i < 2; i++) assert.deepEqual(await moved(b, { before: c }), ok, "repeating is harmless");
    assert.deepEqual(await titles(), ["D", "B", "C", "A"]);
    assert.deepEqual((await positions()).sort(), [1, 2, 3, 4]);
    assert.deepEqual(await dates(), saved, "when they were saved stays");

    // Watching doesn't move anything, and Home starts with the same ones.
    assert.deepEqual((await personal.getMyHome()).saved.map(({ title }) => title), ["D", "B", "C", "A"]);
    await changes.markWatched({ showId: d });
    assert.deepEqual(await titles(), ["D", "B", "C", "A"]);

    // Another session of theirs, as on another device.
    const again = await handleAuthRequest(new Request(`${BASE}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": "10.9.1.1" },
      body: JSON.stringify({ email: person.email, password: person.password }),
    }));
    const cookie = again.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`))!.split(";")[0];
    assert.notEqual(cookie, person.cookie);
    withCookie(cookie);
    assert.deepEqual(await titles(), ["D", "B", "C", "A"]);
  });

  test("a show that's saved later comes first, and one that's removed comes back to its place", async () => {
    const person = await signedInPerson();
    withCookie(person.cookie);
    const [a, b, c] = await saveAll("A", "B", "C");
    await moved(a, "front");
    await saveAll("D", "E");
    assert.deepEqual(await titles(), ["E", "D", "A", "C", "B"]);
    await moved(b, { before: c });
    assert.deepEqual(await titles(), ["E", "D", "A", "B", "C"]);

    const removed = await changes.setWatchlisted({ showId: a, saved: false });
    assert.ok(removed.ok && removed.position === 3 && removed.addedAt);
    assert.deepEqual(await titles(), ["E", "D", "B", "C"]);
    const { addedAt, position } = removed;
    await changes.setWatchlisted({ showId: a, saved: true, addedAt, position });
    assert.deepEqual(await titles(), ["E", "D", "A", "B", "C"]);
    // Saved again meanwhile: it's the original entry, in its old place.
    await setWatchlisted(a, false);
    await setWatchlisted(a, true);
    assert.deepEqual(await titles(), ["A", "E", "D", "B", "C"]);
    await changes.setWatchlisted({ showId: a, saved: true, addedAt, position });
    assert.deepEqual(await titles(), ["E", "D", "A", "B", "C"]);
    // Saving it once more changes nothing.
    await setWatchlisted(a, true);
    assert.deepEqual(await titles(), ["E", "D", "A", "B", "C"]);
    for (const wrong of [0, -1, 1.5, "1", 3e9]) assert.deepEqual(await changes.setWatchlisted({ showId: a, saved: true, addedAt, position: wrong }), refused("invalid"));
  });

  test("everyone has an order of their own, and can only change that", async () => {
    const [one, two] = [await signedInPerson(), await signedInPerson()];
    withCookie(one.cookie);
    const [a, b, c] = await saveAll("A", "B", "C");
    withCookie(two.cookie);
    for (const id of [a, b]) await setWatchlisted(id, true);
    const rows = () => prisma.watchlistItem.findMany({ where: { userId: two.user.id }, orderBy: { showId: "asc" } });
    const before = await rows();

    withCookie(one.cookie);
    await moved(a, "front");
    assert.deepEqual(await titles(), ["A", "C", "B"]);
    await changes.moveOnWatchlist({ showId: b, place: "front", userId: two.user.id } as unknown);
    assert.deepEqual(await titles(), ["B", "A", "C"]);
    assert.deepEqual(await rows(), before, "the other person's are as they were");
    withCookie(two.cookie);
    assert.deepEqual(await titles(), ["B", "A"]);
    assert.deepEqual(await moved(a, "front"), ok);
    assert.deepEqual(await moved(c, "front"), refused("not-saved"), "only on the other one's list");
    assert.deepEqual(await moved(a, { before: c }), refused("not-saved"));
    assert.deepEqual(await titles(), ["A", "B"]);
    withCookie(one.cookie);
    assert.deepEqual(await titles(), ["B", "A", "C"]);

    requestHeaders = new Headers();
    assert.deepEqual(await moved(a, "front"), refused("signed-out"));
    withCookie(one.cookie);
    for (const place of ["back", null, {}, { before: "1" }, { before: a, after: b }, { after: 0 }, [a]]) assert.deepEqual(await moved(b, place), refused("invalid"));
    assert.deepEqual(await moved("x", "front"), refused("invalid"));
    assert.deepEqual(await titles(), ["B", "A", "C"]);
  });

  test("several moves at once leave every show in one place", async () => {
    const person = await signedInPerson();
    withCookie(person.cookie);
    const all = await saveAll("A", "B", "C", "D", "E", "F");
    const answers = await Promise.all([...all.map((id) => moved(id, "front")), setWatchlisted(all[2], false), ...all.slice(3).map((id) => moved(id, { after: all[0] }))]);
    assert.ok(answers.every((answer) => answer.ok || ("reason" in answer && answer.reason === "not-saved")), JSON.stringify(answers));
    const items = await prisma.watchlistItem.findMany({ where: { userId: person.user.id } });
    assert.equal(items.length, 5);
    assert.equal(new Set(items.map(({ position }) => position)).size, 5);
  });

  test("interested, not interested and neutral; simultaneous choices leave one", async () => {
    const { id } = await make("Lynx");
    const person = await signedInPerson();
    withCookie(person.cookie);
    for (const interest of ["INTERESTED", "INTERESTED", "NOT_INTERESTED", null, null] as const) {
      assert.deepEqual(await setInterest(id, interest), ok);
      assert.deepEqual(await corner(id), { watchlisted: false, interest, dropped: false });
    }
    assert.equal(await prisma.showInterest.count({ where: { userId: person.user.id } }), 0, "neutral is no row at all");
    const answers = await Promise.all(["INTERESTED", "NOT_INTERESTED", "INTERESTED", "NOT_INTERESTED"].map((interest) => setInterest(id, interest)));
    assert.deepEqual(answers, Array(4).fill(ok));
    assert.equal(await prisma.showInterest.count({ where: { userId: person.user.id } }), 1);
  });

  test("the Watchlist, interest and what was watched never change each other", async () => {
    const { id } = await make("Otter");
    const person = await signedInPerson();
    withCookie(person.cookie);
    const content = { isViewing: true, finishedOn: "2021-01-01", isRewatch: false, markWatched: false, rating: "4.25", review: "Lovely.", timeZone: "UTC" };
    const log = () => changes.addEntry({ item: { showId: id }, requestId: randomUUID(), content });
    assert.deepEqual(await log(), ok);
    const [before, library] = [await history(person.user.id), await personal.getMyLibrary()];
    assert.deepEqual(library[0].progress, { aired: 2, watched: 2 });

    // A show already watched is saved and removed like any other.
    await setWatchlisted(id, true);
    await setInterest(id, "NOT_INTERESTED");
    assert.deepEqual(await corner(id), { watchlisted: true, interest: "NOT_INTERESTED", dropped: false });
    await setWatchlisted(id, false);
    assert.deepEqual(await corner(id), { watchlisted: false, interest: "NOT_INTERESTED", dropped: false });
    await setWatchlisted(id, true);
    await setInterest(id, null);
    assert.equal(await history(person.user.id), before);
    assert.deepEqual(await personal.getMyLibrary(), library);

    // Watching, rewatching, unmarking and deleting leave both alone.
    await setInterest(id, "INTERESTED");
    await changes.unmarkWatched({ showId: id });
    await changes.markWatched({ showId: id });
    assert.deepEqual(await log(), ok);
    for (const { id } of (await fullDiary()).entries) await changes.deleteEntry(id);
    assert.deepEqual(await corner(id), { watchlisted: true, interest: "INTERESTED", dropped: false });
  });

  test("a saved or unwanted show isn't in the Library or Diary, and shows with the same title are told apart", async () => {
    withCookie((await signedInPerson()).cookie);
    for (const year of [2001, 2005]) {
      const { id } = await make("Badger", { premiereDate: new Date(Date.UTC(year, 5)) });
      await setWatchlisted(id, true);
      await setInterest(id, "NOT_INTERESTED");
    }
    assert.deepEqual(await titles(), ["Badger (2005)", "Badger (2001)"]);
    assert.deepEqual([await personal.getMyLibrary(), (await fullDiary()).entries], [[], []]);
  });

  test("a show stays saved when the catalog no longer lists its episodes", async () => {
    const { id } = await make("Dodo");
    withCookie((await signedInPerson()).cookie);
    await setWatchlisted(id, true);
    await prisma.episode.updateMany({ where: { season: { showId: id } }, data: { removedAt: new Date() } });
    await prisma.season.updateMany({ where: { showId: id }, data: { removedAt: new Date() } });
    assert.deepEqual(await titles(), ["Dodo"]);
    assert.deepEqual(await setWatchlisted(id, false), ok);
    assert.deepEqual(await setWatchlisted(id, true), ok);
  });

  test("nobody can see or change someone else's, and visitors can't change anything", async () => {
    const { id } = await make("Heron");
    const [a, b] = [await signedInPerson(), await signedInPerson()];
    withCookie(a.cookie);
    await setWatchlisted(id, true);
    await setInterest(id, "INTERESTED");
    withCookie(b.cookie);
    assert.deepEqual([await titles(), await ids(), await corner(id)], [[], [], { watchlisted: false, interest: null, dropped: false }]);
    await changes.setWatchlisted({ showId: id, saved: false, userId: a.user.id });
    await changes.setInterest({ showId: id, interest: null, userId: a.user.id });

    await prisma.session.updateMany({ where: { userId: b.user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    for (const cookie of ["", b.cookie, `${SESSION_COOKIE}=${a.user.id}`]) {
      withCookie(cookie);
      assert.deepEqual(await setWatchlisted(id, false), refused("signed-out"));
      assert.deepEqual(await setInterest(id, null), refused("signed-out"));
      assert.equal(await ids(), null);
      assert.match((await redirectedTo(personal.getMyWatchlist))!, /^\/sign-in\?next=%2Fwatchlist/);
    }
    withCookie(a.cookie);
    assert.deepEqual(await corner(id), { watchlisted: true, interest: "INTERESTED", dropped: false });
  });

  test("what doesn't exist or makes no sense is refused, and an outage is an error", async () => {
    const { id } = await make("Ibis");
    const person = await signedInPerson();
    withCookie(person.cookie);
    assert.deepEqual(await setWatchlisted(2_000_000_000, true), refused("not-found"));
    assert.deepEqual(await setInterest(2_000_000_000, "INTERESTED"), refused("not-found"));
    for (const sent of [null, {}, { showId: id }, { showId: String(id), saved: true }, { showId: id, saved: "yes" }, { showId: -1, saved: true }, { showId: 1e12, saved: true }]) {
      assert.deepEqual(await changes.setWatchlisted(sent), refused("invalid"));
    }
    for (const interest of ["LOVED", undefined, 1, ""]) assert.deepEqual(await changes.setInterest({ showId: id, interest }), refused("invalid"));
    assert.equal(await prisma.watchlistItem.count({ where: { userId: person.user.id } }) + await prisma.showInterest.count({ where: { userId: person.user.id } }), 0);

    relay.set("off");
    await assert.rejects(setWatchlisted(id, true));
    await assert.rejects(setInterest(id, "INTERESTED"));
    await assert.rejects(personal.getMyWatchlist());
    assert.equal((await personal.loadMyWatchlistIds()).ok, false, "the list of shows goes on without it");
  });

  test("deleting an account deletes them, but a saved show can't be deleted", async () => {
    const [saved, liked] = [await prisma.show.create({ data: { title: "Saved" } }), await prisma.show.create({ data: { title: "Liked" } })];
    const person = await signedInPerson();
    withCookie(person.cookie);
    await setWatchlisted(saved.id, true);
    await setInterest(liked.id, "INTERESTED");
    for (const { id } of [saved, liked]) await assert.rejects(prisma.show.delete({ where: { id } }));
    await prisma.user.delete({ where: { id: person.user.id } });
    const userId = person.user.id;
    assert.equal(await prisma.watchlistItem.count({ where: { userId } }) + await prisma.showInterest.count({ where: { userId } }), 0);
    for (const { id } of [saved, liked]) await prisma.show.delete({ where: { id } });
  });
});

describe("dropping and resuming", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const refused = (reason: string) => ({ ok: false, reason });
  const make = (title: string, episodes = 4) =>
    prisma.show.create({
      data: { title, seasons: { create: { seasonNumber: 1, episodes: { create: Array.from({ length: episodes }, (_, i) => ({ episodeNumber: i + 1, airDate: new Date("2020-01-05") })) } } } },
    });
  const watch = (showId: number, episodeNumber: number) => changes.markWatched({ showId, seasonNumber: 1, episodeNumber });
  const set = (showId: number, dropped: boolean) => changes.setDropped({ showId, dropped });
  const say = async (showId: number, dropped: boolean) => {
    const answer = await set(showId, dropped);
    assert.ok(answer.ok, JSON.stringify(answer));
    return answer.was;
  };
  const watching = async () => (await personal.getMyHome()).watching.map(({ title, next }) => `${title} ${next.code}`);
  const library = async () => Object.fromEntries((await personal.getMyLibrary()).map(({ title, status }) => [title, status]));
  // Everything else that's theirs, exactly as stored.
  const rest = async (userId: string) =>
    JSON.stringify([
      await prisma.watchLog.findMany({ where: { userId }, orderBy: { id: "asc" } }),
      await prisma.episodeWatch.findMany({ where: { userId }, orderBy: { episodeId: "asc" } }),
      await prisma.watchlistItem.findMany({ where: { userId }, orderBy: { showId: "asc" } }),
      await prisma.showInterest.findMany({ where: { userId }, orderBy: { showId: "asc" } }),
    ]);

  test("leaves Continue watching, and comes back with the same progress; nothing else changes", async () => {
    const [a, b] = [await make("Ash"), await make("Birch")];
    const person = await signedInPerson();
    withCookie(person.cookie);
    for (const episode of [1, 2]) await watch(a.id, episode);
    await watch(b.id, 1);
    await changes.setWatchlisted({ showId: a.id, saved: true });
    await changes.setInterest({ showId: a.id, interest: "INTERESTED" });
    const content = { isViewing: true, finishedOn: "2024-02-03", isRewatch: false, markWatched: false, rating: "4.5", review: "Good so far", timeZone: "UTC" };
    assert.deepEqual(await changes.addEntry({ item: { showId: a.id, seasonNumber: 1, episodeNumber: 2 }, requestId: randomUUID(), content }), { ok: true });
    const before = await rest(person.user.id);
    assert.deepEqual(await watching(), ["Birch S1 E2", "Ash S1 E3"]);

    for (let i = 0; i < 2; i++) {
      await say(a.id, true);
      assert.deepEqual(await watching(), ["Birch S1 E2"]);
      assert.deepEqual(await library(), { Ash: "DROPPED", Birch: "WATCHING" });
      const activity = await personal.getMyActivity({ showId: a.id });
      assert.ok(activity.signedIn);
      assert.equal(activity.show?.dropped, true);
      assert.equal(activity.watched.length, 2);
      const home = await personal.getMyHome();
      assert.deepEqual(home.saved, [], "nor is it something new to start");
      const [onWatchlist] = (await personal.getMyWatchlist()).shows;
      assert.deepEqual([onWatchlist.title, onWatchlist.dropped, onWatchlist.next?.code], ["Ash", true, "S1 E3"]);

      await say(a.id, false);
      assert.deepEqual(await watching(), ["Ash S1 E3", "Birch S1 E2"], "what was taken up again comes first");
      assert.deepEqual(await library(), { Ash: "WATCHING", Birch: "WATCHING" });
    }
    assert.equal(await rest(person.user.id), before);
  });

  test("undoing leaves no trace, and the same again keeps the first time", async () => {
    const show = await make("Cedar");
    const person = await signedInPerson();
    withCookie(person.cookie);
    await watch(show.id, 1);
    const rows = () => prisma.droppedShow.findMany({ where: { userId: person.user.id } });
    const undo = async (was: unknown) => assert.ok((await changes.setDropped({ showId: show.id, was })).ok);

    assert.equal(await say(show.id, false), null);
    assert.deepEqual(await rows(), [], "it wasn't dropped, so there's nothing to take up again");
    assert.equal(await say(show.id, true), null);
    const [dropped] = await rows();
    await say(show.id, true);
    assert.deepEqual(await rows(), [dropped]);
    const was = await say(show.id, false);
    assert.deepEqual(was, { droppedAt: dropped.droppedAt.toISOString(), resumedAt: null });
    const [resumed] = await rows();
    assert.ok(resumed.resumedAt);
    await undo(was);
    assert.deepEqual(await rows(), [dropped], "dropped since the same moment");

    await undo({ droppedAt: was!.droppedAt, resumedAt: resumed.resumedAt.toISOString() });
    await undo(await say(show.id, true));
    assert.deepEqual(await rows(), [resumed], "taken up again since the same moment");
    await undo({ droppedAt: new Date(Date.now() + 9 * DAY).toISOString(), resumedAt: null });
    assert.ok((await rows())[0].droppedAt <= new Date(), "never in the future");
    await undo(null);
    assert.deepEqual(await rows(), []);
    await undo(was);
    assert.deepEqual(await rows(), [], "undoing never adds one");

    await Promise.all([true, true, true].map((dropped) => set(show.id, dropped)));
    assert.equal((await rows()).length, 1);
  });

  test("marking an episode doesn't end a drop; watching the rest does, also for later seasons", async () => {
    const show = await make("Dogwood", 3);
    const person = await signedInPerson();
    withCookie(person.cookie);
    await watch(show.id, 1);
    // Said a while ago, when those three were out.
    await say(show.id, true);
    await prisma.droppedShow.updateMany({ where: { showId: show.id }, data: { droppedAt: new Date(Date.now() - 30 * DAY) } });
    await watch(show.id, 2);
    assert.deepEqual([await watching(), await library()], [[], { Dogwood: "DROPPED" }]);
    const last = await watch(show.id, 3);
    assert.deepEqual(await library(), { Dogwood: "FINISHED" });
    assert.deepEqual(await set(show.id, true), refused("nothing-left"));

    // Taking that back: dropped, as before.
    assert.ok(last.ok);
    await changes.undoMarkWatched(last.added);
    assert.deepEqual(await library(), { Dogwood: "DROPPED" });
    await watch(show.id, 3);

    // A new episode isn't what they had dropped.
    await prisma.season.create({ data: { showId: show.id, seasonNumber: 2, episodes: { create: { episodeNumber: 1, airDate: new Date(Date.now() - 5 * DAY) } } } });
    assert.deepEqual([await watching(), await library()], [["Dogwood S2 E1"], { Dogwood: "WATCHING" }]);
    await say(show.id, true);
    assert.deepEqual([await watching(), await library()], [[], { Dogwood: "DROPPED" }]);
  });

  test("the form for logging suggests what they're watching, and a drop outlasts unmarking everything", async () => {
    const [a, b] = [await make("Elm"), await make("Fir")];
    const person = await signedInPerson();
    withCookie(person.cookie);
    await watch(a.id, 1);
    await watch(b.id, 1);
    const suggested = async () => (await personal.getLogChoices())!.suggested?.showId;
    assert.equal(await suggested(), b.id);
    await say(b.id, true);
    assert.equal(await suggested(), a.id);
    await changes.unmarkWatched({ showId: b.id });
    assert.deepEqual(await library(), { Elm: "WATCHING", Fir: "DROPPED" }, "it can still be found");
    await say(b.id, false);
    assert.deepEqual(await library(), { Elm: "WATCHING" });
  });

  test("each person's own, in every session; refused where it makes no sense", async () => {
    const show = await make("Ginkgo");
    const [person, other] = [await signedInPerson(), await signedInPerson()];
    withCookie(other.cookie);
    await watch(show.id, 1);
    withCookie(person.cookie);
    assert.deepEqual(await set(show.id, true), refused("not-started"));
    await watch(show.id, 1);
    assert.ok((await changes.setDropped({ showId: show.id, dropped: true })).ok);
    for (const other of [{ userId: "x" }, { was: null }]) assert.deepEqual(await changes.setDropped({ showId: show.id, dropped: true, ...other }), refused("invalid"));
    assert.deepEqual((await prisma.droppedShow.findMany({ where: { showId: show.id } })).map(({ userId }) => userId), [person.user.id]);
    for (const dropped of ["DROPPED", undefined, 1, null]) assert.deepEqual(await changes.setDropped({ showId: show.id, dropped }), refused("invalid"));
    for (const showId of [0, "1", null]) assert.deepEqual(await changes.setDropped({ showId, dropped: true }), refused("invalid"));
    assert.deepEqual(await set(2_000_000_000, true), refused("not-found"));

    withCookie(other.cookie);
    assert.deepEqual(await library(), { Ginkgo: "WATCHING" });
    requestHeaders = new Headers();
    assert.deepEqual(await set(show.id, true), refused("signed-out"));
    await assert.rejects(prisma.show.delete({ where: { id: show.id } }));
    await prisma.user.delete({ where: { id: person.user.id } });
    assert.equal(await prisma.droppedShow.count({ where: { showId: show.id } }), 0);
    relay.set("off");
    withCookie(other.cookie);
    try {
      await assert.rejects(set(show.id, true));
    } finally {
      relay.set("on");
    }
  });
});

describe("entries", () => {
  const DAY = 24 * 60 * 60 * 1000;
  // Season 1 aired in 2020, 2021 and 2022; season 2 has one aired, one
  // upcoming and one without a date.
  async function show() {
    const { id } = await prisma.show.create({
      data: {
        title: "Delta",
        seasons: {
          create: [
            { seasonNumber: 1, episodes: { create: [1, 2, 3].map((n) => ({ episodeNumber: n, airDate: new Date(`${2019 + n}-01-05`) })) } },
            {
              seasonNumber: 2,
              episodes: { create: [{ episodeNumber: 1, airDate: new Date("2023-01-05") }, { episodeNumber: 2, airDate: new Date(Date.now() + 10 * DAY) }, { episodeNumber: 3 }] },
            },
          ],
        },
      },
    });
    return id;
  }
  const dayFromNow = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
  const content = (values: object = {}) => ({
    // As the form does: without saying so, something undated is just a rating or review.
    isViewing: "finishedOn" in values, finishedOn: null, isRewatch: false, markWatched: false, rating: "", review: "", timeZone: "UTC", ...values,
  });
  const add = (item: object, values: object, requestId: string = randomUUID()) => changes.addEntry({ item, requestId, content: content(values) });
  const activity = async (item: { showId: number; seasonNumber?: number; episodeNumber?: number }) => {
    const found = await personal.getMyActivity(item);
    assert.ok(found.signedIn);
    return found;
  };
  const start = async () => {
    const [showId, person] = [await show(), await signedInPerson()];
    withCookie(person.cookie);
    return { showId, person };
  };
  const ok = { ok: true };
  const refused = (reason: string) => ({ ok: false, reason });

  test("a viewing of a show marks what had aired by then: no dates or entries for its episodes", async () => {
    const { showId, person } = await start();
    assert.deepEqual(await add({ showId }, { finishedOn: "2021-06-01", rating: "4.50" }), ok);
    assert.deepEqual((await activity({ showId })).watched.sort(), ["1-1", "1-2"]);
    assert.deepEqual(await add({ showId, seasonNumber: 1 }, { finishedOn: dayFromNow(0) }), ok);
    assert.deepEqual((await activity({ showId })).watched.sort(), ["1-1", "1-2", "1-3"]);
    assert.deepEqual(await add({ showId }, { finishedOn: dayFromNow(0) }), ok);
    assert.deepEqual((await activity({ showId })).watched.sort(), ["1-1", "1-2", "1-3", "2-1"], "not what's upcoming or undated");
    const logs = await prisma.watchLog.findMany({ where: { userId: person.user.id } });
    assert.deepEqual(logs.map(({ scope }) => scope).sort(), ["SEASON", "SHOW", "SHOW"]);
    // Each page shows its own entries only.
    assert.equal((await activity({ showId })).entries.length, 2);
    assert.equal((await activity({ showId, seasonNumber: 1 })).entries.length, 1);
    assert.equal((await activity({ showId, seasonNumber: 1, episodeNumber: 1 })).entries.length, 0);
  });

  test("just a rating or review marks nothing as watched, unless asked to", async () => {
    const { showId } = await start();
    const episode = { showId, seasonNumber: 1, episodeNumber: 3 };
    assert.deepEqual(await add({ showId }, { rating: "0", isRewatch: true }), ok);
    assert.deepEqual(await add({ showId, seasonNumber: 1 }, { review: "So far so good" }), ok);
    assert.deepEqual(await add(episode, { rating: "2" }), ok);
    assert.deepEqual((await activity({ showId })).watched, []);
    const [{ version, id, ...entry }] = (await activity({ showId })).entries;
    assert.ok(id && version);
    assert.deepEqual(entry, { isViewing: false, finishedOn: null, saidRewatch: false, rating: "0", review: null });

    assert.deepEqual(await add(episode, { rating: "2", markWatched: true }), ok);
    assert.deepEqual((await activity({ showId })).watched, ["1-3"]);
    // Only a rating, so the mark can be taken back.
    assert.deepEqual(await changes.unmarkWatched(episode), { ok: true, kept: 0 });
    assert.deepEqual(await add({ showId }, { review: "All of it", markWatched: true }), ok);
    assert.deepEqual((await activity({ showId })).watched.sort(), ["1-1", "1-2", "1-3", "2-1"]);
  });

  test("a viewing without a date, rating or review: marks an episode, and a season or show only if asked to", async () => {
    const { showId } = await start();
    const season = { showId, seasonNumber: 1 };
    const undated = { isViewing: true };
    assert.deepEqual(await add({ showId }, undated), ok);
    assert.deepEqual(await add(season, { ...undated, isRewatch: true }), ok);
    assert.deepEqual((await activity({ showId })).watched, []);
    const [entry] = (await activity(season)).entries;
    assert.deepEqual([entry.isViewing, entry.finishedOn, entry.saidRewatch, entry.rating, entry.review], [true, null, true, null, null]);
    assert.deepEqual(await add({ ...season, episodeNumber: 2 }, undated), ok);
    assert.deepEqual((await activity({ showId })).watched, ["1-2"]);
    assert.deepEqual(await changes.unmarkWatched({ ...season, episodeNumber: 2 }), { ok: true, kept: 1 });
    assert.deepEqual(await add({ showId }, { ...undated, markWatched: true }), ok);
    assert.deepEqual((await activity({ showId })).watched.sort(), ["1-1", "1-2", "1-3", "2-1"], "what has aired by now");
    assert.equal((await activity({ ...season, episodeNumber: 1 })).entries.length, 0, "no entries for the episodes");
  });

  test("a rating becomes a viewing, and the other way around", async () => {
    const { showId } = await start();
    const episode = { showId, seasonNumber: 1, episodeNumber: 1 };
    await add(episode, { rating: "3" });
    const edit = async (values: object) => {
      const [{ id, version }] = (await activity(episode)).entries;
      return changes.editEntry({ id, version, content: content(values) });
    };
    assert.deepEqual(await edit({ finishedOn: "2020-01-05", isRewatch: true }), ok);
    assert.deepEqual((await activity(episode)).watched, ["1-1"]);
    assert.deepEqual(await edit({ rating: "3", isRewatch: true }), ok);
    const [entry] = (await activity(episode)).entries;
    assert.deepEqual([entry.isViewing, entry.finishedOn, entry.saidRewatch, entry.rating], [false, null, false, "3"]);
    assert.deepEqual((await activity(episode)).watched, ["1-1"], "still watched");
  });

  test("not before it first aired: the first known episode, or the episode itself", async () => {
    const { showId } = await start();
    const on = (item: object, finishedOn: string) => add({ showId, ...item }, { finishedOn });
    for (const [item, day] of [[{}, "2020-01-05"], [{ seasonNumber: 1 }, "2020-01-05"], [{ seasonNumber: 2 }, "2023-01-05"], [{ seasonNumber: 1, episodeNumber: 2 }, "2021-01-05"]] as const) {
      const { addDays } = await import("../../src/lib/personal/days");
      assert.deepEqual(await on(item, addDays(day, -1)), refused("too-early"), day);
      assert.deepEqual(await on(item, day), ok, day);
    }
    assert.deepEqual(await on({ seasonNumber: 2, episodeNumber: 3 }, "1912-01-01"), ok, "no air date, so nothing to go by");

    // The catalog can change: a date that was fine can stay, but not be chosen anew.
    const item = { showId, seasonNumber: 1, episodeNumber: 2 };
    const [{ id, version }] = (await activity(item)).entries;
    await prisma.episode.updateMany({ where: { episodeNumber: 2, season: { showId, seasonNumber: 1 } }, data: { airDate: new Date("2021-02-01") } });
    const edit = (values: object) => changes.editEntry({ id, version, content: content(values) });
    assert.deepEqual(await edit({ finishedOn: "2021-01-06" }), refused("too-early"));
    assert.deepEqual(await edit({ finishedOn: "2021-01-05", rating: "4" }), ok);
  });

  test("order and rewatches follow the dates, whatever is added, edited or deleted", async () => {
    const { showId } = await start();
    const { isRewatch } = await import("../../src/lib/personal/entry");
    const history = async () => {
      const { entries } = await activity({ showId });
      return entries.map((entry) => `${entry.finishedOn ?? "none"} ${entry.review}${isRewatch(entry, entries) ? " again" : ""}`);
    };
    const edit = async (review: string, values: object) => {
      const { id, version } = (await activity({ showId })).entries.find((entry) => entry.review === review)!;
      assert.deepEqual(await changes.editEntry({ id, version, content: content({ review, ...values }) }), ok);
    };
    for (const values of [
      { finishedOn: "2024-01-01", review: "a" }, { review: "b" }, { finishedOn: "2022-01-01", review: "c" },
      { finishedOn: "2024-01-01", review: "d" }, { isViewing: true, isRewatch: true, review: "e" },
    ]) assert.deepEqual(await add({ showId }, values), ok);
    assert.deepEqual(await history(), ["none e again", "none b", "2024-01-01 d again", "2024-01-01 a again", "2022-01-01 c"]);
    await edit("c", { finishedOn: "2025-01-01" });
    assert.deepEqual(await history(), ["none e again", "none b", "2025-01-01 c again", "2024-01-01 d again", "2024-01-01 a"]);
    await edit("a", { finishedOn: "2024-01-01", isRewatch: true });
    assert.equal((await history()).at(-1), "2024-01-01 a again", "seen before, but not here");
    const first = (await activity({ showId })).entries.at(-1)!;
    await changes.deleteEntry(first.id);
    assert.deepEqual(await history(), ["none e again", "none b", "2025-01-01 c again", "2024-01-01 d"]);
    await add({ showId }, { isViewing: true, review: "f" });
    await add({ showId }, { review: "g" });
    assert.deepEqual((await history()).slice(0, 4), ["none g", "none e again", "none f", "none b"], "the rewatch above the newer first viewing");
  });

  test("rewatches are new entries, and earlier ones stay as they were", async () => {
    const { showId } = await start();
    const item = { showId, seasonNumber: 1, episodeNumber: 1 };
    const digits = `3.${"1415926535".repeat(30)}`.replace(/0+$/, "");
    await add(item, { finishedOn: "2021-01-01", rating: "5", review: "The best" });
    await add(item, { finishedOn: "2024-01-01", rating: digits, isRewatch: true });
    await add(item, { review: "No idea when" });
    const { entries } = await activity(item);
    assert.deepEqual(
      entries.map(({ finishedOn, rating, review, saidRewatch }) => [finishedOn, rating, review, saidRewatch]),
      [[null, null, "No idea when", false], ["2024-01-01", digits, null, true], ["2021-01-01", "5", "The best", false]],
    );
    // As many digits as the form accepts.
    const longest = `4.${"7".repeat(998)}`;
    await add(item, { finishedOn: "2025-01-01", rating: longest });
    assert.equal((await activity(item)).entries[1].rating, longest);
  });

  test("today where you are is fine, tomorrow isn't", async () => {
    const { showId } = await start();
    const zones = ["Pacific/Kiritimati", "Pacific/Honolulu"]; // never on the same day
    const { todayIn, addDays } = await import("../../src/lib/personal/days");
    for (const timeZone of zones) {
      const today = todayIn(timeZone);
      assert.deepEqual(await add({ showId }, { finishedOn: today, timeZone }), ok, timeZone);
      assert.deepEqual(await add({ showId }, { finishedOn: addDays(today, 1), timeZone }), refused("future"), timeZone);
    }
    assert.deepEqual(await add({ showId }, { finishedOn: dayFromNow(1), timeZone: "Made/Up" }), refused("future"));
  });

  test("sending the same form again, also at once, adds one entry with what was sent last", async () => {
    const { showId } = await start();
    const requestId = randomUUID();
    const answers = await Promise.all(Array.from({ length: 5 }, () => add({ showId }, { rating: "4", finishedOn: "2024-01-01" }, requestId)));
    assert.ok(answers.every((answer) => answer.ok));
    await add({ showId }, { rating: "4.5", finishedOn: "2024-01-01" }, requestId);
    const { entries } = await activity({ showId });
    assert.deepEqual(entries.map(({ rating }) => rating), ["4.5"]);
  });

  test("editing changes that entry only, and never overwrites a newer version", async () => {
    const { showId } = await start();
    await add({ showId }, { rating: "3" });
    await add({ showId }, { finishedOn: "2021-06-01", rating: "2" });
    const [undated, dated] = (await activity({ showId })).entries;
    await changes.unmarkWatched({ showId });
    const edit = (entry: { id: number; version: string }, values: object) =>
      changes.editEntry({ id: entry.id, version: entry.version, content: content(values) });

    // The same date doesn't bring back marks; a new one adds them.
    assert.deepEqual(await edit(dated, { finishedOn: "2021-06-01", rating: "2.5" }), ok);
    assert.deepEqual((await activity({ showId })).watched, []);
    assert.deepEqual(await edit(dated, { finishedOn: "2021-06-01", rating: "1" }), refused("changed"));
    assert.deepEqual(await edit(undated, { finishedOn: "2020-06-01", rating: "3" }), ok);
    const after = await activity({ showId });
    assert.deepEqual(after.watched, ["1-1"]);
    assert.deepEqual(after.entries.map(({ rating }) => rating), ["2.5", "3"]);

    assert.deepEqual(await edit(after.entries[0], {}), refused("invalid"), "can't be emptied");
    assert.deepEqual(await changes.deleteEntry(dated.id), ok);
    assert.deepEqual(await changes.deleteEntry(dated.id), ok, "already gone");
    assert.deepEqual(await edit(after.entries[0], { rating: "1" }), refused("gone"));
    assert.deepEqual((await activity({ showId })).entries.map(({ id }) => id), [undated.id]);
    assert.deepEqual((await activity({ showId })).watched, ["1-1"], "deleting an entry leaves the marks");
  });

  test("the diary: undated first, rewatches above first viewings of the same item only, then by date", async () => {
    const [{ showId }, other] = [await start(), await show()];
    const season = { showId, seasonNumber: 1 };
    const undated = { isViewing: true };
    for (const [item, values] of [
      [{ showId }, { ...undated, review: "a1" }], [{ showId: other }, { ...undated, isRewatch: true, review: "b1" }],
      [{ showId }, { ...undated, isRewatch: true, review: "a2" }], [season, { ...undated, review: "s" }],
      [{ showId: other }, { finishedOn: "2024-01-01", review: "b2" }], [{ showId }, { review: "a3" }],
      [{ showId }, { ...undated, review: "a4" }], [{ showId: other }, { finishedOn: "2023-01-01", isRewatch: true, review: "b3" }],
    ] as const) assert.deepEqual(await add(item, values), ok);
    const { entries } = await fullDiary();
    // By creation: a4 a3 s a2 b1 a1. Only a4 and a2, about the same show, swap.
    assert.deepEqual(entries.map((entry) => `${entry.review}${entry.rewatch ? " again" : ""}`), ["a2 again", "a3", "s", "a4", "b1 again", "a1", "b2 again", "b3 again"]);
    const corner = (await activity({ showId })).entries.map(({ review }) => review);
    assert.deepEqual(corner, entries.map(({ review }) => review).filter((review) => corner.includes(review)), "the same order in their corner");
  });

  test("the diary gives its form what the item's own page would, and edits and deletes the same way", async () => {
    const { showId, person } = await start();
    const season2 = { showId, seasonNumber: 2 };
    const undatedEpisode = { ...season2, episodeNumber: 3 };
    await add({ showId }, { finishedOn: "2021-06-01", rating: "4.3333333333333333333333", review: "a" });
    await add({ showId }, { finishedOn: "2024-06-01", review: "b" });
    await add(season2, { rating: "0" });
    await add(undatedEpisode, { review: "c" });
    const diary = await fullDiary();
    const facts = diary.entries.map(({ about, rewatch }) => [diary.items[about].item, diary.items[about].firstAired, diary.items[about].aired, diary.items[about].unwatched, diary.items[about].viewings.length, rewatch]);
    assert.deepEqual(facts, [
      [undatedEpisode, null, 0, true, 0, false], // no air date is made up
      [season2, "2023-01-05", 1, false, 0, false],
      [{ showId }, "2020-01-05", 4, false, 2, true],
      [{ showId }, "2020-01-05", 4, false, 2, false],
    ]);
    const asInCorner = async (item: Parameters<typeof activity>[0]) => (await activity(item)).entries;
    const plain = ({ id, isViewing, finishedOn, saidRewatch, rating, review, version }: (typeof diary.entries)[number]) => ({ id, isViewing, finishedOn, saidRewatch, rating, review, version });
    assert.deepEqual(diary.entries.slice(2).map(plain), await asInCorner({ showId }), "the same, version included");

    // Another person's marks and viewings don't show in it.
    withCookie((await signedInPerson()).cookie);
    await add({ showId }, { finishedOn: "2020-02-01" });
    withCookie(person.cookie);
    assert.deepEqual(await fullDiary(), diary);

    const first = diary.entries[3];
    assert.deepEqual(await changes.editEntry({ id: first.id, version: first.version, content: content({ finishedOn: "2025-01-01", rating: first.rating!, review: "a" }) }), ok);
    const after = await fullDiary();
    assert.deepEqual(after.entries.slice(2).map(({ review, rewatch, rating }) => [review, rewatch, rating]), [["a", true, "4.3333333333333333333333"], ["b", false, null]]);
    assert.deepEqual(await changes.editEntry({ id: first.id, version: first.version, content: content({ rating: "1" }) }), refused("changed"), "from an old page");
    await changes.deleteEntry(first.id);
    assert.deepEqual((await fullDiary()).entries.map(({ review }) => review), ["c", null, "b"]);
  });

  test("a long diary comes by month, and undated entries in pages, without losing or repeating anything", async () => {
    const { showId, person } = await start();
    await prisma.watchLog.createMany({
      data: Array.from({ length: 180 }, (_, i) => ({
        userId: person.user.id, scope: "SHOW" as const, showId, isViewing: true, requestId: randomUUID(),
        finishedOn: i % 3 !== 0 ? null : new Date(Date.UTC(2021, 0, 1 + (i % 50))),
      })),
    });
    const { entries: all } = await fullDiary();
    assert.equal(new Set(all.map(({ id }) => id)).size, 180);
    assert.ok(all.slice(0, 120).every(({ finishedOn }) => finishedOn === null));
    assert.equal(all.filter(({ finishedOn, rewatch }) => finishedOn && !rewatch).length, 1, "one first viewing, the earliest");
    assert.equal(all.at(-1)!.rewatch, false);
    const january = await personal.getMyDiary({ month: "2021-01", page: 3 });
    assert.deepEqual([january.earlier, january.later, january.undated.length, january.pages], [null, "2021-02", 20, 3]);
    assert.ok(january.entries.length > 0 && january.entries.every(({ finishedOn }) => finishedOn!.startsWith("2021-01")));
    for (const [wanted, page] of [[0, 1], [-5, 1], [99, 3], [1.5, 1], [NaN, 1], [Infinity, 1]]) assert.equal((await personal.getMyDiary({ page: wanted })).page, page);
  });

  test("what's up next is the same everywhere, and follows each change", async () => {
    const { showId } = await start();
    const next = async () => {
      const [home, { suggested }] = [await personal.getMyHome(), (await personal.getLogChoices())!];
      const code = home.watching[0]?.next.code ?? null;
      assert.equal(suggested && suggested.episodeNumber !== undefined ? `S${suggested.seasonNumber} E${suggested.episodeNumber}` : null, code);
      return code;
    };
    assert.equal(await next(), null, "nothing started");
    await changes.markWatched({ showId, seasonNumber: 1, episodeNumber: 2 });
    assert.equal(await next(), "S1 E3", "after the latest one watched");
    const { watching: [show] } = await personal.getMyHome();
    assert.deepEqual([show.season.watched, show.season.at, show.season.left, show.isLast], [[false, true, false], 2, 2, false]);
    await changes.markWatched({ showId, seasonNumber: 2, episodeNumber: 1 });
    assert.equal(await next(), "S1 E1", "then what was missed");
    await changes.markWatched({ showId });
    assert.equal(await next(), null, "one without an air date isn't suggested");
  });

  test("marking up to an episode takes in the seasons before it, and can be undone", async () => {
    const { showId } = await start();
    const watched = async () => { const now = await activity({ showId }); return now.watched.sort(); };
    await changes.markWatched({ showId, seasonNumber: 1, episodeNumber: 1 });
    const answer = await changes.markWatchedUpTo({ showId, seasonNumber: 2, episodeNumber: 1 });
    assert.ok(answer.ok);
    assert.equal(answer.added.length, 3, "not the one that was marked already");
    assert.deepEqual(await watched(), ["1-1", "1-2", "1-3", "2-1"]);
    await changes.undoMarkWatched(answer.added);
    assert.deepEqual(await watched(), ["1-1"]);
    for (const item of [{ showId }, { showId, seasonNumber: 1 }, { showId, seasonNumber: 9, episodeNumber: 1 }, null]) assert.deepEqual(await changes.markWatchedUpTo(item), refused("not-found"));
    withCookie("");
    assert.deepEqual(await changes.markWatchedUpTo({ showId, seasonNumber: 1, episodeNumber: 1 }), refused("signed-out"));
    assert.deepEqual([await personal.getLogChoices(), await personal.getLogShow(showId, 1)], [null, null]);
  });

  test("the form for logging from any page knows the same as the item's own page", async () => {
    const { showId } = await start();
    await add({ showId }, { finishedOn: "2021-06-01", markWatched: true });
    await add({ showId, seasonNumber: 2 }, { review: "x" });
    const { items } = await personal.getMyShowEntries(showId);
    const show = (await personal.getLogShow(showId, 2))!;
    for (const { item, viewings, firstAired, aired, unwatched } of Object.values(items)) {
      const same = item.seasonNumber === undefined ? show : show.season!;
      assert.deepEqual([same.viewings, same.firstAired, same.aired, same.unwatched], [viewings, firstAired, aired, unwatched]);
    }
    assert.equal(await personal.getLogShow(2_000_000_000, null), undefined);
  });

  test("the page of a season or episode has its own entries, and knows what's up next in the show", async () => {
    const { showId } = await start();
    const about = { season: { showId, seasonNumber: 1 }, episode: { showId, seasonNumber: 1, episodeNumber: 2 } };
    await add({ showId }, { review: "show" });
    await add({ showId, seasonNumber: 2 }, { review: "other season" });
    await add(about.season, { review: "season" });
    await add({ showId, seasonNumber: 1, episodeNumber: 1 }, { review: "other episode" });
    await add(about.episode, { review: "episode" });
    const season = await prisma.season.findFirstOrThrow({ where: { showId, seasonNumber: 1 }, include: { episodes: { where: { episodeNumber: 2 } } } });
    const reviews = async (within: Parameters<typeof personal.getMyShowEntries>[1]) => (await personal.getMyShowEntries(showId, within)).entries.map(({ review }) => review).sort();
    assert.deepEqual(await reviews({ seasonId: season.id }), ["episode", "other episode", "season"]);
    assert.deepEqual(await reviews({ episodeId: season.episodes[0].id }), ["episode"]);

    await changes.markWatchedUpTo({ showId, seasonNumber: 1, episodeNumber: 3 });
    assert.equal(await personal.getMyNext(showId), "2-1");
    withCookie((await signedInPerson()).cookie);
    assert.deepEqual([await reviews({ seasonId: season.id }), await reviews({ episodeId: season.episodes[0].id })], [[], []], "someone else has none");
    withCookie("");
    assert.deepEqual([await reviews({ seasonId: season.id }), await personal.getMyNext(showId)], [[], null], "and neither do visitors");
  });

  test("the library counts aired episodes, of one's own marks", async () => {
    const { showId } = await start();
    const progress = async () => (await personal.getMyLibrary()).map((show) => [show.id, show.progress.watched, show.progress.aired]);
    await add({ showId }, { rating: "3" });
    assert.deepEqual(await progress(), [[showId, 0, 4]], "rated, not watched");
    await changes.markWatched({ showId, seasonNumber: 1 });
    await changes.markWatched({ showId, seasonNumber: 2, episodeNumber: 3 }); // without an air date: doesn't count
    assert.deepEqual(await progress(), [[showId, 3, 4]]);
    withCookie((await signedInPerson()).cookie);
    await changes.markWatched({ showId, seasonNumber: 1, episodeNumber: 1 });
    assert.deepEqual(await progress(), [[showId, 1, 4]]);
  });

  test("nobody can see, change or delete someone else's", async () => {
    const { showId, person } = await start();
    await add({ showId }, { rating: "3", review: "mine" });
    const [entry] = (await activity({ showId })).entries;
    const before = await prisma.watchLog.findUniqueOrThrow({ where: { id: entry.id } });

    withCookie((await signedInPerson()).cookie);
    assert.deepEqual((await activity({ showId })).entries, []);
    const theirs = { id: entry.id, version: entry.version, content: content({ rating: "0" }), userId: person.user.id };
    assert.deepEqual(await changes.editEntry(theirs), refused("gone"));
    await changes.deleteEntry(entry.id);
    // Nor by reusing the ID of their form.
    await add({ showId }, { rating: "1" }, before.requestId);
    assert.deepEqual(await prisma.watchLog.findUniqueOrThrow({ where: { id: entry.id } }), before);

    withCookie("");
    assert.deepEqual(await add({ showId }, { rating: "1" }), refused("signed-out"));
    assert.deepEqual(await changes.editEntry(theirs), refused("signed-out"));
    assert.deepEqual(await changes.deleteEntry(entry.id), refused("signed-out"));
    assert.deepEqual(await prisma.watchLog.findUniqueOrThrow({ where: { id: entry.id } }), before);
  });

  test("what makes no sense is refused", async () => {
    const { showId, person } = await start();
    for (const values of [
      {}, { review: " \n " }, { isRewatch: true }, { rating: "5.0000000000000000000000001" }, { rating: "-1" }, { rating: "NaN" }, { rating: 4 },
      { rating: `4.${"1".repeat(999)}` }, { review: "x".repeat(10_001) }, { finishedOn: "2023-02-30", rating: "1" }, { finishedOn: "0912-01-01" }, { isViewing: false, finishedOn: "2024-01-01", rating: "1" }, { isViewing: "yes" }, { markWatched: true }, { rating: "1", markWatched: 1 },
      { finishedOn: "2023-01-01T00:00:00Z" }, { finishedOn: { gt: "" } }, { rating: "1", timeZone: null },
    ]) {
      assert.deepEqual(await add({ showId }, values), refused("invalid"), JSON.stringify(values).slice(0, 80));
    }
    for (const sent of [null, {}, "x", { item: { showId }, content: content({ rating: "1" }) }, { item: { showId }, requestId: "1", content: content({ rating: "1" }) }]) {
      assert.deepEqual(await changes.addEntry(sent), refused("invalid"));
      assert.deepEqual(await changes.editEntry(sent), refused("invalid"));
      assert.deepEqual(await changes.deleteEntry(sent), refused("invalid"));
    }
    assert.deepEqual(await add({ showId, seasonNumber: 2, episodeNumber: 2 }, { rating: "1" }), refused("upcoming"));
    assert.deepEqual(await add({ showId, seasonNumber: 9 }, { rating: "1" }), refused("not-found"));
    assert.equal(await prisma.watchLog.count({ where: { userId: person.user.id } }), 0);

    // Characters are counted as the database does: an emoji is one.
    assert.deepEqual(await add({ showId }, { review: "👍".repeat(10_000) }), ok);
  });

  test("a failure saves nothing at all", async () => {
    const { showId, person } = await start();
    // The marks can't be saved, so the entry isn't either.
    await prisma.$executeRawUnsafe('ALTER TABLE "EpisodeWatch" ADD CONSTRAINT "test_refusal" CHECK (false) NOT VALID');
    try {
      await assert.rejects(add({ showId }, { finishedOn: "2024-01-01" }));
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE "EpisodeWatch" DROP CONSTRAINT "test_refusal"');
    }
    assert.equal(await prisma.watchLog.count({ where: { userId: person.user.id } }), 0);
    relay.set("off");
    await assert.rejects(add({ showId }, { rating: "1" }));
  });
});
