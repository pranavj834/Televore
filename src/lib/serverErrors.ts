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

  // Most of these come from the "pg" library, which gives them no code. The
  // first is Prisma's, whose code (P2028) also covers other problems.
  const isTimeout = messages.some((message) =>
    /unable to start a transaction in the given time|query read timeout|timeout exceeded when trying to connect|due to connection timeout/i.test(message),
  );
  if (isTimeout || codes.some((code) => TIMEOUT_CODES.has(code))) return "timeout";

  const isClosed = messages.some((message) => /connection terminated/i.test(message));
  if (isClosed || codes.some((code) => UNAVAILABLE_CODES.has(code))) return "unavailable";
  return "unexpected";
}

// Removes private details a message might contain: passwords in connection
// addresses, passwords, tokens, cookies and secrets, sign-in links (whose
// tokens are long "eyJ..." strings or part of the path), and email addresses.
export const redact = (text: string) =>
  text
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi, "$1[hidden]@")
    .replace(/\bBearer\s+[\w.~+/=-]+/gi, "Bearer [hidden]")
    .replace(
      /\b(\w*(?:password|passwd|pwd|secret|token|api_?key|cookie|authorization))(["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;&}]+)/gi,
      "$1$2[hidden]",
    )
    .replace(/\beyJ[\w-]*\.[\w-]+\.[\w-]+/g, "[hidden]")
    .replace(/(\/reset-password\/)[^\s/?#"']+/gi, "$1[hidden]")
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]");

// Writes one line of JSON, which is easy to search and for log tools to read.
// Returns a reference code that links what the visitor saw to this line.
// Database errors can quote what was being saved: with `hideMessage`, only the
// kind of error and where it happened are logged.
export function logServerError(
  error: unknown,
  context: { where: string } & Record<string, unknown>,
  { hideMessage = false } = {},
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
    message: hideMessage ? "[hidden]" : error instanceof Error ? error.message : String(error),
    stack: !(error instanceof Error) ? undefined : hideMessage ? stackWithoutMessage(error) : error.stack,
  };
  console.error(toLogLine(entry));
  return { problem, reference };
}

// The stack starts with the message. If it can't be found there (it was changed
// afterwards), there's no telling what to leave out.
function stackWithoutMessage({ message, stack = "" }: Error) {
  const start = message ? stack.indexOf(message) : -1;
  return start === -1 ? undefined : stack.slice(start + message.length).trim();
}

// For things worth knowing about that aren't errors, such as an outside
// service that couldn't be reached.
export function logServerWarning(message: string, context: { where: string } & Record<string, unknown>) {
  console.warn(toLogLine({ level: "warn", time: new Date().toISOString(), ...context, message }));
}

// Redacts each text before turning the entry into JSON (where quotes inside
// messages are escaped, which could hide a value from the patterns), and the
// whole line once more afterwards.
function toLogLine(entry: Record<string, unknown>) {
  const clean = (value: unknown): unknown =>
    typeof value === "string" ? redact(value)
    : Array.isArray(value) ? value.map(clean)
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)]))
    : value;
  return redact(JSON.stringify(clean(entry)));
}
