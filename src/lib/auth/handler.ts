// Handles requests to /api/auth/*, Better Auth's endpoints for signing up,
// signing in and out, verifying email addresses and resetting passwords.
//
// Expected problems (a wrong password, a username that's taken, too many
// attempts) come back from Better Auth as JSON with a "code" and "message".
// Unexpected ones, such as the database being unreachable, are logged here
// with our error logging, and answered in the same form with the kind of
// problem and a reference code, as the rest of the app does.

import "server-only";

import { logServerError, logServerWarning, type Problem } from "@/lib/serverErrors";
import { auth } from "./auth";
import { scheduleCleanup } from "./cleanup";
import { isSignIn, withBothLimits } from "./signInLimits";

const MESSAGES: Record<Problem, string> = {
  unavailable: "We can’t reach our database right now. This is usually temporary, so please try again in a moment.",
  timeout: "This is taking too long. Please try again in a moment.",
  unexpected: "Something unexpected went wrong. If trying again doesn’t help, the code below will help find the cause.",
};

// Two people saving the same username at the same moment: both were told it's
// free, and the database let only one have it.
function lostUsernameRace(error: unknown): boolean {
  const { code, meta } = (error ?? {}) as { code?: string; meta?: unknown };
  return code === "P2002" && /username/i.test(JSON.stringify(meta) ?? "");
}

// Problems that are already logged where they happen.
const ALREADY_LOGGED = new Set(["PASSWORD_CHECK_UNAVAILABLE"]);

// Asking for a password-reset link takes longer when there is an account to
// send it to. Every answer takes at least this long, so that the time doesn't
// reveal who has one. (Better Auth does the same for verification emails.)
const RESET_REQUEST_MS = 500;

export async function handleAuthRequest(request: Request): Promise<Response> {
  if (!new URL(request.url).pathname.includes("/request-password-reset")) return handle(request);
  const [response] = await Promise.all([handle(request), new Promise((done) => setTimeout(done, RESET_REQUEST_MS))]);
  return response;
}

async function handle(request: Request): Promise<Response> {
  // Only the path: the query can contain a verification token.
  const path = new URL(request.url).pathname;
  scheduleCleanup(); // old sign-in records; at most once a minute, in the background
  try {
    const copy = isSignIn(request) ? request.clone() : null;
    const response = await auth.handler(request);
    if (copy && response.status === 429) return await withBothLimits(response, copy);
    if (response.status >= 500) {
      // Errors Better Auth answered itself, without passing them on.
      const body = await response.clone().json().catch(() => null);
      if (!ALREADY_LOGGED.has(body?.code)) {
        logServerWarning("The sign-in system answered with a server error", {
          where: "/api/auth",
          method: request.method,
          path,
          status: response.status,
          code: body?.code,
        });
      }
    }
    return response;
  } catch (error) {
    if (lostUsernameRace(error)) {
      return Response.json(
        { code: "USERNAME_IS_ALREADY_TAKEN", message: "Username is already taken. Please try another." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    const { problem, reference } = logServerError(error, { where: "/api/auth", method: request.method, path });
    return Response.json(
      { code: `SERVER_${problem.toUpperCase()}`, problem, reference, message: MESSAGES[problem] },
      { status: problem === "unexpected" ? 500 : 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
