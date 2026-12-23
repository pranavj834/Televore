// Run with: npm run test:integration
//
// Sends real requests through /api/auth's handler, with a database of its own
// (see setup.ts). Needs PostgreSQL running; doesn't need the app running or a
// network connection: the leaked-password service is simulated.

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, mock, test } from "node:test";
import { SignJWT } from "jose";
import { DatabaseRelay, sleep } from "../e2e/helpers";
import { createTestDatabase } from "./setup";

// ---------------------------------------------------------------------------
// Setup. Settings must be in place before the app's modules are loaded.

const BASE = "http://localhost:4321";
const SECRET = randomBytes(32).toString("base64");
const inboxDir = mkdtempSync(path.join(tmpdir(), "afterwatch-test-inbox-"));

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let relay: DatabaseRelay;
let handleAuthRequest: typeof import("../../src/lib/auth/handler").handleAuthRequest;
let prisma: typeof import("../../src/lib/prisma").default;
let readDevInbox: typeof import("../../src/lib/email/devInbox").readDevInbox;

// Everything the app logs, to check that nothing private ends up there.
const logged: string[] = [];

before(async () => {
  database = await createTestDatabase();
  relay = new DatabaseRelay(database.url);
  Object.assign(process.env, {
    DATABASE_URL: await relay.start(),
    BETTER_AUTH_URL: BASE,
    BETTER_AUTH_SECRET: SECRET,
    DEV_INBOX_DIR: inboxDir,
    PASSWORD_CHECK_TIMEOUT_MS: "1500", // includes hashing, which is slow on a busy computer
    NODE_ENV: "test",
  });
  delete process.env.EMAIL_TRANSPORT;

  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    mock.method(console, method, (...args: unknown[]) => logged.push(args.map(String).join(" ")));
  }

  ({ handleAuthRequest } = await import("../../src/lib/auth/handler"));
  ({ default: prisma } = await import("../../src/lib/prisma"));
  ({ readDevInbox } = await import("../../src/lib/email/devInbox"));
});

// The leaked-password service (Have I Been Pwned), simulated.
const LEAKED_PASSWORD = "correct horse battery staple";
let pwnedService: "working" | "down" | "unreachable" | "silent" = "working";
const pwnedRequests: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith("https://api.pwnedpasswords.com/")) return realFetch(input, init);
  pwnedRequests.push(url);
  if (pwnedService === "down") return new Response("Service unavailable", { status: 503 });
  if (pwnedService === "unreachable") throw new TypeError("fetch failed");
  if (pwnedService === "silent") return new Promise<Response>(() => {});
  const leaked = createHash("sha1").update(LEAKED_PASSWORD).digest("hex").toUpperCase();
  const prefix = url.slice(-5);
  const lines = ["0018A45C4D1DEF81644B54AB7F969B88D65:1", "00D4F6E8FA6EECAD2A3AA415EEC418D38EC:0"];
  if (leaked.startsWith(prefix)) lines.push(`${leaked.slice(5)}:52579`);
  return new Response(lines.join("\r\n"));
}) as typeof fetch;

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
  pwnedService = "working";
});

// ---------------------------------------------------------------------------
// Helpers

// Each test uses its own IP address, so rate limits from one don't affect another.
let lastIp = 0;
const newIp = () => `10.0.${Math.floor(++lastIp / 250)}.${(lastIp % 250) + 1}`;

const SESSION_COOKIE = "afterwatch.session_token";
const cookiesSeen: string[] = [];
const passwordsUsed: string[] = [LEAKED_PASSWORD];
const emailsUsed: string[] = [];

// The parts of Better Auth's (and our) JSON answers that the tests look at.
type AuthJson = {
  code?: string;
  message?: string;
  problem?: string;
  reference?: string;
  available?: boolean;
  user?: { id: string; email: string };
  [key: string]: unknown;
};

type Call = {
  method?: string;
  body?: unknown;
  cookie?: string;
  ip?: string;
  origin?: string | null;
};

