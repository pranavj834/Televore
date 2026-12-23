// Limits unsuccessful sign-ins to each email address, from whatever IP
// addresses they come. Works alongside Better Auth's per-IP limits, which stop
// one address from guessing quickly but not many addresses guessing together.
//
// - After 4 unsuccessful attempts, the next one has to wait 1 minute; after
//   that, each further one adds a longer wait: 5, 15, then 30 minutes. Waits
//   never get longer than 30 minutes, so an account is never locked for good.
// - While waiting, attempts are refused without checking the password, and
//   they don't count or make the wait longer.
// - The count starts again after a successful sign-in, a password reset, or a
//   day without unsuccessful attempts.
// - Email addresses without an account are treated exactly the same, so the
//   waits don't reveal who has one. Resetting the password always stays
//   available, and ends the wait.
// - Old entries are removed by cleanup.ts.

import "server-only";

import { createHmac } from "node:crypto";
import prisma from "@/lib/prisma";
import { FORGET_AFTER_MS, waitAfter } from "./throttlePolicy";

// A keyed hash of the email, so the table holds no email addresses. Keyed with
// the app's secret, so it can't be matched against a list of known emails.
// Wrong passwords when changing it are counted separately, so that strangers
// trying to sign in can't keep the owner from changing their password.
export type Guessing = "sign-in" | "change-password";

export function throttleKey(email: string, what: Guessing | "registration" = "sign-in"): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET is not set.");
  return createHmac("sha256", secret).update(`${what}:${email.trim().toLowerCase()}`).digest("hex");
}

export type Attempt = { allowed: true } | { allowed: false; retryAfterSeconds: number };

// Called before the password is checked. Each attempt is counted as
// unsuccessful in advance, and the count is cleared if it succeeds. Counting
// first means that many attempts sent at the same moment can't all slip
// through before the first ones are counted: the row is locked while each
// attempt is counted, so they're handled one at a time.
export async function startSignInAttempt(email: string, what: Guessing = "sign-in"): Promise<Attempt> {
  const key = throttleKey(email, what);
  return prisma.$transaction(async (tx) => {
    // Creates the row or, if there is one, locks it (by "updating" it to what
    // it already is). One statement, so the row can't be deleted in between by
    // a successful sign-in at the same moment.
    const [row] = await tx.$queryRaw<{ failures: number; lastAttemptAt: Date; lockedUntil: Date | null }[]>`
      INSERT INTO "SignInThrottle" ("key", "failures", "lastAttemptAt") VALUES (${key}, 0, ${new Date()})
      ON CONFLICT ("key") DO UPDATE SET "key" = EXCLUDED."key"
      RETURNING "failures", "lastAttemptAt", "lockedUntil"`;
    // Only now: this attempt may have waited for its turn, and an earlier time
    // would make the wait look longer than it is.
    const now = new Date();

    if (row.lockedUntil && row.lockedUntil > now) {
      // Still waiting: refused, and nothing changes.
      return { allowed: false as const, retryAfterSeconds: Math.ceil((row.lockedUntil.getTime() - now.getTime()) / 1000) };
    }
    const forgotten = now.getTime() - row.lastAttemptAt.getTime() >= FORGET_AFTER_MS;
    const failures = (forgotten ? 0 : row.failures) + 1;
    const wait = waitAfter(failures);
    await tx.signInThrottle.update({
      where: { key },
      data: { failures, lastAttemptAt: now, lockedUntil: wait ? new Date(now.getTime() + wait) : null },
    });
    return { allowed: true as const };
  });
}

// Seconds until this account can be tried again, or 0. Changes nothing.
export async function accountWaitSeconds(email: string): Promise<number> {
  const row = await prisma.signInThrottle.findUnique({ where: { key: throttleKey(email) } });
  return row?.lockedUntil ? Math.max(0, Math.ceil((row.lockedUntil.getTime() - Date.now()) / 1000)) : 0;
}

// After the right password, or a password reset.
export async function clearSignInFailures(email: string, what: Guessing = "sign-in"): Promise<void> {
  await prisma.signInThrottle.deleteMany({ where: { key: throttleKey(email, what) } });
}

