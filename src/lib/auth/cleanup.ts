// Removes sign-in records that no longer do anything:
// - RateLimit: per-IP counts older than the longest rate-limit window. (Better
//   Auth only removes these when an address comes back after its window, so
//   addresses that never return would otherwise stay.)
// - SignInThrottle: per-account counts more than a day old, which would start
//   from zero anyway, and whose wait (at most 30 minutes) is over.
// - Verification: password-reset tokens that have expired.
// - PendingRegistration: registrations not finished within 7 days. Not
//   connected to accounts: finishing one deletes it and creates the account.
// - RegistrationEmail: the count of emails sent, after 24 hours.
// - Session: sessions that have expired. They hold IP addresses and browser
//   details, which shouldn't be kept longer than needed.
//
// Runs in the background, at most once a minute, when /api/auth is used.

import "server-only";

import prisma from "@/lib/prisma";
import { logServerError } from "@/lib/serverErrors";
import { LONGEST_RATE_LIMIT_WINDOW_MS } from "./auth";
import { LINK_MS } from "./registration";
import { FORGET_AFTER_MS, MAX_WAIT_MINUTES } from "./throttlePolicy";

export async function removeExpiredRecords(now = new Date()) {
  const [rateLimits, signInThrottles, verifications, registrations, registrationEmails, sessions] = await prisma.$transaction([
    prisma.rateLimit.deleteMany({
      where: { lastRequest: { lt: BigInt(now.getTime() - LONGEST_RATE_LIMIT_WINDOW_MS) } },
    }),
    prisma.signInThrottle.deleteMany({
      where: { lastAttemptAt: { lt: new Date(now.getTime() - FORGET_AFTER_MS - MAX_WAIT_MINUTES * 60_000) } },
    }),
    prisma.verification.deleteMany({ where: { expiresAt: { lt: now } } }),
    prisma.pendingRegistration.deleteMany({ where: { expiresAt: { lte: now } } }),
    prisma.registrationEmail.deleteMany({ where: { sentAt: { lte: new Date(now.getTime() - LINK_MS) } } }),
    prisma.session.deleteMany({ where: { expiresAt: { lt: now } } }),
  ]);
  return {
    rateLimits: rateLimits.count,
    signInThrottles: signInThrottles.count,
    verifications: verifications.count,
    registrations: registrations.count,
    registrationEmails: registrationEmails.count,
    sessions: sessions.count,
  };
}

let lastRun = 0;

export function scheduleCleanup(now = Date.now()) {
  if (now - lastRun < 60_000) return;
  lastRun = now;
  removeExpiredRecords(new Date(now)).catch((error) => {
    logServerError(error, { where: "auth/cleanup", doing: "removing expired sign-in records" });
  });
}