async function call(pathAndQuery: string, { method = "POST", body, cookie, ip = newIp(), origin = BASE }: Call = {}) {
  const headers = new Headers({ "x-forwarded-for": ip });
  if (body !== undefined) headers.set("content-type", "application/json");
  if (origin) headers.set("origin", origin);
  if (cookie) headers.set("cookie", cookie);
  const response = await handleAuthRequest(
    new Request(`${BASE}/api/auth${pathAndQuery}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const text = await response.text();
  let json: AuthJson | null = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  const setCookies = response.headers.getSetCookie();
  const session = setCookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  const sessionCookie = session && !/Max-Age=0/i.test(session) ? session.split(";")[0] : undefined;
  if (sessionCookie) cookiesSeen.push(sessionCookie.split("=")[1]);
  return { status: response.status, json, headers: response.headers, setCookies, sessionCookie };
}

let lastUser = 0;
function newAccount(overrides: Partial<{ email: string; username: string; password: string; name: string }> = {}) {
  const n = ++lastUser;
  const account = {
    email: `person${n}@example.com`,
    username: `person_${n}`,
    password: `a long password number ${n}`,
    ...overrides,
  };
  passwordsUsed.push(account.password);
  emailsUsed.push(account.email);
  return account;
}

const signUp = (account: ReturnType<typeof newAccount> & { name?: string }, extra: Record<string, unknown> = {}) =>
  call("/sign-up/email", { body: { ...account, ...extra } });

const signIn = (email: string, password: string, ip = newIp()) =>
  call("/sign-in/email", { body: { email, password }, ip });

const getSession = (cookie?: string) => call("/get-session", { method: "GET", cookie });

async function emailsTo(to: string, kind?: string) {
  return (await readDevInbox()).filter((email) => email.to === to && (!kind || email.kind === kind));
}

async function latestEmail(to: string, kind: string) {
  const emails = await emailsTo(to, kind);
  assert.ok(emails.length > 0, `expected a "${kind}" email to ${to}`);
  return emails.at(-1)!;
}

// Opens a link from an email, as a browser would.
function openLink(link: string, cookie?: string) {
  const url = new URL(link);
  assert.equal(url.origin, BASE);
  return call(`${url.pathname.replace(/^\/api\/auth/, "")}${url.search}`, { method: "GET", cookie });
}

async function verifiedAccount(overrides = {}) {
  const account = newAccount(overrides);
  assert.equal((await signUp(account)).status, 200);
  const email = await latestEmail(account.email, "verify-email");
  assert.equal((await openLink(email.link)).status, 302);
  return account;
}

async function signedIn(overrides = {}) {
  const account = await verifiedAccount(overrides);
  const response = await signIn(account.email, account.password);
  assert.equal(response.status, 200);
  return { ...account, cookie: response.sessionCookie! };
}

// After the connection was cut, the first queries can still meet a closed one.
async function waitForDatabase() {
  for (let i = 0; i < 20; i++) if (await prisma.user.count().then(() => true, () => false)) return;
}

const userByEmail = (email: string) => prisma.user.findUnique({ where: { email } });

// ---------------------------------------------------------------------------

describe("signing up", () => {
  test("creates an unverified account, with the username stored twice", async () => {
    const account = newAccount({ username: "Pranav_J" });
    const response = await signUp(account);
    assert.equal(response.status, 200);
    assert.equal(response.sessionCookie, undefined, "not signed in before verifying");

    const user = await userByEmail(account.email);
    assert.ok(user);
    assert.equal(user.emailVerified, false);
    assert.equal(user.username, "pranav_j");
    assert.equal(user.displayUsername, "Pranav_J");
    assert.equal(user.displayName, "Pranav_J", "the display name starts as the username");
    assert.match(user.id, /^[A-Za-z0-9]{32}$/, "a random 32-character ID");
    assert.equal(await prisma.session.count({ where: { userId: user.id } }), 0);
  });

  test("stores a hash of the password, never the password itself", async () => {
    const account = newAccount();
    await signUp(account);
    const user = await userByEmail(account.email);
    const credential = await prisma.account.findFirstOrThrow({ where: { userId: user!.id } });
    assert.equal(credential.providerId, "credential");
    assert.notEqual(credential.password, account.password);
    assert.match(credential.password!, /^[0-9a-f]{32}:[0-9a-f]{128}$/, "scrypt salt:hash");
    assert.doesNotMatch(JSON.stringify(user), /password/i);
  });

  test("sends a verification email", async () => {
    const account = newAccount();
    await signUp(account);
    const email = await latestEmail(account.email, "verify-email");
    assert.match(email.link, /^http:\/\/localhost:4321\/api\/auth\/verify-email\?token=eyJ/);
  });

  test("emails are stored in lowercase", async () => {
    const account = newAccount({ email: "Mixed.Case@Example.COM" });
    await signUp(account);
    assert.ok(await userByEmail("mixed.case@example.com"));
  });

  test("the display name can be given, and is tidied", async () => {
    const account = newAccount();
    await signUp({ ...account, name: "  Zoë   Smith " });
    assert.equal((await userByEmail(account.email))!.displayName, "Zoë Smith");
  });

  test("a profile picture can't be set", async () => {
    const account = newAccount();
    await signUp(account, { image: "https://evil.example/tracker.png" });
    assert.equal((await userByEmail(account.email))!.avatarUrl, null);
  });

  test("a username is required and must follow the rules", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ username: undefined }, "USERNAME_REQUIRED"],
      [{ username: "  " }, "USERNAME_REQUIRED"],
      [{ username: "ab" }, "USERNAME_TOO_SHORT"],
      [{ username: "x".repeat(21) }, "USERNAME_TOO_LONG"],
      [{ username: "pranav.j" }, "USERNAME_INVALID_CHARACTERS"],
      [{ username: "Admin" }, "USERNAME_RESERVED"],
      [{ name: "bad\u202Ename" }, "DISPLAY_NAME_INVALID_CHARACTERS"],
    ];
    for (const [change, code] of cases) {
      const account = newAccount();
      const response = await signUp(account, change);
      assert.equal(response.status, 400, code);
      assert.equal(response.json?.code, code);
      assert.equal(await userByEmail(account.email), null, `no account for ${code}`);
    }
  });

  test("usernames are unique, whatever the capitalisation", async () => {
    await signUp(newAccount({ username: "unique_name" }));
    const second = newAccount({ username: "Unique_Name" });
    const response = await signUp(second);
    assert.equal(response.status, 400);
    assert.equal(response.json?.code, "USERNAME_IS_ALREADY_TAKEN");
    assert.equal(await userByEmail(second.email), null);

    const available = await call("/is-username-available", { body: { username: "UNIQUE_NAME" } });
    assert.equal(available.json?.available, false);
  });

  test("an email that already has an account gets the same answer, and its owner is told", async () => {
    const first = newAccount();
    const fresh = await signUp(first);
    const duplicate = await signUp({ ...newAccount(), email: first.email.toUpperCase() });
    assert.equal(duplicate.status, fresh.status);
    assert.deepEqual(Object.keys(duplicate.json!).sort(), Object.keys(fresh.json!).sort());
    assert.equal(await prisma.user.count({ where: { email: first.email } }), 1);
    assert.equal((await emailsTo(first.email, "existing-account")).length, 1);
  });
});

describe("passwords", () => {
  test("15 to 128 characters", async () => {
    const tooShort = await signUp(newAccount({ password: "x".repeat(14) }));
    assert.equal(tooShort.json?.code, "PASSWORD_TOO_SHORT");
    const tooLong = await signUp(newAccount({ password: "x".repeat(129) }));
    assert.equal(tooLong.json?.code, "PASSWORD_TOO_LONG");
    assert.equal((await signUp(newAccount({ password: "fifteen chars!!" }))).status, 200);
  });

  test("leaked passwords are refused, and only 5 characters of the hash are sent", async () => {
    pwnedRequests.length = 0;
    const account = newAccount({ password: LEAKED_PASSWORD });
    const response = await signUp(account);
    assert.equal(response.status, 400);
    assert.equal(response.json?.code, "PASSWORD_COMPROMISED");
    assert.equal(await userByEmail(account.email), null);
    assert.ok(pwnedRequests.length > 0);
    for (const url of pwnedRequests) assert.match(url, /\/range\/[0-9A-F]{5}$/);
  });

  for (const state of ["down", "unreachable", "silent"] as const) {
    test(`if the leaked-password service is ${state}, sign-up asks to try again later`, async () => {
      pwnedService = state;
      const account = newAccount();
      const started = Date.now();
      const response = await signUp(account);
      assert.equal(response.status, 503);
      assert.equal(response.json?.code, "PASSWORD_CHECK_UNAVAILABLE");
      assert.match(response.json?.message ?? "", /try again in a few minutes/);
      assert.ok(Date.now() - started < 3_000, "gives up after the time limit");
      assert.equal(await userByEmail(account.email), null);
      assert.ok(logged.some((line) => line.includes("leaked-password check couldn't be completed")));
    });
  }
});

describe("email verification", () => {
  test("is required before signing in, and a new link is sent", async () => {
    const account = newAccount();
    await signUp(account);
    const before = (await emailsTo(account.email, "verify-email")).length;
    const response = await signIn(account.email, account.password);
    assert.equal(response.status, 403);
    assert.equal(response.json?.code, "EMAIL_NOT_VERIFIED");
    assert.equal(response.sessionCookie, undefined);
    assert.equal((await emailsTo(account.email, "verify-email")).length, before + 1);
  });

  test("the link confirms the email but doesn't sign in", async () => {
    const account = newAccount();
    await signUp(account);
    const { link } = await latestEmail(account.email, "verify-email");
    const response = await openLink(link);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/sign-in?verified=1");
    assert.equal(response.sessionCookie, undefined);
    assert.equal((await userByEmail(account.email))!.emailVerified, true);

    // Opening it again does nothing more.
    const again = await openLink(link);
    assert.equal(again.sessionCookie, undefined);
    assert.equal(await prisma.session.count({ where: { user: { email: account.email } } }), 0);
  });

  test("changed or expired links don't work", async () => {
    const account = newAccount();
    await signUp(account);
    const { link } = await latestEmail(account.email, "verify-email");

    const changed = await openLink(link.replace(/token=([^&]+)/, (_, token: string) => `token=${token.slice(0, -2)}xx`));
    assert.match(changed.headers.get("location") ?? "", /error=INVALID_TOKEN/);

    // A correctly signed link whose time is up.
    const expiredToken = await new SignJWT({ email: account.email })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt(Math.floor(Date.now() / 1000) - 2 * 86_400)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 86_400)
      .sign(new TextEncoder().encode(SECRET));
    const expired = await openLink(`${BASE}/api/auth/verify-email?token=${expiredToken}&callbackURL=%2Fsign-in`);
    assert.match(expired.headers.get("location") ?? "", /error=TOKEN_EXPIRED/);

    assert.equal((await userByEmail(account.email))!.emailVerified, false);
  });
});

describe("signing in and sessions", () => {
  test("the right password starts a 30-day session in a protected cookie", async () => {
    const account = await verifiedAccount();
    const response = await signIn(account.email, account.password);
    assert.equal(response.status, 200);
    const cookie = response.setCookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
    assert.match(cookie, /Path=\//);
    assert.match(cookie, /Max-Age=2592000/); // 30 days

    const session = await getSession(response.sessionCookie);
    assert.equal(session.json?.user?.email, account.email);
    const stored = await prisma.session.findFirstOrThrow({ where: { userId: session.json?.user?.id } });
    const days = (stored.expiresAt.getTime() - Date.now()) / 86_400_000;
    assert.ok(days > 29.9 && days <= 30, `expires in ${days} days`);
  });

  test("a wrong password and an unknown email get the same answer", async () => {
    const account = await verifiedAccount();
    const wrong = await signIn(account.email, "not the right password at all");
    const unknown = await signIn("nobody@example.com", "not the right password at all");
    assert.equal(wrong.status, 401);
    assert.deepEqual(wrong.json, unknown.json);
    assert.equal(wrong.json?.code, "INVALID_EMAIL_OR_PASSWORD");
  });

  test("a session belongs to one person only", async () => {
    const a = await signedIn();
    const b = await signedIn();
    assert.equal((await getSession(a.cookie)).json?.user?.email, a.email);
    assert.equal((await getSession(b.cookie)).json?.user?.email, b.email);
  });

  test("missing, forged, expired and signed-out sessions count as signed out", async () => {
    const person = await signedIn();
    assert.equal((await getSession()).json, null);

    // A changed cookie fails its signature check.
    const forged = person.cookie.slice(0, -3) + (person.cookie.endsWith("abc") ? "xyz" : "abc");
    assert.equal((await getSession(forged)).json, null);

    // A made-up token with no signature.
    assert.equal((await getSession(`${SESSION_COOKIE}=${randomBytes(16).toString("hex")}`)).json, null);

    // Expired in the database.
    const other = await signedIn();
    const user = await userByEmail(other.email);
    await prisma.session.updateMany({ where: { userId: user!.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await getSession(other.cookie)).json, null);

    // Signed out: the session is deleted, so the old cookie no longer works.
    const signOut = await call("/sign-out", { cookie: person.cookie, body: {} });
    assert.equal(signOut.status, 200);
    assert.equal(await prisma.session.count({ where: { user: { email: person.email } } }), 0);
    assert.equal((await getSession(person.cookie)).json, null);
  });

  test("a session in use renews itself once a day", async () => {
    const person = await signedIn();
    const user = await userByEmail(person.email);
    // Pretend the session started two days ago.
    const twoDaysOld = new Date(Date.now() + 28 * 86_400_000);
    await prisma.session.updateMany({ where: { userId: user!.id }, data: { expiresAt: twoDaysOld } });
    const response = await getSession(person.cookie);
    assert.ok(response.sessionCookie, "a renewed cookie is sent");
    const stored = await prisma.session.findFirstOrThrow({ where: { userId: user!.id } });
    assert.ok(stored.expiresAt.getTime() > twoDaysOld.getTime() + 86_400_000, "30 days from now again");
  });
});

describe("rate limiting", () => {
  test("after 5 sign-in attempts a minute, an address has to wait", async () => {
    const account = await verifiedAccount();
    const ip = newIp();
    // Different accounts each time, so the per-account limit doesn't apply.
    for (let attempt = 1; attempt <= 5; attempt++) {
      assert.equal((await signIn(`someone-else-${attempt}@example.com`, "wrong password, try again", ip)).status, 401);
    }
    const blocked = await signIn(account.email, account.password, ip);
    assert.equal(blocked.status, 429, "even with the right password");
    assert.notEqual(blocked.json?.code, "TOO_MANY_FAILED_SIGN_INS", "the per-IP limit, not the per-account one");
    assert.ok(Number(blocked.headers.get("x-retry-after")) > 0);
    assert.equal(blocked.sessionCookie, undefined);

    // Other addresses aren't affected.
    assert.equal((await signIn(account.email, account.password)).status, 200);
    // The counts are kept in the database.
    assert.ok(await prisma.rateLimit.findFirst({ where: { key: `${ip}|/sign-in/email` } }));
  });

  test("password reset emails: 3 per 15 minutes", async () => {
    const account = await verifiedAccount();
    const ip = newIp();
    const statuses = [];
    for (let i = 0; i < 4; i++) {
      statuses.push((await call("/request-password-reset", { body: { email: account.email }, ip })).status);
    }
    assert.deepEqual(statuses, [200, 200, 200, 429]);
    assert.equal((await emailsTo(account.email, "reset-password")).length, 3);
  });

  test("sign-ups: 5 per 10 minutes", async () => {
    const ip = newIp();
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await call("/sign-up/email", { body: newAccount(), ip })).status);
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
  });
});

describe("unsuccessful sign-ins to the same account", () => {
  const WRONG = "not the right password at all";

  // The account's entry in SignInThrottle.
  const entry = async (email: string) => {
    const { throttleKey } = await import("../../src/lib/auth/signInThrottle");
    return prisma.signInThrottle.findUnique({ where: { key: throttleKey(email) } });
  };
  // Pretends the current wait has passed.
  const endWait = async (email: string) => {
    const { throttleKey } = await import("../../src/lib/auth/signInThrottle");
    await prisma.signInThrottle.update({
      where: { key: throttleKey(email) },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });
  };
  const waitMinutes = async (email: string) => {
    const row = await entry(email);
    return row?.lockedUntil ? Math.round((row.lockedUntil.getTime() - row.lastAttemptAt.getTime()) / 60_000) : 0;
  };

  test("after 4, a 1-minute wait, from any IP address, even with the right password", async () => {
    const person = await verifiedAccount();
    for (let attempt = 1; attempt <= 4; attempt++) {
      const response = await signIn(person.email, WRONG); // a new IP address each time
      assert.equal(response.status, 401, `attempt ${attempt}`);
    }
    const blocked = await signIn(person.email, person.password);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json?.code, "TOO_MANY_FAILED_SIGN_INS");
    assert.match(blocked.json?.message ?? "", /try again in 1 minute, or reset your password/);
    const retryAfter = Number(blocked.headers.get("x-retry-after"));
    assert.ok(retryAfter > 0 && retryAfter <= 60, `retry after ${retryAfter}s`);
    assert.equal(blocked.sessionCookie, undefined);
  });

  test("then 5, 15 and 30 minutes, and never longer", async () => {
    const person = await verifiedAccount();
    for (let attempt = 1; attempt <= 4; attempt++) await signIn(person.email, WRONG);
    assert.equal(await waitMinutes(person.email), 1);
    const waits = [];
    for (let more = 0; more < 4; more++) {
      await endWait(person.email);
      assert.equal((await signIn(person.email, WRONG)).status, 401);
      waits.push(await waitMinutes(person.email));
    }
    assert.deepEqual(waits, [5, 15, 30, 30]);
  });

  test("attempts while waiting are refused without making the wait longer", async () => {
    const person = await verifiedAccount();
    for (let attempt = 1; attempt <= 4; attempt++) await signIn(person.email, WRONG);
    const before = await entry(person.email);
    for (let attempt = 1; attempt <= 5; attempt++) {
      assert.equal((await signIn(person.email, WRONG)).status, 429);
    }
    assert.deepEqual(await entry(person.email), before);
  });

  test("a successful sign-in starts the count again", async () => {
    const person = await verifiedAccount();
    for (let attempt = 1; attempt <= 3; attempt++) await signIn(person.email, WRONG);
    assert.equal((await signIn(person.email, person.password)).status, 200);
    assert.equal(await entry(person.email), null);
    for (let attempt = 1; attempt <= 3; attempt++) {
      assert.equal((await signIn(person.email, WRONG)).status, 401, "not waiting yet");
    }
  });

  test("resetting the password stays available, and ends the wait", async () => {
    const person = await verifiedAccount();
    for (let attempt = 1; attempt <= 6; attempt++) {
      await signIn(person.email, WRONG);
      await endWait(person.email);
    }
    await signIn(person.email, WRONG); // now waiting 30 minutes
    assert.equal((await signIn(person.email, person.password)).status, 429);

    assert.equal((await call("/request-password-reset", { body: { email: person.email } })).status, 200);
    const token = new URL((await latestEmail(person.email, "reset-password")).link).searchParams.get("token")!;
    const newPassword = "a new password after being locked";
    passwordsUsed.push(newPassword);
    assert.equal((await call("/reset-password", { body: { token, newPassword } })).status, 200);

    assert.equal(await entry(person.email), null);
    assert.equal((await signIn(person.email, newPassword)).status, 200, "can sign in straight away");
  });

  test("a day without unsuccessful attempts starts the count again", async () => {
    const person = await verifiedAccount();
    for (let attempt = 1; attempt <= 6; attempt++) {
      await signIn(person.email, WRONG);
      await endWait(person.email);
    }
    const { throttleKey } = await import("../../src/lib/auth/signInThrottle");
    await prisma.signInThrottle.update({
      where: { key: throttleKey(person.email) },
      data: { lastAttemptAt: new Date(Date.now() - 25 * 3_600_000) },
    });
    assert.equal((await signIn(person.email, WRONG)).status, 401);
    const row = await entry(person.email);
    assert.equal(row?.failures, 1);
    assert.equal(row?.lockedUntil, null);
  });

  test("the right password before confirming the email also starts the count again", async () => {
    const account = newAccount();
    await signUp(account);
    for (let attempt = 1; attempt <= 3; attempt++) await signIn(account.email, WRONG);
    assert.equal((await signIn(account.email, account.password)).json?.code, "EMAIL_NOT_VERIFIED");
    assert.equal(await entry(account.email), null);
  });

  test("emails without an account get exactly the same answers", async () => {
    const person = await verifiedAccount();
    const nobody = "no-account-here@example.com";
    emailsUsed.push(nobody);
    const answers = async (email: string) => {
      const result = [];
      for (let attempt = 1; attempt <= 6; attempt++) {
        const response = await signIn(email, WRONG);
        result.push({ status: response.status, code: response.json?.code, message: response.json?.message });
      }
      return result;
    };
    const forAccount = await answers(person.email);
    const forNobody = await answers(nobody);
    assert.deepEqual(forNobody, forAccount);
    assert.deepEqual(forAccount.map((answer) => answer.status), [401, 401, 401, 401, 429, 429]);
  });

  test("many attempts at the same moment can't get past the limit", async () => {
    const person = await verifiedAccount();
    const responses = await Promise.all(Array.from({ length: 12 }, () => signIn(person.email, WRONG)));
    const statuses = responses.map((response) => response.status).sort();
    assert.equal(statuses.filter((status) => status === 401).length, 4, `got ${statuses}`);
    assert.equal(statuses.filter((status) => status === 429).length, 8);
  });

  test("the table holds no email addresses", async () => {
    const person = await verifiedAccount();
    await signIn(person.email, WRONG);
    const rows = await prisma.signInThrottle.findMany();
    assert.ok(rows.length > 0);
    assert.doesNotMatch(JSON.stringify(rows), /@|example/);
    for (const row of rows) assert.match(row.key, /^[0-9a-f]{64}$/);
  });
});

describe("requests from other sites", () => {
  test("are refused", async () => {
    const person = await signedIn();
    const forged = { origin: "https://evil.example" };
    assert.equal((await call("/sign-in/email", { ...forged, body: { email: person.email, password: person.password } })).status, 403);
    assert.equal((await call("/sign-out", { ...forged, cookie: person.cookie, body: {} })).status, 403);
    assert.equal((await getSession(person.cookie)).json?.user?.email, person.email, "still signed in");
    const change = await call("/change-password", {
      ...forged,
      cookie: person.cookie,
      body: { currentPassword: person.password, newPassword: "a brand new password 1" },
    });
    assert.equal(change.status, 403);
    // With the cookie but no origin at all, as some tools send.
    const noOrigin = await call("/sign-out", { origin: null, cookie: person.cookie, body: {} });
    assert.equal(noOrigin.status, 403);
    assert.equal((await getSession(person.cookie)).json?.user?.email, person.email, "still signed in");
  });

  test("a sign-in form on another site can't sign people in", async () => {
    const person = await verifiedAccount();
    const response = await handleAuthRequest(
      new Request(`${BASE}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": newIp(),
          // What a browser sends when another site's form posts here.
          "sec-fetch-site": "cross-site",
          "sec-fetch-mode": "navigate",
        },
        body: JSON.stringify({ email: person.email, password: person.password }),
      }),
    );
    assert.equal(response.status, 403);
    assert.equal(response.headers.getSetCookie().length, 0);
  });

  test("links can't send people to other sites", async () => {
    const signUpElsewhere = await signUp(newAccount(), { callbackURL: "https://evil.example/welcome" });
    assert.equal(signUpElsewhere.status, 403);
    const person = await verifiedAccount();
    const resetElsewhere = await call("/request-password-reset", {
      body: { email: person.email, redirectTo: "https://evil.example/reset" },
    });
    assert.equal(resetElsewhere.status, 403);
  });
});

