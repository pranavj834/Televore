// Afterwatch's sign-in system, built on Better Auth. Everything is stored in our
// own PostgreSQL database through Prisma: users, sessions, password hashes,
// verification tokens and rate-limit counters.
//
// Server only: it holds the secret that signs session cookies and tokens.

import "server-only";

import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { haveIBeenPwned, username } from "better-auth/plugins";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { existingAccountMessage, resetPasswordMessage, verifyEmailMessage } from "@/lib/email/messages";
import { sendEmail, type EmailMessage } from "@/lib/email/send";
import { logServerError, logServerWarning } from "@/lib/serverErrors";
import { passwordCheckTimeLimit } from "./passwordCheck";
import { clearSignInFailures, startSignInAttempt } from "./signInThrottle";
import { lockedMessage, wrongPasswordsMessage } from "./throttlePolicy";
import {
  DISPLAY_NAME_MESSAGES,
  displayNameProblem,
  normalizeDisplayName,
  PASSWORD_MAX,
  PASSWORD_MIN,
  safeReturnPath,
  USERNAME_MAX,
  USERNAME_MESSAGES,
  USERNAME_MIN,
  usernameProblem,
  withReturn,
} from "./rules";

const baseURL = process.env.BETTER_AUTH_URL;
if (!baseURL) {
  throw new Error("BETTER_AUTH_URL is not set. Add it to .env (see .env.example).");
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Where to find each visitor's real IP address, for the per-IP rate limits.
// REQUIRED before public deployment; see docs/deployment.md. Without it, a
// visitor can make up their own address in an X-Forwarded-For header and
// avoid the limits.
const listFromEnv = (value: string | undefined) => {
  const items = value?.split(",").map((item) => item.trim()).filter(Boolean);
  return items && items.length > 0 ? items : undefined;
};
const ipAddressHeaders = listFromEnv(process.env.AUTH_IP_ADDRESS_HEADERS);
const trustedProxies = listFromEnv(process.env.AUTH_TRUSTED_PROXIES);
if (process.env.NODE_ENV === "production" && !ipAddressHeaders && !trustedProxies) {
  logServerWarning(
    "AUTH_IP_ADDRESS_HEADERS or AUTH_TRUSTED_PROXIES is not set, so per-IP rate limits can be avoided. " +
      "This must be set before public deployment (see docs/deployment.md).",
    { where: "auth/config" },
  );
}
if (process.env.NODE_ENV === "production" && !/^https:|^http:\/\/localhost([:/]|$)/.test(baseURL)) {
  logServerWarning(
    "BETTER_AUTH_URL doesn't start with https://, so session cookies can be sent over unprotected connections.",
    { where: "auth/config" },
  );
}

// Per-IP rate limits, in seconds. After the limit, requests wait until the
// window has passed since the last attempt.
const DEFAULT_RATE_LIMIT = { window: MINUTE, max: 100 };
export const SIGN_IN_LIMIT = { window: MINUTE, max: 5 };
const RATE_LIMIT_RULES = {
  "/sign-in/email": SIGN_IN_LIMIT,
  "/sign-up/email": { window: 10 * MINUTE, max: 5 },
  "/request-password-reset": { window: 15 * MINUTE, max: 3 },
  "/send-verification-email": { window: 15 * MINUTE, max: 3 },
  "/reset-password": { window: 15 * MINUTE, max: 5 },
  "/reset-password/*": { window: 15 * MINUTE, max: 5 },
  "/verify-email": { window: 10 * MINUTE, max: 10 },
  "/change-password": { window: 10 * MINUTE, max: 5 },
  "/update-user": { window: MINUTE, max: 10 },
  "/is-username-available": { window: MINUTE, max: 30 },
};
// A rate-limit record older than the longest window no longer limits anything.
export const LONGEST_RATE_LIMIT_WINDOW_MS =
  Math.max(DEFAULT_RATE_LIMIT.window, ...Object.values(RATE_LIMIT_RULES).map((rule) => rule.window)) * 1000;

// --- Rules Better Auth doesn't have built in, applied before it handles a request.

type Body = Record<string, unknown>;
type HookContext = Parameters<typeof getSessionFromCtx>[0];

const badRequest = (code: string, message: string) => APIError.from("BAD_REQUEST", { code, message });

function checkUsername(typed: unknown): string {
  if (typeof typed !== "string" || typed.trim() === "") {
    throw badRequest("USERNAME_REQUIRED", "Please choose a username.");
  }
  const value = typed.trim();
  const problem = usernameProblem(value);
  if (problem) throw badRequest(`USERNAME_${problem.toUpperCase()}`, USERNAME_MESSAGES[problem]);
  return value;
}

function checkDisplayName(name: unknown): string {
  if (typeof name !== "string") throw badRequest("DISPLAY_NAME_EMPTY", DISPLAY_NAME_MESSAGES.empty);
  const problem = displayNameProblem(name);
  if (problem) throw badRequest(`DISPLAY_NAME_${problem.toUpperCase()}`, DISPLAY_NAME_MESSAGES[problem]);
  return normalizeDisplayName(name);
}

// The username is required, and stored twice: lowercase in "username" (for
// uniqueness and addresses) and as typed in "displayUsername". The display
// name starts as the username unless one is given.
function prepareSignUp(body: Body) {
  const typed = checkUsername(body.displayUsername ?? body.username);
  body.username = typed; // the username plugin stores it in lowercase
  body.displayUsername = typed;
  body.name =
    typeof body.name === "string" && body.name.trim() !== "" ? checkDisplayName(body.name) : typed;
  delete body.image; // profile pictures aren't supported yet
}

function prepareUserUpdate(body: Body) {
  if ("image" in body) {
    throw badRequest("PROFILE_PICTURE_NOT_SUPPORTED", "Profile pictures can’t be changed yet.");
  }
  if ("name" in body) body.name = checkDisplayName(body.name);
  if ("username" in body || "displayUsername" in body) {
    const { username: plain, displayUsername: typed } = body;
    if (typeof plain === "string" && typeof typed === "string" && plain.toLowerCase() !== typed.toLowerCase()) {
      throw badRequest("USERNAME_MISMATCH", "The username and its display form must match.");
    }
    const value = checkUsername(typed ?? plain);
    body.username = value;
    body.displayUsername = value;
  }
}

const mustWait = (code: string, message: string, seconds: number) =>
  new APIError("TOO_MANY_REQUESTS", { code, message, retryAfter: seconds }, { "X-Retry-After": String(seconds) });

// Better Auth checks the current password too, but without counting wrong
// ones. Someone at a computer left signed in could then try as many as they
// like by changing their IP address, so wrong ones are counted per account,
// like sign-ins. Checking it here also means that a problem with the new
// password doesn't count, and is only looked at after the current one.
async function checkPasswordChange(ctx: HookContext, body: Body) {
  body.revokeOtherSessions = true; // always signs out the other devices
  const { currentPassword, newPassword } = body;
  if (typeof currentPassword !== "string" || typeof newPassword !== "string") return; // refused by Better Auth
  if (newPassword.length < PASSWORD_MIN || newPassword.length > PASSWORD_MAX) return; // the same
  const session = await getSessionFromCtx(ctx);
  if (!session) return; // the same
  const { id, email } = session.user;

  const attempt = await startSignInAttempt(email, "change-password");
  if (!attempt.allowed) {
    const seconds = attempt.retryAfterSeconds;
    throw mustWait("TOO_MANY_WRONG_PASSWORDS", wrongPasswordsMessage(seconds), seconds);
  }
  const account = await ctx.context.internalAdapter.findCredentialAccount(id);
  const right =
    currentPassword.length <= PASSWORD_MAX &&
    !!account?.password &&
    (await ctx.context.password.verify({ hash: account.password, password: currentPassword }));
  if (!right) throw badRequest("INVALID_PASSWORD", "Invalid password");
  await clearSignInFailures(email, "change-password");
  if (currentPassword === newPassword) {
    throw badRequest("PASSWORD_UNCHANGED", "That’s already your password. Please choose a different one.");
  }
}

// --- Emails

// Our forms ask for these emails with the sign-in page as the address to
// return to, itself with ?next= for the page to go on to. Better Auth refuses
// other sites there, and passes it on as callbackURL in `url`. Only that
// page is taken from it, and checked again.
export function destinationIn(url: string): string {
  const callback = new URL(url).searchParams.get("callbackURL");
  if (!callback || !URL.canParse(callback, baseURL)) return "/";
  return safeReturnPath(new URL(callback, baseURL).searchParams.get("next"));
}

const verifyEmailLink = (token: string, next: string) =>
  `${baseURL}/api/auth/verify-email?token=${encodeURIComponent(token)}&callbackURL=${encodeURIComponent(withReturn("/sign-in", next, { verified: "1" }))}`;
// Links to our own page rather than Better Auth's, so the token is never part
// of a request path (which could end up in logs or rate-limit records).
const resetPasswordLink = (token: string, next: string) => baseURL + withReturn("/reset-password", next, { token });

// Failing to send an email is logged, but the answer stays the same: only
// addresses with an account get emails, so an error would reveal who has one.
async function deliver(message: EmailMessage) {
  try {
    await sendEmail(message);
  } catch (error) {
    logServerError(error, { where: "auth/email", doing: `sending a "${message.kind}" email` });
  }
}

// --- Passwords that change while they're being used
//
// Checking a password takes a moment. If it's replaced in that moment, someone
// with the old one mustn't end up signed in, or replace it once more. Better
// Auth ends the sessions that exist when the password is replaced; these make
// sure about those started, and changes begun, just before.

// After a sign-in: is it still the right password? (Any sign-in that this
// misses had its session before the change, so it was ended by it.)
async function stillRightPassword(ctx: HookContext, userId: string, password: unknown): Promise<boolean> {
  const account = await ctx.context.internalAdapter.findCredentialAccount(userId);
  return (
    typeof password === "string" &&
    !!account?.password &&
    (await ctx.context.password.verify({ hash: account.password, password }))
  );
}

export const auth = betterAuth({
  appName: "Afterwatch",
  baseURL,
  secret: process.env.BETTER_AUTH_SECRET,
  // Requests that change something must come from these origins, which stops
  // other sites from sending them with a visitor's cookies.
  trustedOrigins: [baseURL],

  database: prismaAdapter(prisma, { provider: "postgresql", transaction: true }),

  user: {
    fields: { name: "displayName", image: "avatarUrl" },
  },

  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    autoSignIn: false, // people sign in after confirming their email
    minPasswordLength: PASSWORD_MIN,
    maxPasswordLength: PASSWORD_MAX,
    resetPasswordTokenExpiresIn: HOUR,
    revokeSessionsOnPasswordReset: true, // a reset signs out every device
    async sendResetPassword({ user, url, token }) {
      await deliver(resetPasswordMessage(user.email, resetPasswordLink(token, destinationIn(url))));
    },
    // A reset also ends any wait after unsuccessful sign-ins, and stops other
    // reset links sent earlier from working (they hold the user's ID).
    async onPasswordReset({ user }) {
      await prisma.session.deleteMany({ where: { userId: user.id } }); // any started meanwhile
      await prisma.verification.deleteMany({ where: { value: user.id } });
      await clearSignInFailures(user.email);
      await clearSignInFailures(user.email, "change-password");
    },
    async onExistingUserSignUp({ user }) {
      await deliver(existingAccountMessage(user.email, `${baseURL}/sign-in`, `${baseURL}/forgot-password`));
    },
  },

  emailVerification: {
    sendOnSignUp: true,
    // Signing in before confirming sends a fresh link (only after the right
    // password, so strangers can't use it to send emails).
    sendOnSignIn: true,
    // Opening the link confirms the email but doesn't sign in, so a forwarded
    // or intercepted link can't be used to get into the account.
    autoSignInAfterVerification: false,
    expiresIn: DAY,
    async sendVerificationEmail({ user, url, token }) {
      await deliver(verifyEmailMessage(user.email, verifyEmailLink(token, destinationIn(url))));
    },
  },

  session: {
    expiresIn: 30 * DAY,
    updateAge: DAY, // once a day of use, the 30 days start again
  },

  databaseHooks: {
    account: {
      update: {
        // Just before a new password is saved. Checking it takes up to a few
        // seconds; if this session was ended meanwhile (by a reset, a change
        // or "sign out of all devices"), it can't change the password anymore.
        async before(_account, ctx) {
          if (ctx?.path !== "/change-password") return;
          const token = ctx.context.session?.session.token;
          const session = token ? await prisma.session.findUnique({ where: { token }, select: { id: true } }) : null;
          if (!session) throw APIError.from("UNAUTHORIZED", { code: "SESSION_ENDED", message: "Your session has ended." });
        },
      },
    },
  },

  // Password-reset tokens are stored as hashes, so a copy of the database
  // can't be used to reset anyone's password.
  verification: { storeIdentifier: "hashed" },

  rateLimit: {
    enabled: true, // also in development, so it can be tested
    storage: "database",
    window: DEFAULT_RATE_LIMIT.window,
    max: DEFAULT_RATE_LIMIT.max,
    customRules: RATE_LIMIT_RULES,
  },

  // Email and password only, for now; signing in with the username isn't offered.
  // Nor is checking a password by itself, which would allow uncounted guesses.
  disabledPaths: ["/sign-in/username", "/verify-password"],

  advanced: {
    cookiePrefix: "afterwatch",
    ipAddress: {
      ...(ipAddressHeaders && { ipAddressHeaders }),
      ...(trustedProxies && { trustedProxies }),
    },
    // Better Auth turns these protections off by itself when NODE_ENV is
    // "test" or TEST is set. Keep them on everywhere, so that a stray setting
    // can never disable them (and so the tests check the real behaviour).
    disableOriginCheck: false,
    disableCSRFCheck: false,
  },

  telemetry: { enabled: false },

  // Better Auth's own messages go through our log, with private details removed.
  logger: {
    level: "warn",
    log(level, message, ...args) {
      // Real failures come with an error object. Without one, it's a request
      // that was refused as it should be (such as one from another site):
      // worth a warning, not an error with a reference code.
      const error = args.find((arg) => arg instanceof Error);
      if (level === "error" && error) logServerError(error, { where: "better-auth", note: message });
      else logServerWarning(message, { where: "better-auth", level });
    },
  },

  // Unexpected errors (such as the database being unreachable) are passed on to
  // our route handler, which logs them and answers like the rest of the app.
  // Otherwise Better Auth would print them to the console as they are.
  onAPIError: { throw: true },

  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/sign-out") {
        // Better Auth ignores it if the session can't be deleted, and says
        // that signing out worked. Deleting it here fails out loud instead.
        const token = await ctx.getSignedCookie(ctx.context.authCookies.sessionToken.name, ctx.context.secret);
        if (token) await prisma.session.deleteMany({ where: { token } });
        return;
      }
      const body = ctx.body as Body | undefined;
      if (!body || typeof body !== "object") return;
      if (ctx.path === "/sign-up/email") prepareSignUp(body);
      else if (ctx.path === "/update-user") prepareUserUpdate(body);
      else if (ctx.path === "/change-password") await checkPasswordChange(ctx, body);
      else if (ctx.path === "/sign-in/email" && typeof body.email === "string") {
        // Refused by Better Auth anyway, without checking a password, so it
        // mustn't count as an unsuccessful attempt.
        if (typeof body.password !== "string") return;
        if (!z.email().safeParse(body.email).success) throw badRequest("INVALID_EMAIL", "Invalid email");
        if (body.password.length > PASSWORD_MAX) throw badRequest("PASSWORD_TOO_LONG", "Password too long");
        // Unsuccessful sign-ins to the same account, from any IP address.
        const attempt = await startSignInAttempt(body.email);
        if (!attempt.allowed) {
          const seconds = attempt.retryAfterSeconds;
          throw mustWait("TOO_MANY_FAILED_SIGN_INS", lockedMessage(seconds), seconds);
        }
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/change-password") {
        const changed = ctx.context.returned as { token?: string; user?: { id?: string } } | undefined;
        if (isAPIError(changed) || !changed?.user?.id || !changed.token) return;
        const userId = changed.user.id;
        // Reset links sent earlier stop working, as after a reset.
        await prisma.verification.deleteMany({ where: { value: userId } });
        // Sessions started while the password was being changed.
        const mine = await prisma.session.findUnique({ where: { token: changed.token }, select: { createdAt: true } });
        if (mine) {
          await prisma.session.deleteMany({
            where: { userId, token: { not: changed.token }, createdAt: { lte: mine.createdAt } },
          });
        }
        return;
      }
      if (ctx.path !== "/sign-in/email") return;
      const email = (ctx.body as Body | undefined)?.email;
      if (typeof email !== "string") return;
      const result = ctx.context.returned;
      if (!isAPIError(result)) {
        const { token, user } = result as { token: string; user: { id: string } };
        if (!(await stillRightPassword(ctx, user.id, (ctx.body as Body).password))) {
          await prisma.session.deleteMany({ where: { token } });
          throw APIError.from("UNAUTHORIZED", {
            code: "INVALID_EMAIL_OR_PASSWORD",
            message: "Invalid email or password",
          });
        }
      }
      // The right password (even before the email is confirmed) starts the
      // count again. Anything else stays counted.
      const rightPassword = !isAPIError(result) || result.body?.code === "EMAIL_NOT_VERIFIED";
      if (rightPassword) await clearSignInFailures(email);
    }),
  },

  plugins: [
    username({
      minUsernameLength: USERNAME_MIN,
      maxUsernameLength: USERNAME_MAX,
      usernameValidator: (value) => usernameProblem(value) === null,
      validationOrder: { username: "post-normalization" },
    }),
    haveIBeenPwned({
      customPasswordCompromisedMessage:
        "This password has appeared in a data leak, so it isn’t safe to use. Please choose a different one.",
    }),
    passwordCheckTimeLimit(), // after haveIBeenPwned, which it wraps
    nextCookies(), // must be last
  ],
});

export type Auth = typeof auth;
