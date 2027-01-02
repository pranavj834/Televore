// Run with: npm run test:e2e
//
// The opening, and the transitions between pages, in a real browser. These need a graphics
// card: without one, the app goes on without them, which is tested here too.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { hashPassword } from "better-auth/crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client";
import { createTestDatabase, importFirstShows } from "../integration/setup";
import { App, Browser, buildForProduction, DatabaseRelay, sleep, waitFor, type AppMode } from "./helpers";

if (!process.env.DATABASE_URL) process.loadEnvFile(".env");

const PERSON = { email: "motion@example.com", password: "a long password for motion" };
let database: Awaited<ReturnType<typeof createTestDatabase>>;
before(async () => {
  database = await createTestDatabase();
  await importFirstShows(database.url);
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.url }) });
  const credential = { id: "motion-account", providerId: "credential", accountId: "motion", password: await hashPassword(PERSON.password) };
  await prisma.user.create({ data: { id: "motion", email: PERSON.email, emailVerified: true, displayName: "Motion", username: "motion", displayUsername: "motion", accounts: { create: credential } } });
  await prisma.$disconnect();
});
after(() => database?.drop());

// Everything the motion does to the page has to be gone when it's over.
const LEFTOVERS = `(() => {
  const [root, app, page] = [document.documentElement, document.querySelector(".app"), document.querySelector("main")];
  return [
    root.dataset.opening !== undefined && "data-opening", root.classList.contains("melting") && "melting",
    app.style.transform && "transform", app.style.width && "width", app.inert && "inert", getComputedStyle(page).visibility !== "visible" && "hidden", page.style.opacity && "opacity", page.style.pointerEvents && "pointer-events",
    document.adoptedStyleSheets.length && "style sheet", document.querySelector(".film canvas") && "film",
    !document.querySelector(".melt").hidden && getComputedStyle(document.querySelector(".melt")).opacity > 0.01 && "canvas",
    document.querySelectorAll(".ground").length > 1 && "ground", document.querySelector(".ground").style.length && "old ground", document.querySelector("[data-later]") && "unpainted", document.querySelector(".side[data-held]") && "held", getComputedStyle(document.querySelector(".opening")).display !== "none" && "cover",
  ].filter(Boolean).join(", ");
})()`;

