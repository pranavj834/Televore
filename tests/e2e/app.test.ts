// Run with: npm run test:e2e
//
// Needs PostgreSQL running with the catalog imported, Edge or Chrome, and
// "npm run dev" NOT running (Next.js allows one at a time). It only reads from
// the database, and breaks the connection to it rather than the database itself.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, afterEach, before, describe, test } from "node:test";
import { App, Browser, DatabaseRelay, sleep, waitFor, type AppMode } from "./helpers";

if (!process.env.DATABASE_URL) process.loadEnvFile(".env");

const RETRY = 'main button[type="button"]';
const RESULTS = "main li";

for (const mode of ["development", "production"] as AppMode[]) {
  describe(mode, () => {
    const relay = new DatabaseRelay(process.env.DATABASE_URL!);
    let app: App;
    let browser: Browser;

    before(async () => {
      if (mode === "production") {
        execFileSync(process.execPath, ["node_modules/next/dist/bin/next", "build"]);
      }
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
      relay.stop();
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
  });
}
