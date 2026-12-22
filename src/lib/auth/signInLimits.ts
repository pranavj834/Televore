// Two separate limits can refuse a sign-in: the account's (signInThrottle.ts)
// and the IP address's (Better Auth's). Whichever refuses first answers, and
// knows nothing of the other, so someone could be told to try again while the
// other limit still applies. This adds both to the answer:
//
//   { ..., limits: { account?: seconds, connection?: seconds } }
//
// and makes X-Retry-After the longer of the two. Addresses without an account
// have waits too, so this doesn't reveal who has one.

import "server-only";

import { getIP } from "better-auth/api";
import prisma from "@/lib/prisma";
import { auth, SIGN_IN_LIMIT } from "./auth";
import type { SignInLimits } from "./authErrors";
import { accountWaitSeconds } from "./signInThrottle";

const PATH = "/sign-in/email";

export const isSignIn = (request: Request) =>
  request.method === "POST" && new URL(request.url).pathname === `/api/auth${PATH}`;

// Seconds until this IP address can try again, or 0. Changes nothing.
async function connectionWaitSeconds(request: Request): Promise<number> {
  // The key Better Auth uses, also when it can't tell the address.
  const key = `${getIP(request, auth.options) ?? "no-trusted-ip"}|${PATH}`;
  const row = await prisma.rateLimit.findUnique({ where: { key } });
  if (!row || row.count < SIGN_IN_LIMIT.max) return 0;
  return Math.max(0, Math.ceil((Number(row.lastRequest) + SIGN_IN_LIMIT.window * 1000 - Date.now()) / 1000));
}

// `request` must be a copy whose body hasn't been read.
export async function withBothLimits(response: Response, request: Request): Promise<Response> {
  const sent = await request.json().catch(() => null); // our form sends JSON
  const [account, connection] = await Promise.all([
    typeof sent?.email === "string" ? accountWaitSeconds(sent.email) : 0,
    connectionWaitSeconds(request),
  ]);
  const longest = Math.max(account, connection);
  if (longest === 0) return response; // over in the meantime
  const limits: SignInLimits = { ...(account && { account }), ...(connection && { connection }) };

  const headers = new Headers(response.headers);
  headers.set("X-Retry-After", String(longest));
  headers.delete("Content-Length");
  return Response.json({ ...(await response.json()), limits }, { status: response.status, headers });
}