for (const mode of ["development", "production"] as AppMode[]) {
  describe(mode, () => {
    const port = mode === "development" ? 4335 : 4336;
    const url = `http://localhost:${port}`;
    let relay: DatabaseRelay;
    let app: App;
    let browser: Browser;

    before(async () => {
      if (mode === "production") await buildForProduction();
      relay = new DatabaseRelay(database.url);
      app = new App(mode, port, await relay.start(), { BETTER_AUTH_URL: url });
      await app.ready();
      browser = await Browser.launch({ opening: true });
      await browser.setScreen({ width: 1440, height: 900 });
      await browser.open(`${url}/sign-in`);
      await browser.waitForReact("main form");
      const send = `fetch("/api/auth/sign-in/email", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify(PERSON))} }).then((r) => (window.signedIn = r.status))`;
      await browser.run(`{ ${send} }`);
      await waitFor("being signed in", async () => (await browser.run("window.signedIn")) === 200);
      for (const path of ["/", "/shows", "/watchlist", "/diary", "/library"]) await fetch(url + path); // compiles them
    });
    after(async () => {
      await browser?.stop();
      app?.stop();
      relay?.stop();
    });
    beforeEach(() => {
      relay.set("on");
      browser.errors = [];
    });

    const isOpening = () => browser.run<boolean>(`getComputedStyle(document.querySelector(".opening")).display !== "none"`);
    const settled = async (what = "the motion to be over") => {
      let left = "";
      await waitFor(what, async () => (left = await browser.run<string>(LEFTOVERS)) === "").catch((error) => assert.fail(`${error.message}. Still there: ${left}`));
    };
    // As in a new tab.
    const arrive = async (path = "/") => {
      await browser.run(`{ try { sessionStorage.clear() } catch {} }`);
      await browser.open(url + path);
      await browser.waitForReact("nav a");
    };
    const openWithout = async (path: string) => {
      await browser.run(`{ try { sessionStorage.setItem("televore:opened", "1") } catch {} }`);
      await browser.open(url + path);
      // Once it has been drawn on, everything is ready. (Until then, pages just change.)
      await waitFor("the transition to be ready", () => browser.run<boolean>(`document.querySelector(".melt")?.dataset.ready !== undefined`));
      await settled();
    };
    const go = (path: string) => browser.click(`nav a[href="${path}"]`);
    const isAt = (path: string, heading: string) =>
      waitFor(`${path} to be shown`, async () => (await browser.location()) === path && (await browser.text("main h1")) === heading && (await browser.run(LEFTOVERS)) === "");

    test("the letters of the wordmark light up one by one as the opening gets ready, and then it goes smoothly", async () => {
      const undo = await browser.runFirst(`
        window.seen = [];
        (function look() {
          const cover = document.querySelector(".opening"), word = cover?.querySelector("p");
          if (word && getComputedStyle(cover).display !== "none") seen.push({ at: performance.now(), opacity: Number(getComputedStyle(word).opacity), lit: [...word.children].map((letter) => letter.matches(".lit") ? 1 : 0).join(""), isReady: cover.classList.contains("ready") });
          requestAnimationFrame(look);
        })()`);
      try {
        await arrive();
        await settled("the film to end");
        const seen = await browser.run<{ at: number; opacity: number; lit: string; isReady: boolean }[]>("seen");
        const ready = seen.findIndex(({ isReady }) => isReady);
        assert.ok(ready > 0);
        assert.equal(seen[0].lit, "000000000", "only the first one, which is lit from the start");
        const steps = seen.slice(0, ready).map(({ lit }) => lit);
        assert.ok(steps.every((lit) => /^01*0*$/.test(lit)), "from the left to the right");
        assert.ok(new Set(steps).size >= 5, `not all at once: ${[...new Set(steps)]}`);
        assert.equal(steps.at(-1), "011111111", "all of it, before the room comes");
        const before = seen[ready - 1];
        const after = seen.slice(ready).filter(({ at }) => at - before.at < 250);
        assert.ok(after.some(({ opacity }) => opacity > 0.05 && opacity < before.opacity), "it isn't gone at once");
        assert.equal(seen.at(-1)!.opacity, 0);
        assert.equal(await browser.count(".opening .lit"), 0, "ready for the next time");
      } finally {
        await undo();
      }
      assert.deepEqual(browser.errors, []);
    });

    test("the opening leads into Home, once", async () => {
      await arrive();
      assert.ok(await isOpening());
      await waitFor("the film", () => browser.run<boolean>(`document.querySelector(".opening").classList.contains("ready")`));
      assert.equal(await browser.run(`document.querySelector(".app").inert`), true, "nothing behind it can be reached");
      await settled("the film to end");
      assert.equal(await browser.text("main h1"), "Continue watching");

      await browser.send("Page.reload");
      await browser.waitForReact("nav a");
      assert.equal(await isOpening(), false, "not when loading the page again");
      await go("/library");
      await isAt("/library", "Library");
      await go("/");
      await isAt("/", "Continue watching");
      assert.deepEqual(browser.errors, []);
    });

    test("posters that don't come don't hold up the opening", async () => {
      await browser.send("Network.setBlockedURLs", { urls: ["*/_next/image*tvmaze*w=512*"] });
      try {
        await arrive();
        await waitFor("the film", () => browser.run<boolean>(`document.querySelector(".opening").classList.contains("ready")`));
        assert.ok(browser.requests.some((address) => /_next.image.*tvmaze.*w=512/.test(address)), "they were asked for");
        await settled("the opening to be over");
        assert.deepEqual(browser.errors, []);
      } finally {
        await browser.send("Network.setBlockedURLs", { urls: [] });
      }
    });

    test("the opening isn't shown on other pages, or to people who don't want motion", async () => {
      await arrive("/library");
      assert.equal(await isOpening(), false);
      await browser.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      try {
        await arrive();
        assert.equal(await isOpening(), false);
        await go("/library");
        await isAt("/library", "Library");
        assert.equal(await browser.run(`getComputedStyle(document.querySelector(".play-opening")).display`), "none");
      } finally {
        await browser.send("Emulation.setEmulatedMedia", { features: [] });
      }
      assert.deepEqual(browser.errors, []);
    });

    test("the opening can be skipped at any time, and played again", async () => {
      await browser.run(`{ sessionStorage.clear() }`);
      await browser.open(`${url}/`);
      await waitFor("the cover", isOpening);
      await browser.pressEscape(); // React may not be there yet
      await settled();

      // While the film is being prepared: that mustn't touch the page any more.
      await browser.run(`{ sessionStorage.clear() }`);
      await browser.open(`${url}/`);
      await waitFor("React to take over", () => browser.run<boolean>("document.documentElement?.dataset.opening !== undefined"));
      await browser.pressEscape();
      await settled();
      await sleep(3_000);
      assert.equal(await browser.run(LEFTOVERS), "");

      await browser.waitForReact(".me");
      await browser.click(".me");
      await browser.click(".play-opening button");
      await waitFor("the film", () => browser.run<boolean>(`document.querySelector(".opening").classList.contains("ready")`));
      await sleep(600);
      await browser.click(".opening button");
      await settled();
      assert.equal(await browser.run(`document.activeElement.className`), "me", "the focus is back where it was");
      assert.deepEqual(browser.errors, []);
    });

    test("the app works without a graphics card", async () => {
      const undo = await browser.runFirst(`{
        const original = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return /webgl/.test(type) ? null : original.call(this, type, ...rest); };
        delete window.Worker; // the film would be drawn there, with a canvas this doesn't reach
      }`);
      try {
        await arrive();
        await settled();
        await go("/watchlist");
        await isAt("/watchlist", "Watchlist");
        relay.set("slow"); // the new colors are there long before the page
        await go("/library");
        await isAt("/library", "Library");
        assert.ok(browser.errors.every((error) => /WebGL|opening can't be shown/.test(error)), browser.errors.join("\n"));
      } finally {
        await undo();
      }
    });

    test("pages melt into each other", async () => {
      await openWithout("/shows");
      await waitFor("the shows", async () => (await browser.count("main .wall li")) > 0); // while they're loading, there's nothing to melt
      // The next page may only be put there once the old one is covered.
      await browser.run(`{
        const page = document.querySelector("main"), old = page.firstElementChild;
        window.visibleTooSoon = null;
        new MutationObserver((_, observer) => {
          if (page.firstElementChild === old) return;
          observer.disconnect();
          window.visibleTooSoon = Number(getComputedStyle(page).opacity) > 0.01;
        }).observe(page, { childList: true });
      }`);
      await go("/library");
      await waitFor("the transition", () => browser.run<boolean>(`!document.querySelector(".melt").hidden && document.documentElement.classList.contains("melting")`), 2_000);
      await isAt("/library", "Library");
      assert.equal(await browser.run(`document.querySelector("nav [aria-current]").innerText`), "Library");
      assert.equal(await browser.run("window.visibleTooSoon"), false, "the new page isn't seen before the film gets to it");
      // With it, the Diary starts in their month, instead of going there during the film.
      assert.equal(await browser.run(`document.cookie.includes("time-zone=" + encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone))`), true);
      assert.deepEqual(browser.errors, []);
    });

    test("changing one's mind quickly ends at the last page, also with Back and Forward", async (t) => {
      t.after(await browser.inUtc());
      await openWithout("/");
      for (const [path, ms] of [["/shows", 60], ["/watchlist", 200], ["/library", 450], ["/diary", 20], ["/watchlist", 0]] as const) {
        await go(path);
        await sleep(ms);
      }
      await isAt("/watchlist", "Watchlist");
      // Clicking where one still is, while going somewhere else, stays there.
      await go("/library");
      await go("/watchlist");
      await isAt("/watchlist", "Watchlist");

      await go("/library");
      await isAt("/library", "Library");
      await go("/diary");
      await isAt("/diary", "Diary");
      await browser.run("history.back()");
      await sleep(80);
      await browser.run("history.back()");
      await isAt("/watchlist", "Watchlist");
      await browser.run("history.forward()");
      await isAt("/library", "Library");
      assert.deepEqual(browser.errors, []);
    });

    test("Back and Forward melt too, and come back to the same place", async () => {
      await openWithout("/shows");
      await waitFor("the shows", async () => (await browser.count("main .wall li")) > 0);
      await browser.run("scrollTo(0, 900)");
      await sleep(200);
      const place = await browser.run<number>("scrollY");
      assert.ok(place > 100, "there's enough to scroll");
      await go("/watchlist");
      await isAt("/watchlist", "Watchlist");
      assert.equal(await browser.run("scrollY"), 0, "a new page starts at its top");

      // React still has these pages, and would put them there at once. In each frame, just before it's drawn
      // (which is when the browser tells about sizes that changed):
      await browser.run(`{
        const page = document.querySelector("main"), old = page.firstElementChild, { top } = old.getBoundingClientRect();
        window.visibleTooSoon = null;
        window.jumps = 0;
        const probe = document.body.appendChild(document.createElement("i"));
        probe.style.cssText = "position: fixed; height: 1px; width: 1px; visibility: hidden";
        const look = () => requestAnimationFrame(() => (probe.style.width = probe.offsetWidth === 1 ? "2px" : "1px"));
        new ResizeObserver((_, observer) => {
          const opacity = Number(getComputedStyle(page).opacity);
          if (page.firstElementChild !== old) {
            window.visibleTooSoon = opacity > 0.01;
            observer.disconnect();
            return probe.remove();
          }
          if (opacity > 0.02 && Math.abs(old.getBoundingClientRect().top - top) > 2) window.jumps++;
          look();
        }).observe(probe);
      }`);
      await browser.run("history.back()");
      await waitFor("the transition", () => browser.run<boolean>(`document.documentElement.classList.contains("melting")`), 2_000);
      await isAt("/shows", "Shows");
      assert.equal(await browser.run("window.visibleTooSoon"), false, "the other page isn't seen before the film gets to it");
      assert.equal(await browser.run("window.jumps"), 0, "the old page stays where it was until it's covered");
      assert.ok(Math.abs((await browser.run<number>("scrollY")) - place) < 2, "where they were");
      await browser.run("history.forward()");
      await isAt("/watchlist", "Watchlist");

      // The same page can be there twice, at different places. And the one in between is too
      // short for the browser to scroll as far.
      await go("/shows");
      await isAt("/shows", "Shows");
      await go("/diary");
      await isAt("/diary", "Diary");
      await browser.run("history.go(-3)");
      await isAt("/shows", "Shows");
      assert.ok(Math.abs((await browser.run<number>("scrollY")) - place) < 2, "where they were the first time");
      assert.deepEqual(browser.errors, []);
    });

    test("an address that doesn't exist leads on like any other page", async () => {
      await openWithout("/no-such-page");
      await browser.run("window.isSame = true");
      await go("/library");
      await waitFor("the transition", () => browser.run<boolean>(`document.documentElement.classList.contains("melting")`), 2_000);
      await isAt("/library", "Library");
      assert.equal(await browser.run("window.isSame"), true, "nothing was loaded again");
      // In development, React says the second whenever Next.js shows not-found.tsx.
      assert.ok(browser.errors.every((error) => /404/.test(error) || (mode === "development" && /Encountered a script tag/.test(error))), browser.errors.join("\n"));
    });

    test("where the film can't have a thread of its own, it's drawn on the page", async () => {
      const undo = await browser.runFirst(`{
        const Original = window.Worker;
        window.Worker = class extends Original { constructor() { super("/no-such-worker.js", { type: "module" }); } };
      }`);
      try {
        await openWithout("/watchlist");
        await go("/library");
        await waitFor("the transition", () => browser.run<boolean>(`!document.querySelector(".melt").hidden && document.documentElement.classList.contains("melting")`), 2_000);
        await isAt("/library", "Library");
      } finally {
        await undo();
      }
    });

    test("a page that takes long says so, and still arrives", async () => {
      await openWithout("/watchlist");
      relay.set("slow");
      await go("/library");
      await waitFor("the message", async () => (await browser.text(".on-its-way")) === "Gathering your library…");
      relay.set("on");
      await isAt("/library", "Library");
      assert.equal(await browser.text(".on-its-way"), "");
      assert.deepEqual(browser.errors, []);
    });

    test("a filter stays chosen while its shows are on their way", async () => {
      await openWithout("/shows");
      const chosen = () => browser.run<string>(`document.querySelector("select[name=sort]").value`);
      const before = await chosen();
      relay.set("slow");
      await browser.run(`{
        const select = document.querySelector("select[name=sort]");
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, "title");
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }`);
      for (let i = 0; i < 5; i++) {
        await sleep(60);
        assert.equal(await chosen(), "title");
      }
      relay.set("on");
      await waitFor("the list by title", async () => (await browser.location()) === "/shows?sort=title");
      await settled();
      assert.equal(await chosen(), "title");
      await browser.run("history.back()");
      await waitFor("the order before", async () => (await chosen()) === before);
      await settled();
      assert.deepEqual(browser.errors, []);
    });

    test("suggestions that take long have their places shown, and are kept while typing", async () => {
      await openWithout("/watchlist");
      relay.set("slow");
      await browser.type("dark");
      await waitFor("the places", async () => (await browser.count(".find .coming")) === 3);
      relay.set("on");
      await waitFor("the suggestions", async () => (await browser.count(".find [role=option]")) > 0);
      assert.equal(await browser.count(".find .coming"), 0);
      assert.equal(await browser.count(".find-box[data-busy]"), 0);
      const asked = () => browser.run<number>(`performance.getEntriesByType("resource").filter(({ name }) => name.includes("/api/search")).length`);
      await browser.fill(".find input", "office");
      await waitFor("the next ones", async () => /Office/.test(await browser.text(".find [role=option]")));
      const before = await asked();
      await browser.fill(".find input", "dark");
      await waitFor("the first ones again", async () => /^Dark/.test(await browser.text(".find [role=option]")));
      await sleep(400);
      assert.equal(await asked(), before, "without asking again");
      assert.deepEqual(browser.errors, []);
    });

    test("a picture that comes late comes up softly", async () => {
      await openWithout("/watchlist");
      await browser.send("Network.setCacheDisabled", { cacheDisabled: true });
      await browser.send("Fetch.enable", { patterns: [{ urlPattern: "*_next/image*" }] });
      try {
        await go("/shows");
        await waitFor("the places to breathe", async () => (await browser.count(".pic[data-waiting]")) > 0);
        assert.ok(await browser.run(`[...document.querySelectorAll(".pic[data-waiting] img")].every((image) => image.style.opacity === "0")`));
      } finally {
        await browser.send("Fetch.disable"); // lets them go
        await browser.send("Network.setCacheDisabled", { cacheDisabled: false });
      }
      await waitFor("the pictures", async () => (await browser.count(".pic[data-waiting]")) === 0);
      await waitFor("all that have come to be shown", () => browser.run<boolean>(`![...document.querySelectorAll("main img")].some((image) => image.complete && image.style.opacity)`));
      await settled();
      assert.deepEqual(browser.errors, []);
    });

    if (mode === "production") {
      test("while nobody does anything, each kind of page is drawn once, where nobody sees it", async () => {
        await openWithout("/watchlist");
        await browser.rehearse();
        const undo = await browser.runFirst(`
          window.drawn = [];
          new MutationObserver((changes) => changes.forEach(({ addedNodes }) => addedNodes.forEach((node) => {
            if (node instanceof HTMLIFrameElement) node.addEventListener("load", () => drawn.push({ title: node.contentDocument.querySelector("h1")?.innerText, opacity: Number(node.style.opacity), scripts: node.contentDocument.scripts.length, inert: node.inert }));
          }))).observe(document, { childList: true, subtree: true });`);
        try {
          await browser.run(`localStorage.removeItem("televore:rehearsed")`);
          await openWithout("/watchlist");
          await waitFor("the first page", () => browser.run<boolean>(`document.querySelector("body > iframe") !== null`), 15_000);
          await browser.press("Shift", 16);
          assert.equal(await browser.count("body > iframe"), 0, "gone as soon as someone does something");
          await waitFor("all of them", () => browser.run<boolean>(`localStorage.getItem("televore:rehearsed") !== null`), 60_000);
          const drawn = await browser.run<{ title: string; opacity: number; scripts: number; inert: boolean }[]>("drawn");
          const titles = drawn.map(({ title }) => title);
          for (const title of ["Shows", "Diary", "Library"]) assert.ok(titles.includes(title), `${title}: ${titles}`);
          assert.ok(drawn.every(({ opacity, scripts, inert }) => opacity < 0.01 && scripts === 0 && inert));
          assert.equal(await browser.count("iframe"), 0);
          assert.deepEqual(browser.errors, []);
        } finally {
          await undo();
        }
      });
    }

    test("what was changed on a page is there on the next one, even if that was asked for before", async () => {
      await openWithout("/shows");
      await waitFor("the shows", async () => (await browser.count(".peek h2")) > 0);
      const title = await browser.run<string>(`document.querySelector(".peek h2").innerText`);
      await browser.moveMouse('nav a[href="/watchlist"]');
      await sleep(1_200); // long enough to be fetched
      await browser.run(`{ [...document.querySelectorAll(".peek button")].find((button) => /Save/.test(button.innerText)).click() }`);
      await waitFor("it to be saved", () => browser.run<boolean>(`[...document.querySelectorAll(".peek button")].some((button) => /Saved/.test(button.innerText))`));
      await sleep(400);
      await go("/watchlist");
      await isAt("/watchlist", "Watchlist");
      assert.ok((await browser.text("main")).includes(title), `${title} is on the Watchlist`);
    });
  });
}