describe("password reset", () => {
  test("the whole process, signing out every device", async () => {
    const person = await signedIn();
    const second = await signIn(person.email, person.password);

    const request = await call("/request-password-reset", { body: { email: person.email } });
    assert.equal(request.status, 200);
    const { link } = await latestEmail(person.email, "reset-password");
    assert.match(link, /^http:\/\/localhost:4321\/reset-password\?token=/, "our page, token not in the path");
    const token = new URL(link).searchParams.get("token")!;

    // The database only holds a hash of the token.
    const stored = await prisma.verification.findMany();
    assert.doesNotMatch(JSON.stringify(stored), new RegExp(token));

    const newPassword = "my new and much better password";
    passwordsUsed.push(newPassword);
    const reset = await call("/reset-password", { body: { token, newPassword } });
    assert.equal(reset.status, 200);

    // Every session ended, including the one it was requested from.
    assert.equal(await prisma.session.count({ where: { user: { email: person.email } } }), 0);
    assert.equal((await getSession(person.cookie)).json, null);
    assert.equal((await getSession(second.sessionCookie)).json, null);

    assert.equal((await signIn(person.email, person.password)).status, 401, "old password no longer works");
    assert.equal((await signIn(person.email, newPassword)).status, 200);

    // A link works once.
    const again = await call("/reset-password", { body: { token, newPassword: "yet another new password" } });
    assert.equal(again.status, 400);
    assert.equal(again.json?.code, "INVALID_TOKEN");
  });

  test("unknown emails get the same answer, and no email is sent", async () => {
    const person = await verifiedAccount();
    const known = await call("/request-password-reset", { body: { email: person.email } });
    const unknown = await call("/request-password-reset", { body: { email: "nobody-here@example.com" } });
    assert.deepEqual(unknown.json, known.json);
    assert.equal((await emailsTo("nobody-here@example.com")).length, 0);
  });

  test("expired links don't work, and leaked passwords are refused", async () => {
    const person = await verifiedAccount();
    await call("/request-password-reset", { body: { email: person.email } });
    const token = new URL((await latestEmail(person.email, "reset-password")).link).searchParams.get("token")!;

    const leaked = await call("/reset-password", { body: { token, newPassword: LEAKED_PASSWORD } });
    assert.equal(leaked.json?.code, "PASSWORD_COMPROMISED");

    await prisma.verification.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    const expired = await call("/reset-password", { body: { token, newPassword: "a fine new password here" } });
    assert.equal(expired.status, 400);
    assert.equal((await signIn(person.email, person.password)).status, 200, "password unchanged");
  });
});

