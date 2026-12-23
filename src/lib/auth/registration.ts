// Creating an account, email address first:
//
// 1. Someone enters their email address (/registration/start). We remember it
//    as a PendingRegistration and send a link. There's no account yet, no
//    username is taken and there's no password.
// 2. The link opens /sign-up/finish. Opening it changes nothing, so email
//    scanners that follow links can't use it up.
// 3. They choose a username and password (/registration/finish). In one
//    transaction, the registration is deleted and the account created, with
//    its email address already confirmed. handler.ts then signs them in.
//
// - The answer to step 1 never shows whether an address has an account. Its
//   owner hears about it by email instead.
// - Each email has its own link, which works for 24 hours. A stranger asking
//   for someone's address can't stop that person's links from working.
// - At most 3 emails in any 24 hours go to one address, whoever asks. When
//   that's reached, those 3 links are the ones that still work.
// - A registration ends 7 days after it began. Its links end with it.
//
// A Better Auth plugin, so that its rate limits, origin checks, password
// hashing and leaked-password check apply. The accounts are written with
// Prisma, in the form Better Auth documents for "credential" accounts.

import "server-only";

import { createHash, randomBytes } from "node:crypto";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { deliver } from "@/lib/email/deliver";
import { existingAccountMessage, finishRegistrationMessage } from "@/lib/email/messages";
import prisma from "@/lib/prisma";
import { badRequest, checkUsername, lostUsernameRace, USERNAME_TAKEN } from "./checks";
import { newPasswordProblem, PASSWORD_MAX, PASSWORD_MIN, safeReturnPath, withReturn } from "./rules";
import { throttleKey } from "./signInThrottle";

const HOUR_MS = 3_600_000;
export const LINK_MS = 24 * HOUR_MS;
export const REGISTRATION_MS = 7 * LINK_MS;
export const EMAILS_PER_DAY = 3;

export const START_PATH = "/registration/start";
export const FINISH_PATH = "/registration/finish";

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const recipientKey = (email: string) => throttleKey(email, "registration");

