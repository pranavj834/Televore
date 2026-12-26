// Run with: npm run test:e2e
//
// Needs PostgreSQL running, Edge or Chrome, and "npm run dev" NOT running
// (Next.js allows one at a time). It uses a database of its own, with the 40
// shows of catalog.json, and breaks the connection to it rather than the database.

import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { App, Browser, buildForProduction, DatabaseRelay, sleep, waitFor, type AppMode } from "./helpers";
import { createTestDatabase, importFirstShows } from "../integration/setup";

const RETRY = 'main button[type="button"]';
const RESULTS = "main ul.divide-y li"; // not the letters above it

let database: Awaited<ReturnType<typeof createTestDatabase>>;
before(async () => {
  database = await createTestDatabase();
  await importFirstShows(database.url);
});
after(() => database?.drop());

for (const mode of ["development", "production"] as AppMode[]) {
  describe(mode, () => {
    let relay: DatabaseRelay;
    let app: App;
    let browser: Browser;

    before(async () => {
      if (mode === "production") await buildForProduction();
      relay = new DatabaseRelay(database.url);
      app = new App(mode, mode === "development" ? 4331 : 4332, await relay.start());
      await app.ready();
      browser = await Browser.launch();
      // The first visit in development also compiles the page.
      await browser.open(`${app.url}/shows`);
      await waitFor("the shows", async () => (await browser.count(RESULTS)) > 0, 60_000);
    });

    after(async () => {
      await browser?.stop();
      app?.stop();
      relay?.stop();
    });

    // So that one failing test doesn't make the next ones fail.
    afterEach(() => relay.set("on"));

    const openShows = async (search = "") => {
      relay.set("on");
      await browser.open(`${app.url}/shows${search}`);
      await waitFor("results", async () => (await browser.count(RESULTS)) > 0);
    };

    test("searching, going back and starting again", async () => {
      await openShows();
      assert.equal(await browser.count(RESULTS), 40);

      await browser.type("saul goodman");
      await browser.pressEnter();
      await browser.waitForText("2 shows found for “saul goodman”");
      assert.match(await browser.text(RESULTS), /Better Call Saul\s+2015 · United States · AMC\s+Character: “Saul Goodman”/);
      assert.equal(await browser.location(), "/shows?q=saul+goodman");

      await browser.type("xyzzy");
      await browser.pressEnter();
      await browser.waitForText("No shows found for “xyzzy”");

      await browser.run("history.back()");
      await browser.waitForText("2 shows found");
      assert.equal(await browser.field(), "saul goodman");

      await browser.click('nav a[href="/shows"]');
      await waitFor("all shows", async () => (await browser.count(RESULTS)) === 40);
      assert.equal(await browser.field(), "");
    });

    test("searches in other alphabets and by description", async () => {
      for (const [search, title, reason] of [
        ["Дарк", "Dark", "Title sounds like “дарк”"],
        ["進撃の巨人", "Attack on Titan", "Title in another language"],
        ["chemistry teacher", "Breaking Bad", "Description mentions “chemistry”"],
      ]) {
        await openShows(`?q=${encodeURIComponent(search)}`);
        const first = await browser.text(RESULTS);
        assert.ok(first.startsWith(title) && first.includes(reason), first);
      }
    });

    test("database unavailable: explains, keeps the search, and recovers", async () => {
      await openShows("?q=dark");
      relay.set("off");
      await browser.type("privatewords");
      await browser.pressEnter();
      await browser.waitForText("can’t reach the show list", '[role="alert"]');
      assert.equal(await browser.field(), "privatewords");
      assert.equal(await browser.count("nav"), 1);
      const firstMessage = await browser.text('[role="alert"]');

      // Text that was typed but not searched for yet must survive retrying.
      await browser.type("heisenberg");
      await browser.click(RETRY);
      await waitFor("a new error code", async () =>
        (await browser.text('[role="alert"]')) !== firstMessage);
      assert.equal(await browser.field(), "heisenberg");

      relay.set("on");
      await browser.click(RETRY);
      await browser.waitForText("No shows found for “privatewords”");
      assert.equal(await browser.field(), "heisenberg");
      await browser.pressEnter();
      await browser.waitForText("Breaking Bad", RESULTS);
    });

    test("errors are logged for debugging, without private details", async () => {
      relay.set("off");
      await browser.open(`${app.url}/shows?q=privatewords`);
      await browser.waitForText("Error code:", '[role="alert"]');
      const code = (await browser.text('[role="alert"]')).match(/Error code: (\w+)/)![1];

      const entry = app.errorLog().find((line) => line.reference === code);
      assert.ok(entry, "the code on the page is in the log");
      assert.equal(entry.problem, "unavailable");
      assert.equal(entry.where, "/shows");
      assert.ok(entry.time && entry.message && entry.stack);
      assert.ok(!JSON.stringify(app.errorLog()).includes("privatewords"));
      if (relay.password.length > 3) assert.ok(!app.log.includes(relay.password));

      const text = await browser.text();
      assert.doesNotMatch(text, /ECONN|127\.0\.0\.1|postgres|prisma|node_modules/i);
      if (mode === "production") {
        const html = await (await fetch(`${app.url}/shows?q=privatewords`)).text();
        assert.doesNotMatch(html, /ECONN|127\.0\.0\.1|postgres|prisma/i);
      }
      relay.set("on");
    });

    test("slow database: shows that it is loading, then the results", async () => {
      await openShows();
      relay.set("slow");
      await browser.type("office");
      await browser.pressEnter();
      await browser.waitForText("Loading shows…", '[role="status"]');
      assert.equal(await browser.field(), "office");
      await browser.waitForText("The Office", RESULTS);
      relay.set("on");
    });

    test("frozen database: gives up, and allows one retry at a time", async () => {
      await openShows();
      relay.set("frozen");
      await browser.type("sherlock");
      await browser.pressEnter();
      await browser.waitForText("taking longer than usual", '[role="status"]');
      await browser.waitForText("taking too long", '[role="alert"]', 25_000);

      // Next.js also preloads the pages in the navbar, which doesn't count.
      const countRequests = () =>
        browser.requests.filter((url) => url.includes("/shows?q=sherlock")).length;
      const before = countRequests();
      await browser.click(RETRY, 5);
      await browser.waitForText("Trying again…", RETRY);
      assert.equal(await browser.run(`document.querySelector('${RETRY}').ariaDisabled`), "true");
      await browser.click(RETRY, 5);
      await sleep(500);
      assert.equal(countRequests() - before, 1);

      // Once that attempt has failed, the button works again.
      await browser.waitForText("Try again", RETRY, 25_000);
      relay.set("on");
      await browser.click(RETRY);
      await browser.waitForText("Sherlock", RESULTS);
      assert.equal(await browser.field(), "sherlock");
    });

    test("unknown pages show the custom 404 page", async () => {
      const response = await fetch(`${app.url}/no-such-page`);
      assert.equal(response.status, 404);
      await browser.open(`${app.url}/no-such-page`);
      await browser.waitForText("Page not found", "h1");
      assert.equal(await browser.count("nav"), 1);
      await browser.click('main a[href="/shows"]');
      await waitFor("the shows", async () => (await browser.count(RESULTS)) === 40);
    });

    // Nothing outside the app can make these fail, so break a browser function
    // that only the part in question uses.
    test("an unexpected error on a page shows the error page", async () => {
      const undo = await browser.runFirst(`{
        const original = document.createElement;
        document.createElement = function (tag, ...rest) {
          if (tag === "form" && !window.isFixed) throw new Error("secret detail");
          return original.call(this, tag, ...rest);
        };
      }`);
      await browser.open(app.url);
      await browser.waitForText("Welcome", "h1");
      // Until React has taken over the page, links reload it instead.
      await waitFor("React", () => browser.run<boolean>(
        `Object.keys(document.querySelector("nav a")).some((key) => key.startsWith("__react"))`,
      ));
      await browser.click('nav a[href="/shows"]');
      await browser.waitForText("Something went wrong", "h1");
      assert.equal(await browser.count("nav"), 1);
      assert.equal(await browser.count('main [role="alert"]'), 1);
      assert.doesNotMatch(await browser.text("main"), /secret detail/);

      // Trying again while it is still broken shows the same page.
      await browser.click(RETRY);
      await sleep(1_000);
      await browser.waitForText("Try again", RETRY);

      await browser.run("window.isFixed = true");
      await browser.click(RETRY);
      await waitFor("the shows", async () => (await browser.count(RESULTS)) === 40);
      await undo();
    });

    test("an error in the navbar shows the global error page", async () => {
      const undo = await browser.runFirst(`{
        const original = Array.prototype.map;
        Array.prototype.map = function (...args) {
          if (this[0]?.label === "Home" && !window.isFixed) throw new Error("secret detail");
          return original.apply(this, args);
        };
      }`);
      await browser.open(app.url);
      await browser.waitForText("Afterwatch couldn’t start", "h1");
      assert.equal(await browser.count('[role="alert"]'), 1);
      assert.equal(await browser.run("document.documentElement.lang"), "en");
      assert.doesNotMatch(await browser.text("main"), /secret detail/);

      await browser.run("window.isFixed = true");
      await browser.click(RETRY);
      await browser.waitForText("Welcome to Afterwatch", "h1");
      await undo();
    });

    // --- Show, season and episode pages ------------------------------------

    // The address of a show's page, found through the list as a visitor would.
    const showUrl = async (title: string) => {
      await openShows(`?q=${encodeURIComponent(title)}`);
      const href = await browser.run<string>(`[...document.querySelectorAll("main li a")]
        .find((link) => link.innerText.startsWith(${JSON.stringify(title)}))?.getAttribute("href")`);
      assert.match(href, /^\/shows\/[0-9]+$/);
      return href;
    };
    const openPage = async (path: string, heading: string) => {
      await browser.open(app.url + path);
      await browser.waitForText(heading, "h1", 60_000);
    };
    const SEASON_1 = '#season-1 button[aria-expanded]';
    const isOpen = (selector: string) => browser.run<string>(`document.querySelector('${selector}').ariaExpanded`);

    test("from the list to a show, its seasons and episodes, and back", async () => {
      const show = await showUrl("Breaking Bad");
      await browser.run(`document.querySelector('main li a[href="${show}"]').click()`);
      await browser.waitForText("Breaking Bad", "h1", 60_000);
      assert.equal(await browser.location(), show);
      assert.equal(await browser.run("document.title"), "Breaking Bad | Afterwatch");
      const details = await browser.text("main");
      assert.match(details, /9\.2\s*\/ 10/);
      assert.match(details, /Jan 20, 2008/); // shown in UTC, not the server's time zone
      assert.equal(
        await browser.run(`[...document.querySelectorAll('section[aria-labelledby="seasons-heading"] h3 .block.font-display')].map((name) => name.textContent).join()`),
        "Season 1,Season 2,Season 3,Season 4,Season 5",
      );
      assert.ok(await browser.run(`!!document.querySelector('a[href="https://www.tvmaze.com/shows/169"]')`));

      // A season opens in place, and closes again.
      await browser.waitForReact(SEASON_1);
      assert.equal(await browser.count("#season-1 [inert] a"), 7);
      await browser.click(SEASON_1);
      await waitFor("season 1 to open", async () => (await isOpen(SEASON_1)) === "true");
      assert.equal(await browser.count("#season-1 [inert]"), 0);
      assert.equal(await browser.location(), show);

      // A season's page opens directly, without opening it here first.
      await browser.click('#season-3 h3 + a');
      await browser.waitForText("Season 3", "h1");
      assert.match(await browser.location(), /^\/shows\/\d+\/seasons\/3-\d+$/);
      assert.match(await browser.text('nav[aria-label="Seasons"]'), /Previous season\s+Season 2[\s\S]*Next season →\s+Season 4/i);
      assert.equal(await browser.count('section[aria-labelledby="episodes-heading"] li a'), 13);

      // Going back finds season 1 still open.
      await browser.run("history.back()");
      await browser.waitForText("Breaking Bad", "h1");
      await waitFor("season 1 open", async () => (await isOpen(SEASON_1)) === "true");

      await browser.click(`#season-1 a[href*="/episodes/1-"]`);
      await browser.waitForText("Pilot", "h1");
      assert.match(await browser.text("main"), /Aired\s+Jan 20, 2008/i);
      assert.match(await browser.text('nav[aria-label="Breadcrumb"]'), /Shows\s*\/\s*Breaking Bad\s*\/\s*Season 1\s*\/\s*Episode 1/);
      assert.equal(await browser.run('document.querySelector("main a[aria-current=page]")?.innerText.includes("Pilot")'), true);
      assert.equal(await browser.count('a[rel="prev"]'), 0);
      await browser.click('a[rel="next"]');
      await browser.waitForText("Cat's in the Bag", "h1");

      // After a season finale comes the next season's premiere.
      await openPage(`${show}/seasons/1/episodes/7`, "A No-Rough-Stuff-Type Deal");
      assert.match(await browser.run('document.querySelector("a[rel=next]").getAttribute("href")'), /\/seasons\/2-\d+\/episodes\/1-\d+$/);
    });

    test("addresses with an ID follow what was renumbered, and those with only numbers still work", async () => {
      const show = await showUrl("Fargo");
      await openPage(`${show}/seasons/1/episodes/2`, "The Rooster Prince");
      const second = await browser.run<string>('document.querySelector("main a[aria-current=page]").getAttribute("href")');
      assert.match(second, /\/seasons\/1-\d+\/episodes\/2-\d+$/);
      // As if they had other numbers when these links were made.
      const old = second.replace("/seasons/1-", "/seasons/7-").replace("/episodes/2-", "/episodes/9-");
      await openPage(old, "The Rooster Prince");
      assert.equal(await browser.location(), second);
      const season = second.split("/episodes/")[0];
      await openPage(season.replace("/seasons/1-", "/seasons/7-"), "Season 1");
      assert.equal(await browser.location(), season);
    });

    test("many shows and very long ones: pages, letters, years, and episodes loaded when a season is opened", async () => {
      const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.url }) });
      const titles = ["The Zebra Hour", "Zebra Hour", "Дом", ...Array.from({ length: 59 }, (_, i) => `Quiz Night ${i + 1}`)];
      try {
        await prisma.show.createMany({ data: titles.map((title) => ({ title, premiereDate: new Date("1999-01-01"), country: "Ireland" })) });
        const long = await prisma.show.create({
          data: { title: "Long Runner", status: "Ended", seasons: { create: [1998, 2000].map((seasonNumber) => ({ seasonNumber, episodes: { create: Array.from({ length: 200 }, (_, i) => ({ episodeNumber: i + 1, title: `Day ${seasonNumber}-${i + 1}`, airDate: new Date(Date.UTC(seasonNumber, 1, 1 + i)) })) } })).concat([{ seasonNumber: 2003, episodes: { create: [] } }]) } },
        });

        await openShows();
        assert.equal(await browser.count("main ul.divide-y li"), 50);
        await browser.waitForText("1 of 3", 'nav[aria-label="Pages of shows"]');
        // Letters narrow the list, with pages of its own.
        const letters = 'nav[aria-label="Shows by first letter"]';
        assert.equal(await browser.text(`${letters} [aria-current=page]`), "All");
        await browser.click(`${letters} a[href="/shows?letter=Z"]`);
        await browser.waitForText("2 shows under Z", letters);
        assert.match(await browser.text("main ul.divide-y"), /^The Zebra Hour\s+1999 · Ireland[\s\S]*Zebra Hour/);
        assert.equal(await browser.text(`${letters} [aria-current=page]`), "Z");
        assert.equal(await browser.count('nav[aria-label="Pages of shows"]'), 0);
        await browser.click(`${letters} a[href="/shows?letter=other"]`);
        await browser.waitForText("1 show under other alphabets", letters);
        assert.match(await browser.text("main ul.divide-y"), /^Дом/);
        await browser.click(`${letters} a[href="/shows?letter=Q"]`);
        await browser.waitForText("60 shows under Q", letters); // and The Queen's Gambit
        await browser.click('main a[rel="next"]');
        await browser.waitForText("2 of 2", 'nav[aria-label="Pages of shows"]');
        assert.equal(await browser.location(), "/shows?letter=Q&page=2");
        assert.equal(await browser.count("main ul.divide-y li"), 10);
        assert.equal(await browser.count(`${letters} a[href="/shows?letter=X"]`), 0, "no shows");
        await browser.click(`${letters} a[href="/shows"]`);
        await browser.waitForText("1 of 3", 'nav[aria-label="Pages of shows"]');
        // A search covers every page, and has pages of its own.
        await openShows("?q=breaking+bad&page=3");
        assert.match(await browser.text(RESULTS), /^Breaking Bad/);
        await openShows("?q=quiz+night");
        await browser.waitForText("59 shows found");
        await browser.click('main a[rel="next"]');
        await browser.waitForText("2 of 2", 'nav[aria-label="Pages of shows"]');
        assert.equal(await browser.location(), "/shows?q=quiz+night&page=2");

        const season = "#season-2000 button[aria-expanded]";
        await openPage(`/shows/${long.id}`, "Long Runner");
        assert.match(await browser.text("main"), /400 episodes/);
        assert.match(await browser.text("main"), /TVmaze lists no episodes for 1999, so this may not be everything/);
        assert.match(await browser.text("#season-2000"), /2000[\s\S]*200 episodes · Feb 1 – Aug 18/);
        // Ended, so a season without episodes isn't on its way.
        assert.match(await browser.text("#season-2003"), /No episodes listed/);
        assert.doesNotMatch(await browser.text("main"), /Announced|Coming up/i);
        await browser.waitForReact(season);
        assert.equal(await browser.count("[data-episode]"), 0, "not sent with the page");
        relay.set("off");
        await browser.click(season);
        await browser.waitForText("couldn’t be loaded", "#season-2000", 30_000);
        relay.set("on");
        await browser.click("#season-2000 [role=status] button");
        await browser.waitForText("Day 2000-200", "#season-2000", 30_000);
        assert.equal(await browser.count("[data-episode]"), 200, "only that season");
        await browser.click('#season-2000 li:last-child a[href*="/episodes/200-"]');
        await browser.waitForText("Day 2000-200", "h1");
        assert.match(await browser.text('nav[aria-label="Breadcrumb"]'), /2000 season/);
        await browser.run("history.back()");
        await browser.waitForText("Day 2000-200", "#season-2000", 30_000);
      } finally {
        const mine = { title: { in: [...titles, "Long Runner"] } };
        await prisma.episode.deleteMany({ where: { season: { show: mine } } });
        await prisma.season.deleteMany({ where: { show: mine } });
        await prisma.show.deleteMany({ where: mine });
        await prisma.$disconnect();
      }
    });

    test("episode previews: on hover after a delay, without moving anything", async () => {
      const show = await showUrl("Breaking Bad");
      await openPage(`${show}/seasons/2`, "Season 2");
      await browser.waitForReact('[data-preview-button="2-1"]');
      const rows = () => browser.run<string>(
        // Positions on the page, which scrolling doesn't change.
        `JSON.stringify([...document.querySelectorAll("li[data-episode]")].map((row) => row.getBoundingClientRect().top + scrollY))`,
      );
      // Measured once the page's entrance animations have finished.
      await waitFor("animations to finish", () =>
        browser.run<boolean>(`document.getAnimations().every((a) => a.playState !== "running")`));
      const before = await rows();

      // Passing over an episode quickly shows nothing.
      await browser.moveMouse('li[data-episode="2-1"] a');
      await sleep(150);
      await browser.moveMouse();
      await sleep(600);
      assert.equal(await browser.count(".episode-preview"), 0);

      // Resting on it does.
      await browser.moveMouse('li[data-episode="2-2"] a');
      await sleep(150);
      assert.equal(await browser.count(".episode-preview"), 0);
      await waitFor("a preview", async () => (await browser.count(".episode-preview")) === 1, 3_000);
      const preview = await browser.text(".episode-preview");
      assert.match(preview, /S2 E2/);
      assert.match(preview, /Grilled/);
      assert.match(preview, /Aired Mar 15, 2009/);
      assert.match(preview, /Tuco/); // the description
      const box = (await browser.box(".episode-preview"))!;
      const screen = await browser.run<{ width: number; height: number }>(
        "({ width: document.documentElement.clientWidth, height: innerHeight })",
      );
      assert.ok(box.left >= 0 && box.top >= 0 && box.right <= screen.width && box.bottom <= screen.height, JSON.stringify(box));
      assert.equal(await rows(), before);

      await browser.moveMouse();
      await waitFor("the preview to go", async () => (await browser.count(".episode-preview")) === 0);

      // Clicking the episode opens its page.
      await browser.click('li[data-episode="2-2"] a');
      await browser.waitForText("Grilled", "h1");
    });

    test("episode previews: with the keyboard", async () => {
      const show = await showUrl("Breaking Bad");
      await openPage(`${show}/seasons/1`, "Season 1");
      const button = '[data-preview-button="1-3"]';
      await browser.waitForReact(button);
      await browser.run(`document.querySelector('${button}').focus()`);
      await browser.pressEnter();
      await waitFor("the preview", async () => (await isOpen(button)) === "true");
      assert.equal(await browser.count('[role="region"][aria-label="Episode preview"]'), 1);
      assert.match(await browser.text(".episode-preview"), /and the Bag's in the River/);

      await browser.pressEscape();
      await waitFor("the preview to close", async () => (await browser.count(".episode-preview")) === 0);
      assert.equal(await isOpen(button), "false");
      assert.equal(await browser.run("document.activeElement.dataset.previewButton"), "1-3");
    });

    test("phones: one column, no sideways scrolling, previews as a sheet", async () => {
      const show = await showUrl("Breaking Bad");
      await browser.setScreen({ width: 390, height: 844, phone: true });
      try {
        for (const [path, heading] of [[show, "Breaking Bad"], [`${show}/seasons/1`, "Season 1"], [`${show}/seasons/1/episodes/1`, "Pilot"]]) {
          await openPage(path, heading);
          assert.ok((await browser.run<number>("document.documentElement.scrollWidth")) <= 390, path);
        }
        await openPage(`${show}/seasons/1`, "Season 1");
        const button = '[data-preview-button="1-4"]';
        await browser.waitForReact(button);
        await browser.run(`document.querySelector('${button}').scrollIntoView({ block: "center" })`);
        await browser.click(button);
        await waitFor("the preview", async () => (await browser.count(".episode-preview")) === 1);
        await sleep(300);
        assert.equal(await browser.run('document.querySelector(".episode-preview").dataset.side'), "sheet");
        const box = (await browser.box(".episode-preview"))!;
        assert.ok(box.left >= 0 && box.right <= 390 && box.top >= 0 && box.bottom <= 844, JSON.stringify(box));
        await browser.run(`[...document.querySelectorAll(".episode-preview button")].find((b) => b.innerText === "Close").click()`);
        await waitFor("the preview to close", async () => (await browser.count(".episode-preview")) === 0);
      } finally {
        await browser.setScreen();
      }
    });

    test("missing information is handled gracefully", async () => {
      // No TVmaze rating.
      const panchayat = await showUrl("Panchayat");
      await openPage(panchayat, "Panchayat");
      assert.doesNotMatch(await browser.text("main"), /TVmaze\s+rating/i);

      // A season without episodes, dates or description, in a running show.
      const severance = await showUrl("Severance");
      await openPage(severance, "Severance");
      assert.match(await browser.text("#season-3"), /No episodes or dates listed yet/);
      await openPage(`${severance}/seasons/3`, "Season 3");
      assert.match(await browser.text("main"), /no episodes or dates\. It may still be on its way/);
      assert.match(await browser.text("main"), /No description available for this season/);
      assert.equal(await browser.count('a[rel="next"]'), 0);

      // An episode without a description or still.
      const office = await showUrl("The Office");
      await openPage(`${office}/seasons/7/episodes/23`, "Goodbye, Michael (2)");
      assert.match(await browser.text("main"), /No description available for this episode/);
      assert.equal(await browser.count('main [role="img"][aria-label*="no artwork available"]'), 1);
    });

    test("addresses that don't exist return the 404 page", async () => {
      const show = await showUrl("Breaking Bad");
      for (const path of [
        "/shows/abc", "/shows/0", "/shows/01", "/shows/-1", "/shows/99999999999999",
        `${show}/seasons/99`, `${show}/seasons/one`, `${show}/seasons/1/episodes/999`,
        `${show}/seasons/1/episodes/1.5`, `${show}/seasons/1-999999999`, `${show}/seasons/1/episodes/1-999999999`, `${show}/seasons/1-x`, `${show}/seasons`, `${show}/seasons/1/episodes`,
      ]) {
        assert.equal((await fetch(app.url + path)).status, 404, path);
      }
      await openPage(`${show}/seasons/1/episodes/999`, "Page not found");
    });

    test("database unavailable on a show page: explains and recovers", async () => {
      const show = await showUrl("Breaking Bad");
      relay.set("off");
      await browser.open(app.url + show);
      await browser.waitForText("We can’t reach this show right now", '[role="alert"]');
      const code = (await browser.text('[role="alert"]')).match(/Error code: (\w+)/)![1];
      const entry = app.errorLog().find((line) => line.reference === code);
      assert.equal(entry?.where, "/shows/[id]");
      assert.equal(entry?.problem, "unavailable");

      relay.set("on");
      await browser.waitForReact(RETRY);
      await browser.click(RETRY);
      await browser.waitForText("Breaking Bad", "h1");
    });
  });
}