describe("password-reset links", () => {
  const requestReset = (email: string) => call("/request-password-reset", { body: { email } });
  const latestToken = async (email: string) =>
    new URL((await latestEmail(email, "reset-password")).link).searchParams.get("token")!;
  const reset = (token: string, newPassword: string, ip?: string) => {
    passwordsUsed.push(newPassword);
    return call("/reset-password", { body: { token, newPassword }, ip });
  };

  test("using one stops the others that were sent, but not other people's", async () => {
    const person = await verifiedAccount();
    const other = await verifiedAccount();
    await requestReset(person.email.toUpperCase()); // however it's typed
    const first = await latestToken(person.email);
    await requestReset(person.email);
    const second = await latestToken(person.email);
    await requestReset(other.email);
    assert.notEqual(first, second);

    assert.equal((await reset(second, "the second link was used")).status, 200);
    assert.equal((await reset(first, "the first one is too late")).json?.code, "INVALID_TOKEN");
    assert.equal((await signIn(person.email, "the second link was used")).status, 200);
    assert.equal((await reset(await latestToken(other.email), "somebody else entirely")).status, 200);
  });

  test("the same link used many times at once works once", async () => {
    const person = await verifiedAccount();
    await requestReset(person.email);
    const token = await latestToken(person.email);
    const passwords = Array.from({ length: 6 }, (_, i) => `simultaneous password ${i}`);
    const answers = await Promise.all(passwords.map((password) => reset(token, password)));
    assert.deepEqual(answers.map((answer) => answer.status).sort(), [200, 400, 400, 400, 400, 400]);
    const winner = passwords[answers.findIndex((answer) => answer.status === 200)];
    assert.equal((await signIn(person.email, winner)).status, 200);
  });

  test("checking a link doesn't use it up; used, expired and made-up ones don't work", async () => {
    const { resetLinkWorks } = await import("../../src/lib/auth/resetLink");
    const person = await verifiedAccount();
    await requestReset(person.email);
    const token = await latestToken(person.email);
    assert.equal(await resetLinkWorks(token), true);
    assert.equal(await resetLinkWorks(token), true);
    assert.equal(await resetLinkWorks("made-up"), false);
    assert.equal((await reset(token, "a password after checking")).status, 200);
    assert.equal(await resetLinkWorks(token), false);

    await requestReset(person.email);
    const expired = await latestToken(person.email);
    const { id } = (await userByEmail(person.email))!;
    await prisma.verification.updateMany({ where: { value: id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal(await resetLinkWorks(expired), false);
  });

  test("the password rules and the limit of 5 attempts apply, and a refused password keeps the link", async () => {
    const person = await verifiedAccount();
    await requestReset(person.email);
    const token = await latestToken(person.email);
    assert.equal((await reset(token, "x".repeat(14))).json?.code, "PASSWORD_TOO_SHORT");
    assert.equal((await reset(token, "x".repeat(129))).json?.code, "PASSWORD_TOO_LONG");
    pwnedService = "down";
    assert.equal((await reset(token, "cannot be checked now")).json?.code, "PASSWORD_CHECK_UNAVAILABLE");
    pwnedService = "working";
    assert.equal((await reset(token, "accepted in the end")).status, 200);

    const ip = newIp();
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await reset(`guess-${i}`, "a guessed link's password", ip)).status);
    assert.deepEqual(statuses, [400, 400, 400, 400, 400, 429]);
  });

  test("asking takes as long with an account as without", async () => {
    const person = await verifiedAccount();
    for (const email of [person.email, "nobody-to-reset@example.com"]) {
      const started = performance.now();
      assert.equal((await requestReset(email)).status, 200);
      const took = performance.now() - started;
      assert.ok(took >= 490 && took < 1_500, `${took} ms`);
    }
  });

  test("a reset doesn't confirm the email address: that still has to be done", async () => {
    const account = newAccount();
    await signUp(account);
    await requestReset(account.email);
    assert.equal((await reset(await latestToken(account.email), "reset before confirming")).status, 200);
    assert.equal((await signIn(account.email, "reset before confirming")).json?.code, "EMAIL_NOT_VERIFIED");
  });
});

describe("sending the confirmation link again", () => {
  const resend = (email: string, ip?: string) => call("/send-verification-email", { body: { email }, ip });

  test("only goes to addresses that need it, with the same answer for all", async () => {
    const waiting = newAccount();
    await signUp(waiting);
    const confirmed = await verifiedAccount();
    const count = async (email: string) => (await emailsTo(email)).length;
    const before = [await count(waiting.email), await count(confirmed.email)];

    const answers = await Promise.all([waiting.email, confirmed.email, "never-signed-up@example.com"].map((email) => resend(email)));
    for (const answer of answers) assert.deepEqual([answer.status, answer.json], [200, { status: true }]);
    assert.deepEqual([await count(waiting.email), await count(confirmed.email)], [before[0] + 1, before[1]]);
    assert.equal(await count("never-signed-up@example.com"), 0);

    const { link } = await latestEmail(waiting.email, "verify-email");
    assert.equal((await openLink(link)).headers.get("location"), "/sign-in?verified=1");
    assert.equal((await signIn(waiting.email, waiting.password)).status, 200);
  });

  test("3 per 15 minutes", async () => {
    const account = newAccount();
    await signUp(account);
    const ip = newIp();
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await resend(account.email, ip)).status);
    assert.deepEqual(statuses, [200, 200, 200, 429]);
  });
});

