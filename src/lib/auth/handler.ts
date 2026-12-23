// Handles requests to /api/auth/*: Better Auth's endpoints for signing in and
// out, passwords and profiles, and our own for creating an account.
//
// Expected problems (a wrong password, a username that's taken, too many
// attempts) come back from Better Auth as JSON with a "code" and "message".
// Unexpected ones, such as the database being unreachable, are logged here
// with our error logging, and answered in the same form with the kind of
// problem and a reference code, as the rest of the app does.

import "server-only";

import { logServerError, type Problem } from "@/lib/serverErrors";
import { auth } from "./auth";
import { lostUsernameRace, USERNAME_TAKEN } from "./checks";
import { scheduleCleanup } from "./cleanup";
import { FINISH_PATH, START_PATH } from "./registration";
import { clearSignInFailures } from "./signInThrottle";
import { isSignIn, withBothLimits } from "./signInLimits";

const MESSAGES: Record<Problem, string> = {
  unavailable: "We can’t reach our database right now. This is usually temporary, so please try again in a moment.",
  timeout: "This is taking too long. Please try again in a moment.",
  unexpected: "Something unexpected went wrong. If trying again doesn’t help, the code below will help find the cause.",
};

// What the app uses. Better Auth has more, such as a list of all sessions with
// their tokens; what nobody needs is better closed.
const ENDPOINTS: Record<string, "GET" | "POST"> = {
  [START_PATH]: "POST",
  [FINISH_PATH]: "POST",
  "/sign-in/email": "POST",
  "/sign-out": "POST",
  "/get-session": "GET",
  "/request-password-reset": "POST",
  "/reset-password": "POST",
  "/change-password": "POST",
  "/update-user": "POST",
  "/revoke-sessions": "POST",
  "/is-username-available": "POST",
};

function answer(problem: Problem, reference: string): Response {
  return Response.json(
    { code: `SERVER_${problem.toUpperCase()}`, problem, reference, message: MESSAGES[problem] },
    { status: problem === "unexpected" ? 500 : 503 },
  );
}

// Problems that are already logged where they happen.
const ALREADY_LOGGED = new Set(["PASSWORD_CHECK_UNAVAILABLE"]);

// Asking for a link can take longer or shorter when there is an account.
// Every answer takes at least this long, so that the time doesn't reveal it.
const SAME_TIME = new Set(["/request-password-reset", START_PATH]);
const SAME_TIME_MS = 500;

export async function handleAuthRequest(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/^\/api\/auth/, "");
  if (!Object.hasOwn(ENDPOINTS, path) || ENDPOINTS[path] !== request.method) return new Response(null, { status: 404 });

  const [response] = await Promise.all([
    path === FINISH_PATH ? finishRegistration(request) : handle(request),
    SAME_TIME.has(path) && new Promise((done) => setTimeout(done, SAME_TIME_MS)),
  ]);
  response.headers.set("Cache-Control", "no-store"); // answers are about one person
  return response;
}

// Creates the account, and only then signs in, with Better Auth's normal
// sign-in. If that fails, there is an account: the form leads to the sign-in page.
async function finishRegistration(request: Request): Promise<Response> {
  const { headers } = request;
  const sent = request.clone();
  const created = await handle(request);
  if (!created.ok) return created;

  let cookies: string[] = [];
  try {
    const [{ email }, { password }] = await Promise.all([created.json(), sent.json()]);
    // Strangers may have tried to sign in with this address before it had an
    // account. Whoever finishes has shown that it's theirs, as with a reset.
    await clearSignInFailures(email);
    const signedIn = await auth.api.signInEmail({ body: { email, password }, headers, asResponse: true });
    if (signedIn.ok) cookies = signedIn.headers.getSetCookie();
  } catch (error) {
    logServerError(error, { where: "/api/auth", path: FINISH_PATH, doing: "signing in after creating an account" });
  }
  const response = Response.json({ created: true, signedIn: cookies.length > 0 });
  for (const cookie of cookies) response.headers.append("Set-Cookie", cookie);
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
        const { reference } = logServerError(new Error("The sign-in system answered with a server error"), {
          where: "/api/auth",
          method: request.method,
          path,
          status: response.status,
          code: body?.code,
        });
        return answer("unexpected", reference);
      }
    }
    return response;
  } catch (error) {
    if (lostUsernameRace(error)) {
      return Response.json(USERNAME_TAKEN, { status: 400 });
    }
    const { problem, reference } = logServerError(error, { where: "/api/auth", method: request.method, path });
    return answer(problem, reference);
  }
}
