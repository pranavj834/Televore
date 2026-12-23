// Handles requests to /api/auth/*, Better Auth's endpoints for signing up,
// signing in and out, verifying email addresses and resetting passwords.
//
// Expected problems (a wrong password, a username that's taken, too many
// attempts) come back from Better Auth as JSON with a "code" and "message".
// Unexpected ones, such as the database being unreachable, are logged here
// with our error logging, and answered in the same form with the kind of
// problem and a reference code, as the rest of the app does.

import "server-only";

import { logServerError, type Problem } from "@/lib/serverErrors";
import { auth, destinationIn } from "./auth";
import { scheduleCleanup } from "./cleanup";
import { withReturn } from "./rules";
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

// What the app uses. Better Auth has more, such as a list of all sessions with
// their tokens; what nobody needs is better closed.
const ENDPOINTS: Record<string, "GET" | "POST"> = {
  "/sign-up/email": "POST",
  "/sign-in/email": "POST",
  "/sign-out": "POST",
  "/get-session": "GET",
  "/verify-email": "GET",
  "/send-verification-email": "POST",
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

// Asking for a password-reset link takes longer when there is an account to
// send it to. Every answer takes at least this long, so that the time doesn't
// reveal who has one. (Better Auth does the same for verification emails.)
const RESET_REQUEST_MS = 500;

export async function handleAuthRequest(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/^\/api\/auth/, "");
  if (!Object.hasOwn(ENDPOINTS, path) || ENDPOINTS[path] !== request.method) return new Response(null, { status: 404 });

  let response: Response;
  if (path === "/request-password-reset") {
    [response] = await Promise.all([handle(request), new Promise((done) => setTimeout(done, RESET_REQUEST_MS))]);
  } else if (path === "/sign-up/email") {
    const again = request.clone();
    response = await handle(request);
    // Two people chose the same username, or email address, at the same
    // moment, and the database let only one have it. Asked again, the other
    // gets the usual answer for one that's taken.
    if (await failedToCreate(response)) response = await handle(again);
    if (await failedToCreate(response)) {
      const { reference } = logServerError(new Error("An account couldn't be created"), { where: "/api/auth", path });
      response = answer("unexpected", reference);
    }
  } else {
    response = await handle(request);
    if (path === "/verify-email") response = explainOnPage(request, response);
  }
  response.headers.set("Cache-Control", "no-store"); // answers are about one person
  return response;
}

const failedToCreate = async (response: Response) =>
  response.status === 422 && (await response.clone().json().catch(() => null))?.code === "FAILED_TO_CREATE_USER";

// The confirmation link is opened straight from an email, so problems have to
// be explained on a page. (403: a link changed to lead to another site.)
function explainOnPage(request: Request, response: Response): Response {
  if (response.status < 400 || response.status === 403) return response;
  const later = response.status === 429 || response.status >= 500;
  const page = withReturn("/verify-email", destinationIn(request.url), { error: later ? "later" : "invalid" });
  return new Response(null, { status: 302, headers: { Location: page } });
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
      return Response.json(
        { code: "USERNAME_IS_ALREADY_TAKEN", message: "Username is already taken. Please try another." },
        { status: 400 },
      );
    }
    const { problem, reference } = logServerError(error, { where: "/api/auth", method: request.method, path });
    return answer(problem, reference);
  }
}
