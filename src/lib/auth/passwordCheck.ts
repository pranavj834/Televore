// New passwords are checked against Have I Been Pwned's list of leaked
// passwords (Better Auth's haveIBeenPwned plugin; only the first 5 characters
// of the password's SHA-1 hash leave the server).
//
// If that service can't be reached, the plugin refuses the password: we keep
// that, so a leaked password is never accepted unchecked. This plugin adds
// what the original lacks:
// - a time limit, since the plugin would otherwise wait as long as the service
//   takes to answer;
// - a clear "try again in a few minutes" message (HTTP 503) instead of a
//   generic server error;
// - a warning in the server's log.
//
// It must come after haveIBeenPwned in the plugin list, so that it wraps it.

import type { BetterAuthPlugin } from "better-auth";
import { APIError, isAPIError } from "better-auth/api";
import { logServerWarning } from "@/lib/serverErrors";

export const PASSWORD_CHECK_UNAVAILABLE = {
  code: "PASSWORD_CHECK_UNAVAILABLE",
  message:
    "We couldn’t check your password against known data leaks just now. Please try again in a few minutes.",
};

// People are waiting for the answer. (Some of Better Auth's endpoints also do
// this inside a database transaction, which Prisma ends after 5 seconds.)
const DEFAULT_LIMIT_MS = 3_000;

class TimeLimitReached extends Error {}

export function passwordCheckTimeLimit(): BetterAuthPlugin {
  return {
    id: "afterwatch-password-check-time-limit",
    init(ctx) {
      const hash = ctx.password.hash;
      return {
        context: {
          password: {
            ...ctx.password,
            async hash(password: string) {
              const limit = Number(process.env.PASSWORD_CHECK_TIMEOUT_MS) || DEFAULT_LIMIT_MS;
              let timer: ReturnType<typeof setTimeout> | undefined;
              const timeLimit = new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new TimeLimitReached()), limit);
              });
              try {
                return await Promise.race([hash(password), timeLimit]);
              } catch (error) {
                const timedOut = error instanceof TimeLimitReached;
                // How the plugin reports that it couldn't reach the service.
                const unreachable =
                  isAPIError(error) &&
                  error.status === "INTERNAL_SERVER_ERROR" &&
                  /failed to check password/i.test(error.message);
                if (!timedOut && !unreachable) throw error;
                logServerWarning("The leaked-password check couldn't be completed", {
                  where: "auth/password-check",
                  reason: timedOut ? `no answer within ${limit} ms` : error.message,
                });
                throw APIError.from("SERVICE_UNAVAILABLE", PASSWORD_CHECK_UNAVAILABLE);
              } finally {
                clearTimeout(timer);
              }
            },
          },
        },
      };
    },
  };
}
