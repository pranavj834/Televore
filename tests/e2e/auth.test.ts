// Run with: npm run test:e2e
//
// Signing up, confirming the email, signing in and out, in a real browser
// against the real app. Uses a database of its own (created and removed by
// the tests), and a temporary email inbox.
//
// Signing up checks the password with Have I Been Pwned, so it needs an
// internet connection (only the first 5 characters of the password's SHA-1
// hash are sent). Other accounts are created directly in the database.

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import { hashPassword } from "better-auth/crypto";
import { SignJWT } from "jose";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client";
import { createTestDatabase } from "../integration/setup";
import { App, Browser, buildForProduction, DatabaseRelay, sleep, waitFor, type AppMode } from "./helpers";

if (!process.env.DATABASE_URL) process.loadEnvFile(".env");

const SESSION_COOKIE = "afterwatch.session_token";
const DAY = 24 * 60 * 60 * 1000;
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let prisma: PrismaClient;

before(async () => {
  database = await createTestDatabase();
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.url }) });
});

after(async () => {
  await prisma?.$disconnect();
  await database?.drop();
});

let lastAccount = 0;
// A confirmed account, made directly in the database.
async function account(name?: string) {
  const n = ++lastAccount;
  const person = {
    email: `reader${n}-${Date.now()}@example.com`,
    username: `reader_${n}_${Date.now() % 100000}`,
    password: `a long password number ${n}`,
    displayName: name ?? `Reader ${n}`,
  };
  const user = await prisma.user.create({
    data: {
      id: `e2e${n}${Date.now()}`,
      email: person.email,
      emailVerified: true,
      displayName: person.displayName,
      username: person.username,
      displayUsername: person.username,
      accounts: {
        create: {
          id: `e2e-account-${n}-${Date.now()}`,
          providerId: "credential",
          accountId: `e2e${n}${Date.now()}`,
          password: await hashPassword(person.password),
        },
      },
    },
  });
  return { ...person, id: user.id };
}

// The key of the SignInThrottle row that appears while `act` runs. (Computing
// it would need the app's secret.)
async function throttleRow(email: string, act: () => Promise<void>): Promise<string> {
  const before = new Set((await prisma.signInThrottle.findMany()).map((row) => row.key));
  await act();
  const added = (await prisma.signInThrottle.findMany()).filter((row) => !before.has(row.key));
  assert.equal(added.length, 1, `one new row for ${email}`);
  return added[0].key;
}