// Requests about the same address are handled one at a time, until the end of
// the transaction. Otherwise many at once could get past the email limit, or
// a registration could begin while its account is being created.
const oneAtATime = (tx: Prisma.TransactionClient, email: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${recipientKey(email)}, 0))`;

type Prepared = { emailId: string; token: string | null; expiresAt: Date };

// Records the email about to be sent, or returns null if there have been enough.
function prepareEmail(email: string): Promise<Prepared | null> {
  return prisma.$transaction(async (tx) => {
    await oneAtATime(tx, email);
    const now = new Date(); // only now: this request may have waited for its turn
    const recipient = recipientKey(email);
    const sentToday = await tx.registrationEmail.count({
      where: { recipient, sentAt: { gt: new Date(now.getTime() - LINK_MS) } },
    });
    if (sentToday >= EMAILS_PER_DAY) return null;

    if (await tx.user.findUnique({ where: { email }, select: { id: true } })) {
      const { id, expiresAt } = await tx.registrationEmail.create({ data: { recipient, sentAt: now, expiresAt: now } });
      return { emailId: id, token: null, expiresAt };
    }

    // One that has ended, but hasn't been cleaned up yet, makes way for a new one.
    await tx.pendingRegistration.deleteMany({ where: { email, expiresAt: { lte: now } } });
    const registration = await tx.pendingRegistration.upsert({
      where: { email },
      create: { email, createdAt: now, expiresAt: new Date(now.getTime() + REGISTRATION_MS) },
      update: {}, // asking again doesn't make it last longer
    });
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Math.min(now.getTime() + LINK_MS, registration.expiresAt.getTime()));
    const { id } = await tx.registrationEmail.create({
      data: { recipient, sentAt: now, expiresAt, tokenHash: hashToken(token), registrationId: registration.id },
    });
    return { emailId: id, token, expiresAt };
  });
}

// The registration a link belongs to, if it can still be used.
async function findByToken(db: Prisma.TransactionClient, token: string) {
  if (!token || token.length > 200) return null;
  const now = new Date();
  const link = await db.registrationEmail.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { expiresAt: true, registration: true },
  });
  return link?.registration && link.expiresAt > now && link.registration.expiresAt > now ? link.registration : null;
}

// For the page the link opens: the address being registered, or null if the
// link doesn't work (anymore). Changes nothing.
export async function emailForLink(token: string): Promise<string | null> {
  return (await findByToken(prisma, token))?.email ?? null;
}

const linkRefused = () =>
  badRequest("REGISTRATION_LINK_INVALID", "This link doesn’t work anymore. Please ask for a new one.");

type NewAccount = { userId: string; accountId: string; token: string; username: string; passwordHash: string };

// Uses the link up and creates the account: both, or neither.
async function createAccount({ userId, accountId, token, username, passwordHash }: NewAccount): Promise<string> {
  const known = await findByToken(prisma, token);
  if (!known) throw linkRefused();
  try {
    return await prisma.$transaction(async (tx) => {
      await oneAtATime(tx, known.email);
      // Looked up again: the same link, or another one for this address, may
      // have been used while this request waited for its turn.
      const registration = await findByToken(tx, token);
      if (!registration) throw linkRefused();
      const { id, email } = registration;
      await tx.registrationEmail.updateMany({ where: { registrationId: id }, data: { tokenHash: null } });
      await tx.pendingRegistration.delete({ where: { id } });
      if (await tx.user.findUnique({ where: { email }, select: { id: true } })) throw linkRefused();
      const now = new Date();
      await tx.user.create({
        data: {
          id: userId,
          email,
          emailVerified: true, // the link was only ever sent to this address
          username: username.toLowerCase(),
          displayUsername: username,
          displayName: username, // can be changed in the settings
          createdAt: now,
          accounts: { create: { id: accountId, providerId: "credential", accountId: userId, password: passwordHash } },
        },
      });
      return email;
    });
  } catch (error) {
    if (lostUsernameRace(error)) throw APIError.from("BAD_REQUEST", USERNAME_TAKEN);
    throw error;
  }
}

// Better Auth only checks where a request comes from if it has cookies. These
// work without any, and finishing signs in: another site must not be able to
// do that in someone's browser. (Browsers always send the origin.)
function refuseOtherSites(ctx: { headers?: Headers; context: { isTrustedOrigin: (url: string) => boolean } }) {
  const origin = ctx.headers?.get("origin");
  if ((origin && !ctx.context.isTrustedOrigin(origin)) || (!origin && ctx.headers?.get("sec-fetch-site") === "cross-site")) {
    throw APIError.from("FORBIDDEN", { code: "INVALID_ORIGIN", message: "Invalid origin" });
  }
}

export function registration(): BetterAuthPlugin {
  return {
    id: "afterwatch-registration",
    endpoints: {
      startRegistration: createAuthEndpoint(
        START_PATH,
        { method: "POST", body: z.object({ email: z.email().max(254), next: z.string().optional() }) },
        async (ctx) => {
          refuseOtherSites(ctx);
          const base = new URL(ctx.context.baseURL).origin;
          const email = ctx.body.email.toLowerCase();
          const next = safeReturnPath(ctx.body.next);
          const prepared = await prepareEmail(email);
          if (prepared) {
            const { emailId, token, expiresAt } = prepared;
            const sent = await deliver(
              token
                ? finishRegistrationMessage(
                    email,
                    base + withReturn("/sign-up/finish", next, { token }),
                    Math.round((expiresAt.getTime() - Date.now()) / HOUR_MS),
                  )
                : existingAccountMessage(email, base + withReturn("/sign-in", next), base + withReturn("/forgot-password", next)),
            );
            // An email that couldn't be sent doesn't count towards the limit.
            if (!sent) await prisma.registrationEmail.deleteMany({ where: { id: emailId } });
          }
          return ctx.json({ status: true }); // the same in every case
        },
      ),

      finishRegistration: createAuthEndpoint(
        FINISH_PATH,
        { method: "POST", body: z.object({ token: z.string(), username: z.unknown().optional(), password: z.string() }) },
        async (ctx) => {
          refuseOtherSites(ctx);
          const { token, password } = ctx.body;
          // First, so that nobody without a link can use the rest.
          if (!(await emailForLink(token))) throw linkRefused();
          const username = checkUsername(ctx.body.username);
          if (await prisma.user.findUnique({ where: { username: username.toLowerCase() }, select: { id: true } })) {
            throw APIError.from("BAD_REQUEST", USERNAME_TAKEN);
          }
          if (password.length < PASSWORD_MIN) throw badRequest("PASSWORD_TOO_SHORT", newPasswordProblem(password)!);
          if (password.length > PASSWORD_MAX) throw badRequest("PASSWORD_TOO_LONG", newPasswordProblem(password)!);
          // Also refuses leaked passwords (see the plugins in auth.ts).
          const passwordHash = await ctx.context.password.hash(password);

          const newId = (model: "user" | "account") => {
            const id = ctx.context.generateId({ model });
            if (!id) throw new Error("Better Auth didn't generate an ID");
            return id;
          };
          const email = await createAccount({
            userId: newId("user"),
            accountId: newId("account"),
            token,
            username,
            passwordHash,
          });
          return ctx.json({ email });
        },
      ),
    },
  };
}
