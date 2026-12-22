// Run with: npm run test:integration
//
// The two limits on signing in, tested closely: the per-account waits (see
// signInThrottle.ts) and the per-IP limit (Better Auth's), alone, together,
// and with many requests at once. The clock is simulated, so waits can be
// checked to the millisecond; the database is real, and only for this file.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, mock, test } from "node:test";
import { hashPassword } from "better-auth/crypto";
import { createTestDatabase } from "./setup";

const BASE = "http://localhost:4321";
const WRONG = "not the right password at all";
const RIGHT = "the right password for tests";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const inboxDir = mkdtempSync(path.join(tmpdir(), "afterwatch-test-inbox-"));

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let prisma: typeof import("../../src/lib/prisma").default;
let handleAuthRequest: typeof import("../../src/lib/auth/handler").handleAuthRequest;
let throttle: typeof import("../../src/lib/auth/signInThrottle");
let removeExpiredRecords: typeof import("../../src/lib/auth/cleanup").removeExpiredRecords;
let passwordHash: string;

before(async () => {
  database = await createTestDatabase();
  Object.assign(process.env, {
    DATABASE_URL: database.url,
    BETTER_AUTH_URL: BASE,
    BETTER_AUTH_SECRET: randomBytes(32).toString("base64"),
    DEV_INBOX_DIR: inboxDir,
    NODE_ENV: "test",
  });
  for (const method of ["log", "info", "warn", "error"] as const) mock.method(console, method, () => {});
  ({ default: prisma } = await import("../../src/lib/prisma"));
  ({ handleAuthRequest } = await import("../../src/lib/auth/handler"));
  throttle = await import("../../src/lib/auth/signInThrottle");
  ({ removeExpiredRecords } = await import("../../src/lib/auth/cleanup"));
  passwordHash = await hashPassword(RIGHT);
});

after(async () => {
  mock.restoreAll();
  await prisma?.$disconnect();
  await database?.drop();
  rmSync(inboxDir, { recursive: true, force: true });
});

afterEach(() => mock.timers.reset());

// Stops the clock (only what Date says; real timers keep running).
function stopClock() {
  const start = Date.now();
  mock.timers.enable({ apis: ["Date"], now: start });
  return { set: (sinceStart: number) => mock.timers.setTime(start + sinceStart) };
}

let lastIp = 0;
const newIp = () => `10.1.${Math.floor(++lastIp / 250)}.${(lastIp % 250) + 1}`;
let lastEmail = 0;
const nobody = () => `nobody${++lastEmail}@example.com`; // has no account

async function person() {
  const n = ++lastEmail;
  const id = `limits${n}`;
  const email = `person${n}@example.com`;
  await prisma.user.create({
    data: {
      id, email, emailVerified: true, displayName: id, username: id, displayUsername: id,
      accounts: { create: { id: `account${n}`, providerId: "credential", accountId: id, password: passwordHash } },
    },
  });
  return email;
}

type Limits = { account?: number; connection?: number };

