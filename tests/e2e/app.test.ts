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
const RESULTS = "main .wall li"; // not the letters above it, nor what React has yet to put in its place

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
      assert.match(await browser.text(RESULTS), /Better Call Saul\s+Character: “Saul Goodman”/);
      assert.match(await browser.text(".peek"), /Better Call Saul\s+2015–2022 · AMC/, "the first one is previewed");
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
      // (In development the page can have been loaded in full: its button needs a moment.)
      await browser.waitForReact(RETRY);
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
    // that only the part in question uses. (Only the Shows page has an <aside>.)
    test("an unexpected error on a page shows the error page", async (t) => {
      const undo = await browser.runFirst(`{
        const original = document.createElement;
        document.createElement = function (tag, ...rest) {
          if (tag === "aside" && !window.isFixed) throw new Error("secret detail");
          return original.call(this, tag, ...rest);
        };
      }`);
      t.after(undo);
      await browser.open(app.url);
      await browser.waitForText("Welcome", "h1");
      // Until React has taken over the page, links reload it instead.
      await browser.waitForReact("nav a");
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
      await browser.waitForText("Televore couldn’t start", "h1");
      assert.equal(await browser.count('[role="alert"]'), 1);
      assert.equal(await browser.run("document.documentElement.lang"), "en");
      assert.doesNotMatch(await browser.text("main"), /secret detail/);

      await browser.run("window.isFixed = true");
      await browser.click(RETRY);
      await browser.waitForText("Welcome to Televore", "h1");
      await undo();
    });

    test("Glass is the only look, also for someone who once chose another", async () => {
      await browser.send("Network.setCookie", { url: app.url, name: "televore-glass", value: "off" });
      await openShows();
      assert.equal(await browser.count("[role=switch]"), 0);
      for (const piece of [".find-box", ".select"]) {
        assert.equal(await browser.run(`getComputedStyle(document.querySelector("${piece}")).backdropFilter`), "blur(10px) saturate(1.5)", piece);
      }
      await waitFor("the picture behind the glass", async () => (await browser.count(".peek canvas.glow")) === 1);
    });

    test("large screens: the page and the top bar stand in the middle together, with sharp pictures", async () => {
      try {
        for (const width of [1440, 1920, 2560]) {
          await browser.setScreen({ width, height: 1000 });
          await openShows();
          const [side, bar, page, end, total] = await browser.run<number[]>(`(() => {
            const box = (selector) => document.querySelector(selector).getBoundingClientRect();
            return [136, box(".find").left, box(".browse").left, box(".browse").right, document.documentElement.clientWidth];
          })()`);
          assert.equal(bar, page, `both start at the same place at ${width}`);
          assert.equal(await browser.run(`document.querySelector(".top-bar").lastElementChild.getBoundingClientRect().right`), end);
          assert.ok(Math.abs(page - side - (total - end)) <= 1, `as much space on both sides at ${width}`);
        }
        const spare = await browser.run<number>(`(() => {
          const poster = document.querySelector(".wall img");
          return Number(new URL(poster.currentSrc).searchParams.get("w")) / poster.offsetWidth;
        })()`);
        assert.ok(spare >= 1.5, `${spare} pixels of a poster for each on screen`);
      } finally {
        await browser.setScreen();
      }
    });

    test("artwork: only TVmaze's can be enlarged, and nothing else of the site is treated as a picture", async () => {
      const status = async (path: string) => (await fetch(app.url + path)).status;
      for (const path of ["/api/artwork/1/2.svg", "/api/artwork/x/2.jpg", "/api/artwork/1/..%2F2.jpg"]) assert.equal(await status(path), 404, path);
      for (const url of ["/api/search?q=a", "/api/artwork/1/2.jpg?a=b", "https://example.com/1.jpg"]) {
        assert.equal(await status(`/_next/image?url=${encodeURIComponent(url)}&w=640&q=85`), 400, url);
      }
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
    const tab = (n: number) => `.seasons button:nth-child(${n})`;
    const chosen = () => browser.text(".seasons [aria-pressed=true]");
    const isOpen = (selector: string) => browser.run<string>(`document.querySelector('${selector}').ariaExpanded`);

    test("a mouse that moves while a page loads: only what React has taken over leans", async () => {
      await browser.setScreen({ width: 1600, height: 900 });
      const undo = await browser.runFirst(`
        window.tooEarly = 0; window.leaned = 0; window.mismatches = [];
        const report = console.error;
        console.error = (...what) => { if (/hydrat/i.test(what.join(" "))) mismatches.push(what.join(" ").slice(0, 500)); report(...what); };
        new MutationObserver((changes) => changes.forEach(({ target }) => {
          if (!target.style.getPropertyValue("--mx")) return;
          leaned++;
          if (!Object.keys(target).some((key) => key.startsWith("__reactProps"))) tooEarly++;
        })).observe(document, { subtree: true, attributes: true, attributeFilter: ["style"] });
        setInterval(() => {
          const x = 880 + (Date.now() % 60), y = 540;
          document.elementFromPoint(x, y)?.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse", clientX: x, clientY: y }));
        }, 3);
      `);
      try {
        for (let visit = 0; visit < 5; visit++) {
          await openPage("/shows", "Shows");
          await waitFor("a poster to lean", () => browser.run<boolean>("window.leaned > 3"));
          assert.deepEqual(await browser.run("[tooEarly, mismatches]"), [0, []]);
        }
      } finally {
        await undo();
        await browser.setScreen();
      }
      // With a real mouse: one leans, and it stops when the mouse leaves.
      await openPage("/shows", "Shows");
      await browser.waitForReact(".wall li:nth-child(3)");
      const leaning = () => browser.run<string>(`[...document.querySelectorAll(".wall li")].flatMap((li, i) => li.style.getPropertyValue("--mx") ? [i + 1] : []).join()`);
      await browser.moveMouse(".wall li:nth-child(3)");
      await waitFor("the third", async () => (await leaning()) === "3");
      await browser.moveMouse(".wall li:nth-child(4)");
      await waitFor("the fourth", async () => (await leaning()) === "4");
      await browser.moveMouse();
      await waitFor("none", async () => (await leaning()) === "");
    });

    test("from the list to a show, its seasons and episodes, and back", async () => {
      const show = await showUrl("Breaking Bad");
      await browser.run(`document.querySelector('main li a[href="${show}"]').click()`);
      await waitFor("the show", async () => (await browser.location()) === show, 60_000);
      await browser.waitForText("Breaking Bad", "h1");
      assert.equal(await browser.run("document.title"), "Breaking Bad | Televore");
      const details = await browser.text("main");
      assert.match(details, /9\.2 out of 10/);
      assert.match(details, /Jan 20, 2008/); // shown in UTC, not the server's time zone
      assert.equal(
        await browser.run(`[...document.querySelectorAll(".seasons button")].map((name) => name.innerText).join()`),
        "Season 1,Season 2,Season 3,Season 4,Season 5",
      );
      assert.ok(await browser.run(`!!document.querySelector('a[href="https://www.tvmaze.com/shows/169"]')`));

      // Its episodes are here, one season at a time. For visitors, without pictures.
      await browser.waitForReact(tab(3));
      assert.equal(await chosen(), "Season 1");
      assert.equal(await browser.count("[data-episode]"), 7);
      assert.equal(await browser.count("[data-episode] img"), 0);
      await browser.click(tab(3));
      await waitFor("season 3", async () => (await browser.count('[data-episode^="3-"]')) === 13);
      assert.equal(await chosen(), "Season 3");
      assert.equal(await browser.location(), show);

      // And a page of its own.
      await browser.click('.season-line a');
      await browser.waitForText("Season 3", "h1");
      assert.match(await browser.location(), /^\/shows\/\d+\/seasons\/3-\d+$/);
      assert.match(await browser.text('nav[aria-label="Seasons"]'), /Previous season\s+Season 2[\s\S]*Next season\s+Season 4/);
      assert.equal(await browser.count('section[aria-labelledby="episodes-heading"] [data-episode]'), 13);

      // Going back finds season 3 still chosen.
      await browser.run("history.back()");
      await browser.waitForText("Breaking Bad", "h1");
      await waitFor("season 3", async () => (await chosen()) === "Season 3");

      await browser.waitForReact(tab(1));
      await browser.click(tab(1));
      await browser.waitForText("1. Pilot", ".about-ep h3");
      await browser.click(".about-ep h3 a");
      await browser.waitForText("Pilot", "h1");
      assert.match(await browser.text("main"), /Episode 1 · Aired Jan 20, 2008/);
      assert.match(await browser.text('nav[aria-label="Breadcrumb"]'), /^Breaking Bad\s+Season 1$/);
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
        assert.equal(await browser.count(RESULTS), 50);
        await browser.waitForText("1 of 3", 'nav[aria-label="Pages of shows"]');
        // Letters narrow the list, with pages of its own. They come with the order of titles.
        await openShows("?sort=title");
        const letters = 'nav[aria-label="Shows by first letter"]';
        assert.equal(await browser.text(`${letters} [aria-current=page]`), "All");
        await browser.click(`${letters} a[href="/shows?letter=Z"]`);
        await waitFor("those under Z", async () => (await browser.count(RESULTS)) === 2);
        assert.match(await browser.text(".wall"), /^The Zebra Hour[\s\S]*Zebra Hour/);
        assert.match(await browser.text(".peek"), /1999– · Ireland/);
        assert.equal(await browser.text(`${letters} [aria-current=page]`), "Z");
        assert.equal(await browser.count('nav[aria-label="Pages of shows"]'), 0);
        await browser.click(`${letters} a[href="/shows?letter=other"]`);
        await waitFor("the one in another alphabet", async () => (await browser.count(RESULTS)) === 1);
        assert.match(await browser.text(".wall"), /^Дом/);
        await browser.click(`${letters} a[href="/shows?letter=Q"]`);
        await browser.waitForText("1 of 2", 'nav[aria-label="Pages of shows"]'); // with The Queen's Gambit, 60
        await browser.click('main a[rel="next"]');
        await browser.waitForText("2 of 2", 'nav[aria-label="Pages of shows"]');
        assert.equal(await browser.location(), "/shows?letter=Q&page=2");
        await waitFor("the last ones", async () => (await browser.count(RESULTS)) === 10);
        assert.equal(await browser.count(`${letters} a[href="/shows?letter=X"]`), 0, "no shows");
        await browser.click(`${letters} a[href="/shows?sort=title"]`);
        await browser.waitForText("1 of 3", 'nav[aria-label="Pages of shows"]');
        // A search covers every page, and has pages of its own.
        await openShows("?q=breaking+bad&page=3");
        assert.match(await browser.text(RESULTS), /^Breaking Bad/);
        await openShows("?q=quiz+night");
        await browser.waitForText("59 shows found");
        await browser.click('main a[rel="next"]');
        await browser.waitForText("2 of 2", 'nav[aria-label="Pages of shows"]');
        assert.equal(await browser.location(), "/shows?q=quiz+night&page=2");

        const season = tab(2);
        await openPage(`/shows/${long.id}`, "Long Runner");
        assert.match(await browser.text("main"), /400 episodes/);
        assert.match(await browser.text("main"), /TVmaze lists no episodes for 1999, so this may not be everything/);
        assert.doesNotMatch(await browser.text("main"), /Announced|Coming up/i);
        const html = await (await fetch(`${app.url}/shows/${long.id}`)).text();
        assert.ok(!html.includes("data-episode") && !html.includes("Day 2000-200"), "not sent with the page");
        await browser.waitForText("Day 1998-200", "#season-1998", 30_000);
        // Ended, so a season without episodes isn't on its way.
        await browser.click(tab(3));
        await browser.waitForText("No episodes listed", "#season-2003 .season-line");
        relay.set("off");
        await browser.click(season);
        await browser.waitForText("couldn’t be loaded", "#season-2000", 30_000);
        assert.match(await browser.text("#season-2000 .season-line"), /200 episodes · Feb 1 – Aug 18/);
        relay.set("on");
        await browser.click("#season-2000 [role=status] button");
        await browser.waitForText("Day 2000-200", "#season-2000", 30_000);
        assert.equal(await browser.count("[data-episode]"), 200, "only that season");
        await browser.click('[data-episode="2000-200"] .open');
        await browser.waitForText("Day 2000-200", ".about-ep h3");
        await browser.click(".about-ep h3 a");
        await browser.waitForText("Day 2000-200", "h1");
        assert.match(await browser.text('nav[aria-label="Breadcrumb"]'), /2000 season/);
        // The page of a long season shows a part of it at a time, and remembers which.
        await browser.click('nav[aria-label="Breadcrumb"] li:last-child a');
        await browser.waitForText("2000 season", "h1");
        assert.equal(await browser.count("[data-episode]"), 50);
        const parts = '[role=group][aria-label="Episodes"] button';
        assert.equal(await browser.run(`[...document.querySelectorAll(${JSON.stringify(parts)})].map((part) => part.innerText).join()`), "1–50,51–100,101–150,151–200");
        await browser.waitForReact(`${parts}:nth-child(4)`);
        await browser.click(`${parts}:nth-child(4)`);
        await browser.click('[data-episode="2000-200"] .open');
        await browser.click(".about-ep h3 a");
        await browser.waitForText("Day 2000-200", "h1");
        // An episode's page has the part that it's in.
        assert.equal(await browser.text(`${parts}[aria-pressed=true]`), "151–200");
        assert.equal(await browser.count('[data-episode="2000-200"] [aria-current=page]'), 1);
        await browser.run("history.back()");
        await browser.waitForText("2000 season", "h1");
        await waitFor("the last part", async () => (await browser.count('[data-episode="2000-200"]')) === 1);
        await browser.run("history.back()");
        await browser.waitForText("Day 2000-200", "h1");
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

    test("a season's page: a tile opens to say more, also with the keyboard, and gives nothing away before", async () => {
      const show = await showUrl("Breaking Bad");
      await openPage(`${show}/seasons/2`, "Season 2");
      const tile = '[data-episode="2-2"] .open';
      await browser.waitForReact(tile);
      assert.equal(await browser.count("[data-episode] img"), 0);
      assert.equal(await isOpen('[data-episode="2-1"] .open'), "true", "the first one, to begin with");
      await browser.click(tile);
      await browser.waitForText("2. Grilled", ".about-ep h3");
      const about = await browser.text(".about-ep");
      assert.match(about, /Mar 15, 2009/);
      assert.match(about, /Tuco/); // the description
      assert.equal(await browser.count(".about-ep"), 1, "one at a time");

      await browser.focus('[data-episode="2-3"] .open');
      await browser.pressEnter();
      await waitFor("the next one", async () => (await isOpen('[data-episode="2-3"] .open')) === "true");
      assert.equal(await isOpen(tile), "false");
      await browser.click(tile);
      await browser.waitForText("2. Grilled", ".about-ep h3");
      await browser.click(".about-ep h3 a");
      await browser.waitForText("Grilled", "h1");

      // Below it, the same tiles in rows. What the page says already isn't repeated.
      assert.match(await browser.text("[data-episode] [aria-current=page] .name"), /^Episode 2:\s+Grilled$/);
      const other = '[data-episode="2-5"] .open';
      await browser.waitForReact(other);
      assert.equal(await browser.count("[data-episode]"), 13);
      assert.equal(await browser.count(".about-ep"), 0);
      const topOf = async (selector: string) => (await browser.box(selector))!.top;
      assert.ok(await topOf('[data-episode="2-13"]') > await topOf('[data-episode="2-1"]'));
      await browser.focus(other);
      await browser.pressEnter();
      await browser.waitForText("5. Breakage", ".about-ep h3");
      await sleep(700); // it slides open
      // Right under its row, and above the next one.
      const [tileBox, aboutBox] = [(await browser.box('[data-episode="2-5"]'))!, (await browser.box(".about-ep"))!];
      assert.ok(Math.abs(tileBox.bottom - aboutBox.top) < 2, JSON.stringify([tileBox, aboutBox]));
      assert.ok(await topOf('[data-episode="2-13"]') >= aboutBox.bottom - 2);
      assert.match(await browser.location(), /\/episodes\/2-/, "still the same page");
      await browser.pressEnter();
      await waitFor("it to close", async () => (await browser.count(".about-ep")) === 0);
      await browser.click(other);
      await browser.waitForText("5. Breakage", ".about-ep h3");
      await browser.click(".about-ep h3 a");
      await browser.waitForText("Breakage", "h1");
      assert.equal(await browser.count(".about-ep"), 0);
    });

    test("phones: one column, and no sideways scrolling", async () => {
      const show = await showUrl("Breaking Bad");
      await browser.setScreen({ width: 390, height: 844, phone: true });
      try {
        for (const [path, heading] of [[show, "Breaking Bad"], [`${show}/seasons/1`, "Season 1"], [`${show}/seasons/1/episodes/1`, "Pilot"]]) {
          await openPage(path, heading);
          assert.ok((await browser.run<number>("document.documentElement.scrollWidth")) <= 390, path);
        }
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
      await browser.waitForReact(tab(3));
      await browser.click(tab(3));
      await browser.waitForText("No episodes or dates listed yet", "#season-3");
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