describe("the page to go on to, through emails", () => {
  const nextIn = (link: string) => {
    const url = new URL(link);
    const callback = url.searchParams.get("callbackURL");
    return (callback ? new URL(callback, BASE) : url).searchParams.get("next");
  };
  const wanted = "/shows?q=it%27s%20(a)%20%26%20b&x=1";
  const signInPage = (next: string) => `/sign-in?next=${encodeURIComponent(next)}`;

  test("is kept in every confirmation and reset link", async () => {
    const account = newAccount();
    await signUp(account, { callbackURL: signInPage(wanted) });
    const links = [(await latestEmail(account.email, "verify-email")).link];
    await call("/send-verification-email", { body: { email: account.email, callbackURL: signInPage(wanted) } });
    links.push((await latestEmail(account.email, "verify-email")).link);
    const refused = await call("/sign-in/email", { body: { email: account.email, password: account.password, callbackURL: signInPage(wanted) } });
    assert.equal(refused.json?.code, "EMAIL_NOT_VERIFIED");
    links.push((await latestEmail(account.email, "verify-email")).link);
    await call("/request-password-reset", { body: { email: account.email, redirectTo: signInPage(wanted) } });
    links.push((await latestEmail(account.email, "reset-password")).link);
    assert.deepEqual(links.map(nextIn), [wanted, wanted, wanted, wanted]);

    // A link that can't be used keeps it too, and so does a good one.
    const bad = await openLink(links[2].replace(/token=[^&]+/, "token=bad"));
    const badLocation = new URL(bad.headers.get("location")!, BASE);
    assert.deepEqual([badLocation.pathname, badLocation.searchParams.get("next"), badLocation.searchParams.get("error")], ["/sign-in", wanted, "INVALID_TOKEN"]);
    const good = new URL((await openLink(links[2])).headers.get("location")!, BASE);
    assert.deepEqual([good.pathname, good.searchParams.get("next"), good.searchParams.get("verified")], ["/sign-in", wanted, "1"]);
  });

  test("never leads to another site, or anywhere it shouldn't", async () => {
    const account = newAccount();
    await signUp(account);
    for (const next of ["https://evil.example", "//evil.example", "/.//evil.example", "/\\evil.example", "javascript:alert(1)", "/api/auth/sign-out", "/sign-in"]) {
      await call("/send-verification-email", { body: { email: account.email, callbackURL: signInPage(next) } });
      const verify = (await latestEmail(account.email, "verify-email")).link;
      await call("/request-password-reset", { body: { email: account.email, redirectTo: signInPage(next) } });
      const reset = (await latestEmail(account.email, "reset-password")).link;
      assert.deepEqual([nextIn(verify), nextIn(reset)], [null, null], next);
      assert.doesNotMatch(verify + reset, /evil/);
    }
    // Asked to return to another site directly: refused, and no email.
    const before = (await emailsTo(account.email)).length;
    for (const [route, field] of [["/send-verification-email", "callbackURL"], ["/request-password-reset", "redirectTo"]]) {
      const response = await call(route, { body: { email: account.email, [field]: "https://evil.example/sign-in?next=/diary" } });
      assert.equal(response.status, 403);
    }
    assert.equal((await emailsTo(account.email)).length, before);
    // A link changed afterwards.
    const { link } = await latestEmail(account.email, "verify-email");
    const changed = await openLink(link.replace(/callbackURL=.*/, "callbackURL=https%3A%2F%2Fevil.example"));
    assert.equal(changed.status, 403);
    assert.equal((await userByEmail(account.email))!.emailVerified, false);
  });
});

describe("changing the password", () => {
  test("signs out the other devices, even if asked not to", async () => {
    const person = await signedIn();
    const other = await signIn(person.email, person.password);
    const newPassword = "another strong new password";
    passwordsUsed.push(newPassword);
    const response = await call("/change-password", {
      cookie: person.cookie,
      body: { currentPassword: person.password, newPassword, revokeOtherSessions: false },
    });
    assert.equal(response.status, 200);
    assert.equal((await getSession(other.sessionCookie)).json, null, "other device signed out");
    assert.equal((await getSession(response.sessionCookie)).json?.user?.email, person.email, "this device stays");
    assert.equal(await prisma.session.count({ where: { user: { email: person.email } } }), 1);
  });

  test("needs the current password and a strong new one", async () => {
    const person = await signedIn();
    const wrong = await call("/change-password", {
      cookie: person.cookie,
      body: { currentPassword: "not my current password", newPassword: "a perfectly good password" },
    });
    assert.equal(wrong.status, 400);
    const leaked = await call("/change-password", {
      cookie: person.cookie,
      body: { currentPassword: person.password, newPassword: LEAKED_PASSWORD },
    });
    assert.equal(leaked.json?.code, "PASSWORD_COMPROMISED");
    const signedOut = await call("/change-password", {
      body: { currentPassword: person.password, newPassword: "a perfectly good password" },
    });
    assert.equal(signedOut.status, 401);
  });
});