async function post(body: unknown, { ip = newIp(), urlPath = "/sign-in/email", headers = {} }: {
  ip?: string; urlPath?: string; headers?: Record<string, string>;
} = {}) {
  const response = await handleAuthRequest(
    new Request(`${BASE}/api/auth${urlPath}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": ip, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
  const text = await response.text();
  const json = (text.startsWith("{") ? JSON.parse(text) : null) as
    { code?: string; message?: string; limits?: Limits } | null;
  const by = response.status !== 429 ? null : json?.code === "TOO_MANY_FAILED_SIGN_INS" ? "account" : "connection";
  return { status: response.status, json, text, by, retryAfter: Number(response.headers.get("x-retry-after")), headers: response.headers };
}
const signIn = (email: string, password = WRONG, ip = newIp()) => post({ email, password }, { ip });
const entry = (email: string) => prisma.signInThrottle.findUnique({ where: { key: throttle.throttleKey(email) } });
const ipCount = async (ip: string) =>
  (await prisma.rateLimit.findUnique({ where: { key: `${ip}|/sign-in/email` } }))?.count ?? 0;
const tally = (values: unknown[]) =>
  values.reduce<Record<string, number>>((all, value) => ({ ...all, [String(value)]: (all[String(value)] ?? 0) + 1 }), {});

describe("per-account waits", () => {
  test("start after exactly 4, 5, 6 and 7 attempts, last 1, 5, 15 and 30 minutes to the millisecond, then stay at 30", async () => {
    const email = await person();
    const clock = stopClock();
    for (let failure = 1; failure <= 3; failure++) {
      assert.equal((await signIn(email)).status, 401);
      assert.equal((await entry(email))?.lockedUntil, null, `no wait after ${failure}`);
    }
    let now = 0;
    for (const [i, minutes] of [1, 5, 15, 30, 30, 30, 30].entries()) {
      assert.equal((await signIn(email)).status, 401, `attempt ${i + 4} is checked`);
      assert.equal((await entry(email))?.failures, i + 4);
      const blocked = await signIn(email, RIGHT);
      assert.equal(blocked.by, "account");
      assert.equal(blocked.retryAfter, minutes * 60);
      clock.set(now + minutes * MINUTE - 1);
      const last = await signIn(email, RIGHT);
      assert.equal(last.by, "account", `still waiting 1 ms before ${minutes} minutes`);
      assert.equal(last.retryAfter, 1);
      now += minutes * MINUTE;
      clock.set(now); // over: the next attempt in the loop is checked
    }
    assert.equal((await signIn(email, RIGHT)).status, 200);
    assert.equal(await entry(email), null, "success clears the count");
  });

  test("attempts while waiting change nothing, whatever the password, address or browser", async () => {
    const email = await person();
    const clock = stopClock();
    for (let i = 0; i < 4; i++) await signIn(email);
    const before = await entry(email);
    for (let second = 5; second < 60; second += 5) {
      clock.set(second * SECOND);
      const response = await post(
        { email: second % 2 ? email : email.toUpperCase(), password: `another guess ${second}` },
        { headers: { "user-agent": `Browser ${second}` } },
      );
      assert.equal(response.by, "account");
      assert.equal(response.retryAfter, 60 - second);
    }
    assert.deepEqual(await entry(email), before);
  });

  test("the count is forgotten after exactly 24 hours without a counted attempt", async () => {
    const email = await person();
    const clock = stopClock();
    for (let i = 0; i < 4; i++) await signIn(email);
    clock.set(24 * HOUR - 1);
    await signIn(email);
    assert.equal((await entry(email))?.failures, 5, "remembered 1 ms before");
    clock.set(48 * HOUR - 1);
    await signIn(email);
    assert.equal((await entry(email))?.failures, 1, "forgotten a day after the last one");
    assert.equal((await entry(email))?.lockedUntil, null);
  });

  test("requests refused without checking a password aren't counted", async () => {
    const email = await person();
    const refused = [
      await post({ email }),
      await post({ email, password: 12345 }),
      await post({ email: ` ${email}`, password: WRONG }), // not a valid address
      await post({ email, password: "x".repeat(129) }),
      await post({ email, password: WRONG }, { headers: { origin: "https://evil.example", cookie: "a=b" } }),
    ];
    assert.ok(refused.every((r) => r.status === 400 || r.status === 403), String(refused.map((r) => r.status)));
    assert.equal(await entry(email), null);
  });

  test("other ways of writing the request reach the same limits", async () => {
    const email = nobody();
    const ip = newIp();
    const statuses = [];
    for (const urlPath of ["/sign-in/email", "/sign-in/email/", "/sign-in/email?x=1", "/sign-in//email", "/sign-in/%65mail", "/sign-in/./email", "/Sign-In/Email", "/sign-in/email#a"]) {
      statuses.push((await post({ email: nobody(), password: WRONG }, { ip, urlPath })).status);
    }
    assert.ok(statuses.filter((status) => status === 401).length <= 5, String(statuses));
    for (let i = 0; i < 4; i++) {
      await post(new URLSearchParams({ email, password: WRONG }).toString(), {
        headers: { "content-type": "application/x-www-form-urlencoded" },
      });
    }
    assert.equal((await signIn(email)).by, "account", "form posts count too");
  });
});

describe("both limits", () => {
  test("the per-IP limit alone: 5, then refused until exactly a minute after the last one", async () => {
    const clock = stopClock();
    const ip = newIp();
    for (let i = 0; i < 5; i++) {
      clock.set(i * SECOND);
      assert.equal((await signIn(nobody(), WRONG, ip)).status, 401);
    }
    clock.set(30 * SECOND);
    const refused = await signIn(nobody(), WRONG, ip);
    assert.equal(refused.by, "connection");
    assert.equal(refused.retryAfter, 34);
    assert.deepEqual(refused.json?.limits, { connection: 34 });
    clock.set(64 * SECOND - 1);
    assert.equal((await signIn(nobody(), WRONG, ip)).by, "connection", "refusals don't extend it, nor end it early");
    clock.set(64 * SECOND);
    assert.equal((await signIn(nobody(), WRONG, ip)).status, 401);
  });

  test("attempts refused for the connection don't count against the account", async () => {
    const ip = newIp();
    for (let i = 0; i < 5; i++) await signIn(nobody(), WRONG, ip);
    const email = nobody();
    for (let i = 0; i < 6; i++) assert.equal((await signIn(email, WRONG, ip)).by, "connection");
    assert.equal(await entry(email), null);
    assert.equal((await signIn(email)).status, 401, "from another address it's checked");
  });

  test("together: every refusal names both waits, so nobody is told to try again too early", async () => {
    const email = await person();
    const clock = stopClock();
    const ip = newIp();
    for (let i = 0; i < 4; i++) await signIn(email, WRONG, ip);
    clock.set(10 * SECOND);
    // The 5th from this address: refused for the account, and now the address
    // has to wait too, 10 seconds longer.
    const fifth = await signIn(email, RIGHT, ip);
    assert.equal(fifth.by, "account");
    assert.deepEqual(fifth.json?.limits, { account: 50, connection: 60 });
    assert.equal(fifth.retryAfter, 60, "the longer of the two");
    clock.set(20 * SECOND);
    const sixth = await signIn(email, RIGHT, ip);
    assert.deepEqual(sixth.json?.limits, { account: 40, connection: 50 });
    clock.set(69 * SECOND);
    assert.deepEqual((await signIn(email, RIGHT, ip)).json?.limits, { connection: 1 });
    clock.set(70 * SECOND);
    assert.equal((await signIn(email, RIGHT, ip)).status, 200);
  });

  test("together, when the account's wait is the longer one", async () => {
    const email = nobody();
    const clock = stopClock();
    for (let i = 0; i < 4; i++) await signIn(email);
    clock.set(MINUTE);
    await signIn(email); // the 5th: 5 minutes
    const ip = newIp();
    for (let i = 0; i < 5; i++) await signIn(nobody(), WRONG, ip);
    const refused = await signIn(email, WRONG, ip);
    assert.deepEqual(refused.json?.limits, { account: 300, connection: 60 });
    assert.equal(refused.retryAfter, 300);
  });
});

describe("many requests at once", () => {
  test("one address, many accounts: exactly 5 are checked, also when a new minute starts", async () => {
    const clock = stopClock();
    for (let round = 0; round < 4; round++) {
      const ip = newIp();
      for (const minute of [0, 1]) {
        clock.set((round * 2 + minute) * MINUTE);
        const answers = await Promise.all(Array.from({ length: 30 }, () => signIn(nobody(), WRONG, ip)));
        assert.deepEqual(tally(answers.map((a) => a.status)), { 401: 5, 429: 25 }, `round ${round}, minute ${minute}`);
      }
      assert.equal(await ipCount(ip), 5);
    }
  });

  test("one account, many addresses: exactly 4 are checked, then 1 each time a wait ends", async () => {
    for (const email of [nobody(), await person(), nobody()]) {
      const clock = stopClock();
      let now = 0;
      for (const [checked, minutes] of [[4, 1], [1, 5], [1, 15], [1, 30], [1, 30]]) {
        clock.set(now);
        const answers = await Promise.all(Array.from({ length: 30 }, () => signIn(email)));
        assert.deepEqual(tally(answers.map((a) => a.status)), { 401: checked, 429: 30 - checked });
        now += minutes * MINUTE;
      }
      assert.equal((await entry(email))?.failures, 8);
      mock.timers.reset();
    }
  });

  test("one account from one address: neither limit lets more through", async () => {
    const email = await person();
    const ip = newIp();
    const answers = await Promise.all(Array.from({ length: 30 }, () => signIn(email, WRONG, ip)));
    assert.deepEqual(tally(answers.map((a) => a.by ?? a.status)), { 401: 4, account: 1, connection: 25 });
  });

  test("the reported wait is never longer than the real one", async () => {
    // With the real clock: requests that waited for each other's turn.
    for (let round = 0; round < 8; round++) {
      const email = nobody();
      const answers = await Promise.all(Array.from({ length: 30 }, () => signIn(email)));
      const longest = Math.max(...answers.map((a) => a.retryAfter || 0));
      assert.ok(longest <= 60, `${longest} seconds`);
    }
  });

  test("the count being cleared at the same moment never causes an error", async () => {
    const email = nobody();
    let stop = false;
    const clearing = (async () => {
      while (!stop) await throttle.clearSignInFailures(email);
    })();
    try {
      for (let i = 0; i < 100; i++) {
        await Promise.all(Array.from({ length: 6 }, () => throttle.startSignInAttempt(email)));
      }
    } finally {
      stop = true;
      await clearing;
    }
  });
});

describe("accounts and addresses without one", () => {
  test("get identical answers, headers included, through every stage of both limits", async () => {
    const clock = stopClock();
    const story = async (email: string, offset: number) => {
      const seen = [];
      const ip = newIp();
      const steps = [0, 0, 0, 0, 0, 0, 30, 60, 65, 125, 130, 400, 430, 500];
      for (const [i, second] of steps.entries()) {
        clock.set(offset + second * SECOND);
        const answer = await signIn(email, WRONG, i < 8 ? ip : newIp());
        const headers = [...answer.headers].filter(([name]) => name !== "date");
        seen.push({ status: answer.status, text: answer.text, headers });
      }
      return seen;
    };
    const known = await story(await person(), 0);
    const unknown = await story(nobody(), HOUR);
    assert.deepEqual(unknown, known);
    assert.ok(known.some((a) => a.text.includes("account")) && known.some((a) => a.status === 401));
  });
});

describe("cleaning up", () => {
  test("removes counts only once they no longer matter, and never a current wait", async () => {
    const email = nobody();
    const clock = stopClock();
    for (let i = 0; i < 4; i++) await signIn(email);
    const start = Date.now();
    clock.set(30 * SECOND);
    await removeExpiredRecords(new Date());
    assert.equal((await signIn(email)).by, "account", "cleaning up doesn't end a wait");
    await removeExpiredRecords(new Date(start + 24 * HOUR));
    assert.ok(await entry(email), "kept for as long as it could count");
    await removeExpiredRecords(new Date(start + 24 * HOUR + 30 * MINUTE + 1));
    assert.equal(await entry(email), null);
  });

  test("happens by itself when the sign-in system is used", async () => {
    const clock = stopClock();
    clock.set(400 * 24 * HOUR); // past any earlier run
    const old = { key: "f".repeat(64), failures: 7, lastAttemptAt: new Date(Date.now() - 25 * HOUR), lockedUntil: null };
    await prisma.signInThrottle.create({ data: old });
    await signIn(nobody());
    for (let i = 0; i < 50 && (await prisma.signInThrottle.count({ where: { key: old.key } })); i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(await prisma.signInThrottle.count({ where: { key: old.key } }), 0);
  });
});