for (const mode of ["development", "production"] as AppMode[]) {
  describe(mode, () => {
    const port = mode === "development" ? 4333 : 4334;
    const url = `http://localhost:${port}`;
    const inbox = mkdtempSync(path.join(tmpdir(), "afterwatch-e2e-inbox-"));
    let relay: DatabaseRelay;
    let app: App;
    let browser: Browser;

    before(async () => {
      if (mode === "production") await buildForProduction();
      relay = new DatabaseRelay(database.url);
      app = new App(mode, port, await relay.start(), {
        BETTER_AUTH_URL: url,
        DEV_INBOX_DIR: inbox,
        EMAIL_TRANSPORT: "dev-inbox",
      });
      await app.ready();
      browser = await Browser.launch();
      // The first visit in development also compiles the pages.
      for (const page of ["/sign-up", "/sign-in"]) {
        await browser.open(url + page);
        await browser.waitForText("Email address", "main", 90_000);
      }
    });

    after(async () => {
      await browser?.stop();
      app?.stop();
      relay?.stop();
      rmSync(inbox, { recursive: true, force: true });
    });

    // Each test signs out and comes from an address of its own, so that the
    // per-address rate limits of one test don't affect the next.
    let lastIp = 0;
    beforeEach(async () => {
      relay.set("on");
      await browser.send("Network.clearBrowserCookies");
      await browser.send("Network.setExtraHTTPHeaders", {
        headers: { "x-forwarded-for": `10.${mode === "development" ? 1 : 2}.0.${++lastIp}` },
      });
    });
    afterEach(() => browser.setScreen());

    const open = async (page: string, waitFor = "Afterwatch") => {
      await browser.open(url + page);
      await browser.waitForText(waitFor, "body", 60_000);
      await browser.waitForReact("main form, nav a");
    };
    const emailsTo = (to: string) =>
      readdirSync(inbox)
        .sort()
        .map((file) => JSON.parse(readFileSync(path.join(inbox, file), "utf8")))
        .filter((email) => email.to === to);
    const buttonText = () => browser.text('main button[type="submit"]');
    const signIn = async (email: string, password: string) => {
      await browser.fill("input[name=email]", email);
      await browser.fill("input[name=password]", password);
      await browser.click('main button[type="submit"]');
    };
    // Signs in and waits for the answer, which may repeat the previous message.
    const sentSignIns = () => browser.requests.filter((request) => request.endsWith("/api/auth/sign-in/email")).length;
    const attempt = async (email: string, password: string) => {
      const sent = sentSignIns();
      await signIn(email, password);
      await waitFor("the answer", async () =>
        sentSignIns() > sent && (await browser.run('document.querySelector("main button[type=submit]").ariaBusy')) === null);
    };
    const sessionCookie = async () => {
      const { cookies } = (await browser.send("Network.getCookies", { urls: [url] })) as {
        cookies: { name: string; expires: number }[];
      };
      return cookies.find((cookie) => cookie.name === SESSION_COOKIE);
    };

    test("signing up: helpful checks, a password you can show, then a request to confirm the email", async () => {
      await open("/sign-up", "Create an account");

      // Sent empty: every field says what it needs, and the first one gets the focus.
      await browser.click('main button[type="submit"]');
      await browser.waitForText("Please enter your email address.");
      assert.match(await browser.text("main form"), /Please choose a username\.[\s\S]*Please choose a password\./);
      assert.equal(await browser.focused(), "input[email]");
      assert.equal(await browser.run(`document.querySelector("input[name=email]").getAttribute("aria-invalid")`), "true");

      // Checked when leaving a field.
      await browser.fill("input[name=email]", "not-an-email");
      await browser.fill("input[name=handle]", "ab");
      await browser.waitForText("valid email address");
      await browser.focus("input[name=password]");
      await browser.waitForText("Usernames need at least 3 characters.");
      // Problems disappear as soon as they're fixed.
      await browser.fill("input[name=handle]", "admin");
      await browser.focus("input[name=email]");
      await browser.waitForText("That username isn’t available.");

      // The password can be shown and hidden again.
      await browser.fill("input[name=password]", "too short");
      await browser.waitForText("(9 so far)");
      const toggle = "input[name=password] + button";
      assert.equal(await browser.run(`document.querySelector("input[name=password]").type`), "password");
      await browser.click(toggle);
      assert.equal(await browser.run(`document.querySelector("input[name=password]").type`), "text");
      assert.equal(await browser.run(`document.querySelector(${JSON.stringify(toggle)}).ariaLabel`), "Hide password");

      const stamp = Date.now();
      const email = `new-reader-${mode}-${stamp}@example.com`;
      await browser.fill("input[name=email]", email);
      await browser.fill("input[name=handle]", `Reader_${stamp % 1_000_000}`);
      await browser.focus("input[name=password]");
      await browser.waitForText("is available.");
      await browser.fill("input[name=password]", `watching late at night ${stamp}`);
      await browser.waitForText("✓ Long enough.");
      await browser.click('main button[type="submit"]');

      await browser.waitForText("Check your email", "main", 20_000);
      assert.match(await browser.text("main"), new RegExp(`sent a link to ${email.replace(/\./g, "\\.")}`));
      assert.equal(await browser.focused(), "Check your email", "the news gets the focus");
      assert.equal(await browser.count("input[name=password]"), 0);
      const sent = await waitFor("the email", () => emailsTo(email)[0]);
      assert.equal(sent.kind, "verify-email");

      // Sending it again, with a pause before the next time.
      const resend = "main button[type=button]";
      assert.equal(await browser.text(resend), "Send it again");
      await browser.click(resend, 3); // an impatient person: still one email
      await browser.waitForText("another one is on its way", '[role="status"]');
      assert.match(await browser.text(resend), /^Send again in (1:00|0:5\d)$/);
      await browser.click(resend);
      await sleep(700);
      assert.equal(emailsTo(email).length, 2);
    });

    // A session of someone else's device, through the API.
    const post = (page: string, body: object, ip: string) =>
      fetch(`${url}/api/auth${page}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: url, "x-forwarded-for": ip },
        body: JSON.stringify(body),
      });
    const net = mode === "development" ? 5 : 6;

    test("forgotten password: from the sign-in page to signed in again, ending old sessions and the wait", async () => {
      const person = await account();
      const signedIn = await post("/sign-in/email", { email: person.email, password: person.password }, `10.${net}.0.1`);
      const cookie = signedIn.headers.getSetCookie().find((c) => c.startsWith(SESSION_COOKIE))!.split(";")[0];
      const oldSession = async () =>
        (await fetch(`${url}/api/auth/get-session`, { headers: { cookie, "x-forwarded-for": `10.${net}.0.1` } })).json();
      assert.ok((await oldSession())?.user);
      const key = await throttleRow(person.email, async () => {
        for (let i = 2; i <= 5; i++) await post("/sign-in/email", { email: person.email, password: "forgotten it" }, `10.${net}.0.${i}`);
      });
      assert.ok((await prisma.signInThrottle.findUniqueOrThrow({ where: { key } })).lockedUntil);

      await open("/sign-in", "Sign in");
      await signIn(person.email, person.password);
      await browser.waitForText("sign in to this account", '[role="alert"]');
      await browser.click('main a[href="/forgot-password"]');
      await browser.waitForText("Forgot your password?", "h1");
      await browser.waitForReact("main form");

      await browser.click('main button[type="submit"]');
      await browser.waitForText("Please enter your email address.");
      await browser.fill("input[name=email]", ` ${person.email.toUpperCase()}`);
      await browser.click('main button[type="submit"]');
      await browser.waitForText("Check your email", "main h2");
      assert.equal(await browser.focused(), "Check your email");
      assert.equal(await browser.count('main a[href="/dev-inbox"]'), mode === "development" ? 1 : 0);
      await browser.click("main button[type=button]");
      await browser.waitForText("another one is on its way", '[role="status"]');
      const [first, second] = await waitFor("both emails", () => {
        const sent = emailsTo(person.email);
        return sent.length === 2 && sent;
      });

      await browser.open(second.link);
      await browser.waitForText("Choose a new password", "h1");
      await browser.waitForReact("main form");
      assert.equal(await browser.run(`document.querySelector('meta[name="referrer"]').content`), "no-referrer");
      const save = async (password: string) => {
        await browser.fill("input[name=password]", password);
        await browser.click('main button[type="submit"]');
      };
      await save("too short");
      await browser.waitForText("Passwords need at least 15 characters. This one has 9.");
      await save("correct horse battery staple");
      await browser.waitForText("appeared in a data leak", "main form");
      assert.equal(await browser.focused(), "input[password]");
      const newPassword = `remembered at last ${Date.now()}`;
      await save(newPassword);

      await browser.waitForText("Your new password is saved", '[role="status"]', 30_000);
      assert.equal(await browser.location(), "/sign-in?reset=1");
      assert.equal(await oldSession(), null, "the other device is signed out");
      assert.equal(await prisma.signInThrottle.findUnique({ where: { key } }), null, "no more waiting");
      assert.equal((await post("/sign-in/email", { email: person.email, password: person.password }, `10.${net}.0.9`)).status, 401);
      // This browser made one attempt while waiting, so it isn't limited either.
      await browser.waitForReact("main form");
      await signIn(person.email, newPassword);
      await waitFor("signed in", async () => (await browser.location()) === "/", 30_000);

      // Neither the used link nor the earlier one works now.
      for (const { link } of [second, first]) {
        await browser.open(link);
        await browser.waitForText("This link doesn’t work", '[role="alert"]');
        assert.equal(await browser.count("input[name=password]"), 0);
      }
      await browser.click('main a[href="/forgot-password"]');
      await browser.waitForText("Forgot your password?", "h1");
    });

    test("reset links that are missing, made up, expired, or stop working while the page is open", async () => {
      for (const page of ["/reset-password", "/reset-password?token=made-up", "/reset-password?token=a&token=b"]) {
        await browser.open(url + page);
        await browser.waitForText("This link doesn’t work", '[role="alert"]', 30_000);
      }
      const person = await account();
      const newLink = async (ip: string) => {
        const before = emailsTo(person.email).length;
        assert.equal((await post("/request-password-reset", { email: person.email }, ip)).status, 200);
        return waitFor("the email", () => emailsTo(person.email)[before]?.link as string | undefined);
      };
      const expire = () =>
        prisma.verification.updateMany({ where: { value: person.id }, data: { expiresAt: new Date(Date.now() - 1000) } });

      const link = await newLink(`10.${net}.1.1`);
      await expire();
      await browser.open(link);
      await browser.waitForText("This link doesn’t work", '[role="alert"]');

      await browser.open(await newLink(`10.${net}.1.2`));
      await browser.waitForReact("main form");
      await expire();
      await browser.fill("input[name=password]", `left open too long ${Date.now()}`);
      await browser.click('main button[type="submit"]');
      await browser.waitForText("This link doesn’t work", '[role="alert"]');
      assert.equal((await post("/sign-in/email", { email: person.email, password: person.password }, `10.${net}.1.3`)).status, 200, "password unchanged");

      // While the database is away, the link isn't wrongly called dead.
      const good = await newLink(`10.${net}.1.4`);
      relay.set("off");
      await browser.open(good);
      await browser.waitForReact("main form");
      await browser.fill("input[name=password]", `during an outage ${Date.now()}`);
      await browser.click('main button[type="submit"]');
      await browser.waitForText("can’t reach our database", '[role="alert"]', 30_000);
      relay.set("on");
      await browser.click('main button[type="submit"]');
      await browser.waitForText("Your new password is saved", '[role="status"]', 30_000);
    });

    test("asking for a reset doesn't reveal who has an account, and is limited", async () => {
      const person = await account();
      const nobody = `nobody-${Date.now()}@example.com`;
      const seen = [];
      for (const email of [person.email, nobody]) {
        await open("/forgot-password", "Forgot your password?");
        await browser.fill("input[name=email]", email);
        await browser.click('main button[type="submit"]');
        await browser.waitForText("Check your email", "main h2");
        seen.push((await browser.text("main")).replaceAll(email, "EMAIL"));
      }
      assert.equal(seen[0], seen[1]);
      assert.deepEqual([emailsTo(person.email).length, emailsTo(nobody).length], [1, 0]);

      await browser.click("main button[type=button]"); // the third
      await browser.waitForText("another one is on its way", '[role="status"]');
      await open("/forgot-password", "Forgot your password?");
      await browser.fill("input[name=email]", person.email);
      await browser.click('main button[type="submit"]');
      await browser.waitForText("Too many attempts from your connection. Please wait 15 minutes", '[role="alert"]');
      assert.match(await buttonText(), /^Try again in 1[45]:\d\d$/);
      assert.equal(emailsTo(person.email).length, 1);
    });

    test("confirmation links that are expired, changed or used, and asking for a new one", async () => {
      const email = `late-${mode}-${Date.now()}@example.com`;
      const password = `better late than never ${Date.now()}`;
      const signedUp = await post("/sign-up/email", { email, password, username: `late_${Date.now() % 1e8}` }, `10.${net}.2.1`);
      assert.equal(signedUp.status, 200);
      const [{ link }] = await waitFor("the email", () => emailsTo(email).length === 1 && emailsTo(email));

      await browser.open(link.replace(/token=([^&]+)/, (_: string, token: string) => `token=${token.slice(0, -3)}abc`));
      await browser.waitForText("That confirmation link isn’t valid", '[role="alert"]', 30_000);

      const expired = await new SignJWT({ email })
        .setProtectedHeader({ alg: "HS256" })
        .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
        .sign(new TextEncoder().encode(process.env.BETTER_AUTH_SECRET));
      await browser.open(link.replace(/token=[^&]+/, `token=${expired}`));
      await browser.waitForText("That confirmation link has expired", '[role="alert"]', 30_000);
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { email } })).emailVerified, false);

      // Signing in explains, sends a link, and leads to the page for another.
      await open("/sign-in", "Sign in");
      await signIn(email, password);
      await browser.waitForText("Please confirm your email address first", '[role="alert"]');
      await browser.click('main a[href="/verify-email"]');
      await browser.waitForText("Confirm your email", "h1");
      await browser.waitForReact("main form");
      await browser.fill("input[name=email]", email);
      await browser.click('main button[type="submit"]');
      await browser.waitForText("still needs confirming, we’ve sent it a new link", "main");
      const sent = await waitFor("the third email", () => emailsTo(email).length === 3 && emailsTo(email));

      for (const again of [false, true]) {
        await browser.open(sent[2].link);
        await browser.waitForText("Your email address is confirmed", '[role="status"]', 30_000);
        assert.equal(await sessionCookie(), undefined, again ? "still not signed in" : "confirming doesn't sign in");
      }
      await browser.waitForReact("main form");
      await signIn(email, password);
      await waitFor("signed in", async () => (await browser.location()) === "/", 30_000);
    });

    test("confirming the email, signing in, and the account menu", async () => {
      const stamp = Date.now();
      const email = `confirm-${mode}-${stamp}@example.com`;
      const password = `the long way round ${stamp}`;
      // Signed up through the API, as the form above does.
      const response = await fetch(`${url}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: url, "x-forwarded-for": `10.9.${port % 10}.1` },
        body: JSON.stringify({ email, password, username: `Night_Owl_${stamp % 100000}` }),
      });
      assert.equal(response.status, 200);

      // Signing in before confirming: told to confirm, and sent a new link.
      await open("/sign-in", "Sign in");
      await signIn(email, password);
      await browser.waitForText("Please confirm your email address first", '[role="alert"]');
      const link = await waitFor("a second email", () => emailsTo(email)[1]?.link);

      await browser.open(link);
      await browser.waitForText("Your email address is confirmed", '[role="status"]', 30_000);
      assert.match(await browser.location(), /^\/sign-in\?verified=1/);
      await browser.waitForReact("main form");
      await signIn(email, password);

      await waitFor("the home page", async () => (await browser.location()) === "/", 30_000);
      await browser.waitForText(`Night_Owl_${stamp % 100000}`, "nav");
      assert.equal(await browser.count('nav a[href="/sign-up"]'), 0);
      assert.equal(await browser.text("nav button[aria-expanded] span[aria-hidden]"), "NO");

      // The menu, with the keyboard.
      const menuButton = "nav button[aria-expanded]";
      await browser.waitForReact(menuButton);
      await browser.focus(menuButton);
      await browser.pressEnter();
      await waitFor("the menu to open", async () => (await browser.run(`document.querySelector("${menuButton}").ariaExpanded`)) === "true");
      assert.match(await browser.text("nav [id]:not([hidden])"), /@Night_Owl_\d+[\s\S]*Your profile[\s\S]*Sign out/);
      await browser.pressTab();
      assert.equal(await browser.focused(), "Your profile");
      await browser.pressEscape();
      await waitFor("the menu to close", async () => (await browser.run(`document.querySelector("${menuButton}").ariaExpanded`)) === "false");
      assert.match(await browser.focused(), /Night_Owl/, "focus goes back to the button");

      // Signing out.
      await browser.click(menuButton);
      await browser.run(`[...document.querySelectorAll("nav button")].find((b) => b.innerText === "Sign out").click()`);
      await waitFor("the signed-out navbar", async () => (await browser.count('nav a[href="/sign-up"]')) === 1);
      assert.equal(await sessionCookie(), undefined);
      assert.equal(await prisma.session.count({ where: { user: { email } } }), 0);
    });

    test("after signing in, back to the page that asked; signed-in visitors skip the sign-in pages", async () => {
      const person = await account("Ada Lovelace");
      await open("/sign-in?next=%2Fdiary", "Sign in");
      await signIn(person.email, person.password);
      await waitFor("the diary", async () => (await browser.location()) === "/diary", 30_000);
      await browser.waitForText("AL", "nav");

      // Also on pages Next.js could otherwise build in advance, like the 404 page.
      await browser.open(`${url}/no-such-page`);
      await browser.waitForText("Page not found", "h1");
      await browser.waitForText("AL", "nav");
      assert.doesNotMatch(await browser.text("nav"), /Account unavailable|Sign in/);

      await browser.open(`${url}/sign-up`);
      await waitFor("the home page", async () => (await browser.location()) === "/");
      await browser.open(`${url}/sign-in?next=%2Fshows`);
      await waitFor("the shows page", async () => (await browser.location()) === "/shows");
    });

    test("wrong passwords: a clear message, then a wait for that account with a countdown", async () => {
      const person = await account();
      await open("/sign-in", "Sign in");
      for (let i = 1; i <= 4; i++) {
        await attempt(person.email, `not the right password ${i}`);
        assert.match(await browser.text('[role="alert"]'), /don’t match/);
        assert.equal(await browser.focused(), "input[password]", "ready to try again");
      }
      await signIn(person.email, person.password);
      // The 5th attempt in a minute, so the connection has to wait as well.
      await browser.waitForText("sign in to this account, and too many attempts from your connection", '[role="alert"]');
      assert.match(await browser.text('[role="alert"]'), /wait (1 minute|less than a minute)/);
      assert.match(await buttonText(), /^Try again in (1:00|0:[0-5]\d)$/);
      assert.equal(await browser.run(`document.querySelector('main button[type="submit"]').ariaDisabled`), "true");
      // Pressing it while waiting sends nothing.
      const before = browser.requests.length;
      await browser.click('main button[type="submit"]');
      await sleep(300);
      assert.ok(!browser.requests.slice(before).some((request) => request.includes("/api/auth/sign-in")));
    });

    test("too many attempts from one connection: says how long to wait", async () => {
      await open("/sign-in", "Sign in");
      for (let i = 1; i <= 5; i++) {
        await attempt(`nobody${i}-${Date.now()}@example.com`, "not the right password");
        assert.match(await browser.text('[role="alert"]'), /don’t match/);
      }
      await signIn(`nobody6-${Date.now()}@example.com`, "not the right password");
      await browser.waitForText("Too many attempts from your connection", '[role="alert"]');
      assert.match(await browser.text('[role="alert"]'), /wait (1 minute|less than a minute)/);
      assert.doesNotMatch(await browser.text('[role="alert"]'), /this account/);
      assert.match(await buttonText(), /^Try again in (1:00|0:[0-5]\d)$/);
    });

    test("the wait belongs to the account: not the page, tab, browser, password or connection", async () => {
      const person = await account();
      const other = await account();
      const shown = () => browser.text('[role="alert"]');
      const comeFrom = (n: number) =>
        browser.send("Network.setExtraHTTPHeaders", {
          headers: { "x-forwarded-for": `10.${mode === "development" ? 3 : 4}.0.${n}` },
        });
      const key = await throttleRow(person.email, async () => {
        for (let i = 1; i <= 4; i++) {
          await comeFrom(i);
          await open("/sign-in", "Sign in"); // a fresh page each time
          await attempt(person.email, `guess number ${i}, not right`);
          assert.match(await shown(), /don’t match/);
        }
      });
      const row = await prisma.signInThrottle.findUniqueOrThrow({ where: { key } });
      assert.equal(row.failures, 4);

      // A page that had been open for a while still starts at the right time.
      await open("/sign-in", "Sign in");
      await sleep(3_000);
      await browser.run(`{
        window.seen = [];
        new MutationObserver(() => window.seen.push(document.querySelector("main button[type=submit]").innerText))
          .observe(document.querySelector("main form"), { subtree: true, childList: true, characterData: true });
      }`);
      await signIn(person.email, person.password);
      await browser.waitForText("sign in to this account. For its protection", '[role="alert"]');
      const times = (await browser.run<string[]>("window.seen")).filter((text) => text.startsWith("Try again in"));
      const left = (row.lockedUntil!.getTime() - Date.now()) / 1000;
      const seconds = times.map((text) => { const [m, s] = text.slice(13).split(":").map(Number); return m * 60 + s; });
      assert.ok(seconds.length > 0 && seconds.every((s) => Math.abs(s - left) <= 3), `showed ${times}, ${left}s left`);

      // Another password: still waiting. Another account: free to try. Back again: still waiting.
      await browser.fill("input[name=password]", "yet another password");
      assert.match(await buttonText(), /^Try again in/);
      await browser.fill("input[name=email]", other.email);
      await waitFor("the button", async () => (await buttonText()) === "Sign in");
      assert.equal(await browser.count('[role="alert"]'), 0);
      await browser.fill("input[name=email]", person.email.toUpperCase());
      await waitFor("the wait", async () => /^Try again in/.test(await buttonText()));

      // A second browser, with its own cookies, from another address.
      const second = await Browser.launch();
      try {
        await second.send("Network.setExtraHTTPHeaders", { headers: { "x-forwarded-for": `10.${mode === "development" ? 3 : 4}.1.1` } });
        await second.open(`${url}/sign-in`);
        await second.waitForReact("main form");
        await second.fill("input[name=email]", person.email);
        await second.fill("input[name=password]", person.password);
        await second.click('main button[type="submit"]');
        await second.waitForText("sign in to this account", '[role="alert"]');
      } finally {
        await second.stop();
      }
      assert.deepEqual(await prisma.signInThrottle.findUnique({ where: { key } }), row, "nothing changed meanwhile");

      // A longer wait, close to a full minute boundary.
      await prisma.signInThrottle.update({ where: { key }, data: { lockedUntil: new Date(Date.now() + 14.5 * 60_000) } });
      await open("/sign-in", "Sign in");
      await signIn(person.email, person.password);
      await browser.waitForText("please wait 15 minutes", '[role="alert"]');
      assert.match(await buttonText(), /^Try again in 14:[23]\d$/);

      // When the wait ends, the page says so and signing in works.
      await prisma.signInThrottle.update({ where: { key }, data: { lockedUntil: new Date(Date.now() + 5_000) } });
      await open("/sign-in", "Sign in");
      await signIn(person.email, person.password);
      await browser.waitForText("please wait less than a minute", '[role="alert"]');
      await browser.waitForText("You can try again now.", '[role="status"]', 10_000);
      assert.equal(await buttonText(), "Sign in");
      await browser.click('main button[type="submit"]');
      await waitFor("signed in", async () => (await browser.location()) === "/", 30_000);
      assert.equal(await prisma.signInThrottle.findUnique({ where: { key } }), null);
    });

    test("a session in use is renewed, cookie included", async () => {
      const person = await account();
      await open("/sign-in", "Sign in");
      await signIn(person.email, person.password);
      await waitFor("signed in", async () => (await browser.location()) === "/", 30_000);

      // As if signed in 20 days ago, and last renewed then.
      const tenDaysLeft = new Date(Date.now() + 10 * DAY);
      await prisma.session.updateMany({ where: { userId: person.id }, data: { expiresAt: tenDaysLeft } });
      await browser.run("sessionStorage.clear()");
      await open("/", "Welcome");

      const renewed = await waitFor("the session to be renewed", async () => {
        const row = await prisma.session.findFirst({ where: { userId: person.id } });
        return row && row.expiresAt.getTime() > Date.now() + 29 * DAY ? row : undefined;
      });
      assert.ok(renewed);
      await waitFor("the cookie to be renewed", async () => {
        const cookie = await sessionCookie();
        return cookie && cookie.expires * 1000 > Date.now() + 29 * DAY;
      });
    });

    test("forms work for password managers and screen readers", async () => {
      await open("/sign-in", "Sign in");
      const fields = (selector: string) =>
        browser.run<string[][]>(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((input) =>
          [input.name, input.type, input.autocomplete, input.labels[0]?.innerText ?? ""])`);
      assert.deepEqual(await fields("main input"), [
        ["email", "email", "username", "Email address"],
        ["password", "password", "current-password", "Password"],
      ]);
      await open("/sign-up", "Create an account");
      assert.deepEqual(await fields("main input"), [
        ["email", "email", "username", "Email address"],
        ["handle", "text", "off", "Username"],
        ["password", "password", "new-password", "Password"],
      ]);
      // Hints are read out with their field.
      assert.match(
        await browser.run<string>(`document.getElementById(document.querySelector("input[name=password]").getAttribute("aria-describedby")).innerText`),
        /At least 15 characters/,
      );
    });

    test("phones: no sideways scrolling, and the account controls stay on the first line", async () => {
      await browser.setScreen({ width: 360, height: 740, phone: true });
      for (const page of ["/forgot-password", "/verify-email", "/sign-up", "/sign-in"]) {
        await open(page, "Email address");
        assert.ok(await browser.run<boolean>("document.documentElement.scrollWidth <= innerWidth"), page);
      }
      const brand = await browser.box('nav a[href="/"]');
      const signUp = await browser.box('nav a[href="/sign-up"]');
      assert.ok(brand && signUp && Math.abs(brand.top - signUp.top) < 20, "beside the name");

      const person = await account("A Very Long Display Name That Keeps Going On");
      await signIn(person.email, person.password);
      await waitFor("signed in", async () => (await browser.location()) === "/", 30_000);
      await browser.waitForReact("nav button[aria-expanded]");
      assert.ok(await browser.run<boolean>("document.documentElement.scrollWidth <= innerWidth"));
      await browser.click("nav button[aria-expanded]");
      const panel = await browser.box("nav [id]:not([hidden])");
      assert.ok(panel && panel.left >= 0 && panel.right <= 360, "the menu fits on screen");
    });

    test("database unavailable: the page still works, and errors are explained with a code", async () => {
      const person = await account();
      await open("/sign-in", "Sign in");
      await signIn(person.email, person.password);
      await waitFor("signed in", async () => (await browser.location()) === "/", 30_000);

      relay.set("off");
      await browser.open(`${url}/`);
      await browser.waitForText("Welcome to Afterwatch", "h1", 30_000);
      await browser.waitForText("Account unavailable", "nav");

      await browser.send("Network.clearBrowserCookies");
      await open("/sign-in", "Sign in");
      await signIn(person.email, person.password);
      await browser.waitForText("can’t reach our database", '[role="alert"]', 30_000);
      assert.match(await browser.text('[role="alert"]'), /Error code: \w+/);
    });

    test("the development inbox", async () => {
      const response = await fetch(`${url}/dev-inbox`);
      if (mode === "production") {
        assert.equal(response.status, 404, "never in production");
        return;
      }
      assert.equal(response.status, 200);
      await open("/dev-inbox", "Inbox");
      assert.match(await browser.text("main"), /Confirm your email|Open the link/);
    });
  });
}