describe("guessing the current password", () => {
  const change = (cookie: string | undefined, currentPassword: string, newPassword = "a perfectly good password") => {
    passwordsUsed.push(currentPassword, newPassword);
    return call("/change-password", { cookie, body: { currentPassword, newPassword } }); // each from a new IP address
  };

  test("after 4 wrong ones, a wait from any address, which doesn't touch signing in (or the other way round)", async () => {
    const person = await signedIn();
    for (let i = 0; i < 4; i++) {
      const wrong = await change(person.cookie, `wrong guess number ${i}`);
      assert.deepEqual([wrong.status, wrong.json?.code], [400, "INVALID_PASSWORD"]);
    }
    const waiting = await change(person.cookie, person.password);
    assert.deepEqual([waiting.status, waiting.json?.code], [429, "TOO_MANY_WRONG_PASSWORDS"]);
    const wait = Number(waiting.headers.get("x-retry-after"));
    assert.ok(wait > 50 && wait <= 60, String(wait));
    assert.equal((await signIn(person.email, person.password)).status, 200, "the password is still the old one, and signing in works");

    const other = await signedIn();
    for (let i = 0; i < 4; i++) await signIn(other.email, `a stranger's guess ${i}`);
    assert.equal((await signIn(other.email, other.password)).status, 429);
    assert.equal((await change(other.cookie, other.password)).status, 200, "strangers can't block changing it");
  });

  test("many at the same moment can't get past the limit", async () => {
    const person = await signedIn();
    const answers = await Promise.all(Array.from({ length: 12 }, (_, i) => change(person.cookie, `simultaneous guess ${i}`)));
    assert.equal(answers.filter((a) => a.json?.code === "INVALID_PASSWORD").length, 4);
    assert.equal(answers.filter((a) => a.status === 429).length, 8);
  });

  test("the right one starts the count again; problems with the new password don't count", async () => {
    const person = await signedIn();
    for (let i = 0; i < 3; i++) await change(person.cookie, `wrong again number ${i}`);
    for (let i = 0; i < 5; i++) {
      assert.equal((await change(person.cookie, person.password, LEAKED_PASSWORD)).json?.code, "PASSWORD_COMPROMISED");
      assert.equal((await change(person.cookie, "not even checked", "tiny-secret")).json?.code, "PASSWORD_TOO_SHORT");
      assert.equal((await change(person.cookie, "not even checked", "x".repeat(129))).json?.code, "PASSWORD_TOO_LONG");
    }
    assert.equal((await change(person.cookie, person.password, person.password)).json?.code, "PASSWORD_UNCHANGED");
    for (let i = 0; i < 3; i++) assert.equal((await change(person.cookie, `and again number ${i}`)).status, 400);
    assert.equal((await change(person.cookie, "y".repeat(5000))).json?.code, "INVALID_PASSWORD");
    assert.equal((await change(person.cookie, person.password)).status, 429);
    // Resetting it by email ends the wait.
    await call("/request-password-reset", { body: { email: person.email } });
    const token = new URL((await latestEmail(person.email, "reset-password")).link).searchParams.get("token")!;
    const newPassword = "chosen by email instead";
    assert.equal((await call("/reset-password", { body: { token, newPassword } })).status, 200);
    const { sessionCookie } = await signIn(person.email, newPassword);
    assert.equal((await change(sessionCookie, newPassword)).status, 200);
  });

  test("there's no other way to check a password", async () => {
    const person = await signedIn();
    const response = await call("/verify-password", { cookie: person.cookie, body: { password: person.password } });
    assert.equal(response.status, 404);
  });

  test("a change ends reset links sent earlier, this session's old cookie, and the old password", async () => {
    const person = await signedIn();
    const bystander = await signedIn();
    for (const { email } of [person, bystander]) await call("/request-password-reset", { body: { email } });
    const tokenOf = async (email: string) => new URL((await latestEmail(email, "reset-password")).link).searchParams.get("token")!;
    const changed = await change(person.cookie, person.password, "brand new and rather long");
    assert.equal(changed.status, 200);
    assert.notEqual(changed.sessionCookie, person.cookie);
    assert.equal((await getSession(person.cookie)).json, null);
    assert.equal((await signIn(person.email, person.password)).status, 401);
    assert.equal((await signIn(person.email, "brand new and rather long")).status, 200);
    const reset = (token: string) => call("/reset-password", { body: { token, newPassword: "from an old reset link" } });
    assert.equal((await reset(await tokenOf(person.email))).json?.code, "INVALID_TOKEN");
    assert.equal((await reset(await tokenOf(bystander.email))).status, 200, "other people's links still work");
  });

  test("if the leaked-password service is down, nothing changes", async () => {
    const person = await signedIn();
    pwnedService = "down";
    const response = await change(person.cookie, person.password);
    assert.deepEqual([response.status, response.json?.code], [503, "PASSWORD_CHECK_UNAVAILABLE"]);
    assert.equal((await getSession(person.cookie)).json?.user?.email, person.email);
    assert.equal((await signIn(person.email, person.password)).status, 200);
  });
});

describe("when things happen at the same moment", () => {
  // Runs `meanwhile` once, right after the next password check has finished.
  async function duringPasswordCheck(meanwhile: () => Promise<void>) {
    const { password } = await (await import("../../src/lib/auth/auth")).auth.$context;
    const real = password.verify;
    password.verify = async (input) => {
      password.verify = real;
      const right = await real(input);
      await meanwhile();
      return right;
    };
  }
  const resetTo = async (email: string, newPassword: string) => {
    passwordsUsed.push(newPassword);
    await call("/request-password-reset", { body: { email } });
    const token = new URL((await latestEmail(email, "reset-password")).link).searchParams.get("token")!;
    return async () => assert.equal((await call("/reset-password", { body: { token, newPassword } })).status, 200);
  };

  test("a sign-in with the old password can't outlive a password reset", async () => {
    const person = await verifiedAccount();
    await duringPasswordCheck(await resetTo(person.email, "chosen by the real owner"));
    const late = await signIn(person.email, person.password);
    assert.deepEqual([late.status, late.json?.code], [401, "INVALID_EMAIL_OR_PASSWORD"]);
    assert.equal(await prisma.session.count({ where: { user: { email: person.email } } }), 0);
    assert.equal((await signIn(person.email, "chosen by the real owner")).status, 200);
  });

  test("or a password change, whose own session stays", async () => {
    const person = await signedIn();
    let changed: Awaited<ReturnType<typeof call>>;
    passwordsUsed.push("changed in the meantime");
    await duringPasswordCheck(async () => {
      changed = await call("/change-password", { cookie: person.cookie, body: { currentPassword: person.password, newPassword: "changed in the meantime" } });
    });
    assert.equal((await signIn(person.email, person.password)).status, 401);
    assert.equal((await getSession(changed!.sessionCookie)).json?.user?.email, person.email);
    assert.equal(await prisma.session.count({ where: { user: { email: person.email } } }), 1);
  });

  test("a password change that's under way can't undo a reset, or a sign-out of all devices", async () => {
    for (const how of ["reset", "sign-out"]) {
      const person = await signedIn();
      const phone = (await signIn(person.email, person.password)).sessionCookie;
      const reset = await resetTo(person.email, `the owner's own choice, ${how}`);
      await duringPasswordCheck(async () => {
        if (how === "reset") await reset();
        else assert.equal((await call("/revoke-sessions", { cookie: phone, body: {} })).status, 200);
      });
      passwordsUsed.push("an intruder's choice");
      const late = await call("/change-password", { cookie: person.cookie, body: { currentPassword: person.password, newPassword: "an intruder's choice" } });
      assert.equal(late.status, 401, how); // its session is over
      assert.equal((await signIn(person.email, "an intruder's choice")).status, 401);
      assert.equal(await prisma.session.count({ where: { user: { email: person.email } } }), 0);
    }
  });

  test("the last moment: the session ends while the new password is checked for leaks", async () => {
    const person = await signedIn();
    const reset = await resetTo(person.email, "the owner was quicker here");
    // The leak check comes after our own check of the current password.
    const fetchBefore = globalThis.fetch;
    let done = false;
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      if (!done && String(args[0]).includes("pwnedpasswords")) {
        done = true;
        await reset();
      }
      return fetchBefore(...args);
    }) as typeof fetch;
    process.env.PASSWORD_CHECK_TIMEOUT_MS = "10000"; // the reset runs inside this check
    try {
      passwordsUsed.push("too late to matter now");
      const late = await call("/change-password", { cookie: person.cookie, body: { currentPassword: person.password, newPassword: "too late to matter now" } });
      assert.deepEqual([late.status, late.json?.code, late.sessionCookie], [401, "SESSION_ENDED", undefined]);
    } finally {
      globalThis.fetch = fetchBefore;
      process.env.PASSWORD_CHECK_TIMEOUT_MS = "1500";
    }
    assert.equal((await signIn(person.email, "too late to matter now")).status, 401);
    assert.equal((await signIn(person.email, "the owner was quicker here")).status, 200);
  });

  test("two devices changing the password: never more than one session, and one password", async () => {
    for (let round = 0; round < 3; round++) {
      const person = await signedIn();
      const phone = (await signIn(person.email, person.password)).sessionCookie!;
      const answers = await Promise.all(
        [person.cookie, phone].map((cookie, i) =>
          call("/change-password", { cookie, body: { currentPassword: person.password, newPassword: `from device number ${i}` } })),
      );
      const saved = answers.filter((answer) => answer.status === 200);
      assert.ok(saved.length >= 1);
      assert.equal(await prisma.session.count({ where: { user: { email: person.email } } }), 1);
      const works = [];
      for (const i of [0, 1]) if ((await signIn(person.email, `from device number ${i}`)).status === 200) works.push(i);
      assert.equal(works.length, 1);
    }
  });

  test("signing up with the same username or email address", async () => {
    const [a, b] = [newAccount(), newAccount()];
    const names = await Promise.all([signUp(a), signUp({ ...b, username: a.username })]);
    assert.deepEqual(names.map((r) => r.json?.code ?? r.status).sort(), [200, "USERNAME_IS_ALREADY_TAKEN"]);

    // The same answer as when the address already had an account.
    const [c, d] = [newAccount(), newAccount()];
    const emails = await Promise.all([signUp(c), signUp({ ...d, email: c.email })]);
    assert.deepEqual(emails.map((r) => r.status), [200, 200]);
    assert.equal(await prisma.user.count({ where: { username: { in: [c.username, d.username] } } }), 1);
    assert.deepEqual((await emailsTo(c.email)).map((email) => email.kind).sort(), ["existing-account", "verify-email"]);
  });
});

