// Sorts and logs errors that happen on the server. Only the kind of problem and
// a reference code are shown to visitors; the details stay in the server's log.

import { randomBytes } from "node:crypto";

export type Problem = "unavailable" | "timeout" | "unexpected";

// Prisma wraps database errors in its own, so look through everything inside.
function unwrap(error: unknown): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const visit = (value: unknown) => {
    if (typeof value !== "object" || value === null || found.length >= 20) return;
    const item = value as Record<string, unknown>;
    if (found.includes(item)) return; // it contains itself
    found.push(item);
    for (const key of ["cause", "meta", "driverAdapterError", "errors"]) {
      const inner = item[key];
      if (Array.isArray(inner)) inner.forEach(visit);
      else visit(inner);
    }
  };
  visit(error);
  return found;
}

const TIMEOUT_CODES = new Set([
  "57014", // PostgreSQL stopped the query
  "ETIMEDOUT", "SocketTimeout", "P1002", "P1008", "P2024",
]);
const UNAVAILABLE_CODES = new Set([
  "57P01", "57P02", "57P03", "53300", // PostgreSQL is stopping, starting or full
  "ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EPIPE",
  "DatabaseNotReachable", "ConnectionClosed", "TooManyConnections",
  "P1001", "P1017", "P2037",
]);

export function classifyError(error: unknown): Problem {
  const parts = unwrap(error);
  const codes = parts.flatMap((part) => [part.code, part.originalCode, part.kind].map(String));
  const messages = parts.map((part) => String(part.message ?? ""));

  // These come from the "pg" library, which gives them no code.
  const isTimeout = messages.some((message) =>
    /query read timeout|timeout exceeded when trying to connect|due to connection timeout/i.test(message),
  );
  if (isTimeout || codes.some((code) => TIMEOUT_CODES.has(code))) return "timeout";

  const isClosed = messages.some((message) => /connection terminated/i.test(message));
  if (isClosed || codes.some((code) => UNAVAILABLE_CODES.has(code))) return "unavailable";
  return "unexpected";
}

// Removes passwords, in case an error message contains a connection address.
export const redact = (text: string) =>
  text
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi, "$1[hidden]@")
    .replace(/\b(password|passwd|pwd|secret|token|api_?key)(["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;&}]+)/gi, "$1$2[hidden]");

// Writes one line of JSON, which is easy to search and for log tools to read.
// Returns a reference code that links what the visitor saw to this line.
export function logServerError(
  error: unknown,
  context: { where: string } & Record<string, unknown>,
): { problem: Problem; reference: string } {
  const problem = classifyError(error);
  const reference = randomBytes(4).toString("hex");
  const codes = unwrap(error)
    .flatMap((part) => [part.code, part.originalCode, part.kind])
    .filter((code) => typeof code === "string");
  const entry = {
    level: "error",
    time: new Date().toISOString(),
    reference,
    problem,
    ...context,
    name: error instanceof Error ? error.name : typeof error,
    codes: [...new Set(codes)],
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  };
  console.error(redact(JSON.stringify(entry)));
  return { problem, reference };
}
