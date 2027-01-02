// Run with: npm run test:e2e
//
// Creating an account, signing in and out, in a real browser
// against the real app. Uses a database of its own (created and removed by
// the tests), and a temporary email inbox.
//
// Signing up checks the password with Have I Been Pwned, so it needs an
// internet connection (only the first 5 characters of the password's SHA-1
// hash are sent). Other accounts are created directly in the database.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import { hashPassword } from "better-auth/crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { WATCHLIST_ORDER } from "@/lib/personal/watchlistOrder";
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
  const id = `e2e${n}${Date.now()}`; // Better Auth needs the same one in both places
  const user = await prisma.user.create({
    data: {
      id,
      email: person.email,
      emailVerified: true,
      displayName: person.displayName,
      username: person.username,
      displayUsername: person.username,
      accounts: {
        create: {
          id: `e2e-account-${n}-${Date.now()}`,
          providerId: "credential",
          accountId: id,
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
      // First leave the last page: a late answer to it could bring its cookie back.
      await browser.open("about:blank");
      await browser.send("Network.clearBrowserCookies");
      await browser.send("Network.setExtraHTTPHeaders", {
        headers: { "x-forwarded-for": `10.${mode === "development" ? 1 : 2}.0.${++lastIp}` },
      });
    });
    afterEach(async (t) => {
      // What was on screen, and what the server said, to explain a failure.
      if ("passed" in t && !t.passed) {
        const screen = await browser.location().then(async (at) => `At ${at}:\n${await browser.text("main")}`, String);
        console.log(`Failed: ${t.name}\n${screen}\nServer: ${app.log.slice(-3000)}`);
      }
      await browser.setScreen();
    });

    const open = async (page: string, waitFor = "Televore") => {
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

    // Asks for a registration link through the API, as the form does.
    const registrationLink = async (email: string, ip: string, next?: string) => {
      const before = emailsTo(email).length;
      assert.equal((await post("/registration/start", { email, next }, ip)).status, 200);
      return (await waitFor("the email", () => emailsTo(email)[before])).link as string;
    };

    test("creating an account: the email address first, then a username and password, and signed in", async () => {
      await open("/sign-up", "Create an account");
      await browser.click('main button[type="submit"]');
      await browser.waitForText("Please enter your email address.");
      assert.equal(await browser.focused(), "input[email]");
      assert.equal(await browser.run(`document.querySelector("input[name=email]").getAttribute("aria-invalid")`), "true");
      await browser.fill("input[name=email]", "not-an-email");
      await browser.waitForText("valid email address");

      const stamp = Date.now();
      const email = `new-reader-${mode}-${stamp}@example.com`;
      await browser.fill("input[name=email]", email);
      await browser.click('main button[type="submit"]', 3); // an impatient person: still one email
      await browser.waitForText("Check your email", "main h2", 20_000);
      assert.ok((await browser.text("main")).includes(`Look for our email to ${email}`));
      assert.equal(await browser.focused(), "Check your email", "the news gets the focus");
      assert.equal((await waitFor("the email", () => emailsTo(email)[0])).kind, "finish-registration");

      // Sending it again, with a pause before the next time.
      const resend = "main button[type=button]";
      assert.equal(await browser.text(resend), "Send it again");
      await browser.click(resend, 3);
      await browser.waitForText("another one is on its way", '[role="status"]');
      assert.match(await browser.text(resend), /^Send again in (1:00|0:5\d)$/);
      await browser.click(resend);
      await sleep(700);
      assert.equal(emailsTo(email).length, 2);
      assert.equal(await prisma.user.count({ where: { email } }), 0, "no account yet");

      // The first link, although another was sent since. Opening it twice is fine.
      await browser.open(emailsTo(email)[0].link);
      await browser.waitForText(email, "main form", 60_000);
      await browser.open(emailsTo(email)[0].link);
      await browser.waitForText("You’re creating an account for", "main form", 30_000);
      await browser.waitForReact("main form");
      assert.equal(await sessionCookie(), undefined);

      // Sent empty: every field says what it needs, and the first one gets the focus.
      await browser.click('main button[type="submit"]');
      await browser.waitForText("Please choose a username.");
      assert.match(await browser.text("main form"), /Please choose a password\./);
      assert.equal(await browser.focused(), "input[handle]");
      // Checked when leaving a field; problems disappear as soon as they're fixed.
      await browser.fill("input[name=handle]", "ab");
      await browser.focus("input[name=password]");
      await browser.waitForText("Usernames need at least 3 characters.");
      await browser.fill("input[name=handle]", "admin");
      await browser.focus("input[name=password]");
      await browser.waitForText("That username isn’t available.");
      const taken = await account();
      await browser.fill("input[name=handle]", taken.username.toUpperCase());
      await browser.focus("input[name=password]");
      await browser.waitForText("That username is taken.");

      // The password can be shown and hidden again.
      await browser.fill("input[name=password]", "too short");
      await browser.waitForText("(9 so far)");
      const toggle = "input[name=password] + button";
      assert.equal(await browser.run(`document.querySelector("input[name=password]").type`), "password");
      await browser.click(toggle);
      assert.equal(await browser.run(`document.querySelector("input[name=password]").type`), "text");
      assert.equal(await browser.run(`document.querySelector(${JSON.stringify(toggle)}).ariaLabel`), "Hide password");

      await browser.fill("input[name=handle]", `Reader_${stamp % 1_000_000}`);
      await browser.focus("input[name=password]");
      await browser.waitForText("is available.");
      const password = `watching late at night ${stamp}`;
      await browser.fill("input[name=password]", password);
      await browser.waitForText("✓ Long enough.");
      await browser.click('main button[type="submit"]', 2);

      await waitFor("the home page", async () => (await browser.location()) === "/", 30_000);
      await browser.waitForText(`Reader_${stamp % 1_000_000}`, "header", 30_000);
      assert.ok(await sessionCookie());
      const user = await prisma.user.findUniqueOrThrow({ where: { email }, include: { sessions: true } });
      assert.deepEqual([user.emailVerified, user.sessions.length], [true, 1]);

      // Going back doesn't lead to the used link; opening it says it's used.
      await browser.open(emailsTo(email)[1].link);
      await browser.waitForText("This link doesn’t work", '[role="alert"]', 30_000);
      assert.equal(await browser.count("main form"), 0);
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
      await browser.click('main a[href^="/forgot-password"]');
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
      await browser.click('main a[href^="/forgot-password"]');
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

    test("registration links that are changed, expired or used, and asking for a new one", async () => {
      const email = `late-${mode}-${Date.now()}@example.com`;
      const link = await registrationLink(email, `10.${net}.2.1`);

      await browser.open(link.replace(/token=[^&]+/, "token=changed"));
      await browser.waitForText("This link doesn’t work", '[role="alert"]', 30_000);
      await browser.open(`${url}/sign-up/finish`);
      await browser.waitForText("This link doesn’t work", '[role="alert"]', 30_000);

      // It expires while the form is open.
      await browser.open(link);
      await browser.waitForText(email, "main form", 30_000);
      await browser.waitForReact("main form");
      await prisma.registrationEmail.updateMany({ where: { registration: { email } }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const password = `better late than never ${Date.now()}`;
      const username = `late_${Date.now() % 1e8}`;
      await browser.fill("input[name=handle]", username);
      await browser.fill("input[name=password]", password);
      await browser.click('main button[type="submit"]');
      await browser.waitForText("This link doesn’t work", '[role="alert"]', 30_000);
      assert.equal(await prisma.user.count({ where: { email } }), 0);

      await browser.click('main a[href="/sign-up"]');
      await browser.waitForText("Create an account", "h1", 30_000);
      await browser.waitForReact("main form");
      await browser.fill("input[name=email]", email);
      await browser.click('main button[type="submit"]');
      const fresh = await waitFor("the new email", () => emailsTo(email)[1]);

      // While someone else is signed in here: says so, and then switches.
      const other = await account("Someone Else");
      await open("/sign-in", "Sign in");
      await signIn(other.email, other.password);
      await waitFor("signed in", async () => (await browser.location()) === "/", 30_000);
      await browser.open(fresh.link);
      await browser.waitForText("You’re signed in as Someone Else.", '[role="status"]', 30_000);
      await browser.waitForReact("main form");
      await browser.fill("input[name=handle]", username);
      await browser.fill("input[name=password]", password);
      await browser.click('main button[type="submit"]');
      await waitFor("the home page", async () => (await browser.location()) === "/", 30_000);
      await browser.waitForText(username, "header", 30_000);
    });

    test("an address that already has an account: the same page, and its owner is told by email", async () => {
      const person = await account();
      await open("/sign-up", "Create an account");
      await browser.fill("input[name=email]", person.email);
      await browser.click('main button[type="submit"]');
      await browser.waitForText("Check your email", "main h2", 20_000);
      assert.ok((await browser.text("main")).includes(`Look for our email to ${person.email}`));
      const [sent] = await waitFor("the email", () => emailsTo(person.email).length === 1 && emailsTo(person.email));
      assert.equal(sent.kind, "existing-account");
      assert.doesNotMatch(sent.text, /token=/);
    });

    test("signing in, and the account menu", async () => {
      const person = await account("Night Owl");
      const { email, password } = person;
      await open("/sign-in", "Sign in");
      await signIn(email, password);
      await waitFor("the home page", async () => (await browser.location()) === "/", 30_000);
      await browser.waitForText("Night Owl", "header");
      assert.equal(await browser.count('header a[href^="/sign-up"]'), 0);
      assert.equal(await browser.text("header button[aria-expanded] span[aria-hidden]"), "NO");

      // The menu, with the keyboard.
      const menuButton = "header button[aria-expanded]";
      await browser.waitForReact(menuButton);
      await browser.focus(menuButton);
      await browser.pressEnter();
      await waitFor("the menu to open", async () => (await browser.run(`document.querySelector("${menuButton}").ariaExpanded`)) === "true");
      assert.match(await browser.text("header .account .drop"), /@reader_\d+[\s\S]*Your profile[\s\S]*Sign out/);
      await browser.pressTab();
      assert.equal(await browser.focused(), "Your profile");
      await browser.pressEscape();
      await waitFor("the menu to close", async () => (await browser.run(`document.querySelector("${menuButton}").ariaExpanded`)) === "false");
      assert.match(await browser.focused(), /Night Owl/, "focus goes back to the button");

      // Signing out.
      await browser.click(menuButton);
      await browser.run(`[...document.querySelectorAll("header button")].find((b) => b.innerText === "Sign out").click()`);
      await waitFor("the signed-out navbar", async () => (await browser.count('header a[href^="/sign-up"]')) === 1);
      assert.equal(await sessionCookie(), undefined);
      assert.equal(await prisma.session.count({ where: { user: { email } } }), 0);
    });

    test("after signing in, back to the page that asked; signed-in visitors skip the sign-in pages", async () => {
      const person = await account("Ada Lovelace");
      await open("/sign-in?next=%2Fdiary", "Sign in");
      await signIn(person.email, person.password);
      await waitFor("the diary", async () => (await browser.location()) === "/diary", 30_000);
      await browser.waitForText("AL", "header");

      // Also on pages Next.js could otherwise build in advance, like the 404 page.
      await browser.open(`${url}/no-such-page`);
      await browser.waitForText("Page not found", "h1");
      await browser.waitForText("AL", "header");
      assert.doesNotMatch(await browser.text("header"), /Account unavailable|Sign in/);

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

    describe("personal pages", () => {
      const PAGES = ["/watchlist", "/diary", "/library", "/profile", "/settings"];
      // Someone with a diary of their own: one show, watched without a date, so that
      // the entry is there whatever the month.
      const noteOf = (person: { username: string }) => `a private note by ${person.username}`;
      const reader = async (showTitle: string) => {
        const person = await account();
        const show = await prisma.show.create({
          data: { title: showTitle, seasons: { create: { seasonNumber: 1, episodes: { create: { episodeNumber: 1, title: "Pilot" } } } } },
          include: { seasons: { include: { episodes: true } } },
        });
        await prisma.watchLog.create({
          data: { userId: person.id, scope: "EPISODE", episodeId: show.seasons[0].episodes[0].id, isViewing: true, review: noteOf(person), requestId: randomUUID() },
        });
        await prisma.watchlistItem.create({ data: { userId: person.id, showId: show.id } });
        const season = `/shows/${show.id}/seasons/1-${show.seasons[0].id}`;
        return { ...person, showTitle, season, episode: `${season}/episodes/1-${show.seasons[0].episodes[0].id}`, show: `/shows/${show.id}` };
      };
      type Reader = Awaited<ReturnType<typeof reader>>;
      let ip = 0;
      const cookieFor = async (person: Reader) => {
        const response = await post("/sign-in/email", { email: person.email, password: person.password }, `10.${net}.7.${++ip}`);
        assert.equal(response.status, 200);
        return response.headers.getSetCookie().find((c) => c.startsWith(SESSION_COOKIE))!.split(";")[0];
      };
      const get = async (page: string, headers: Record<string, string> = {}) => {
        const response = await fetch(url + page, { headers, redirect: "manual" });
        return { status: response.status, location: response.headers.get("location"), cache: response.headers.get("cache-control"), text: await response.text() };
      };
      const isPrivate = (text: string, person: Reader) =>
        [person.email, person.showTitle, noteOf(person)].some((secret) => text.includes(secret));
      const enter = async (person: Omit<Reader, "season">, page: string) => {
        await open(`/sign-in?next=${encodeURIComponent(page)}`, "Sign in");
        await signIn(person.email, person.password);
        await waitFor(page, async () => (await browser.location()) === page, 30_000);
      };

      test("direct requests: visitors are redirected, others get only their own, whatever they send along", async () => {
        const a = await reader(`Secret Harbour ${mode}`);
        const b = await reader(`Quiet Valley ${mode}`);
        const [cookieA, cookieB] = [await cookieFor(a), await cookieFor(b)];
        for (const page of PAGES) {
          const next = `/sign-in?next=${encodeURIComponent(page)}`;
          for (const headers of [{}, { rsc: "1" }, { "x-user-id": a.id, cookie: `userId=${a.id}` }] as Record<string, string>[]) {
            const visitor = await get(`${page}?userId=${a.id}`, headers);
            assert.ok(!isPrivate(visitor.text, a));
            // A page request is redirected at once; Next.js's own requests carry the redirect inside.
            if (!headers.rsc) assert.deepEqual([visitor.status, visitor.location], [307, next], page);
          }
          for (const cookie of [`${SESSION_COOKIE}=${a.id}`, `${cookieA.slice(0, -4)}AAAA`]) {
            const forged = await get(page, { cookie });
            assert.deepEqual([forged.status, forged.location], [307, `${next}&ended=1`]);
          }

          const own = await get(page, { cookie: cookieA });
          assert.equal(own.status, 200);
          assert.ok(own.text.includes(page === "/profile" || page === "/settings" ? a.email : a.showTitle), page);
          assert.equal(own.text.includes(noteOf(a)), page === "/diary", "reviews are in the diary only");
          assert.match(own.cache ?? "", /no-store/, "not kept by browsers or proxies");
          for (const attempt of [page, `${page}?userId=${a.id}&id=${a.id}&user=${a.username}`]) {
            const other = await get(attempt, { cookie: `userId=${a.id}; ${cookieB}`, "x-user-id": a.id });
            assert.equal(other.status, 200);
            assert.ok(!isPrivate(other.text, a), `${b.email} sees nothing of ${a.email} on ${attempt}`);
          }
          for (const address of [`${page}/${a.id}`, `${page}/${a.username}`]) {
            assert.equal((await get(address, { cookie: cookieB })).status, 404);
          }
        }

        // Signing out ends the session on the server: a copy of the cookie is useless.
        const out = await fetch(`${url}/api/auth/sign-out`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: url, cookie: cookieA },
          body: "{}",
        });
        assert.equal(out.status, 200);
        for (const page of PAGES) {
          const after = await get(page, { cookie: cookieA });
          assert.equal(after.status, 307);
          assert.ok(!isPrivate(after.text, a));
        }
        assert.equal((await get("/diary", { cookie: cookieB })).status, 200, "the other person is still signed in");
      });

      test("from the navbar to sign in and on to the page; then signing out, going back, and someone else", async () => {
        const a = await reader(`Paper Lanterns ${mode}`);
        const b = await reader(`Winter Road ${mode}`);
        await open("/", "Welcome");
        await browser.click('nav a[href="/diary"]');
        await waitFor("the sign-in page", async () => (await browser.location()) === "/sign-in?next=%2Fdiary", 30_000);
        await browser.waitForReact("main form");
        assert.equal(await browser.count('main [role="status"]'), 0, "no word of an ended session");
        await signIn(a.email, a.password);
        await waitFor("the diary", async () => (await browser.location()) === "/diary", 30_000);
        await browser.waitForText(a.showTitle, "main");
        assert.match(await browser.text("main"), /S1 E1 · Pilot · No date/);
        await browser.waitForReact('nav a[href="/library"]');
        await browser.click('nav a[href="/library"]');
        await browser.waitForText("Library", "h1");
        await browser.waitForText(a.showTitle, "main");
        await browser.click('header a[href="/profile"]');
        await browser.waitForText(a.email, "main");

        await browser.waitForReact("header button[aria-expanded]");
        await browser.click("header button[aria-expanded]");
        await browser.run(`[...document.querySelectorAll("header button")].find((x) => x.innerText === "Sign out").click()`);
        await waitFor("the sign-in page", async () => (await browser.location()) === "/sign-in?next=%2Fprofile", 30_000);
        await waitFor("the signed-out navbar", async () => (await browser.count('header a[href^="/sign-up"]')) === 1);
        for (let i = 0; i < 3; i++) {
          await browser.run("history.back()");
          await sleep(700);
          assert.ok(!isPrivate(await browser.text("body"), a), `back ${i + 1}: ${await browser.location()}`);
        }

        await enter(b, "/diary");
        await browser.waitForText(b.showTitle, "main");
        assert.ok(!isPrivate(await browser.text("body"), a));
      });

      const signOut = async (tab: Browser) => {
        await tab.waitForReact("header button[aria-expanded]");
        await tab.click("header button[aria-expanded]");
        await tab.run(`[...document.querySelectorAll("header button")].find((x) => x.innerText === "Sign out").click()`);
      };
      const signedOut = (tab: Browser) =>
        waitFor("the signed-out navbar", async () => (await tab.count('header a[href^="/sign-up"]')) === 1, 30_000);
      const tabAt = async (page: string, text: string) => {
        const tab = await browser.newTab();
        await tab.send("Network.setExtraHTTPHeaders", { headers: { "x-forwarded-for": `10.${net}.8.${++ip}` } });
        await tab.open(url + page);
        await tab.waitForText(text, "main", 30_000);
        await tab.waitForReact("header button[aria-expanded]");
        return tab;
      };

      test("signing out in one tab signs out the others, and nothing private stays on screen", async () => {
        const a = await reader(`Amber Coast ${mode}`);
        const b = await reader(`Velvet Hour ${mode}`);
        await enter(a, "/diary");
        await browser.waitForText(a.showTitle, "main");
        await browser.waitForReact('nav a[href="/library"]');
        await browser.click('nav a[href="/library"]'); // so that "back" has something to show
        await waitFor("the library", async () => (await browser.location()) === "/library");
        const profile = await tabAt("/profile", a.email);
        const episode = await tabAt(a.episode, noteOf(a));
        const leaving = await tabAt("/diary", a.showTitle);
        try {
          await signOut(leaving);
          for (const [tab, page] of [[browser, "library"], [profile, "profile"], [leaving, "diary"]] as const) {
            await waitFor(`${page} to be left`, async () => (await tab.location()) === `/sign-in?next=%2F${page}`, 30_000);
            await signedOut(tab);
            assert.ok(!isPrivate(await tab.text("body"), a), page);
            assert.equal(await tab.count('main [role="status"]'), 0, "signing out isn't reported as an ended session");
          }
          // Public pages stay, without the personal part.
          await episode.waitForText("Sign in to keep track", "main", 30_000);
          await signedOut(episode);
          assert.equal(await episode.location(), a.episode);
          for (let i = 0; i < 2; i++) {
            await browser.run("history.back()");
            await sleep(700);
            assert.ok(!isPrivate(await browser.text("body"), a), `back ${i + 1}`);
          }

          // Someone else signs in: a tab still showing the first person changes too.
          await enter(a, "/diary");
          await browser.waitForText(a.showTitle, "main");
          await browser.waitForReact("header button[aria-expanded]");
          await browser.send("Network.clearBrowserCookies"); // the session is lost without signing out
          await profile.open(`${url}/sign-in`);
          await profile.waitForReact("main form");
          await profile.fill("input[name=email]", b.email);
          await profile.fill("input[name=password]", b.password);
          await profile.click('main button[type="submit"]');
          await browser.waitForText(b.showTitle, "main", 30_000);
          await browser.waitForText(b.displayName, "header");
          assert.ok(!isPrivate(await browser.text("body"), a));
        } finally {
          for (const tab of [profile, episode, leaving]) await tab.close();
        }
      });

      // The settings page, each form being found by its name.
      const form = (name: string) => `main form[aria-label="${name}"]`;
      const submit = (name: string) => browser.click(`${form(name)} button[type="submit"]`);
      const inSettings = async (person: Reader) => {
        await enter(person, "/settings");
        await browser.waitForText("Signed-in devices", "main");
        await browser.waitForReact(form("Profile"));
      };
      const shownIn = (tab: Browser, name: string) => tab.run<string>(`document.querySelector("main input[name=${name}]").value`);

      test("settings: a new name and username appear everywhere, also in other tabs", async () => {
        const person = await reader(`Copper Bells ${mode}`);
        const neighbour = await account();
        await open("/", "Welcome");
        await inSettings(person);
        const main = await browser.text("main");
        assert.match(main, new RegExp(`${person.email.replace(/\./g, "\\.")}[\\s\\S]*Confirmed`));
        assert.equal(await browser.count("main input[type=email]"), 0, "the email address can't be edited");

        // Checked on leaving a field, and again by the server.
        await browser.fill("input[name=displayName]", "");
        await browser.fill("input[name=handle]", neighbour.username.toUpperCase());
        await browser.waitForText("Please enter a display name.", form("Profile"));
        await browser.focus("input[name=displayName]");
        await browser.waitForText("That username is taken.", form("Profile"));
        await browser.fill("input[name=displayName]", "Zoë 🎬 Night");
        await submit("Profile");
        await waitFor("the username field", async () => (await browser.focused()) === "input[handle]");
        assert.ok(!(await browser.text("header")).includes("Zoë"), "nothing is saved");

        const settings = await tabAt("/settings", person.email);
        const show = await tabAt("/shows", "Shows");
        try {
          await settings.fill("input[name=currentPassword]", "half typed");
          const username = `Zoe_${Date.now() % 1e9}`;
          await browser.fill("input[name=handle]", username);
          await browser.click(`${form("Profile")} button[type="submit"]`, 3);
          await browser.waitForText("Your profile is saved.", form("Profile"));
          for (const tab of [browser, settings, show]) await tab.waitForText("Zoë 🎬 Night", "header");
          await waitFor("the other tab's form", async () => (await shownIn(settings, "handle")) === username);
          assert.equal(await shownIn(settings, "displayName"), "Zoë 🎬 Night");
          assert.equal(await shownIn(settings, "currentPassword"), "half typed", "what's typed there stays");
          assert.equal(browser.requests.filter((r) => r.endsWith("/update-user")).length >= 1, true);
          await waitFor("the button", async () => (await browser.text(`${form("Profile")} button[type="submit"]`)) === "Save profile");
          assert.deepEqual([await shownIn(browser, "displayName"), await shownIn(browser, "handle")], ["Zoë 🎬 Night", username]);
          await submit("Profile");
          await browser.waitForText("nothing new to save", form("Profile"));

          await browser.click('header a[href="/profile"]');
          await browser.waitForText(`@${username}`, "main");
          await browser.waitForText("Zoë 🎬 Night", "main");
          const saved = (await prisma.user.findUnique({ where: { id: person.id } }))!;
          assert.deepEqual([saved.username, saved.displayUsername], [username.toLowerCase(), username]);

          // Changed on another device: seen when the tab is looked at again.
          await prisma.user.update({ where: { id: person.id }, data: { displayName: "From my phone" } });
          await show.run(`sessionStorage.setItem("afterwatch:session-checked-at", "0")`);
          await show.send("Page.bringToFront");
          await show.waitForText("From my phone", "header");
        } finally {
          for (const tab of [settings, show]) await tab.close();
        }
      });

      test("settings: a new password needs the current one, and signs out the other devices but not this browser", async () => {
        const person = await reader(`Tin Whistle ${mode}`);
        const phone = await cookieFor(person);
        await inSettings(person);
        const tab = await tabAt("/diary", person.showTitle);
        try {
          await submit("Password");
          await browser.waitForText("Please enter your current password.", form("Password"));
          assert.equal(await browser.focused(), "input[currentPassword]");
          const password = `a changed password ${Date.now()}`;
          await browser.fill("input[name=currentPassword]", "not the right password");
          await browser.fill("input[name=newPassword]", "short");
          await submit("Password");
          await browser.waitForText("Passwords need at least 15 characters", form("Password"));
          await browser.fill("input[name=newPassword]", password);
          await submit("Password");
          await browser.waitForText("That isn’t your current password.", form("Password"));
          assert.equal((await get("/diary", { cookie: phone })).status, 200, "nothing has changed yet");

          await browser.fill("input[name=currentPassword]", person.password);
          await submit("Password");
          await browser.waitForText("Your new password is saved", form("Password"));
          assert.deepEqual([await shownIn(browser, "currentPassword"), await shownIn(browser, "newPassword")], ["", ""]);
          assert.equal((await get("/diary", { cookie: phone })).status, 307, "the phone is signed out");
          for (const one of [browser, tab]) {
            await one.open(`${url}/diary`);
            await one.waitForText(person.showTitle, "main");
          }
          const old = await post("/sign-in/email", { email: person.email, password: person.password }, `10.${net}.7.${++ip}`);
          assert.equal(old.status, 401);
          const fresh = await post("/sign-in/email", { email: person.email, password }, `10.${net}.7.${++ip}`);
          assert.equal(fresh.status, 200);
        } finally {
          await tab.close();
        }
      });

      test("settings: after 4 wrong passwords, a countdown", async () => {
        const person = await reader(`Glass Anchor ${mode}`);
        await inSettings(person);
        await browser.fill("input[name=newPassword]", "a perfectly good password");
        const sent = () => browser.requests.filter((r) => r.endsWith("/change-password")).length;
        for (let i = 0; i < 5; i++) {
          const before = sent();
          await browser.fill("input[name=currentPassword]", `wrong password ${i}`);
          await submit("Password");
          await browser.waitForText(i < 4 ? "That isn’t your current password." : "The current password was wrong too many times.", form("Password"));
          assert.equal(sent(), before + 1);
        }
        assert.match(await browser.text(`${form("Password")} button[type="submit"]`), /^Try again in (1:00|0:5\d)$/);
        const before = sent();
        await submit("Password");
        await sleep(300);
        assert.equal(sent(), before, "not sent while waiting");
      });

      test("settings: signing out of all devices, after confirming", async () => {
        const person = await reader(`Salt Orchard ${mode}`);
        const phone = await cookieFor(person);
        const neighbour = await reader(`Stone Lantern ${mode}`);
        const theirs = await cookieFor(neighbour);
        await inSettings(person);
        const diary = await tabAt("/diary", person.showTitle);
        const button = (text: string) => browser.run(`[...document.querySelectorAll("main button")].find((x) => x.innerText === ${JSON.stringify(text)}).click()`);
        const asked = () => browser.count("dialog[open]");
        try {
          await browser.run(`[...document.querySelectorAll("main button")].at(-3).focus()`); // as a real click does
          assert.equal(await browser.focused(), "Sign out of all devices");
          await button("Sign out of all devices");
          await browser.waitForText("including here", "dialog[open]");
          assert.equal(await browser.focused(), "Cancel");
          await browser.pressEscape();
          await waitFor("the dialog to close", async () => (await asked()) === 0);
          assert.equal(await browser.focused(), "Sign out of all devices");
          await button("Sign out of all devices");
          await button("Cancel");
          assert.equal(await asked(), 0);
          assert.equal((await get("/diary", { cookie: phone })).status, 200, "nobody is signed out yet");

          // The database is away: says so, and can be tried again.
          await button("Sign out of all devices");
          relay.set("off");
          await button("Sign out everywhere");
          await browser.waitForText("We can’t reach our database right now", 'dialog[open] [role="alert"]', 30_000);
          assert.match(await browser.text("dialog[open]"), /Error code: \S+/);
          relay.set("on");
          await button("Sign out everywhere");
          await browser.waitForText("You’re signed out on all your devices.", '[role="status"]', 30_000);
          await signedOut(browser);
          await waitFor("the other tab to leave", async () => (await diary.location()) === "/sign-in?next=%2Fdiary", 30_000);
          assert.ok(!isPrivate(await diary.text("body"), person));
          assert.equal((await get("/diary", { cookie: phone })).status, 307);
          assert.equal((await get("/diary", { cookie: theirs })).status, 200, "other people stay signed in");
          assert.equal(await prisma.session.count({ where: { userId: person.id } }), 0);
        } finally {
          await diary.close();
        }
      });

      test("settings: a session that has ended, and a database that's away, are explained", async () => {
        const person = await reader(`Dry Harbour ${mode}`);
        await inSettings(person);
        relay.set("off");
        await browser.fill("input[name=displayName]", "Not saved yet");
        await submit("Profile");
        await browser.waitForText("We can’t reach our database right now", `${form("Profile")} [role="alert"]`, 30_000);
        assert.equal(await shownIn(browser, "displayName"), "Not saved yet");
        relay.set("on");
        await prisma.session.deleteMany({ where: { userId: person.id } });
        await submit("Profile");
        await browser.waitForText("Your session has ended", '[role="status"]', 30_000);
        assert.equal(await browser.location(), "/sign-in?next=%2Fsettings&ended=1");
        await signedOut(browser);
        assert.equal((await prisma.user.findUnique({ where: { id: person.id } }))!.displayName, person.displayName);
        await browser.waitForReact("main form");
        await signIn(person.email, person.password);
        await waitFor("the settings", async () => (await browser.location()) === "/settings", 30_000);
      });

      test("back to a private page left in the browser's memory, after signing out", async () => {
        const person = await reader(`Hollow Moon ${mode}`);
        await enter(person, "/diary");
        await browser.waitForText(person.showTitle, "main");
        await browser.open(`${url}/shows`); // a full page load, unlike a click on a link
        await browser.waitForText("Shows", "h1");
        await signOut(browser);
        await signedOut(browser);
        await browser.run("history.back()");
        await waitFor("the sign-in page", async () => (await browser.location()).startsWith("/sign-in?next=%2Fdiary"), 30_000);
        assert.ok(!isPrivate(await browser.text("body"), person));
      });

      test("a session ended on another device is noticed when the tab is looked at again", async (t) => {
        t.after(await browser.inUtc());
        const person = await reader(`Iron Garden ${mode}`);
        await enter(person, "/diary");
        await browser.waitForText(person.showTitle, "main");
        await browser.waitForReact("header button[aria-expanded]");
        const checks = () => browser.requests.filter((request) => request.endsWith("/get-session")).length;
        const look = () => browser.run(`document.dispatchEvent(new Event("visibilitychange"))`);
        await browser.run(`sessionStorage.setItem("afterwatch:session-checked-at", String(Date.now()))`);
        const before = checks();
        for (let i = 0; i < 5; i++) await look();
        await sleep(300);
        assert.equal(checks(), before, "not asked again within a minute");

        const later = `sessionStorage.setItem("afterwatch:session-checked-at", String(Date.now() - 61_000))`;
        await browser.run(later);
        await look();
        await waitFor("one check", () => checks() === before + 1);
        await sleep(500);
        assert.equal(await browser.location(), "/diary", "still signed in: nothing happens");

        // While the database is away, nobody is signed out by mistake.
        relay.set("off");
        await browser.run(later);
        await look();
        await sleep(1_000);
        await browser.waitForText(person.showTitle, "main");
        relay.set("on");

        await prisma.session.deleteMany({ where: { userId: person.id } });
        await browser.run(later);
        await look();
        await browser.waitForText("Your session has ended", '[role="status"]', 30_000);
        assert.equal(await browser.location(), "/sign-in?next=%2Fdiary&ended=1");
        await signedOut(browser);
        assert.ok(!isPrivate(await browser.text("body"), person));
      });

      test("the destination survives a password reset, also on another device", async () => {
        const person = await reader(`Marble Tide ${mode}`);
        await open("/shows?q=it%27s+%28a%29+%26+b", "Shows");
        await waitFor("the link", async () => (await browser.run<string>(`document.querySelector('header a[href^="/sign-in"]').getAttribute("href")`)).includes("q%3D"));
        await browser.click('header a[href^="/sign-in"]');
        await browser.waitForText("Sign in", "h1");
        const wanted = new URL(await browser.location(), url).searchParams.get("next")!;
        assert.equal(new URL(wanted, url).searchParams.get("q"), "it's (a) & b");
        await browser.click('main a[href^="/forgot-password"]');
        await browser.waitForText("Forgot your password?", "h1");
        await browser.waitForReact("main form");
        await browser.fill("input[name=email]", person.email);
        await browser.click('main button[type="submit"]');
        await browser.waitForText("Check your email", "main h2");
        await browser.click("main button[type=button]"); // sent again: kept as well
        const [first, second] = await waitFor("both emails", () => emailsTo(person.email).length === 2 && emailsTo(person.email));

        const phone = await Browser.launch();
        try {
          await phone.send("Network.setExtraHTTPHeaders", { headers: { "x-forwarded-for": `10.${net}.8.${++ip}` } });
          await phone.open(second.link);
          await phone.waitForReact("main form");
          const password = `another device ${Date.now()}`;
          await phone.fill("input[name=password]", password);
          await phone.click('main button[type="submit"]');
          await phone.waitForText("Your new password is saved", '[role="status"]', 30_000);
          // The other link is dead now, and still knows the way.
          await phone.open(first.link);
          await phone.waitForText("This link doesn’t work", '[role="alert"]');
          await phone.waitForReact("main a");
          await phone.click('main a[href^="/forgot-password"]');
          await phone.waitForText("Forgot your password?", "h1");
          await phone.click('header a[href^="/sign-in"]');
          await phone.waitForText("Welcome back", "main");
          await phone.waitForReact("main form");
          await phone.fill("input[name=email]", person.email);
          await phone.fill("input[name=password]", password);
          await phone.click('main button[type="submit"]');
          await waitFor("the search", async () => (await phone.location()) === wanted, 30_000);
        } finally {
          await phone.stop();
        }
      });

      test("the destination survives creating an account, even with a bad link on the way", async () => {
        const stamp = Date.now();
        const email = `wanderer-${mode}-${stamp}@example.com`;
        await open("/library", "Sign in");
        assert.equal(await browser.location(), "/sign-in?next=%2Flibrary");
        await browser.click('main a[href^="/sign-up"]');
        await browser.waitForText("Create an account", "h1");
        await browser.waitForReact("main form");
        await browser.fill("input[name=email]", email);
        await browser.click('main button[type="submit"]');
        await browser.waitForText("Check your email", "main h2", 20_000);
        const { link } = await waitFor("the email", () => emailsTo(email)[0]);

        await browser.open(link.replace(/token=[^&]+/, "token=broken"));
        await browser.waitForText("This link doesn’t work", '[role="alert"]', 30_000);
        await browser.click('main a[href^="/sign-up?next=%2Flibrary"]');
        await browser.waitForText("Create an account", "h1", 30_000);
        await browser.waitForReact("main form");
        await browser.fill("input[name=email]", email);
        await browser.click('main button[type="submit"]');
        const second = await waitFor("the new email", () => emailsTo(email)[1]);

        // On another device than the one that asked.
        const phone = await Browser.launch();
        try {
          await phone.open(second.link);
          await phone.waitForText(email, "main form", 30_000);
          await phone.waitForReact("main form");
          await phone.fill("input[name=handle]", `way_${stamp % 1e9}`);
          await phone.fill("input[name=password]", `the scenic route ${stamp}`);
          await phone.click('main button[type="submit"]');
          await waitFor("the library", async () => (await phone.location()) === "/library", 30_000);
          await phone.waitForText("Your library is empty", "main");
        } finally {
          await phone.stop();
        }
      });

      test("links changed to lead elsewhere end up on the home page", async () => {
        const person = await account();
        for (const next of ["https://evil.example", "//evil.example", "/.//evil.example", "/api/auth/get-session"]) {
          for (const page of ["/sign-in", "/sign-up", "/forgot-password", "/sign-up/finish", "/reset-password"]) {
            const { text } = await get(`${page}?next=${encodeURIComponent(next)}`);
            assert.doesNotMatch(text, /href="[^"]*(evil|get-session)/, `${page} ${next}`);
          }
        }
        assert.equal((await post("/request-password-reset", { email: person.email }, `10.${net}.8.${++ip}`)).status, 200);
        const { link } = await waitFor("the email", () => emailsTo(person.email)[0]);
        await browser.open(`${link}&next=${encodeURIComponent("/.//evil.example")}`);
        await browser.waitForReact("main form");
        const password = `not falling for it ${Date.now()}`;
        await browser.fill("input[name=password]", password);
        await browser.click('main button[type="submit"]');
        await browser.waitForText("Your new password is saved", '[role="status"]', 30_000);
        await browser.open(`${url}/sign-in?next=${encodeURIComponent("/.//evil.example")}`);
        await browser.waitForReact("main form");
        await signIn(person.email, password);
        await waitFor("the home page", async () => (await browser.run<string>("location.href")) === `${url}/`, 30_000);
      });

      test("a session that ends while browsing: says so, updates the navbar, and returns", async () => {
        const person = await reader(`Glass Orchard ${mode}`);
        await enter(person, person.show);
        await browser.waitForReact('nav a[href="/diary"]');
        await prisma.session.updateMany({ where: { userId: person.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
        await browser.click('nav a[href="/diary"]');
        await browser.waitForText("Your session has ended", '[role="status"]', 30_000);
        assert.equal(await browser.location(), "/sign-in?next=%2Fdiary&ended=1");
        await waitFor("the signed-out navbar", async () => (await browser.count('header a[href^="/sign-up"]')) === 1);
        await browser.waitForReact("main form");
        await signIn(person.email, person.password);
        await waitFor("the diary", async () => (await browser.location()) === "/diary", 30_000);
        await browser.waitForText(person.showTitle, "main");
      });

      test("catalog pages stay public, with what belongs to whoever is signed in", async () => {
        const a = await reader(`Copper Sky ${mode}`);
        const b = await reader(`Salt and Stars ${mode}`);
        for (const page of ["/shows", a.show, a.season, a.episode]) {
          const visitor = await get(page);
          assert.equal(visitor.status, 200, page);
          assert.ok(visitor.text.includes(a.showTitle));
          if (page !== "/shows") assert.ok(visitor.text.includes(`href="/sign-in?next=${encodeURIComponent(page)}"`), page);
        }
        const hero = () => browser.text(".hero");
        await open(a.episode, "Pilot");
        assert.match(await hero(), /Sign in to keep track/);
        await browser.click(".hero .acts a");
        await browser.waitForText("Sign in", "h1");
        await browser.waitForReact("main form");
        await signIn(a.email, a.password);
        await waitFor("the episode", async () => (await browser.location()) === a.episode, 30_000);
        await browser.waitForText(noteOf(a), '[aria-labelledby="entries-heading"]');

        const asB = await get(a.episode, { cookie: await cookieFor(b) });
        assert.match(asB.text, /Mark as watched/);
        assert.ok(!asB.text.includes(noteOf(a)));

        // Only the personal part fails: the rest of the page still works.
        await prisma.$executeRawUnsafe('ALTER TABLE "WatchLog" RENAME TO "WatchLogAway"');
        try {
          await browser.open(url + a.episode);
          await browser.waitForText("We couldn’t load your activity", '[role="alert"]');
          assert.match(await browser.text('[role="alert"]'), /Error code: \w+/);
          assert.equal(await browser.text("h1"), "Pilot");
        } finally {
          await prisma.$executeRawUnsafe('ALTER TABLE "WatchLogAway" RENAME TO "WatchLog"');
        }
      });

      describe("marking as watched", () => {
        const BUTTON = ".hero button[data-watched]"; // on an episode's page
        const MARK = "[data-mark=season]";
        const PROGRESS = "#episodes-heading"; // on a season's page
        const TOAST = "[data-toasts]";
        const HEADING = "#seasons-heading"; // on the show's page
        const tick = (key: string) => `li[data-episode="${key}"] button[aria-pressed]`;
        const ticked = async () =>
          (await browser.run<string>(
            `[...document.querySelectorAll('li[data-episode] button[aria-pressed="true"]')].map((b) => b.closest("li").dataset.episode).join()`,
          )) ?? "";
        const press = (text: string) =>
          browser.run(`[...document.querySelectorAll('main button, [data-toasts] button')].find((b) => b.innerText === "${text}").click()`);
        const saved = (person: { id: string }) => prisma.episodeWatch.count({ where: { userId: person.id } });

        // Season 1 has three aired episodes, season 2 one aired and one upcoming.
        const viewer = async (title: string) => {
          const [person, old] = [await account(), new Date("2020-01-05")];
          const show = await prisma.show.create({
            data: {
              title,
              seasons: {
                create: [
                  { seasonNumber: 1, episodes: { create: [1, 2, 3].map((episodeNumber) => ({ episodeNumber, airDate: old })) } },
                  { seasonNumber: 2, episodes: { create: [{ episodeNumber: 1, airDate: old }, { episodeNumber: 2, airDate: new Date("2090-01-01") }] } },
                ],
              },
            },
          });
          return { ...person, showId: show.id, showTitle: title, show: `/shows/${show.id}`, episode: "" };
        };

        test("episodes, seasons and shows: ticks, undo, unmarking, and it's all still there afterwards", async () => {
          const person = await viewer(`Paper Lanterns ${mode}`);
          const season = `${person.show}/seasons/1`;
          await enter(person, season);
          await browser.waitForText("Mark season 1 as watched", MARK);
          await browser.waitForReact(tick("1-2"));

          // One episode, with its tick.
          await browser.click(tick("1-2"));
          await browser.waitForText("1 of 3 episodes watched", PROGRESS);
          assert.equal(await ticked(), "1-2");

          // The whole season; undoing leaves the one from before.
          await browser.click(MARK);
          await browser.waitForText("Season 1 marked as watched.", TOAST);
          await browser.waitForText("All 3 episodes watched", PROGRESS);
          assert.equal(await ticked(), "1-1,1-2,1-3");
          await press("Undo");
          await browser.waitForText("1 of 3 episodes watched", PROGRESS);
          assert.equal(await ticked(), "1-2");
          await waitFor("nothing left to undo", async () => !(await browser.text(TOAST)).includes("Undo"));

          // On an episode's page: with its button, which the tiles below it follow.
          await browser.click('[data-episode="1-3"] .open');
          await browser.click(".about-ep h3 a");
          await browser.waitForText("Episode 3", "h1");
          await browser.waitForReact(BUTTON);
          await browser.click(BUTTON, 3); // an impatient person
          await browser.waitForText("Watched", BUTTON);
          await waitFor("the tile", async () => (await ticked()) === "1-2,1-3");
          await browser.waitForText("2 of 3 episodes watched", PROGRESS);
          await browser.click(BUTTON);
          await browser.waitForText("Mark as watched", BUTTON);
          await waitFor("the tile", async () => (await ticked()) === "1-2");
          await waitFor("it to be saved", async () => (await saved(person)) === 1);

          // The show, by impatient clicking: what hasn't aired stays out.
          await browser.click('nav[aria-label="Breadcrumb"] li:last-child a');
          await browser.waitForText("Season 1", "h1");
          await browser.waitForReact(`main a[href^="${person.show}#"]`);
          await browser.click(`main a[href^="${person.show}#"]`);
          await browser.waitForText("1 of 4 episodes watched", HEADING);
          assert.equal(await browser.run(`document.querySelector(".seasons button").ariaLabel`), "Season 1, 1 of 3 watched");
          await browser.waitForReact("[data-mark=show]");
          await browser.click("[data-mark=show]", 3);
          await browser.waitForText("Whole show marked as watched.", "[data-toasts]");
          assert.equal(await browser.run(`document.querySelector(".seasons button:last-child").ariaLabel`), "Season 2, 1 of 1 watched");
          assert.equal(await saved(person), 4);

          // Still there on another visit, and on the upcoming episode's page.
          await browser.open(url + person.show);
          await browser.waitForText("All 4 episodes watched", HEADING);
          await browser.open(`${url}${person.show}/seasons/2/episodes/2`);
          await browser.waitForText("Airs Jan 1, 2090", ".hero");
          assert.equal(await browser.count(BUTTON) + await browser.count(".hero [data-log]") + await browser.count(tick("2-2")), 0);

          // Unmarking many asks first.
          await browser.open(url + season);
          await browser.waitForText("All 3 episodes watched", PROGRESS);
          await browser.waitForReact(MARK);
          await browser.click(MARK);
          await browser.waitForText("Unmark 3 episodes?", "main");
          await press("Keep");
          await waitFor("the question to go", async () => !(await browser.text("main")).includes("Unmark"));
          assert.equal(await saved(person), 4);
          await browser.click(MARK);
          await browser.waitForText("Unmark 3 episodes?", "main");
          await press("Unmark");
          await waitFor("the marks to go", async () => (await ticked()) === "");
          await waitFor("it to be saved", async () => (await saved(person)) === 1);
          assert.equal(await browser.count('main [role="alert"]'), 0);
        });

        test("a logged episode stays watched, and says why", async () => {
          const person = await viewer(`Marble Season ${mode}`);
          const { id: episodeId } = await prisma.episode.findFirstOrThrow({ where: { season: { showId: person.showId, seasonNumber: 1 }, episodeNumber: 1 } });
          await prisma.watchLog.create({ data: { userId: person.id, scope: "EPISODE", episodeId, isViewing: true, rating: "3.5", requestId: randomUUID() } });
          await prisma.episodeWatch.create({ data: { userId: person.id, episodeId } });
          await enter(person, `${person.show}/seasons/1/episodes/1`);
          await browser.waitForText("Watched", BUTTON);
          await browser.waitForReact(BUTTON);
          await browser.click(BUTTON);
          await browser.waitForText("Still watched: you logged it.", TOAST);
          assert.equal(await browser.run(`document.querySelector('${BUTTON}').dataset.watched`), "true");
          assert.equal(await prisma.watchLog.count({ where: { userId: person.id } }), 1);
        });

        test("nothing is shown as saved when it isn't: outages, being offline, and an ended session", async () => {
          const person = await viewer(`Winter Static ${mode}`);
          await enter(person, `${person.show}/seasons/1`);
          await browser.waitForText("0 of 3 episodes watched", PROGRESS);
          await browser.waitForReact(tick("1-1"));

          relay.set("off");
          await browser.click(tick("1-1"));
          await browser.waitForText("Not saved. The database isn’t responding.", TOAST, 30_000);
          assert.equal(await ticked(), "");
          await browser.click(MARK);
          await browser.waitForText("Error code:", TOAST, 30_000);
          await browser.waitForText("Mark season 1 as watched", MARK);
          relay.set("on");

          await browser.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
          await browser.click(tick("1-1"));
          await browser.waitForText("Check your connection", TOAST);
          await browser.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
          assert.equal(await ticked(), "");

          await browser.click(tick("1-1"));
          await browser.waitForText("1 of 3 episodes watched", PROGRESS);
          await browser.waitForText("Episode 1 marked as watched.", TOAST);

          await prisma.session.deleteMany({ where: { userId: person.id } });
          await browser.click(tick("1-2"));
          await browser.waitForText("Sign in to keep track", ".hero");
          assert.equal(await browser.count("button[aria-pressed]"), 0, "visitors have no ticks");
          assert.equal(await saved(person), 1);
        });

        test("on a phone: fits, and works with taps", async () => {
          const person = await viewer(`Tin Roof ${mode}`);
          await browser.setScreen({ width: 360, height: 740, phone: true });
          await enter(person, `${person.show}/seasons/1`);
          await browser.waitForReact(tick("1-1"));
          for (const page of [person.show, `${person.show}/seasons/1`, `${person.show}/seasons/1/episodes/1`]) {
            await browser.open(url + page);
            await browser.waitForText(page.includes("/episodes/") ? "Mark as watched" : "Mark season 1 as watched", "main");
            assert.ok(await browser.run<boolean>("document.documentElement.scrollWidth <= innerWidth"), page);
          }
          const { top, bottom, left, right } = (await browser.box(tick("1-1")))!;
          assert.ok(bottom - top >= 36 && right - left >= 36, "large enough to tap");
        });
      });

      describe("watchlist", () => {
        const BUTTON = ".hero button[data-watchlist]";
        const TOAST = "[data-toasts]";
        const removeButton = (showId: number) => `[data-remove="${showId}"]`;
        const inList = (showId: number) => `main li:has(a[href="/shows/${showId}"]) button[data-watchlist]`;
        const pressed = (selector: string) => browser.run<string>(`document.querySelector(${JSON.stringify(selector)})?.ariaPressed`);
        const becomes = (selector: string, value: string) => waitFor(`${selector} ${value}`, async () => (await pressed(selector)) === value);
        const savedShows = async (person: { id: string }) =>
          (await prisma.watchlistItem.findMany({ where: { userId: person.id }, orderBy: { showId: "asc" } })).map(({ showId }) => showId);
        // Inside the page's margins (14px), and not just without scrolling. What a
        // box cuts off, or scrolls inside it, ends where the box does.
        const fits = async (what: string, width = 360) => {
          const [page, content] = await browser.run<[number, number]>(`(() => {
            const seen = (element, right) => {
              for (let e = element; e && e.tagName !== "MAIN"; e = e.parentElement) {
                if (getComputedStyle(e).overflowX !== "visible") right = Math.min(right, e.getBoundingClientRect().right);
              }
              return right;
            };
            const rights = [...document.querySelectorAll("main h1, main li, main section, main button")].map((e) => seen(e.parentElement, e.getBoundingClientRect().right));
            const texts = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
            while (texts.nextNode()) {
              if (texts.currentNode.parentElement.closest(".sr-only, [inert], [role=status], script, style")) continue;
              const range = document.createRange();
              range.selectNodeContents(texts.currentNode);
              rights.push(seen(texts.currentNode.parentElement, range.getBoundingClientRect().right));
            }
            return [document.documentElement.scrollWidth, Math.max(...rights)];
          })()`);
          assert.ok(page <= width && content <= width - 13, `${what}: ${page}, ${content} of ${width}`);
        };
        const addedAt = async (person: { id: string }, showId: number) =>
          (await prisma.watchlistItem.findUnique({ where: { userId_showId: { userId: person.id, showId } } }))?.addedAt.toISOString();
        const goTo = async (page: string) => {
          await browser.waitForReact(`nav a[href="${page}"]`);
          await browser.click(`nav a[href="${page}"]`);
          await waitFor(page, async () => (await browser.location()) === page, 30_000);
        };
        const viewer = async (...titles: string[]) => {
          const person = await account();
          const shows = [];
          for (const title of titles) {
            shows.push(await prisma.show.create({ data: { title, seasons: { create: { seasonNumber: 1, episodes: { create: [1, 2].map((episodeNumber) => ({ episodeNumber, airDate: new Date("2020-01-05") })) } } } } }));
          }
          return { ...person, shows, showTitle: titles[0], show: `/shows/${shows[0].id}`, episode: "" };
        };

        test("saving from the list and a show's page, removing, undoing, and every page agrees", async () => {
          const person = await viewer(`Amber Kites ${mode}`, `Brass Kites ${mode}`);
          const [a, b] = person.shows;
          const list = `/shows?q=${encodeURIComponent("Kites")}`;
          await browser.open(url + list);
          await browser.waitForText(b.title, "main", 60_000);
          assert.equal(await browser.count("button[data-watchlist]"), 0, "visitors have no buttons");

          await enter(person, list);
          await browser.waitForReact(inList(b.id));
          assert.equal(await pressed(inList(b.id)), "false");
          await browser.click(inList(b.id), 3); // impatiently
          await becomes(inList(b.id), "true");
          await waitFor("it to be saved", async () => (await savedShows(person)).join() === `${b.id}`);
          assert.equal(await browser.location(), list, "the button doesn't open the show");

          // Finishing the other show, saving it, and everything stays as it was.
          await browser.click(`main li a[href="${person.show}"]`);
          await browser.waitForText(a.title, "h1", 60_000);
          await browser.waitForReact(BUTTON);
          assert.equal(await browser.text(BUTTON), "Save");
          await browser.click("[data-mark=season]");
          await browser.waitForText("Season 1 marked as watched.", TOAST);
          await browser.click(BUTTON);
          await browser.waitForText("Saved", BUTTON);
          await waitFor("it to be saved", async () => (await savedShows(person)).length === 2);
          assert.equal(await prisma.episodeWatch.count({ where: { userId: person.id } }), 2);

          // Going back shows the change, not the page as it was.
          await browser.run("history.back()");
          await browser.waitForText(b.title, "main");
          await becomes(inList(a.id), "true");

          await goTo("/watchlist");
          await browser.waitForText(b.title, "main", 60_000);
          assert.deepEqual([await browser.text(".stripes h2"), await browser.text(".over li b")], [b.title, a.title], "the finished one is apart");
          const remove = removeButton(a.id);
          await browser.waitForReact(remove);
          await browser.focus(remove);
          await browser.press("Enter", 13);
          await browser.waitForText(`Removed ${a.title}.`, TOAST);
          assert.equal(await browser.focused(), "Undo");
          assert.doesNotMatch(await browser.text("main"), /Amber/);
          assert.deepEqual(await savedShows(person), [b.id]);
          await browser.press("Enter", 13);
          await browser.waitForText(a.title, "main");
          await waitFor("the focus to return", () => browser.run<boolean>(`document.activeElement.matches('${remove}')`));
          assert.deepEqual(await savedShows(person), [a.id, b.id]);

          // As it was, even if it was saved again in another tab first.
          const original = "2026-03-04T05:06:07.089Z";
          await prisma.watchlistItem.update({ where: { userId_showId: { userId: person.id, showId: a.id } }, data: { addedAt: new Date(original) } });
          await browser.click(remove);
          await browser.waitForText(`Removed ${a.title}.`, TOAST);
          await prisma.watchlistItem.create({ data: { userId: person.id, showId: a.id } });
          await browser.click(`${TOAST} button`);
          await browser.waitForText(a.title, "main");
          await waitFor("the original entry", async () => (await addedAt(person, a.id)) === original);

          // The last one can still be undone.
          for (const { id, title } of [a, b]) {
            await browser.click(removeButton(id));
            await browser.waitForText(`Removed ${title}.`, TOAST);
          }
          await browser.waitForText("Your watchlist is empty", "main");
          await browser.click(`${TOAST} button`);
          await browser.waitForText(b.title, "main");
          await browser.click(`.stripes a[href="/shows/${b.id}"]`);
          await browser.waitForText("Saved", BUTTON, 30_000);
          assert.equal(await prisma.episodeWatch.count({ where: { userId: person.id } }), 2, "still watched");
        });

        test("a mistaken click on a bookmark, and removing several while saving is slow", async () => {
          const person = await viewer(`Dune Moth ${mode}`, `Elm Moth ${mode}`);
          const [a, b] = person.shows;
          const original = "2026-03-04T05:06:07.089Z";
          await prisma.watchlistItem.createMany({ data: [a, b].map(({ id }) => ({ userId: person.id, showId: id, addedAt: new Date(original) })) });
          for (const [page, button] of [[person.show, BUTTON], [`/shows?q=${encodeURIComponent("Moth")}`, inList(a.id)]]) {
            if (page === person.show) await enter(person, page);
            else await browser.open(url + page);
            await browser.waitForReact(button);
            await browser.click(button);
            await waitFor("it to go", async () => (await addedAt(person, a.id)) === undefined);
            await sleep(500); // the page's own answer
            await browser.click(button);
            await waitFor("the original entry", async () => (await addedAt(person, a.id)) === original);
          }

          await browser.open(url + "/watchlist");
          await browser.waitForReact(removeButton(b.id));
          relay.set("slow");
          await browser.run(`for (const id of [${a.id}, ${b.id}, ${b.id}]) document.querySelector('[data-remove="' + id + '"]')?.click()`);
          await browser.waitForText(`Removed ${b.title}.`, TOAST, 60_000);
          relay.set("on");
          assert.deepEqual(await savedShows(person), []);
          await browser.click(`${TOAST} button`);
          await browser.waitForText(b.title, "main");
          await waitFor("the original entry", async () => (await addedAt(person, b.id)) === original);
          assert.deepEqual(await savedShows(person), [b.id]);
        });

        test("putting it in order: with a click, by dragging and with the keyboard, also while a length is chosen", async () => {
          const person = { ...(await account()), showTitle: "", show: "", episode: "" };
          const other = await account();
          // From 2 to 40 hours, and saved in this order.
          const names = ["Ant", "Bee", "Cow", "Doe", "Eel"].map((name) => `${name} ${mode}`);
          const shows: { id: number; title: string }[] = [];
          for (const [i, title] of names.entries()) {
            const episodes = [1, 2].map((episodeNumber) => ({ episodeNumber, airDate: new Date("2020-01-05"), runtimeMinutes: i % 2 ? 1_200 : 60 }));
            shows.push(await prisma.show.create({ data: { title, seasons: { create: { seasonNumber: 1, episodes: { create: episodes } } } } }));
            for (const { id } of [person, other]) await prisma.watchlistItem.create({ data: { userId: id, showId: shows[i].id, addedAt: new Date(Date.UTC(2026, 0, 1 + i)) } });
          }
          const [ant, bee, cow, doe, eel] = shows.map(({ id }) => id);
          const short = (titles: string[]) => titles.map((title) => title[0]).join("");
          const seen = () => browser.run<string[]>(`[...document.querySelectorAll(".stripe h2")].map((title) => title.innerText)`).then(short);
          const shown = (order: string) => waitFor(order, async () => (await seen()) === order).catch(async () => assert.fail(`${order}, but it's ${await seen()}`));
          const stored = (order: string, of: { id: string } = person) =>
            waitFor(`${order} to be saved`, async () =>
              short((await prisma.watchlistItem.findMany({ where: { userId: of.id }, orderBy: WATCHLIST_ORDER, select: { show: { select: { title: true } } } })).map(({ show }) => show.title)) === order);
          const move = (id: number) => `[data-move="${id}"]`; // the handle
          const to = (edge: "front" | "end", id: number) => `.stripe[data-show="${id}"] [data-to="${edge}"]`;
          const choose = (label: string) => browser.run(`[...document.querySelectorAll(".seg button")].find((button) => button.innerText === ${JSON.stringify(label)}).click()`);
          const still = () => waitFor("everything to be in its place", () => browser.run<boolean>(`!document.documentElement.classList.contains("melting") && [...document.querySelectorAll(".stripe")].every((row) => !row.getAnimations().length && !row.style.transform)`));
          const mouse = (type: string, x: number, y: number) => browser.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
          const middle = async (selector: string) => {
            const { left, right, top, bottom } = (await browser.box(selector))!;
            return [(left + right) / 2, (top + bottom) / 2];
          };
          const dragTo = async (id: number, onto: number, by: number, drop = true) => {
            await still();
            const [x, y] = await middle(move(id));
            const [, to] = await middle(`.stripe[data-show="${onto}"]`);
            await mouse("mouseMoved", x, y);
            await mouse("mousePressed", x, y);
            for (let i = 1; i <= 6; i++) await mouse("mouseMoved", x, y + ((to + by - y) * i) / 6);
            if (drop) await mouse("mouseReleased", x, to + by);
            return [x, to + by];
          };

          const earlier = browser.errors.length; // of other tests
          await browser.setScreen({ width: 1400, height: 900 });
          await enter(person, "/watchlist");
          await browser.waitForReact(move(ant));
          await shown("EDCBA"); // the latest first, as always

          // A click: to the front, and back.
          await browser.click(to("front", bee));
          await shown("BEDCA");
          await browser.waitForText(`Bee ${mode} moved to the front.`, TOAST);
          await stored("BEDCA");
          await browser.click(`${TOAST} button`);
          await shown("EDCBA");
          await stored("EDCBA");

          await browser.click(to("end", doe));
          await shown("ECBAD");
          await browser.waitForText(`Doe ${mode} moved to the end.`, TOAST);
          await stored("ECBAD");
          await browser.click(to("end", doe)); // it's there already
          await browser.click(`${TOAST} button`);
          await shown("EDCBA");
          await stored("EDCBA");

          // The handle says what it's for, and only drags.
          await still();
          await browser.moveMouse(move(cow));
          await waitFor("the sign", () => browser.run<boolean>(`(() => { const sign = getComputedStyle(document.querySelector('${move(cow)}'), "::after"); return sign.content === '"Drag to reorder"' && sign.opacity === "1"; })()`));
          await browser.click(move(cow));
          // Given up with Escape: however far it was, letting go does nothing anymore.
          for (const far of [2, 5, 60, 250]) {
            await still();
            const [x, y] = await middle(move(cow));
            await mouse("mouseMoved", x, y);
            await mouse("mousePressed", x, y);
            await mouse("mouseMoved", x, y + far);
            await browser.pressEscape();
            await mouse("mouseMoved", x, y + far + 30);
            await mouse("mouseReleased", x, y + far + 30);
            await sleep(300);
            assert.equal(await seen(), "EDCBA", `${far}`);
          }
          await stored("EDCBA");

          // Dragged down, up, and given up on the way.
          await dragTo(eel, cow, 20);
          await shown("DCEBA");
          await browser.waitForText(`Eel ${mode} moved.`, TOAST);
          await stored("DCEBA");
          await dragTo(ant, cow, -20);
          await shown("DACEB");
          await stored("DACEB");
          const [x, y] = await dragTo(doe, eel, 20, false);
          await browser.pressEscape();
          await mouse("mouseReleased", x, y);
          await still();
          await shown("DACEB");

          // The keyboard goes along with the show, and hears where it is.
          await browser.focus(move(ant));
          await browser.press("ArrowDown", 40);
          await shown("DCAEB");
          await browser.press("ArrowDown", 40);
          await shown("DCEAB");
          assert.equal(await browser.run(`document.activeElement.matches('${move(ant)}')`), true);
          await browser.waitForText(`Ant ${mode}: 4 of 5`, "main [role=status]");
          for (const order of ["DCAEB", "DACEB", "ADCEB", "ADCEB"]) {
            await browser.press("ArrowUp", 38);
            await shown(order);
          }
          assert.equal(await browser.run(`document.activeElement.matches('${move(ant)}')`), true, "also at the front");
          await stored("ADCEB");

          // One length: what isn't seen keeps its order around what is moved.
          await choose("Under 15 hours");
          await shown("ACE");
          await still();
          await dragTo(eel, ant, -20);
          await shown("EAC");
          await stored("EADCB");
          await browser.focus(move(ant));
          await browser.press("ArrowDown", 40);
          await shown("ECA");
          await stored("EDCAB");
          await choose("Over 35 hours");
          await shown("DB");
          await browser.click(to("front", bee));
          await shown("BD");
          await choose("Any length");
          await shown("BEDCA");
          await stored("BEDCA");

          // After loading it again, with what's removed, added and watched.
          await browser.open(url + "/watchlist");
          await browser.waitForReact(move(ant));
          await shown("BEDCA");
          await browser.click(removeButton(doe));
          await shown("BECA");
          await browser.waitForText(`Removed Doe ${mode}.`, TOAST);
          await browser.click(`${TOAST} button`);
          await shown("BEDCA");
          await browser.click(`.stripe[data-show="${cow}"] [data-watch]`);
          await browser.waitForText("S1 E1 marked as watched.", TOAST);
          await shown("BEDCA");
          await browser.open(`${url}/shows/${eel}`);
          await browser.waitForReact(BUTTON);
          await browser.click(BUTTON);
          await browser.waitForText("Save", BUTTON);
          await stored("BDCA");
          await browser.open(`${url}/shows/${ant}`);
          await browser.waitForReact(BUTTON);
          await browser.click(BUTTON);
          await stored("BDC");
          await browser.open(`${url}/shows/${ant}`);
          await browser.waitForReact(BUTTON);
          await browser.click(BUTTON); // saved anew: at the front
          await stored("ABDC");

          // Finished shows stay apart, and someone else's list is as it was.
          await prisma.episodeWatch.createMany({ data: (await prisma.episode.findMany({ where: { season: { showId: bee } } })).map(({ id }) => ({ userId: person.id, episodeId: id })) });
          await browser.open(url + "/watchlist");
          await browser.waitForReact(move(cow));
          await shown("ADC");
          assert.match(await browser.text(".over"), /Bee/);
          await browser.click(to("front", cow));
          await shown("CAD");
          await stored("CABD");
          await stored("EDCBA", other);
          assert.deepEqual(browser.errors.slice(earlier).filter((error) => mode !== "development" || !/Encountered a script tag/.test(error)), []);
        });

        test("a Watchlist that can't be loaded: the list says so and works, and trying again brings it back", async () => {
          const person = await viewer(`Fern Moth ${mode}`);
          await prisma.watchlistItem.create({ data: { userId: person.id, showId: person.shows[0].id } });
          const list = `/shows?q=${encodeURIComponent(person.showTitle)}`;
          await enter(person, list);
          await browser.waitForReact(inList(person.shows[0].id));
          assert.equal(await browser.count('main [role="alert"]'), 0);
          await browser.setScreen({ width: 360, height: 740, phone: true });
          await prisma.$executeRawUnsafe('ALTER TABLE "WatchlistItem" RENAME TO "WatchlistItemAway"');
          try {
            await browser.open(url + list);
            await browser.waitForText("We couldn’t load your Watchlist.", 'main [role="alert"]');
            assert.match(await browser.text('main [role="alert"]'), /Error code: \w+/);
            assert.match(await browser.text("main .wall"), new RegExp(person.showTitle));
            await fits("with the message");
            const visitor = await get(list);
            assert.ok(visitor.text.includes(person.showTitle) && !visitor.text.includes("load your Watchlist"), "visitors have none to load");
          } finally {
            await prisma.$executeRawUnsafe('ALTER TABLE "WatchlistItemAway" RENAME TO "WatchlistItem"');
          }
          await browser.waitForReact("main div:has(> [role=alert]) button");
          await browser.click("main div:has(> [role=alert]) button");
          await becomes(inList(person.shows[0].id), "true");
          assert.equal(await browser.count('main [role="alert"]'), 0);
          assert.equal(await browser.location(), list);
        });

        test("being interested is no longer asked, and what was said before stays", async () => {
          const person = await viewer(`Copper Finch ${mode}`);
          const [{ id: showId }] = person.shows;
          await prisma.showInterest.create({ data: { userId: person.id, showId, interest: "NOT_INTERESTED" } });
          await enter(person, person.show);
          await browser.waitForReact(BUTTON);
          assert.doesNotMatch(await browser.text("main"), /interested/i);
          await browser.click(BUTTON);
          await waitFor("it to be saved", async () => (await savedShows(person)).length === 1);
          assert.equal((await prisma.showInterest.findFirstOrThrow({ where: { userId: person.id } })).interest, "NOT_INTERESTED");
        });

        test("nothing is shown as saved when it isn't: outages, being offline, and an ended session", async () => {
          const person = await viewer(`Static Finch ${mode}`);
          await enter(person, person.show);
          await browser.waitForReact(BUTTON);
          relay.set("off");
          await browser.click(BUTTON);
          await browser.waitForText("Not saved. The database isn’t responding.", TOAST);
          await becomes(BUTTON, "false");
          relay.set("on");

          const offline = (offline: boolean) => browser.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
          await offline(true);
          await browser.click(BUTTON);
          await browser.waitForText("Check your connection", TOAST);
          await offline(false);
          assert.deepEqual(await savedShows(person), []);
          await browser.click(BUTTON);
          await waitFor("it to be saved", async () => (await savedShows(person)).length === 1);
          await becomes(BUTTON, "true");

          // In the lists too.
          await browser.open(`${url}/shows?q=${encodeURIComponent(person.showTitle)}`);
          const button = inList(person.shows[0].id);
          await browser.waitForReact(button);
          relay.set("off");
          await browser.click(button);
          await browser.waitForText("Not saved.", TOAST);
          await becomes(button, "true");
          relay.set("on");
          await browser.open(url + "/watchlist");
          const remove = removeButton(person.shows[0].id);
          await browser.waitForReact(remove);
          relay.set("off");
          await browser.click(remove);
          await browser.waitForText("Not saved.", TOAST);
          await browser.waitForText(person.showTitle, "main");
          relay.set("on");

          // Undoing can be tried again.
          await browser.click(remove);
          await browser.waitForText("Removed", TOAST);
          relay.set("off");
          await browser.click(`${TOAST} button`);
          await browser.waitForText("Not saved.", TOAST);
          relay.set("on");
          await browser.click(`${TOAST} button`);
          await browser.waitForText(person.showTitle, "main");
          assert.deepEqual(await savedShows(person), [person.shows[0].id]);

          // The list keeps its buttons when the session has ended, and says why.
          await browser.open(`${url}/shows?q=${encodeURIComponent(person.showTitle)}`);
          await browser.waitForReact(button);
          await prisma.session.deleteMany({ where: { userId: person.id } });
          await browser.click(button);
          await browser.waitForText("You’re signed out. Sign in to save this.", TOAST);
          await browser.click(`${TOAST} a`);
          await browser.waitForText("Sign in", "h1");
          await browser.waitForReact("main form");
          await signIn(person.email, person.password);
          await browser.waitForText(person.showTitle, "main .wall", 30_000);

          await browser.open(url + person.show);
          await browser.waitForReact(BUTTON);
          await prisma.session.deleteMany({ where: { userId: person.id } });
          await browser.click(BUTTON);
          await browser.waitForText("Sign in to keep track", ".hero");
          assert.deepEqual(await savedShows(person), [person.shows[0].id]);
        });

        test("on a phone: fits, and large enough to tap", async () => {
          const person = await viewer(`Tin Finch With Quite A Long Title Indeed ${mode}`);
          const { id } = person.shows[0];
          await prisma.watchlistItem.create({ data: { userId: person.id, showId: id } });
          await browser.setScreen({ width: 360, height: 740, phone: true });
          await enter(person, person.show);
          await browser.waitForReact(BUTTON);
          await fits("the show");
          const tappable = async (selector: string, size: number) => {
            const { top, bottom, left, right } = (await browser.box(selector))!;
            assert.ok(bottom - top >= size && right - left >= size, selector);
          };
          await tappable(BUTTON, 40);
          await browser.open(`${url}/shows?q=${encodeURIComponent(person.showTitle)}`);
          await browser.waitForReact(inList(id));
          await fits("the list");
          await tappable(inList(id), 40);
          await browser.open(url + "/watchlist");
          await browser.waitForReact(removeButton(id));
          await tappable(removeButton(id), 40);
          await browser.click(removeButton(id));
          await browser.waitForText("Removed", TOAST);
          await fits("the watchlist");
        });

        test("on phones: the navbar's links stay on one line, and long titles inside the page", async () => {
          const titles = ["Arrested Development", "Californication", "CSI: Crime Scene Investigation", "Σαββατογεννημένες", "Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft"].map((title) => `${title} ${mode}`);
          const person = await viewer(...titles);
          for (const { id } of person.shows) {
            await prisma.watchlistItem.create({ data: { userId: person.id, showId: id } });
            await prisma.watchLog.create({ data: { userId: person.id, scope: "SHOW", showId: id, isViewing: true, requestId: randomUUID() } });
          }
          const lines = () => browser.run<number>('new Set([...document.querySelector("nav[aria-label=Main] ul").children].map((li) => Math.round(li.getBoundingClientRect().top))).size');
          await browser.setScreen({ width: 320, height: 640, phone: true });
          await open("/", "Welcome");
          assert.equal(await lines(), 1, "for visitors");
          await enter(person, "/watchlist");
          for (const width of [320, 360, 430]) {
            await browser.setScreen({ width, height: 740, phone: true });
            for (const page of ["/watchlist", "/library", "/diary", `/shows?q=${encodeURIComponent(mode)}`, ...person.shows.flatMap(({ id }) => [`/shows/${id}`, `/shows/${id}/seasons/1`, `/shows/${id}/seasons/1/episodes/1`])]) {
              await browser.open(url + page);
              await waitFor(page, async () => (await browser.location()) === page && (await browser.count("main h1")) === 1 && !(await browser.text("main")).includes("Loading"));
              assert.equal(await lines(), 1, `${page} at ${width}`);
              await fits(page, width);
            }
          }
          // Beside the picture on a large screen, the title stays in its own column.
          await browser.setScreen({ width: 1100, height: 800 });
          for (const { id, title } of person.shows) {
            await browser.open(`${url}/shows/${id}`);
            await browser.waitForText(title, "h1");
            const [text, column] = await browser.run<[number, number]>(`(() => { const h = document.querySelector("h1"), r = document.createRange(); r.selectNodeContents(h);
              return [r.getBoundingClientRect().right, h.parentElement.getBoundingClientRect().right]; })()`);
            assert.ok(text <= column + 1, `${title}: ${text} of ${column}`);
          }
        });
      });

      describe("dropping and resuming", () => {
        const TOAST = "[data-toasts]";
        const DOTS = ".pane.on .more";
        const panes = () => browser.run<string[]>(`[...document.querySelectorAll(".pane .spine b")].map((name) => name.textContent[0])`).then((names) => names.join(""));
        const shown = (names: string) => waitFor(names || "no bands", async () => (await panes()) === names).catch(async () => assert.fail(`${names}, but it's ${await panes()}`));
        const standing = (status: string) => waitFor(status, () => browser.run<boolean>(`document.querySelector(".standing")?.dataset.standing === "${status}"`));
        const isOpen = () => browser.count(".menu:popover-open");
        const filter = (name: string) => browser.run(`[...document.querySelectorAll(".seg button")].find((button) => button.innerText.startsWith("${name}")).click()`);
        const inMosaic = (names: string) =>
          waitFor(names, async () => (await browser.run<string[]>(`[...document.querySelectorAll(".mosaic li b")].map((name) => name.innerText[0]).sort()`)).join("") === names);
        const stored = async (person: { id: string }) =>
          (await prisma.droppedShow.findMany({ where: { userId: person.id } })).map(({ resumedAt }) => (resumedAt ? "resumed" : "dropped")).join();
        const marks = (person: { id: string }) => prisma.episodeWatch.findMany({ where: { userId: person.id }, orderBy: { episodeId: "asc" } });
        const viewer = async (...names: string[]) => {
          const person = await account();
          const shows = [];
          for (const [i, name] of names.entries()) {
            const show = await prisma.show.create({
              data: { title: `${name} ${mode}`, seasons: { create: { seasonNumber: 1, episodes: { create: [1, 2, 3, 4].map((episodeNumber) => ({ episodeNumber, airDate: new Date("2020-01-05") })) } } } },
              include: { seasons: { include: { episodes: { orderBy: { episodeNumber: "asc" } } } } },
            });
            for (const { id } of show.seasons[0].episodes.slice(0, 2)) await prisma.episodeWatch.create({ data: { userId: person.id, episodeId: id, createdAt: new Date(Date.UTC(2026, 0, 20 - i)) } });
            shows.push(show);
          }
          return { ...person, shows, showTitle: shows[0].title, show: `/shows/${shows[0].id}`, episode: "" };
        };

        test("from Home: out of Continue watching, undone to the same place, and taken up again", async () => {
          const person = await viewer("Ant", "Bee", "Cow", "Doe", "Eel", "Fox", "Gnu");
          const before = await marks(person);
          const earlier = browser.errors.length;
          await browser.setScreen({ width: 1400, height: 900 });
          await enter(person, "/");
          await browser.waitForReact(DOTS);
          await shown("ABCDEF");

          // The menu stays inside the window, isn't cut off, and closes with Escape.
          await browser.click('.pane:nth-child(3) .spine');
          await waitFor("the third band", () => browser.run<boolean>(`document.querySelector(".pane.on h2").innerText.startsWith("Cow")`));
          await browser.focus(DOTS);
          await sleep(900); // the bands glide, and the page scrolls to the button: that closes menus
          await browser.press("Enter", 13);
          await waitFor("the menu", isOpen);
          await sleep(300); // it comes up softly
          assert.ok(await browser.run(`(() => { const { left, right, top, bottom } = document.querySelector(".menu:popover-open").getBoundingClientRect();
            return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight && !!document.elementFromPoint(right - 20, bottom - 20).closest(".menu"); })()`), "the menu is inside the window, and on top");
          await browser.pressEscape();
          await waitFor("it to close", async () => (await isOpen()) === 0);
          assert.equal(await browser.run("document.activeElement.ariaLabel"), `More for Cow ${mode}`);

          await browser.click(".pane.on [data-drop]");
          await shown("ABDEFG");
          await browser.waitForText(`Cow ${mode} dropped.`, TOAST);
          assert.equal(await stored(person), "dropped");
          assert.equal(await browser.focused(), "Undo");
          await browser.click(`${TOAST} button`);
          await shown("ABCDEF");
          await waitFor("no trace of it", async () => (await stored(person)) === "");

          await browser.waitForReact(DOTS);
          await browser.click(".pane.on [data-drop]");
          await shown("ABDEFG");
          await browser.waitForText(`Cow ${mode} dropped.`, TOAST);
          await browser.open(`${url}/`);
          await shown("ABDEFG");
          assert.equal(await browser.count(".page > .head button"), 0, "what was dropped is in the Library");
          await browser.open(`${url}/shows/${person.shows[2].id}`);
          await browser.waitForReact(".standing [data-resume]");
          await browser.click(".standing [data-resume]");
          await browser.waitForText(`You’re watching Cow ${mode} again.`, TOAST);
          await browser.open(`${url}/`);
          await shown("CABDEF");
          assert.match(await browser.text(".pane.on .ep"), /episode 3/);
          assert.deepEqual(await marks(person), before);
          assert.deepEqual(browser.errors.slice(earlier).filter((error) => mode !== "development" || !/Encountered a script tag/.test(error)), []);
        });

        test("from a show's page, found again in the Library, and the same on another device", async () => {
          const person = await viewer("Ant", "Bee", "Cow");
          const before = await marks(person);
          await enter(person, person.show);
          await standing("WATCHING");
          await browser.waitForReact(".standing .more");
          await browser.click(".standing [data-drop]");
          await standing("DROPPED");
          await browser.waitForText("dropped.", TOAST);
          await browser.click(`${TOAST} button`);
          await standing("WATCHING");
          await waitFor("no trace of it", async () => (await stored(person)) === "");
          await browser.waitForReact(".standing .more");
          await browser.click(".standing [data-drop]");
          await standing("DROPPED");
          await waitFor("it to be saved", async () => (await stored(person)) === "dropped");

          await browser.open(`${url}/library`);
          await browser.waitForReact(".seg button");
          await inMosaic("ABC");
          assert.equal(await browser.count(".mosaic .state"), 1);
          for (const [name, which] of [["Watching 2", "BC"], ["Dropped 1", "A"], ["Finished 0", ""], ["All 3", "ABC"]]) {
            await filter(name);
            await inMosaic(which);
          }
          await filter("Dropped");
          await browser.waitForText("2 of 4", ".mosaic");
          // A scrollbar that comes and goes would change the width, and so the wall, and
          // so its height, and so the scrollbar: it would never come to rest.
          const widths = [];
          for (const height of [300, 3000]) {
            await browser.setScreen({ width: 1400, height });
            await sleep(200);
            widths.push(await browser.run<number>(`document.querySelector(".mosaic").parentElement.clientWidth`));
          }
          assert.equal(widths[0], widths[1]);
          await browser.setScreen();

          // Somewhere else: what's stored counts, not the browser.
          const phone = await Browser.launch();
          try {
            await phone.setScreen({ width: 360, height: 740, phone: true });
            await phone.open(`${url}/sign-in?next=${encodeURIComponent(person.show)}`);
            await phone.waitForText("Sign in", "main", 60_000);
            await phone.waitForReact("main form");
            await phone.fill("input[name=email]", person.email);
            await phone.fill("input[name=password]", person.password);
            await phone.click('main button[type="submit"]');
            await phone.waitForText("Dropped", ".standing", 30_000);
            assert.ok((await phone.run<number>("document.documentElement.scrollWidth")) <= 360);
            await phone.waitForReact(".standing .btn");
            await phone.click(".standing [data-resume]");
            await phone.waitForText("again.", TOAST);
            assert.equal(await phone.text(".standing"), "Watching");
            await phone.open(`${url}/`);
            await phone.waitForText(`Ant ${mode}`, ".pane.on", 30_000);
            await phone.waitForReact(DOTS);
            await phone.click(DOTS);
            await waitFor("the menu", () => phone.count(".menu:popover-open"));
            await sleep(300);
            assert.ok(await phone.run(`(() => { const { left, right, top, bottom } = document.querySelector(".menu:popover-open").getBoundingClientRect(); return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight; })()`));
            for (const page of ["/", "/library"]) {
              await phone.open(url + page);
              await phone.waitForText(`Ant ${mode}`, "main", 30_000);
              assert.ok((await phone.run<number>("document.documentElement.scrollWidth")) <= 360, page);
            }
          } finally {
            await phone.stop();
          }
          await browser.open(url + person.show);
          await standing("WATCHING");
          assert.deepEqual(await marks(person), before);
        });

        test("nothing is shown as dropped when it isn't", async () => {
          const person = await viewer("Ant", "Bee");
          await enter(person, "/");
          await browser.waitForReact(DOTS);
          relay.set("off");
          await browser.click(".pane.on [data-drop]");
          await browser.waitForText("Not saved.", TOAST, 40_000);
          await shown("AB");
          relay.set("on");
          assert.equal(await stored(person), "");
        });
      });

      describe("searching one's own", () => {
        const FIELD = "main .find-box input";
        const only = (name: string) => browser.run(`[...document.querySelectorAll(".only button")].find((button) => button.innerText === "${name}").click()`);
        const status = (text: string) => browser.waitForText(text, 'main [role="status"]');
        const rows = () => browser.run<string>(`[...document.querySelectorAll("main [data-entry] h3")].map((name) => name.innerText[0]).join("")`);
        const found = (names: string) => waitFor(names || "no entries", async () => (await rows()) === names).catch(async () => assert.fail(`${names}, but it's ${await rows()}`));
        const wall = () => browser.run<string>(`[...document.querySelectorAll(".mosaic li b, .wall li b")].map((name) => name.innerText[0]).sort().join("")`);
        const onWall = (names: string) => waitFor(names || "no shows", async () => (await wall()) === names).catch(async () => assert.fail(`${names}, but it's ${await wall()}`));
        const pick = (name: string) => browser.run(`[...document.querySelectorAll(".seg button")].find((button) => button.innerText.startsWith("${name}")).click()`);
        const fits = () => browser.run<boolean>("document.documentElement.scrollWidth <= innerWidth");
        const collector = async () => {
          const person = await account();
          const shows = [];
          for (const [name, externalId] of [["Ant", "tvmaze:169"], ["Bee", null], ["Cow", null]] as const) {
            if (externalId) await prisma.show.updateMany({ where: { externalId }, data: { externalId: null } }); // from the last test
            shows.push(await prisma.show.create({
              data: { title: `${name} ${mode}`, externalId, seasons: { create: { seasonNumber: 1, episodes: { create: [1, 2].map((episodeNumber) => ({ episodeNumber, title: `Chapter ${episodeNumber}`, airDate: new Date("2020-01-05") })) } } } },
              include: { seasons: { include: { episodes: { orderBy: { episodeNumber: "asc" } } } } },
            }));
          }
          const [ant, bee, cow] = shows;
          const add = (values: object) => prisma.watchLog.create({ data: { userId: person.id, scope: "SHOW", isViewing: true, requestId: randomUUID(), ...values } });
          await add({ showId: ant.id, finishedOn: new Date("2022-05-02"), rating: "4.333333333333", review: "A café of horrors" });
          await add({ showId: ant.id, finishedOn: new Date("2024-02-03"), review: `${"Nothing much happens. ".repeat(20)}Until the volcano.` });
          await add({ showId: bee.id, rating: "0", isViewing: false });
          await add({ scope: "EPISODE", episodeId: cow.seasons[0].episodes[1].id, finishedOn: new Date("2023-07-08") });
          for (const { id } of [...bee.seasons[0].episodes, cow.seasons[0].episodes[1]]) await prisma.episodeWatch.create({ data: { userId: person.id, episodeId: id } });
          await prisma.droppedShow.create({ data: { userId: person.id, showId: cow.id } });
          return { ...person, shows, showTitle: ant.title, show: `/shows/${ant.id}`, episode: "" };
        };

        test("the whole Diary: while typing, with filters, back and forward, and out again", async () => {
          const person = await collector();
          const earlier = browser.errors.length; // of other tests
          await enter(person, "/diary?month=2022-05");
          await browser.waitForText("May 2022", "#month-heading");
          await browser.waitForReact(FIELD);
          await found("AB");
          await browser.fill(FIELD, "chapter");
          await found("C");
          await status("1 entry for “chapter”");
          assert.equal(await browser.location(), "/diary?q=chapter&month=2022-05");
          assert.equal(await browser.count(".cal"), 0);
          // It's still the same field, and more letters are no more steps back.
          assert.equal(await browser.focused(), "input[find]");
          await browser.fill(FIELD, "chapter zzz");
          await status("No entries for “chapter zzz”");
          await browser.fill(FIELD, "cafe");
          await found("A");
          assert.match(await browser.text("main [data-entry]"), /4\.333333333333/);
          await browser.run("history.back()");
          await browser.waitForText("May 2022", "#month-heading");
          await waitFor("the empty field", () => browser.run<boolean>(`document.querySelector("${FIELD}").value === ""`));

          await only("Rated");
          await found("AB");
          await status("2 entries · Rated");
          await only("Undated");
          await found("B");
          assert.equal(await browser.count('.only [aria-pressed="true"]'), 2);
          await only("Undated");
          await only("Rated");
          await browser.waitForText("May 2022", "#month-heading");
          await only("Rewatches");
          await found("A");
          await browser.waitForText("February 2024", ".when h2");
          await browser.fill(FIELD, mode);
          await found("A");
          await only("Rewatches");
          await found("ACAB"); // the latest first, and then without a date
          assert.deepEqual(await browser.run(`[...document.querySelectorAll(".when h2")].map((month) => month.innerText)`), ["February 2024", "July 2023", "May 2022", "Without a date"]);

          // What's far down in a long review can be seen.
          await browser.fill(FIELD, "volcano");
          await found("A");
          await waitFor("the whole review", async () => (await browser.count('.review [aria-expanded="true"]')) === 1);
          // To a show and back, and then to the calendar of that month.
          await browser.click("main [data-entry] h3 a");
          await browser.waitForText(`Ant ${mode}`, "h1", 30_000);
          await browser.run("history.back()");
          await found("A");
          assert.equal(await browser.run(`document.querySelector("${FIELD}").value`), "volcano");
          await browser.waitForReact(".when h2 a");
          await browser.click(".when h2 a");
          await browser.waitForText("February 2024", "#month-heading");
          assert.equal(await browser.location(), "/diary?month=2024-02");

          // Typing and leaving at once: the search doesn't come after them.
          await browser.fill(FIELD, "bee");
          await browser.click('.side a[href="/library"]');
          await browser.waitForText("Library", "h1", 30_000);
          await sleep(1_000);
          assert.equal(await browser.location(), "/library");
          assert.deepEqual(browser.errors.slice(earlier).filter((error) => mode !== "development" || !/Encountered a script tag/.test(error)), []);
        });

        test("entries that were found can be edited and deleted", async () => {
          const person = await collector();
          await enter(person, "/diary?q=cafe");
          await found("A");
          await browser.waitForReact("main [data-edit]");
          await browser.click("main [data-edit]");
          await browser.waitForText("Finished on", "dialog[open]");
          assert.equal(await browser.run(`document.querySelector("dialog[open] textarea").value`), "A café of horrors");
          await browser.fill("dialog[open] textarea", "A cafe of wonders");
          await browser.click('dialog[open] button[type="submit"]');
          await browser.waitForText("Entry updated.", "[data-toasts]");
          await browser.waitForText("wonders", "main [data-entry]");
          assert.equal(await browser.location(), "/diary?q=cafe");
          assert.equal(String((await prisma.watchLog.findFirstOrThrow({ where: { userId: person.id, review: "A cafe of wonders" } })).rating), "4.333333333333");
          await browser.click("main [data-entry] .acts button:last-child");
          await browser.waitForText("Delete it?", "main [data-entry]");
          await browser.run(`[...document.querySelectorAll("main [data-entry] button")].find((button) => button.innerText === "Delete").click()`);
          await status("No entries for “cafe”");
          assert.equal(await prisma.watchLog.count({ where: { userId: person.id } }), 3);
        });

        test("the Library: with each status and view, other names, nothing found, and back from a show", async () => {
          const person = await collector();
          const earlier = browser.errors.length;
          await enter(person, "/library");
          await browser.waitForReact(FIELD);
          await onWall("ABC");
          await browser.fill(FIELD, "bee");
          await onWall("B");
          await browser.waitForText("All 1", ".seg");
          await browser.waitForText("Dropped 0", ".seg");
          await browser.fill(FIELD, mode);
          await onWall("ABC");
          await pick("Dropped");
          await onWall("C");
          for (const view of ["By time spent", "Covers", "By rating"]) {
            await pick(view);
            await onWall("C");
          }
          await browser.fill(FIELD, "ant");
          await status("Nothing under Dropped for “ant”.");
          await browser.run(`[...document.querySelectorAll(".none button")].find((button) => button.innerText === "Show all 1").click()`);
          await onWall("A");
          await browser.waitForText("4.333333333333", ".mosaic");
          await browser.fill(FIELD, "Во все тяжкие"); // the server knows it by its ID
          await onWall("A");
          await browser.fill(FIELD, "zzzzzz");
          await status("Nothing in your library for “zzzzzz”.");
          await browser.fill(FIELD, "cow");
          await onWall("C");
          await pick("Covers");
          await waitFor("the address", async () => (await browser.location()) === "/library?q=cow&view=covers");
          await browser.click(".wall li a");
          await browser.waitForText(`Cow ${mode}`, "h1", 30_000);
          await browser.run("history.back()");
          await onWall("C");
          assert.equal(await browser.run(`document.querySelector("${FIELD}").value`), "cow");
          await browser.waitForReact('.side a[href="/library"]');
          await browser.click('.side a[href="/library"]');
          await onWall("ABC");
          assert.equal(await browser.run(`document.querySelector("${FIELD}").value`), "");
          // Without the server, titles are still found.
          relay.set("off");
          await browser.fill(FIELD, "bee");
          await onWall("B");
          relay.set("on");
          assert.deepEqual(browser.errors.slice(earlier).filter((error) => !/503/.test(error) && (mode !== "development" || !/Encountered a script tag/.test(error))), []);
        });

        test("another person finds nothing of it, and on a phone everything fits", async () => {
          const [person, other] = [await collector(), await reader(`Quiet Meadow ${mode}`)];
          const cookie = await cookieFor(other);
          for (const page of ["/diary?q=cafe", "/diary?only=rated", "/library?q=ant"]) {
            const { status, text } = await get(page, { cookie });
            assert.equal(status, 200);
            assert.ok(!text.includes("horrors") && !text.includes(`Ant ${mode}`), page);
          }
          assert.deepEqual(await get("/api/library?q=ant", { cookie }).then(({ status, cache, text }) => [status, cache, text]), [200, "private, no-store", '{"ids":[],"isClosest":false}']);
          assert.equal((await get("/api/library?q=ant")).status, 401);
          assert.equal((await get("/diary?q=cafe")).location, "/sign-in?next=%2Fdiary");

          await enter(person, "/diary");
          await browser.setScreen({ width: 360, height: 740, phone: true });
          for (const page of ["/diary", `/diary?q=${mode}`, "/diary?q=zzzz&only=rated", "/library", `/library?q=${mode}`, "/library?q=zzzz"]) {
            await browser.open(url + page);
            await browser.waitForReact(FIELD);
            await waitFor("the page", async () => (await browser.count("main .sheet, main .mosaic li")) > 0);
            assert.ok(await fits(), page);
          }
        });
      });

      describe("logging, ratings and reviews", () => {
        const FORM = "dialog[open]";
        const LOG = ".hero [data-log]"; // on the page of a show, season or episode
        const ENTRIES = '[aria-labelledby="entries-heading"]';
        const HEADING = "#seasons-heading";
        const DATE = `${FORM} [data-date]`;
        const press = (text: string, within = FORM) =>
          browser.run(`[...document.querySelectorAll('${within} button')].find((b) => b.checkVisibility() && b.innerText.split("\\n")[0] === "${text}").click()`);
        const formGone = () => waitFor("the form to close", async () => (await browser.count(FORM)) === 0);
        const value = (selector: string) => browser.run<string>(`document.querySelector('${selector}').value`);
        const date = () => browser.run<string>(`document.querySelector('${DATE}').dataset.date`);
        const today = () => browser.run<string>(`(() => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-"); })()`);
        const openForm = async (selector = LOG) => {
          await browser.waitForReact(selector);
          await browser.click(selector);
          await browser.waitForText("Finished on", FORM);
        };
        const removeEntry = async (id: number) => {
          const row = `main [data-entry="${id}"]`;
          await browser.waitForReact(`${row} [data-edit]`);
          await browser.click(`${row} .acts button:last-child`);
          await browser.waitForText("Delete it?", row);
          await press("Delete", row);
        };
        const entriesOf = (person: { id: string }) =>
          prisma.watchLog.findMany({ where: { userId: person.id }, orderBy: { id: "asc" } });

        // One season with three episodes, aired in 2020, 2021 and 2022.
        const viewer = async (title: string) => {
          const person = await account();
          const show = await prisma.show.create({
            data: { title, seasons: { create: { seasonNumber: 1, episodes: { create: [1, 2, 3].map((n) => ({ episodeNumber: n, title: `Part ${n}`, airDate: new Date(`${2019 + n}-01-05`) })) } } } },
            include: { seasons: { include: { episodes: { orderBy: { episodeNumber: "asc" } } } } },
          });
          const [season] = show.seasons;
          return { ...person, showTitle: title, showId: show.id, show: `/shows/${show.id}`, episode: `/shows/${show.id}/seasons/1-${season.id}/episodes/1-${season.episodes[0].id}` };
        };
        const kind = (value: "viewing" | "opinion") => browser.click(`${FORM} [name=kind][value=${value}]`);
        const rewatch = () => browser.run<string>(`(({ checked, disabled }) => checked + "," + disabled)(document.querySelector('${FORM} [name=rewatch]'))`);

        test("logging, a second viewing, editing one, and deleting it", async () => {
          const person = await viewer(`Velvet Static ${mode}`);
          await enter(person, person.episode);
          await openForm();
          assert.equal(await date(), await today());
          assert.equal(await browser.text(DATE), new Date(await today()).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" }));
          assert.equal(await browser.count(`${DATE} svg rect`), 1, "a calendar icon");
          assert.equal(await browser.count("main [data-star]:not(dialog *)"), 0, "stars are only in the form");
          assert.equal(await rewatch(), "false,false");
          assert.equal(await value(`${FORM} [name=rating]`), "", "unrated");

          // The stars and the number follow each other.
          await browser.click(`${FORM} [data-star="4"]`);
          assert.equal(await value(`${FORM} [name=rating]`), "4");
          await browser.fill(`${FORM} [name=rating]`, "4.3333333333333333333333");
          const fills = await browser.run<string>(`[...document.querySelectorAll('${FORM} [data-star] span span')].map((s) => Math.round(parseFloat(s.style.width))).join()`);
          assert.equal(fills, "92,92,92,92,36", "four stars, and a third of the fifth");
          await browser.fill(`${FORM} textarea`, "<b>Loud</b>\nand strange");
          await browser.click(`${FORM} button[type=submit]`, 3); // an impatient person: still one entry
          await formGone();
          await browser.waitForText("4.3333333333333333333333", ENTRIES);
          await browser.waitForText("<b>Loud</b>\nand strange", ENTRIES);
          await browser.waitForText("Watched", ".hero [data-watched=true]");
          assert.equal((await entriesOf(person)).length, 1);

          // Again: a new entry, and surely a rewatch. Zero is a rating.
          await openForm();
          assert.equal(await rewatch(), "true,true");
          await browser.fill(`${FORM} [name=rating]`, "0");
          await browser.waitForText("It knows what it did", FORM);
          assert.equal(await value(`${FORM} [name=rating]`), "0");
          await browser.click(`${FORM} button[type=submit]`);
          await formGone();
          await browser.waitForText("Rewatch", ENTRIES);
          const [first, second] = await entriesOf(person);
          assert.deepEqual([first.rating?.toFixed(), first.isRewatch, second.rating?.toFixed(), second.isRewatch], ["4.3333333333333333333333", false, "0", false], "worked out, not saved");

          await browser.click(`[data-entry="${second.id}"] [data-edit]`);
          await browser.waitForText("Edit entry", FORM);
          assert.equal(await value(`${FORM} [name=rating]`), "0");
          await press("Clear");
          await browser.fill(`${FORM} textarea`, "Better the second time");
          await browser.click(`${FORM} button[type=submit]`);
          await formGone();
          await browser.waitForText("Better the second time", ENTRIES);
          const edited = await entriesOf(person);
          assert.equal(edited[1].rating, null);
          assert.deepEqual(edited[0], first, "the other one is untouched");

          await removeEntry(second.id);
          await waitFor("the entry to go", async () => (await browser.count(`[data-entry="${second.id}"]`)) === 0);
          assert.deepEqual((await entriesOf(person)).map(({ id }) => id), [first.id]);
          assert.equal(await prisma.episodeWatch.count({ where: { userId: person.id } }), 1, "still watched");
        });

        test("just a rating: no date, and a show only becomes watched if asked to", async () => {
          const person = await viewer(`Quiet Harbour ${mode}`);
          await enter(person, person.show);
          await openForm(LOG);
          await kind("opinion");
          assert.equal(await browser.count(`${DATE}, ${FORM} [name=rewatch]`), 0);
          await browser.waitForText("Mark all 3 aired episodes as watched", FORM);
          assert.equal(await browser.run(`document.querySelector('${FORM} [name=mark]').checked`), false);
          await browser.fill(`${FORM} [name=rating]`, "5.01");
          await browser.waitForText("It only goes up to 5.", FORM);
          await browser.click(`${FORM} button[type=submit]`);
          assert.equal(await browser.focused(), "input[rating]");
          await press("Clear");
          await browser.click(`${FORM} button[type=submit]`);
          await browser.waitForText("Add a rating or a review.", FORM);
          await browser.click(`${FORM} [data-star="3"]`);
          await browser.click(`${FORM} button[type=submit]`);
          await formGone();
          await browser.waitForText("3", `${ENTRIES} [data-entry] .score`);
          assert.equal(await prisma.episodeWatch.count({ where: { userId: person.id } }), 0);
          await browser.waitForText("0 of 3 episodes watched", HEADING);

          // The same, but with the mark.
          await openForm(LOG);
          await kind("opinion");
          await browser.fill(`${FORM} textarea`, "Saw it all");
          await browser.click(`${FORM} [name=mark]`);
          await browser.click(`${FORM} button[type=submit]`);
          await formGone();
          await browser.waitForText("All 3 episodes", HEADING);
          assert.ok((await entriesOf(person)).every((entry) => !entry.isViewing));
          await openForm(LOG);
          await kind("opinion");
          assert.equal(await browser.count(`${FORM} [name=mark]`), 0, "nothing left to mark");
          await browser.pressEscape();
          await formGone();
          await browser.open(url + "/diary");
          await browser.waitForText("Diary", "h1");
        });

        test("a viewing without a date, and rewatches that follow the dates", async () => {
          const person = await viewer(`Paper Comet ${mode}`);
          await enter(person, person.show);
          const log = async (day: string) => {
            await openForm(LOG);
            await prisma.watchLog.create({ data: { userId: person.id, scope: "SHOW", showId: person.showId, isViewing: true, finishedOn: new Date(day), requestId: randomUUID() } });
            await browser.pressEscape();
            await formGone();
          };
          // Nothing but "I watched it, some time": no rating, review or marks.
          await openForm(LOG);
          assert.equal(await browser.count(`${FORM} [name=mark]`), 0, "a date says which episodes");
          await press("No date");
          assert.equal(await date(), "none");
          assert.equal(await browser.count(`${FORM} [name=mark]`), 1);
          await browser.click(`${FORM} [name=rewatch]`);
          await browser.click(`${FORM} button[type=submit]`);
          await formGone();
          await browser.waitForText("No date · Rewatch", ENTRIES);
          assert.equal(await prisma.episodeWatch.count({ where: { userId: person.id } }), 0);

          // The later one was logged first, and becomes a rewatch by the other.
          const rows = () => browser.run<string>(`[...document.querySelectorAll('${ENTRIES} [data-entry] p.dim')].map((p) => p.innerText).join("|")`);
          await log("2023-05-01");
          await browser.open(url + person.show);
          await waitFor("the first viewing", async () => (await rows()) === "No date · Rewatch|May 1, 2023");
          await log("2022-05-01");
          await browser.open(url + person.show);
          await waitFor("both viewings", async () => (await rows()) === "No date · Rewatch|May 1, 2023 · Rewatch|May 1, 2022");
          await removeEntry((await entriesOf(person)).at(-1)!.id);
          await waitFor("the other to be the first", async () => (await rows()) === "No date · Rewatch|May 1, 2023");
        });

        test("the diary and library show all of it, also on a phone", async () => {
          const person = await viewer(`Copper Lullaby ${mode}`);
          const long = `Line one\n${"All of it, again and again. ".repeat(20)}`;
          const add = (values: object) =>
            prisma.watchLog.create({ data: { userId: person.id, scope: "SHOW", showId: person.showId, isViewing: true, requestId: randomUUID(), ...values } });
          await add({ finishedOn: new Date("2023-05-02"), rating: "4.3", review: long });
          await add({ finishedOn: new Date("2022-05-01") });
          await add({ isRewatch: true });
          await add({});
          await add({ isViewing: false, rating: "0" });
          const { id: episodeId } = await prisma.episode.findFirstOrThrow({ where: { season: { showId: person.showId }, episodeNumber: 1 } });
          await prisma.episodeWatch.create({ data: { userId: person.id, episodeId } });

          await enter(person, "/diary");
          // This month, with those without a date, and the way to the last month that has any.
          const facts = () => browser.run<string>(`[...document.querySelectorAll("main [data-entry] p.dim")].map((p) => p.innerText.replace("Whole show · ", "")).join("|")`);
          const undated = "Not logged as watched|No date · Rewatch|No date";
          await browser.waitForText("No entries this month", "main");
          await waitFor("the undated ones", async () => (await facts()) === undated);
          await browser.waitForReact(`main a[href="/diary?month=2023-05"]`);
          await browser.click(`main .list a[href="/diary?month=2023-05"]`);
          await browser.waitForText("May 2023", "#month-heading");
          assert.equal(await facts(), `May 2, 2023 · Rewatch|${undated}`);
          assert.equal(await browser.text(".day.has .chip"), "2");
          // Every day has the same size, with or without an entry.
          assert.equal(await browser.run(`new Set([...document.querySelectorAll("[data-day]")].map((e) => e.getBoundingClientRect()).map(({ width, height }) => [width, height].map(Math.round).join())).size`), 1);
          await browser.waitForReact("main [aria-expanded]");
          await browser.click("main [aria-expanded]");
          await browser.waitForText("Less", "main");
          assert.equal(await browser.count("main nav"), 0, "one page, so no page links");
          await browser.open(url + "/diary?month=2022-05");
          await browser.waitForText("May 2022", "#month-heading");
          assert.equal(await facts(), `May 1, 2022|${undated}`);
          await browser.setScreen({ width: 360, height: 740, phone: true });
          assert.ok(await browser.run<boolean>("document.documentElement.scrollWidth <= innerWidth"));
          await browser.open(url + "/library");
          await browser.waitForText("Watching 1", "main");
          await browser.waitForReact(".seg button");
          await browser.run(`[...document.querySelectorAll(".seg button")].find((b) => b.innerText === "Covers").click()`);
          await browser.waitForText("1 of 3 episodes", "main .wall");

          await prisma.watchLog.createMany({ data: Array.from({ length: 50 }, () => ({ userId: person.id, scope: "SHOW" as const, showId: person.showId, isViewing: true, requestId: randomUUID() })) });
          await browser.open(url + "/diary");
          await browser.waitForText("1 of 2", "main nav");
          await browser.waitForReact("main nav a");
          await browser.click("main nav a");
          await browser.waitForText("2 of 2", "main nav");
          assert.match(await browser.location(), /^\/diary\?month=\d{4}-\d\d&page=2$/);
          assert.equal(await browser.count("main [data-entry]"), 3);
        });

        test("editing and deleting in the diary, and the library and show pages follow", async () => {
          const person = await viewer(`Amber Ledger ${mode}`);
          const add = (values: object) =>
            prisma.watchLog.create({ data: { userId: person.id, scope: "SHOW", showId: person.showId, isViewing: true, requestId: randomUUID(), ...values } });
          const [later, first, opinion] = [
            await add({ finishedOn: new Date("2023-05-20"), rating: "4.3333333333333333333333", review: "Later" }),
            await add({ finishedOn: new Date("2023-05-02") }),
            await add({ isViewing: false, rating: "0" }),
          ];
          const row = (id: number) => `main [data-entry="${id}"]`;
          const rows = () => browser.run<string>(`[...document.querySelectorAll("main [data-entry]")].map((e) => e.dataset.entry + (e.innerText.includes("Rewatch") ? " again" : "")).join()`);
          const goTo = async (page: string) => {
            await browser.click(`nav a[href="${page}"]`);
            await waitFor(page, async () => (await browser.location()) === page);
          };
          // From the current month, which has none, to that of the entries.
          const goToDiary = async () => {
            const month = 'main .list a[href="/diary?month=2023-05"]';
            await goTo("/diary");
            await browser.waitForReact(month);
            await browser.click(month);
            await browser.waitForText("May 2023", "#month-heading");
          };
          const editing = () => browser.run<string>(`document.activeElement.matches("[data-edit]") ? document.activeElement.closest("[data-entry]").dataset.entry : ""`);
          const edit = async (id: number) => {
            await browser.waitForReact(`${row(id)} [data-edit]`);
            await browser.focus(`${row(id)} [data-edit]`); // as a real click does
            await browser.click(`${row(id)} [data-edit]`);
            await browser.waitForText("Edit entry", FORM);
          };
          const submit = async () => {
            await browser.click(`${FORM} button[type=submit]`);
            await formGone();
          };
          // Every page has been seen before anything changes, so an old copy would show.
          await enter(person, person.show);
          await browser.waitForReact('nav a[href="/library"]');
          await goTo("/library");
          await browser.waitForText(person.showTitle, "main");
          await goToDiary();
          await waitFor("the entries", async () => (await rows()) === `${later.id} again,${first.id},${opinion.id}`);

          // The same form, with everything in it. Closing it changes nothing.
          await edit(later.id);
          assert.ok((await browser.text(`${FORM} h2`)).includes(person.showTitle));
          assert.deepEqual([await date(), await value(`${FORM} [name=rating]`), await value(`${FORM} textarea`), await rewatch()], ["2023-05-20", "4.3333333333333333333333", "Later", "true,true"]);
          await browser.pressEscape();
          await formGone();
          assert.equal(await editing(), String(later.id), "the focus is back where it was");

          // Without its date, the first viewing moves to those, and the other becomes the first.
          await edit(first.id);
          assert.equal(await rewatch(), "false,false");
          await press("No date");
          await submit();
          await waitFor("the new order", async () => (await rows()) === `${later.id},${opinion.id},${first.id}`);
          await waitFor("the focus to follow the entry", async () => (await editing()) === String(first.id));
          assert.equal(await prisma.episodeWatch.count({ where: { userId: person.id } }), 0);

          // Zero stays zero, and the mark is only made because it's asked for.
          await edit(opinion.id);
          assert.equal(await value(`${FORM} [name=rating]`), "0");
          await browser.click(`${FORM} [name=mark]`);
          await submit();
          await goTo("/library");
          await browser.waitForText("Finished 1", "main");
          await browser.click(`main a[href="${person.show}"]`);
          await browser.waitForText("All 3 episodes", HEADING);
          const corner = () => browser.run<string>(`[...document.querySelectorAll('${ENTRIES} [data-entry]')].map((e) => e.dataset.entry).join()`);
          assert.equal(await corner(), `${opinion.id},${first.id},${later.id}`);

          // And the other way: deleted there, gone here.
          await removeEntry(opinion.id);
          await waitFor("it to go", async () => (await corner()) === `${first.id},${later.id}`);
          await goToDiary();
          await waitFor("the entries", async () => (await rows()) === `${later.id},${first.id}`);

          // A change made elsewhere meanwhile isn't overwritten.
          await edit(later.id);
          await prisma.watchLog.update({ where: { id: later.id }, data: { review: "Changed elsewhere" } });
          await browser.fill(`${FORM} textarea`, "Mine");
          await browser.click(`${FORM} button[type=submit]`);
          await browser.waitForText("changed somewhere else", `${FORM} [role=alert]`);
          await press("Cancel");
          await press("Discard");
          await formGone();

          await removeEntry(first.id);
          await waitFor("it to go", async () => (await rows()) === `${later.id}`);
          await browser.setScreen({ width: 360, height: 740, phone: true });
          assert.ok(await browser.run<boolean>("document.documentElement.scrollWidth <= innerWidth"));
          await removeEntry(later.id);
          await browser.waitForText("No entries this month", "main");
          assert.equal(await browser.count("main [data-entry]"), 0);
          assert.equal(await prisma.episodeWatch.count({ where: { userId: person.id } }), 3, "deleting entries leaves the marks");
          await browser.setScreen();
          await goTo("/library");
          await browser.waitForText("Finished 1", "main");
        });

        test("what was written in the diary survives an outage and an ended session", async (t) => {
          t.after(await browser.inUtc());
          const person = await viewer(`Tin Orchard ${mode}`);
          const { id } = await prisma.watchLog.create({ data: { userId: person.id, scope: "SHOW", showId: person.showId, isViewing: true, requestId: randomUUID() } });
          await enter(person, "/diary");
          await browser.waitForReact("main [data-edit]");
          await browser.click("main [data-edit]");
          await browser.waitForText("Finished on", FORM);
          await browser.fill(`${FORM} textarea`, "diary-thoughts");
          relay.set("off");
          await browser.click(`${FORM} button[type=submit]`);
          await browser.waitForText("The database isn’t responding", `${FORM} [role=alert]`, 30_000);
          relay.set("on");
          assert.equal(await value(`${FORM} textarea`), "diary-thoughts");
          const session = await prisma.session.findFirstOrThrow({ where: { userId: person.id } });
          await prisma.session.delete({ where: { id: session.id } });
          await browser.click(`${FORM} button[type=submit]`);
          await browser.waitForText("You’re signed out.", `${FORM} [role=alert]`);
          assert.equal(await browser.run(`document.querySelector('${FORM} [role=alert] a').getAttribute("href")`), "/sign-in?next=%2Fdiary");
          assert.equal(await value(`${FORM} textarea`), "diary-thoughts");
          await prisma.session.create({ data: session }); // as if signed in again in another tab
          await browser.click(`${FORM} button[type=submit]`);
          await formGone();
          await browser.waitForText("diary-thoughts", "main");
          assert.equal((await prisma.watchLog.findUniqueOrThrow({ where: { id } })).review, "diary-thoughts");
          assert.ok(!app.log.includes("diary-thoughts"), "reviews aren't logged");
        });

        test("the calendar: with the mouse, the keyboard, and never the future", async () => {
          const person = await viewer(`Brass Meridian ${mode}`);
          await enter(person, person.show);
          await openForm(LOG);
          await browser.click(DATE);
          await waitFor("the calendar", async () => (await browser.count('[data-calendar="days"]')) === 1);
          const title = '[data-calendar] button[aria-live]';
          const now = await today();
          assert.equal(await browser.run(`[...document.querySelectorAll("[data-day]:not(:disabled)")].at(-1).dataset.day`), now, "nothing after today");
          assert.equal(await browser.run('document.querySelector("[aria-label=Later]").ariaDisabled'), "true");

          // Out to the years, and into June 2021.
          await browser.click(title);
          await waitFor("the months", async () => (await browser.count('[data-calendar="months"]')) === 1);
          await browser.click(title);
          await waitFor("the years", async () => (await browser.count('[data-calendar="years"]')) === 1);
          for (let i = 0; i < 3 && (await browser.text(title)) !== "2020s"; i++) await browser.click('[aria-label="Earlier"]');
          assert.equal(await browser.text(title), "2020s");
          const years = await browser.run<string>(`[...document.querySelectorAll('[data-calendar] [role=group] button')].map((b) => b.innerText).join()`);
          assert.equal(years, "2020,2021,2022,2023,2024,2025,2026,2027,2028,2029");
          assert.equal(await browser.run(`document.querySelector('[aria-label="Earlier"]').ariaDisabled`), "true", "it first aired in 2020");
          // Not before the first episode, on January 5, 2020.
          await press("2020");
          await waitFor("the months", async () => (await browser.text(title)) === "2020");
          await press("Jan");
          await browser.waitForText("January 2020", title);
          assert.equal(await browser.run(`document.querySelector("[data-day]:not(:disabled)").dataset.day`), "2020-01-05");
          await browser.click(title);
          await waitFor("the months", async () => (await browser.text(title)) === "2020");
          await browser.click(title);
          await waitFor("the years", async () => (await browser.text(title)) === "2020s");
          await press("2021");
          await waitFor("the months", async () => (await browser.text(title)) === "2021");
          await press("Jun");
          await browser.waitForText("June 2021", title);

          await browser.focus('[data-day="2021-06-01"]');
          await browser.run(`document.querySelector('[data-cursor=true]').focus()`);
          const at = () => browser.run<string>("document.activeElement.dataset.day ?? ''");
          // It begins on today's day of the month. In its first week, a week earlier would be in May.
          const start = await at();
          if (start < "2021-06-08") {
            await browser.press("ArrowDown", 40);
            await waitFor("a week later", async () => (await at()) > start);
          }
          const from = await at();
          await browser.press("ArrowUp", 38);
          await waitFor("a week earlier", async () => (Date.parse(from) - Date.parse(await at())) === 7 * DAY);
          await browser.press("PageUp", 33);
          await waitFor("a month earlier", async () => (await at()) < "2021-06-01");
          await browser.press("PageDown", 34);
          await browser.waitForText("June 2021", title);
          await browser.click('[data-day="2021-06-15"]');
          await waitFor("the calendar to close", async () => (await browser.count("[data-calendar]")) === 0);
          assert.equal(await browser.text(DATE), "Jun 15, 2021");
          await browser.click(`${FORM} button[type=submit]`);
          await formGone();
          await browser.waitForText("Jun 15, 2021", ENTRIES);
          await browser.waitForText("2 of 3 episodes", HEADING); // the third aired later
          const [entry] = await entriesOf(person);
          assert.equal(entry.finishedOn?.toISOString(), "2021-06-15T00:00:00.000Z");
          assert.equal((await entriesOf(person)).length, 1, "no entries for the episodes");
        });

        test("on a phone: wheels for the date, from the bottom of the screen, without sideways scrolling", async () => {
          const person = await viewer(`Lantern Tide ${mode}`);
          await browser.setScreen({ width: 360, height: 740, phone: true });
          await enter(person, person.episode);
          await openForm();
          await browser.click(DATE);
          const wheel = (name: string) => `[role=spinbutton][aria-label="${name}"]`;
          const shows = (name: string) => browser.run<string>(`document.querySelector('${wheel(name)}').ariaValueText`);
          await waitFor("the wheels", async () => (await browser.count(wheel("Year"))) === 1);
          const now = await today();
          assert.equal(await shows("Year"), now.slice(0, 4));
          const scroll = async (name: string, row: number) => {
            await browser.run(`document.querySelector('${wheel(name)}').scrollTop = ${row * 40}`);
            await sleep(300);
          };
          // March 31, then February: the 31st becomes the last day there is.
          await scroll("Year", 2023 - 2020);
          await scroll("Month", 2);
          await scroll("Day", 30);
          assert.equal(await date(), "2023-03-31");
          await scroll("Month", 1);
          assert.equal(await date(), "2023-02-28");
          assert.equal(await browser.run(`document.querySelector('${wheel("Day")}').children.length`), 28);
          // As late as it goes: today.
          await scroll("Year", 9999);
          await scroll("Month", 11);
          await scroll("Day", 30);
          assert.equal(await date(), now);
          // As early as it goes: the day it aired, January 5, 2020.
          await scroll("Year", 0);
          await scroll("Month", 0);
          await scroll("Day", 0);
          assert.equal(await date(), "2020-01-05");
          assert.equal(await browser.run(`document.querySelector('${wheel("Day")}').children.length`), 27);
          await scroll("Year", 2022 - 2020);
          await scroll("Month", 5);
          await browser.focus(wheel("Month"));
          const month = Number((await date()).slice(5, 7));
          await browser.press("ArrowUp", 38);
          await waitFor("the month before", async () => Number((await date()).slice(5, 7)) === Math.max(1, month - 1));

          assert.ok(await browser.run<boolean>("document.documentElement.scrollWidth <= innerWidth"));
          const { left, right, bottom } = (await browser.box(FORM))!;
          assert.ok(left >= 0 && right <= 360 && Math.abs(bottom - 740) < 2, JSON.stringify({ left, right, bottom }));
          const chosen = await date();
          await browser.click(`${FORM} button[type=submit]`);
          await formGone();
          assert.equal((await entriesOf(person))[0].finishedOn?.toISOString().slice(0, 10), chosen);
        });

        test("what was written survives outages, being offline and an ended session, and stays out of the log", async () => {
          const person = await viewer(`Ashen Choir ${mode}`);
          await enter(person, person.episode);
          await openForm();
          await browser.fill(`${FORM} textarea`, "my-very-private-thoughts");
          const stillThere = async () => assert.equal(await value(`${FORM} textarea`), "my-very-private-thoughts");
          const submit = () => browser.click(`${FORM} button[type=submit]`);

          relay.set("off");
          await submit();
          await browser.waitForText("The database isn’t responding", `${FORM} [role=alert]`, 30_000);
          await stillThere();
          relay.set("on");
          const online = (offline: boolean) => browser.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
          await online(true);
          await submit();
          await browser.waitForText("Check your connection", `${FORM} [role=alert]`);
          await online(false);
          await stillThere();
          // The database refuses the row, and quotes it in its error. NOT VALID: the
          // other mode may have saved the same text already.
          await prisma.$executeRawUnsafe(`ALTER TABLE "WatchLog" ADD CONSTRAINT "test_refusal" CHECK ("review" <> 'my-very-private-thoughts') NOT VALID`);
          try {
            await submit();
            await browser.waitForText("Something went wrong", `${FORM} [role=alert]`);
          } finally {
            await prisma.$executeRawUnsafe('ALTER TABLE "WatchLog" DROP CONSTRAINT "test_refusal"');
          }

          // Escape asks first, since something was written.
          await browser.pressEscape();
          await browser.waitForText("Discard what you wrote?", FORM);
          await press("Keep writing");
          await stillThere();

          await prisma.session.deleteMany({ where: { userId: person.id } });
          await submit();
          await browser.waitForText("You’re signed out.", `${FORM} [role=alert]`);
          await stillThere();
          const link = await browser.run<string>(`document.querySelector('${FORM} [role=alert] a').getAttribute("href")`);
          const tab = await browser.newTab();
          try {
            await tab.send("Network.setExtraHTTPHeaders", { headers: { "x-forwarded-for": `10.${net}.8.${++ip}` } });
            await tab.open(url + link);
            await tab.waitForText("Sign in", "h1", 30_000);
            await tab.waitForReact("main form");
            await tab.fill("input[name=email]", person.email);
            await tab.fill("input[name=password]", person.password);
            await tab.click('main button[type="submit"]');
            await waitFor("signed in again", async () => (await tab.location()) === person.episode, 30_000);
          } finally {
            await tab.close();
          }
          await browser.send("Page.bringToFront");
          await browser.waitForText("Finished on", FORM);
          await stillThere();
          await submit();
          await formGone();
          await browser.waitForText("my-very-private-thoughts", ENTRIES);
          assert.equal((await entriesOf(person)).length, 1);
          assert.ok(!app.log.includes("my-very-private-thoughts"), "reviews aren't logged");
        });
      });

      test("database unavailable: explained with a code, and never mistaken for signed out", async () => {
        const person = await reader(`Northern Line ${mode}`);
        await enter(person, "/diary");
        for (const [page, subject] of [["/watchlist", "your watchlist"], ["/diary", "your diary"], ["/library", "your library"], ["/profile", "your profile"]]) {
          relay.set("off");
          await browser.open(url + page);
          await browser.waitForText(`We can’t reach ${subject} right now`, '[role="alert"]', 30_000);
          assert.match(await browser.text('[role="alert"]'), /Error code: \w+/);
          assert.equal(await browser.location(), page);
          relay.set("on");
          await browser.waitForReact("main button");
          await browser.click("main button");
          await browser.waitForText(page === "/profile" ? person.email : person.showTitle, "main", 30_000);
        }
        relay.set("off");
        assert.equal((await get("/diary")).status, 307, "visitors can be sent to sign in without the database");
      });

      test("empty pages, on a phone, without sideways scrolling", async () => {
        const person = { ...(await account("Somebody With Quite A Long Name")), showTitle: "-", episode: "", show: "" };
        await browser.setScreen({ width: 360, height: 740, phone: true });
        await enter(person, "/diary");
        await browser.waitForText("No entries this month", "main");
        for (const [page, text] of [["/watchlist", "Your watchlist is empty"], ["/library", "Your library is empty"], ["/profile", person.email]]) {
          await browser.open(url + page);
          await browser.waitForText(text, "main");
          assert.ok(await browser.run<boolean>("document.documentElement.scrollWidth <= innerWidth"), page);
        }
      });
    });

    test("every page and answer: can't be shown inside other sites, and doesn't say what it's made with", async () => {
      for (const page of ["/", "/sign-in", "/shows", "/settings", "/api/auth/get-session", "/no-such-page"]) {
        const { headers } = await fetch(url + page, { redirect: "manual", headers: { "x-forwarded-for": `10.${net}.9.1` } });
        assert.equal(headers.get("x-frame-options"), "DENY", page);
        assert.match(headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
        assert.equal(headers.get("x-content-type-options"), "nosniff");
        assert.equal(headers.get("referrer-policy"), "strict-origin-when-cross-origin");
        assert.equal(headers.get("x-powered-by"), null);
      }
    });

    test("while the database is away: signing out says so, and a registration link explains itself", async () => {
      const person = await account();
      await open("/sign-in", "Sign in");
      await signIn(person.email, person.password);
      await waitFor("signed in", async () => (await browser.location()) === "/", 30_000);
      await browser.waitForReact("header button[aria-expanded]");
      const signOut = `[...document.querySelectorAll("header button")].find((x) => x.innerText === "Sign out").click()`;
      await browser.click("header button[aria-expanded]");
      relay.set("off");
      await browser.run(signOut);
      await browser.waitForText("We couldn’t sign you out.", 'header [role="alert"]', 30_000);
      assert.ok(await sessionCookie(), "still signed in");
      relay.set("on");
      await browser.run(signOut);
      await waitFor("signed out", async () => (await browser.count('header a[href^="/sign-up"]')) === 1, 30_000);
      assert.equal(await prisma.session.count({ where: { userId: person.id } }), 0);

      const waiting = `patient-${mode}-${Date.now()}@example.com`;
      const link = await registrationLink(waiting, `10.${net}.9.2`);
      relay.set("off");
      await browser.open(link);
      await browser.waitForText("your registration", '[role="alert"]', 30_000);
      assert.doesNotMatch(await browser.text("main"), /This link doesn’t work/);
      relay.set("on");
      await browser.open(link);
      await browser.waitForText(waiting, "main form", 30_000);
    });

    test("a session in use is renewed, cookie included", async () => {
      const person = await account();
      await open("/sign-in", "Sign in");
      await browser.run("sessionStorage.clear()"); // earlier tests in this tab may have just checked
      await signIn(person.email, person.password);
      await waitFor("signed in", async () => (await browser.location()) === "/", 30_000);
      // Leaving earlier would cancel this page's own check, and the next one is an hour later.
      await waitFor("the first check", () =>
        browser.run<boolean>(`performance.getEntriesByType("resource").some((e) => e.name.endsWith("/get-session") && e.responseEnd > 0)`), 30_000);

      // As if signed in 20 days ago, and last renewed then.
      const tenDaysLeft = new Date(Date.now() + 10 * DAY);
      await prisma.session.updateMany({ where: { userId: person.id }, data: { expiresAt: tenDaysLeft } });
      await browser.run("sessionStorage.clear()");
      await open("/", "Continue watching");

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
      ]);
      const email = `helpful-${mode}-${Date.now()}@example.com`;
      await browser.open(await registrationLink(email, `10.${net}.9.3`));
      await browser.waitForText(email, "main form", 30_000);
      assert.deepEqual(await fields("main input"), [
        ["email", "text", "username", ""], // hidden: tells password managers which account it's for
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
      for (const page of ["/forgot-password", "/sign-up", "/sign-in"]) {
        await open(page, "Email address");
        assert.ok(await browser.run<boolean>("document.documentElement.scrollWidth <= innerWidth"), page);
      }
      const long = `a-very-long-address-that-keeps-going-on-and-on-${mode}-${Date.now()}@example.com`;
      await browser.open(await registrationLink(long, `10.${net}.9.4`));
      await browser.waitForText(long, "main form", 30_000);
      assert.ok(await browser.run<boolean>("document.documentElement.scrollWidth <= innerWidth"), "finishing");
      await open("/sign-in", "Email address");
      const brand = await browser.box('header a[href="/"]');
      const signUp = await browser.box('header a[href^="/sign-up"]');
      assert.ok(brand && signUp && Math.abs(brand.top - signUp.top) < 20, "beside the name");

      const person = await account("A Very Long Display Name That Keeps Going On");
      await signIn(person.email, person.password);
      await waitFor("signed in", async () => (await browser.location()) === "/", 30_000);
      await browser.waitForReact("header button[aria-expanded]");
      assert.ok(await browser.run<boolean>("document.documentElement.scrollWidth <= innerWidth"));
      await browser.click("header button[aria-expanded]");
      const panel = await browser.box("header .account .drop");
      assert.ok(panel && panel.left >= 0 && panel.right <= 360, "the menu fits on screen");
    });

    test("database unavailable: the page still works, and errors are explained with a code", async () => {
      const person = await account();
      await open("/sign-in", "Sign in");
      await signIn(person.email, person.password);
      await waitFor("signed in", async () => (await browser.location()) === "/", 30_000);

      relay.set("off");
      await browser.open(`${url}/`);
      await browser.waitForText("right now", 'main [role="alert"]', 30_000);
      assert.match(await browser.text('main [role="alert"]'), /Error code: \w+/);
      await browser.waitForText("Account unavailable", "header");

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