describe("what isn't needed is closed", () => {
  test("only the endpoints the app uses answer", async () => {
    const person = await signedIn();
    for (const [method, route] of [
      ["GET", "/list-sessions"], ["GET", "/list-accounts"], ["POST", "/update-session"], ["POST", "/unlink-account"],
      ["POST", "/revoke-session"], ["POST", "/change-email"], ["POST", "/delete-user"], ["POST", "/sign-in/username"],
      ["POST", "/sign-in/social"], ["GET", "/ok"], ["GET", "/error"], ["GET", "/reset-password/a-token?callbackURL=/x"],
      ["GET", "/sign-out"], ["POST", "/get-session"], ["POST", "/sign-in/email/"], ["POST", "//sign-in/email"], ["POST", "/constructor"],
    ]) {
      const response = await call(route, { method, cookie: person.cookie, body: method === "POST" ? {} : undefined });
      assert.deepEqual([response.status, response.json], [404, null], route);
    }
    assert.ok((await getSession(person.cookie)).json);
    assert.equal(await prisma.rateLimit.count({ where: { key: { contains: "a-token" } } }), 0, "tokens aren't kept");
  });

  test("sign-up can't set anything else, and no answer may be stored", async () => {
    const account = newAccount();
    const response = await signUp(account, { emailVerified: true, id: "chosen", createdAt: 0, image: "https://evil.example/x.png" });
    assert.equal(response.headers.get("cache-control"), "no-store");
    const user = (await userByEmail(account.email))!;
    assert.deepEqual([user.emailVerified, user.avatarUrl, user.id === "chosen"], [false, null, false]);
    const { cookie } = await signedIn();
    assert.equal((await getSession(cookie)).headers.get("cache-control"), "no-store");
  });
});

describe("failures don't mislead", () => {
  test("signing out only succeeds if the session has really ended", async () => {
    const person = await signedIn();
    const { default: client } = await import("../../src/lib/prisma");
    await client.$executeRawUnsafe(`CREATE FUNCTION refuse() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$ LANGUAGE plpgsql`);
    await client.$executeRawUnsafe(`CREATE TRIGGER refuse BEFORE DELETE ON "Session" FOR EACH ROW EXECUTE FUNCTION refuse()`);
    try {
      for (const route of ["/sign-out", "/revoke-sessions"]) {
        const response = await call(route, { cookie: person.cookie, body: {} });
        assert.equal(response.status, 500, route);
        assert.equal(response.json?.problem, "unexpected");
        assert.match(response.json?.reference ?? "", /^[0-9a-f]{8}$/);
        assert.equal(response.setCookies.length, 0, "still signed in, and the browser knows it");
      }
    } finally {
      await client.$executeRawUnsafe(`DROP FUNCTION refuse() CASCADE`);
    }
    assert.equal((await call("/sign-out", { cookie: person.cookie, body: {} })).status, 200);
    assert.equal((await getSession(person.cookie)).json, null);
    assert.equal((await call("/sign-out", { cookie: person.cookie, body: {} })).status, 200, "again: nothing left to do");
    assert.equal((await call("/sign-out", { body: {} })).status, 200);
  });

  test("when emails can't be sent, the answers don't show who has an account, and it's logged", async () => {
    const [confirmed, unconfirmed] = [await verifiedAccount(), newAccount()];
    await signUp(unconfirmed);
    const before = logged.length;
    process.env.EMAIL_TRANSPORT = "smtp"; // not supported yet
    try {
      for (const route of ["/send-verification-email", "/request-password-reset"]) {
        const answers = [];
        for (const email of [confirmed.email, unconfirmed.email, "nobody-at-all@example.com"]) {
          const { status, json } = await call(route, { body: { email } });
          answers.push(JSON.stringify([status, json]));
        }
        assert.equal(new Set(answers).size, 1, `${route}: ${answers.join(" ")}`);
      }
    } finally {
      delete process.env.EMAIL_TRANSPORT;
    }
    const lines = logged.slice(before).filter((line) => line.includes('"where":"auth/email"'));
    assert.equal(lines.length, 3); // one confirmation, two resets
    assert.doesNotMatch(lines.join(), /@example|token=/);
  });

  test("a confirmation link that can't be checked right now leads to a page, and still works later", async () => {
    const account = newAccount();
    await signUp(account, { callbackURL: "/sign-in?next=%2Fdiary" });
    const { link } = await latestEmail(account.email, "verify-email");
    const route = link.slice(`${BASE}/api/auth`.length);
    const ip = newIp();
    for (let i = 0; i < 10; i++) await call("/verify-email?token=x&callbackURL=%2Fsign-in", { method: "GET", ip });
    const limited = await call(route, { method: "GET", ip });
    relay.set("off");
    const away = await call(route, { method: "GET" });
    relay.set("on");
    for (const response of [limited, away]) {
      assert.deepEqual([response.status, response.headers.get("location")], [302, "/verify-email?next=%2Fdiary&error=later"]);
    }
    const incomplete = await call("/verify-email", { method: "GET" });
    assert.equal(incomplete.headers.get("location"), "/verify-email?error=invalid");
    assert.equal((await userByEmail(account.email))!.emailVerified, false);
    await waitForDatabase();
    assert.match((await openLink(link)).headers.get("location")!, /verified=1/);
  });
});

describe("signing out of all devices", () => {
  test("ends every session of this person, and nobody else's", async () => {
    const person = await signedIn();
    const other = await signedIn();
    const phone = (await signIn(person.email, person.password)).sessionCookie;
    assert.equal((await call("/revoke-sessions", { body: {} })).status, 401, "needs a session");
    assert.equal((await call("/revoke-sessions", { cookie: person.cookie, body: {}, origin: "https://evil.example" })).status, 403);
    assert.ok((await getSession(phone)).json, "still signed in");

    const response = await call("/revoke-sessions", { cookie: person.cookie, body: { userId: "someone" } });
    assert.equal(response.status, 200);
    assert.ok(response.setCookies.some((c) => c.startsWith(`${SESSION_COOKIE}=;`) && /Max-Age=0/i.test(c)), "the cookie is removed");
    for (const cookie of [person.cookie, phone]) assert.equal((await getSession(cookie)).json, null);
    assert.equal((await getSession(other.cookie)).json?.user?.email, other.email);
    assert.equal((await call("/update-user", { cookie: phone, body: { name: "Too late" } })).status, 401);
    assert.equal((await signIn(person.email, person.password)).status, 200);
  });
});

describe("updating the profile", () => {
  test("several people saving the same username at once: one gets it, the others are told", async () => {
    for (let round = 0; round < 5; round++) {
      const people = await Promise.all([signedIn(), signedIn(), signedIn(), signedIn()]);
      const answers = await Promise.all(
        people.map(({ cookie }, i) => call("/update-user", { cookie, body: { username: i % 2 ? `Wanted_${round}` : `wanted_${round}` } })),
      );
      assert.deepEqual(answers.map((a) => a.json?.code ?? a.status).sort(), [200, ...Array(3).fill("USERNAME_IS_ALREADY_TAKEN")], `round ${round}`);
      assert.equal(await prisma.user.count({ where: { username: `wanted_${round}` } }), 1);
    }
  });

  test("the capitals of one's own username can change, a refused change leaves everything, and an old name is free again", async () => {
    const person = await signedIn({ username: "night_owl" });
    const update = (body: Record<string, unknown>) => call("/update-user", { cookie: person.cookie, body });
    assert.equal((await update({ username: "Night_Owl" })).status, 200);
    assert.equal((await userByEmail(person.email))!.displayUsername, "Night_Owl");
    assert.equal((await update({ name: "New name", username: "no spaces allowed" })).json?.code, "USERNAME_INVALID_CHARACTERS");
    assert.equal((await update({ name: "\u202Eevil", username: "fine_name" })).json?.code, "DISPLAY_NAME_INVALID_CHARACTERS");
    const user = (await userByEmail(person.email))!;
    assert.deepEqual([user.displayName, user.username], ["night_owl", "night_owl"], "all or nothing");
    await update({ emailVerified: false, id: "x", createdAt: 0, name: "Only this" });
    const after = (await userByEmail(person.email))!;
    assert.deepEqual([after.displayName, after.emailVerified, after.id], ["Only this", true, user.id]);

    assert.equal((await update({ username: "day_owl" })).status, 200);
    assert.equal((await signUp(newAccount({ username: "night_owl" }))).status, 200);
    assert.equal((await getSession(person.cookie)).json?.user?.email, person.email, "still signed in");
  });

  test("display name and username follow the same rules as at sign-up", async () => {
    const person = await signedIn();
    const update = (body: Record<string, unknown>) => call("/update-user", { cookie: person.cookie, body });

    assert.equal((await update({ name: "  New   Name " })).status, 200);
    assert.equal((await userByEmail(person.email))!.displayName, "New Name");

    assert.equal((await update({ name: "" })).json?.code, "DISPLAY_NAME_EMPTY");
    assert.equal((await update({ username: "root" })).json?.code, "USERNAME_RESERVED");
    assert.equal((await update({ image: "https://evil.example/x.png" })).json?.code, "PROFILE_PICTURE_NOT_SUPPORTED");

    await signUp(newAccount({ username: "already_taken" }));
    assert.equal((await update({ username: "Already_Taken" })).json?.code, "USERNAME_IS_ALREADY_TAKEN");

    assert.equal((await update({ displayUsername: "Fresh_Name" })).status, 200);
    const user = await userByEmail(person.email);
    assert.equal(user!.username, "fresh_name");
    assert.equal(user!.displayUsername, "Fresh_Name");
  });

  test("the email address can't be changed this way", async () => {
    const person = await signedIn();
    await call("/update-user", { cookie: person.cookie, body: { email: "taken-over@example.com" } });
    assert.equal((await userByEmail(person.email))!.email, person.email);
  });
});

describe("when the database has problems", () => {
  test("unreachable: a clear answer with a reference code, and the details in the log", async () => {
    const person = await verifiedAccount();
    relay.set("off");
    // Outages last a while; the app notices its connections closing meanwhile.
    await sleep(300);
    const response = await signIn(person.email, person.password);
    assert.equal(response.status, 503);
    assert.equal(response.json?.problem, "unavailable");
    assert.equal(response.json?.code, "SERVER_UNAVAILABLE");
    assert.match(response.json?.reference ?? "", /^[0-9a-f]{8}$/);
    assert.doesNotMatch(JSON.stringify(response.json), /at |Error|prisma|postgres/i, "no internal details");

    const reference = response.json?.reference ?? "missing";
    const entry = logged.find((line) => line.includes(reference));
    assert.ok(entry, "logged with the same reference");
    assert.match(entry, /"problem":"unavailable"/);
    assert.match(entry, /"where":"\/api\/auth"/);

    relay.set("on");
    assert.equal((await signIn(person.email, person.password)).status, 200, "works again afterwards");
  });

  test("not answering: gives up and says it's taking too long", { timeout: 30_000 }, async () => {
    const person = await verifiedAccount();
    relay.set("frozen");
    const response = await signIn(person.email, person.password);
    assert.equal(response.status, 503);
    assert.equal(response.json?.problem, "timeout");
  });
});

describe("cleaning up", () => {
  test("expired records are removed from all four tables, and nothing else", async () => {
    const { removeExpiredRecords } = await import("../../src/lib/auth/cleanup");
    const now = Date.now();
    const minutes = (n: number) => n * 60_000;
    const hours = (n: number) => n * 3_600_000;
    const person = await signedIn();
    const userId = (await userByEmail(person.email))!.id;
    const id = () => randomBytes(16).toString("hex");

    await prisma.rateLimit.createMany({
      data: [
        { id: id(), key: "198.51.100.1|/expired", count: 3, lastRequest: BigInt(now - minutes(16)) },
        { id: id(), key: "198.51.100.1|/current", count: 3, lastRequest: BigInt(now - minutes(14)) },
      ],
    });
    await prisma.signInThrottle.createMany({
      data: [
        { key: "e".repeat(64), failures: 7, lastAttemptAt: new Date(now - hours(25)), lockedUntil: new Date(now - hours(24.5)) },
        { key: "c".repeat(64), failures: 7, lastAttemptAt: new Date(now - hours(23)), lockedUntil: null },
      ],
    });
    await prisma.verification.createMany({
      data: [
        { id: id(), identifier: "expired-token", value: "x", expiresAt: new Date(now - 1000) },
        { id: id(), identifier: "current-token", value: "x", expiresAt: new Date(now + hours(1)) },
      ],
    });
    await prisma.session.createMany({
      data: [
        { id: id(), token: id(), userId, expiresAt: new Date(now - 1000), updatedAt: new Date() },
        { id: id(), token: id(), userId, expiresAt: new Date(now + hours(1)), updatedAt: new Date() },
      ],
    });
    const sessionsBefore = await prisma.session.count({ where: { userId } });

    const removed = await removeExpiredRecords(new Date(now));
    assert.ok(removed.rateLimits >= 1 && removed.signInThrottles >= 1 && removed.verifications >= 1 && removed.sessions >= 1);

    assert.equal(await prisma.rateLimit.count({ where: { key: "198.51.100.1|/expired" } }), 0);
    assert.equal(await prisma.rateLimit.count({ where: { key: "198.51.100.1|/current" } }), 1);
    assert.equal(await prisma.signInThrottle.count({ where: { key: "e".repeat(64) } }), 0);
    assert.equal(await prisma.signInThrottle.count({ where: { key: "c".repeat(64) } }), 1);
    assert.equal(await prisma.verification.count({ where: { identifier: "expired-token" } }), 0);
    assert.equal(await prisma.verification.count({ where: { identifier: "current-token" } }), 1);
    assert.equal(await prisma.session.count({ where: { userId } }), sessionsBefore - 1);
    assert.equal((await getSession(person.cookie)).json?.user?.email, person.email, "still signed in");
  });
});

// Last: everything logged while the tests ran.
describe("the log", () => {
  test("never contains passwords, session cookies, sign-in links or email addresses", async () => {
    const emailed = await readDevInbox();
    const secrets = [
      ...passwordsUsed,
      ...cookiesSeen,
      ...emailsUsed,
      ...emailed.flatMap((email) => [email.link, new URL(email.link).searchParams.get("token") ?? ""]),
      SECRET,
    ].filter((value) => value.length > 6);
    assert.ok(logged.length > 0, "something was logged, so this test means something");
    for (const line of logged) {
      for (const secret of secrets) {
        assert.ok(!line.includes(secret), `the log contains a secret: ${line.slice(0, 200)}`);
      }
    }
  });
});
